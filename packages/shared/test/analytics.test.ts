import { beforeAll, describe, expect, it } from 'vitest';
import {
  type GameState,
  MediumBot,
  SCORE_MAX,
  activePlayerId,
  analyzeMistakes,
  applyAction,
  createBot,
  createGame,
  expansionScore,
  generateScorecards,
  getLegalMoves,
  openVertices,
  playGame,
  vertexPips,
} from '../src';
import { autoSetup, ids, newGame, rollTotal, setHand, tweak } from './helpers';

/** Setup draft played by MediumBot, so starting positions are realistic and vary by seed. */
function botSetup(s: GameState): GameState {
  const bot = new MediumBot(1);
  while (s.phase === 'setup') {
    const pid = activePlayerId(s)!;
    s = applyAction(s, bot.chooseAction(s, pid));
  }
  return s;
}

const mistakesOf = (s: GameState, pid: string, type: string) => analyzeMistakes(pid, s.actionLog, s).filter((m) => m.type === type);

describe('generateScorecards', () => {
  const finished: { s: GameState; kinds: Record<string, string> }[] = [];
  beforeAll(() => {
    for (const [n, seed] of [[3, 41], [4, 42], [5, 43], [6, 44]] as const) {
      const pids = ids(n);
      const kinds = Object.fromEntries(pids.map((id, i) => [id, i % 2 === 0 ? 'medium' : 'easy'])) as Record<string, 'medium' | 'easy'>;
      const bots = Object.fromEntries(pids.map((id, i) => [id, createBot(kinds[id], seed * 10 + i)]));
      finished.push({ s: playGame(createGame({ players: pids.map((id) => ({ id })), seed }), bots), kinds });
    }
  });

  it('returns a 0-100 score per player whose five components respect their caps and sum to the total', () => {
    for (const { s } of finished) {
      const cards = generateScorecards(s, s.actionLog);
      expect(cards.map((c) => c.playerId)).toEqual(s.players.map((p) => p.id));
      for (const c of cards) {
        expect(c.total).toBeGreaterThanOrEqual(0);
        expect(c.total).toBeLessThanOrEqual(100);
        let sum = 0;
        for (const k of Object.keys(SCORE_MAX) as (keyof typeof SCORE_MAX)[]) {
          expect(c.components[k]).toBeGreaterThanOrEqual(0);
          expect(c.components[k]).toBeLessThanOrEqual(SCORE_MAX[k]);
          sum += c.components[k];
        }
        expect(Math.abs(sum - c.total)).toBeLessThan(0.11);
        expect(Number.isFinite(c.details.expectedVP)).toBe(true);
      }
      expect(Object.values(SCORE_MAX).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  it('rates the heuristic bot above the random bot on average, and the winner is ahead of the pack', () => {
    const med: number[] = [];
    const easy: number[] = [];
    for (const { s, kinds } of finished) {
      for (const c of generateScorecards(s)) (kinds[c.playerId] === 'medium' ? med : easy).push(c.total);
      const cards = generateScorecards(s);
      const winner = cards.find((c) => c.details.won)!;
      expect(winner.total).toBeGreaterThan(cards.reduce((a, c) => a + c.total, 0) / cards.length);
    }
    const avg = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;
    expect(avg(med)).toBeGreaterThan(avg(easy) + 10);
  });

  it('works mid-game (no winner) and with the default actionLog argument', () => {
    const pids = ids(4);
    const bots = Object.fromEntries(pids.map((id, i) => [id, createBot('medium', i)]));
    const s = playGame(createGame({ players: pids.map((id) => ({ id })), seed: 5 }), bots, { maxActions: 60 });
    expect(s.phase).not.toBe('gameOver');
    const cards = generateScorecards(s);
    expect(cards).toEqual(generateScorecards(s, s.actionLog));
    for (const c of cards) expect(Number.isFinite(c.total) && c.total >= 0 && c.total <= 100).toBe(true);
  });

  it('opening score drops when starting settlements are poor picks', () => {
    // p1 takes the best-pip vertices available; p2 takes the worst.
    let s = newGame(3, 5);
    const pickAndRoad = (pid: string, choose: (vs: string[]) => string): void => {
      const open = openVertices(s.board, s.buildings);
      s = applyAction(s, { type: 'PLACE_SETTLEMENT', playerId: pid, vertex: choose(open) });
      s = applyAction(s, getLegalMoves(s, pid)[0]);
    };
    const byPips = (vs: string[], dir: 1 | -1) => vs.slice().sort((a, b) => dir * (vertexPips(s.board, b) - vertexPips(s.board, a)))[0];
    pickAndRoad('p1', (vs) => byPips(vs, 1));
    pickAndRoad('p2', (vs) => byPips(vs, -1));
    pickAndRoad('p3', (vs) => byPips(vs, 1));
    pickAndRoad('p3', (vs) => byPips(vs, 1));
    pickAndRoad('p2', (vs) => byPips(vs, -1));
    pickAndRoad('p1', (vs) => byPips(vs, 1));
    const [c1, c2] = generateScorecards(s);
    expect(c1.components.openingPlacement).toBeGreaterThan(c2.components.openingPlacement + 5);
  });
});

describe('analyzeMistakes', () => {
  it('flags a poor opening settlement (turn 0) and not the best pick', () => {
    let s = newGame(3, 5);
    const pips = (v: string) => vertexPips(s.board, v);
    const best = Object.keys(s.board.vertices).sort((a, b) => pips(b) - pips(a))[0];
    s = applyAction(s, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex: best });
    s = applyAction(s, getLegalMoves(s, 'p1')[0]);
    const worst = openVertices(s.board, s.buildings).sort((a, b) => pips(a) - pips(b))[0];
    s = applyAction(s, { type: 'PLACE_SETTLEMENT', playerId: 'p2', vertex: worst });
    expect(mistakesOf(s, 'p1', 'opening_pips')).toHaveLength(0);
    const m = mistakesOf(s, 'p2', 'opening_pips');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ turn: 0, playerId: 'p2' });
    expect(m[0].reason).toMatch(/pips/);
  });

  it('flags 7-out over-holding (8+ cards, build legal) and marks it major when a 7 follows', () => {
    let s = rollTotal(autoSetup(newGame(4)), 6);
    s = setHand(s, 'p1', { brick: 2, lumber: 2, wool: 2, grain: 2 });
    s = applyAction(s, { type: 'END_TURN', playerId: 'p1' });
    let m = mistakesOf(s, 'p1', 'seven_out_overholding');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ turn: 1, severity: 'minor' });
    expect(m[0].reason).toMatch(/8 cards/);

    s = rollTotal(s, 7); // p2 rolls a 7; p1 must discard 4
    s = applyAction(s, getLegalMoves(s, 'p1')[0]);
    m = mistakesOf(s, 'p1', 'seven_out_overholding');
    expect(m[0].severity).toBe('major');
    expect(m[0].reason).toMatch(/lost 4/);
  });

  it('does not flag 7 cards, or 8 cards with nothing buildable', () => {
    let s = rollTotal(autoSetup(newGame(4)), 6);
    s = setHand(s, 'p1', { brick: 2, lumber: 2, wool: 2, grain: 1 });
    s = applyAction(s, { type: 'END_TURN', playerId: 'p1' });
    expect(mistakesOf(s, 'p1', 'seven_out_overholding')).toHaveLength(0);
    s = rollTotal(s, 6);
    s = setHand(s, 'p2', { wool: 8 }); // only wool: no build is affordable
    s = applyAction(s, { type: 'END_TURN', playerId: 'p2' });
    expect(mistakesOf(s, 'p2', 'seven_out_overholding')).toHaveLength(0);
  });

  it('flags trading with the VP leader, for the non-leader side only', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = tweak(s, (d) => {
      for (const v of Object.keys(d.buildings)) if (d.buildings[v].owner === 'p2') d.buildings[v].type = 'city';
      d.largestArmy.holder = 'p2';
      d.longestRoad.holder = 'p2'; // 2 cities (4) + 2 + 2 = 8 public VP
    });
    s = setHand(s, 'p1', { brick: 1 });
    s = setHand(s, 'p2', { ore: 1 });
    s = applyAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: { brick: 1 } as never, get: { ore: 1 } as never, to: ['p2'] });
    const id = s.pendingTrade!.id;
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: id });
    s = applyAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: id, withPlayer: 'p2' });
    const m = mistakesOf(s, 'p1', 'trade_with_leader');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ turn: 1, severity: 'major' });
    expect(m[0].reason).toMatch(/p2 \(8 VP\)/);
    expect(mistakesOf(s, 'p2', 'trade_with_leader')).toHaveLength(0);
    expect(mistakesOf(s, 'p3', 'trade_with_leader')).toHaveLength(0);
  });

  it('flags a road into a dead end, and not a road toward open sites', () => {
    // Find a board position (by seed) where p1 has both a dead-end and a live free edge to build on.
    const classify = (s0: GameState) =>
      Object.keys(s0.buildings)
        .filter((v) => s0.buildings[v].owner === 'p1')
        .flatMap((v) => s0.board.vertices[v].edges.filter((e) => !s0.roads[e]).map((e) => ({ v, e })))
        .map((c) => {
          const [a, b] = s0.board.edges[c.e].vertices;
          return { ...c, score: expansionScore({ ...s0, roads: { ...s0.roads, [c.e]: 'p1' } }, 'p1', a === c.v ? b : a, 2) };
        });
    let s0!: GameState;
    let dead!: { e: string };
    let live!: { e: string };
    for (let seed = 1; seed < 60 && !(dead && live); seed++) {
      s0 = rollTotal(botSetup(newGame(3, seed)), 6);
      const cs = classify(s0);
      dead = cs.find((c) => c.score === 0)!;
      live = cs.find((c) => c.score > 0)!;
    }
    expect(dead).toBeDefined();
    expect(live).toBeDefined();

    const build = (edge: string) => applyAction(setHand(s0, 'p1', { brick: 1, lumber: 1 }), { type: 'BUILD_ROAD', playerId: 'p1', edge });
    const m = mistakesOf(build(dead.e), 'p1', 'dead_end_road');
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ turn: 1, playerId: 'p1' });
    expect(m[0].reason).toMatch(/dead-ends next to p\d's settlement/);
    expect(mistakesOf(build(live.e), 'p1', 'dead_end_road')).toHaveLength(0);
  });

  it('flags a robber placed on your own hex', () => {
    let s = autoSetup(newGame(3, 9));
    s = rollTotal(s, 7);
    expect(s.phase).toBe('robber');
    const sv = Object.keys(s.buildings).find((v) => s.buildings[v].owner === 'p1')!;
    const hex = s.board.vertices[sv].hexes.find((h) => h !== s.robberHex && s.board.hexById[h].token !== null)!;
    s = applyAction(s, { type: 'MOVE_ROBBER', playerId: 'p1', hex });
    const m = mistakesOf(s, 'p1', 'robber_misplacement');
    expect(m).toHaveLength(1);
    expect(m[0].reason).toMatch(/your own/);
    expect(m[0].turn).toBe(1);
  });

  it('flags a 4:1 bank trade made without trying a player trade, but not one after an offer', () => {
    const base = () => {
      const s = newGame(3, 12);
      for (const v of Object.values(s.board.vertices)) v.port = null; // fresh test-local board: remove ports so the ratio is 4:1
      s.board.ports.length = 0;
      let g = rollTotal(autoSetup(s), 6);
      g = setHand(g, 'p1', { ore: 4 });
      return setHand(g, 'p2', { wool: 1 });
    };
    let s = applyAction(base(), { type: 'BANK_TRADE', playerId: 'p1', give: 'ore', receive: 'wool' });
    const m = mistakesOf(s, 'p1', 'bank_trade_4to1');
    expect(m).toHaveLength(1);
    expect(m[0].reason).toMatch(/without offering a player trade first; p2 held wool/);

    s = base();
    s = applyAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: { ore: 1 } as never, get: { wool: 1 } as never, to: ['p2'] });
    s = applyAction(s, { type: 'REJECT_TRADE', playerId: 'p2', tradeId: s.pendingTrade!.id });
    s = applyAction(s, { type: 'BANK_TRADE', playerId: 'p1', give: 'ore', receive: 'wool' });
    expect(mistakesOf(s, 'p1', 'bank_trade_4to1')).toHaveLength(0);
  });

  it('returns mistakes in log order with turn numbers and reasons', () => {
    const pids = ids(4);
    const bots = Object.fromEntries(pids.map((id, i) => [id, createBot('easy', i + 1)]));
    const s = playGame(createGame({ players: pids.map((id) => ({ id })), seed: 8 }), bots, { maxTurns: 80 });
    const all = pids.flatMap((id) => analyzeMistakes(id, s.actionLog, s));
    expect(all.length).toBeGreaterThan(0);
    for (const id of pids) {
      const ms = analyzeMistakes(id, s.actionLog, s);
      expect(ms.map((m) => m.seq)).toEqual(ms.map((m) => m.seq).sort((a, b) => a - b));
      for (const m of ms) {
        expect(m.turn).toBe(s.actionLog[m.seq].turn);
        expect(m.playerId).toBe(id);
        expect(m.reason.length).toBeGreaterThan(10);
        expect(m.reason).not.toContain('\n');
      }
    }
  });
});
