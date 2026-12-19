import { LARGEST_ARMY_MIN, LONGEST_ROAD_MIN, RESOURCES } from './constants';
import { totalResources } from './resources';
import type {
  ContextSnapshot,
  EdgeId,
  GameState,
  PlayerId,
  PlayerState,
  Resource,
  VertexId,
} from './types';

export const getPlayer = (s: GameState, id: PlayerId): PlayerState | undefined => s.players.find((p) => p.id === id);
export const currentPlayer = (s: GameState): PlayerState => s.players[s.currentPlayerIndex];

// ------------------------------------------------------------ placement

/** Vertex is empty and no neighbouring vertex is built on (distance rule). */
export function vertexSatisfiesDistance(s: GameState, v: VertexId): boolean {
  const vx = s.board.vertices[v];
  if (!vx || s.buildings[v]) return false;
  return vx.neighbors.every((n) => !s.buildings[n]);
}

export function playerHasRoadAt(s: GameState, pid: PlayerId, v: VertexId): boolean {
  return s.board.vertices[v].edges.some((e) => s.roads[e] === pid);
}

/** Settlement placement outside setup: distance rule + connected to own road. */
export function canPlaceSettlement(s: GameState, pid: PlayerId, v: VertexId): boolean {
  return vertexSatisfiesDistance(s, v) && playerHasRoadAt(s, pid, v);
}

/** Road placement outside setup: empty edge connected to own building, or own road not cut by an opponent building. */
export function canPlaceRoad(s: GameState, pid: PlayerId, e: EdgeId): boolean {
  const edge = s.board.edges[e];
  if (!edge || s.roads[e]) return false;
  return edge.vertices.some((v) => {
    const b = s.buildings[v];
    if (b) return b.owner === pid;
    return s.board.vertices[v].edges.some((other) => other !== e && s.roads[other] === pid);
  });
}

export function legalRoadEdges(s: GameState, pid: PlayerId): EdgeId[] {
  return Object.keys(s.board.edges).filter((e) => canPlaceRoad(s, pid, e));
}

// ------------------------------------------------------------ longest road

/** Longest simple trail (no edge reused) of `pid`'s roads; opponent buildings cut through-traversal. */
export function longestRoadLength(s: GameState, pid: PlayerId): number {
  const own = Object.keys(s.roads).filter((e) => s.roads[e] === pid);
  if (own.length === 0) return 0;
  const adj = new Map<VertexId, EdgeId[]>();
  for (const e of own) {
    for (const v of s.board.edges[e].vertices) {
      if (!adj.has(v)) adj.set(v, []);
      adj.get(v)!.push(e);
    }
  }
  const blocked = (v: VertexId): boolean => {
    const b = s.buildings[v];
    return !!b && b.owner !== pid;
  };
  const used = new Set<EdgeId>();
  const dfs = (v: VertexId): number => {
    let best = 0;
    for (const e of adj.get(v) ?? []) {
      if (used.has(e)) continue;
      const [a, b] = s.board.edges[e].vertices;
      const next = a === v ? b : a;
      used.add(e);
      best = Math.max(best, 1 + (blocked(next) ? 0 : dfs(next)));
      used.delete(e);
    }
    return best;
  };
  let max = 0;
  for (const v of adj.keys()) max = Math.max(max, dfs(v));
  return max;
}

/**
 * Recompute all road lengths and the Longest Road holder.
 * - Holder keeps it while still >= 5 and not strictly beaten.
 * - Otherwise the unique strict maximum (>= 5) takes it; a tie for the lead leaves it unclaimed.
 * Mutates the draft.
 */
export function updateLongestRoad(d: GameState): void {
  const lengths: Record<PlayerId, number> = {};
  for (const p of d.players) lengths[p.id] = longestRoadLength(d, p.id);
  d.longestRoad.lengths = lengths;

  const holder = d.longestRoad.holder;
  const max = Math.max(...Object.values(lengths));
  if (holder && lengths[holder] >= LONGEST_ROAD_MIN && lengths[holder] === max) return;
  if (max < LONGEST_ROAD_MIN) {
    d.longestRoad.holder = null;
    return;
  }
  const leaders = d.players.filter((p) => lengths[p.id] === max);
  d.longestRoad.holder = leaders.length === 1 ? leaders[0].id : null;
}

export function updateLargestArmy(d: GameState): void {
  const holder = d.largestArmy.holder;
  const holderKnights = holder ? getPlayer(d, holder)!.knightsPlayed : LARGEST_ARMY_MIN - 1;
  for (const p of d.players) {
    if (p.id !== holder && p.knightsPlayed > holderKnights && p.knightsPlayed >= LARGEST_ARMY_MIN) {
      d.largestArmy.holder = p.id;
      return;
    }
  }
}

// ------------------------------------------------------------ scoring

export function publicVictoryPoints(s: GameState, pid: PlayerId): number {
  let vp = 0;
  for (const b of Object.values(s.buildings)) if (b.owner === pid) vp += b.type === 'city' ? 2 : 1;
  if (s.longestRoad.holder === pid) vp += 2;
  if (s.largestArmy.holder === pid) vp += 2;
  return vp;
}

export function totalVictoryPoints(s: GameState, pid: PlayerId): number {
  const p = getPlayer(s, pid);
  const hidden = p ? p.devCards.filter((c) => c.type === 'victoryPoint').length : 0;
  return publicVictoryPoints(s, pid) + hidden;
}

// ------------------------------------------------------------ trading

/** Best maritime ratio the player has for giving away `r`. */
export function tradeRatio(s: GameState, pid: PlayerId, r: Resource): number {
  let ratio = 4;
  for (const [v, b] of Object.entries(s.buildings)) {
    if (b.owner !== pid) continue;
    const port = s.board.vertices[v].port;
    if (port === r) return 2;
    if (port === 'generic') ratio = 3;
  }
  return ratio;
}

// ------------------------------------------------------------ analytics

export function snapshot(s: GameState): ContextSnapshot {
  const vp: ContextSnapshot['victoryPoints'] = {};
  const hands: ContextSnapshot['hands'] = {};
  const handSizes: Record<string, number> = {};
  const devCardCounts: Record<string, number> = {};
  const knights: Record<string, number> = {};
  for (const p of s.players) {
    vp[p.id] = { public: publicVictoryPoints(s, p.id), total: totalVictoryPoints(s, p.id) };
    hands[p.id] = { ...p.resources };
    handSizes[p.id] = totalResources(p.resources);
    devCardCounts[p.id] = p.devCards.length;
    knights[p.id] = p.knightsPlayed;
  }
  return {
    phase: s.phase,
    turn: s.turn,
    currentPlayerId: s.players[s.currentPlayerIndex].id,
    victoryPoints: vp,
    hands,
    handSizes,
    devCardCounts,
    knightsPlayed: knights,
    roadLengths: { ...s.longestRoad.lengths },
    longestRoadHolder: s.longestRoad.holder,
    largestArmyHolder: s.largestArmy.holder,
    robberHex: s.robberHex,
    bank: { ...s.bank },
    devDeckRemaining: s.devDeck.length,
  };
}

export { RESOURCES };
