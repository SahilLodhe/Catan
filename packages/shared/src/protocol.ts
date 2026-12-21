// Wire types shared by the server and (later) the client.
import type { BotKind } from './bots';
import type { BoardMode, PlayerId } from './types';
import type { ActionLogEntry } from './types';
import type { Mistake } from './mistakes';
import type { PublicGameView } from './redact';
import type { Scorecard } from './scorecards';
import type { RatingChange } from './rating';
import type { Award, GameStats, ReplayData } from './postgame';

export interface RoomSettings {
  /** Pause before each bot action, so humans can follow the game. Default 1000ms. */
  botDelayMs: number;
  /** Let a bot take over a human seat that disconnects mid-game. */
  botFillOnDisconnect: boolean;
  /** How long a disconnected human has to come back before the bot takes over (0 = immediately). */
  disconnectGraceMs: number;
  /** Which bot fills in. */
  fillBotKind: BotKind;
  /** 5-6 player rooms: build-only turns for everyone after each turn. Fixed once the game starts. Ignored for 3-4 players. */
  specialBuildPhase: boolean;
}

export type SeatConfig = 'open' | 'bot-easy' | 'bot-medium';
export type RoomStatus = 'lobby' | 'playing' | 'finished';

export type Ack<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

/** What every client may know about a seat. Never contains session tokens. */
export interface SeatView {
  index: number;
  playerId: PlayerId;
  name: string;
  kind: 'open' | 'human' | 'bot';
  botKind: BotKind | null;
  /** Account id for signed-in players (links to their profile); null for guests and bots. */
  userId: string | null;
  /** The account's rating when they sat down. */
  rating: number | null;
  connected: boolean;
  /** A bot is currently playing this (human) seat because the player disconnected. */
  botFilled: boolean;
}

export interface RoomView {
  code: string;
  status: RoomStatus;
  mode: BoardMode;
  seatCount: number;
  hostSeat: number;
  settings: RoomSettings;
  seats: SeatView[];
}

/** What the server is waiting on a human for. When the clock runs out the server acts for them. */
export type DeadlineKind = 'setupSettlement' | 'setupRoad' | 'trade';
export interface DeadlineView {
  kind: DeadlineKind;
  /** For a trade clock: which deal it belongs to (every open deal has its own). */
  tradeId?: number;
  /** The humans on the clock. */
  playerIds: PlayerId[];
  remainingMs: number;
  totalMs: number;
}

/** `game:state`: sent after every action (with the action's redacted log entry) and on resume/sync. */
export interface GameStatePayload {
  seq: number;
  view: PublicGameView;
  entry: ActionLogEntry | null;
  /** Present while a human is on the clock for a setup placement. */
  deadline: DeadlineView | null;
  /** One clock per open deal that is waiting on a human (offers and counter-offers alike). */
  tradeDeadlines: DeadlineView[];
}

export interface GameResults {
  winner: PlayerId | null;
  turns: number;
  scorecards: Scorecard[];
  mistakes: Record<PlayerId, Mistake[]>;
  /** Dice histogram and per-player counts. */
  stats: GameStats;
  /** One award per criterion. */
  awards: Award[];
  /** Lets the client redraw the board as it was at each mistake. */
  replay: ReplayData;
}

/** `game:over`: final scorecards and per-player mistake audits. */
export interface GameOverPayload extends GameResults {
  view: PublicGameView;
  /** Rating changes for this game; absent when nobody in it has an account. */
  ratings?: Record<PlayerId, RatingChange>;
  /** Id of the archived copy of this game, when it was saved. */
  gameId?: string;
}

// Client -> server events (all take an optional ack callback):
//   room:create        { name, seats: 3-6, seatConfig?: SeatConfig[] (for seats 2..n), settings?: Partial<RoomSettings> }
//   room:join          { code, name }
//   room:resume        { code, token }
//   room:configureSeat { seat, config: SeatConfig }                (host, lobby)
//   room:settings      { settings: Partial<RoomSettings> }         (host)
//   room:start         {}                                          (host, lobby)
//   room:leave         {}
//   game:action        { action }
//   game:legalMoves    {}
//   game:sync          {}
// Server -> client events: room:update, game:state, game:over, session:replaced
