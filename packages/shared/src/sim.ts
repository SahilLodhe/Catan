import type { BotAgent } from './bots';
import { activePlayerId } from './legal';
import { applyAction } from './apply';
import type { GameState, PlayerId } from './types';

/**
 * Every seat that currently owes an action. Usually just the active player, but several
 * seats can owe a discard after a 7, and every undecided recipient owes a reply to a
 * pending player trade (the proposer owes a confirm/cancel once all have replied).
 */
export function pendingActors(state: GameState): PlayerId[] {
  if (state.phase === 'gameOver') return [];
  if (state.phase === 'discard') return state.players.filter((p) => state.pendingDiscards[p.id]).map((p) => p.id);
  if (state.phase === 'main' && state.pendingTrade) {
    const t = state.pendingTrade;
    const undecided = t.to.filter((id) => t.responses[id] === 'pending');
    return undecided.length > 0 ? undecided : [t.from];
  }
  const active = activePlayerId(state);
  return active === null ? [] : [active];
}

/** The first seat in `pendingActors`, or null when the game is over. */
export function nextActor(state: GameState): PlayerId | null {
  return pendingActors(state)[0] ?? null;
}

export interface PlayGameOptions {
  /** Stop after this many actions even if nobody has won (guards against stalled bots). */
  maxActions?: number;
  /** Stop once `state.turn` exceeds this. */
  maxTurns?: number;
}

/** Drives a game to completion (or a cap) by asking each seat's bot for its next action. */
export function playGame(initial: GameState, bots: Record<PlayerId, BotAgent>, opts: PlayGameOptions = {}): GameState {
  const maxActions = opts.maxActions ?? 20000;
  const maxTurns = opts.maxTurns ?? 400;
  let state = initial;
  for (let i = 0; i < maxActions && state.phase !== 'gameOver' && state.turn <= maxTurns; i++) {
    const actor = nextActor(state);
    if (actor === null) break;
    state = applyAction(state, bots[actor].chooseAction(state, actor));
  }
  return state;
}
