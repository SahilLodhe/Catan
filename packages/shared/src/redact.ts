import { clone } from './clone';
import { emptyResources, totalResources } from './resources';
import type { ActionLogEntry, ContextSnapshot, DevCard, GameState, PlayerId, ResourceCounts } from './types';

export interface RedactedPlayer {
  id: PlayerId;
  name: string;
  /** null for opponents (hidden information). */
  resources: ResourceCounts | null;
  resourceCount: number;
  /** null for opponents; unplayed cards (incl. VP cards) are hidden. */
  devCards: DevCard[] | null;
  devCardCount: number;
  knightsPlayed: number;
  roadsLeft: number;
  settlementsLeft: number;
  citiesLeft: number;
}

export type RedactedGameState = Omit<GameState, 'players' | 'devDeck' | 'rng' | 'actionLog'> & {
  players: RedactedPlayer[];
  devDeckCount: number;
  actionLog: ActionLogEntry[];
};

function redactSnapshot(s: ContextSnapshot, viewer: PlayerId | null): ContextSnapshot {
  const hands: Record<string, ResourceCounts> = {};
  const vp: ContextSnapshot['victoryPoints'] = {};
  for (const id of Object.keys(s.hands)) {
    const mine = id === viewer;
    hands[id] = mine ? s.hands[id] : emptyResources();
    vp[id] = mine ? s.victoryPoints[id] : { public: s.victoryPoints[id].public, total: s.victoryPoints[id].public };
  }
  return { ...s, hands, victoryPoints: vp };
}

/**
 * View of the game safe to send to `viewer` (null = spectator). Hides opponent
 * hands, unplayed dev cards, the deck order, the RNG seed, and private log events.
 * Once the game is over, nothing further is hidden except the deck and RNG.
 */
export function redactStateFor(state: GameState, viewer: PlayerId | null): RedactedGameState {
  const over = state.phase === 'gameOver';
  const { devDeck, rng: _rng, actionLog, players, ...rest } = state;
  const visible = (id: PlayerId): boolean => over || id === viewer;
  return {
    ...clone(rest),
    devDeckCount: devDeck.length,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      resources: visible(p.id) ? { ...p.resources } : null,
      resourceCount: totalResources(p.resources),
      devCards: visible(p.id) ? p.devCards.map((c) => ({ ...c })) : null,
      devCardCount: p.devCards.length,
      knightsPlayed: p.knightsPlayed,
      roadsLeft: p.roadsLeft,
      settlementsLeft: p.settlementsLeft,
      citiesLeft: p.citiesLeft,
    })),
    actionLog: over
      ? actionLog
      : actionLog.map((e) => ({
          ...e,
          // Discards are by an opponent's choice of cards: keep the count, hide which.
          action: e.action.type === 'DISCARD' && e.playerId !== viewer ? { ...e.action, resources: emptyResources() } : e.action,
          pre: redactSnapshot(e.pre, viewer),
          post: redactSnapshot(e.post, viewer),
          events: e.events
            .filter((ev) => !ev.visibleTo || (viewer !== null && ev.visibleTo.includes(viewer)))
            .map((ev) => (ev.type === 'DISCARDED' && ev.playerId !== viewer ? { ...ev, resources: undefined } : ev)),
        })),
  };
}
