import { COSTS, RESOURCES } from './constants';
import { Replay, openVertices, playerYield, resourceTotal, settlementEV, sumPips } from './eval';
import { analyzeMistakes } from './mistakes';
import { totalVictoryPoints } from './rules';
import type { ActionLogEntry, GameState, PlayerId, ResourceCounts } from './types';

export const SCORE_MAX = {
  openingPlacement: 25,
  resourceEfficiency: 20,
  boardTempo: 20,
  tradingEconomy: 15,
  luckAdjusted: 20,
} as const;

export type ScoreComponents = Record<keyof typeof SCORE_MAX, number>;

export interface Scorecard {
  playerId: PlayerId;
  /** 0-100: sum of the five components. */
  total: number;
  components: ScoreComponents;
  /** Underlying numbers behind each component, for display and debugging. */
  details: {
    finalVP: number;
    won: boolean;
    openingEV: number;
    openingRelative: number;
    resourcesGained: number;
    resourcesSpent: number;
    resourcesWasted: number;
    avgEndTurnHand: number;
    productionShare: number;
    bankTrades: number;
    playerTrades: number;
    leaderTrades: number;
    expectedIncome: number;
    actualIncome: number;
    expectedVP: number;
    luckAdjustedVP: number;
  };
}

/** Rough VP a resource is worth over a whole game (settlement 4 cards/VP, city 2.5, dev ~3, minus roads/trades/waste). */
const VP_PER_RESOURCE = 0.12;

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
const round1 = (x: number): number => Math.round(x * 10) / 10;

interface Acc {
  openingEVs: number[];
  openingRel: number[];
  gained: number;
  spent: number;
  discarded: number;
  stolenFrom: number;
  endHands: number[];
  bankRatios: number[];
  playerTrades: number;
  actualIncome: number;
  expectedIncome: number;
}

/**
 * Scores every player 0-100 from the final state and its action log.
 *
 *  Opening Placement EV (25)  how good the two starting settlements were vs. the best available at pick time
 *  Resource Efficiency (20)   cards turned into builds vs. cards wasted (7-discards, theft) or left idle
 *  Board & Tempo Control (20) share of board production, VP pace, Longest Road / Largest Army
 *  Trading & Economy (15)     bank ratios, player trades, income diversity, not feeding the leader
 *  Luck-Adjusted Execution (20) actual VP vs the VP the dice "should" have paid for, correcting for lucky/unlucky rolls
 */
export function generateScorecards(finalState: GameState, actionLog: readonly ActionLogEntry[] = finalState.actionLog): Scorecard[] {
  const board = finalState.board;
  const ids = finalState.players.map((p) => p.id);
  const acc: Record<PlayerId, Acc> = Object.fromEntries(
    ids.map((id) => [id, { openingEVs: [], openingRel: [], gained: 0, spent: 0, discarded: 0, stolenFrom: 0, endHands: [], bankRatios: [], playerTrades: 0, actualIncome: 0, expectedIncome: 0 }]),
  );

  const rp = new Replay(board);
  for (const e of actionLog) {
    const a = e.action;
    const me = acc[e.playerId];

    if (a.type === 'PLACE_SETTLEMENT' && me.openingEVs.length < 2) {
      const mine = playerYield(board, rp.buildings, e.playerId);
      const owned = sumPips(mine) > 0 ? mine : undefined;
      const chosen = settlementEV(board, a.vertex, owned);
      let best = chosen;
      for (const v of openVertices(board, rp.buildings)) best = Math.max(best, settlementEV(board, v, owned));
      me.openingEVs.push(chosen);
      me.openingRel.push(best > 0 ? chosen / best : 1);
    }

    if (a.type === 'ROLL_DICE') {
      // Dice-expected income: each building yields pips/36 cards per roll, whoever is rolling.
      for (const id of ids) acc[id].expectedIncome += sumPips(playerYield(board, rp.buildings, id)) / 36;
    }
    if (a.type === 'END_TURN') me.endHands.push(resourceTotal(e.pre.hands[e.playerId]));
    if (a.type === 'BUILD_SETTLEMENT') me.spent += resourceTotal(COSTS.settlement);
    if (a.type === 'BUILD_CITY') me.spent += resourceTotal(COSTS.city);
    if (a.type === 'BUY_DEV_CARD') me.spent += resourceTotal(COSTS.devCard);
    if (a.type === 'BUILD_ROAD' && e.pre.phase !== 'roadBuilding') me.spent += resourceTotal(COSTS.road);

    for (const ev of e.events) {
      switch (ev.type) {
        case 'STARTING_RESOURCES':
          acc[ev.playerId as string].gained += resourceTotal(ev.resources as ResourceCounts);
          break;
        case 'PRODUCTION': {
          const received = ev.received as Record<PlayerId, ResourceCounts>;
          for (const [id, rc] of Object.entries(received)) {
            const n = resourceTotal(rc);
            acc[id].gained += n;
            acc[id].actualIncome += n;
          }
          break;
        }
        case 'DISCARDED':
          acc[ev.playerId as string].discarded += ev.count as number;
          break;
        case 'STOLE':
          acc[ev.victim as string].stolenFrom += 1;
          break;
        case 'MONOPOLY_PLAYED':
          for (const [id, n] of Object.entries(ev.taken as Record<PlayerId, number>)) acc[id].stolenFrom += n;
          break;
        case 'BANK_TRADED':
          acc[ev.playerId as string].bankRatios.push(ev.ratio as number);
          break;
        case 'TRADE_COMPLETED':
          acc[ev.from as string].playerTrades += 1;
          acc[ev.with as string].playerTrades += 1;
          break;
        default:
      }
    }
    rp.apply(a);
  }

  // Final-board production for tempo.
  const finalPips: Record<PlayerId, number> = {};
  for (const id of ids) finalPips[id] = sumPips(playerYield(board, finalState.buildings, id));
  const totalPips = ids.reduce((n, id) => n + finalPips[id], 0);

  return finalState.players.map((p): Scorecard => {
    const a = acc[p.id];
    const finalVP = totalVictoryPoints(finalState, p.id);

    // 1. Opening placement: 65% relative to what was available, 35% absolute quality.
    const openingEV = a.openingEVs.reduce((x, y) => x + y, 0);
    const openingRel = a.openingRel.length ? a.openingRel.reduce((x, y) => x + y, 0) / a.openingRel.length : 0;
    const opening = SCORE_MAX.openingPlacement * clamp01(0.65 * openingRel + 0.35 * clamp01(openingEV / 36));

    // 2. Resource efficiency.
    const wasted = a.discarded + a.stolenFrom;
    const spendRate = a.gained > 0 ? clamp01(a.spent / a.gained) : 0.5;
    const wasteScore = a.gained > 0 ? 1 - clamp01((3 * wasted) / a.gained) : 0.5;
    const avgEnd = a.endHands.length ? a.endHands.reduce((x, y) => x + y, 0) / a.endHands.length : 0;
    const holdScore = 1 - clamp01((avgEnd - 3) / 6);
    const efficiency = SCORE_MAX.resourceEfficiency * (0.5 * spendRate + 0.3 * wasteScore + 0.2 * holdScore);

    // 3. Board & tempo control.
    const share = totalPips > 0 ? finalPips[p.id] / totalPips : 0;
    const production = clamp01((share * ids.length) / 1.5);
    const pace = clamp01(finalVP / 10);
    const control = (finalState.longestRoad.holder === p.id ? 0.5 : 0) + (finalState.largestArmy.holder === p.id ? 0.5 : 0);
    const tempo = SCORE_MAX.boardTempo * (0.45 * production + 0.4 * pace + 0.15 * control);

    // 4. Trading & economy.
    const yields = playerYield(board, finalState.buildings, p.id);
    const diversity = RESOURCES.filter((r) => yields[r] > 0).length / RESOURCES.length;
    const ratioEff = a.bankRatios.length ? a.bankRatios.reduce((n, r) => n + (5 - r) / 3, 0) / a.bankRatios.length : 0.6;
    const activity = clamp01(a.playerTrades / 3);
    const leaderTrades = analyzeMistakes(p.id, actionLog, finalState).filter((m) => m.type === 'trade_with_leader').length;
    const leaderFactor = Math.max(0, 1 - 0.5 * leaderTrades);
    const economy = SCORE_MAX.tradingEconomy * (0.3 * diversity + 0.3 * ratioEff + 0.2 * activity + 0.2 * leaderFactor);

    // 5. Luck-adjusted execution: strip the lucky/unlucky part of dice income out of the VP total.
    const vpEarned = Math.max(0, finalVP - 2);
    const expectedVP = a.expectedIncome * VP_PER_RESOURCE;
    const luckVP = (a.actualIncome - a.expectedIncome) * VP_PER_RESOURCE;
    const adjustedVP = vpEarned - luckVP;
    const ratio = adjustedVP / Math.max(expectedVP, 1);
    const luck = SCORE_MAX.luckAdjusted * clamp01(ratio / 1.25);

    const components: ScoreComponents = {
      openingPlacement: round1(opening),
      resourceEfficiency: round1(efficiency),
      boardTempo: round1(tempo),
      tradingEconomy: round1(economy),
      luckAdjusted: round1(luck),
    };
    return {
      playerId: p.id,
      total: round1(Object.values(components).reduce((x, y) => x + y, 0)),
      components,
      details: {
        finalVP,
        won: finalState.winner === p.id,
        openingEV: round1(openingEV),
        openingRelative: Math.round(openingRel * 100) / 100,
        resourcesGained: a.gained,
        resourcesSpent: a.spent,
        resourcesWasted: wasted,
        avgEndTurnHand: round1(avgEnd),
        productionShare: Math.round(share * 100) / 100,
        bankTrades: a.bankRatios.length,
        playerTrades: a.playerTrades,
        leaderTrades,
        expectedIncome: round1(a.expectedIncome),
        actualIncome: a.actualIncome,
        expectedVP: round1(expectedVP),
        luckAdjustedVP: round1(adjustedVP),
      },
    };
  });
}
