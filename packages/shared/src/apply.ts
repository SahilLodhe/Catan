import { COSTS, DISCARD_THRESHOLD, MODE_CONFIG, RESOURCES, VICTORY_POINTS_TO_WIN } from './constants';
import { clone } from './clone';
import { activePlayerId, validateAction } from './legal';
import { addInto, emptyResources, parseResourceCounts, totalResources } from './resources';
import { Rng } from './rng';
import {
  getPlayer,
  legalRoadEdges,
  snapshot,
  totalVictoryPoints,
  tradeRatio,
  updateLargestArmy,
  updateLongestRoad,
} from './rules';
import type { Action, ActionLogEntry, GameEvent, GameState, PendingTrade, PlayerState, Resource, ResourceCounts } from './types';

export class IllegalActionError extends Error {
  constructor(public readonly action: Action, public readonly reason: string) {
    super(`Illegal action ${action?.type ?? '?'}: ${reason}`);
    this.name = 'IllegalActionError';
  }
}

/**
 * Pure state transition. Validates `action` against `state` (throws
 * IllegalActionError if illegal), returns a brand-new state with one appended
 * actionLog entry. The input state is never mutated; the static board and prior
 * log entries are structurally shared.
 */
export function applyAction(state: GameState, action: Action): GameState {
  const reason = validateAction(state, action);
  if (reason) throw new IllegalActionError(action, reason);

  const { board, actionLog, ...rest } = state;
  const d: GameState = { ...clone(rest), board, actionLog };
  const events: GameEvent[] = [];
  const rng = new Rng(d.rng);
  const pre = snapshot(state);
  const turnAtAction = state.turn;

  reduce(d, action, events, rng);

  d.rng = rng.seed;
  checkVictory(d, events);

  const entry: ActionLogEntry = {
    seq: actionLog.length,
    turn: turnAtAction,
    playerId: action.playerId,
    action: clone(action),
    pre,
    post: snapshot(d),
    events,
  };
  d.actionLog = [...actionLog, deepFreeze(entry)];
  return d;
}

/** Convenience wrapper that returns errors instead of throwing. */
export function tryApplyAction(
  state: GameState,
  action: Action,
): { ok: true; state: GameState } | { ok: false; error: string } {
  try {
    return { ok: true, state: applyAction(state, action) };
  } catch (e) {
    if (e instanceof IllegalActionError) return { ok: false, error: e.reason };
    throw e;
  }
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

// ------------------------------------------------------------ helpers

function pay(d: GameState, p: PlayerState, cost: Partial<ResourceCounts>): void {
  addInto(p.resources, cost, -1);
  addInto(d.bank, cost, 1);
}

function takeFromBank(d: GameState, p: PlayerState, gain: Partial<ResourceCounts>): void {
  addInto(d.bank, gain, -1);
  addInto(p.resources, gain, 1);
}

function findOpenTrade(d: GameState, id: number): PendingTrade | undefined {
  return d.trades.find((t) => t.id === id);
}

/** An offer with nobody left to answer or confirm is over; counters made to it live on as their own deals. */
function closeIfSettled(d: GameState, t: PendingTrade, events: GameEvent[]): void {
  if (t.to.some((id) => t.responses[id] === 'pending' || t.responses[id] === 'accepted')) return;
  d.trades = d.trades.filter((x) => x.id !== t.id);
  events.push({ type: 'TRADE_CLOSED', tradeId: t.id, reason: t.to.every((id) => t.responses[id] === 'rejected') ? 'all_rejected' : 'answered' });
}

function beginTurn(d: GameState, seatIndex: number, events: GameEvent[]): void {
  d.currentPlayerIndex = seatIndex;
  d.turn += 1;
  d.phase = 'roll';
  d.dice = null;
  d.devCardPlayedThisTurn = false;
  d.trades = [];
  d.specialBuild = null;
  d.returnPhase = null;
  d.freeRoads = 0;
  d.stealCandidates = [];
  events.push({ type: 'TURN_STARTED', turn: d.turn, playerId: d.players[seatIndex].id });
}

function advanceTurn(d: GameState, events: GameEvent[]): void {
  beginTurn(d, (d.currentPlayerIndex + 1) % d.players.length, events);
}

/** Distribute production for a dice total, honouring bank shortages. */
function produce(d: GameState, total: number, events: GameEvent[]): void {
  const owed: Record<string, ResourceCounts> = {};
  for (const hex of d.board.hexes) {
    if (hex.token !== total || hex.id === d.robberHex || hex.terrain === 'desert') continue;
    const r = hex.terrain;
    for (const v of hex.vertices) {
      const b = d.buildings[v];
      if (!b) continue;
      owed[b.owner] ??= emptyResources();
      owed[b.owner][r] += b.type === 'city' ? 2 : 1;
    }
  }
  const received: Record<string, ResourceCounts> = {};
  const shortages: Resource[] = [];
  for (const r of RESOURCES) {
    const claimants = Object.keys(owed).filter((pid) => owed[pid][r] > 0);
    const demand = claimants.reduce((s, pid) => s + owed[pid][r], 0);
    if (demand === 0) continue;
    if (demand > d.bank[r]) {
      shortages.push(r);
      // Bank shortage: with a single claimant they receive what remains, otherwise nobody does.
      if (claimants.length !== 1) continue;
      owed[claimants[0]][r] = d.bank[r];
    }
    for (const pid of claimants) {
      const n = owed[pid][r];
      if (n === 0) continue;
      d.bank[r] -= n;
      getPlayer(d, pid)!.resources[r] += n;
      received[pid] ??= emptyResources();
      received[pid][r] += n;
    }
  }
  events.push({ type: 'PRODUCTION', total, received, shortages });
}

function enterRobber(d: GameState, returnPhase: 'roll' | 'main'): void {
  d.phase = 'robber';
  d.returnPhase = returnPhase;
}

function finishReturnPhase(d: GameState): void {
  d.phase = d.returnPhase ?? 'main';
  d.returnPhase = null;
  d.stealCandidates = [];
  d.freeRoads = 0;
}

function removeDevCard(d: GameState, p: PlayerState, type: string): void {
  const idx = p.devCards.findIndex((c) => c.type === type && c.boughtOnTurn < d.turn);
  p.devCards.splice(idx, 1);
  d.devCardPlayedThisTurn = true;
}

function checkVictory(d: GameState, events: GameEvent[]): void {
  // A player can only win during their own turn (never during setup or someone else's SBP).
  if (d.phase === 'setup' || d.phase === 'gameOver' || d.phase === 'specialBuild') return;
  const p = d.players[d.currentPlayerIndex];
  const vp = totalVictoryPoints(d, p.id);
  if (vp >= VICTORY_POINTS_TO_WIN) {
    d.winner = p.id;
    d.phase = 'gameOver';
    d.trades = [];
    events.push({ type: 'GAME_WON', playerId: p.id, victoryPoints: vp });
  }
}

// ------------------------------------------------------------ reducer

function reduce(d: GameState, a: Action, events: GameEvent[], rng: Rng): void {
  const p = getPlayer(d, a.playerId)!;
  switch (a.type) {
    case 'PLACE_SETTLEMENT': {
      const setup = d.setup!;
      d.buildings[a.vertex] = { owner: p.id, type: 'settlement' };
      p.settlementsLeft -= 1;
      setup.lastSettlement = a.vertex;
      setup.step = 'road';
      // Second-round settlement yields one of each adjacent producing terrain.
      if (setup.index >= d.players.length) {
        const gain = emptyResources();
        for (const hid of d.board.vertices[a.vertex].hexes) {
          const t = d.board.hexById[hid].terrain;
          if (t !== 'desert' && d.bank[t] > gain[t]) gain[t] += 1;
        }
        takeFromBank(d, p, gain);
        events.push({ type: 'STARTING_RESOURCES', playerId: p.id, resources: gain });
      }
      updateLongestRoad(d);
      return;
    }
    case 'PLACE_ROAD': {
      const setup = d.setup!;
      d.roads[a.edge] = p.id;
      p.roadsLeft -= 1;
      updateLongestRoad(d);
      setup.index += 1;
      setup.step = 'settlement';
      setup.lastSettlement = null;
      if (setup.index >= setup.order.length) {
        d.setup = null;
        d.turn = 0;
        events.push({ type: 'SETUP_COMPLETE' });
        beginTurn(d, 0, events);
      } else {
        d.currentPlayerIndex = setup.order[setup.index];
      }
      return;
    }
    case 'ROLL_DICE': {
      const dice: [number, number] = [rng.int(6) + 1, rng.int(6) + 1];
      d.dice = dice;
      const total = dice[0] + dice[1];
      events.push({ type: 'DICE_ROLLED', dice, total });
      if (total !== 7) {
        produce(d, total, events);
        d.phase = 'main';
        return;
      }
      d.pendingDiscards = {};
      for (const pl of d.players) {
        const n = totalResources(pl.resources);
        if (n > DISCARD_THRESHOLD) d.pendingDiscards[pl.id] = Math.floor(n / 2);
      }
      events.push({ type: 'SEVEN_ROLLED', pendingDiscards: { ...d.pendingDiscards } });
      if (Object.keys(d.pendingDiscards).length > 0) {
        d.phase = 'discard';
        d.returnPhase = 'main';
      } else {
        enterRobber(d, 'main');
      }
      return;
    }
    case 'DISCARD': {
      const rc = parseResourceCounts(a.resources)!;
      pay(d, p, rc);
      delete d.pendingDiscards[p.id];
      events.push({ type: 'DISCARDED', playerId: p.id, resources: rc, count: totalResources(rc) });
      if (Object.keys(d.pendingDiscards).length === 0) enterRobber(d, 'main');
      return;
    }
    case 'MOVE_ROBBER': {
      const from = d.robberHex;
      d.robberHex = a.hex;
      const victims = new Set<string>();
      for (const v of d.board.hexById[a.hex].vertices) {
        const b = d.buildings[v];
        if (b && b.owner !== p.id && totalResources(getPlayer(d, b.owner)!.resources) > 0) victims.add(b.owner);
      }
      // Keep seat order for determinism.
      d.stealCandidates = d.players.filter((pl) => victims.has(pl.id)).map((pl) => pl.id);
      events.push({ type: 'ROBBER_MOVED', from, to: a.hex, candidates: [...d.stealCandidates] });
      if (d.stealCandidates.length > 0) d.phase = 'steal';
      else finishReturnPhase(d);
      return;
    }
    case 'STEAL': {
      const victim = getPlayer(d, a.victim)!;
      const pool: Resource[] = [];
      for (const r of RESOURCES) for (let i = 0; i < victim.resources[r]; i++) pool.push(r);
      const r = pool[rng.int(pool.length)];
      victim.resources[r] -= 1;
      p.resources[r] += 1;
      events.push({ type: 'STOLE', thief: p.id, victim: victim.id });
      events.push({ type: 'STOLE_DETAIL', thief: p.id, victim: victim.id, resource: r, visibleTo: [p.id, victim.id] });
      finishReturnPhase(d);
      return;
    }
    case 'BUILD_ROAD': {
      if (d.phase === 'roadBuilding') d.freeRoads -= 1;
      else pay(d, p, COSTS.road);
      d.roads[a.edge] = p.id;
      p.roadsLeft -= 1;
      const holderBefore = d.longestRoad.holder;
      updateLongestRoad(d);
      if (holderBefore !== d.longestRoad.holder) {
        events.push({ type: 'LONGEST_ROAD_CHANGED', from: holderBefore, to: d.longestRoad.holder });
      }
      if (d.phase === 'roadBuilding' && (d.freeRoads <= 0 || p.roadsLeft <= 0 || legalRoadEdges(d, p.id).length === 0)) {
        finishReturnPhase(d);
      }
      return;
    }
    case 'BUILD_SETTLEMENT': {
      pay(d, p, COSTS.settlement);
      d.buildings[a.vertex] = { owner: p.id, type: 'settlement' };
      p.settlementsLeft -= 1;
      // A new settlement can split an opponent's road.
      const holderBefore = d.longestRoad.holder;
      const lengthsBefore = { ...d.longestRoad.lengths };
      updateLongestRoad(d);
      if (holderBefore !== d.longestRoad.holder) {
        events.push({ type: 'LONGEST_ROAD_CHANGED', from: holderBefore, to: d.longestRoad.holder });
      }
      const broken = d.players
        .filter((pl) => pl.id !== p.id && d.longestRoad.lengths[pl.id] < (lengthsBefore[pl.id] ?? 0))
        .map((pl) => ({ playerId: pl.id, from: lengthsBefore[pl.id], to: d.longestRoad.lengths[pl.id] }));
      if (broken.length) events.push({ type: 'ROAD_SPLIT', vertex: a.vertex, broken });
      return;
    }
    case 'BUILD_CITY': {
      pay(d, p, COSTS.city);
      d.buildings[a.vertex] = { owner: p.id, type: 'city' };
      p.citiesLeft -= 1;
      p.settlementsLeft += 1;
      return;
    }
    case 'BUY_DEV_CARD': {
      pay(d, p, COSTS.devCard);
      const card = d.devDeck.pop()!;
      p.devCards.push({ type: card, boughtOnTurn: d.turn });
      events.push({ type: 'DEV_CARD_BOUGHT', playerId: p.id });
      events.push({ type: 'DEV_CARD_DRAWN', playerId: p.id, card, visibleTo: [p.id] });
      return;
    }
    case 'PLAY_KNIGHT': {
      removeDevCard(d, p, 'knight');
      p.knightsPlayed += 1;
      const before = d.largestArmy.holder;
      updateLargestArmy(d);
      events.push({ type: 'KNIGHT_PLAYED', playerId: p.id, knights: p.knightsPlayed });
      if (before !== d.largestArmy.holder) events.push({ type: 'LARGEST_ARMY_CHANGED', from: before, to: d.largestArmy.holder });
      enterRobber(d, d.phase === 'roll' ? 'roll' : 'main');
      return;
    }
    case 'PLAY_ROAD_BUILDING': {
      removeDevCard(d, p, 'roadBuilding');
      d.returnPhase = d.phase === 'roll' ? 'roll' : 'main';
      d.freeRoads = Math.min(2, p.roadsLeft);
      d.phase = 'roadBuilding';
      events.push({ type: 'ROAD_BUILDING_PLAYED', playerId: p.id, freeRoads: d.freeRoads });
      return;
    }
    case 'PLAY_YEAR_OF_PLENTY': {
      removeDevCard(d, p, 'yearOfPlenty');
      const gain = emptyResources();
      for (const r of a.resources) gain[r] += 1;
      takeFromBank(d, p, gain);
      events.push({ type: 'YEAR_OF_PLENTY_PLAYED', playerId: p.id, resources: gain });
      return;
    }
    case 'PLAY_MONOPOLY': {
      removeDevCard(d, p, 'monopoly');
      const taken: Record<string, number> = {};
      for (const other of d.players) {
        if (other.id === p.id || other.resources[a.resource] === 0) continue;
        taken[other.id] = other.resources[a.resource];
        p.resources[a.resource] += other.resources[a.resource];
        other.resources[a.resource] = 0;
      }
      events.push({ type: 'MONOPOLY_PLAYED', playerId: p.id, resource: a.resource, taken });
      return;
    }
    case 'BANK_TRADE': {
      const ratio = tradeRatio(d, p.id, a.give);
      pay(d, p, { [a.give]: ratio });
      takeFromBank(d, p, { [a.receive]: 1 });
      events.push({ type: 'BANK_TRADED', playerId: p.id, give: a.give, ratio, receive: a.receive });
      return;
    }
    case 'OFFER_TRADE': {
      const to = a.to ?? d.players.filter((pl) => pl.id !== p.id).map((pl) => pl.id);
      d.tradeSeq += 1;
      d.trades.push({
        id: d.tradeSeq,
        threadId: d.tradeSeq,
        from: p.id,
        to: [...to],
        give: parseResourceCounts(a.give)!,
        get: parseResourceCounts(a.get)!,
        responses: Object.fromEntries(to.map((id) => [id, 'pending' as const])),
      });
      events.push({ type: 'TRADE_OFFERED', tradeId: d.tradeSeq });
      return;
    }
    case 'ACCEPT_TRADE':
    case 'REJECT_TRADE': {
      const t = findOpenTrade(d, a.tradeId)!;
      t.responses[p.id] = a.type === 'ACCEPT_TRADE' ? 'accepted' : 'rejected';
      events.push({ type: a.type === 'ACCEPT_TRADE' ? 'TRADE_ACCEPTED' : 'TRADE_REJECTED', tradeId: t.id, playerId: p.id });
      closeIfSettled(d, t, events);
      return;
    }
    case 'COUNTER_TRADE': {
      // The counter becomes its own deal in the offer's thread; the offer stays open for everyone else.
      const t = findOpenTrade(d, a.tradeId)!;
      t.responses[p.id] = 'countered';
      d.tradeSeq += 1;
      events.push({ type: 'TRADE_COUNTERED', tradeId: t.id, by: p.id, counterId: d.tradeSeq });
      d.trades.push({
        id: d.tradeSeq,
        threadId: t.threadId,
        from: t.from,
        to: [p.id],
        give: parseResourceCounts(a.give)!,
        get: parseResourceCounts(a.get)!,
        responses: { [p.id]: 'accepted' },
        counterBy: p.id,
      });
      closeIfSettled(d, t, events);
      return;
    }
    case 'CONFIRM_TRADE': {
      const t = findOpenTrade(d, a.tradeId)!;
      const other = getPlayer(d, a.withPlayer)!;
      addInto(p.resources, t.give, -1);
      addInto(other.resources, t.give, 1);
      addInto(other.resources, t.get, -1);
      addInto(p.resources, t.get, 1);
      // A finished deal closes its whole thread: the offer and any counters to it.
      for (const sibling of d.trades.filter((x) => x.threadId === t.threadId && x.id !== t.id)) {
        events.push({ type: 'TRADE_CLOSED', tradeId: sibling.id, reason: 'thread_completed' });
      }
      d.trades = d.trades.filter((x) => x.threadId !== t.threadId);
      events.push({ type: 'TRADE_COMPLETED', tradeId: t.id, from: p.id, with: other.id, give: t.give, get: t.get });
      return;
    }
    case 'CANCEL_TRADE': {
      const t = findOpenTrade(d, a.tradeId)!;
      d.trades = d.trades.filter((x) => x.id !== t.id);
      events.push({ type: 'TRADE_CLOSED', tradeId: t.id, reason: 'cancelled' });
      return;
    }
    case 'END_TURN': {
      if (d.specialBuildEnabled) {
        const n = d.players.length;
        const queue: string[] = [];
        for (let i = 1; i < n; i++) queue.push(d.players[(d.currentPlayerIndex + i) % n].id);
        d.phase = 'specialBuild';
        d.specialBuild = { queue, index: 0 };
        events.push({ type: 'SPECIAL_BUILD_STARTED', queue: [...queue] });
      } else {
        advanceTurn(d, events);
      }
      return;
    }
    case 'END_SPECIAL_BUILD': {
      const sb = d.specialBuild!;
      sb.index += 1;
      if (sb.index >= sb.queue.length) advanceTurn(d, events);
      return;
    }
  }
}

export { activePlayerId };
