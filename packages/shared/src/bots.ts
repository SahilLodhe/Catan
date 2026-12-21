import { COSTS, RESOURCES } from './constants';
import {
  expansionScore,
  outerEnd,
  playerYield,
  resourceTotal,
  settlementEV,
  sumPips,
  tokenPips,
  vertexPips,
} from './eval';
import { getLegalMoves, validateAction } from './legal';
import { Rng } from './rng';
import {
  canPlaceSettlement,
  getPlayer,
  legalRoadEdges,
  publicVictoryPoints,
  tradeRatio,
} from './rules';
import type { Action, ActionType, EdgeId, GameState, HexId, PendingTrade, PlayerId, Resource, ResourceCounts } from './types';

/**
 * A bot is a pure decision function over the full game state. The server (or simulator)
 * asks it for one action at a time for whichever player needs to act; the returned
 * action is always legal for that player in `state`.
 */
export interface BotAgent {
  readonly name: string;
  chooseAction(state: GameState, playerId: PlayerId): Action;
}

export type BotKind = 'easy' | 'medium';

export function createBot(kind: BotKind, seed: number): BotAgent {
  return kind === 'easy' ? new EasyBot(seed) : new MediumBot(seed);
}

function legalOrThrow(state: GameState, pid: PlayerId): Action[] {
  const legal = getLegalMoves(state, pid);
  if (legal.length === 0) throw new Error(`${pid} has no legal moves in phase ${state.phase}`);
  return legal;
}

function weightedPick<T>(rng: Rng, items: T[], weight: (t: T) => number): T {
  const ws = items.map((i) => Math.max(0, weight(i)));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return items[rng.int(items.length)];
  let x = rng.next() * total;
  for (let i = 0; i < items.length; i++) {
    x -= ws[i];
    if (x < 0) return items[i];
  }
  return items[items.length - 1];
}

/** Opponent pips minus own pips (cities double) on a hex: how good a robber target it is. */
function hexNetPips(state: GameState, hex: HexId, pid: PlayerId): { opp: number; own: number } {
  const h = state.board.hexById[hex];
  const pip = tokenPips(h.token);
  let opp = 0;
  let own = 0;
  for (const v of h.vertices) {
    const b = state.buildings[v];
    if (!b) continue;
    const m = pip * (b.type === 'city' ? 2 : 1);
    if (b.owner === pid) own += m;
    else opp += m;
  }
  return { opp, own };
}

// ================================================================== EasyBot

const EASY_WEIGHTS: Partial<Record<ActionType, number>> = {
  ROLL_DICE: 100,
  BUILD_CITY: 10,
  BUILD_SETTLEMENT: 10,
  BUY_DEV_CARD: 4,
  BUILD_ROAD: 3,
  PLAY_KNIGHT: 2,
  PLAY_ROAD_BUILDING: 2,
  PLAY_YEAR_OF_PLENTY: 2,
  PLAY_MONOPOLY: 2,
  BANK_TRADE: 0.4,
  OFFER_TRADE: 0,
  CONFIRM_TRADE: 5,
  ACCEPT_TRADE: 1,
  REJECT_TRADE: 2,
  END_TURN: 2,
  END_SPECIAL_BUILD: 3,
};

/** Plays random legal moves, biased toward building and toward higher-pip sites. Never proposes trades. */
export class EasyBot implements BotAgent {
  readonly name = 'EasyBot';
  private readonly rng: Rng;
  constructor(seed = 1) {
    this.rng = new Rng(seed);
  }

  chooseAction(state: GameState, pid: PlayerId): Action {
    const legal = legalOrThrow(state, pid);
    const groups = new Map<ActionType, Action[]>();
    for (const a of legal) {
      if (a.type === 'OFFER_TRADE') continue;
      const g = groups.get(a.type);
      if (g) g.push(a);
      else groups.set(a.type, [a]);
    }
    if (groups.size === 0) return legal[0];
    const types = [...groups.keys()];
    const type = weightedPick(this.rng, types, (t) => EASY_WEIGHTS[t] ?? 1);
    return weightedPick(this.rng, groups.get(type)!, (a) => this.siteWeight(state, pid, a));
  }

  private siteWeight(state: GameState, pid: PlayerId, a: Action): number {
    switch (a.type) {
      case 'PLACE_SETTLEMENT':
      case 'BUILD_SETTLEMENT':
      case 'BUILD_CITY':
        return vertexPips(state.board, a.vertex) + 1;
      case 'MOVE_ROBBER': {
        const { opp, own } = hexNetPips(state, a.hex, pid);
        return 1 + opp - 2 * own;
      }
      default:
        return 1;
    }
  }
}

// ================================================================ MediumBot

type PlanKind = 'city' | 'settlement' | 'road' | 'devCard';
interface Plan {
  kind: PlanKind;
  cost: Partial<ResourceCounts>;
  shortfall: number;
  edge?: EdgeId;
}

const PLAN_PRIORITY: Record<PlanKind, number> = { settlement: 4, city: 3, road: 2, devCard: 1 };

/**
 * Heuristic bot:
 *  - setup: best expected-value site (pips + diversity + ports), second pick complements the first;
 *  - building: always works toward the cheapest-to-reach of settlement / city / road-to-new-site / dev card;
 *  - trading: offers a 1:1 player trade first (skipping a runaway VP leader), then uses the best bank/port ratio,
 *    and only to close a gap on the current target;
 *  - robber: blocks the highest opponent production weighted by their score, never its own hexes;
 *  - discards: keeps what the current target needs.
 */
export class MediumBot implements BotAgent {
  readonly name = 'MediumBot';
  private readonly rng: Rng;
  constructor(seed = 1) {
    this.rng = new Rng(seed);
  }

  chooseAction(state: GameState, pid: PlayerId): Action {
    const legal = legalOrThrow(state, pid);
    const pick = this.decide(state, pid, legal);
    if (pick && validateAction(state, pick) === null) return pick;
    return (
      legal.find((a) => a.type === 'END_TURN' || a.type === 'END_SPECIAL_BUILD' || a.type === 'REJECT_TRADE') ?? legal[0]
    );
  }

  private decide(state: GameState, pid: PlayerId, legal: Action[]): Action | null {
    const has = (t: ActionType): Action[] => legal.filter((a) => a.type === t);
    switch (state.phase) {
      case 'setup':
        return state.setup!.step === 'settlement' ? this.setupSettlement(state, pid, legal) : this.setupRoad(state, pid, legal);
      case 'roll': {
        const knight = has('PLAY_KNIGHT')[0];
        if (knight && this.robberBlocksMe(state, pid)) return knight;
        return has('ROLL_DICE')[0] ?? null;
      }
      case 'discard':
        return this.discard(state, pid);
      case 'robber':
        return this.moveRobber(state, pid, legal);
      case 'steal':
        return this.steal(state, pid, legal);
      case 'roadBuilding':
        return this.bestRoadAction(state, pid, legal);
      case 'specialBuild':
        return this.buildStep(state, pid, legal) ?? has('END_SPECIAL_BUILD')[0] ?? null;
      case 'main':
        return state.trades.length > 0 ? this.tradeTurn(state, pid, legal) : this.mainTurn(state, pid, legal);
      default:
        return null;
    }
  }

  // ------------------------------------------------------------- setup

  private setupSettlement(state: GameState, pid: PlayerId, legal: Action[]): Action {
    const mine = playerYield(state.board, state.buildings, pid);
    const owned = sumPips(mine) > 0 ? mine : undefined;
    return weightedBest(legal, (a) => (a.type === 'PLACE_SETTLEMENT' ? settlementEV(state.board, a.vertex, owned) + this.rng.next() * 0.1 : -1));
  }

  private setupRoad(state: GameState, pid: PlayerId, legal: Action[]): Action {
    const mine = playerYield(state.board, state.buildings, pid);
    return weightedBest(legal, (a) => {
      if (a.type !== 'PLACE_ROAD') return -1;
      const outer = outerEnd(state, pid, a.edge);
      return (outer ? expansionScore(state, pid, outer, 2, mine) : 0) + this.rng.next() * 0.1;
    });
  }

  // -------------------------------------------------------------- planning

  private plan(state: GameState, pid: PlayerId): Plan | null {
    const p = getPlayer(state, pid)!;
    const hand = p.resources;
    const short = (cost: Partial<ResourceCounts>): number => RESOURCES.reduce((n, r) => n + Math.max(0, (cost[r] ?? 0) - hand[r]), 0);
    const cands: Plan[] = [];

    const hasSite = p.settlementsLeft > 0 && Object.keys(state.board.vertices).some((v) => canPlaceSettlement(state, pid, v));
    if (hasSite) cands.push({ kind: 'settlement', cost: COSTS.settlement, shortfall: short(COSTS.settlement) });
    const hasSettlement = p.citiesLeft > 0 && Object.values(state.buildings).some((b) => b.owner === pid && b.type === 'settlement');
    if (hasSettlement) cands.push({ kind: 'city', cost: COSTS.city, shortfall: short(COSTS.city) });
    if (!hasSite && p.roadsLeft > 0) {
      const r = this.bestRoad(state, pid, legalRoadEdges(state, pid));
      if (r && r.score > 0) cands.push({ kind: 'road', cost: COSTS.road, shortfall: short(COSTS.road), edge: r.edge });
    }
    if (state.devDeck.length > 0) cands.push({ kind: 'devCard', cost: COSTS.devCard, shortfall: short(COSTS.devCard) });
    if (cands.length === 0) return null;
    const rank = (c: Plan): number => c.shortfall * 10 - PLAN_PRIORITY[c.kind];
    return cands.reduce((best, c) => (rank(c) < rank(best) ? c : best));
  }

  private bestRoad(state: GameState, pid: PlayerId, edges: EdgeId[]): { edge: EdgeId; score: number } | null {
    const mine = playerYield(state.board, state.buildings, pid);
    let best: { edge: EdgeId; score: number } | null = null;
    for (const e of edges) {
      const outer = outerEnd(state, pid, e);
      const score = outer ? expansionScore(state, pid, outer, 2, mine) : 0;
      if (!best || score > best.score) best = { edge: e, score };
    }
    return best;
  }

  private bestRoadAction(state: GameState, pid: PlayerId, legal: Action[]): Action | null {
    const roads = legal.filter((a): a is Extract<Action, { type: 'BUILD_ROAD' }> => a.type === 'BUILD_ROAD');
    if (roads.length === 0) return null;
    const best = this.bestRoad(state, pid, roads.map((a) => a.edge));
    return roads.find((a) => a.edge === best?.edge) ?? roads[0];
  }

  /** Builds the planned item if it is currently affordable and legal. */
  private buildStep(state: GameState, pid: PlayerId, legal: Action[]): Action | null {
    const plan = this.plan(state, pid);
    if (!plan || plan.shortfall > 0) return null;
    const mine = playerYield(state.board, state.buildings, pid);
    switch (plan.kind) {
      case 'city':
        return bestOfType(legal, 'BUILD_CITY', (a) => vertexPips(state.board, a.vertex));
      case 'settlement':
        return bestOfType(legal, 'BUILD_SETTLEMENT', (a) => settlementEV(state.board, a.vertex, mine));
      case 'road':
        return legal.find((a) => a.type === 'BUILD_ROAD' && a.edge === plan.edge) ?? null;
      case 'devCard':
        return legal.find((a) => a.type === 'BUY_DEV_CARD') ?? null;
    }
  }

  // ------------------------------------------------------------ main phase

  private mainTurn(state: GameState, pid: PlayerId, legal: Action[]): Action | null {
    const p = getPlayer(state, pid)!;
    const plan = this.plan(state, pid);
    const dev = this.devPlay(state, pid, legal, plan);
    if (dev) return dev;
    const build = this.buildStep(state, pid, legal);
    if (build) return build;
    const trade = this.tradeStep(state, pid, plan);
    if (trade) return trade;
    // Opportunistic dev card if it doesn't delay the current target.
    const buy = legal.find((a) => a.type === 'BUY_DEV_CARD');
    if (buy && plan) {
      const after = { ...p.resources } as ResourceCounts;
      for (const r of RESOURCES) after[r] -= COSTS.devCard[r] ?? 0;
      const gap = RESOURCES.reduce((n, r) => n + Math.max(0, (plan.cost[r] ?? 0) - after[r]), 0);
      if (gap === plan.shortfall) return buy;
    }
    // Hold 8+ cards and a 7 costs half the hand: spend down on anything useful before passing.
    if (resourceTotal(p.resources) >= 8) {
      const spend = buy ?? this.bestRoadAction(state, pid, legal.filter((a) => a.type === 'BUILD_ROAD'));
      if (spend) return spend;
    }
    return legal.find((a) => a.type === 'END_TURN') ?? null;
  }

  private devPlay(state: GameState, pid: PlayerId, legal: Action[], plan: Plan | null): Action | null {
    const p = getPlayer(state, pid)!;
    const missing = plan ? this.missingList(p.resources, plan.cost) : [];
    const knight = legal.find((a) => a.type === 'PLAY_KNIGHT');
    if (knight) {
      const takesArmy = p.knightsPlayed + 1 >= 3 && state.largestArmy.holder !== pid;
      if (this.robberBlocksMe(state, pid) || takesArmy) return knight;
    }
    if (legal.some((a) => a.type === 'PLAY_YEAR_OF_PLENTY') && plan && missing.length >= 1 && missing.length <= 2) {
      const pair: [Resource, Resource] = [missing[0], missing[1] ?? missing[0]];
      return { type: 'PLAY_YEAR_OF_PLENTY', playerId: pid, resources: pair };
    }
    if (legal.some((a) => a.type === 'PLAY_MONOPOLY') && plan && missing.length >= 2) {
      return { type: 'PLAY_MONOPOLY', playerId: pid, resource: missing[0] };
    }
    if (legal.some((a) => a.type === 'PLAY_ROAD_BUILDING') && plan?.kind === 'road' && plan.shortfall > 0) {
      return { type: 'PLAY_ROAD_BUILDING', playerId: pid };
    }
    return null;
  }

  /** Resources still missing for `cost`, one entry per missing card, most-needed first. */
  private missingList(hand: ResourceCounts, cost: Partial<ResourceCounts>): Resource[] {
    const out: Resource[] = [];
    for (const r of RESOURCES) for (let i = 0; i < (cost[r] ?? 0) - hand[r]; i++) out.push(r);
    return out;
  }

  private offersThisTurn(state: GameState, pid: PlayerId): number {
    let n = 0;
    for (let i = state.actionLog.length - 1; i >= 0; i--) {
      const e = state.actionLog[i];
      if (e.turn !== state.turn) break;
      if (e.playerId === pid && e.action.type === 'OFFER_TRADE') n++;
    }
    return n;
  }

  private tradeStep(state: GameState, pid: PlayerId, plan: Plan | null): Action | null {
    if (!plan || plan.shortfall === 0) return null;
    const hand = getPlayer(state, pid)!.resources;
    const need = plan.cost;
    const surplus = (r: Resource): number => hand[r] - (need[r] ?? 0);
    const short = RESOURCES.filter((r) => (need[r] ?? 0) > hand[r]).sort((a, b) => (need[b] ?? 0) - hand[b] - ((need[a] ?? 0) - hand[a]));
    const spare = RESOURCES.filter((r) => surplus(r) > 0).sort((a, b) => surplus(b) - surplus(a));
    if (short.length === 0 || spare.length === 0) return null;

    if (this.offersThisTurn(state, pid) === 0) {
      const leader = vpLeader(state);
      const to = state.players
        .filter((o) => o.id !== pid && !(leader && o.id === leader.id && leader.vp >= 6))
        .map((o) => o.id);
      if (to.length > 0) {
        const give = emptyCounts();
        const get = emptyCounts();
        give[spare[0]] = 1;
        get[short[0]] = 1;
        const offer: Action = { type: 'OFFER_TRADE', playerId: pid, give, get, to };
        if (validateAction(state, offer) === null) return offer;
      }
    }
    for (const g of spare.slice().sort((a, b) => tradeRatio(state, pid, a) - tradeRatio(state, pid, b))) {
      if (surplus(g) < tradeRatio(state, pid, g)) continue;
      for (const m of short) {
        const a: Action = { type: 'BANK_TRADE', playerId: pid, give: g, receive: m };
        if (validateAction(state, a) === null) return a;
      }
    }
    return null;
  }

  // --------------------------------------------------------- pending trade

  private tradeTurn(state: GameState, pid: PlayerId, legal: Action[]): Action | null {
    // As a recipient: answer the first deal still waiting on me.
    const waiting = state.trades.find((t) => t.from !== pid && t.responses[pid] === 'pending');
    if (waiting) {
      const accept = legal.find((a) => a.type === 'ACCEPT_TRADE' && a.tradeId === waiting.id);
      if (accept && this.worthAccepting(state, pid, waiting)) return accept;
      return legal.find((a) => a.type === 'REJECT_TRADE' && a.tradeId === waiting.id) ?? null;
    }
    // As the proposer: take the best accepted deal nobody is still answering, else drop a dead one.
    const settled = state.trades.filter((t) => t.from === pid && !t.to.some((id) => t.responses[id] === 'pending'));
    const confirms = legal.filter((a): a is Extract<Action, { type: 'CONFIRM_TRADE' }> => a.type === 'CONFIRM_TRADE' && settled.some((t) => t.id === a.tradeId));
    if (confirms.length > 0) {
      // Prefer trading with whoever is furthest behind.
      return weightedBest(confirms, (a) => -publicVictoryPoints(state, a.withPlayer));
    }
    return legal.find((a) => a.type === 'CANCEL_TRADE' && settled.some((t) => t.id === a.tradeId)) ?? null;
  }

  private worthAccepting(state: GameState, pid: PlayerId, t: PendingTrade): boolean {
    const leader = vpLeader(state);
    if (leader && leader.id === t.from && leader.vp >= 6) return false;
    const hand = getPlayer(state, pid)!.resources;
    const need = this.plan(state, pid)?.cost ?? {};
    const receive = t.give; // what the proposer gives me
    const give = t.get; // what I would hand over
    const gainsNeeded = RESOURCES.some((r) => receive[r] > 0 && hand[r] < (need[r] ?? 0));
    const keepsNeeded = RESOURCES.every((r) => give[r] === 0 || hand[r] - give[r] >= (need[r] ?? 0));
    return gainsNeeded && keepsNeeded && resourceTotal(receive) >= resourceTotal(give);
  }

  // ----------------------------------------------------- robber & discards

  private robberBlocksMe(state: GameState, pid: PlayerId): boolean {
    const { own, opp } = hexNetPips(state, state.robberHex, pid);
    return own > 0 && own >= opp;
  }

  private moveRobber(state: GameState, pid: PlayerId, legal: Action[]): Action {
    return weightedBest(legal, (a) => {
      if (a.type !== 'MOVE_ROBBER') return -Infinity;
      const pip = tokenPips(state.board.hexById[a.hex].token);
      let score = 0;
      for (const v of state.board.hexById[a.hex].vertices) {
        const b = state.buildings[v];
        if (!b) continue;
        const m = pip * (b.type === 'city' ? 2 : 1);
        score += b.owner === pid ? -2 * m : m * (1 + publicVictoryPoints(state, b.owner) / 8);
      }
      return score + this.rng.next() * 0.01;
    });
  }

  private steal(state: GameState, pid: PlayerId, legal: Action[]): Action {
    return weightedBest(legal, (a) => {
      if (a.type !== 'STEAL') return -1;
      const victim = getPlayer(state, a.victim)!;
      return publicVictoryPoints(state, a.victim) * 100 + resourceTotal(victim.resources);
    });
  }

  private discard(state: GameState, pid: PlayerId): Action {
    const hand = { ...getPlayer(state, pid)!.resources };
    const need = this.plan(state, pid)?.cost ?? {};
    const out = emptyCounts();
    for (let left = state.pendingDiscards[pid]; left > 0; left--) {
      let best: Resource | null = null;
      for (const r of RESOURCES) {
        if (hand[r] <= 0) continue;
        const keep = (a: Resource): number => hand[a] - (need[a] ?? 0);
        if (best === null || keep(r) > keep(best) || (keep(r) === keep(best) && hand[r] > hand[best])) best = r;
      }
      hand[best!] -= 1;
      out[best!] += 1;
    }
    return { type: 'DISCARD', playerId: pid, resources: out };
  }
}

// ----------------------------------------------------------------- helpers

function emptyCounts(): ResourceCounts {
  return { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
}

function weightedBest<T>(items: T[], score: (t: T) => number): T {
  let best = items[0];
  let bestScore = -Infinity;
  for (const it of items) {
    const s = score(it);
    if (s > bestScore) {
      best = it;
      bestScore = s;
    }
  }
  return best;
}

function bestOfType<T extends ActionType>(legal: Action[], type: T, score: (a: Extract<Action, { type: T }>) => number): Action | null {
  const items = legal.filter((a): a is Extract<Action, { type: T }> => a.type === type);
  return items.length ? weightedBest(items, score) : null;
}

/** Player with the strictly highest public VP, or null on a tie. */
export function vpLeader(state: GameState): { id: PlayerId; vp: number } | null {
  let best: { id: PlayerId; vp: number } | null = null;
  let tie = false;
  for (const p of state.players) {
    const vp = publicVictoryPoints(state, p.id);
    if (!best || vp > best.vp) {
      best = { id: p.id, vp };
      tie = false;
    } else if (vp === best.vp) tie = true;
  }
  return tie ? null : best;
}
