import { describe, expect, it } from 'vitest';
import {
  analyzeMistakes,
  boardBefore,
  buildAwards,
  buildReplay,
  buildStats,
  createBot,
  createGame,
  generateScorecards,
  playGame,
} from '../src';

function finished(n = 3, seed = 31) {
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  const bots = Object.fromEntries(ids.map((id, i) => [id, createBot(i === 0 ? 'medium' : 'easy', i + 7)]));
  const s = playGame(createGame({ players: ids.map((id) => ({ id, name: id })), seed }), bots);
  const scorecards = generateScorecards(s);
  const mistakes = Object.fromEntries(ids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
  return { s, ids, scorecards, mistakes };
}

describe('replay', () => {
  it('rebuilds the board before any action, matching the final state at the end', () => {
    const { s } = finished();
    const replay = buildReplay(s);
    const end = boardBefore(replay, s.actionLog.length + 1);
    expect(end.roads).toEqual(s.roads);
    expect(end.buildings).toEqual(s.buildings);
    expect(end.robberHex).toBe(s.robberHex);
    const start = boardBefore(replay, 0);
    expect(Object.keys(start.buildings)).toHaveLength(0);
    expect(Object.keys(start.roads)).toHaveLength(0);
  });

  it('shows the board as it stood at an audited moment, with the offending move not yet made', () => {
    const { s } = finished();
    const replay = buildReplay(s);
    const mid = s.actionLog.find((e) => e.action.type === 'BUILD_CITY' || e.action.type === 'BUILD_SETTLEMENT')!;
    const before = boardBefore(replay, mid.seq);
    const target = (mid.action as { vertex: string }).vertex;
    const wasThere = before.buildings[target];
    if (mid.action.type === 'BUILD_SETTLEMENT') expect(wasThere).toBeUndefined();
    else expect(wasThere?.type).toBe('settlement');
    expect(boardBefore(replay, mid.seq + 1).buildings[target]?.owner).toBe(mid.playerId);
  });

  it('keeps the pre-action context only for the audited entries', () => {
    const { s, mistakes } = finished();
    const seqs = Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq));
    const replay = buildReplay(s, seqs);
    expect(Object.keys(replay.contexts).map(Number).sort((a, b) => a - b)).toEqual([...new Set(seqs)].sort((a, b) => a - b));
    for (const seq of seqs) expect(replay.contexts[seq].hands).toBeDefined();
  });
});

describe('stats', () => {
  it('counts every roll by total and sums to the number of rolls', () => {
    const { s, scorecards, mistakes } = finished();
    const stats = buildStats(s, scorecards, mistakes);
    const rolled = s.actionLog.filter((e) => e.action.type === 'ROLL_DICE').length;
    expect(stats.rolls).toBe(rolled);
    expect(stats.diceCounts.reduce((a, b) => a + b, 0)).toBe(rolled);
    expect(stats.diceCounts[0] + stats.diceCounts[1]).toBe(0);
    expect(stats.diceExpected[7]).toBeCloseTo(rolled / 6, 0);
    expect(stats.players.map((p) => p.sevensRolled).reduce((a, b) => a + b, 0)).toBe(stats.diceCounts[7]);
    expect(stats.players).toHaveLength(3);
  });
});

describe('awards', () => {
  it('gives each criterion to one player who actually leads it', () => {
    const { s, scorecards, mistakes } = finished();
    const stats = buildStats(s, scorecards, mistakes);
    const awards = buildAwards(scorecards, stats);
    expect(awards.length).toBeGreaterThanOrEqual(5);
    expect(new Set(awards.map((a) => a.id)).size).toBe(awards.length);
    const opening = awards.find((a) => a.id === 'opening')!;
    const top = Math.max(...scorecards.map((c) => c.components.openingPlacement));
    expect(scorecards.find((c) => c.playerId === opening.playerId)!.components.openingPlacement).toBe(top);
    const clean = awards.find((a) => a.id === 'clean')!;
    expect(stats.players.find((p) => p.playerId === clean.playerId)!.mistakes).toBe(Math.min(...stats.players.map((p) => p.mistakes)));
    for (const a of awards) expect(a.detail).not.toMatch(/NaN|undefined/);
  });

  it('omits awards nobody earned and handles an empty result', () => {
    expect(buildAwards([], { rolls: 0, diceCounts: [], diceExpected: [], players: [] })).toEqual([]);
    const { s, scorecards, mistakes } = finished();
    const stats = buildStats(s, scorecards, mistakes);
    const noKnights = { ...stats, players: stats.players.map((p) => ({ ...p, knightsPlayed: 0 })) };
    expect(buildAwards(scorecards, noKnights).some((a) => a.id === 'knight')).toBe(false);
  });
});
