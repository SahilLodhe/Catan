// Account, profile, friends and archive types shared by the server API and the client.
import type { Board, BoardMode, PlayerId } from './types';
import type { GameOverPayload } from './protocol';
import type { ScoreComponents } from './scorecards';
import type { RatingChange } from './rating';

/** What anyone may see about a player. Never includes an email address. */
export interface PublicUser {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  rating: number;
  peakRating: number;
  ratedGames: number;
  joinedAt: number;
  online: boolean;
}

/** The signed-in user's own record. */
export interface SelfUser extends PublicUser {
  email: string;
  /** Share this so friends can find you. */
  friendCode: string;
}

export interface SessionInfo {
  user: SelfUser | null;
  /** Which sign-in methods the server offers. */
  providers: { google: boolean; dev: boolean };
}

export type FriendStatus = 'friend' | 'incoming' | 'outgoing';
export interface FriendEntry {
  user: PublicUser;
  status: FriendStatus;
  since: number;
}

export interface GameSummary {
  id: string;
  roomCode: string;
  mode: BoardMode;
  playedAt: number;
  turns: number;
  players: number;
  /** This user's result in the game. */
  place: number;
  won: boolean;
  finalVP: number;
  score: number;
  mistakes: number;
  rated: boolean;
  ratingBefore: number | null;
  ratingAfter: number | null;
  ratingDelta: number | null;
  winnerName: string | null;
}

export interface StatsSummary {
  games: number;
  wins: number;
  winRate: number;
  avgPlace: number;
  avgScore: number;
  bestScore: number;
  avgVP: number;
  avgMistakes: number;
  /** Average of each scorecard component. */
  components: ScoreComponents;
  /** Mean of (actual dice income - expected) per game: positive means the dice were kind. */
  diceLuck: number;
  byMode: Record<BoardMode, { games: number; wins: number }>;
  /** Mistakes per type over all games. */
  mistakeTypes: Record<string, number>;
}

export interface RatingPoint {
  gameId: string;
  at: number;
  rating: number;
  delta: number;
}

export interface Dashboard {
  user: SelfUser;
  stats: StatsSummary;
  /** Oldest first. */
  ratingHistory: RatingPoint[];
  recent: GameSummary[];
  friends: { friends: number; incoming: number; onlineNow: PublicUser[] };
}

export interface Profile {
  user: PublicUser;
  stats: StatsSummary;
  ratingHistory: RatingPoint[];
  recent: GameSummary[];
  /** The viewer's relationship to this user, if signed in. */
  relation: FriendStatus | 'self' | 'none';
}

export interface ArchivePage {
  games: GameSummary[];
  total: number;
}

/** Added to the game-over payload for signed-in players. */
export type RatingResults = Record<PlayerId, RatingChange>;

/** A finished game exactly as its players saw the results, kept so it can be reopened later. */
export interface ArchivedGame {
  id: string;
  roomCode: string;
  mode: BoardMode;
  playedAt: number;
  over: GameOverPayload;
  board: Board;
  /** Seat -> account id (null for bots and guests), so the client can link to profiles. */
  accounts: Record<PlayerId, string | null>;
}
