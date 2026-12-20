import { clone } from './clone';
import { emptyResources, totalResources } from './resources';
import { publicVictoryPoints, totalVictoryPoints } from './rules';
import type { ActionLogEntry, Board, ContextSnapshot, DevCard, GameState, PlayerId, ResourceCounts } from './types';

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

export type RedactedGameState = Omit<GameState, 'players' | 'devDeck' | 'rng' | 'actionLog' | 'board'> & {
  /** Static after game start; omit from per-move updates with `includeBoard: false`. */
  board?: Board;
  players: RedactedPlayer[];
  devDeckCount: number;
  actionLog: ActionLogEntry[];
};

export interface RedactOptions {
  /** Include the (redacted) action log. Default true. */
  includeLog?: boolean;
  /** Include the static board. Default true. */
  includeBoard?: boolean;
}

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
 * One action-log entry as `viewer` may see it: other players' exact hands and hidden VP
 * totals are blanked in the pre/post snapshots, private events are dropped, and an
 * opponent's discard keeps its count but not which cards. With `revealAll` (game over)
 * the entry is returned untouched.
 */
export function redactLogEntry(e: ActionLogEntry, viewer: PlayerId | null, revealAll = false): ActionLogEntry {
  if (revealAll) return e;
  return {
    ...e,
    action: e.action.type === 'DISCARD' && e.playerId !== viewer ? { ...e.action, resources: emptyResources() } : e.action,
    pre: redactSnapshot(e.pre, viewer),
    post: redactSnapshot(e.post, viewer),
    events: e.events
      .filter((ev) => !ev.visibleTo || (viewer !== null && ev.visibleTo.includes(viewer)))
      .map((ev) => (ev.type === 'DISCARDED' && ev.playerId !== viewer ? { ...ev, resources: undefined } : ev)),
  };
}

/**
 * View of the game safe to send to `viewer` (null = spectator). Hides opponent
 * hands, unplayed dev cards, the deck order, the RNG seed, and private log events.
 * Once the game is over, nothing further is hidden except the deck and RNG.
 */
export function redactStateFor(state: GameState, viewer: PlayerId | null, opts: RedactOptions = {}): RedactedGameState {
  const { includeLog = true, includeBoard = true } = opts;
  const over = state.phase === 'gameOver';
  const { devDeck, rng: _rng, actionLog, players, board, ...rest } = state;
  const visible = (id: PlayerId): boolean => over || id === viewer;
  const out: RedactedGameState = {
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
    actionLog: includeLog ? actionLog.map((e) => redactLogEntry(e, viewer, over)) : [],
  };
  if (includeBoard) out.board = board;
  return out;
}

/** Compact per-update view for clients: redacted state without the log, plus scores. */
export interface PublicGameView extends Omit<RedactedGameState, 'actionLog'> {
  /** Number of entries in the (server-side) action log. */
  logLength: number;
  vp: {
    /** Visible to everyone: buildings + Longest Road + Largest Army. */
    public: Record<PlayerId, number>;
    /** Includes hidden VP cards; only the viewer's own entry (everyone's once the game is over). */
    total: Record<PlayerId, number>;
  };
}

export function publicViewFor(state: GameState, viewer: PlayerId | null, opts: { includeBoard?: boolean } = {}): PublicGameView {
  const { actionLog: _log, ...view } = redactStateFor(state, viewer, { includeLog: false, includeBoard: opts.includeBoard ?? true });
  const over = state.phase === 'gameOver';
  const pub: Record<PlayerId, number> = {};
  const total: Record<PlayerId, number> = {};
  for (const p of state.players) {
    pub[p.id] = publicVictoryPoints(state, p.id);
    if (over || p.id === viewer) total[p.id] = totalVictoryPoints(state, p.id);
  }
  return { ...view, logLength: state.actionLog.length, vp: { public: pub, total } };
}
