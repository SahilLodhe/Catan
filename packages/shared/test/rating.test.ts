import { describe, expect, it } from 'vitest';
import { BOT_RATING, type Entrant, MIN_RATING, START_RATING, expectedScore, kFactor, rateGame, ratingTier } from '../src';

const e = (id: string, o: Partial<Entrant> = {}): Entrant => ({ id, rating: START_RATING, ratedGames: 0, updates: true, won: false, vp: 5, score: 50, ...o });

describe('rating', () => {
  it('starts at 800 and expects an even match between equals', () => {
    expect(START_RATING).toBe(800);
    expect(expectedScore(800, 800)).toBe(0.5);
    expect(expectedScore(1200, 800)).toBeCloseTo(0.909, 2); // 400 points = about 10-to-1 on
    expect(expectedScore(800, 1200)).toBeCloseTo(0.091, 2);
  });

  it('moves winners up and losers down by the same amount between equals', () => {
    const r = rateGame([e('a', { won: true, vp: 10 }), e('b')]);
    expect(r.a.delta).toBe(20); // K=40, +0.5
    expect(r.b.delta).toBe(-20);
    expect(r.a.after).toBe(820);
  });

  it('never moves a player by more than K, however many seats there are', () => {
    const six = [e('a', { won: true, vp: 10 }), ...['b', 'c', 'd', 'e', 'f'].map((id) => e(id))];
    const r = rateGame(six);
    expect(r.a.delta).toBeGreaterThan(0);
    expect(r.a.delta).toBeLessThanOrEqual(40);
    expect(Math.abs(r.f.delta)).toBeLessThanOrEqual(40);
  });

  it('rewards an upset more than a favourite win', () => {
    const upset = rateGame([e('low', { rating: 600, won: true, vp: 10 }), e('high', { rating: 1400 })]);
    const expected = rateGame([e('high', { rating: 1400, won: true, vp: 10 }), e('low', { rating: 600 })]);
    expect(upset.low.delta).toBeGreaterThan(expected.high.delta);
    expect(upset.low.delta).toBeGreaterThan(30);
  });

  it('orders by win, then VP, then score, and treats identical finishes as a draw', () => {
    const r = rateGame([e('w', { won: true, vp: 10 }), e('second', { vp: 8 }), e('third', { vp: 6 })]);
    expect(r.w.delta).toBeGreaterThan(r.second.delta);
    expect(r.second.delta).toBeGreaterThan(r.third.delta);
    const tieBreak = rateGame([e('x', { vp: 6, score: 70 }), e('y', { vp: 6, score: 40 })]);
    expect(tieBreak.x.delta).toBeGreaterThan(0);
    const dead = rateGame([e('x', { vp: 6, score: 50 }), e('y', { vp: 6, score: 50 })]);
    expect(dead.x.delta).toBe(0);
    expect(dead.y.delta).toBe(0);
  });

  it('rates against bots without changing them, and leaves guests unrated', () => {
    const r = rateGame([e('me', { won: true, vp: 10 }), e('bot', { rating: BOT_RATING.medium, updates: false }), e('guest', { updates: false })]);
    expect(r.me.rated).toBe(true);
    expect(r.me.delta).toBeGreaterThan(0);
    expect(r.bot).toMatchObject({ rated: false, delta: 0, before: 1000, after: 1000 });
    expect(r.guest.delta).toBe(0);
    // beating a stronger bot is worth more than beating a weaker one
    const weaker = rateGame([e('me', { won: true, vp: 10 }), e('bot', { rating: BOT_RATING.easy, updates: false })]);
    const stronger = rateGame([e('me', { won: true, vp: 10 }), e('bot', { rating: BOT_RATING.medium, updates: false })]);
    expect(stronger.me.delta).toBeGreaterThan(weaker.me.delta);
  });

  it('settles down with experience and never drops below 100', () => {
    expect([0, 10, 30, 100].map(kFactor)).toEqual([40, 32, 24, 16]);
    expect(kFactor(9)).toBe(40);
    const r = rateGame([e('a', { rating: 110, ratedGames: 3 }), e('b', { rating: 110, won: true, vp: 10 })]);
    expect(r.a.after).toBe(MIN_RATING); // would be 90 without the floor
    expect(r.a.delta).toBe(MIN_RATING - 110);
    // an expected loss to a much stronger player costs almost nothing
    expect(rateGame([e('a', { rating: 150 }), e('b', { rating: 1500, won: true, vp: 10 })]).a.delta).toBeGreaterThan(-3);
  });

  it('does nothing for a lone entrant', () => {
    expect(rateGame([e('solo', { won: true })]).solo.delta).toBe(0);
  });

  it('names bands', () => {
    expect([100, 800, 1200, 2300].map(ratingTier)).toEqual(['Beginner', 'Apprentice', 'Intermediate', 'Grandmaster']);
  });
});
