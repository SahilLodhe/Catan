import { describe, expect, it } from 'vitest';
import { MODE_CONFIG, axialToCube, boardShape, cubeToAxial, generateBoard, hexDistance } from '../src';

describe('hex coordinates', () => {
  it('round-trips axial <-> cube with x+y+z = 0', () => {
    for (const h of boardShape('extended')) {
      const c = axialToCube(h);
      expect(c.x + c.y + c.z).toBe(0);
      expect(cubeToAxial(c)).toEqual(h);
    }
  });
  it('computes hex distance', () => {
    expect(hexDistance({ q: 0, r: 0 }, { q: 2, r: -1 })).toBe(2);
    expect(hexDistance({ q: -2, r: 2 }, { q: 2, r: -2 })).toBe(4);
  });
});

describe.each([
  ['standard', 19, 54, 72, 9],
  ['extended', 30, 80, 109, 11],
] as const)('%s board', (mode, hexes, vertices, edges, ports) => {
  const { board } = generateBoard(mode, 123);
  const cfg = MODE_CONFIG[mode];

  it('has the right topology', () => {
    expect(board.hexes).toHaveLength(hexes);
    expect(Object.keys(board.vertices)).toHaveLength(vertices);
    expect(Object.keys(board.edges)).toHaveLength(edges);
    for (const v of Object.values(board.vertices)) {
      expect(v.neighbors.length).toBeGreaterThanOrEqual(2);
      expect(v.neighbors.length).toBeLessThanOrEqual(3);
    }
  });

  it('places terrain, tokens and one robber-desert correctly', () => {
    const tally: Record<string, number> = {};
    for (const h of board.hexes) tally[h.terrain] = (tally[h.terrain] ?? 0) + 1;
    expect(tally).toEqual(cfg.terrain);
    const tokens = board.hexes.filter((h) => h.token !== null).map((h) => h.token!).sort((a, b) => a - b);
    expect(tokens).toEqual([...cfg.tokens].sort((a, b) => a - b));
    expect(board.hexes.filter((h) => h.terrain === 'desert').every((h) => h.token === null)).toBe(true);
  });

  it('places ports on distinct coastal edges with no shared vertices', () => {
    expect(board.ports).toHaveLength(ports);
    const seen = new Set<string>();
    for (const p of board.ports) {
      expect(board.edges[p.edge].hexes).toHaveLength(1);
      for (const v of p.vertices) {
        expect(seen.has(v)).toBe(false);
        seen.add(v);
        expect(board.vertices[v].port).toBe(p.type);
      }
    }
  });

  it('is deterministic per seed', () => {
    expect(generateBoard(mode, 123).board).toEqual(board);
    expect(generateBoard(mode, 124).board.hexes.map((h) => h.terrain)).not.toEqual(board.hexes.map((h) => h.terrain));
  });
});
