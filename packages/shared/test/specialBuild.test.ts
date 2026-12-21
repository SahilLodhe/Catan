import { describe, expect, it } from 'vitest';
import { type GameState, activePlayerId, applyAction, createGame, getLegalMoves, vertexSatisfiesDistance } from '../src';
import { autoSetup, newGame, rollTotal, setHand, tweak } from './helpers';

const SBP_ALLOWED = new Set(['BUILD_ROAD', 'BUILD_SETTLEMENT', 'BUILD_CITY', 'END_SPECIAL_BUILD']);

function toSpecialBuild(n = 5): GameState {
  let s = autoSetup(newGame(n));
  s = rollTotal(s, 6);
  return applyAction(s, { type: 'END_TURN', playerId: 'p1' });
}

describe('special building phase (5-6 players)', () => {
  it('starts after END_TURN with every other player queued in seat order', () => {
    const s = toSpecialBuild(5);
    expect(s.phase).toBe('specialBuild');
    expect(s.specialBuild).toEqual({ queue: ['p2', 'p3', 'p4', 'p5'], index: 0 });
    expect(s.turn).toBe(1);
    expect(activePlayerId(s)).toBe('p2');
  });

  it('does not exist in 3-4 player games', () => {
    let s = autoSetup(newGame(4));
    s = rollTotal(s, 6);
    s = applyAction(s, { type: 'END_TURN', playerId: 'p1' });
    expect(s.phase).toBe('roll');
    expect(activePlayerId(s)).toBe('p2');
    expect(s.turn).toBe(2);
  });

  it('allows only building for the active SBP player: no trades, dev cards, or robber', () => {
    let s = toSpecialBuild(6);
    s = setHand(s, 'p2', { brick: 5, lumber: 5, wool: 5, grain: 5, ore: 5 });
    s = tweak(s, (d) => {
      d.players[1].devCards = [{ type: 'knight', boughtOnTurn: 0 }, { type: 'monopoly', boughtOnTurn: 0 }];
    });
    const moves = getLegalMoves(s, 'p2');
    expect(moves.length).toBeGreaterThan(1);
    expect(moves.every((a) => SBP_ALLOWED.has(a.type))).toBe(true);
    expect(moves.some((a) => a.type === 'BUILD_ROAD')).toBe(true);
    expect(moves.some((a) => a.type === 'BUILD_CITY')).toBe(true);

    for (const bad of [
      { type: 'BANK_TRADE', playerId: 'p2', give: 'ore', receive: 'wool' },
      { type: 'OFFER_TRADE', playerId: 'p2', give: { ore: 1 }, get: { wool: 1 } },
      { type: 'BUY_DEV_CARD', playerId: 'p2' },
      { type: 'PLAY_KNIGHT', playerId: 'p2' },
      { type: 'PLAY_MONOPOLY', playerId: 'p2', resource: 'ore' },
      { type: 'ROLL_DICE', playerId: 'p2' },
      { type: 'END_TURN', playerId: 'p2' },
    ]) {
      expect(() => applyAction(s, bad as never)).toThrow();
    }
    // Nobody else may act — including the player whose turn just ended.
    for (const pid of ['p1', 'p3', 'p4', 'p5', 'p6']) expect(getLegalMoves(s, pid)).toEqual([]);
    expect(() => applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: 'p3' })).toThrow(/not your special build turn/);
  });

  it('lets SBP players build roads, settlements and cities and pay for them', () => {
    let s = toSpecialBuild(5);
    s = setHand(s, 'p2', { brick: 4, lumber: 4, wool: 1, grain: 3, ore: 3 });
    // Extend a road to a vertex that satisfies the distance rule, then settle it.
    const road = getLegalMoves(s, 'p2').find(
      (a) => a.type === 'BUILD_ROAD' && s.board.edges[a.edge].vertices.some((v) => vertexSatisfiesDistance(s, v)),
    )!;
    s = applyAction(s, road);
    const settle = getLegalMoves(s, 'p2').find((a) => a.type === 'BUILD_SETTLEMENT')!;
    expect(settle).toBeDefined();
    s = applyAction(s, settle);
    const city = getLegalMoves(s, 'p2').find((a) => a.type === 'BUILD_CITY')!;
    s = applyAction(s, city);
    expect(s.players[1].resources).toEqual({ brick: 2, lumber: 2, wool: 0, grain: 0, ore: 0 });
    expect(s.phase).toBe('specialBuild');
    expect(s.actionLog.slice(-3).every((e) => e.turn === 1 && e.playerId === 'p2' && e.pre.phase === 'specialBuild')).toBe(true);
  });

  it('passes through the queue and then starts the next player turn', () => {
    let s = toSpecialBuild(5);
    for (const pid of ['p2', 'p3', 'p4']) {
      s = applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: pid });
      expect(s.phase).toBe('specialBuild');
    }
    s = applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: 'p5' });
    expect(s.phase).toBe('roll');
    expect(s.specialBuild).toBeNull();
    expect(s.turn).toBe(2);
    expect(activePlayerId(s)).toBe('p2');
    expect(s.devCardPlayedThisTurn).toBe(false);
  });

  it('a player reaching 10 VP during SBP only wins at the start of their own turn', () => {
    let s = toSpecialBuild(5);
    // p2: 2 settlements + 7 VP cards = 9; build one more settlement in SBP -> 10.
    s = tweak(s, (d) => {
      d.players[1].devCards = Array.from({ length: 7 }, () => ({ type: 'victoryPoint' as const, boughtOnTurn: 0 }));
    });
    s = setHand(s, 'p2', { brick: 2, lumber: 2, wool: 1, grain: 1 });
    const road = getLegalMoves(s, 'p2').find(
      (a) => a.type === 'BUILD_ROAD' && s.board.edges[a.edge].vertices.some((v) => vertexSatisfiesDistance(s, v)),
    )!;
    s = applyAction(s, road);
    s = applyAction(s, getLegalMoves(s, 'p2').find((a) => a.type === 'BUILD_SETTLEMENT')!);
    expect(s.phase).toBe('specialBuild');
    expect(s.winner).toBeNull();
    s = applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: 'p2' });
    for (const pid of ['p3', 'p4']) s = applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: pid });
    expect(s.winner).toBeNull();
    s = applyAction(s, { type: 'END_SPECIAL_BUILD', playerId: 'p5' });
    expect(s.winner).toBe('p2');
    expect(s.phase).toBe('gameOver');
    expect(getLegalMoves(s, 'p2')).toEqual([]);
  });
});

describe('special building phase is optional', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}` }));
  const afterTurn = (n: number, specialBuildPhase?: boolean): GameState => {
    let s = autoSetup(createGame({ players: ids(n), seed: 7, ...(specialBuildPhase === undefined ? {} : { specialBuildPhase }) }));
    s = rollTotal(s, 6);
    return applyAction(s, { type: 'END_TURN', playerId: 'p1' });
  };

  it('is on by default for 5-6 players, and can be chosen off or on', () => {
    expect(createGame({ players: ids(5), seed: 1 }).specialBuildEnabled).toBe(true);
    expect(createGame({ players: ids(5), seed: 1, specialBuildPhase: true }).specialBuildEnabled).toBe(true);
    expect(createGame({ players: ids(6), seed: 1, specialBuildPhase: false }).specialBuildEnabled).toBe(false);
  });

  it('with it off, a 5-6 player game goes straight to the next player\'s roll', () => {
    for (const n of [5, 6]) {
      const s = afterTurn(n, false);
      expect(s.mode).toBe('extended');
      expect(s.phase).toBe('roll');
      expect(s.specialBuild).toBeNull();
      expect(activePlayerId(s)).toBe('p2');
      expect(getLegalMoves(s, 'p2').map((a) => a.type)).toEqual(['ROLL_DICE']);
    }
  });

  it('with it on, the same turn end opens the phase', () => {
    const s = afterTurn(5, true);
    expect(s.phase).toBe('specialBuild');
    expect(s.specialBuild!.queue).toEqual(['p2', 'p3', 'p4', 'p5']);
  });

  it('never applies to 3-4 player games, whatever the option says', () => {
    expect(createGame({ players: ids(4), seed: 1, specialBuildPhase: true }).specialBuildEnabled).toBe(false);
    const s = afterTurn(4, true);
    expect(s.phase).toBe('roll');
    expect(s.specialBuild).toBeNull();
  });
});
