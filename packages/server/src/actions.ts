import type { Action, ActionType } from '@hex/shared';

/** Top-level fields each action type may carry. Everything else is dropped. */
const FIELDS: Record<ActionType, readonly string[]> = {
  PLACE_SETTLEMENT: ['vertex'],
  PLACE_ROAD: ['edge'],
  ROLL_DICE: [],
  DISCARD: ['resources'],
  MOVE_ROBBER: ['hex'],
  STEAL: ['victim'],
  BUILD_ROAD: ['edge'],
  BUILD_SETTLEMENT: ['vertex'],
  BUILD_CITY: ['vertex'],
  BUY_DEV_CARD: [],
  PLAY_KNIGHT: [],
  PLAY_ROAD_BUILDING: [],
  PLAY_YEAR_OF_PLENTY: ['resources'],
  PLAY_MONOPOLY: ['resource'],
  BANK_TRADE: ['give', 'receive'],
  OFFER_TRADE: ['give', 'get', 'to'],
  ACCEPT_TRADE: ['tradeId'],
  REJECT_TRADE: ['tradeId'],
  COUNTER_TRADE: ['tradeId', 'give', 'get'],
  CONFIRM_TRADE: ['tradeId', 'withPlayer'],
  CANCEL_TRADE: ['tradeId'],
  END_TURN: [],
  END_SPECIAL_BUILD: [],
};

const isTypeName = (t: unknown): t is ActionType => typeof t === 'string' && Object.hasOwn(FIELDS, t);

/**
 * Rebuilds an untrusted client payload as `{type, playerId, ...known fields}`, so stray
 * properties can never reach the engine or be persisted in the action log.
 * Values are NOT validated here: the engine's `validateAction` does that, strictly.
 */
export function canonicalizeAction(raw: unknown): Action | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isTypeName(r.type) || typeof r.playerId !== 'string') return null;
  const out: Record<string, unknown> = { type: r.type, playerId: r.playerId };
  for (const f of FIELDS[r.type]) if (Object.hasOwn(r, f)) out[f] = r[f];
  return out as unknown as Action;
}
