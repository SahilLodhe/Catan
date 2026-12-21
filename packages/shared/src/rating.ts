// Elo-style skill rating, tuned to feel like chess.com: everyone starts at 800, ratings move
// faster while you are new, and nobody drops below 100.
//
// A multiplayer game is scored as a set of head-to-head results: you "beat" everyone who
// finished below you and "lose to" everyone above. Each pairing uses the standard Elo expected
// score, and your change is the average over your opponents, so one game never moves you by
// more than K no matter how many seats there are.
import type { BotKind } from './bots';

export const START_RATING = 800;
export const MIN_RATING = 100;

/** Bots are rated opponents but never gain or lose rating themselves. */
export const BOT_RATING: Record<BotKind, number> = { easy: 600, medium: 1000 };

/** Learning-curve K: large while the rating is still settling, smaller once it has. */
export function kFactor(ratedGames: number): number {
  if (ratedGames < 10) return 40;
  if (ratedGames < 30) return 32;
  if (ratedGames < 100) return 24;
  return 16;
}

/** Probability-style expected score of `a` against `b` (0..1). */
export const expectedScore = (a: number, b: number): number => 1 / (1 + 10 ** ((b - a) / 400));

export interface Entrant {
  id: string;
  rating: number;
  /** Rated games played so far; picks K. */
  ratedGames: number;
  /** False for bots and guests: they count as opponents but their rating is not updated. */
  updates: boolean;
  won: boolean;
  /** Final victory points. */
  vp: number;
  /** Tie-break after VP (the 0-100 scorecard total). */
  score: number;
}

export interface RatingChange {
  before: number;
  after: number;
  delta: number;
  /** Whether this entrant's stored rating should actually change. */
  rated: boolean;
}

/** >0 when `a` finished ahead of `b`, <0 when behind, 0 for a dead heat. */
export function compareFinish(a: Entrant, b: Entrant): number {
  if (a.won !== b.won) return a.won ? 1 : -1;
  if (a.vp !== b.vp) return a.vp - b.vp;
  return Math.sign(a.score - b.score);
}

export function rateGame(entrants: Entrant[]): Record<string, RatingChange> {
  const out: Record<string, RatingChange> = {};
  const n = entrants.length;
  for (const me of entrants) {
    let delta = 0;
    if (me.updates && n > 1) {
      let sum = 0;
      for (const other of entrants) {
        if (other === me) continue;
        const c = compareFinish(me, other);
        sum += (c > 0 ? 1 : c < 0 ? 0 : 0.5) - expectedScore(me.rating, other.rating);
      }
      delta = Math.round((kFactor(me.ratedGames) * sum) / (n - 1));
    }
    const after = me.updates ? Math.max(MIN_RATING, me.rating + delta) : me.rating;
    out[me.id] = { before: me.rating, after, delta: after - me.rating, rated: me.updates };
  }
  return out;
}

/** chess.com-style named bands, so a number means something at a glance. */
export function ratingTier(rating: number): string {
  if (rating < 400) return 'Beginner';
  if (rating < 700) return 'Novice';
  if (rating < 1000) return 'Apprentice';
  if (rating < 1300) return 'Intermediate';
  if (rating < 1600) return 'Advanced';
  if (rating < 1900) return 'Expert';
  if (rating < 2200) return 'Master';
  return 'Grandmaster';
}
