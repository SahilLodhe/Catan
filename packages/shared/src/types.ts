// Core data types for the engine. Everything is plain JSON-serializable data so
// state can be cloned, persisted, and sent over a socket (after redaction).

export type Resource = 'brick' | 'lumber' | 'wool' | 'grain' | 'ore';
export type Terrain = Resource | 'desert';
export type ResourceCounts = Record<Resource, number>;

export type PlayerId = string;
export type HexId = string;
export type VertexId = string;
export type EdgeId = string;

/** 'standard' = 3-4 players (19 hexes), 'extended' = 5-6 players (30 hexes). */
export type BoardMode = 'standard' | 'extended';

export type PortType = 'generic' | Resource;

export interface Hex {
  id: HexId;
  q: number;
  r: number;
  terrain: Terrain;
  token: number | null;
  /** Corner vertex ids, clockwise starting from the top corner. */
  vertices: VertexId[];
  edges: EdgeId[];
}

export interface Vertex {
  id: VertexId;
  /** Integer lattice position (x in units of sqrt(3)/2, y in units of 1/2 hex size). */
  x: number;
  y: number;
  hexes: HexId[];
  neighbors: VertexId[];
  edges: EdgeId[];
  port: PortType | null;
}

export interface Edge {
  id: EdgeId;
  vertices: [VertexId, VertexId];
  hexes: HexId[];
}

export interface Port {
  type: PortType;
  edge: EdgeId;
  vertices: [VertexId, VertexId];
}

export interface Board {
  mode: BoardMode;
  hexes: Hex[];
  hexById: Record<HexId, Hex>;
  vertices: Record<VertexId, Vertex>;
  edges: Record<EdgeId, Edge>;
  ports: Port[];
}

export type DevCardType = 'knight' | 'victoryPoint' | 'roadBuilding' | 'yearOfPlenty' | 'monopoly';

export interface DevCard {
  type: DevCardType;
  /** Turn number on which the card was bought (cards cannot be played that same turn). */
  boughtOnTurn: number;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  resources: ResourceCounts;
  devCards: DevCard[];
  knightsPlayed: number;
  roadsLeft: number;
  settlementsLeft: number;
  citiesLeft: number;
}

export interface Building {
  owner: PlayerId;
  type: 'settlement' | 'city';
}

export type Phase =
  | 'setup'
  | 'roll'
  | 'discard'
  | 'robber'
  | 'steal'
  | 'main'
  | 'roadBuilding'
  | 'specialBuild'
  | 'gameOver';

export interface SetupState {
  /** Seat indices in snake-draft order, e.g. [0,1,2,2,1,0]. */
  order: number[];
  index: number;
  step: 'settlement' | 'road';
  lastSettlement: VertexId | null;
}

export type TradeResponse = 'pending' | 'accepted' | 'rejected' | 'countered';

/** One open deal. An offer and the counter-offers made to it share a `threadId`. */
export interface PendingTrade {
  id: number;
  /** The first offer's id: equal to `id` for an offer, and the id of the offer it answers for a counter. */
  threadId: number;
  from: PlayerId;
  to: PlayerId[];
  give: ResourceCounts;
  get: ResourceCounts;
  responses: Record<PlayerId, TradeResponse>;
  /** Set when this deal is a recipient's counter-proposal: `from` is still the turn player, who now decides. */
  counterBy?: PlayerId;
}

/** Most separate offers (counters not counted) the turn player may have open at once. */
export const MAX_OPEN_OFFERS = 4;

export interface SpecialBuildState {
  queue: PlayerId[];
  index: number;
}

export interface GameEvent {
  type: string;
  /** If set, only these players (plus the server) may see this event. */
  visibleTo?: PlayerId[];
  [key: string]: unknown;
}

export interface ContextSnapshot {
  phase: Phase;
  turn: number;
  currentPlayerId: PlayerId;
  victoryPoints: Record<PlayerId, { public: number; total: number }>;
  hands: Record<PlayerId, ResourceCounts>;
  handSizes: Record<PlayerId, number>;
  devCardCounts: Record<PlayerId, number>;
  knightsPlayed: Record<PlayerId, number>;
  roadLengths: Record<PlayerId, number>;
  longestRoadHolder: PlayerId | null;
  largestArmyHolder: PlayerId | null;
  robberHex: HexId;
  bank: ResourceCounts;
  devDeckRemaining: number;
}

export interface ActionLogEntry {
  seq: number;
  turn: number;
  playerId: PlayerId;
  action: Action;
  pre: ContextSnapshot;
  post: ContextSnapshot;
  events: GameEvent[];
}

export interface GameState {
  version: 1;
  mode: BoardMode;
  board: Board;
  players: PlayerState[];
  buildings: Record<VertexId, Building>;
  roads: Record<EdgeId, PlayerId>;
  robberHex: HexId;
  bank: ResourceCounts;
  devDeck: DevCardType[];
  /** Seeded PRNG state; all randomness (dice, steals, draws) flows through it. */
  rng: number;
  phase: Phase;
  /** 0 during setup, then 1, 2, ... incremented whenever a new player's turn starts. */
  turn: number;
  currentPlayerIndex: number;
  setup: SetupState | null;
  dice: [number, number] | null;
  pendingDiscards: Record<PlayerId, number>;
  /** Phase to return to after a robber move / road building finishes. */
  returnPhase: 'roll' | 'main' | null;
  stealCandidates: PlayerId[];
  freeRoads: number;
  devCardPlayedThisTurn: boolean;
  /** Every deal currently open, oldest first. Empty outside the turn player's trading. */
  trades: PendingTrade[];
  tradeSeq: number;
  /** 5-6 player games only: does each turn end with a Special Building Phase? Chosen when the room is made. */
  specialBuildEnabled: boolean;
  specialBuild: SpecialBuildState | null;
  longestRoad: { holder: PlayerId | null; lengths: Record<PlayerId, number> };
  largestArmy: { holder: PlayerId | null };
  winner: PlayerId | null;
  actionLog: ActionLogEntry[];
}

// ---------------------------------------------------------------- actions

interface Base<T extends string> {
  type: T;
  playerId: PlayerId;
}

export type Action =
  | (Base<'PLACE_SETTLEMENT'> & { vertex: VertexId })
  | (Base<'PLACE_ROAD'> & { edge: EdgeId })
  | Base<'ROLL_DICE'>
  | (Base<'DISCARD'> & { resources: ResourceCounts })
  | (Base<'MOVE_ROBBER'> & { hex: HexId })
  | (Base<'STEAL'> & { victim: PlayerId })
  | (Base<'BUILD_ROAD'> & { edge: EdgeId })
  | (Base<'BUILD_SETTLEMENT'> & { vertex: VertexId })
  | (Base<'BUILD_CITY'> & { vertex: VertexId })
  | Base<'BUY_DEV_CARD'>
  | Base<'PLAY_KNIGHT'>
  | Base<'PLAY_ROAD_BUILDING'>
  | (Base<'PLAY_YEAR_OF_PLENTY'> & { resources: [Resource, Resource] })
  | (Base<'PLAY_MONOPOLY'> & { resource: Resource })
  | (Base<'BANK_TRADE'> & { give: Resource; receive: Resource })
  | (Base<'OFFER_TRADE'> & { give: ResourceCounts; get: ResourceCounts; to?: PlayerId[] })
  | (Base<'ACCEPT_TRADE'> & { tradeId: number })
  | (Base<'REJECT_TRADE'> & { tradeId: number })
  | (Base<'COUNTER_TRADE'> & { tradeId: number; give: ResourceCounts; get: ResourceCounts })
  | (Base<'CONFIRM_TRADE'> & { tradeId: number; withPlayer: PlayerId })
  | (Base<'CANCEL_TRADE'> & { tradeId: number })
  | Base<'END_TURN'>
  | Base<'END_SPECIAL_BUILD'>;

export type ActionType = Action['type'];
export type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;
