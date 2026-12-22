import {
  type Action,
  type ActionLogEntry,
  type BoardMode,
  type BotAgent,
  type BotKind,
  type GameState,
  type RatingChange,
  type PlayerId,
  analyzeMistakes,
  buildAwards,
  buildReplay,
  buildStats,
  createBot,
  createGame,
  generateScorecards,
  getLegalMoves,
  modeForPlayerCount,
  pendingActors,
  publicViewFor,
  redactLogEntry,
  tryApplyAction,
} from '@hex/shared';
import { canonicalizeAction } from './actions';
import { DEFAULT_TURN_LIMITS, LIMITS, type RoomSettings, type TurnLimits } from './config';
import type { FinishedGame } from './accounts/db';
import type { DeadlineKind, DeadlineView, GameOverPayload, GameResults, GameStatePayload, RoomStatus, RoomView, SeatConfig, SeatView } from './protocol';
import { newToken, reseedForAction, secureSeed, secureShuffle, tokensEqual } from './secure';

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Sends one event to one socket. The transport (socket.io) is injected so Room stays testable. */
export type Emit = (socketId: string, event: string, payload: unknown) => void;

export interface Seat {
  index: number;
  playerId: PlayerId;
  kind: 'open' | 'human' | 'bot';
  botKind: BotKind | null;
  name: string;
  /** Signed-in account sitting here (kept if a bot takes over, so the result still counts). */
  userId: string | null;
  rating: number | null;
  /** Secret reconnect token. Only ever sent to the seat's own owner, once, in an ack. */
  token: string | null;
  socketId: string | null;
  connected: boolean;
  /** A bot is standing in for this (disconnected) human. */
  botFilled: boolean;
  /** Present when a bot controls this seat (kind 'bot' or botFilled). */
  bot: BotAgent | null;
  fillTimer: ReturnType<typeof setTimeout> | null;
}

const LEGAL_MOVES_CAP = 500;

export class Room {
  readonly mode: BoardMode;
  status: RoomStatus = 'lobby';
  hostSeat = 0;
  readonly seats: Seat[];
  /** Authoritative game state. Never sent to clients as-is; exposed for tests and admin tooling. */
  state: GameState | null = null;
  results: GameResults | null = null;
  /** PRNG seeds the server injected before random actions, kept for audit/replay. */
  readonly rngAudit: { seq: number; seed: number }[] = [];
  lastActivity = Date.now();
  startedAt = 0;
  /** Set by the manager when accounts are on: saves the game and returns rating changes. */
  hooks: { finished?: (g: FinishedGame) => Promise<{ gameId: string; ratings: Record<string, RatingChange> } | null> } = {};
  private saved: { gameId: string; ratings: Record<string, RatingChange> } | null = null;
  /** Set if a bot could not produce a legal move; the game is stuck and the room should be inspected. */
  stalled: string | null = null;
  /** Per-human time limits; the server acts for a human who runs out of time. */
  limits: TurnLimits = { ...DEFAULT_TURN_LIMITS };
  /** Seat order is lobby order; turn order is shuffled when the game starts (the host is not always first). */
  randomTurnOrder = true;

  /** Active clocks by key: at most one for setup, plus one per open deal waiting on a human. */
  private deadlines = new Map<string, { key: string; kind: DeadlineKind; tradeId?: number; playerIds: PlayerId[]; at: number; ms: number; timer: ReturnType<typeof setTimeout> }>();

  private botTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(
    readonly code: string,
    readonly seatCount: number,
    public settings: RoomSettings,
    private readonly emit: Emit,
  ) {
    const mode = modeForPlayerCount(seatCount);
    if (!mode) throw new Error(`unsupported seat count ${seatCount}`);
    this.mode = mode;
    this.seats = Array.from({ length: seatCount }, (_, i) => ({
      index: i,
      playerId: `p${i + 1}`,
      kind: 'open',
      botKind: null,
      name: 'Open',
      userId: null,
      rating: null,
      token: null,
      socketId: null,
      connected: false,
      botFilled: false,
      bot: null,
      fillTimer: null,
    }));
  }

  // ------------------------------------------------------------------ views

  roomView(): RoomView {
    return {
      code: this.code,
      status: this.status,
      mode: this.mode,
      seatCount: this.seatCount,
      hostSeat: this.hostSeat,
      settings: { ...this.settings },
      seats: this.seats.map(
        (s): SeatView => ({
          index: s.index,
          playerId: s.playerId,
          name: s.name,
          kind: s.kind,
          botKind: s.botKind,
          userId: s.userId,
          rating: s.rating,
          connected: s.kind === 'bot' || s.connected,
          botFilled: s.botFilled,
        }),
      ),
    };
  }

  connectedHumans(): number {
    return this.seats.filter((s) => s.kind === 'human' && s.connected).length;
  }

  private touch(): void {
    this.lastActivity = Date.now();
  }

  private sendTo(seat: Seat, event: string, payload: unknown): void {
    if (seat.socketId && seat.connected) this.emit(seat.socketId, event, payload);
  }

  private broadcastRoom(): void {
    const view = this.roomView();
    for (const s of this.seats) this.sendTo(s, 'room:update', view);
  }

  private statePayload(seat: Seat, entry: ActionLogEntry | null, includeBoard: boolean): GameStatePayload {
    const state = this.state!;
    return {
      seq: state.actionLog.length,
      view: publicViewFor(state, seat.playerId, { includeBoard }),
      entry: entry ? redactLogEntry(entry, seat.playerId, state.phase === 'gameOver') : null,
      ...this.deadlineViews(),
    };
  }

  /** Full sanitized state including the board: for start, resume and sync. */
  sendFullState(seat: Seat): void {
    if (this.state) this.sendTo(seat, 'game:state', this.statePayload(seat, null, true));
  }

  private broadcastState(entry: ActionLogEntry): void {
    for (const s of this.seats) if (s.kind === 'human') this.sendTo(s, 'game:state', this.statePayload(s, entry, false));
  }

  private sendOver(seat: Seat): void {
    if (!this.results || !this.state) return;
    const payload: GameOverPayload = {
      ...this.results,
      view: publicViewFor(this.state, seat.playerId, { includeBoard: false }),
      ...(this.saved ? { ratings: this.saved.ratings, gameId: this.saved.gameId } : {}),
    };
    this.sendTo(seat, 'game:over', payload);
  }

  // ---------------------------------------------------------------- lobby

  join(name: string, account?: { id: string; rating: number }): Result<{ seat: number; token: string }> {
    if (this.status !== 'lobby') return fail('game already started');
    if (account && this.seats.some((s) => s.userId === account.id)) return fail('you are already in this room');
    const seat = this.seats.find((s) => s.kind === 'open');
    if (!seat) return fail('room is full');
    seat.kind = 'human';
    seat.botKind = null;
    seat.bot = null;
    seat.name = name;
    seat.userId = account?.id ?? null;
    seat.rating = account?.rating ?? null;
    seat.token = newToken();
    this.touch();
    return { ok: true, seat: seat.index, token: seat.token };
  }

  configureSeat(by: number, index: unknown, config: unknown): Result {
    if (by !== this.hostSeat) return fail('only the host can change seats');
    if (this.status !== 'lobby') return fail('game already started');
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= this.seatCount) return fail('no such seat');
    const seat = this.seats[index];
    if (seat.kind === 'human') return fail('seat is occupied by a player');
    if (!this.applySeatConfig(seat, config as SeatConfig)) return fail('unknown seat config');
    this.touch();
    this.broadcastRoom();
    return { ok: true };
  }

  /** Used by configureSeat and room creation. Unknown values leave the seat untouched. */
  applySeatConfig(seat: Seat, config: SeatConfig): boolean {
    if (config === 'open') {
      seat.kind = 'open';
      seat.botKind = null;
      seat.name = 'Open';
      seat.userId = null;
      seat.rating = null;
      return true;
    }
    if (config === 'bot-easy' || config === 'bot-medium') {
      seat.kind = 'bot';
      seat.botKind = config === 'bot-easy' ? 'easy' : 'medium';
      seat.name = `Bot ${seat.index + 1} (${seat.botKind === 'easy' ? 'Easy' : 'Medium'})`;
      seat.token = null;
      return true;
    }
    return false;
  }

  updateSettings(by: number, patch: unknown): Result {
    if (by !== this.hostSeat) return fail('only the host can change settings');
    if (typeof patch !== 'object' || patch === null) return fail('invalid settings');
    const p = patch as Record<string, unknown>;
    const next = { ...this.settings };
    if (p.botDelayMs !== undefined) {
      const v = p.botDelayMs;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < LIMITS.botDelayMs.min || v > LIMITS.botDelayMs.max) {
        return fail(`botDelayMs must be an integer ${LIMITS.botDelayMs.min}-${LIMITS.botDelayMs.max}`);
      }
      next.botDelayMs = v;
    }
    if (p.disconnectGraceMs !== undefined) {
      const v = p.disconnectGraceMs;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < LIMITS.disconnectGraceMs.min || v > LIMITS.disconnectGraceMs.max) {
        return fail(`disconnectGraceMs must be an integer ${LIMITS.disconnectGraceMs.min}-${LIMITS.disconnectGraceMs.max}`);
      }
      next.disconnectGraceMs = v;
    }
    if (p.botFillOnDisconnect !== undefined) {
      if (typeof p.botFillOnDisconnect !== 'boolean') return fail('botFillOnDisconnect must be a boolean');
      next.botFillOnDisconnect = p.botFillOnDisconnect;
    }
    if (p.fillBotKind !== undefined) {
      if (p.fillBotKind !== 'easy' && p.fillBotKind !== 'medium') return fail('fillBotKind must be "easy" or "medium"');
      next.fillBotKind = p.fillBotKind;
    }
    if (p.specialBuildPhase !== undefined) {
      if (typeof p.specialBuildPhase !== 'boolean') return fail('specialBuildPhase must be a boolean');
      if (this.status !== 'lobby') return fail('the Special Building Phase cannot be changed once the game has started');
      next.specialBuildPhase = p.specialBuildPhase;
    }
    this.settings = next;
    this.touch();
    this.reconcileFill();
    this.broadcastRoom();
    return { ok: true };
  }

  start(by: number): Result {
    if (by !== this.hostSeat) return fail('only the host can start the game');
    if (this.status !== 'lobby') return fail('game already started');
    if (this.seats.some((s) => s.kind === 'open')) return fail('every seat must be a player or a bot before starting');
    const absent = this.seats.find((s) => s.kind === 'human' && !s.connected);
    if (absent) return fail(`waiting for ${absent.name} to reconnect`);

    // The seed (and therefore the board) comes from the server's CSPRNG; clients never supply one.
    const turnOrder = this.randomTurnOrder ? secureShuffle(this.seats) : this.seats;
    let state = createGame({ players: turnOrder.map((s) => ({ id: s.playerId, name: s.name })), seed: secureSeed(), specialBuildPhase: this.settings.specialBuildPhase });
    // Re-shuffle the development deck with full-entropy draws: the engine's 32-bit seed could
    // otherwise be recovered from the visible board and used to read the deck order.
    state = { ...state, devDeck: secureShuffle(state.devDeck), rng: secureSeed() };
    this.state = state;
    for (const s of this.seats) if (s.kind === 'bot') s.bot = createBot(s.botKind!, secureSeed());
    this.status = 'playing';
    this.startedAt = Date.now();
    this.touch();
    this.syncDeadline();
    this.broadcastRoom();
    for (const s of this.seats) if (s.kind === 'human') this.sendFullState(s);
    this.scheduleBots();
    return { ok: true };
  }

  // ------------------------------------------------------- connect / resume

  /** The seat whose reconnect token matches, or null. Constant-time per comparison. */
  resume(token: unknown): number | null {
    if (typeof token !== 'string' || token.length === 0 || token.length > 128) return null;
    let found: number | null = null;
    for (const s of this.seats) {
      if (s.token !== null && tokensEqual(s.token, token)) found = s.index;
    }
    return found;
  }

  /**
   * Binds a socket to a seat. Returns the socket id this replaced (so the caller can
   * tell the old tab it was superseded). Reclaims the seat from a stand-in bot.
   */
  attach(index: number, socketId: string): string | null {
    const seat = this.seats[index];
    const previous = seat.connected && seat.socketId && seat.socketId !== socketId ? seat.socketId : null;
    seat.socketId = socketId;
    seat.connected = true;
    if (seat.fillTimer) {
      clearTimeout(seat.fillTimer);
      seat.fillTimer = null;
    }
    if (seat.botFilled) {
      seat.botFilled = false;
      seat.bot = null;
    }
    this.touch();
    this.broadcastRoom();
    if (this.status === 'playing') this.sendFullState(seat);
    if (this.status === 'finished') {
      this.sendFullState(seat);
      this.sendOver(seat);
    }
    this.scheduleBots();
    return previous;
  }

  detach(socketId: string): void {
    const seat = this.seats.find((s) => s.socketId === socketId);
    if (!seat) return;
    seat.socketId = null;
    seat.connected = false;
    this.touch();
    if (this.status === 'playing') this.armFill(seat);
    this.broadcastRoom();
  }

  /**
   * Gives up a seat for good. In the lobby the seat reopens (host passes to the next human).
   * Mid-game a bot takes over permanently and the token stops working. Returns true when no
   * human seats remain, i.e. the room should be closed.
   */
  leave(index: number): boolean {
    const seat = this.seats[index];
    if (this.status === 'lobby') {
      seat.kind = 'open';
      seat.name = 'Open';
      seat.userId = null;
      seat.rating = null;
      seat.token = null;
      seat.socketId = null;
      seat.connected = false;
      if (index === this.hostSeat) {
        const nextHost = this.seats.find((s) => s.kind === 'human');
        if (nextHost) this.hostSeat = nextHost.index;
      }
    } else if (this.status === 'playing') {
      if (seat.fillTimer) clearTimeout(seat.fillTimer);
      seat.fillTimer = null;
      seat.kind = 'bot';
      seat.botKind = this.settings.fillBotKind;
      seat.name = `${seat.name} (bot)`;
      seat.token = null;
      seat.socketId = null;
      seat.connected = false;
      seat.botFilled = false;
      seat.bot = createBot(seat.botKind, secureSeed());
      this.scheduleBots();
    } else {
      seat.socketId = null;
      seat.connected = false;
    }
    this.touch();
    this.broadcastRoom();
    return !this.seats.some((s) => s.kind === 'human');
  }

  // -------------------------------------------------------------- bot fill

  private armFill(seat: Seat): void {
    if (!this.settings.botFillOnDisconnect) return;
    if (seat.kind !== 'human' || seat.connected || seat.botFilled || seat.fillTimer || this.status !== 'playing') return;
    if (this.settings.disconnectGraceMs <= 0) {
      this.fillSeat(seat);
      return;
    }
    seat.fillTimer = setTimeout(() => this.fillSeat(seat), this.settings.disconnectGraceMs);
    seat.fillTimer.unref?.();
  }

  private fillSeat(seat: Seat): void {
    seat.fillTimer = null;
    if (this.destroyed || this.status !== 'playing' || seat.kind !== 'human' || seat.connected || seat.botFilled) return;
    seat.botFilled = true;
    seat.bot = createBot(this.settings.fillBotKind, secureSeed());
    this.touch();
    this.broadcastRoom();
    this.scheduleBots();
  }

  /** Re-evaluates fill timers after the setting (or grace period) changed. */
  private reconcileFill(): void {
    for (const s of this.seats) {
      if (this.settings.botFillOnDisconnect) this.armFill(s);
      else if (s.fillTimer) {
        clearTimeout(s.fillTimer);
        s.fillTimer = null;
      }
    }
  }

  // ----------------------------------------------------------------- game

  /** A human player's action. The payload is untrusted: canonicalized, then validated by the engine. */
  handleAction(index: number, raw: unknown): Result {
    if (this.status !== 'playing' || !this.state) return fail('game is not in progress');
    const seat = this.seats[index];
    if (seat.kind !== 'human' || seat.bot) return fail('this seat is controlled by a bot');
    const action = canonicalizeAction(raw);
    if (!action) return fail('malformed action');
    if (action.playerId !== seat.playerId) return fail('cannot act for another player');
    return this.applyAction(action);
  }

  legalMovesFor(index: number): Result<{ moves: Action[]; truncated: boolean }> {
    if (this.status !== 'playing' || !this.state) return fail('game is not in progress');
    const seat = this.seats[index];
    if (seat.kind !== 'human') return fail('not a player seat');
    const moves = getLegalMoves(this.state, seat.playerId);
    return { ok: true, moves: moves.slice(0, LEGAL_MOVES_CAP), truncated: moves.length > LEGAL_MOVES_CAP };
  }

  private applyAction(action: Action): Result {
    const before = this.state!;
    const { state: seeded, seed } = reseedForAction(before, action);
    const r = tryApplyAction(seeded, action);
    if (!r.ok) return fail(r.error);
    if (seed !== null) this.rngAudit.push({ seq: before.actionLog.length, seed });
    this.state = r.state;
    this.touch();
    this.syncDeadline();
    this.broadcastState(r.state.actionLog[r.state.actionLog.length - 1]);
    if (r.state.phase === 'gameOver') this.finish();
    else this.scheduleBots();
    return { ok: true };
  }

  private finish(): void {
    const state = this.state!;
    this.status = 'finished';
    this.clearDeadline();
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
    try {
      const scorecards = generateScorecards(state);
      const mistakes = Object.fromEntries(state.players.map((p) => [p.id, analyzeMistakes(p.id, state.actionLog, state)]));
      const stats = buildStats(state, scorecards, mistakes);
      this.results = {
        winner: state.winner,
        turns: state.turn,
        scorecards,
        mistakes,
        stats,
        awards: buildAwards(scorecards, stats),
        replay: buildReplay(state, Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq))),
      };
    } catch (e) {
      // Analytics must never take the game down: report an empty audit instead.
      console.error(`[room ${this.code}] analytics failed`, e);
      this.results = { winner: state.winner, turns: state.turn, scorecards: [], mistakes: {}, stats: { rolls: 0, diceCounts: Array(13).fill(0), diceExpected: Array(13).fill(0), players: [] }, awards: [], replay: buildReplay(state) };
    }
    void this.saveGame(state).then(() => {
      this.broadcastRoom();
      for (const s of this.seats) if (s.kind === 'human') this.sendOver(s);
    });
  }

  /** Stores the finished game and applies ratings. A storage failure must never break the game. */
  private async saveGame(state: GameState): Promise<void> {
    const results = this.results;
    if (!this.hooks.finished || !results || results.scorecards.length === 0) return;
    try {
      this.saved = await this.hooks.finished({
        roomCode: this.code,
        mode: this.mode,
        startedAt: this.startedAt,
        endedAt: Date.now(),
        turns: results.turns,
        winner: results.winner,
        seats: this.seats.map((s) => ({ playerId: s.playerId, seat: s.index, userId: s.userId, name: s.name, botKind: s.kind === 'bot' ? s.botKind : null })),
        scorecards: results.scorecards,
        mistakes: results.mistakes,
        stats: results.stats,
        archive: (ratings, gameId) => ({
          id: gameId,
          roomCode: this.code,
          mode: this.mode,
          playedAt: Date.now(),
          over: { ...results, view: publicViewFor(state, null, { includeBoard: false }), ratings, gameId },
          board: state.board,
          accounts: Object.fromEntries(this.seats.map((s) => [s.playerId, s.userId])),
        }),
      });
    } catch (e) {
      console.error(`[room ${this.code}] could not save the game`, e);
    }
  }

  // ------------------------------------------------------------ time limits

  private humanSeat(pid: PlayerId): Seat | null {
    const seat = this.seats.find((s) => s.playerId === pid);
    return seat && seat.kind === 'human' && !seat.bot ? seat : null;
  }

  /** Every clock that should be running now: the setup placement, and one per open deal waiting on a human. */
  private wantedDeadlines(): { key: string; kind: DeadlineKind; tradeId?: number; playerIds: PlayerId[]; ms: number }[] {
    const s = this.state;
    if (!s || this.status !== 'playing') return [];
    if (s.phase === 'setup' && s.setup) {
      const pid = pendingActors(s)[0];
      if (!pid || !this.humanSeat(pid)) return [];
      const settlement = s.setup.step === 'settlement';
      const ms = settlement ? this.limits.setupSettlementMs : this.limits.setupRoadMs;
      return ms > 0 ? [{ key: `setup:${s.actionLog.length}`, kind: settlement ? 'setupSettlement' : 'setupRoad', playerIds: [pid], ms }] : [];
    }
    const out: { key: string; kind: DeadlineKind; tradeId?: number; playerIds: PlayerId[]; ms: number }[] = [];
    if (s.phase === 'main' && this.limits.tradeMs > 0) {
      for (const t of s.trades) {
        // A counter-offer waits on the turn player; an ordinary offer on whoever has not answered yet.
        const waiting = t.counterBy ? [t.from] : t.to.filter((id) => t.responses[id] === 'pending');
        const humans = waiting.filter((id) => this.humanSeat(id));
        if (humans.length > 0) out.push({ key: `trade:${t.id}`, kind: 'trade', tradeId: t.id, playerIds: humans, ms: this.limits.tradeMs });
      }
    }
    return out;
  }

  /** Arms, keeps or clears the timers so they match the current state. A deal's clock starts when it opens and is never reset. */
  private syncDeadline(): void {
    const wanted = this.wantedDeadlines();
    const keys = new Set(wanted.map((w) => w.key));
    for (const [key, d] of this.deadlines) {
      if (keys.has(key)) continue;
      clearTimeout(d.timer);
      this.deadlines.delete(key);
    }
    for (const w of wanted) {
      const existing = this.deadlines.get(w.key);
      if (existing) {
        existing.playerIds = w.playerIds; // same clock, fewer people left on it
        continue;
      }
      const timer = setTimeout(() => this.onDeadline(w.key), w.ms);
      timer.unref?.();
      this.deadlines.set(w.key, { ...w, at: Date.now() + w.ms, timer });
    }
  }

  private clearDeadline(): void {
    for (const d of this.deadlines.values()) clearTimeout(d.timer);
    this.deadlines.clear();
  }

  private deadlineViews(): { deadline: DeadlineView | null; tradeDeadlines: DeadlineView[] } {
    const now = Date.now();
    const view = (d: { kind: DeadlineKind; tradeId?: number; playerIds: PlayerId[]; at: number; ms: number }): DeadlineView => ({
      kind: d.kind,
      ...(d.tradeId !== undefined ? { tradeId: d.tradeId } : {}),
      playerIds: [...d.playerIds],
      remainingMs: Math.max(0, d.at - now),
      totalMs: d.ms,
    });
    const all = [...this.deadlines.values()];
    const setup = all.find((d) => d.kind !== 'trade');
    return { deadline: setup ? view(setup) : null, tradeDeadlines: all.filter((d) => d.kind === 'trade').map(view) };
  }

  /** Time ran out: place for a stalling setup player, decline for a stalling trade responder. */
  private onDeadline(key: string): void {
    const d = this.deadlines.get(key);
    if (!d || this.destroyed || this.status !== 'playing' || !this.state) return;
    this.deadlines.delete(key);
    if (d.kind === 'trade') {
      const t = this.state.trades.find((x) => x.id === d.tradeId);
      if (!t) return;
      if (t.counterBy) {
        this.applyAction({ type: 'CANCEL_TRADE', playerId: t.from, tradeId: t.id });
        return;
      }
      for (const pid of d.playerIds) {
        const cur = this.state?.trades.find((x) => x.id === t.id);
        if (!cur || cur.responses[pid] !== 'pending') continue;
        this.applyAction({ type: 'REJECT_TRADE', playerId: pid, tradeId: t.id });
      }
      return;
    }
    const pid = d.playerIds[0];
    let action: Action | undefined;
    try {
      action = createBot('medium', secureSeed()).chooseAction(this.state, pid);
    } catch {
      action = getLegalMoves(this.state, pid)[0];
    }
    if (action) this.applyAction(action);
  }

  // ------------------------------------------------------------ bot runner

  private nextBotSeat(): Seat | null {
    if (!this.state) return null;
    for (const pid of pendingActors(this.state)) {
      const seat = this.seats.find((s) => s.playerId === pid);
      if (seat?.bot) return seat;
    }
    return null;
  }

  private scheduleBots(): void {
    if (this.destroyed || this.status !== 'playing' || this.botTimer || this.stalled) return;
    if (!this.nextBotSeat()) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      this.runBotStep();
    }, this.settings.botDelayMs);
    this.botTimer.unref?.();
  }

  private runBotStep(): void {
    if (this.destroyed || this.status !== 'playing' || !this.state) return;
    const seat = this.nextBotSeat();
    if (!seat?.bot) return;
    let action: Action | undefined;
    try {
      action = seat.bot.chooseAction(this.state, seat.playerId);
    } catch (e) {
      console.error(`[room ${this.code}] bot ${seat.playerId} failed`, e);
      action = getLegalMoves(this.state, seat.playerId)[0];
    }
    const r = action ? this.applyAction(action) : fail('bot has no legal move');
    if (!r.ok) {
      // Never loop on a bot that cannot move: park the room and leave a trace.
      this.stalled = `bot ${seat.playerId}: ${r.error}`;
      console.error(`[room ${this.code}] stalled: ${this.stalled}`);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.clearDeadline();
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
    for (const s of this.seats) {
      if (s.fillTimer) clearTimeout(s.fillTimer);
      s.fillTimer = null;
    }
  }
}
