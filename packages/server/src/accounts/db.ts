// Accounts, sessions, friends and the game archive, in one SQLite file (Node's built-in
// `node:sqlite`, so there is nothing to install). Every query is parameterised.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType, SQLInputValue } from 'node:sqlite';
import {
  type ArchivedGame,
  type BotKind,
  type Entrant,
  type FriendEntry,
  type FriendStatus,
  type GameStats,
  type GameSummary,
  type Mistake,
  type PlayerId,
  type PublicUser,
  type RatingChange,
  type RatingPoint,
  type Scorecard,
  type SelfUser,
  type StatsSummary,
  BOT_RATING,
  START_RATING,
  compareFinish,
  rateGame,
} from '@hex/shared';
import type { BoardMode } from '@hex/shared';

// Loaded through require so bundlers/test runners that do not know `node:sqlite` leave it alone.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const SESSION_DAYS = 30;
const FRIEND_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export const NAME_MAX = 24;

type Row = Record<string, any>;

export interface UserRow {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  friendCode: string;
  rating: number;
  peakRating: number;
  ratedGames: number;
  createdAt: number;
}

const toRow = (r: Row): UserRow => ({
  id: r.id,
  email: r.email,
  displayName: r.display_name,
  avatarUrl: r.avatar_url ?? null,
  friendCode: r.friend_code,
  rating: r.rating,
  peakRating: r.peak_rating,
  ratedGames: r.rated_games,
  createdAt: r.created_at,
});

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  return name.length >= 2 ? name : null;
}

export interface FinishedSeat {
  playerId: PlayerId;
  seat: number;
  userId: string | null;
  name: string;
  botKind: BotKind | null;
}

export interface FinishedGame {
  roomCode: string;
  mode: BoardMode;
  startedAt: number;
  endedAt: number;
  turns: number;
  winner: PlayerId | null;
  seats: FinishedSeat[];
  scorecards: Scorecard[];
  mistakes: Record<PlayerId, Mistake[]>;
  stats: GameStats;
  /** Built once ratings are known. */
  archive: (ratings: Record<PlayerId, RatingChange>, gameId: string) => ArchivedGame;
}

export class AccountsDb {
  private readonly db: DatabaseSyncType;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  private run(sql: string, ...args: SQLInputValue[]): void {
    this.db.prepare(sql).run(...args);
  }
  private get(sql: string, ...args: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }
  private all(sql: string, ...args: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  private migrate(): void {
    const version = (this.get('PRAGMA user_version') as Row).user_version as number;
    if (version < 1) {
      this.tx(() => {
        this.db.exec(`
          CREATE TABLE users (
            id TEXT PRIMARY KEY,
            identity TEXT NOT NULL UNIQUE,          -- 'google:<sub>' or 'dev:<name>'
            email TEXT NOT NULL,
            display_name TEXT NOT NULL,
            avatar_url TEXT,
            friend_code TEXT NOT NULL UNIQUE,
            rating INTEGER NOT NULL,
            peak_rating INTEGER NOT NULL,
            rated_games INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            last_seen INTEGER NOT NULL
          );
          CREATE TABLE sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
          );
          CREATE INDEX sessions_user ON sessions(user_id);
          CREATE TABLE friendships (
            user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,   -- always the smaller id
            user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
            requested_by TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (user_a, user_b),
            CHECK (user_a < user_b)
          );
          CREATE TABLE games (
            id TEXT PRIMARY KEY,
            room_code TEXT NOT NULL,
            mode TEXT NOT NULL,
            turns INTEGER NOT NULL,
            players INTEGER NOT NULL,
            winner_name TEXT,
            started_at INTEGER NOT NULL,
            ended_at INTEGER NOT NULL,
            payload BLOB NOT NULL                    -- gzipped ArchivedGame JSON
          );
          CREATE INDEX games_ended ON games(ended_at);
          CREATE TABLE game_players (
            game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
            player_id TEXT NOT NULL,
            seat INTEGER NOT NULL,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            name TEXT NOT NULL,
            bot_kind TEXT,
            final_vp INTEGER NOT NULL,
            place INTEGER NOT NULL,
            won INTEGER NOT NULL,
            score REAL NOT NULL,
            components TEXT NOT NULL,                -- JSON
            mistakes INTEGER NOT NULL,
            mistake_types TEXT NOT NULL,             -- JSON {type: count}
            income_actual REAL NOT NULL,
            income_expected REAL NOT NULL,
            rated INTEGER NOT NULL,
            rating_before INTEGER,
            rating_after INTEGER,
            PRIMARY KEY (game_id, player_id)
          );
          CREATE INDEX game_players_user ON game_players(user_id);
          PRAGMA user_version = 1;
        `);
      });
    }
  }

  // ----------------------------------------------------------------- users

  private newFriendCode(): string {
    for (;;) {
      const code = Array.from({ length: 8 }, () => FRIEND_ALPHABET[randomInt(FRIEND_ALPHABET.length)]).join('');
      if (!this.get('SELECT 1 FROM users WHERE friend_code = ?', code)) return code;
    }
  }

  /** Finds or creates the account for an identity ('google:<sub>' etc). Never overwrites a name the user chose. */
  upsertUser(identity: string, profile: { email: string; name: string; avatarUrl?: string | null }): UserRow {
    return this.tx(() => {
      const existing = this.get('SELECT * FROM users WHERE identity = ?', identity);
      const now = Date.now();
      if (existing) {
        this.run('UPDATE users SET email = ?, avatar_url = ?, last_seen = ? WHERE id = ?', profile.email, profile.avatarUrl ?? null, now, existing.id);
        return this.userById(existing.id)!;
      }
      const id = randomUUID();
      this.run(
        'INSERT INTO users (id, identity, email, display_name, avatar_url, friend_code, rating, peak_rating, rated_games, created_at, last_seen) VALUES (?,?,?,?,?,?,?,?,0,?,?)',
        id,
        identity,
        profile.email,
        cleanDisplayName(profile.name) ?? 'Player',
        profile.avatarUrl ?? null,
        this.newFriendCode(),
        START_RATING,
        START_RATING,
        now,
        now,
      );
      return this.userById(id)!;
    });
  }

  userById(id: string): UserRow | null {
    const r = this.get('SELECT * FROM users WHERE id = ?', id);
    return r ? toRow(r) : null;
  }

  userByFriendCode(code: string): UserRow | null {
    const r = this.get('SELECT * FROM users WHERE friend_code = ?', code.trim().toUpperCase());
    return r ? toRow(r) : null;
  }

  setDisplayName(id: string, name: string): boolean {
    const clean = cleanDisplayName(name);
    if (!clean) return false;
    this.run('UPDATE users SET display_name = ? WHERE id = ?', clean, id);
    return true;
  }

  deleteUser(id: string): void {
    this.run('DELETE FROM users WHERE id = ?', id);
  }

  toPublic(u: UserRow, online = false): PublicUser {
    return { id: u.id, displayName: u.displayName, avatarUrl: u.avatarUrl, rating: u.rating, peakRating: u.peakRating, ratedGames: u.ratedGames, joinedAt: u.createdAt, online };
  }

  toSelf(u: UserRow, online = true): SelfUser {
    return { ...this.toPublic(u, online), email: u.email, friendCode: u.friendCode };
  }

  // -------------------------------------------------------------- sessions

  /** Returns the raw token (given to the browser once); only its hash is stored. */
  createSession(userId: string): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const expiresAt = now + SESSION_DAYS * 86_400_000;
    this.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', hashToken(token), userId, now, expiresAt);
    return { token, expiresAt };
  }

  userForSession(token: string | undefined | null): UserRow | null {
    if (!token || token.length > 128) return null;
    const r = this.get(
      'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
      hashToken(token),
      Date.now(),
    );
    return r ? toRow(r) : null;
  }

  deleteSession(token: string): void {
    this.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
  }

  purgeExpiredSessions(): void {
    this.run('DELETE FROM sessions WHERE expires_at <= ?', Date.now());
  }

  // --------------------------------------------------------------- friends

  private pair(a: string, b: string): [string, string] {
    return a < b ? [a, b] : [b, a];
  }

  friendStatus(me: string, other: string): FriendStatus | 'none' {
    if (me === other) return 'none';
    const [a, b] = this.pair(me, other);
    const r = this.get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    if (!r) return 'none';
    if (r.status === 'accepted') return 'friend';
    return r.requested_by === me ? 'outgoing' : 'incoming';
  }

  /** Sends a request, or accepts straight away if they had already asked you. */
  requestFriend(me: string, other: string): { ok: true; status: FriendStatus } | { ok: false; error: string } {
    if (me === other) return { ok: false, error: "You can't add yourself" };
    if (!this.userById(other)) return { ok: false, error: 'No such player' };
    return this.tx(() => {
      const [a, b] = this.pair(me, other);
      const r = this.get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
      if (r?.status === 'accepted') return { ok: false as const, error: 'You are already friends' };
      if (r && r.requested_by === me) return { ok: false as const, error: 'Request already sent' };
      if (r) {
        this.run("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?", a, b);
        return { ok: true as const, status: 'friend' as const };
      }
      this.run("INSERT INTO friendships (user_a, user_b, status, requested_by, created_at) VALUES (?,?, 'pending', ?, ?)", a, b, me, Date.now());
      return { ok: true as const, status: 'outgoing' as const };
    });
  }

  /** Accept or decline a request someone sent you. */
  respondToFriend(me: string, other: string, accept: boolean): boolean {
    const [a, b] = this.pair(me, other);
    const r = this.get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    if (!r || r.status !== 'pending' || r.requested_by === me) return false;
    if (accept) this.run("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?", a, b);
    else this.run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    return true;
  }

  /** Unfriend, or withdraw your own pending request. */
  removeFriend(me: string, other: string): boolean {
    const [a, b] = this.pair(me, other);
    const r = this.get('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    if (!r || (r.status === 'pending' && r.requested_by !== me)) return false;
    this.run('DELETE FROM friendships WHERE user_a = ? AND user_b = ?', a, b);
    return true;
  }

  listFriends(me: string, online: (id: string) => boolean): FriendEntry[] {
    const rows = this.all(
      `SELECT f.status, f.requested_by, f.created_at AS since, u.*
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a = ?1 THEN f.user_b ELSE f.user_a END
        WHERE f.user_a = ?1 OR f.user_b = ?1
        ORDER BY u.display_name COLLATE NOCASE`,
      me,
    );
    return rows.map((r) => ({
      user: this.toPublic(toRow(r), online(r.id)),
      status: r.status === 'accepted' ? 'friend' : r.requested_by === me ? 'outgoing' : 'incoming',
      since: r.since,
    }));
  }

  // ----------------------------------------------------------------- games

  /**
   * Saves a finished game and updates every signed-in player's rating, atomically.
   * Bots count as fixed-rating opponents; guests are rated opponents at the starting rating
   * whose own rating is not tracked.
   */
  finishGame(g: FinishedGame): { gameId: string; ratings: Record<PlayerId, RatingChange> } {
    return this.tx(() => {
      const gameId = randomUUID();
      const card = (id: PlayerId): Scorecard | undefined => g.scorecards.find((c) => c.playerId === id);
      const users = new Map<string, UserRow>();
      for (const s of g.seats) if (s.userId) {
        const u = this.userById(s.userId);
        if (u) users.set(s.userId, u);
      }
      const entrants: Entrant[] = g.seats.map((s) => {
        const u = s.userId ? users.get(s.userId) : undefined;
        const c = card(s.playerId);
        return {
          id: s.playerId,
          rating: u ? u.rating : s.botKind ? BOT_RATING[s.botKind] : START_RATING,
          ratedGames: u?.ratedGames ?? 0,
          updates: Boolean(u),
          won: g.winner === s.playerId,
          vp: c?.details.finalVP ?? 0,
          score: c?.total ?? 0,
        };
      });
      const ratings = g.scorecards.length > 0 ? rateGame(entrants) : Object.fromEntries(entrants.map((e) => [e.id, { before: e.rating, after: e.rating, delta: 0, rated: false }]));
      const ranked = [...entrants].sort((x, y) => compareFinish(y, x));
      const placeOf = (id: PlayerId): number => {
        const me = entrants.find((e) => e.id === id)!;
        return 1 + ranked.filter((o) => compareFinish(o, me) > 0).length;
      };
      const winnerName = g.seats.find((s) => s.playerId === g.winner)?.name ?? null;
      const archive = g.archive(ratings, gameId);
      this.run(
        'INSERT INTO games (id, room_code, mode, turns, players, winner_name, started_at, ended_at, payload) VALUES (?,?,?,?,?,?,?,?,?)',
        gameId,
        g.roomCode,
        g.mode,
        g.turns,
        g.seats.length,
        winnerName,
        g.startedAt,
        g.endedAt,
        gzipSync(JSON.stringify(archive)),
      );
      for (const s of g.seats) {
        const c = card(s.playerId);
        const r = ratings[s.playerId];
        const types: Record<string, number> = {};
        for (const m of g.mistakes[s.playerId] ?? []) types[m.type] = (types[m.type] ?? 0) + 1;
        const ps = g.stats.players.find((p) => p.playerId === s.playerId);
        this.run(
          'INSERT INTO game_players (game_id, player_id, seat, user_id, name, bot_kind, final_vp, place, won, score, components, mistakes, mistake_types, income_actual, income_expected, rated, rating_before, rating_after) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          gameId,
          s.playerId,
          s.seat,
          s.userId && users.has(s.userId) ? s.userId : null,
          s.name,
          s.botKind,
          c?.details.finalVP ?? 0,
          placeOf(s.playerId),
          g.winner === s.playerId ? 1 : 0,
          c?.total ?? 0,
          JSON.stringify(c?.components ?? {}),
          g.mistakes[s.playerId]?.length ?? 0,
          JSON.stringify(types),
          ps?.diceIncome ?? 0,
          ps?.expectedIncome ?? 0,
          r.rated ? 1 : 0,
          r.rated ? r.before : null,
          r.rated ? r.after : null,
        );
        if (r.rated && s.userId) {
          this.run('UPDATE users SET rating = ?, peak_rating = MAX(peak_rating, ?), rated_games = rated_games + 1 WHERE id = ?', r.after, r.after, s.userId);
        }
      }
      return { gameId, ratings };
    });
  }

  /** The stored game, but only for someone who played in it. */
  archivedGame(gameId: string, userId: string): ArchivedGame | null {
    const played = this.get('SELECT 1 FROM game_players WHERE game_id = ? AND user_id = ?', gameId, userId);
    if (!played) return null;
    const r = this.get('SELECT payload FROM games WHERE id = ?', gameId);
    if (!r) return null;
    return JSON.parse(gunzipSync(r.payload as Uint8Array).toString('utf8')) as ArchivedGame;
  }

  private summary(r: Row): GameSummary {
    return {
      id: r.id,
      roomCode: r.room_code,
      mode: r.mode,
      playedAt: r.ended_at,
      turns: r.turns,
      players: r.players,
      place: r.place,
      won: Boolean(r.won),
      finalVP: r.final_vp,
      score: r.score,
      mistakes: r.mistakes,
      rated: Boolean(r.rated),
      ratingBefore: r.rating_before ?? null,
      ratingAfter: r.rating_after ?? null,
      ratingDelta: r.rated ? r.rating_after - r.rating_before : null,
      winnerName: r.winner_name ?? null,
    };
  }

  gamesFor(userId: string, opts: { limit?: number; offset?: number; mode?: string; result?: string } = {}): { games: GameSummary[]; total: number } {
    const where = ['gp.user_id = ?'];
    const args: SQLInputValue[] = [userId];
    if (opts.mode === 'standard' || opts.mode === 'extended') (where.push('g.mode = ?'), args.push(opts.mode));
    if (opts.result === 'won') where.push('gp.won = 1');
    if (opts.result === 'lost') where.push('gp.won = 0');
    const from = `FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE ${where.join(' AND ')}`;
    const total = (this.get(`SELECT COUNT(*) AS n ${from}`, ...args) as Row).n as number;
    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 20)));
    const offset = Math.max(0, Math.floor(opts.offset ?? 0));
    const rows = this.all(`SELECT g.id, g.room_code, g.mode, g.turns, g.players, g.winner_name, g.ended_at, gp.* ${from} ORDER BY g.ended_at DESC, g.id LIMIT ? OFFSET ?`, ...args, limit, offset);
    return { games: rows.map((r) => this.summary(r)), total };
  }

  statsFor(userId: string): StatsSummary {
    const rows = this.all('SELECT gp.*, g.mode FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.user_id = ?', userId);
    const n = rows.length;
    const keys = ['openingPlacement', 'resourceEfficiency', 'boardTempo', 'tradingEconomy', 'luckAdjusted'] as const;
    const components = Object.fromEntries(keys.map((k) => [k, 0])) as Record<(typeof keys)[number], number>;
    const byMode = { standard: { games: 0, wins: 0 }, extended: { games: 0, wins: 0 } };
    const mistakeTypes: Record<string, number> = {};
    let wins = 0, place = 0, score = 0, best = 0, vp = 0, mistakes = 0, luck = 0;
    for (const r of rows) {
      wins += r.won;
      place += r.place;
      score += r.score;
      best = Math.max(best, r.score);
      vp += r.final_vp;
      mistakes += r.mistakes;
      luck += r.income_actual - r.income_expected;
      const c = JSON.parse(r.components) as Record<string, number>;
      for (const k of keys) components[k] += c[k] ?? 0;
      const m = byMode[r.mode as BoardMode];
      if (m) (m.games++, (m.wins += r.won));
      for (const [t, c2] of Object.entries(JSON.parse(r.mistake_types) as Record<string, number>)) mistakeTypes[t] = (mistakeTypes[t] ?? 0) + c2;
    }
    const avg = (x: number): number => (n ? Math.round((x / n) * 10) / 10 : 0);
    for (const k of keys) components[k] = avg(components[k]);
    return { games: n, wins, winRate: n ? wins / n : 0, avgPlace: avg(place), avgScore: avg(score), bestScore: best, avgVP: avg(vp), avgMistakes: avg(mistakes), components, diceLuck: avg(luck), byMode, mistakeTypes };
  }

  ratingHistory(userId: string, limit = 200): RatingPoint[] {
    const rows = this.all(
      `SELECT gp.game_id, g.ended_at, gp.rating_after, gp.rating_before FROM game_players gp JOIN games g ON g.id = gp.game_id
        WHERE gp.user_id = ? AND gp.rated = 1 ORDER BY g.ended_at DESC LIMIT ?`,
      userId,
      limit,
    );
    return rows.reverse().map((r) => ({ gameId: r.game_id, at: r.ended_at, rating: r.rating_after, delta: r.rating_after - r.rating_before }));
  }
}
