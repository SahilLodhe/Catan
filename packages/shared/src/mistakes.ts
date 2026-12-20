import { COSTS, RESOURCES } from './constants';
import {
  Replay,
  expansionScore,
  openVertices,
  outerEnd,
  resourceTotal,
  tokenPips,
  vertexPips,
} from './eval';
import { canPlaceRoad, canPlaceSettlement } from './rules';
import type { ActionLogEntry, GameState, HexId, PlayerId, ResourceCounts } from './types';

export type MistakeType =
  | 'seven_out_overholding'
  | 'trade_with_leader'
  | 'opening_pips'
  | 'robber_misplacement'
  | 'dead_end_road'
  | 'bank_trade_4to1';

export interface Mistake {
  playerId: PlayerId;
  /** Turn number from the action log (0 = setup). */
  turn: number;
  /** Index of the offending entry in the action log. */
  seq: number;
  type: MistakeType;
  severity: 'minor' | 'major';
  /** One-line explanation. */
  reason: string;
}

/** Public VP leader (strictly highest) from a snapshot, or null on a tie. */
function leaderOf(vp: Record<PlayerId, { public: number }>): { id: PlayerId; vp: number } | null {
  let best: { id: PlayerId; vp: number } | null = null;
  let tie = false;
  for (const [id, v] of Object.entries(vp)) {
    if (!best || v.public > best.vp) {
      best = { id, vp: v.public };
      tie = false;
    } else if (v.public === best.vp) tie = true;
  }
  return tie ? null : best;
}

const afford = (hand: ResourceCounts, cost: Partial<ResourceCounts>): boolean => RESOURCES.every((r) => hand[r] >= (cost[r] ?? 0));

/**
 * Flags concrete mistakes by `playerId`, each tied to a turn number and a one-line reason.
 * Works from the action log plus the (static) board on `state`; the board position at each
 * moment is reconstructed by replaying the log.
 */
export function analyzeMistakes(playerId: PlayerId, actionLog: readonly ActionLogEntry[], state: GameState): Mistake[] {
  const out: Mistake[] = [];
  const rp = new Replay(state.board);
  const board = state.board;
  const flag = (e: ActionLogEntry, type: MistakeType, severity: Mistake['severity'], reason: string): void => {
    out.push({ playerId, turn: e.turn, seq: e.seq, type, severity, reason });
  };

  for (let i = 0; i < actionLog.length; i++) {
    const e = actionLog[i];
    const a = e.action;
    const view = rp.view();

    // ---- trading with the VP leader (either side of a completed trade)
    if (a.type === 'CONFIRM_TRADE' && e.events.some((ev) => ev.type === 'TRADE_COMPLETED')) {
      const leader = leaderOf(e.pre.victoryPoints);
      const other = a.playerId === playerId ? a.withPlayer : a.withPlayer === playerId ? a.playerId : null;
      if (leader && other && leader.vp >= 6 && leader.id !== playerId && other === leader.id) {
        flag(e, 'trade_with_leader', leader.vp >= 8 ? 'major' : 'minor', `Traded with VP leader ${leader.id} (${leader.vp} VP), helping them toward 10.`);
      }
    }

    if (e.playerId === playerId) {
      switch (a.type) {
        // ---- opening pips
        case 'PLACE_SETTLEMENT': {
          const chosen = vertexPips(board, a.vertex);
          let best = chosen;
          let bestV = a.vertex;
          for (const v of openVertices(board, rp.buildings)) {
            const p = vertexPips(board, v);
            if (p > best) {
              best = p;
              bestV = v;
            }
          }
          if (best - chosen >= 3) {
            flag(e, 'opening_pips', best - chosen >= 5 ? 'major' : 'minor', `Opening settlement on ${chosen} pips while ${best} pips was open (${bestV}).`);
          }
          break;
        }

        // ---- 7-out over-holding (checked when the player ends their turn)
        case 'END_TURN': {
          const hand = e.pre.hands[playerId];
          const total = resourceTotal(hand);
          if (total < 8) break;
          const mine = Object.entries(rp.buildings).filter(([, b]) => b.owner === playerId);
          const roadsUsed = Object.values(rp.roads).filter((o) => o === playerId).length;
          const cities = mine.filter(([, b]) => b.type === 'city').length;
          const settlementsOnBoard = mine.length - cities;
          const buildable: string[] = [];
          if (afford(hand, COSTS.city) && mine.some(([, b]) => b.type === 'settlement') && cities < 4) buildable.push('city');
          if (
            afford(hand, COSTS.settlement) &&
            settlementsOnBoard < 5 &&
            Object.keys(board.vertices).some((v) => canPlaceSettlement(view, playerId, v))
          ) {
            buildable.push('settlement');
          }
          if (afford(hand, COSTS.road) && roadsUsed < 15 && Object.keys(board.edges).some((ed) => canPlaceRoad(view, playerId, ed))) buildable.push('road');
          if (afford(hand, COSTS.devCard) && e.pre.devDeckRemaining > 0) buildable.push('development card');
          if (buildable.length === 0) break;
          // Did a 7 hit before their next roll?
          let lost = 0;
          for (let j = i + 1; j < actionLog.length; j++) {
            const n = actionLog[j];
            for (const ev of n.events) if (ev.type === 'DISCARDED' && ev.playerId === playerId) lost += ev.count as number;
            if (n.playerId === playerId && n.action.type === 'ROLL_DICE') break;
          }
          flag(
            e,
            'seven_out_overholding',
            lost > 0 ? 'major' : 'minor',
            lost > 0
              ? `Ended turn holding ${total} cards with a ${buildable[0]} affordable, then lost ${lost} to a 7.`
              : `Ended turn holding ${total} cards with a ${buildable[0]} affordable; a 7 would have cost ${Math.floor(total / 2)}.`,
          );
          break;
        }

        // ---- robber misplacement
        case 'MOVE_ROBBER': {
          const value = (h: HexId): { own: number; opp: number; net: number } => {
            const hex = board.hexById[h];
            const pip = tokenPips(hex.token);
            let own = 0;
            let opp = 0;
            for (const v of hex.vertices) {
              const b = rp.buildings[v];
              if (!b) continue;
              const m = pip * (b.type === 'city' ? 2 : 1);
              if (b.owner === playerId) own += m;
              else opp += m * (1 + (e.pre.victoryPoints[b.owner]?.public ?? 0) / 8);
            }
            return { own, opp, net: opp - 2 * own };
          };
          const chosen = value(a.hex);
          let bestHex = a.hex;
          let best = chosen;
          for (const h of board.hexes) {
            if (h.id === e.pre.robberHex) continue;
            const v = value(h.id);
            if (v.net > best.net) {
              best = v;
              bestHex = h.id;
            }
          }
          if (chosen.own > 0) {
            flag(e, 'robber_misplacement', chosen.own >= chosen.opp ? 'major' : 'minor', `Robber placed on a hex producing ${chosen.own} of your own pips${chosen.opp === 0 ? ' and no opponent' : ''}.`);
          } else if (best.net - chosen.net >= 5) {
            flag(e, 'robber_misplacement', best.net - chosen.net >= 10 ? 'major' : 'minor', `Robber blocks ${chosen.opp.toFixed(0)} weighted opponent pips; ${bestHex} would have blocked ${best.opp.toFixed(0)}.`);
          }
          break;
        }

        // ---- dead-end roads
        case 'PLACE_ROAD':
        case 'BUILD_ROAD': {
          const outer = outerEnd(view, playerId, a.edge);
          if (!outer || view.buildings[outer]?.owner === playerId) break;
          const probe = { ...view, roads: { ...view.roads, [a.edge]: playerId } } as GameState;
          if (expansionScore(probe, playerId, outer, 2) === 0) {
            const onEnd = view.buildings[outer];
            const beside = board.vertices[outer].neighbors.find((n) => view.buildings[n] && view.buildings[n].owner !== playerId);
            const blocker = onEnd && onEnd.owner !== playerId ? { b: onEnd, at: 'at the end' } : beside ? { b: view.buildings[beside], at: 'beside the end' } : null;
            flag(
              e,
              'dead_end_road',
              'minor',
              blocker
                ? `Road dead-ends next to ${blocker.b.owner}'s ${blocker.b.type} (${blocker.at}); no open settlement site within 2 more roads.`
                : 'Road leads to no open settlement site within 2 more roads.',
            );
          }
          break;
        }

        // ---- 4:1 bank trades despite alternatives
        case 'BANK_TRADE': {
          const traded = e.events.find((ev) => ev.type === 'BANK_TRADED');
          if (!traded || traded.ratio !== 4) break;
          const portSite = Object.values(board.vertices).find(
            (v) => v.port !== null && (v.port === 'generic' || v.port === a.give) && canPlaceSettlement(view, playerId, v.id),
          );
          if (portSite) {
            flag(e, 'bank_trade_4to1', 'minor', `4:1 bank trade (${a.give}→${a.receive}) while a ${portSite.port} port site (${portSite.id}) was open to build on.`);
            break;
          }
          let offeredThisTurn = false;
          for (let j = i - 1; j >= 0 && actionLog[j].turn === e.turn; j--) {
            if (actionLog[j].playerId === playerId && actionLog[j].action.type === 'OFFER_TRADE') offeredThisTurn = true;
          }
          const holder = Object.keys(e.pre.hands).find((id) => id !== playerId && e.pre.hands[id][a.receive] > 0);
          if (!offeredThisTurn && holder) {
            flag(e, 'bank_trade_4to1', 'minor', `4:1 bank trade (${a.give}→${a.receive}) without offering a player trade first; ${holder} held ${a.receive}.`);
          }
          break;
        }
        default:
      }
    }
    rp.apply(a);
  }
  return out.sort((x, y) => x.seq - y.seq);
}
