import { type GameState, applyAction, createBot, getLegalMoves, nextActor } from '@hex/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalizeAction } from '../src/actions';
import { DEFAULT_CONFIG, loadConfig } from '../src/config';
import type { Room } from '../src/room';
import { harness, humanSetup, newRoom, sleep, waitFor } from './util';

const rooms: Room[] = [];
const track = <T extends { room: Room }>(x: T): T => (rooms.push(x.room), x);
afterEach(() => {
  while (rooms.length) rooms.pop()!.destroy();
});

const allZero = (rc: Record<string, number>) => Object.values(rc).every((n) => n === 0);

describe('lobby and seat assignment', () => {
  it('derives mode from seat count and rejects counts outside 3-6', () => {
    const h = harness();
    const std = h.manager.create('A', 4, undefined, undefined);
    const ext = h.manager.create('A', 5, undefined, undefined);
    if (!std.ok || !ext.ok) throw new Error('create failed');
    expect(std.room.mode).toBe('standard');
    expect(ext.room.mode).toBe('extended');
    for (const bad of [2, 7, 4.5, '4', null]) expect(h.manager.create('A', bad, undefined, undefined).ok).toBe(false);
    expect(h.manager.create('A', 4, ['bot-hard'], undefined).ok).toBe(false);
    expect(h.manager.create('A', 3, ['open', 'open', 'open'], undefined).ok).toBe(false);
    std.room.destroy();
    ext.room.destroy();
  });

  it('assigns seats to humans and bots, and only the host may change them', () => {
    const h = harness();
    const { room } = track(newRoom(h, 4, ['bot-medium']));
    expect(room.seats.map((s) => s.kind)).toEqual(['human', 'bot', 'open', 'open']);
    const guest = room.join('Guest');
    if (!guest.ok) throw new Error(guest.error);
    expect(guest.seat).toBe(2); // the bot seat is skipped
    room.attach(guest.seat, 's2');

    expect(room.configureSeat(2, 3, 'bot-easy')).toMatchObject({ ok: false });
    expect(room.configureSeat(0, 2, 'bot-easy')).toMatchObject({ ok: false, error: 'seat is occupied by a player' });
    expect(room.configureSeat(0, 3, 'bot-easy').ok).toBe(true);
    expect(room.configureSeat(0, 3, 'nope').ok).toBe(false);
    expect(room.configureSeat(0, 9, 'open').ok).toBe(false);
    expect(room.roomView().seats[3]).toMatchObject({ kind: 'bot', botKind: 'easy' });
    expect(room.join('Late')).toMatchObject({ ok: false, error: 'room is full' });
  });

  it('only the host can start, and only with every seat filled and every human connected', () => {
    const h = harness({ botDelayMs: 60_000 });
    const { room } = track(newRoom(h, 3));
    expect(room.start(0)).toMatchObject({ ok: false, error: expect.stringContaining('every seat') });
    room.configureSeat(0, 1, 'bot-easy');
    const g = room.join('Guest');
    if (!g.ok) throw new Error();
    expect(room.start(g.seat)).toMatchObject({ ok: false, error: 'only the host can start the game' });
    expect(room.start(0)).toMatchObject({ ok: false, error: expect.stringContaining('reconnect') });
    room.attach(g.seat, 's2');
    expect(room.start(0).ok).toBe(true);
    expect(room.status).toBe('playing');
    expect(room.start(0)).toMatchObject({ ok: false, error: 'game already started' });
    expect(room.join('Latecomer')).toMatchObject({ ok: false });
  });

  it('builds the right board for each mode', () => {
    const h = harness({ botDelayMs: 60_000 });
    const a = track(newRoom(h, 3, ['bot-easy', 'bot-easy']));
    const b = track(newRoom(h, 6, Array(5).fill('bot-easy')));
    a.room.start(0);
    b.room.start(0);
    expect(a.room.state!.board.hexes).toHaveLength(19);
    expect(b.room.state!.board.hexes).toHaveLength(30);
    expect(b.room.state!.players).toHaveLength(6);
  });

  it('passes the host role on when the host leaves the lobby, and closes an empty room', () => {
    const h = harness();
    const { room } = track(newRoom(h, 3));
    const g = room.join('Guest');
    if (!g.ok) throw new Error();
    room.attach(g.seat, 's1');
    expect(room.leave(0)).toBe(false);
    expect(room.hostSeat).toBe(1);
    expect(room.seats[0].kind).toBe('open');
    expect(room.leave(1)).toBe(true);
  });
});

describe('session tokens', () => {
  it('resume accepts only the exact token, and tokens never appear in any broadcast', () => {
    const h = harness({ botDelayMs: 60_000 });
    const host = track(newRoom(h, 3, ['bot-easy']));
    const { room } = host;
    const g = room.join('Guest');
    if (!g.ok) throw new Error();
    room.attach(g.seat, 's2');
    room.start(0);

    expect(room.resume(host.token)).toBe(0);
    expect(room.resume(g.token)).toBe(g.seat);
    for (const bad of ['', 'x', host.token + 'x', host.token.slice(1), null, undefined, 42, {}, 'A'.repeat(500)]) expect(room.resume(bad)).toBeNull();
    // Bot seats have no token at all.
    expect(room.seats[1].token).toBeNull();

    const wire = JSON.stringify(h.sent.map((s) => s.payload));
    expect(wire.length).toBeGreaterThan(1000);
    expect(wire).not.toContain(host.token);
    expect(wire).not.toContain(g.token);
  });

  it('a new socket replaces the old one and the old one is reported back', () => {
    const h = harness();
    const { room } = track(newRoom(h, 3));
    expect(room.attach(0, 's0b')).toBe('s0');
    expect(room.attach(0, 's0b')).toBeNull(); // same socket again: nothing replaced
    room.detach('s0'); // stale socket's late disconnect must not disconnect the live one
    expect(room.seats[0].connected).toBe(true);
    expect(room.seats[0].socketId).toBe('s0b');
  });
});

describe('server-authoritative randomness', () => {
  it('every game gets its own server-generated board and a full, shuffled dev deck', () => {
    const h = harness({ botDelayMs: 60_000 });
    const layouts = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy']));
      room.start(0);
      layouts.add(room.state!.board.hexes.map((x) => `${x.terrain}${x.token}`).join());
      const deck = room.state!.devDeck;
      expect(deck).toHaveLength(25);
      expect(deck.filter((c) => c === 'knight')).toHaveLength(14);
    }
    expect(layouts.size).toBe(4);
  });

  it('re-seeds from the CSPRNG before a roll, and the rolled dice are reproducible from the audited seed', async () => {
    const h = harness();
    const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy'], { botDelayMs: 0 }));
    room.start(0);
    await humanSetup(room, 0);
    expect(room.state!.phase).toBe('roll');

    const before: GameState = room.state!;
    expect(room.handleAction(0, { type: 'ROLL_DICE', playerId: 'p1' }).ok).toBe(true);
    expect(room.rngAudit).toHaveLength(1);
    const { seq, seed } = room.rngAudit[0];
    expect(seq).toBe(before.actionLog.length);
    expect(applyAction({ ...before, rng: seed }, { type: 'ROLL_DICE', playerId: 'p1' }).dice).toEqual(room.state!.dice);
    // The engine's own stream is NOT what produced the dice.
    expect(seed).not.toBe(before.rng);
  });
});

describe('per-player sanitization', () => {
  async function twoHumans() {
    const h = harness({ botDelayMs: 0 });
    const t = track(newRoom(h, 3, ['bot-easy']));
    const g = t.room.join('Guest');
    if (!g.ok) throw new Error();
    t.room.attach(g.seat, 's2');
    t.room.start(0);
    return { h, room: t.room, guestSeat: g.seat };
  }

  it('shows each player only their own exact hand and unplayed dev cards', async () => {
    const { h, room } = await twoHumans();
    room.state = {
      ...room.state!,
      players: room.state!.players.map((p) =>
        p.id === 'p3'
          ? { ...p, resources: { brick: 1, lumber: 2, wool: 3, grain: 4, ore: 5 }, devCards: [{ type: 'victoryPoint', boughtOnTurn: 0 }, { type: 'knight', boughtOnTurn: 0 }] }
          : p.id === 'p1'
            ? { ...p, resources: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 2 } }
            : p,
      ),
    };
    for (const seat of room.seats) room.sendFullState(seat);

    const last = (sock: string) => h.to(sock, 'game:state').at(-1)!.payload;
    const asHost = last('s0');
    expect(asHost.view.players[0].resources).toEqual({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 2 });
    expect(asHost.view.players[2].resources).toBeNull();
    expect(asHost.view.players[2].devCards).toBeNull();
    expect(asHost.view.players[2]).toMatchObject({ resourceCount: 15, devCardCount: 2 }); // counts are public
    expect(Object.keys(asHost.view.vp.total)).toEqual(['p1']); // no one else's hidden VP
    for (const key of ['devDeck', 'rng', 'actionLog']) expect(JSON.stringify(asHost)).not.toContain(`"${key}"`);

    const asGuest = last('s2');
    expect(asGuest.view.players[1].resources).toBeNull();
    expect(asGuest.view.players[2].devCards).toEqual([
      { type: 'victoryPoint', boughtOnTurn: 0 },
      { type: 'knight', boughtOnTurn: 0 },
    ]);
    expect(asGuest.view.vp.total.p3).toBe(asGuest.view.vp.public.p3 + 1); // own hidden VP card counted
    expect(asGuest.view.vp.total.p1).toBeUndefined();
    expect(JSON.stringify(asGuest)).not.toContain('"ore":2');
  });

  it('redacts other players\' hands and private events from the per-action log entry', async () => {
    const { h, room } = await twoHumans();
    await humanSetupBoth(room);
    // Put p1 in main phase with a dev card purchase available.
    room.state = {
      ...room.state!,
      phase: 'main',
      players: room.state!.players.map((p) => (p.id === 'p1' ? { ...p, resources: { brick: 0, lumber: 0, wool: 1, grain: 1, ore: 1 } } : p)),
    };
    const n = h.sent.length;
    expect(room.handleAction(0, { type: 'BUY_DEV_CARD', playerId: 'p1' }).ok).toBe(true);
    const fresh = h.sent.slice(n).filter((s) => s.event === 'game:state');
    const toHost = fresh.find((s) => s.socketId === 's0')!.payload.entry;
    const toGuest = fresh.find((s) => s.socketId === 's2')!.payload.entry;

    expect(toHost.events.map((e: any) => e.type)).toContain('DEV_CARD_DRAWN'); // the buyer sees the card
    expect(toGuest.events.map((e: any) => e.type)).not.toContain('DEV_CARD_DRAWN');
    expect(toGuest.events.map((e: any) => e.type)).toContain('DEV_CARD_BOUGHT'); // but knows one was bought
    expect(toGuest.post.devCardCounts.p1).toBe(1);
    expect(allZero(toGuest.pre.hands.p1)).toBe(true);
    expect(allZero(toGuest.post.hands.p1)).toBe(true);
    expect(toHost.pre.hands.p1.ore).toBe(1);
    expect(toGuest.post.victoryPoints.p1.total).toBe(toGuest.post.victoryPoints.p1.public);
  });

  async function humanSetupBoth(room: Room) {
    await waitFor(() => {
      const s = room.state!;
      if (s.phase !== 'setup') return true;
      for (const seat of [0, 2]) {
        if (room.seats[seat].playerId === s.players[s.setup!.order[s.setup!.index]].id) {
          const m = room.legalMovesFor(seat);
          if (m.ok) room.handleAction(seat, m.moves[0]);
        }
      }
      return false;
    }, 20_000, 'both humans to finish setup');
  }

  it('reveals everything (except deck and rng) to everyone once the game is over', async () => {
    const h = harness();
    const { room } = track(newRoom(h, 3, ['bot-medium', 'bot-medium']));
    room.start(0);
    await humanSetup(room, 0);
    room.detach('s0');
    room.settings.botFillOnDisconnect = true;
    room.updateSettings(0, { botFillOnDisconnect: true, disconnectGraceMs: 0 });
    await waitFor(() => room.status === 'finished', 60_000, 'bot-played game to end');
    room.attach(0, 's0b');
    const over = h.to('s0b', 'game:over').at(-1)!.payload;
    expect(over.view.players.every((p: any) => p.resources !== null && p.devCards !== null)).toBe(true);
    expect(JSON.stringify(over)).not.toContain('"devDeck"');
  }, 70_000);
});

describe('action hygiene', () => {
  it('canonicalizeAction keeps only known fields and rejects junk', () => {
    expect(canonicalizeAction({ type: 'PLACE_ROAD', playerId: 'p1', edge: 'e', evil: { a: 1 }, __proto__: { x: 1 } })).toEqual({ type: 'PLACE_ROAD', playerId: 'p1', edge: 'e' });
    expect(canonicalizeAction({ type: 'END_TURN', playerId: 'p1', edge: 'e' })).toEqual({ type: 'END_TURN', playerId: 'p1' });
    for (const bad of [null, undefined, 3, 'x', [], {}, { type: 'NOPE', playerId: 'p1' }, { type: 'ROLL_DICE' }, { type: 'toString', playerId: 'p1' }, { type: '__proto__', playerId: 'p1' }]) {
      expect(canonicalizeAction(bad)).toBeNull();
    }
  });

  it('rejects acting for another seat, out of turn, on a bot seat, or with a malformed payload; stores only clean actions', () => {
    const h = harness({ botDelayMs: 60_000 });
    const t = track(newRoom(h, 3, ['bot-easy']));
    const g = t.room.join('Guest');
    if (!g.ok) throw new Error();
    t.room.attach(g.seat, 's2');
    const room = t.room;
    expect(room.handleAction(0, { type: 'END_TURN', playerId: 'p1' })).toMatchObject({ ok: false, error: 'game is not in progress' });
    room.start(0);

    const vertex = Object.keys(room.state!.board.vertices)[0];
    expect(room.handleAction(0, { type: 'PLACE_SETTLEMENT', playerId: 'p2', vertex })).toMatchObject({ ok: false, error: 'cannot act for another player' });
    expect(room.handleAction(2, { type: 'PLACE_SETTLEMENT', playerId: 'p3', vertex })).toMatchObject({ ok: false, error: 'not your turn' });
    expect(room.handleAction(1, { type: 'PLACE_SETTLEMENT', playerId: 'p2', vertex })).toMatchObject({ ok: false, error: 'this seat is controlled by a bot' });
    for (const bad of [null, 'x', { type: 'NOPE', playerId: 'p1' }, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex: 'v:999,999' }, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex: { $gt: '' } }]) {
      expect(room.handleAction(0, bad).ok).toBe(false);
    }
    expect(room.state!.actionLog).toHaveLength(0);

    expect(room.handleAction(0, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex, junk: 'x'.repeat(10_000) }).ok).toBe(true);
    expect(Object.keys(room.state!.actionLog[0].action).sort()).toEqual(['playerId', 'type', 'vertex']);
  });

  it('legalMovesFor only lists the seat\'s own moves', () => {
    const h = harness({ botDelayMs: 60_000 });
    const t = track(newRoom(h, 3, ['bot-easy']));
    const g = t.room.join('Guest');
    if (!g.ok) throw new Error();
    t.room.attach(g.seat, 's2');
    t.room.start(0);
    const mine = t.room.legalMovesFor(0);
    const theirs = t.room.legalMovesFor(2);
    expect(mine.ok && mine.moves.length).toBe(54);
    expect(theirs.ok && theirs.moves.length).toBe(0);
    expect(t.room.legalMovesFor(1)).toMatchObject({ ok: false });
  });
});

describe('bot runner', () => {
  it('defaults to a 1000ms delay and honours overrides', () => {
    expect(DEFAULT_CONFIG.botDelayMs).toBe(1000);
    expect(loadConfig({}).botDelayMs).toBe(1000);
    expect(loadConfig({ BOT_DELAY_MS: '250', BOT_FILL_ON_DISCONNECT: 'true', PORT: '4000' })).toMatchObject({ botDelayMs: 250, botFillOnDisconnect: true, port: 4000 });
    expect(loadConfig({ TURSO_DATABASE_URL: ' libsql://db.turso.io ', TURSO_AUTH_TOKEN: ' token ' })).toMatchObject({
      databaseUrl: 'libsql://db.turso.io',
      databaseAuthToken: 'token',
    });
    expect(() => loadConfig({ TURSO_DATABASE_URL: 'libsql://db.turso.io' })).toThrow(/must both be set/);
    expect(() => loadConfig({ TURSO_AUTH_TOKEN: 'token' })).toThrow(/must both be set/);
    expect(loadConfig({ BOT_DELAY_MS: 'abc' }).botDelayMs).toBe(1000);
    const h = harness({ botDelayMs: DEFAULT_CONFIG.botDelayMs });
    const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy']));
    expect(room.settings.botDelayMs).toBe(1000);
  });

  it('lets the host choose the Special Building Phase in the lobby, defaulting to on, and locks it once the game starts', () => {
    const h = harness();
    const { room } = track(newRoom(h, 5, ['bot-easy', 'bot-easy', 'bot-easy', 'bot-easy']));
    expect(room.settings.specialBuildPhase).toBe(true);
    expect(room.updateSettings(0, { specialBuildPhase: 'no' }).ok).toBe(false);
    expect(room.updateSettings(0, { specialBuildPhase: false })).toEqual({ ok: true });
    expect(room.roomView().settings.specialBuildPhase).toBe(false);
    room.start(0);
    expect(room.state!.specialBuildEnabled).toBe(false);
    expect(room.updateSettings(0, { specialBuildPhase: true })).toMatchObject({ ok: false });
    expect(room.state!.specialBuildEnabled).toBe(false);

    const { room: on } = track(newRoom(h, 6, ['bot-easy', 'bot-easy', 'bot-easy', 'bot-easy', 'bot-easy']));
    on.start(0);
    expect(on.state!.specialBuildEnabled).toBe(true);
    // Chosen when the room is made, too.
    const { room: made } = track(newRoom(h, 5, ['bot-easy', 'bot-easy', 'bot-easy', 'bot-easy'], { specialBuildPhase: false }));
    expect(made.settings.specialBuildPhase).toBe(false);
  });

  it('shuffles the turn order when a game starts: any seat can go first and everyone still plays once per round', () => {
    const firsts = new Set<string>();
    let sawNonLobbyOrder = false;
    for (let i = 0; i < 60; i++) {
      const h = harness({ randomTurnOrder: true });
      const { room } = track(newRoom(h, 4, ['bot-easy', 'bot-easy', 'bot-easy']));
      room.start(0);
      const order = room.state!.players.map((p) => p.id);
      expect([...order].sort()).toEqual(['p1', 'p2', 'p3', 'p4']); // everyone is in, exactly once
      firsts.add(order[0]);
      if (order.join() !== 'p1,p2,p3,p4') sawNonLobbyOrder = true;
      expect(room.state!.players.map((p) => p.name)).toEqual(order.map((id) => room.seats.find((s) => s.playerId === id)!.name));
      expect(room.seats.map((s) => s.playerId)).toEqual(['p1', 'p2', 'p3', 'p4']); // the lobby order itself is untouched
    }
    expect(firsts.size).toBeGreaterThanOrEqual(3); // the host (p1) is not always first
    expect(sawNonLobbyOrder).toBe(true);
  });

  it('keeps the lobby order when shuffling is off (used by tests)', () => {
    const h = harness();
    const { room } = track(newRoom(h, 4, ['bot-easy', 'bot-easy', 'bot-easy']));
    room.start(0);
    expect(room.state!.players.map((p) => p.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(loadConfig({}).randomTurnOrder).toBe(true);
    expect(loadConfig({ RANDOM_TURN_ORDER: 'false' }).randomTurnOrder).toBe(false);
  });

  it('plays a shuffled game with a human in a later seat through to the end', async () => {
    const h = harness({ randomTurnOrder: true, botFillOnDisconnect: true, disconnectGraceMs: 0 });
    const { room } = track(newRoom(h, 3, ['bot-medium', 'bot-medium']));
    room.start(0);
    room.detach('s0'); // a bot plays the human's seat wherever the shuffle put it
    await waitFor(() => room.status === 'finished', 60_000, 'shuffled game to finish');
    expect(room.stalled).toBeNull();
    expect(room.results!.scorecards.map((c) => c.playerId).sort()).toEqual(['p1', 'p2', 'p3']);
  }, 70_000);

  it('waits the configured delay before every bot action', async () => {
    const h = harness();
    const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy'], { botDelayMs: 80 }));
    expect(room.updateSettings(0, { botDelayMs: -1 }).ok).toBe(false);
    expect(room.updateSettings(0, { botDelayMs: 80.5 }).ok).toBe(false);
    room.start(0);
    await humanSetup(room, 0);
    const botEntries = h.to('s0', 'game:state').filter((s) => s.payload.entry && s.payload.entry.playerId !== 'p1');
    expect(botEntries.length).toBeGreaterThanOrEqual(8);
    const gaps = botEntries.slice(1).map((s, i) => s.t - botEntries[i].t);
    // Consecutive bot actions are spaced by the delay (small tolerance for timer granularity).
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(70);
  });

  it('runs a delay-0 all-bot room to a finished game with scorecards and audits for everyone', async () => {
    const h = harness();
    const { room } = track(newRoom(h, 4, ['bot-medium', 'bot-medium', 'bot-medium'], { botDelayMs: 0, botFillOnDisconnect: true, disconnectGraceMs: 0 }));
    room.start(0);
    room.detach('s0'); // the lone human leaves immediately: bots fill in
    await waitFor(() => room.status === 'finished', 60_000, 'game to finish');
    expect(room.stalled).toBeNull();
    const res = room.results!;
    expect(res.winner).not.toBeNull();
    expect(res.scorecards.map((c) => c.playerId)).toEqual(['p1', 'p2', 'p3', 'p4']);
    for (const c of res.scorecards) {
      expect(c.total).toBeGreaterThanOrEqual(0);
      expect(c.total).toBeLessThanOrEqual(100);
    }
    expect(Object.keys(res.mistakes)).toEqual(['p1', 'p2', 'p3', 'p4']);
  }, 70_000);
});

describe('disconnect bot-fill', () => {
  const startedWithHuman = (settings: Record<string, unknown>) => {
    const h = harness();
    const { room } = track(newRoom(h, 3, ['bot-medium', 'bot-medium'], { botDelayMs: 0, ...settings }));
    room.start(0);
    return { h, room };
  };

  it('does nothing when the option is off: the game waits for the human', async () => {
    const { room } = startedWithHuman({ botFillOnDisconnect: false });
    room.detach('s0');
    await sleep(120);
    expect(room.seats[0].botFilled).toBe(false);
    expect(room.state!.actionLog).toHaveLength(0); // p1 must open the setup, so nothing moves
    expect(room.roomView().seats[0].connected).toBe(false);
  });

  it('fills immediately with grace 0 and shows it in the room view', () => {
    const { room } = startedWithHuman({ botFillOnDisconnect: true, disconnectGraceMs: 0 });
    room.detach('s0');
    expect(room.seats[0].botFilled).toBe(true);
    expect(room.roomView().seats[0]).toMatchObject({ kind: 'human', botFilled: true, connected: false });
  });

  it('waits out the grace period, and reconnecting inside it cancels the fill', async () => {
    const { room } = startedWithHuman({ botFillOnDisconnect: true, disconnectGraceMs: 150 });
    room.detach('s0');
    await sleep(40);
    expect(room.seats[0].botFilled).toBe(false);
    room.attach(0, 's0b');
    await sleep(220);
    expect(room.seats[0].botFilled).toBe(false);
    expect(room.state!.actionLog).toHaveLength(0);

    room.detach('s0b');
    await waitFor(() => room.seats[0].botFilled, 2000, 'fill after grace');
  });

  it('hands the seat back when the human returns mid-game', async () => {
    const { h, room } = startedWithHuman({ botFillOnDisconnect: true, disconnectGraceMs: 0, botDelayMs: 40 });
    room.detach('s0');
    await waitFor(() => room.state!.actionLog.length >= 3, 5000, 'bot to play for the human');
    expect(room.state!.actionLog[0].playerId).toBe('p1');
    room.attach(0, 's0b');
    expect(room.seats[0]).toMatchObject({ botFilled: false, bot: null, connected: true });
    const snap = h.to('s0b', 'game:state').at(-1)!.payload;
    expect(snap.view.players[0].resources).not.toBeNull();
    expect(snap.view.board).toBeDefined();
  });

  it('can be switched on mid-game for a player who is already gone', async () => {
    const { room } = startedWithHuman({ botFillOnDisconnect: false });
    room.detach('s0');
    expect(room.updateSettings(0, { botFillOnDisconnect: true, disconnectGraceMs: 0 }).ok).toBe(true);
    expect(room.seats[0].botFilled).toBe(true);
  });

  it('a player who leaves mid-game is replaced by a bot for good and their token dies', () => {
    const { room } = startedWithHuman({});
    const token = room.seats[0].token!;
    expect(room.resume(token)).toBe(0);
    expect(room.leave(0)).toBe(true); // no humans left
    expect(room.seats[0]).toMatchObject({ kind: 'bot', token: null });
    expect(room.resume(token)).toBeNull();
  });
});

describe('manager housekeeping', () => {
  it('caps room count and sweeps idle, empty rooms', () => {
    const h = harness({ maxRooms: 2, roomIdleMs: 1000 });
    const a = h.manager.create('A', 3, undefined, undefined);
    const b = h.manager.create('B', 3, undefined, undefined);
    expect(h.manager.create('C', 3, undefined, undefined)).toMatchObject({ ok: false });
    if (!a.ok || !b.ok) throw new Error();
    a.room.attach(0, 'sa'); // A has someone connected, B is abandoned
    expect(h.manager.sweep(Date.now() + 5000)).toBe(1);
    expect(h.manager.get(a.room.code)).toBeDefined();
    expect(h.manager.get(b.room.code)).toBeUndefined();
    expect(h.manager.get(a.room.code.toLowerCase())).toBe(a.room); // codes are case-insensitive
    h.manager.closeAll();
  });
});

describe('time limits', () => {
  const lastAction = (room: Room, type: string) => room.state!.actionLog.filter((e) => e.action.type === type);

  it('puts a human on the clock for setup, and places for them when time runs out', async () => {
    const h = harness({ botDelayMs: 0 });
    const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy']));
    room.limits = { setupSettlementMs: 120, setupRoadMs: 120, tradeMs: 0 };
    room.start(0);

    const first = h.to('s0', 'game:state').at(-1)!.payload;
    expect(first.deadline).toMatchObject({ kind: 'setupSettlement', playerIds: ['p1'], totalMs: 120 });
    expect(first.deadline.remainingMs).toBeGreaterThan(0);

    // Nobody moves: the server places the settlement, then (on its own, shorter clock) the road.
    await waitFor(() => lastAction(room, 'PLACE_ROAD').some((e) => e.action.playerId === 'p1'), 5000, 'auto road');
    const placed = room.state!.actionLog.filter((e) => e.action.playerId === 'p1').map((e) => e.action.type);
    expect(placed.slice(0, 2)).toEqual(['PLACE_SETTLEMENT', 'PLACE_ROAD']);
    const states = h.to('s0', 'game:state').map((s) => s.payload.deadline?.kind);
    expect(states).toContain('setupRoad');
  });

  it('gives setup the documented defaults: 2 minutes for a settlement, 20 seconds for a road and for a trade', () => {
    expect(DEFAULT_CONFIG.turnLimits).toEqual({ setupSettlementMs: 120_000, setupRoadMs: 20_000, tradeMs: 20_000 });
    expect(loadConfig({ TRADE_RESPONSE_MS: '5000' }).turnLimits.tradeMs).toBe(5000);
  });

  it('never puts a bot-controlled seat on the clock', async () => {
    const h = harness({ botDelayMs: 0 });
    const { room } = track(newRoom(h, 3, ['bot-easy', 'bot-easy']));
    room.limits = { setupSettlementMs: 50, setupRoadMs: 50, tradeMs: 50 };
    room.start(0);
    await humanSetup(room, 0);
    // Whenever a deadline was announced it was for the human, never for a bot.
    const who = h.to('s0', 'game:state').flatMap((s) => s.payload.deadline?.playerIds ?? []);
    expect(new Set(who)).toEqual(new Set(['p1']));
  });

  async function tradeRoom(limits: Partial<{ tradeMs: number }> = {}) {
    const h = harness({ botDelayMs: 0 });
    const { room } = track(newRoom(h, 3, ['bot-easy']));
    const g = room.join('Guest');
    if (!g.ok) throw new Error();
    room.attach(g.seat, 's2');
    room.limits = { setupSettlementMs: 0, setupRoadMs: 0, tradeMs: 0, ...limits };
    room.start(0);
    await waitFor(() => {
      const s = room.state!;
      if (s.phase !== 'setup') return true;
      for (const seat of [0, g.seat]) {
        if (nextActorOf(room) === room.seats[seat].playerId) room.handleAction(seat, (room.legalMovesFor(seat) as any).moves[0]);
      }
      return false;
    }, 20_000, 'setup');
    room.settings.botDelayMs = 60_000; // freeze the bot so only humans answer trades
    const hand = (brick: number, ore: number) => ({ brick, lumber: 0, wool: 0, grain: 0, ore });
    room.state = {
      ...room.state!,
      phase: 'main',
      returnPhase: null,
      dice: [3, 3],
      currentPlayerIndex: 0,
      players: room.state!.players.map((p) => (p.id === 'p1' ? { ...p, resources: hand(2, 0) } : p.id === 'p3' ? { ...p, resources: hand(0, 3) } : { ...p, resources: hand(0, 0) })),
    };
    return { h, room, guestSeat: g.seat };
  }
  const nextActorOf = (room: Room) => (room.state!.phase === 'setup' ? nextActor(room.state!) : null);

  it('declines for a human who lets a trade offer expire', async () => {
    const { room } = await tradeRoom({ tradeMs: 120 });
    const offer = { type: 'OFFER_TRADE', playerId: 'p1', give: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 }, to: ['p3'] };
    expect(room.handleAction(0, offer)).toEqual({ ok: true });
    expect(room.state!.trades).toHaveLength(1);
    await waitFor(() => room.state!.trades.length === 0, 3000, 'trade to expire');
    expect(room.state!.actionLog.at(-1)!.action).toMatchObject({ type: 'REJECT_TRADE', playerId: 'p3' });
  });

  const rcOf = (o: Record<string, number>) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...o });
  const offerTo = (room: Room, give: Record<string, number>, get: Record<string, number>) =>
    room.handleAction(0, { type: 'OFFER_TRADE', playerId: 'p1', give: rcOf(give), get: rcOf(get), to: ['p3'] });
  const clocks = (room: Room, seat = 2) => ((room as any).statePayload(room.seats[seat], null, false).tradeDeadlines as { tradeId: number; totalMs: number; remainingMs: number; playerIds: string[] }[]);

  it('runs a separate clock for each open deal, started when that deal opened', async () => {
    const { room } = await tradeRoom({ tradeMs: 500 });
    expect(offerTo(room, { brick: 1 }, { ore: 1 })).toEqual({ ok: true });
    await sleep(300);
    expect(offerTo(room, { brick: 2 }, { ore: 2 })).toEqual({ ok: true });
    const both = clocks(room);
    expect(both.map((c) => c.tradeId)).toEqual([1, 2]);
    expect(both.every((c) => c.totalMs === 500 && c.playerIds[0] === 'p3')).toBe(true);
    expect(both[0].remainingMs).toBeLessThan(both[1].remainingMs - 150); // the first deal started 300ms earlier

    // The first deal times out on its own; the second is untouched and keeps its own clock.
    await waitFor(() => room.state!.trades.length === 1, 3000, 'first deal to expire');
    expect(room.state!.trades[0].id).toBe(2);
    expect(clocks(room).map((c) => c.tradeId)).toEqual([2]);
    await waitFor(() => room.state!.trades.length === 0, 3000, 'second deal to expire');
  });

  it('answering one deal stops only that deal\'s clock', async () => {
    const { room, guestSeat } = await tradeRoom({ tradeMs: 5000 });
    offerTo(room, { brick: 1 }, { ore: 1 });
    offerTo(room, { brick: 2 }, { ore: 2 });
    expect(room.handleAction(guestSeat, { type: 'REJECT_TRADE', playerId: 'p3', tradeId: 1 })).toEqual({ ok: true });
    expect(clocks(room).map((c) => c.tradeId)).toEqual([2]);
    expect(room.state!.trades.map((t) => t.id)).toEqual([2]);
  });

  it('a counter-offer gets its own fresh clock while the original keeps running for the others', async () => {
    const { room, guestSeat } = await tradeRoom({ tradeMs: 5000 });
    room.handleAction(0, { type: 'OFFER_TRADE', playerId: 'p1', give: rcOf({ brick: 1 }), get: rcOf({ ore: 1 }), to: ['p2', 'p3'] });
    expect(room.handleAction(guestSeat, { type: 'COUNTER_TRADE', playerId: 'p3', tradeId: 1, give: rcOf({ brick: 2 }), get: rcOf({ ore: 2 }) })).toEqual({ ok: true });
    const [t1, t2] = room.state!.trades;
    expect(t1).toMatchObject({ id: 1, threadId: 1 });
    expect(t2).toMatchObject({ id: 2, threadId: 1, counterBy: 'p3' });
    // The counter waits on the (human) turn player; the offer still waits on the bot p2, who is not on the clock.
    const views = clocks(room, 0);
    expect(views.map((c) => [c.tradeId, c.playerIds])).toEqual([[2, ['p1']]]);
  });

});

describe('counter-offers', () => {
  async function offerRoom() {
    const t = await (async () => {
      const h = harness({ botDelayMs: 0 });
      const { room } = track(newRoom(h, 3, ['bot-easy']));
      const g = room.join('Guest');
      if (!g.ok) throw new Error();
      room.attach(g.seat, 's2');
      room.limits = { setupSettlementMs: 0, setupRoadMs: 0, tradeMs: 0 };
      room.start(0);
      const { nextActor } = await import('@hex/shared');
      await waitFor(() => {
        if (room.state!.phase !== 'setup') return true;
        for (const seat of [0, g.seat]) if (nextActor(room.state!) === room.seats[seat].playerId) room.handleAction(seat, (room.legalMovesFor(seat) as any).moves[0]);
        return false;
      }, 20_000, 'setup');
      room.settings.botDelayMs = 60_000;
      const hand = (brick: number, ore: number) => ({ brick, lumber: 0, wool: 0, grain: 0, ore });
      room.state = {
        ...room.state!,
        phase: 'main',
        returnPhase: null,
        dice: [3, 3],
        currentPlayerIndex: 0,
        players: room.state!.players.map((p) => (p.id === 'p1' ? { ...p, resources: hand(2, 0) } : p.id === 'p3' ? { ...p, resources: hand(0, 2) } : { ...p, resources: hand(0, 0) })),
      };
      return { room, guestSeat: g.seat };
    })();
    const rc = (o: Record<string, number>) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...o });
    t.room.handleAction(0, { type: 'OFFER_TRADE', playerId: 'p1', give: rc({ brick: 1 }), get: rc({ ore: 1 }), to: ['p3'] });
    return { ...t, rc, tradeId: t.room.state!.trades[0].id };
  }

  it('lets a recipient replace the offer with different terms, which the turn player then confirms', async () => {
    const { room, rc, tradeId, guestSeat } = await offerRoom();
    // Guest asks for both ore in return for the one brick... from p1's view: p1 gives 2 brick, gets 2 ore.
    const r = room.handleAction(guestSeat, { type: 'COUNTER_TRADE', playerId: 'p3', tradeId, give: rc({ brick: 2 }), get: rc({ ore: 2 }) });
    expect(r).toEqual({ ok: true });
    const t = room.state!.trades.find((x) => x.counterBy)!;
    expect(room.state!.trades).toHaveLength(1); // the offer had only p3 to answer it, so it closes with the counter
    expect(t).toMatchObject({ threadId: tradeId, from: 'p1', to: ['p3'], counterBy: 'p3', give: rc({ brick: 2 }), get: rc({ ore: 2 }) });
    expect(t.id).toBeGreaterThan(tradeId);
    expect(t.responses).toEqual({ p3: 'accepted' });

    // The turn player decides; the counterer cannot confirm their own counter.
    expect(room.handleAction(guestSeat, { type: 'CONFIRM_TRADE', playerId: 'p3', tradeId: t.id, withPlayer: 'p3' }).ok).toBe(false);
    expect(room.handleAction(0, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: t.id, withPlayer: 'p3' })).toEqual({ ok: true });
    const [p1, , p2] = room.state!.players;
    expect(p1.resources).toMatchObject({ brick: 0, ore: 2 });
    expect(p2.resources).toMatchObject({ brick: 2, ore: 0 });
  });

  it('refuses counters the counterer cannot pay for, from the wrong player, or twice', async () => {
    const { room, rc, tradeId, guestSeat } = await offerRoom();
    const counter = (playerId: string, o: object) => ({ type: 'COUNTER_TRADE', playerId, tradeId, ...o });
    expect(room.handleAction(guestSeat, counter('p3', { give: rc({ brick: 1 }), get: rc({ ore: 5 }) }))).toMatchObject({ ok: false, error: 'insufficient resources' });
    expect(room.handleAction(guestSeat, counter('p3', { give: rc({ brick: 1 }), get: rc({}) })).ok).toBe(false);
    expect(room.handleAction(guestSeat, counter('p3', { give: rc({ ore: 1 }), get: rc({ ore: 1 }) })).ok).toBe(false);
    expect(room.handleAction(0, counter('p1', { give: rc({ brick: 1 }), get: rc({ ore: 1 }) })).ok).toBe(false); // the offerer
    expect(room.handleAction(guestSeat, counter('p3', { give: rc({ brick: 1 }), get: rc({ ore: 2 }) })).ok).toBe(true);
    const t2 = room.state!.trades.find((x) => x.counterBy)!;
    expect(room.handleAction(guestSeat, { type: 'COUNTER_TRADE', playerId: 'p3', tradeId: t2.id, give: rc({ brick: 1 }), get: rc({ ore: 1 }) }).ok).toBe(false); // no counter-counters
  });

  it('lets the turn player decline a counter, and puts them on the clock to answer it', async () => {
    const { room, rc, tradeId, guestSeat } = await offerRoom();
    room.limits = { setupSettlementMs: 0, setupRoadMs: 0, tradeMs: 120 };
    room.handleAction(guestSeat, { type: 'COUNTER_TRADE', playerId: 'p3', tradeId, give: rc({ brick: 1 }), get: rc({ ore: 2 }) });
    await waitFor(() => room.state!.trades.length === 0, 3000, 'counter to expire');
    expect(room.state!.actionLog.at(-1)!.action).toMatchObject({ type: 'CANCEL_TRADE', playerId: 'p1' });
  });
});
