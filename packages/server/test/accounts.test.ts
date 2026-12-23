import { type Action, analyzeMistakes, buildAwards, buildReplay, buildStats, createBot, createGame, generateScorecards, playGame, publicViewFor, START_RATING } from '@hex/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setCookie } from '../src/accounts/auth';
import { AccountsDb, type FinishedGame, cleanDisplayName, hashToken } from '../src/accounts/db';
import { RateLimiter } from '../src/accounts/api';
import { createGameServer, type GameServer } from '../src/server';
import { sleep } from './util';

// ------------------------------------------------------------------ database

/** A real finished bot game, shaped the way Room hands it to the database. */
function finishedGame(seats: { userId: string | null; name: string; botKind?: 'easy' | 'medium' | null }[], seed = 31): FinishedGame {
  const ids = seats.map((_, i) => `p${i + 1}`);
  const bots = Object.fromEntries(ids.map((id, i) => [id, createBot(i === 0 ? 'medium' : 'easy', i + 7)]));
  const s = playGame(createGame({ players: ids.map((id, i) => ({ id, name: seats[i].name })), seed }), bots);
  const scorecards = generateScorecards(s);
  const mistakes = Object.fromEntries(ids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
  const stats = buildStats(s, scorecards, mistakes);
  const results = { winner: s.winner, turns: s.turn, scorecards, mistakes, stats, awards: buildAwards(scorecards, stats), replay: buildReplay(s) };
  return {
    roomCode: 'ABCDE', mode: s.mode, startedAt: Date.now() - 60_000, endedAt: Date.now(), turns: s.turn, winner: s.winner,
    seats: seats.map((x, i) => ({ playerId: ids[i], seat: i, userId: x.userId, name: x.name, botKind: x.botKind ?? null })),
    scorecards, mistakes, stats,
    archive: (ratings, gameId) => ({ id: gameId, roomCode: 'ABCDE', mode: s.mode, playedAt: Date.now(), over: { ...results, view: publicViewFor(s, null, { includeBoard: false }), ratings, gameId }, board: s.board, accounts: Object.fromEntries(seats.map((x, i) => [ids[i], x.userId])) }),
  };
}

describe('accounts database', () => {
  let db: AccountsDb;
  beforeEach(async () => {
    db = new AccountsDb(':memory:');
    await db.ready;
  });
  afterEach(async () => db.close());
  const user = (n: string) => db.upsertUser(`dev:${n}`, { email: `${n}@x.test`, name: n });

  it('creates an account once per identity, starting at 800, and never clobbers a chosen name', async () => {
    const a = await user('alice');
    expect(a).toMatchObject({ rating: START_RATING, peakRating: START_RATING, ratedGames: 0, displayName: 'alice' });
    expect(a.friendCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await db.setDisplayName(a.id, '  Alice   the Great ')).toBe(true);
    const again = await db.upsertUser('dev:alice', { email: 'new@x.test', name: 'Other Name' });
    expect(again.id).toBe(a.id);
    expect(again.displayName).toBe('Alice the Great');
    expect(again.email).toBe('new@x.test');
    expect((await user('bob')).friendCode).not.toBe(a.friendCode);
  });

  it('cleans display names', () => {
    expect(cleanDisplayName('  Zoë <b>x</b> \n')).toBe('Zoë bx/b'); // angle brackets removed
    expect(cleanDisplayName('a')).toBeNull();
    expect(cleanDisplayName(42)).toBeNull();
    expect(cleanDisplayName('x'.repeat(80))).toHaveLength(24);
  });

  it('stores only a hash of the session token, and expires it', async () => {
    const a = await user('alice');
    const { token } = await db.createSession(a.id);
    expect((await db.userForSession(token))?.id).toBe(a.id);
    expect(await db.userForSession(token + 'x')).toBeNull();
    expect(await db.userForSession(undefined)).toBeNull();
    const rows = (await (db as any).db.execute('SELECT * FROM sessions')).rows;
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows[0].token_hash).toBe(hashToken(token));
    await (db as any).db.execute({ sql: 'UPDATE sessions SET expires_at = ?', args: [Date.now() - 1] });
    expect(await db.userForSession(token)).toBeNull();
    await db.purgeExpiredSessions();
    expect((await (db as any).db.execute('SELECT COUNT(*) AS n FROM sessions')).rows[0].n).toBe(0);
    const t2 = (await db.createSession(a.id)).token;
    await db.deleteSession(t2);
    expect(await db.userForSession(t2)).toBeNull();
  });

  it('runs friend requests: send, accept, decline, withdraw, unfriend, and mutual requests', async () => {
    const [a, b, c] = await Promise.all(['a1', 'b1', 'c1'].map(user));
    expect(await db.requestFriend(a.id, a.id)).toMatchObject({ ok: false });
    expect(await db.requestFriend(a.id, 'nope')).toMatchObject({ ok: false });
    expect(await db.requestFriend(a.id, b.id)).toEqual({ ok: true, status: 'outgoing' });
    expect(await db.requestFriend(a.id, b.id)).toMatchObject({ ok: false, error: 'Request already sent' });
    expect(await db.friendStatus(a.id, b.id)).toBe('outgoing');
    expect(await db.friendStatus(b.id, a.id)).toBe('incoming');
    expect(await db.respondToFriend(a.id, b.id, true)).toBe(false); // you cannot accept your own request
    expect(await db.respondToFriend(b.id, a.id, true)).toBe(true);
    expect(await db.friendStatus(a.id, b.id)).toBe('friend');
    expect(await db.requestFriend(b.id, a.id)).toMatchObject({ ok: false, error: 'You are already friends' });
    // decline
    await db.requestFriend(c.id, a.id);
    expect(await db.respondToFriend(a.id, c.id, false)).toBe(true);
    expect(await db.friendStatus(a.id, c.id)).toBe('none');
    // withdraw, and mutual requests become friendship
    await db.requestFriend(c.id, a.id);
    expect(await db.removeFriend(a.id, c.id)).toBe(false); // not yours to withdraw
    expect(await db.removeFriend(c.id, a.id)).toBe(true);
    await db.requestFriend(c.id, a.id);
    expect(await db.requestFriend(a.id, c.id)).toEqual({ ok: true, status: 'friend' });
    expect((await db.listFriends(a.id, (id) => id === b.id)).map((f) => [f.user.displayName, f.status, f.user.online])).toEqual([['b1', 'friend', true], ['c1', 'friend', false]]);
    expect(await db.removeFriend(a.id, b.id)).toBe(true);
    expect(await db.listFriends(b.id, () => false)).toEqual([]);
  });

  it('rates a finished game, archives it, and keeps bots and guests out of the ratings', async () => {
    const [a, b] = await Promise.all([user('ann'), user('ben')]);
    const g = finishedGame([{ userId: a.id, name: 'ann' }, { userId: b.id, name: 'ben' }, { userId: null, name: 'Guest' }, { userId: null, name: 'Bot', botKind: 'medium' }]);
    const { gameId, ratings } = await db.finishGame(g);
    expect(Object.values(ratings).filter((r) => r.rated)).toHaveLength(2);
    expect(ratings.p3).toMatchObject({ rated: false, delta: 0 });
    expect(ratings.p4).toMatchObject({ rated: false, before: 1000, after: 1000 }); // medium bot's fixed rating
    const ua = (await db.userById(a.id))!;
    expect(ua.rating).toBe(ratings.p1.after);
    expect(ua.ratedGames).toBe(1);
    expect(ua.peakRating).toBeGreaterThanOrEqual(START_RATING);
    const ub = (await db.userById(b.id))!;
    expect(ub.rating).toBe(ratings.p2.after);

    const history = await db.gamesFor(a.id);
    expect(history.total).toBe(1);
    expect(history.games[0]).toMatchObject({ id: gameId, players: 4, rated: true, ratingBefore: START_RATING, ratingAfter: ua.rating, ratingDelta: ratings.p1.delta, roomCode: 'ABCDE' });
    expect(history.games[0].place).toBeGreaterThanOrEqual(1);
    expect(history.games[0].winnerName).toBe(g.seats.find((s) => s.playerId === g.winner)!.name);
    expect(await db.ratingHistory(a.id)).toEqual([{ gameId, at: expect.any(Number), rating: ua.rating, delta: ratings.p1.delta }]);
  });

  it('computes stats across games, and filters the archive', async () => {
    const a = await user('ann');
    for (let i = 0; i < 3; i++) await db.finishGame(finishedGame([{ userId: a.id, name: 'ann' }, { userId: null, name: 'B1', botKind: 'easy' }, { userId: null, name: 'B2', botKind: 'easy' }], 40 + i));
    const st = await db.statsFor(a.id);
    expect(st.games).toBe(3);
    expect(st.wins).toBeLessThanOrEqual(3);
    expect(st.winRate).toBeCloseTo(st.wins / 3);
    expect(st.bestScore).toBeGreaterThanOrEqual(st.avgScore);
    expect(Object.keys(st.components)).toEqual(['openingPlacement', 'resourceEfficiency', 'boardTempo', 'tradingEconomy', 'luckAdjusted']);
    expect(st.byMode.standard.games).toBe(3);
    expect(st.byMode.extended.games).toBe(0);
    expect(await db.gamesFor(a.id, { limit: 2 })).toMatchObject({ total: 3, games: expect.any(Array) });
    expect((await db.gamesFor(a.id, { limit: 2 })).games).toHaveLength(2);
    expect((await db.gamesFor(a.id, { limit: 2, offset: 2 })).games).toHaveLength(1);
    expect((await db.gamesFor(a.id, { mode: 'extended' })).total).toBe(0);
    expect((await db.gamesFor(a.id, { result: 'won' })).total + (await db.gamesFor(a.id, { result: 'lost' })).total).toBe(3);
    expect(await db.statsFor((await user('nobody')).id)).toMatchObject({ games: 0, winRate: 0, avgScore: 0 });
  });

  it('only shows an archived game to someone who played in it', async () => {
    const [a, b, outsider] = await Promise.all([user('ann'), user('ben'), user('zed')]);
    const { gameId } = await db.finishGame(finishedGame([{ userId: a.id, name: 'ann' }, { userId: b.id, name: 'ben' }, { userId: null, name: 'Bot', botKind: 'easy' }]));
    const g = (await db.archivedGame(gameId, a.id))!;
    expect(g.over.scorecards).toHaveLength(3);
    expect(g.board.hexes).toHaveLength(19);
    expect(g.accounts).toEqual({ p1: a.id, p2: b.id, p3: null });
    expect(await db.archivedGame(gameId, b.id)).not.toBeNull();
    expect(await db.archivedGame(gameId, outsider.id)).toBeNull();
    expect(await db.archivedGame('00000000-0000-0000-0000-000000000000', a.id)).toBeNull();
  });

  it("deleting an account removes their data but keeps other players' game records", async () => {
    const [a, b] = await Promise.all([user('ann'), user('ben')]);
    const { gameId } = await db.finishGame(finishedGame([{ userId: a.id, name: 'ann' }, { userId: b.id, name: 'ben' }, { userId: null, name: 'Bot', botKind: 'easy' }]));
    await db.createSession(a.id);
    await db.requestFriend(a.id, b.id);
    await db.deleteUser(a.id);
    expect(await db.userById(a.id)).toBeNull();
    expect(await db.listFriends(b.id, () => false)).toEqual([]);
    expect((await db.gamesFor(b.id)).total).toBe(1);
    expect(await db.archivedGame(gameId, b.id)).not.toBeNull();
    expect((await (db as any).db.execute('SELECT COUNT(*) AS n FROM sessions')).rows[0].n).toBe(0);
  });
});

describe('rate limiter', () => {
  it('allows a burst then blocks until the window passes', () => {
    const rl = new RateLimiter(3, 1000);
    expect([1, 2, 3, 4].map(() => rl.allow('k', 0))).toEqual([true, true, true, false]);
    expect(rl.allow('other', 0)).toBe(true);
    expect(rl.allow('k', 1001)).toBe(true);
  });
});

// ------------------------------------------------------------------ HTTP + sockets

let server: GameServer;
let base: string;
const sockets: Socket[] = [];

beforeEach(async () => {
  server = createGameServer({ botDelayMs: 0, port: 0, randomTurnOrder: false, databasePath: ':memory:', devLogin: true, corsOrigin: 'http://localhost:5173', clientUrl: 'http://localhost:5173' });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect();
  await server.close();
});

const ORIGIN = 'http://localhost:5173';
/** A tiny browser: remembers cookies between requests. */
function browser() {
  let cookie = '';
  const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: { origin: ORIGIN, ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair.split('=');
      cookie = cookie.split('; ').filter((x) => x && !x.startsWith(k + '=')).concat(v ? [pair] : []).join('; ');
    }
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
  return { api, get cookie() { return cookie; }, login: (name: string) => api('POST', '/auth/dev', { name }) };
}

describe('sign-in over HTTP', () => {
  it('allows secure session cookies to be sent by the cross-origin frontend', () => {
    const cookie = setCookie('hex_session', 'token', { secure: true });
    expect(cookie).toContain('SameSite=None');
    expect(cookie).toContain('Secure');
    expect(cookie).not.toContain('SameSite=Lax');
  });

  it('reports what is available and who you are', async () => {
    const b = browser();
    expect((await b.api('GET', '/api/session')).json).toEqual({ user: null, providers: { google: false, dev: true } });
    const login = await b.login('Alice');
    expect(login.status).toBe(200);
    const set = login.headers.getSetCookie()[0];
    expect(set).toMatch(/^hex_session=[\w-]+/);
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=']) expect(set).toContain(flag);
    const me = (await b.api('GET', '/api/session')).json.user;
    expect(me).toMatchObject({ displayName: 'Alice', rating: 800, email: 'alice@dev.local' });
    expect(me.friendCode).toMatch(/^[A-Z2-9]{8}$/);
  });

  it('gives the same account back for the same name, and keeps accounts private until signed in', async () => {
    const b1 = browser();
    const b2 = browser();
    const id1 = (await b1.login('Sam')).json.user.id;
    const id2 = (await b2.login('Sam')).json.user.id;
    expect(id1).toBe(id2);
    const anon = browser();
    for (const p of ['/api/me/dashboard', '/api/me/games', '/api/friends', `/api/users/${id1}`]) expect((await anon.api('GET', p)).status).toBe(401);
  });

  it('rejects bad names, wrong content types and foreign origins', async () => {
    const b = browser();
    expect((await b.api('POST', '/auth/dev', { name: 'x' })).status).toBe(400);
    expect((await b.api('POST', '/auth/dev', { name: 123 })).status).toBe(400);
    const res = await fetch(base + '/auth/dev', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'text/plain' }, body: 'name=Al' });
    expect(res.status).toBe(415);
    expect((await b.api('POST', '/auth/dev', { name: 'Mallory' }, { origin: 'http://evil.test' })).status).toBe(403);
    const big = await fetch(base + '/auth/dev', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(20_000) }) });
    expect(big.status).toBe(413);
  });

  it('sends CORS headers (with credentials) only to the configured origin', async () => {
    const ok = await fetch(base + '/api/session', { headers: { origin: ORIGIN } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(ok.headers.get('access-control-allow-credentials')).toBe('true');
    const evil = await fetch(base + '/api/session', { headers: { origin: 'http://evil.test' } });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
    const pre = await fetch(base + '/api/friends', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('DELETE');
    expect((await fetch(base + '/api/friends', { method: 'OPTIONS', headers: { origin: 'http://evil.test' } })).status).toBe(403);
  });

  it('logs out for real: the old cookie stops working', async () => {
    const b = browser();
    await b.login('Alice');
    const old = b.cookie;
    expect((await b.api('GET', '/api/me/dashboard')).status).toBe(200);
    expect((await b.api('POST', '/auth/logout', {})).status).toBe(200);
    expect((await b.api('GET', '/api/session')).json.user).toBeNull();
    const replay = await fetch(base + '/api/me/dashboard', { headers: { cookie: old } });
    expect(replay.status).toBe(401);
  });

  it('Google sign-in is off (501) until configured, dev sign-in is off (404) when disabled', async () => {
    expect((await fetch(base + '/auth/google', { redirect: 'manual' })).status).toBe(501);
    expect((await fetch(base + '/auth/google/callback?code=x&state=y', { redirect: 'manual' })).status).toBe(501);
    const prod = createGameServer({ port: 0, databasePath: ':memory:', devLogin: false });
    const url = `http://127.0.0.1:${await prod.listen(0)}`;
    const res = await fetch(url + '/auth/dev', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Eve' }) });
    expect(res.status).toBe(404);
    expect(((await (await fetch(url + '/api/session')).json()) as any).providers).toEqual({ google: false, dev: false });
    await prod.close();
  });

  it('starts the Google flow with state, nonce and PKCE once configured, and refuses a forged callback', async () => {
    const g = createGameServer({ port: 0, databasePath: ':memory:', google: { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'shh' }, publicUrl: 'http://localhost:3001' });
    const url = `http://127.0.0.1:${await g.listen(0)}`;
    const start = await fetch(url + '/auth/google', { redirect: 'manual' });
    expect(start.status).toBe(302);
    const loc = new URL(start.headers.get('location')!);
    expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(loc.searchParams)).toMatchObject({ client_id: 'cid.apps.googleusercontent.com', redirect_uri: 'http://localhost:3001/auth/google/callback', response_type: 'code', scope: 'openid email profile', code_challenge_method: 'S256' });
    expect(loc.searchParams.get('state')).toBeTruthy();
    const cookie = start.headers.getSetCookie()[0];
    expect(cookie).toContain('HttpOnly');
    const [pair] = cookie.split(';');
    // A callback whose state does not match the cookie must not sign anyone in.
    const forged = await fetch(url + '/auth/google/callback?code=abc&state=forged', { redirect: 'manual', headers: { cookie: pair } });
    expect(forged.status).toBe(302);
    expect(forged.headers.get('location')).toContain('authError=');
    expect(forged.headers.getSetCookie().join(' ')).not.toContain('hex_session=');
    expect(((await (await fetch(url + '/api/session')).json()) as any).providers.google).toBe(true);
    await g.close();
  });
});

describe('profiles, friends and the dashboard over HTTP', () => {
  it('edits the display name, validating it', async () => {
    const b = browser();
    await b.login('Alice');
    expect((await b.api('PATCH', '/api/me', { displayName: 'A' })).status).toBe(400);
    const r = await b.api('PATCH', '/api/me', { displayName: '  Alice <3  ' });
    expect(r.json.user.displayName).toBe('Alice 3');
  });

  it('adds friends by code, accepts, lists them with online status, and shows relations on profiles', async () => {
    const [a, b] = [browser(), browser()];
    const alice = (await a.login('Alice')).json.user;
    const bob = (await b.login('Bob')).json.user;
    expect((await a.api('POST', '/api/friends', { code: 'ZZZZZZZZ' })).status).toBe(404);
    expect((await a.api('POST', '/api/friends', { code: alice.friendCode })).status).toBe(409);
    const sent = await a.api('POST', '/api/friends', { code: bob.friendCode.toLowerCase() });
    expect(sent.json).toMatchObject({ status: 'outgoing', user: { displayName: 'Bob' } });
    expect(JSON.stringify(sent.json)).not.toContain('bob@dev.local'); // never leaks email
    expect((await a.api('POST', '/api/friends', { code: bob.friendCode })).status).toBe(409);

    expect((await a.api('GET', `/api/users/${bob.id}`)).json.relation).toBe('outgoing');
    expect((await b.api('GET', `/api/users/${alice.id}`)).json.relation).toBe('incoming');
    expect((await b.api('GET', `/api/users/${bob.id}`)).json.relation).toBe('self');
    expect((await b.api('GET', '/api/me/dashboard')).json.friends).toMatchObject({ friends: 0, incoming: 1 });

    expect((await a.api('POST', `/api/friends/${bob.id}/accept`, {})).status).toBe(404); // not yours to accept
    expect((await b.api('POST', `/api/friends/${alice.id}/accept`, {})).status).toBe(200);
    const list = (await a.api('GET', '/api/friends')).json;
    expect(list).toEqual([expect.objectContaining({ status: 'friend', user: expect.objectContaining({ displayName: 'Bob', rating: 800, online: false }) })]);
    expect(JSON.stringify(list)).not.toContain('@dev.local');

    // Presence follows an open socket.
    const s = connect(base, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { cookie: b.cookie } });
    sockets.push(s);
    await new Promise<void>((res) => s.on('connect', () => res()));
    expect((await a.api('GET', '/api/friends')).json[0].user.online).toBe(true);
    expect((await a.api('GET', '/api/me/dashboard')).json.friends.onlineNow.map((u: any) => u.displayName)).toEqual(['Bob']);
    s.disconnect();
    await sleep(100);
    expect((await a.api('GET', '/api/friends')).json[0].user.online).toBe(false);

    expect((await a.api('DELETE', `/api/friends/${bob.id}`)).status).toBe(200);
    expect((await a.api('DELETE', `/api/friends/${bob.id}`)).status).toBe(404);
    expect((await a.api('GET', '/api/friends')).json).toEqual([]);
  });

  it("shows another player's public profile without their email, and 404s for strangers", async () => {
    const [a, b] = [browser(), browser()];
    await a.login('Alice');
    const bob = (await b.login('Bob')).json.user;
    const p = (await a.api('GET', `/api/users/${bob.id}`)).json;
    expect(p.user).toMatchObject({ displayName: 'Bob', rating: 800 });
    expect(JSON.stringify(p)).not.toMatch(/email|friendCode|@/);
    expect(p.stats.games).toBe(0);
    expect((await a.api('GET', '/api/users/00000000-0000-0000-0000-000000000000')).status).toBe(404);
    expect((await a.api('GET', '/api/users/not-a-uuid')).status).toBe(404);
  });

  it('deletes an account on request and signs out', async () => {
    const b = browser();
    const me = (await b.login('Alice')).json.user;
    expect((await b.api('DELETE', '/api/me', undefined)).status).toBe(200);
    expect((await b.api('GET', '/api/session')).json.user).toBeNull();
    const again = (await b.login('Alice')).json.user;
    expect(again.id).not.toBe(me.id); // a brand-new account
  });
});

// ------------------------------------------------------------- a real game, signed in

const connected = (s: Socket) => new Promise<Socket>((res, rej) => (s.on('connect', () => res(s)), s.on('connect_error', rej)));
const call = <T = any>(s: Socket, event: string, payload?: unknown): Promise<T> =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`no ack for ${event}`)), 10_000);
    s.emit(event, payload, (r: T) => (clearTimeout(t), res(r)));
  });

const PRIORITY = ['ROLL_DICE', 'DISCARD', 'MOVE_ROBBER', 'STEAL', 'PLACE_SETTLEMENT', 'PLACE_ROAD', 'BUILD_CITY', 'BUILD_SETTLEMENT', 'BUY_DEV_CARD', 'BUILD_ROAD', 'REJECT_TRADE', 'END_TURN', 'END_SPECIAL_BUILD'];

describe('a signed-in game', () => {
  async function playToEnd(b: ReturnType<typeof browser> | null, name: string) {
    const s = connect(base, { transports: ['websocket'], forceNew: true, reconnection: false, ...(b ? { extraHeaders: { cookie: b.cookie } } : {}) });
    sockets.push(s);
    await connected(s);
    let over: any = null;
    s.on('game:over', (o: any) => (over = o));
    const ack = await call(s, 'room:create', { name, seats: 3, seatConfig: ['bot-medium', 'bot-easy'] });
    expect(ack.ok).toBe(true);
    await call(s, 'room:start');
    const t0 = Date.now();
    while (!over) {
      if (Date.now() - t0 > 60_000) throw new Error('game did not finish');
      const r = await call(s, 'game:legalMoves');
      const move = r.ok ? PRIORITY.map((t) => r.moves.find((m: Action) => m.type === t)).find(Boolean) : undefined;
      if (move) await call(s, 'game:action', { action: move });
      else await sleep(5);
    }
    return { s, ack, over };
  }

  it('uses the account name, saves the game, rates the player, and lets them reopen it', async () => {
    const b = browser();
    const me = (await b.login('Ann The Host')).json.user;
    const { ack, over } = await playToEnd(b, 'ignored typed name');
    expect(ack.room.seats[0]).toMatchObject({ name: 'Ann The Host', userId: me.id, rating: 800 });

    expect(over.gameId).toMatch(/^[0-9a-f-]{36}$/);
    expect(over.ratings.p1).toMatchObject({ rated: true, before: 800 });
    expect(over.ratings.p2).toMatchObject({ rated: false, before: 1000 }); // medium bot
    expect(over.ratings.p3).toMatchObject({ rated: false, before: 600 }); // easy bot
    expect(over.ratings.p1.after).toBe(800 + over.ratings.p1.delta);

    const dash = (await b.api('GET', '/api/me/dashboard')).json;
    expect(dash.user.rating).toBe(over.ratings.p1.after);
    expect(dash.user.ratedGames).toBe(1);
    expect(dash.stats.games).toBe(1);
    expect(dash.recent[0]).toMatchObject({ id: over.gameId, roomCode: ack.code, players: 3, rated: true, ratingDelta: over.ratings.p1.delta });
    expect(dash.ratingHistory).toHaveLength(1);

    const page = (await b.api('GET', '/api/me/games?limit=5&result=' + (dash.recent[0].won ? 'won' : 'lost'))).json;
    expect(page.total).toBe(1);

    const arch = (await b.api('GET', `/api/games/${over.gameId}`)).json;
    expect(arch.over.scorecards).toHaveLength(3);
    expect(arch.board.hexes).toHaveLength(19);
    expect(arch.accounts).toEqual({ p1: me.id, p2: null, p3: null });
    expect(arch.over.ratings.p1.delta).toBe(over.ratings.p1.delta);
    expect(arch.over.replay.moves.length).toBeGreaterThan(50);

    // Nobody else can open it.
    const other = browser();
    await other.login('Mallory');
    expect((await other.api('GET', `/api/games/${over.gameId}`)).status).toBe(404);
    expect((await browser().api('GET', `/api/games/${over.gameId}`)).status).toBe(401);
  }, 90_000);

  it('plays as a guest with no rating change and no account attached', async () => {
    const { over } = await playToEnd(null, 'Guesty');
    expect(over.ratings?.p1?.rated ?? false).toBe(false);
    expect(over.scorecards).toHaveLength(3); // the analysis still works for guests
    expect((await (server.db as any).db.execute('SELECT COUNT(*) AS n FROM game_players WHERE user_id IS NOT NULL')).rows[0].n).toBe(0);
  }, 90_000);

  it('does not let one account take two seats in a room', async () => {
    const b = browser();
    await b.login('Ann');
    const mk = () => {
      const s = connect(base, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { cookie: b.cookie } });
      sockets.push(s);
      return s;
    };
    const s1 = await connected(mk());
    const ack = await call(s1, 'room:create', { name: 'x', seats: 3, seatConfig: ['open', 'open'] });
    const s2 = await connected(mk());
    expect(await call(s2, 'room:join', { code: ack.code, name: 'again' })).toMatchObject({ ok: false, error: 'you are already in this room' });
  });
});
