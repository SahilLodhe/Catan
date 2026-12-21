import type { Action } from '@hex/shared';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGameServer, type GameServer } from '../src/server';
import { sleep, waitFor } from './util';

let server: GameServer;
let url: string;
const clients: Socket[] = [];

beforeEach(async () => {
  server = createGameServer({ botDelayMs: 0, port: 0, randomTurnOrder: false });
  url = `http://127.0.0.1:${await server.listen(0)}`;
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.disconnect();
  await server.close();
});

function client(): Socket {
  const s = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  clients.push(s);
  return s;
}
const connected = (s: Socket) => new Promise<Socket>((res, rej) => (s.on('connect', () => res(s)), s.on('connect_error', rej)));
const call = <T = any>(s: Socket, event: string, payload?: unknown): Promise<T> =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`no ack for ${event}`)), 10_000);
    s.emit(event, payload, (r: T) => (clearTimeout(t), res(r)));
  });
const once = <T = any>(s: Socket, event: string, timeoutMs = 10_000): Promise<T> =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timed out waiting for ${event}`)), timeoutMs);
    s.once(event, (p: T) => (clearTimeout(t), res(p)));
  });

/** Opens a socket, creates a room, returns everything the host needs. */
async function host(body: Record<string, unknown>) {
  const s = await connected(client());
  const ack = await call(s, 'room:create', { name: 'Ann', ...body });
  return { s, ack };
}

describe('lobby over the wire', () => {
  it('creates, joins, seats humans and bots, and enforces host-only controls', async () => {
    const { s: a, ack } = await host({ seats: 3, seatConfig: ['open', 'open'] });
    expect(ack).toMatchObject({ ok: true, seat: 0 });
    expect(ack.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(typeof ack.token).toBe('string');
    expect(ack.room.seats.map((x: any) => x.kind)).toEqual(['human', 'open', 'open']);
    expect(JSON.stringify(ack.room)).not.toContain(ack.token); // the room view never carries tokens

    const b = await connected(client());
    const seenByHost = once(a, 'room:update');
    const joined = await call(b, 'room:join', { code: ack.code.toLowerCase(), name: 'Bob' });
    expect(joined).toMatchObject({ ok: true, seat: 1 });
    expect((await seenByHost).seats[1]).toMatchObject({ name: 'Bob', kind: 'human', connected: true });

    expect(await call(b, 'room:configureSeat', { seat: 2, config: 'bot-easy' })).toMatchObject({ ok: false, error: 'only the host can change seats' });
    expect(await call(b, 'room:start')).toMatchObject({ ok: false });
    expect(await call(a, 'room:configureSeat', { seat: 2, config: 'bot-easy' })).toEqual({ ok: true });
    const late = await connected(client());
    expect(await call(late, 'room:join', { code: ack.code, name: 'Cy' })).toMatchObject({ ok: false, error: 'room is full' });
    expect(await call(late, 'room:join', { code: 'ZZZZZ', name: 'Cy' })).toMatchObject({ ok: false, error: 'no such room' });
    expect(await call(a, 'room:start')).toEqual({ ok: true });
  });

  it('rejects malformed requests without crashing the server', async () => {
    const s = await connected(client());
    for (const [ev, p] of [
      ['room:create', null],
      ['room:create', 'x'],
      ['room:create', { name: 'x', seats: 99 }],
      ['room:create', { name: 'x', seats: 3, seatConfig: ['bot-hard'] }],
      ['room:create', { name: 'x', seats: 3, settings: { botDelayMs: -5 } }],
      ['room:join', null],
      ['room:resume', { code: 1, token: {} }],
      ['game:action', { action: { type: 'ROLL_DICE', playerId: 'p1' } }],
      ['game:legalMoves', undefined],
      ['room:start', undefined],
    ] as const) {
      expect(await call(s, ev, p), `${ev} ${JSON.stringify(p)}`).toMatchObject({ ok: false });
    }
    expect(((await (await fetch(`${url}/health`)).json()) as { ok: boolean }).ok).toBe(true);
    expect(server.manager.size).toBe(0);
  });

  it('resumes a session by token on a new socket and boots the old one', async () => {
    const { s: a, ack } = await host({ seats: 3, seatConfig: ['bot-easy', 'bot-easy'] });
    const replaced = once(a, 'session:replaced');
    const fresh = await connected(client());

    expect(await call(fresh, 'room:resume', { code: ack.code, token: ack.token + 'x' })).toMatchObject({ ok: false, error: 'invalid room or session token' });
    expect(await call(fresh, 'room:resume', { code: 'NOPE1', token: ack.token })).toMatchObject({ ok: false, error: 'invalid room or session token' });
    const r = await call(fresh, 'room:resume', { code: ack.code, token: ack.token });
    expect(r).toMatchObject({ ok: true, seat: 0, status: 'lobby' });
    await replaced;
    // The old socket lost its session; the new one is the host now.
    expect(await call(a, 'room:start')).toMatchObject({ ok: false, error: 'not in a room' });
    expect(await call(fresh, 'room:start')).toEqual({ ok: true });
  });
});

describe('RNG is server-authoritative', () => {
  it('ignores a client-supplied seed: identical requests still get different boards', async () => {
    const layouts: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { s } = await host({ seats: 3, seatConfig: ['bot-easy', 'bot-easy'], seed: 1234, settings: { botDelayMs: 60_000 } });
      const state = once(s, 'game:state');
      await call(s, 'room:start');
      const { view } = await state;
      layouts.push(view.board.hexes.map((h: any) => `${h.terrain}${h.token}`).join());
    }
    expect(new Set(layouts).size).toBe(3);
  });
});

/** Plays one human seat over the wire with a simple building-first policy, auditing every message. */
class HumanPlayer {
  violations: string[] = [];
  over: any = null;
  states = 0;
  rejected = 0;
  actions = 0;
  constructor(readonly s: Socket, readonly me: string, private readonly sessionToken: string) {
    s.on('game:state', (p) => this.audit(p));
    s.on('game:over', (p) => (this.over = p));
  }

  private audit(p: any): void {
    this.states++;
    const over = p.view.phase === 'gameOver';
    const bad = (m: string) => this.violations.push(m);
    const wire = JSON.stringify(p);
    for (const key of ['"devDeck"', '"rng"', '"actionLog"']) if (wire.includes(key)) bad(`payload contains ${key}`);
    if (wire.includes(this.sessionToken)) bad('payload contains the session token');
    for (const pl of p.view.players) {
      if (pl.id === this.me) {
        if (pl.resources === null || pl.devCards === null) bad('own hand missing');
      } else if (!over && (pl.resources !== null || pl.devCards !== null)) bad(`opponent ${pl.id} hand leaked`);
    }
    if (!over && JSON.stringify(Object.keys(p.view.vp.total)) !== JSON.stringify([this.me])) bad('hidden VP totals leaked');
    if (p.entry && !over) {
      for (const snap of [p.entry.pre, p.entry.post]) {
        for (const [id, hand] of Object.entries<Record<string, number>>(snap.hands)) {
          if (id !== this.me && Object.values(hand).some((n) => n !== 0)) bad(`log snapshot leaked ${id}'s hand`);
        }
        for (const [id, vp] of Object.entries<any>(snap.victoryPoints)) if (id !== this.me && vp.total !== vp.public) bad(`log leaked ${id}'s hidden VP`);
      }
      for (const ev of p.entry.events) if (ev.visibleTo && !ev.visibleTo.includes(this.me)) bad(`private event ${ev.type} leaked`);
      if (p.entry.action.type === 'DISCARD' && p.entry.playerId !== this.me && Object.values<number>(p.entry.action.resources).some((n) => n)) bad('opponent discard contents leaked');
    }
  }

  private static PRIORITY = ['ROLL_DICE', 'DISCARD', 'MOVE_ROBBER', 'STEAL', 'PLACE_SETTLEMENT', 'PLACE_ROAD', 'BUILD_CITY', 'BUILD_SETTLEMENT', 'BUY_DEV_CARD', 'BUILD_ROAD', 'REJECT_TRADE', 'END_TURN', 'END_SPECIAL_BUILD'];

  private pick(moves: Action[]): Action | null {
    for (const t of HumanPlayer.PRIORITY) {
      const m = moves.filter((a) => a.type === t);
      if (m.length) return m[0];
    }
    return null;
  }

  async play(timeoutMs: number): Promise<void> {
    const start = Date.now();
    while (!this.over) {
      if (Date.now() - start > timeoutMs) throw new Error(`human player timed out after ${this.actions} actions`);
      const r = await call(this.s, 'game:legalMoves');
      const move = r.ok ? this.pick(r.moves) : null;
      if (!move) {
        await sleep(4);
        continue;
      }
      const ack = await call(this.s, 'game:action', { action: move });
      this.actions++;
      if (!ack.ok) this.rejected++;
    }
  }
}

describe('a full game over the wire', () => {
  it('plays a human seat against bots to the end, leaking nothing, and emits scorecards + audits', async () => {
    const { s, ack } = await host({ seats: 3, seatConfig: ['bot-medium', 'bot-medium'] });
    const human = new HumanPlayer(s, 'p1', ack.token);
    const first = once(s, 'game:state');
    expect(await call(s, 'room:start')).toEqual({ ok: true });
    const initial = await first;
    expect(initial.view.board.hexes).toHaveLength(19); // the board is sent once, on start
    expect(initial.view.players[0].resources).toEqual({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });

    await human.play(100_000);
    await waitFor(() => human.over !== null, 5000, 'game:over');

    expect(human.violations).toEqual([]);
    expect(human.states).toBeGreaterThan(100);
    const over = human.over;
    expect(over.winner).toMatch(/^p[123]$/);
    expect(over.view.phase).toBe('gameOver');
    expect(over.view.players.every((p: any) => p.resources !== null)).toBe(true); // revealed at the end
    expect(over.scorecards).toHaveLength(3);
    for (const c of over.scorecards) {
      expect(c.total).toBeGreaterThanOrEqual(0);
      expect(c.total).toBeLessThanOrEqual(100);
      expect(Object.keys(c.components).sort()).toEqual(['boardTempo', 'luckAdjusted', 'openingPlacement', 'resourceEfficiency', 'tradingEconomy']);
    }
    expect(Object.keys(over.mistakes).sort()).toEqual(['p1', 'p2', 'p3']);
    for (const list of Object.values<any[]>(over.mistakes)) for (const m of list) expect(m).toMatchObject({ turn: expect.any(Number), type: expect.any(String), reason: expect.any(String) });

    const room = server.manager.get(ack.code)!;
    expect(room.status).toBe('finished');
    expect(room.stalled).toBeNull();
    expect(room.rngAudit.length).toBeGreaterThan(10); // every roll/steal used a server-injected seed
    // After the game, actions are refused.
    expect(await call(s, 'game:action', { action: { type: 'END_TURN', playerId: 'p1' } })).toMatchObject({ ok: false });
  }, 120_000);
});

describe('mid-game disconnect with bot-fill', () => {
  it('a bot finishes the game for a dropped player, who can reconnect afterwards and read the results', async () => {
    const { s, ack } = await host({
      seats: 3,
      seatConfig: ['bot-medium', 'bot-medium'],
      settings: { botFillOnDisconnect: true, disconnectGraceMs: 0, botDelayMs: 0 },
    });
    await call(s, 'room:start');
    s.disconnect();

    const room = server.manager.get(ack.code)!;
    await waitFor(() => room.status === 'finished', 60_000, 'bot-filled game to finish');
    expect(room.seats[0]).toMatchObject({ kind: 'human', botFilled: true });

    const back = await connected(client());
    const overP = once(back, 'game:over');
    const r = await call(back, 'room:resume', { code: ack.code, token: ack.token });
    expect(r).toMatchObject({ ok: true, seat: 0, status: 'finished' });
    const over = await overP;
    expect(over.scorecards).toHaveLength(3);
    expect(Object.keys(over.mistakes)).toHaveLength(3);
    expect(over.winner).not.toBeNull();
  }, 90_000);

  it('does not fill when the option is off', async () => {
    const { s, ack } = await host({ seats: 3, seatConfig: ['bot-easy', 'bot-easy'], settings: { botFillOnDisconnect: false } });
    await call(s, 'room:start');
    s.disconnect();
    await sleep(150);
    const room = server.manager.get(ack.code)!;
    expect(room.seats[0].botFilled).toBe(false);
    expect(room.state!.actionLog).toHaveLength(0);
  });
});
