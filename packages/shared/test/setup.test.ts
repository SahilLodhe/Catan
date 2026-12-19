import { describe, expect, it } from 'vitest';
import { IllegalActionError, activePlayerId, applyAction, getLegalMoves, totalResources } from '../src';
import { autoSetup, deepFreeze, newGame } from './helpers';

describe('setup draft', () => {
  it('runs in snake order 1..n n..1', () => {
    let s = newGame(4);
    const order: string[] = [];
    while (s.phase === 'setup') {
      const pid = activePlayerId(s)!;
      if (s.setup!.step === 'settlement') order.push(pid);
      s = applyAction(s, getLegalMoves(s, pid)[0]);
    }
    expect(order).toEqual(['p1', 'p2', 'p3', 'p4', 'p4', 'p3', 'p2', 'p1']);
    expect(s.phase).toBe('roll');
    expect(s.turn).toBe(1);
    expect(activePlayerId(s)).toBe('p1');
  });

  it('only the active player has moves; all 54 vertices are open initially', () => {
    const s = newGame(3);
    expect(getLegalMoves(s, 'p1')).toHaveLength(54);
    expect(getLegalMoves(s, 'p1').every((a) => a.type === 'PLACE_SETTLEMENT')).toBe(true);
    expect(getLegalMoves(s, 'p2')).toEqual([]);
    expect(getLegalMoves(s, 'nobody')).toEqual([]);
  });

  it('enforces the distance rule and road-adjacent-to-new-settlement', () => {
    let s = newGame(3);
    const v = Object.values(s.board.vertices).find((x) => x.neighbors.length === 3)!;
    s = applyAction(s, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex: v.id });
    const roads = getLegalMoves(s, 'p1');
    expect(roads.map((a) => (a as { edge: string }).edge).sort()).toEqual([...v.edges].sort());
    const farEdge = Object.keys(s.board.edges).find((e) => !v.edges.includes(e))!;
    expect(() => applyAction(s, { type: 'PLACE_ROAD', playerId: 'p1', edge: farEdge })).toThrow(IllegalActionError);
    s = applyAction(s, { type: 'PLACE_ROAD', playerId: 'p1', edge: v.edges[0] });
    const blocked = new Set([v.id, ...v.neighbors]);
    const p2 = getLegalMoves(s, 'p2').map((a) => (a as { vertex: string }).vertex);
    expect(p2).toHaveLength(54 - blocked.size);
    for (const b of blocked) {
      expect(() => applyAction(s, { type: 'PLACE_SETTLEMENT', playerId: 'p2', vertex: b })).toThrow(/distance/);
    }
  });

  it('grants starting resources only for the second settlement', () => {
    const s = autoSetup(newGame(3));
    for (const p of s.players) {
      const second = s.actionLog.filter((e) => e.playerId === p.id && e.action.type === 'PLACE_SETTLEMENT')[1];
      const v = (second.action as { vertex: string }).vertex;
      const producing = s.board.vertices[v].hexes.filter((h) => s.board.hexById[h].terrain !== 'desert').length;
      expect(totalResources(p.resources)).toBe(producing);
      expect(p.settlementsLeft).toBe(3);
      expect(p.roadsLeft).toBe(13);
    }
    // Resource conservation.
    const held = s.players.reduce((n, p) => n + totalResources(p.resources), 0);
    expect(held + totalResources(s.bank)).toBe(19 * 5);
  });

  it('applyAction is pure: frozen input is untouched and logs are appended', () => {
    const s0 = deepFreeze(newGame(3));
    const a = getLegalMoves(s0, 'p1')[0];
    const s1 = applyAction(s0, a);
    expect(s0.buildings).toEqual({});
    expect(s0.actionLog).toHaveLength(0);
    expect(s1.actionLog).toHaveLength(1);
    expect(s1.actionLog[0]).toMatchObject({ seq: 0, turn: 0, playerId: 'p1', action: a });
    expect(s1.actionLog[0].pre.victoryPoints.p1.total).toBe(0);
    expect(s1.actionLog[0].post.victoryPoints.p1.total).toBe(1);
    const s2 = applyAction(s1, getLegalMoves(s1, 'p1')[0]);
    expect(s2.actionLog[0]).toBe(s1.actionLog[0]); // structurally shared, append-only
    expect(s2.actionLog[1].seq).toBe(1);
  });

  it('fails closed on malformed actions', () => {
    const s = newGame(3);
    for (const bad of [null, {}, { type: 'NOPE', playerId: 'p1' }, { type: 'PLACE_SETTLEMENT', playerId: 'p1', vertex: 'v:999,999' }, { type: 'ROLL_DICE', playerId: 'p1' }]) {
      expect(() => applyAction(s, bad as never)).toThrow(IllegalActionError);
    }
  });
});
