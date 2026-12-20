// Wire types shared by the server and (later) the client.
import type { BotKind } from './bots';
import type { BoardMode, PlayerId } from './types';
import type { ActionLogEntry } from './types';
import type { Mistake } from './mistakes';
import type { PublicGameView } from './redact';
import type { Scorecard } from './scorecards';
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
  /** Present while a human is on the clock (setup placement or a trade response). */
  deadline: DeadlineView | null;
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
