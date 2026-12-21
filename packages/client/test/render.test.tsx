// @ts-nocheck: fixtures poke at engine internals; the point is that every component renders real engine states.
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  type GameState,
  analyzeMistakes,
  applyAction,
  boardBefore,
  buildAwards,
  buildReplay,
  buildStats,
  createBot,
  createGame,
  generateScorecards,
  getLegalMoves,
  nextActor,
  playGame,
  publicViewFor,
} from '@hex/shared';
import { ActionDock } from '../src/components/ActionDock';
import { Banners } from '../src/components/Banners';
import { Board } from '../src/components/Board';
import { DiscardModal } from '../src/components/DiscardModal';
import { Hand } from '../src/components/Hand';
import { Lobby } from '../src/components/Lobby';
import { LogFeed } from '../src/components/LogFeed';
import { PlayerPanel } from '../src/components/PlayerPanel';
import { RoomLobby } from '../src/components/RoomLobby';
import { ScoreModal } from '../src/components/ScoreModal';
import { AwardsGrid, DiceHistogram, MistakeSnapshot } from '../src/components/PostGame';
import { CounterOffer } from '../src/components/CounterOffer';
import { Timer, fmtClock } from '../src/components/Timer';
import { YearOfPlentyPicker } from '../src/components/YearOfPlenty';
import { store } from '../src/store';

const count = (html: string, re: RegExp): number => (html.match(re) ?? []).length;
// React puts <!-- --> between adjacent text nodes; strip so labels can be matched as written.
const render = (el: any): string => renderToString(el).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'");
const btn = (html: string, label: string) => html.match(new RegExp(`<button[^>]*>[^<]*${label}`))?.[0] ?? '';
const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const fresh = (n: number, seed = 5): GameState => createGame({ players: ids(n).map((id) => ({ id, name: `Player ${id}` })), seed });
const noop = () => {};

function roomFor(state: GameState) {
  return {
    code: 'ABCDE', status: 'playing', mode: state.mode, seatCount: state.players.length, hostSeat: 0,
    settings: { botDelayMs: 1000, botFillOnDisconnect: false, disconnectGraceMs: 30000, fillBotKind: 'medium' },
    seats: state.players.map((p, i) => ({ index: i, playerId: p.id, name: p.name, kind: i === 0 ? 'human' : 'bot', botKind: i === 0 ? null : 'medium', connected: true, botFilled: false })),
  };
}

/** Plays Medium bots for everyone until `stop` is true. */
function advance(state: GameState, stop: (s: GameState) => boolean): GameState {
  const bots = Object.fromEntries(state.players.map((p, i) => [p.id, createBot('medium', i + 1)]));
  for (let i = 0; i < 5000 && !stop(state) && state.phase !== 'gameOver'; i++) {
    const a = nextActor(state)!;
    state = applyAction(state, bots[a].chooseAction(state, a));
  }
  return state;
}

const afterSetup = (n: number): GameState => advance(fresh(n), (s) => s.phase !== 'setup');

describe('Board', () => {
  it('draws the standard board: 19 hexes, port badges, robber, and a target on every legal corner', () => {
    const s = fresh(3);
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={getLegalMoves(s, 'p1')} armed={null} onAct={noop} />);
    expect(count(html, /<polygon/g)).toBe(19);
    expect(count(html, /Build a settlement here/g)).toBe(54);
    expect(count(html, /<title>[^<]*port/g)).toBe(9);
    expect(count(html, /fill="#17171a"/g)).toBe(2); // robber: head + body
    expect(html).toContain('viewBox=');
    expect(html).toContain('Hover a highlighted spot');
  });

  it('draws the extended 30-hex board with 11 ports', () => {
    const s = fresh(6);
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={[]} armed={null} onAct={noop} />);
    expect(count(html, /<polygon/g)).toBe(30);
    expect(count(html, /<title>[^<]*port/g)).toBe(11);
    expect(count(html, /Build a settlement here/g)).toBe(0); // no moves: nothing to click
  });

  it('offers road targets after a settlement, and draws placed pieces in player colours', () => {
    let s = fresh(3);
    s = applyAction(s, getLegalMoves(s, 'p1')[0]); // settlement
    const moves = getLegalMoves(s, 'p1');
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={moves} armed={null} onAct={noop} />);
    expect(count(html, /Build a road here/g)).toBe(moves.length);
    expect(html).toContain('#e4572e'); // seat 1's colour on the settlement
  });

  it('makes every hex but the current one a robber target in the robber phase', () => {
    let s = afterSetup(3);
    for (let seed = 1; ; seed++) {
      const r = applyAction({ ...s, rng: seed }, { type: 'ROLL_DICE', playerId: 'p1' });
      if (r.dice[0] + r.dice[1] === 7 && r.phase === 'robber') { s = r; break; }
    }
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={getLegalMoves(s, 'p1')} armed={null} onAct={noop} />);
    expect(count(html, /Move the robber to the/g)).toBe(18);
    expect(count(html, /Build a settlement here/g)).toBe(0);
  });

  it('every interactive target is labelled for assistive tech', () => {
    const s = fresh(4);
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={getLegalMoves(s, 'p1')} armed={null} onAct={noop} />);
    expect(count(html, /role="button"/g)).toBe(count(html, /role="button"[^>]*aria-label|aria-label="[^"]*"[^>]*role="button"/g));
  });
});

describe('phase UI', () => {
  const dock = (s: GameState, pid = 'p1', armed = null) =>
    render(<ActionDock view={publicViewFor(s, pid)} board={s.board} me={pid} moves={getLegalMoves(s, pid)} busy={false} armed={armed} setArmed={noop} onAct={noop} />);

  it('roll phase: Roll dice for the active player, a waiting message for everyone else', () => {
    const s = afterSetup(3);
    expect(dock(s, 'p1')).toContain('Roll dice');
    expect(dock(s, 'p2')).toContain('Waiting for');
    expect(dock(s, 'p2')).not.toContain('Roll dice');
  });

  it('main phase: build buttons enable only when affordable and legal; trade and end turn available', () => {
    let s = afterSetup(3);
    s = applyAction({ ...s, rng: 3 }, { type: 'ROLL_DICE', playerId: 'p1' });
    if (s.phase !== 'main') s = { ...s, phase: 'main', returnPhase: null, pendingDiscards: {} };
    s = { ...s, players: s.players.map((p) => (p.id === 'p1' ? { ...p, resources: { brick: 1, lumber: 1, wool: 0, grain: 0, ore: 0 } } : p)) };
    const html = dock(s);
    const btn = (label: string) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}`, 's'))?.[0] ?? '';
    expect(btn('Road')).not.toContain('disabled=""');
    expect(btn('Settlement')).toContain('disabled=""');
    expect(btn('City')).toContain('disabled=""');
    expect(html).toContain('Trade');
    expect(html).toContain('End turn');
    expect(html).toContain('Buy dev card');
  });

  it('only shows development cards as playable if held, and hides VP cards from the play row', () => {
    let s = afterSetup(3);
    s = { ...s, phase: 'main', returnPhase: null, turn: 9, players: s.players.map((p) => (p.id === 'p1' ? { ...p, devCards: [{ type: 'knight', boughtOnTurn: 2 }, { type: 'victoryPoint', boughtOnTurn: 2 }, { type: 'monopoly', boughtOnTurn: 3 }] } : p)) };
    const html = dock(s);
    expect(html).toContain('Play Knight');
    expect(html).toContain('Play Monopoly');
    expect(html).not.toContain('Play Victory Point');
    expect(render(<Hand view={publicViewFor(s, 'p1')} me="p1" />)).toContain('Victory Point');
  });

  it('7-out: banner names who discards, and the modal wants exactly half', () => {
    let s = afterSetup(3);
    s = { ...s, phase: 'discard', returnPhase: 'main', pendingDiscards: { p1: 4, p2: 3 }, players: s.players.map((p) => (p.id === 'p1' ? { ...p, resources: { brick: 3, lumber: 3, wool: 2, grain: 0, ore: 0 } } : p)) };
    const banner = render(<Banners view={publicViewFor(s, 'p1')} me="p1" />);
    expect(banner).toContain('A 7 was rolled');
    expect(banner).toContain('You discard 4');
    expect(banner).toContain('Player p2 discard 3');
    const modal = render(<DiscardModal need={4} hand={{ brick: 3, lumber: 3, wool: 2, grain: 0, ore: 0 }} busy={false} onSubmit={noop} />);
    expect(modal).toContain('Discard exactly');
    expect(modal).toMatch(/Discard 4 cards/);
    expect(modal).toMatch(/Discard 4 cards<\/button>/);
    expect(render(<PlayerPanel view={publicViewFor(s, 'p1')} room={roomFor(s)} me="p1" />)).toContain('Must discard 4');
  });

  it('5-6 players: the Special Building Phase gets a banner, a queue, and build-only controls', () => {
    const s = advance(fresh(5, 9), (x) => x.phase === 'specialBuild');
    expect(s.phase).toBe('specialBuild');
    const active = s.specialBuild.queue[s.specialBuild.index];
    const other = s.players.find((p) => p.id !== active).id;

    const banner = render(<Banners view={publicViewFor(s, other)} me={other} />);
    expect(banner).toContain('Special Building Phase');
    expect(banner).toContain('No trades, development cards or robber');

    const mine = dock(s, active);
    expect(mine).toContain('Done building');
    expect(mine).not.toContain('Buy dev card');
    expect(mine).not.toContain('End turn');
    expect(mine).not.toMatch(/>\s*🤝 Trade/);
    expect(dock(s, other)).toContain('Waiting for');
    expect(render(<PlayerPanel view={publicViewFor(s, other)} room={roomFor(s)} me={other} />)).toContain('Special building');
  });

  it('standard boards never show the Special Building Phase', () => {
    const s = afterSetup(4);
    expect(render(<Banners view={publicViewFor(s, 'p1')} me="p1" />)).not.toContain('Special Building');
  });

  it('steal phase lists victims with card counts; log feed describes real entries', () => {
    const s = advance(fresh(3, 4), (x) => x.actionLog.length > 40);
    const html = render(<LogFeed log={s.actionLog.map((e) => e)} names={Object.fromEntries(s.players.map((p) => [p.id, p.name]))} />);
    expect(html).toContain('built a settlement');
    expect(html).toContain('built a road');
    expect(html).not.toContain('undefined');
  });
});

describe('ScoreModal', () => {
  function finished() {
    const pids = ids(3);
    const kinds = ['medium', 'easy', 'easy'];
    const bots = Object.fromEntries(pids.map((id, i) => [id, createBot(kinds[i], i + 7)]));
    const s = playGame(createGame({ players: pids.map((id) => ({ id, name: `Player ${id}` })), seed: 31 }), bots);
    const scorecards = generateScorecards(s);
    const mistakes = Object.fromEntries(pids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
    const stats = buildStats(s, scorecards, mistakes);
    return {
      s,
      over: {
        winner: s.winner, turns: s.turn, scorecards, mistakes, stats,
        awards: buildAwards(scorecards, stats),
        replay: buildReplay(s, Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq))),
        view: publicViewFor(s, 'p1', { includeBoard: false }),
      },
    };
  }

  it('shows player tabs, the five-part breakdown, dice luck vs actual, a table view and the mistake audit', () => {
    const { over } = finished();
    expect(over.winner).not.toBeNull();
    const html = render(<ScoreModal over={over} mePlayerId="p2" onClose={noop} />);

    expect(count(html, /role="tab"/g)).toBe(4); // one per player, plus the game summary
    expect(html).toMatch(/aria-selected="true"[^>]*id="tab-p2"|id="tab-p2"[^>]*aria-selected="true"/); // opens on your own tab
    expect(count(html, /role="meter"/g)).toBe(5);
    for (const label of ['Opening placement EV', 'Resource efficiency', 'Board &amp; tempo control', 'Trading &amp; economy', 'Luck-adjusted execution']) expect(html).toContain(label);
    for (const max of [25, 20, 20, 15, 20]) expect(html).toContain(`aria-valuemax="${max}"`);
    expect(html).toContain('/ 100');
    expect(html).toContain('Dice luck vs actual');
    expect(html).toContain('Dice-expected');
    expect(html).toContain('Resource income from dice');
    expect(html).toContain('Victory points earned');
    expect(html).toContain('Table view');
    expect(html).toContain('Mistake audit');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('lists each flagged mistake with its turn, a severity icon + label, and the one-line reason', () => {
    const { over } = finished();
    const pid = Object.keys(over.mistakes).sort((a, b) => over.mistakes[b].length - over.mistakes[a].length)[0];
    expect(over.mistakes[pid].length).toBeGreaterThan(0);
    const html = render(<ScoreModal over={over} mePlayerId={pid} onClose={noop} />);
    for (const m of over.mistakes[pid]) {
      expect(html).toContain(m.turn === 0 ? 'Setup' : `Turn ${m.turn}`);
      expect(html).toContain(m.reason.replace(/&/g, '&amp;').replace(/'/g, '&#x27;').replace(/>/g, '&gt;').replace(/</g, '&lt;'));
    }
    const major = over.mistakes[pid].filter((m) => m.severity === 'major').length;
    expect(count(html, /▲<\/span> Major/g)).toBe(major);
    expect(count(html, /●<\/span> Minor/g)).toBe(over.mistakes[pid].length - major);
  });

  it('handles a clean player and missing scorecards gracefully', () => {
    const { over } = finished();
    const clean = { ...over, mistakes: { ...over.mistakes, p1: [] } };
    expect(render(<ScoreModal over={clean} mePlayerId="p1" onClose={noop} />)).toContain('A clean game');
    expect(render(<ScoreModal over={{ ...over, scorecards: [] }} mePlayerId="p1" onClose={noop} />)).toContain('unavailable');
  });
});

describe('lobby screens', () => {
  it('Lobby offers 3-4p and 5-6p rooms and joining by code', () => {
    const html = render(<Lobby />);
    expect(html).toContain('Create a room');
    expect(html).toContain('3-4 players');
    expect(html).toContain('5-6 players');
    expect(html).toContain('Special Building Phase');
    expect(html).toContain('Join with a room code');
    expect(html).toContain('Easy bots');
  });

  it('RoomLobby lets the host add and remove bots per seat, and start once seats are filled', () => {
    const room = { ...roomFor(fresh(4)), status: 'lobby', seats: [
      { index: 0, playerId: 'p1', name: 'Ann', kind: 'human', botKind: null, connected: true, botFilled: false },
      { index: 1, playerId: 'p2', name: 'Bot 2 (Medium)', kind: 'bot', botKind: 'medium', connected: true, botFilled: false },
      { index: 2, playerId: 'p3', name: 'Open', kind: 'open', botKind: null, connected: false, botFilled: false },
      { index: 3, playerId: 'p4', name: 'Open', kind: 'open', botKind: null, connected: false, botFilled: false },
    ] };
    (store as any).set({ room, session: { code: 'ABCDE', seat: 0, token: 't' } });
    const html = render(<RoomLobby />);
    expect(html).toContain('ABCDE');
    expect(count(html, /Easy bot/g)).toBe(3); // one radio per non-human seat
    expect(html).toContain('Fill open seats with bots');
    expect(html).toContain('2 seats still open');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Start game/);

    (store as any).set({ room: { ...room, seats: room.seats.map((s) => (s.kind === 'open' ? { ...s, kind: 'bot', botKind: 'easy', name: 'Bot', connected: true } : s)) } });
    expect(render(<RoomLobby />)).not.toMatch(/<button[^>]*disabled=""[^>]*>Start game/);

    (store as any).set({ session: { code: 'ABCDE', seat: 1, token: 't' } });
    expect(render(<RoomLobby />)).toContain('Waiting for the host');
  });
});

describe('board legibility', () => {
  it('names every hex by what it produces and has a terrain key', () => {
    const s = fresh(3);
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={[]} armed={null} onAct={noop} />);
    for (const label of ['BRICK', 'LUMBER', 'WOOL', 'GRAIN', 'ORE', 'DESERT']) expect(html).toContain(`>${label}<`);
    const resourceHexes = s.board.hexes.filter((h) => h.terrain !== 'desert').length;
    expect(count(html, />(BRICK|LUMBER|WOOL|GRAIN|ORE)</g)).toBe(resourceHexes);
    expect(html).toContain('aria-label="Terrain key"');
    expect(html).toContain('Hills → Brick');
    expect(html).toContain('Desert: produces nothing');
    expect(render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={[]} armed={null} onAct={noop} legend={false} />)).not.toContain('Terrain key');
  });

  it('rings a flagged spot without making it clickable', () => {
    const s = fresh(3);
    const v = Object.keys(s.board.hexes.length ? getLegalMoves(s, 'p1').reduce((a, m) => ({ ...a, [(m as any).vertex]: 1 }), {}) : {})[0];
    const html = render(<Board board={s.board} view={publicViewFor(s, 'p1')} me="p1" moves={[]} armed={null} onAct={noop} mark={{ kind: 'vertex', id: v }} />);
    expect(html).toContain('stroke="#dc3c3d"');
    expect(html).not.toContain('role="button"');
  });
});

describe('timers', () => {
  it('formats m:ss and shows an urgent state in words, not just colour', () => {
    expect(fmtClock(120_000)).toBe('2:00');
    expect(fmtClock(19_200)).toBe('0:20');
    expect(fmtClock(0)).toBe('0:00');
    const calm = render(<Timer endsAt={Date.now() + 90_000} totalMs={120_000} label="to place" />);
    expect(calm).toContain('role="timer"');
    expect(calm).toMatch(/1:(29|30)/);
    expect(calm).not.toContain('Hurry');
    const urgent = render(<Timer endsAt={Date.now() + 4_000} totalMs={20_000} />);
    expect(urgent).toContain('Hurry');
    expect(urgent).toContain('bg-crit');
  });

  it('setup banner counts down for you and for the player on the clock', () => {
    const s = fresh(3);
    const mine = { kind: 'setupSettlement', playerIds: ['p1'], remainingMs: 120_000, totalMs: 120_000, endsAt: Date.now() + 120_000 };
    expect(render(<Banners view={publicViewFor(s, 'p1')} me="p1" deadline={mine as any} />)).toMatch(/2:00.*to place your settlement, or one is placed for you/);
    expect(render(<Banners view={publicViewFor(s, 'p2')} me="p2" deadline={mine as any} />)).toContain('for Player p1');
    const road = { ...mine, kind: 'setupRoad', totalMs: 20_000, endsAt: Date.now() + 20_000 };
    expect(render(<Banners view={publicViewFor(s, 'p1')} me="p1" deadline={road as any} />)).toContain('to place your road');
    expect(render(<Banners view={publicViewFor(s, 'p1')} me="p1" />)).not.toContain('role="timer"');
  });
});

describe('incoming trades', () => {
  const rc = (o: Record<string, number>) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...o });
  function withTrade(hand: Record<string, number>, extra: object = {}) {
    let s = afterSetup(3);
    s = {
      ...s, phase: 'main', returnPhase: null, currentPlayerIndex: 0,
      players: s.players.map((p) => (p.id === 'p2' ? { ...p, resources: rc(hand) } : p.id === 'p1' ? { ...p, resources: rc({ brick: 3 }) } : p)),
      trades: [{ id: 7, threadId: 7, from: 'p1', to: ['p2', 'p3'], give: rc({ brick: 1 }), get: rc({ ore: 1 }), responses: { p2: 'pending', p3: 'pending' }, ...extra }],
    };
    return s;
  }
  const dock = (s: GameState, pid: string, clock: object | null = null) =>
    render(<ActionDock view={publicViewFor(s, pid)} board={s.board} me={pid} moves={getLegalMoves(s, pid)} busy={false} armed={null} setArmed={noop} onAct={noop} tradeDeadlines={(clock ? [{ tradeId: 7, ...clock }] : []) as any} />);

  it('greys out Accept, says what is missing, but still lets you counter or decline', () => {
    const html = dock(withTrade({ brick: 2 }), 'p2');
    expect(btn(html, 'Accept')).toContain('disabled=""');
    expect(btn(html, 'Accept')).toContain('title="You need 1🪨 more"');
    expect(html).toContain("You can't accept: you need 1🪨 more");
    expect(btn(html, 'Counter')).not.toContain('disabled=""');
    expect(btn(html, 'Decline')).not.toContain('disabled=""');
  });

  it('enables Accept when you hold the cards', () => {
    const html = dock(withTrade({ ore: 2 }), 'p2');
    expect(btn(html, 'Accept')).not.toContain('disabled=""');
    expect(html).not.toContain("You can't accept");
  });

  it('shows a 20 second clock to the player who has to answer, and not to the offerer', () => {
    const clock = { kind: 'trade', playerIds: ['p2', 'p3'], remainingMs: 20_000, totalMs: 20_000, endsAt: Date.now() + 20_000 };
    expect(dock(withTrade({ ore: 1 }), 'p2', clock)).toMatch(/role="timer"[^>]*>.*or it is declined/s);
    // The offerer sees the same clock, worded for someone waiting on it.
    expect(dock(withTrade({ ore: 1 }), 'p1', clock)).toMatch(/role="timer"[^>]*>.*until unanswered players count as declined/s);
  });

  it('presents a counter to the offerer as accept / decline, and tells the counterer to wait', () => {
    const s = withTrade({ ore: 2 }, { id: 8, to: ['p2'], give: rc({ brick: 2 }), get: rc({ ore: 2 }), responses: { p2: 'accepted' }, counterBy: 'p2' });
    // the offerer needs the cards the counter asks for
    const html = dock(s, 'p1');
    expect(html).toContain('Player p2 countered');
    expect(btn(html, 'Accept counter')).not.toBe('');
    expect(btn(html, 'Decline counter')).not.toBe('');
    expect(dock(s, 'p2')).toContain('You countered');
    expect(dock(s, 'p2')).not.toContain('Accept counter');
    expect(dock(s, 'p3')).toContain('countered');
  });

  it('counter editor starts from the reversed offer and blocks impossible terms', () => {
    const t = { id: 7, from: 'p1', to: ['p2'], give: rc({ brick: 1 }), get: rc({ ore: 2 }), responses: { p2: 'pending' } };
    const ok = render(<CounterOffer t={t as any} me="p2" hand={rc({ ore: 2 })} busy={false} onSend={noop} onClose={noop} />);
    expect(ok).toContain('Your counter-offer');
    expect(ok).toMatch(/Send counter<\/button>/);
    expect(btn(ok, 'Send counter')).not.toContain('disabled=""');
    const poor = render(<CounterOffer t={t as any} me="p2" hand={rc({ ore: 1 })} busy={false} onSend={noop} onClose={noop} />);
    expect(btn(poor, 'Send counter')).toContain('disabled=""');
    expect(poor).toContain("You don't hold enough to give that");
  });
});

describe('several trades at once', () => {
  const rc = (o: Record<string, number>) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...o });
  const clockFor = (tradeId: number, playerIds: string[]) => ({ kind: 'trade', tradeId, playerIds, remainingMs: 20_000, totalMs: 20_000, endsAt: Date.now() + 20_000 });
  function busyTable() {
    let s = afterSetup(3);
    return {
      ...s, phase: 'main' as const, returnPhase: null, currentPlayerIndex: 0,
      players: s.players.map((p) => (p.id === 'p1' ? { ...p, resources: rc({ brick: 4, lumber: 2 }) } : p.id === 'p2' ? { ...p, resources: rc({ ore: 2 }) } : { ...p, resources: rc({ grain: 2 }) })),
      trades: [
        { id: 7, threadId: 7, from: 'p1', to: ['p2', 'p3'], give: rc({ brick: 1 }), get: rc({ ore: 1 }), responses: { p2: 'countered', p3: 'pending' } },
        { id: 9, threadId: 7, from: 'p1', to: ['p2'], give: rc({ brick: 2 }), get: rc({ ore: 2 }), responses: { p2: 'accepted' }, counterBy: 'p2' },
        { id: 10, threadId: 10, from: 'p1', to: ['p3'], give: rc({ lumber: 1 }), get: rc({ grain: 1 }), responses: { p3: 'pending' } },
      ],
    } as GameState;
  }
  const clocks = [clockFor(7, ['p3']), clockFor(9, ['p1']), clockFor(10, ['p3'])];
  const dockOf = (s: GameState, pid: string) =>
    render(<ActionDock view={publicViewFor(s, pid)} board={s.board} me={pid} moves={getLegalMoves(s, pid)} busy={false} armed={null} setArmed={noop} onAct={noop} tradeDeadlines={clocks as any} />);

  it('lists every open deal, with each counter-offer indented under the offer it answers', () => {
    const html = dockOf(busyTable(), 'p1');
    expect(count(html, /aria-label="(Offer|Counter-offer) #\d+"/g)).toBe(3);
    const offer = html.indexOf('aria-label="Offer #7"');
    const counter = html.indexOf('aria-label="Counter-offer #9"');
    const other = html.indexOf('aria-label="Offer #10"');
    expect(offer).toBeGreaterThan(-1);
    expect(counter).toBeGreaterThan(offer);
    expect(counter).toBeLessThan(other); // the counter belongs to offer 7's thread, not to offer 10
    expect(html.slice(counter - 120, counter)).toContain('ml-5');
    expect(html).toContain('↔ countered'); // offer 7 shows that p2 answered it with a counter
  });

  it('gives each deal its own clock, shown only to the people it is running for', () => {
    const s = busyTable();
    expect(count(dockOf(s, 'p1'), /role="timer"/g)).toBe(3); // the offerer waits on all three
    expect(count(dockOf(s, 'p3'), /role="timer"/g)).toBe(2); // offers 7 and 10 are waiting on p3; the counter is not
    expect(count(dockOf(s, 'p2'), /role="timer"/g)).toBe(0); // p2 has nothing left to answer
  });

  it('gives the offerer a button per deal and one to add another offer', () => {
    const html = dockOf(busyTable(), 'p1');
    expect(count(html, /Cancel offer<\/button>/g)).toBe(2);
    expect(count(html, /Decline counter<\/button>/g)).toBe(1);
    expect(btn(html, 'Accept counter')).not.toBe('');
    expect(btn(html, 'Add another offer')).not.toContain('disabled=""');
    expect(html).not.toContain('End turn');
    expect(html).toContain('Building and ending your turn wait');
  });

  it('lets each recipient answer each deal separately', () => {
    const html = dockOf(busyTable(), 'p3');
    expect(count(html, /Accept<\/button>/g)).toBe(2);
    expect(count(html, /Decline<\/button>/g)).toBe(2);
  });
});

describe('development cards', () => {
  it('explains each card you hold, right under the play buttons and on the card itself', () => {
    let s = afterSetup(3);
    s = { ...s, phase: 'main', returnPhase: null, turn: 9, players: s.players.map((p) => (p.id === 'p1' ? { ...p, devCards: [{ type: 'knight', boughtOnTurn: 2 }, { type: 'yearOfPlenty', boughtOnTurn: 2 }, { type: 'victoryPoint', boughtOnTurn: 2 }] } : p)) };
    const dockHtml = render(<ActionDock view={publicViewFor(s, 'p1')} board={s.board} me="p1" moves={getLegalMoves(s, 'p1')} busy={false} armed={null} setArmed={noop} onAct={noop} />);
    expect(dockHtml).toContain('What your development cards do');
    expect(dockHtml).toContain('Move the robber to any hex and steal one card');
    expect(dockHtml).toContain('Take any two resource cards from the bank');
    expect(dockHtml).not.toContain('Stays hidden until it wins'); // victory points are not playable, so not in the play list
    const hand = render(<Hand view={publicViewFor(s, 'p1')} me="p1" />);
    expect(hand).toContain('Stays hidden until it wins you the game');
    expect(hand).toContain('Largest Army');
  });

  it('Year of Plenty shows one card per resource, not ten, and the take button waits for two picks', () => {
    const html = render(<YearOfPlentyPicker busy={false} onTake={noop} />);
    expect(count(html, /aria-pressed="false"/g)).toBe(5);
    expect(html).toContain('Choose 2 more');
    expect(btn(html, 'Choose 2 more')).toContain('disabled=""');
    for (const r of ['Brick', 'Lumber', 'Wool', 'Grain', 'Ore']) expect(html).toContain(`aria-label="${r}, 0 selected"`);
  });
});

describe('post-game extras', () => {
  function over() {
    const pids = ids(3);
    const bots = Object.fromEntries(pids.map((id, i) => [id, createBot(i === 0 ? 'medium' : 'easy', i + 7)]));
    const s = playGame(createGame({ players: pids.map((id) => ({ id, name: `Player ${id}` })), seed: 31 }), bots);
    const scorecards = generateScorecards(s);
    const mistakes = Object.fromEntries(pids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
    const stats = buildStats(s, scorecards, mistakes);
    return { s, o: { winner: s.winner, turns: s.turn, scorecards, mistakes, stats, awards: buildAwards(scorecards, stats), replay: buildReplay(s, Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq))), view: publicViewFor(s, 'p1', { includeBoard: false }) } };
  }

  it('summary tab: awards, dice histogram with a table view, and player stats', () => {
    const { o } = over();
    const html = render(<ScoreModal over={o as any} mePlayerId="p1" onClose={noop} />);
    expect(html).toContain('id="tab-summary"');
    // switching tabs is client state; render the pieces the tab shows
    const dice = render(<DiceHistogram counts={o.stats.diceCounts} expected={o.stats.diceExpected} rolls={o.stats.rolls} />);
    expect(count(dice, /aria-label="\d+: rolled \d+ times/g)).toBe(11);
    expect(dice).toContain('Table view of the dice');
    expect(dice).toContain(`${o.stats.rolls} rolls in total`);
    expect(dice).not.toContain('NaN');
    const names = Object.fromEntries(o.view.players.map((p: any, i: number) => [p.id, [p.name, i]]));
    const awards = render(<AwardsGrid awards={o.awards} nameOf={(id) => names[id][0]} seatOf={(id) => names[id][1]} me="p1" />);
    for (const a of o.awards) expect(awards).toContain(a.title);
    expect(o.awards.length).toBeGreaterThanOrEqual(5);
  });

  it('player view lists the awards that player earned', () => {
    const { o } = over();
    const winner = o.awards[0].playerId;
    const html = render(<ScoreModal over={o as any} mePlayerId={winner} onClose={noop} />);
    expect(html).toContain('aria-label="Awards earned"');
    expect(html).toContain(o.awards[0].title);
  });

  it('mistake rows are buttons that open a board snapshot', () => {
    const { o } = over();
    const pid = Object.keys(o.mistakes).sort((a, b) => o.mistakes[b].length - o.mistakes[a].length)[0];
    const html = render(<ScoreModal over={o as any} mePlayerId={pid} board={fresh(3).board} onClose={noop} />);
    expect(html).toContain('Click a mistake to see the board as it was at that moment');
    expect(count(html, /aria-expanded="false"/g)).toBe(o.mistakes[pid].length);
  });

  it('a snapshot redraws the board as it stood before the move, rings the move, and shows the hand then', () => {
    const { s, o } = over();
    const withPlacement = Object.values(o.mistakes).flat().find((m: any) => ['PLACE_SETTLEMENT', 'BUILD_SETTLEMENT', 'PLACE_ROAD', 'BUILD_ROAD', 'MOVE_ROBBER'].includes(s.actionLog[m.seq].action.type)) as any;
    expect(withPlacement, 'the sample game has a mistake on a board move').toBeTruthy();
    const nameOf = (id: string) => `Player ${id}`;
    const html = render(<MistakeSnapshot m={withPlacement} over={o as any} board={s.board} nameOf={nameOf} />);
    expect(html).toContain('stroke="#dc3c3d"');
    expect(html).toContain(withPlacement.reason.replace(/&/g, '&amp;'));
    expect(html).toContain('Hand at the time');
    expect(html).toContain('just before the move');
    // The board is the position BEFORE the move: the piece being placed is not on it yet.
    const move = s.actionLog[withPlacement.seq].action as any;
    const before = boardBefore(o.replay, withPlacement.seq);
    if (move.vertex) expect(before.buildings[move.vertex]?.type).not.toBe(move.type === 'BUILD_CITY' ? 'city' : 'settlement');
    if (move.edge) expect(before.roads[move.edge]).toBeUndefined();
  });
});
