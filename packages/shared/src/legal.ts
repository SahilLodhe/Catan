import { COSTS, RESOURCES } from './constants';
import { hasResources, isResource, parseResourceCounts, totalResources } from './resources';
import {
  canPlaceRoad,
  canPlaceSettlement,
  getPlayer,
  legalRoadEdges,
  tradeRatio,
  vertexSatisfiesDistance,
} from './rules';
import { type Action, type GameState, MAX_OPEN_OFFERS, type PendingTrade, type PlayerId, type PlayerState, type Resource, type ResourceCounts } from './types';

const ACTION_TYPES = new Set<Action['type']>([
  'PLACE_SETTLEMENT', 'PLACE_ROAD', 'ROLL_DICE', 'DISCARD', 'MOVE_ROBBER', 'STEAL',
  'BUILD_ROAD', 'BUILD_SETTLEMENT', 'BUILD_CITY', 'BUY_DEV_CARD', 'PLAY_KNIGHT',
  'PLAY_ROAD_BUILDING', 'PLAY_YEAR_OF_PLENTY', 'PLAY_MONOPOLY', 'BANK_TRADE',
  'OFFER_TRADE', 'ACCEPT_TRADE', 'REJECT_TRADE', 'COUNTER_TRADE', 'CONFIRM_TRADE', 'CANCEL_TRADE',
  'END_TURN', 'END_SPECIAL_BUILD',
]);

const isStr = (x: unknown): x is string => typeof x === 'string';

/** Player who must act in setup / SBP; for other phases the current player. */
export function activePlayerId(s: GameState): PlayerId | null {
  if (s.phase === 'gameOver') return null;
  if (s.phase === 'setup') {
    const seat = s.setup?.order[s.setup.index];
    return seat === undefined ? null : s.players[seat]?.id ?? null;
  }
  if (s.phase === 'specialBuild') return s.specialBuild?.queue[s.specialBuild.index] ?? null;
  return s.players[s.currentPlayerIndex]?.id ?? null;
}

function playableDev(s: GameState, p: PlayerState, type: string): boolean {
  return p.devCards.some((c) => c.type === type && c.boughtOnTurn < s.turn);
}

/** Common gate for current-player turn actions during the 'main' phase. */
function mainTurnGate(s: GameState, pid: PlayerId): string | null {
  if (s.phase !== 'main') return 'not in main phase';
  if (activePlayerId(s) !== pid) return 'not your turn';
  if (s.trades.length > 0) return 'resolve open trades first';
  return null;
}

const findTrade = (s: GameState, id: unknown): PendingTrade | undefined => s.trades.find((t) => t.id === id);

function devPlayGate(s: GameState, p: PlayerState, type: string): string | null {
  if (s.phase !== 'roll' && s.phase !== 'main') return 'cannot play development cards now';
  if (activePlayerId(s) !== p.id) return 'not your turn';
  if (s.trades.length > 0) return 'resolve open trades first';
  if (s.devCardPlayedThisTurn) return 'already played a development card this turn';
  if (!playableDev(s, p, type)) return `no playable ${type} card`;
  return null;
}

/** Build actions are allowed in 'main' (current player) and 'specialBuild' (SBP active player). */
function buildGate(s: GameState, pid: PlayerId): string | null {
  if (s.phase === 'specialBuild') return activePlayerId(s) === pid ? null : 'not your special build turn';
  return mainTurnGate(s, pid);
}

/**
 * Authoritative legality check. Returns null when the action is legal, otherwise a
 * reason string. Treats every field as untrusted input and fails closed.
 */
export function validateAction(s: GameState, a: Action): string | null {
  if (!a || typeof a !== 'object' || !ACTION_TYPES.has(a.type)) return 'unknown action';
  if (s.phase === 'gameOver') return 'game is over';
  if (!isStr(a.playerId)) return 'missing playerId';
  const p = getPlayer(s, a.playerId);
  if (!p) return 'unknown player';
  const pid = p.id;
  const active = activePlayerId(s);
  if (active === null) return 'no active player';

  switch (a.type) {
    case 'PLACE_SETTLEMENT': {
      if (s.phase !== 'setup' || !s.setup || s.setup.step !== 'settlement') return 'not placing a setup settlement';
      if (active !== pid) return 'not your turn';
      if (!isStr(a.vertex) || !s.board.vertices[a.vertex]) return 'unknown vertex';
      if (p.settlementsLeft <= 0) return 'no settlements left';
      return vertexSatisfiesDistance(s, a.vertex) ? null : 'vertex violates distance rule';
    }
    case 'PLACE_ROAD': {
      if (s.phase !== 'setup' || !s.setup || s.setup.step !== 'road') return 'not placing a setup road';
      if (active !== pid) return 'not your turn';
      if (!isStr(a.edge) || !s.board.edges[a.edge]) return 'unknown edge';
      if (s.roads[a.edge]) return 'edge occupied';
      const last = s.setup.lastSettlement;
      if (!last || !s.board.edges[a.edge].vertices.includes(last)) return 'road must touch the settlement just placed';
      return null;
    }
    case 'ROLL_DICE':
      if (s.phase !== 'roll') return 'not in roll phase';
      return active === pid ? null : 'not your turn';
    case 'DISCARD': {
      if (s.phase !== 'discard') return 'not in discard phase';
      const need = s.pendingDiscards[pid];
      if (!need) return 'you do not need to discard';
      const rc = parseResourceCounts(a.resources);
      if (!rc) return 'malformed resources';
      if (totalResources(rc) !== need) return `must discard exactly ${need}`;
      return hasResources(p.resources, rc) ? null : 'insufficient resources';
    }
    case 'MOVE_ROBBER':
      if (s.phase !== 'robber') return 'not in robber phase';
      if (active !== pid) return 'not your turn';
      if (!isStr(a.hex) || !s.board.hexById[a.hex]) return 'unknown hex';
      return a.hex === s.robberHex ? 'robber must move to a different hex' : null;
    case 'STEAL':
      if (s.phase !== 'steal') return 'not in steal phase';
      if (active !== pid) return 'not your turn';
      return isStr(a.victim) && s.stealCandidates.includes(a.victim) ? null : 'invalid steal target';
    case 'BUILD_ROAD': {
      if (s.phase === 'roadBuilding') {
        if (active !== pid) return 'not your turn';
        if (s.freeRoads <= 0) return 'no free roads left';
      } else {
        const g = buildGate(s, pid);
        if (g) return g;
        if (!hasResources(p.resources, COSTS.road)) return 'cannot afford road';
      }
      if (p.roadsLeft <= 0) return 'no roads left';
      if (!isStr(a.edge) || !s.board.edges[a.edge]) return 'unknown edge';
      return canPlaceRoad(s, pid, a.edge) ? null : 'road not connected or edge occupied';
    }
    case 'BUILD_SETTLEMENT': {
      const g = buildGate(s, pid);
      if (g) return g;
      if (p.settlementsLeft <= 0) return 'no settlements left';
      if (!hasResources(p.resources, COSTS.settlement)) return 'cannot afford settlement';
      if (!isStr(a.vertex) || !s.board.vertices[a.vertex]) return 'unknown vertex';
      return canPlaceSettlement(s, pid, a.vertex) ? null : 'illegal settlement location';
    }
    case 'BUILD_CITY': {
      const g = buildGate(s, pid);
      if (g) return g;
      if (p.citiesLeft <= 0) return 'no cities left';
      if (!hasResources(p.resources, COSTS.city)) return 'cannot afford city';
      if (!isStr(a.vertex)) return 'unknown vertex';
      const b = s.buildings[a.vertex];
      return b && b.owner === pid && b.type === 'settlement' ? null : 'must upgrade your own settlement';
    }
    case 'BUY_DEV_CARD': {
      const g = mainTurnGate(s, pid);
      if (g) return g;
      if (s.devDeck.length === 0) return 'development deck empty';
      return hasResources(p.resources, COSTS.devCard) ? null : 'cannot afford development card';
    }
    case 'PLAY_KNIGHT':
      return devPlayGate(s, p, 'knight');
    case 'PLAY_ROAD_BUILDING': {
      const g = devPlayGate(s, p, 'roadBuilding');
      if (g) return g;
      if (p.roadsLeft <= 0) return 'no roads left';
      return legalRoadEdges(s, pid).length > 0 ? null : 'no legal road placements';
    }
    case 'PLAY_YEAR_OF_PLENTY': {
      const g = devPlayGate(s, p, 'yearOfPlenty');
      if (g) return g;
      const rs = a.resources;
      if (!Array.isArray(rs) || rs.length !== 2 || !rs.every(isResource)) return 'choose exactly two resources';
      const want: Partial<ResourceCounts> = {};
      for (const r of rs) want[r] = (want[r] ?? 0) + 1;
      return hasResources(s.bank, want) ? null : 'bank cannot supply those resources';
    }
    case 'PLAY_MONOPOLY': {
      const g = devPlayGate(s, p, 'monopoly');
      if (g) return g;
      return isResource(a.resource) ? null : 'unknown resource';
    }
    case 'BANK_TRADE': {
      const g = mainTurnGate(s, pid);
      if (g) return g;
      if (!isResource(a.give) || !isResource(a.receive) || a.give === a.receive) return 'invalid trade resources';
      if (p.resources[a.give] < tradeRatio(s, pid, a.give)) return 'insufficient resources for trade';
      return s.bank[a.receive] > 0 ? null : 'bank is out of that resource';
    }
    case 'OFFER_TRADE': {
      if (s.phase !== 'main') return 'not in main phase';
      if (activePlayerId(s) !== pid) return 'not your turn';
      if (s.trades.filter((t) => !t.counterBy).length >= MAX_OPEN_OFFERS) return `at most ${MAX_OPEN_OFFERS} offers can be open at once`;
      const give = parseResourceCounts(a.give);
      const get = parseResourceCounts(a.get);
      if (!give || !get) return 'malformed resources';
      if (totalResources(give) === 0 || totalResources(get) === 0) return 'both sides must be non-empty';
      if (RESOURCES.some((r) => give[r] > 0 && get[r] > 0)) return 'cannot trade a resource for itself';
      if (!hasResources(p.resources, give)) return 'insufficient resources';
      if (a.to !== undefined) {
        if (!Array.isArray(a.to) || a.to.length === 0) return 'invalid trade recipients';
        if (new Set(a.to).size !== a.to.length) return 'duplicate recipients';
        if (!a.to.every((t) => isStr(t) && t !== pid && getPlayer(s, t))) return 'invalid trade recipients';
      }
      const to = a.to ?? s.players.filter((pl) => pl.id !== pid).map((pl) => pl.id);
      const same = (x: ResourceCounts, y: ResourceCounts): boolean => RESOURCES.every((r) => x[r] === y[r]);
      const dup = s.trades.some((t) => !t.counterBy && same(t.give, give) && same(t.get, get) && t.to.length === to.length && to.every((id) => t.to.includes(id)));
      if (dup) return 'you already have this exact offer open';
      return null;
    }
    case 'ACCEPT_TRADE':
    case 'REJECT_TRADE': {
      if (s.phase !== 'main') return 'not in main phase';
      const t = findTrade(s, a.tradeId);
      if (!t) return 'no such trade';
      if (!t.to.includes(pid)) return 'trade not offered to you';
      if (t.responses[pid] === 'countered') return 'you countered this offer';
      const want = a.type === 'ACCEPT_TRADE' ? 'accepted' : 'rejected';
      if (t.responses[pid] === want) return `already ${want}`;
      if (a.type === 'ACCEPT_TRADE' && !hasResources(p.resources, t.get)) return 'insufficient resources';
      return null;
    }
    case 'COUNTER_TRADE': {
      // `give`/`get` are from the turn player's point of view, like OFFER_TRADE.
      if (s.phase !== 'main') return 'not in main phase';
      const t = findTrade(s, a.tradeId);
      if (!t) return 'no such trade';
      if (!t.to.includes(pid) || t.counterBy) return 'cannot counter this trade';
      if (t.responses[pid] !== 'pending') return 'you already responded to this trade';
      const give = parseResourceCounts(a.give);
      const get = parseResourceCounts(a.get);
      if (!give || !get) return 'malformed resources';
      if (totalResources(give) === 0 || totalResources(get) === 0) return 'both sides must be non-empty';
      if (RESOURCES.some((r) => give[r] > 0 && get[r] > 0)) return 'cannot trade a resource for itself';
      if (!hasResources(p.resources, get)) return 'insufficient resources';
      return null;
    }
    case 'CONFIRM_TRADE': {
      if (s.phase !== 'main') return 'not in main phase';
      const t = findTrade(s, a.tradeId);
      if (!t || t.from !== pid) return 'no such trade';
      if (!isStr(a.withPlayer) || t.responses[a.withPlayer] !== 'accepted') return 'that player has not accepted';
      const other = getPlayer(s, a.withPlayer);
      if (!other || !hasResources(other.resources, t.get) || !hasResources(p.resources, t.give)) {
        return 'a party can no longer afford the trade';
      }
      return null;
    }
    case 'CANCEL_TRADE': {
      if (s.phase !== 'main') return 'not in main phase';
      const t = findTrade(s, a.tradeId);
      return t && t.from === pid ? null : 'no such trade';
    }
    case 'END_TURN':
      return mainTurnGate(s, pid);
    case 'END_SPECIAL_BUILD':
      if (s.phase !== 'specialBuild') return 'not in special building phase';
      return active === pid ? null : 'not your special build turn';
  }
  return 'unknown action';
}

export const isLegalAction = (s: GameState, a: Action): boolean => validateAction(s, a) === null;

/** All multisets of `count` cards drawable from `hand`. */
export function discardCombos(hand: ResourceCounts, count: number): ResourceCounts[] {
  const out: ResourceCounts[] = [];
  const cur: ResourceCounts = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
  const rec = (i: number, left: number): void => {
    if (i === RESOURCES.length) {
      if (left === 0) out.push({ ...cur });
      return;
    }
    const r = RESOURCES[i];
    for (let n = Math.min(hand[r], left); n >= 0; n--) {
      cur[r] = n;
      rec(i + 1, left - n);
    }
    cur[r] = 0;
  };
  rec(0, count);
  return out;
}

const one = (r: Resource): ResourceCounts => {
  const rc: ResourceCounts = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
  rc[r] = 1;
  return rc;
};

/**
 * Every legal action for `playerId` in the current state. Candidates are generated
 * per phase and then filtered through validateAction, so this list can never
 * contain an action applyAction would reject.
 *
 * Player trade offers are open-ended; this enumerates canonical 1-for-1 offers to
 * all opponents. Any other well-formed offer is still accepted by validateAction.
 *
 * Fails closed: unknown players, finished games, or inconsistent states yield [].
 */
export function getLegalMoves(s: GameState, playerId: PlayerId): Action[] {
  const p = getPlayer(s, playerId);
  if (!p || s.phase === 'gameOver' || !isConsistent(s)) return [];
  const pid = p.id;
  const c: Action[] = [];
  const vertices = Object.keys(s.board.vertices);
  const edges = Object.keys(s.board.edges);
  const isActive = activePlayerId(s) === pid;

  const devPlays = (): void => {
    c.push({ type: 'PLAY_KNIGHT', playerId: pid }, { type: 'PLAY_ROAD_BUILDING', playerId: pid });
    for (let i = 0; i < RESOURCES.length; i++) {
      c.push({ type: 'PLAY_MONOPOLY', playerId: pid, resource: RESOURCES[i] });
      for (let j = i; j < RESOURCES.length; j++) {
        c.push({ type: 'PLAY_YEAR_OF_PLENTY', playerId: pid, resources: [RESOURCES[i], RESOURCES[j]] });
      }
    }
  };
  const builds = (): void => {
    for (const e of edges) c.push({ type: 'BUILD_ROAD', playerId: pid, edge: e });
    for (const v of vertices) {
      c.push({ type: 'BUILD_SETTLEMENT', playerId: pid, vertex: v }, { type: 'BUILD_CITY', playerId: pid, vertex: v });
    }
  };

  switch (s.phase) {
    case 'setup':
      if (!isActive) break;
      if (s.setup!.step === 'settlement') for (const v of vertices) c.push({ type: 'PLACE_SETTLEMENT', playerId: pid, vertex: v });
      else for (const e of edges) c.push({ type: 'PLACE_ROAD', playerId: pid, edge: e });
      break;
    case 'roll':
      if (!isActive) break;
      c.push({ type: 'ROLL_DICE', playerId: pid });
      devPlays();
      break;
    case 'discard': {
      const need = s.pendingDiscards[pid];
      if (need) for (const rc of discardCombos(p.resources, need)) c.push({ type: 'DISCARD', playerId: pid, resources: rc });
      break;
    }
    case 'robber':
      if (isActive) for (const h of s.board.hexes) c.push({ type: 'MOVE_ROBBER', playerId: pid, hex: h.id });
      break;
    case 'steal':
      if (isActive) for (const v of s.stealCandidates) c.push({ type: 'STEAL', playerId: pid, victim: v });
      break;
    case 'roadBuilding':
      if (isActive) for (const e of edges) c.push({ type: 'BUILD_ROAD', playerId: pid, edge: e });
      break;
    case 'specialBuild':
      if (!isActive) break;
      builds();
      c.push({ type: 'END_SPECIAL_BUILD', playerId: pid });
      break;
    case 'main': {
      for (const t of s.trades) {
        if (t.from === pid) {
          for (const other of t.to) c.push({ type: 'CONFIRM_TRADE', playerId: pid, tradeId: t.id, withPlayer: other });
          c.push({ type: 'CANCEL_TRADE', playerId: pid, tradeId: t.id });
        } else if (t.to.includes(pid)) {
          c.push({ type: 'ACCEPT_TRADE', playerId: pid, tradeId: t.id }, { type: 'REJECT_TRADE', playerId: pid, tradeId: t.id });
        }
      }
      if (!isActive) break;
      if (s.trades.length > 0) {
        // Further offers may be added while others are open; building, bank trades and ending the turn wait.
        for (const g of RESOURCES) for (const r of RESOURCES) if (g !== r) c.push({ type: 'OFFER_TRADE', playerId: pid, give: one(g), get: one(r) });
        break;
      }
      builds();
      c.push({ type: 'BUY_DEV_CARD', playerId: pid });
      devPlays();
      for (const g of RESOURCES) {
        for (const r of RESOURCES) {
          if (g === r) continue;
          c.push({ type: 'BANK_TRADE', playerId: pid, give: g, receive: r });
          c.push({ type: 'OFFER_TRADE', playerId: pid, give: one(g), get: one(r) });
        }
      }
      c.push({ type: 'END_TURN', playerId: pid });
      break;
    }
  }
  return c.filter((a) => validateAction(s, a) === null);
}

/** Cheap structural sanity checks; getLegalMoves returns [] if any fail. */
export function isConsistent(s: GameState): boolean {
  if (!s || !Array.isArray(s.players) || s.players.length === 0) return false;
  if (!s.players[s.currentPlayerIndex]) return false;
  if (s.phase === 'setup' && (!s.setup || s.setup.order[s.setup.index] === undefined)) return false;
  if (s.phase === 'specialBuild' && (!s.specialBuild || !s.specialBuild.queue[s.specialBuild.index])) return false;
  if (s.phase === 'discard' && Object.keys(s.pendingDiscards).length === 0) return false;
  if (s.phase === 'steal' && s.stealCandidates.length === 0) return false;
  if ((s.phase === 'robber' || s.phase === 'steal' || s.phase === 'roadBuilding') && !s.returnPhase) return false;
  for (const p of s.players) {
    for (const r of RESOURCES) if (!(p.resources[r] >= 0)) return false;
  }
  return true;
}
