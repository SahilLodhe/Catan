import { generateBoard } from './board';
import { MODE_CONFIG, PIECES, modeForPlayerCount } from './constants';
import { emptyResources } from './resources';
import { Rng } from './rng';
import type { BoardMode, DevCardType, GameState } from './types';

export interface CreateGameOptions {
  players: { id: string; name?: string }[];
  seed: number;
  /** Defaults from player count: 3-4 → standard, 5-6 → extended. */
  mode?: BoardMode;
  /** 5-6 player games: play the Special Building Phase after each turn (default true). Ignored for 3-4 players. */
  specialBuildPhase?: boolean;
}

export function createGame(opts: CreateGameOptions): GameState {
  const n = opts.players.length;
  const mode = opts.mode ?? modeForPlayerCount(n);
  if (!mode) throw new Error(`unsupported player count: ${n}`);
  const cfg = MODE_CONFIG[mode];
  if (n < cfg.minPlayers || n > cfg.maxPlayers) throw new Error(`${mode} mode requires ${cfg.minPlayers}-${cfg.maxPlayers} players`);
  const ids = opts.players.map((p) => p.id);
  if (new Set(ids).size !== n || ids.some((id) => typeof id !== 'string' || !id)) throw new Error('player ids must be unique non-empty strings');

  const { board, robberHex, seed } = generateBoard(mode, opts.seed);
  const rng = new Rng(seed);
  const deck: DevCardType[] = [];
  for (const [type, count] of Object.entries(cfg.devCards) as [DevCardType, number][]) {
    for (let i = 0; i < count; i++) deck.push(type);
  }
  const forward = ids.map((_, i) => i);
  const bank = emptyResources();
  for (const r of Object.keys(bank) as (keyof typeof bank)[]) bank[r] = cfg.bankPerResource;

  const state: GameState = {
    version: 1,
    mode,
    board,
    players: opts.players.map((p) => ({
      id: p.id,
      name: p.name ?? p.id,
      resources: emptyResources(),
      devCards: [],
      knightsPlayed: 0,
      roadsLeft: PIECES.roads,
      settlementsLeft: PIECES.settlements,
      citiesLeft: PIECES.cities,
    })),
    buildings: {},
    roads: {},
    robberHex,
    bank,
    devDeck: rng.shuffle(deck),
    rng: 0,
    phase: 'setup',
    turn: 0,
    currentPlayerIndex: 0,
    setup: { order: [...forward, ...forward.slice().reverse()], index: 0, step: 'settlement', lastSettlement: null },
    dice: null,
    pendingDiscards: {},
    returnPhase: null,
    stealCandidates: [],
    freeRoads: 0,
    devCardPlayedThisTurn: false,
    trades: [],
    tradeSeq: 0,
    specialBuildEnabled: cfg.specialBuildPhase && (opts.specialBuildPhase ?? true),
    specialBuild: null,
    longestRoad: { holder: null, lengths: Object.fromEntries(ids.map((id) => [id, 0])) },
    largestArmy: { holder: null },
    winner: null,
    actionLog: [],
  };
  state.rng = rng.seed;
  return state;
}
