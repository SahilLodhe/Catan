// Shared board-evaluation helpers used by the bots and the analytics. Pure functions only.
import { RESOURCES } from './constants';
import { emptyResources } from './resources';
import { vertexSatisfiesDistance } from './rules';
import type { Action, Board, Building, EdgeId, GameState, PlayerId, Resource, ResourceCounts, VertexId } from './types';

/** Number of dice combinations (out of 36) that roll `token`. 6 and 8 -> 5, 2 and 12 -> 1. */
export const tokenPips = (token: number | null): number => (token === null ? 0 : 6 - Math.abs(7 - token));

export function vertexPips(board: Board, v: VertexId): number {
  let n = 0;
  for (const h of board.vertices[v].hexes) n += tokenPips(board.hexById[h].token);
  return n;
}

/** Pips per resource that a building on `v` would produce. */
export function vertexYield(board: Board, v: VertexId): ResourceCounts {
  const out = emptyResources();
  for (const h of board.vertices[v].hexes) {
    const hex = board.hexById[h];
    if (hex.terrain !== 'desert') out[hex.terrain] += tokenPips(hex.token);
  }
  return out;
}

/**
 * Expected-value score of a settlement site: raw pips, a diversity bonus, and a port bonus.
 * With `owned` (pips already produced), new resources are worth more than duplicates.
 */
export function settlementEV(board: Board, v: VertexId, owned?: Partial<ResourceCounts>): number {
  const y = vertexYield(board, v);
  let ev = 0;
  for (const r of RESOURCES) {
    if (y[r] === 0) continue;
    ev += y[r] + (owned ? ((owned[r] ?? 0) > 0 ? 0.5 : 2.5) : 2);
  }
  const port = board.vertices[v].port;
  if (port === 'generic') ev += 1.5;
  else if (port) ev += 1 + 0.5 * y[port];
  return ev;
}

/** Vertices that are empty and satisfy the distance rule (ignores road connectivity). */
export function openVertices(board: Board, buildings: Record<VertexId, Building>): VertexId[] {
  return Object.keys(board.vertices).filter(
    (v) => !buildings[v] && board.vertices[v].neighbors.every((n) => !buildings[n]),
  );
}

/** Pips per resource across all of a player's buildings (cities count double). */
export function playerYield(board: Board, buildings: Record<VertexId, Building>, pid: PlayerId): ResourceCounts {
  const out = emptyResources();
  for (const [v, b] of Object.entries(buildings)) {
    if (b.owner !== pid) continue;
    const y = vertexYield(board, v);
    for (const r of RESOURCES) out[r] += y[r] * (b.type === 'city' ? 2 : 1);
  }
  return out;
}

export const sumPips = (y: Partial<ResourceCounts>): number => RESOURCES.reduce((n, r) => n + (y[r] ?? 0), 0);

/** A road end is "connected" if the player has a building there or another road of theirs touches it. */
export function isConnectedEnd(s: GameState, pid: PlayerId, v: VertexId, exceptEdge?: EdgeId): boolean {
  if (s.buildings[v]?.owner === pid) return true;
  return s.board.vertices[v].edges.some((e) => e !== exceptEdge && s.roads[e] === pid);
}

/** The free end of a candidate road, or null if both or neither ends connect to the player's network. */
export function outerEnd(s: GameState, pid: PlayerId, e: EdgeId): VertexId | null {
  const [a, b] = s.board.edges[e].vertices;
  const ca = isConnectedEnd(s, pid, a, e);
  const cb = isConnectedEnd(s, pid, b, e);
  if (ca === cb) return null;
  return ca ? b : a;
}

/**
 * Best settlement-site EV reachable from `from` using at most `depth` more roads,
 * discounted 0.55 per extra road. Opponent buildings block passage.
 */
export function expansionScore(
  s: GameState,
  pid: PlayerId,
  from: VertexId,
  depth = 2,
  owned?: Partial<ResourceCounts>,
): number {
  const occupant = s.buildings[from];
  let best = 0;
  if (!occupant && vertexSatisfiesDistance(s, from)) best = settlementEV(s.board, from, owned);
  if (depth > 0 && !(occupant && occupant.owner !== pid)) {
    for (const e of s.board.vertices[from].edges) {
      if (s.roads[e]) continue;
      const [x, y] = s.board.edges[e].vertices;
      best = Math.max(best, 0.55 * expansionScore(s, pid, x === from ? y : x, depth - 1, owned));
    }
  }
  return best;
}

/**
 * Rebuilds buildings/roads incrementally from an action log. Analytics step through the
 * log with one of these so they can ask "what did the board look like when X happened".
 */
export class Replay {
  buildings: Record<VertexId, Building> = {};
  roads: Record<EdgeId, PlayerId> = {};
  constructor(readonly board: Board) {}

  apply(a: Action): void {
    switch (a.type) {
      case 'PLACE_SETTLEMENT':
      case 'BUILD_SETTLEMENT':
        this.buildings[a.vertex] = { owner: a.playerId, type: 'settlement' };
        break;
      case 'BUILD_CITY':
        this.buildings[a.vertex] = { owner: a.playerId, type: 'city' };
        break;
      case 'PLACE_ROAD':
      case 'BUILD_ROAD':
        this.roads[a.edge] = a.playerId;
        break;
      default:
    }
  }

  /** Minimal GameState view: enough for the placement helpers in rules.ts. */
  view(): GameState {
    return { board: this.board, buildings: this.buildings, roads: this.roads } as unknown as GameState;
  }
}

export const resourceTotal = (rc: Partial<Record<Resource, number>>): number => RESOURCES.reduce((n, r) => n + (rc[r] ?? 0), 0);
