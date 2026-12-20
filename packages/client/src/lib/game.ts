import {
  type Action,
  type Board,
  COSTS,
  type GameState,
  type PlayerId,
  type PublicGameView,
  RESOURCES,
  type Resource,
  type ResourceCounts,
  pendingActors,
  tradeRatio,
} from '@hex/shared';
import { RES } from './theme';

export const emptyCounts = (): ResourceCounts => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });
export const total = (rc: Partial<ResourceCounts>): number => RESOURCES.reduce((n, r) => n + (rc[r] ?? 0), 0);

export type CostKey = keyof typeof COSTS;

export function missingFor(hand: ResourceCounts, cost: Partial<ResourceCounts>): Partial<ResourceCounts> {
  const out: Partial<ResourceCounts> = {};
  for (const r of RESOURCES) if ((cost[r] ?? 0) > hand[r]) out[r] = (cost[r] ?? 0) - hand[r];
  return out;
}

export const costText = (cost: Partial<ResourceCounts>): string =>
  RESOURCES.filter((r) => (cost[r] ?? 0) > 0)
    .map((r) => `${cost[r]}${RES[r].emoji}`)
    .join(' ');

/** The engine only reads a handful of GameState fields in these helpers; PublicGameView carries them all. */
const asState = (view: PublicGameView): GameState => view as unknown as GameState;

export const whoMustAct = (view: PublicGameView): PlayerId[] => pendingActors(asState(view));

export function ratioFor(board: Board, view: PublicGameView, me: PlayerId, r: Resource): number {
  return tradeRatio({ board, buildings: view.buildings } as unknown as GameState, me, r);
}

export const hasMove = (moves: Action[], type: Action['type']): boolean => moves.some((m) => m.type === type);

export const nameOf = (view: PublicGameView, id: PlayerId | null | undefined): string =>
  view.players.find((p) => p.id === id)?.name ?? (id ?? 'nobody');

export function phaseLabel(view: PublicGameView): string {
  switch (view.phase) {
    case 'setup':
      return view.setup && view.setup.index >= view.players.length ? 'Setup: round 2' : 'Setup: round 1';
    case 'roll':
      return 'Roll';
    case 'discard':
      return 'Discard';
    case 'robber':
      return 'Move robber';
    case 'steal':
      return 'Steal';
    case 'main':
      return 'Trade & build';
    case 'roadBuilding':
      return 'Road building';
    case 'specialBuild':
      return 'Special building';
    case 'gameOver':
      return 'Game over';
  }
}
