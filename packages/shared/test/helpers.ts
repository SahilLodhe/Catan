import { clone } from '../src/clone';
import {
  type Action,
  type Board,
  type GameState,
  type ResourceCounts,
  applyAction,
  createGame,
  getLegalMoves,
  activePlayerId,
  resourcesOf,
} from '../src';

export const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `p${i + 1}`);

export function newGame(n: number, seed = 7): GameState {
  return createGame({ players: ids(n).map((id) => ({ id })), seed });
}

/** Run the setup draft picking the first legal move each time. */
export function autoSetup(s: GameState): GameState {
  while (s.phase === 'setup') {
    const pid = activePlayerId(s)!;
    s = applyAction(s, getLegalMoves(s, pid)[0]);
  }
  return s;
}

/** Clone + mutate helper for constructing test scenarios (never used by the engine). */
export function tweak(s: GameState, fn: (d: GameState) => void): GameState {
  const { board, actionLog, ...rest } = s;
  const d: GameState = { ...clone(rest), board, actionLog };
  fn(d);
  return d;
}

export function setHand(s: GameState, pid: string, rc: Partial<ResourceCounts>): GameState {
  return tweak(s, (d) => {
    const p = d.players.find((x) => x.id === pid)!;
    const next = resourcesOf(rc);
    for (const r of Object.keys(next) as (keyof ResourceCounts)[]) {
      d.bank[r] += p.resources[r] - next[r];
      p.resources[r] = next[r];
    }
  });
}

/** Search RNG seeds until rolling produces `total`; returns post-roll state. */
export function rollTotal(s: GameState, total: number): GameState {
  const pid = activePlayerId(s)!;
  for (let seed = 1; seed < 100000; seed++) {
    const next = applyAction(tweak(s, (d) => (d.rng = seed)), { type: 'ROLL_DICE', playerId: pid });
    if (next.dice![0] + next.dice![1] === total) return next;
  }
  throw new Error('no seed found');
}

/** Find a simple path of `len` edges satisfying `ok` (vertex list has len+1 entries). */
export function findPath(
  board: Board,
  len: number,
  ok: (vertices: string[], edges: string[]) => boolean,
  avoid: Set<string> = new Set(),
): { vertices: string[]; edges: string[] } {
  const starts = Object.keys(board.vertices).sort();
  for (const start of starts) {
    if (avoid.has(start)) continue;
    const vs = [start];
    const es: string[] = [];
    const rec = (): boolean => {
      if (es.length === len) return ok(vs, es);
      const v = vs[vs.length - 1];
      for (const e of board.vertices[v].edges) {
        const [a, b] = board.edges[e].vertices;
        const n = a === v ? b : a;
        if (vs.includes(n) || avoid.has(n)) continue;
        vs.push(n);
        es.push(e);
        if (rec()) return true;
        vs.pop();
        es.pop();
      }
      return false;
    };
    if (rec()) return { vertices: vs, edges: es };
  }
  throw new Error('no path found');
}

export function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

export const act = (s: GameState, a: Action): GameState => applyAction(s, a);
