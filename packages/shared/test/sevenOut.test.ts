import { describe, expect, it } from 'vitest';
import { applyAction, getLegalMoves, totalResources } from '../src';
import { autoSetup, newGame, rollTotal, setHand, tweak } from './helpers';

const conserved = (s: ReturnType<typeof newGame>): number =>
  s.players.reduce((n, p) => n + totalResources(p.resources), 0) + totalResources(s.bank);

describe('rolling a 7', () => {
  const base = () => {
    let s = autoSetup(newGame(4));
    s = setHand(s, 'p1', { brick: 3, lumber: 3, ore: 3 }); // 9 -> discard 4
    s = setHand(s, 'p2', { wool: 8 }); // 8 -> discard 4
    s = setHand(s, 'p3', { grain: 7 }); // 7 -> safe
    s = setHand(s, 'p4', {});
    return s;
  };

  it('requires floor(n/2) discards from every player holding more than 7', () => {
    const s = rollTotal(base(), 7);
    expect(s.phase).toBe('discard');
    expect(s.pendingDiscards).toEqual({ p1: 4, p2: 4 });
    expect(getLegalMoves(s, 'p3')).toEqual([]);
    expect(getLegalMoves(s, 'p4')).toEqual([]);
    const p1Moves = getLegalMoves(s, 'p1');
    expect(p1Moves.length).toBeGreaterThan(0);
    expect(p1Moves.every((a) => a.type === 'DISCARD' && totalResources(a.resources) === 4)).toBe(true);
    // p2 has only wool: exactly one way to discard.
    expect(getLegalMoves(s, 'p2')).toEqual([{ type: 'DISCARD', playerId: 'p2', resources: { brick: 0, lumber: 0, wool: 4, grain: 0, ore: 0 } }]);
  });

  it('rejects wrong discard counts, unowned cards, and premature robber moves', () => {
    const s = rollTotal(base(), 7);
    const hex = s.board.hexes.find((h) => h.id !== s.robberHex)!.id;
    expect(() => applyAction(s, { type: 'MOVE_ROBBER', playerId: 'p1', hex })).toThrow(/robber phase/);
    expect(() => applyAction(s, { type: 'DISCARD', playerId: 'p1', resources: { brick: 3, lumber: 0, wool: 0, grain: 0, ore: 0 } })).toThrow(/exactly 4/);
    expect(() => applyAction(s, { type: 'DISCARD', playerId: 'p1', resources: { brick: 0, lumber: 0, wool: 4, grain: 0, ore: 0 } })).toThrow(/insufficient/);
    expect(() => applyAction(s, { type: 'DISCARD', playerId: 'p3', resources: { brick: 0, lumber: 0, wool: 0, grain: 3, ore: 0 } })).toThrow(/do not need/);
    expect(() => applyAction(s, { type: 'DISCARD', playerId: 'p1', resources: { brick: -1, lumber: 5, wool: 0, grain: 0, ore: 0 } })).toThrow(/malformed/);
  });

  it('moves to robber placement after all discards, then steal, then main', () => {
    let s = rollTotal(base(), 7);
    const total = conserved(s);
    s = applyAction(s, { type: 'DISCARD', playerId: 'p2', resources: { brick: 0, lumber: 0, wool: 4, grain: 0, ore: 0 } });
    expect(s.phase).toBe('discard');
    s = applyAction(s, { type: 'DISCARD', playerId: 'p1', resources: { brick: 2, lumber: 1, wool: 0, grain: 0, ore: 1 } });
    expect(s.phase).toBe('robber');
    expect(totalResources(s.players[0].resources)).toBe(5);
    expect(totalResources(s.players[1].resources)).toBe(4);
    expect(conserved(s)).toBe(total);

    // Robber cannot stay put.
    expect(getLegalMoves(s, 'p1').some((a) => a.type === 'MOVE_ROBBER' && a.hex === s.robberHex)).toBe(false);
    // Target a hex touching p2's settlement.
    const p2Vertex = Object.keys(s.buildings).find((v) => s.buildings[v].owner === 'p2')!;
    const hex = s.board.vertices[p2Vertex].hexes.find((h) => h !== s.robberHex)!;
    s = applyAction(s, { type: 'MOVE_ROBBER', playerId: 'p1', hex });
    expect(s.phase).toBe('steal');
    expect(s.stealCandidates).toContain('p2');
    expect(s.stealCandidates).not.toContain('p1');
    s = applyAction(s, { type: 'STEAL', playerId: 'p1', victim: 'p2' });
    expect(s.phase).toBe('main');
    expect(totalResources(s.players[0].resources)).toBe(6);
    expect(totalResources(s.players[1].resources)).toBe(3);
    const log = s.actionLog[s.actionLog.length - 1];
    expect(log.events.find((e) => e.type === 'STOLE_DETAIL')?.visibleTo).toEqual(['p1', 'p2']);
  });

  it('skips discards entirely when nobody exceeds 7 cards', () => {
    let s = autoSetup(newGame(3));
    for (const p of ['p1', 'p2', 'p3']) s = setHand(s, p, { ore: 7 });
    s = rollTotal(s, 7);
    expect(s.phase).toBe('robber');
    expect(s.pendingDiscards).toEqual({});
  });

  it('robber blocks production on its hex', () => {
    let s = autoSetup(newGame(3));
    const v = Object.keys(s.buildings).find((x) => s.buildings[x].owner === 'p1')!;
    const hex = s.board.vertices[v].hexes.map((h) => s.board.hexById[h]).find((h) => h.token !== null)!;
    s = tweak(s, (d) => (d.robberHex = hex.id));
    const before = s.players[0].resources[hex.terrain as 'ore'];
    const after = rollTotal(s, hex.token!);
    const prod = after.actionLog[after.actionLog.length - 1].events.find((e) => e.type === 'PRODUCTION')!;
    // p1 may still collect from another hex with the same number, but never from the robbed one.
    const otherSame = s.board.vertices[v].hexes.filter((h) => h !== hex.id && s.board.hexById[h].token === hex.token && s.board.hexById[h].terrain === hex.terrain);
    if (otherSame.length === 0) expect(after.players[0].resources[hex.terrain as 'ore']).toBe(before);
    expect(prod).toBeDefined();
  });
});
