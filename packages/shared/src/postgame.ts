// Post-game extras built from the action log: a replayable board for the mistake audit,
// dice statistics for the whole table, and per-player awards.
import type { Mistake } from './mistakes';
import type { Scorecard } from './scorecards';
import type { Action, ActionLogEntry, Building, ContextSnapshot, EdgeId, GameState, HexId, PlayerId, VertexId } from './types';

// ---------------------------------------------------------------- replay

export interface PieceEvent {
  /** Index of the log entry that placed it. */
  seq: number;
  playerId: PlayerId;
  kind: 'settlement' | 'city' | 'road';
  id: string;
}

/** Everything needed to redraw the board as it stood before any logged action. */
export interface ReplayData {
  pieces: PieceEvent[];
  robberMoves: { seq: number; hex: HexId }[];
  /** Where the robber started. */
  startRobber: HexId;
  /** Compact record of every action: who, when, what. */
  moves: { seq: number; turn: number; playerId: PlayerId; action: Action }[];
  /** Full context (hands, VP, ...) before each audited action. Safe to reveal: the game is over. */
  contexts: Record<number, ContextSnapshot>;
}

export interface BoardAt {
  buildings: Record<VertexId, Building>;
  roads: Record<EdgeId, PlayerId>;
  robberHex: HexId;
}

/** `mistakeSeqs`: log entries whose pre-action context should be kept for the audit. */
export function buildReplay(state: GameState, mistakeSeqs: Iterable<number> = []): ReplayData {
  const pieces: PieceEvent[] = [];
  const robberMoves: ReplayData['robberMoves'] = [];
  const moves: ReplayData['moves'] = [];
  for (const e of state.actionLog) {
    const a = e.action;
    moves.push({ seq: e.seq, turn: e.turn, playerId: e.playerId, action: a });
    if (a.type === 'PLACE_SETTLEMENT' || a.type === 'BUILD_SETTLEMENT') pieces.push({ seq: e.seq, playerId: e.playerId, kind: 'settlement', id: a.vertex });
    else if (a.type === 'BUILD_CITY') pieces.push({ seq: e.seq, playerId: e.playerId, kind: 'city', id: a.vertex });
    else if (a.type === 'PLACE_ROAD' || a.type === 'BUILD_ROAD') pieces.push({ seq: e.seq, playerId: e.playerId, kind: 'road', id: a.edge });
    else if (a.type === 'MOVE_ROBBER') robberMoves.push({ seq: e.seq, hex: a.hex });
  }
  const contexts: Record<number, ContextSnapshot> = {};
  for (const seq of mistakeSeqs) {
    const e = state.actionLog[seq];
    if (e) contexts[seq] = e.pre;
  }
  return { pieces, robberMoves, startRobber: state.actionLog[0]?.pre.robberHex ?? state.robberHex, moves, contexts };
}

/** The board immediately BEFORE log entry `seq` was applied. */
export function boardBefore(replay: ReplayData, seq: number): BoardAt {
  const buildings: Record<VertexId, Building> = {};
  const roads: Record<EdgeId, PlayerId> = {};
  for (const p of replay.pieces) {
    if (p.seq >= seq) break;
    if (p.kind === 'road') roads[p.id] = p.playerId;
    else buildings[p.id] = { owner: p.playerId, type: p.kind };
  }
  let robberHex = replay.startRobber;
  for (const m of replay.robberMoves) {
    if (m.seq >= seq) break;
    robberHex = m.hex;
  }
  return { buildings, roads, robberHex };
}

// ----------------------------------------------------------------- stats

export interface PlayerStats {
  playerId: PlayerId;
  /** Resource cards received from dice rolls. */
  diceIncome: number;
  /** Dice-expected income for the same board. */
  expectedIncome: number;
  playerTrades: number;
  bankTrades: number;
  devCardsBought: number;
  knightsPlayed: number;
  longestRoad: number;
  mistakes: number;
  /** Times this player rolled a 7. */
  sevensRolled: number;
}

export interface GameStats {
  rolls: number;
  /** `diceCounts[n]` = times n was rolled (indices 0-1 unused, always 0). */
  diceCounts: number[];
  /** Expected count of each total over `rolls` fair rolls. */
  diceExpected: number[];
  players: PlayerStats[];
}

const TWO_D6 = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map((w) => w / 36);

export function buildStats(state: GameState, scorecards: Scorecard[], mistakes: Record<PlayerId, Mistake[]>): GameStats {
  const diceCounts = Array<number>(13).fill(0);
  const sevens: Record<PlayerId, number> = {};
  const bought: Record<PlayerId, number> = {};
  const player: Record<PlayerId, number> = {};
  const bank: Record<PlayerId, number> = {};
  let rolls = 0;
  for (const e of state.actionLog) {
    const a = e.action.type;
    if (a === 'ROLL_DICE') {
      const total = (e.events.find((ev) => ev.type === 'DICE_ROLLED')?.total as number | undefined) ?? 0;
      if (total >= 2 && total <= 12) {
        diceCounts[total] += 1;
        rolls += 1;
        if (total === 7) sevens[e.playerId] = (sevens[e.playerId] ?? 0) + 1;
      }
    } else if (a === 'BUY_DEV_CARD') bought[e.playerId] = (bought[e.playerId] ?? 0) + 1;
    else if (a === 'CONFIRM_TRADE') {
      player[e.playerId] = (player[e.playerId] ?? 0) + 1;
      const w = (e.action as Extract<Action, { type: 'CONFIRM_TRADE' }>).withPlayer;
      player[w] = (player[w] ?? 0) + 1;
    } else if (a === 'BANK_TRADE') bank[e.playerId] = (bank[e.playerId] ?? 0) + 1;
  }
  const lengths = state.longestRoad.lengths;
  return {
    rolls,
    diceCounts,
    diceExpected: TWO_D6.map((p) => Math.round(p * rolls * 10) / 10),
    players: state.players.map((p) => {
      const card = scorecards.find((c) => c.playerId === p.id);
      return {
        playerId: p.id,
        diceIncome: card?.details.actualIncome ?? 0,
        expectedIncome: card?.details.expectedIncome ?? 0,
        playerTrades: player[p.id] ?? 0,
        bankTrades: bank[p.id] ?? 0,
        devCardsBought: bought[p.id] ?? 0,
        knightsPlayed: p.knightsPlayed,
        longestRoad: lengths[p.id] ?? 0,
        mistakes: mistakes[p.id]?.length ?? 0,
        sevensRolled: sevens[p.id] ?? 0,
      };
    }),
  };
}

// ---------------------------------------------------------------- awards

export interface Award {
  id: string;
  title: string;
  emoji: string;
  playerId: PlayerId;
  /** What earned it, e.g. "21 / 25 pts". */
  detail: string;
  /** What the award means. */
  blurb: string;
}

/**
 * One award per criterion, each going to the strongest player on it (ties go to the higher total score).
 * An award nobody really earned (e.g. no knights played) is left out.
 */
export function buildAwards(scorecards: Scorecard[], stats: GameStats): Award[] {
  if (scorecards.length === 0) return [];
  const totalOf = (id: PlayerId): number => scorecards.find((c) => c.playerId === id)?.total ?? 0;
  const out: Award[] = [];
  const pick = (
    id: string,
    title: string,
    emoji: string,
    blurb: string,
    score: (p: PlayerStats, c: Scorecard) => number,
    detail: (p: PlayerStats, c: Scorecard) => string,
    min = -Infinity,
  ): void => {
    let best: { p: PlayerStats; c: Scorecard; v: number } | null = null;
    for (const p of stats.players) {
      const c = scorecards.find((x) => x.playerId === p.playerId);
      if (!c) continue;
      const v = score(p, c);
      if (!best || v > best.v || (v === best.v && totalOf(p.playerId) > totalOf(best.p.playerId))) best = { p, c, v };
    }
    if (best && best.v > min) out.push({ id, title, emoji, playerId: best.p.playerId, detail: detail(best.p, best.c), blurb });
  };
  const pts = (n: number, max: number): string => `${n} / ${max} pts`;

  pick('opening', 'Master Planner', '🏗️', 'Best starting placement', (_, c) => c.components.openingPlacement, (_, c) => pts(c.components.openingPlacement, 25));
  pick('efficiency', 'Efficiency Expert', '⚙️', 'Turned the most cards into progress', (_, c) => c.components.resourceEfficiency, (_, c) => pts(c.components.resourceEfficiency, 20));
  pick('tempo', 'Tempo Master', '🧭', 'Best control of the board', (_, c) => c.components.boardTempo, (_, c) => pts(c.components.boardTempo, 20));
  pick('trader', 'Shrewd Trader', '🤝', 'Best trading and economy', (_, c) => c.components.tradingEconomy, (_, c) => pts(c.components.tradingEconomy, 15));
  pick('execution', 'Overachiever', '🎯', 'Scored the most beyond what the dice owed them', (_, c) => c.components.luckAdjusted, (_, c) => pts(c.components.luckAdjusted, 20));
  pick('lucky', 'Dice Favourite', '🍀', 'Most resources above dice expectation', (p) => p.diceIncome - p.expectedIncome, (p) => `+${Math.round((p.diceIncome - p.expectedIncome) * 10) / 10} cards vs expected`, 0.5);
  pick('unlucky', 'Dice Victim', '🌧️', 'Fewest resources against dice expectation', (p) => p.expectedIncome - p.diceIncome, (p) => `${Math.round((p.diceIncome - p.expectedIncome) * 10) / 10} cards vs expected`, 0.5);
  pick('clean', 'Cleanest Play', '✨', 'Fewest flagged mistakes', (p) => -p.mistakes, (p) => (p.mistakes === 0 ? 'No mistakes' : `${p.mistakes} mistake${p.mistakes === 1 ? '' : 's'}`));
  pick('roads', 'Road Warrior', '🛣️', 'Longest road at the end', (p) => p.longestRoad, (p) => `${p.longestRoad} segments`, 4);
  pick('knight', 'Knight Errant', '⚔️', 'Played the most knights', (p) => p.knightsPlayed, (p) => `${p.knightsPlayed} knights`, 0);
  pick('sevens', 'Robber Baron', '🦹', 'Rolled the most 7s', (p) => p.sevensRolled, (p) => `${p.sevensRolled} sevens`, 1);
  return out;
}
