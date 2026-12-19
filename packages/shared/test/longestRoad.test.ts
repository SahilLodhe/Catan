import { describe, expect, it } from 'vitest';
import { type GameState, applyAction, longestRoadLength, updateLongestRoad } from '../src';
import { findPath, newGame, setHand, tweak } from './helpers';

/** Fresh main-phase state with hand-placed roads; `current` is the acting player. */
function scenario(n: number, roads: Record<string, string[]>, current: string): GameState {
  const s = tweak(newGame(n), (d) => {
    d.phase = 'main';
    d.setup = null;
    d.turn = 5;
    d.currentPlayerIndex = d.players.findIndex((p) => p.id === current);
    for (const [pid, edges] of Object.entries(roads)) {
      for (const e of edges) d.roads[e] = pid;
      d.players.find((p) => p.id === pid)!.roadsLeft -= edges.length;
    }
    updateLongestRoad(d);
  });
  return setHand(s, current, { brick: 1, lumber: 1, wool: 1, grain: 1 });
}

const thirdEdge = (s: GameState, v: string, path: string[]): string =>
  s.board.vertices[v].edges.find((e) => !path.includes(e))!;

const neighborhood = (s: GameState, vs: string[]): Set<string> =>
  new Set(vs.flatMap((v) => [v, ...s.board.vertices[v].neighbors]));

describe('longest road', () => {
  const board = newGame(4).board;
  const deg3 = (v: string) => board.vertices[v].neighbors.length === 3;

  it('counts a closed ring and branches as the longest single trail', () => {
    const hex = board.hexes[9];
    const s = tweak(newGame(3), (d) => {
      for (const e of hex.edges) d.roads[e] = 'p1';
    });
    expect(longestRoadLength(s, 'p1')).toBe(6);
    // Add a spur: trail can run around the ring and out the spur.
    const v = hex.vertices.find(deg3)!;
    const spur = board.vertices[v].edges.find((e) => !hex.edges.includes(e))!;
    const s2 = tweak(s, (d) => (d.roads[spur] = 'p1'));
    expect(longestRoadLength(s2, 'p1')).toBe(7);
  });

  it('own settlements do not split a road; opponent settlements do', () => {
    const path = findPath(board, 6, (vs) => deg3(vs[3]));
    const s = tweak(newGame(3), (d) => {
      for (const e of path.edges) d.roads[e] = 'p1';
      d.buildings[path.vertices[3]] = { owner: 'p1', type: 'settlement' };
    });
    expect(longestRoadLength(s, 'p1')).toBe(6);
    const s2 = tweak(s, (d) => (d.buildings[path.vertices[3]] = { owner: 'p2', type: 'settlement' }));
    expect(longestRoadLength(s2, 'p1')).toBe(3);
    // Opponent at an endpoint doesn't shorten anything.
    const s3 = tweak(s, (d) => {
      delete d.buildings[path.vertices[3]];
      d.buildings[path.vertices[0]] = { owner: 'p2', type: 'settlement' };
    });
    expect(longestRoadLength(s3, 'p1')).toBe(6);
  });

  it('split 3+3: holder loses the card and nobody else qualifies', () => {
    const path = findPath(board, 6, (vs) => deg3(vs[3]));
    const spur = thirdEdge(newGame(3), path.vertices[3], path.edges);
    let s = scenario(3, { p1: path.edges, p2: [spur] }, 'p2');
    expect(s.longestRoad.holder).toBe('p1');
    s = applyAction(s, { type: 'BUILD_SETTLEMENT', playerId: 'p2', vertex: path.vertices[3] });
    expect(s.longestRoad.lengths.p1).toBe(3);
    expect(s.longestRoad.holder).toBeNull();
    const events = s.actionLog[s.actionLog.length - 1].events;
    expect(events).toContainEqual({ type: 'LONGEST_ROAD_CHANGED', from: 'p1', to: null });
    expect(events).toContainEqual({ type: 'ROAD_SPLIT', vertex: path.vertices[3], broken: [{ playerId: 'p1', from: 6, to: 3 }] });
    const last = s.actionLog[s.actionLog.length - 1];
    expect(last.pre.longestRoadHolder).toBe('p1');
    expect(last.post.longestRoadHolder).toBeNull();
    expect(last.pre.victoryPoints.p1.public - last.post.victoryPoints.p1.public).toBe(2);
  });

  it('split 5+2: holder keeps the card, even when tied with another 5', () => {
    const path = findPath(board, 7, (vs) => deg3(vs[5]));
    const spur = thirdEdge(newGame(3), path.vertices[5], path.edges);
    const avoid = neighborhood(newGame(3), [...path.vertices, ...newGame(3).board.edges[spur].vertices]);
    const other = findPath(board, 5, () => true, avoid);
    let s = scenario(3, { p1: path.edges, p2: [spur], p3: other.edges }, 'p2');
    expect(s.longestRoad.holder).toBe('p1');
    s = applyAction(s, { type: 'BUILD_SETTLEMENT', playerId: 'p2', vertex: path.vertices[5] });
    expect(s.longestRoad.lengths).toMatchObject({ p1: 5, p3: 5 });
    expect(s.longestRoad.holder).toBe('p1');
  });

  it('split 4+4: unique new leader takes it; a tie for the lead leaves it unclaimed', () => {
    const g = newGame(4);
    const path = findPath(board, 8, (vs) => deg3(vs[4]));
    const spur = thirdEdge(g, path.vertices[4], path.edges);
    const avoid1 = neighborhood(g, [...path.vertices, ...g.board.edges[spur].vertices]);
    const r3 = findPath(board, 5, () => true, avoid1);
    const avoid2 = new Set([...avoid1, ...neighborhood(g, r3.vertices)]);

    // p4 has a unique 6 -> p4 takes over.
    const r4six = findPath(board, 6, () => true, avoid2);
    let s = scenario(4, { p1: path.edges, p2: [spur], p3: r3.edges, p4: r4six.edges }, 'p2');
    expect(s.longestRoad.holder).toBe('p1');
    s = applyAction(s, { type: 'BUILD_SETTLEMENT', playerId: 'p2', vertex: path.vertices[4] });
    expect(s.longestRoad.lengths).toMatchObject({ p1: 4, p3: 5, p4: 6 });
    expect(s.longestRoad.holder).toBe('p4');

    // p3 and p4 tie at 5 -> nobody holds it.
    const r4five = { edges: r4six.edges.slice(0, 5) };
    let t = scenario(4, { p1: path.edges, p2: [spur], p3: r3.edges, p4: r4five.edges }, 'p2');
    t = applyAction(t, { type: 'BUILD_SETTLEMENT', playerId: 'p2', vertex: path.vertices[4] });
    expect(t.longestRoad.lengths).toMatchObject({ p1: 4, p3: 5, p4: 5 });
    expect(t.longestRoad.holder).toBeNull();
  });

  it('a strictly longer road takes the card; equal length does not', () => {
    const g = newGame(3);
    const a = findPath(board, 5, () => true);
    const b = findPath(board, 6, () => true, neighborhood(g, a.vertices));
    let s = scenario(3, { p1: a.edges, p2: b.edges.slice(0, 4) }, 'p2');
    s = setHand(s, 'p2', { brick: 2, lumber: 2 });
    expect(s.longestRoad.holder).toBe('p1');
    s = applyAction(s, { type: 'BUILD_ROAD', playerId: 'p2', edge: b.edges[4] });
    expect(s.longestRoad.holder).toBe('p1'); // 5 vs 5
    s = applyAction(s, { type: 'BUILD_ROAD', playerId: 'p2', edge: b.edges[5] });
    expect(s.longestRoad.holder).toBe('p2'); // 6 vs 5
  });
});
