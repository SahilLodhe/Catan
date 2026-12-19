import { MODE_CONFIG } from './constants';
import { type Axial, axialNeighbors, edgeKey, hexCorners, hexId, vertexKey } from './hex';
import { Rng } from './rng';
import type { Board, BoardMode, Edge, Hex, Port, PortType, Terrain, Vertex } from './types';

/**
 * Hex coordinates for each board mode.
 * standard: rows 3-4-5-4-3 (19 hexes). extended: rows 3-4-5-6-5-4-3 (30 hexes).
 */
export function boardShape(mode: BoardMode): Axial[] {
  const rows = mode === 'standard' ? 2 : 3;
  const maxWidth = mode === 'standard' ? 5 : 6;
  // Centre column in lattice-x; chosen so (x - r) is always even, i.e. q is an integer.
  const cx = mode === 'standard' ? 0 : 1;
  const out: Axial[] = [];
  for (let r = -rows; r <= rows; r++) {
    const w = maxWidth - Math.abs(r);
    for (let x = cx - (w - 1); x <= cx + (w - 1); x += 2) {
      out.push({ q: (x - r) / 2, r });
    }
  }
  return out;
}

interface Topology {
  hexes: Hex[];
  vertices: Record<string, Vertex>;
  edges: Record<string, Edge>;
}

/** Build the vertex/edge graph for a set of hex coordinates (terrain filled in later). */
export function buildTopology(coords: Axial[]): Topology {
  const vertices: Record<string, Vertex> = {};
  const edges: Record<string, Edge> = {};
  const hexes: Hex[] = [];

  for (const c of coords) {
    const hid = hexId(c);
    const corners = hexCorners(c);
    const vids = corners.map(({ x, y }) => {
      const id = vertexKey(x, y);
      if (!vertices[id]) vertices[id] = { id, x, y, hexes: [], neighbors: [], edges: [], port: null };
      vertices[id].hexes.push(hid);
      return id;
    });
    const eids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const a = vids[i];
      const b = vids[(i + 1) % 6];
      const id = edgeKey(a, b);
      if (!edges[id]) {
        const pair = (a < b ? [a, b] : [b, a]) as [string, string];
        edges[id] = { id, vertices: pair, hexes: [] };
        vertices[a].edges.push(id);
        vertices[b].edges.push(id);
        vertices[a].neighbors.push(b);
        vertices[b].neighbors.push(a);
      }
      edges[id].hexes.push(hid);
      eids.push(id);
    }
    hexes.push({ id: hid, q: c.q, r: c.r, terrain: 'desert', token: null, vertices: vids, edges: eids });
  }
  return { hexes, vertices, edges };
}

/** Coastal edges (touching exactly one land hex), sorted by angle around the board centroid. */
export function coastalEdges(topo: Topology): Edge[] {
  const vs = Object.values(topo.vertices);
  const cx = vs.reduce((s, v) => s + v.x, 0) / vs.length;
  const cy = vs.reduce((s, v) => s + v.y, 0) / vs.length;
  const angle = (e: Edge): number => {
    const [a, b] = e.vertices.map((id) => topo.vertices[id]);
    const mx = ((a.x + b.x) / 2 - cx) * Math.sqrt(3);
    const my = (a.y + b.y) / 2 - cy;
    return Math.atan2(my, mx);
  };
  return Object.values(topo.edges)
    .filter((e) => e.hexes.length === 1)
    .map((e) => ({ e, a: angle(e) }))
    .sort((p, q) => p.a - q.a)
    .map((p) => p.e);
}

function expand<K extends string>(counts: Record<K, number>): K[] {
  const out: K[] = [];
  for (const k of Object.keys(counts) as K[]) for (let i = 0; i < counts[k]; i++) out.push(k);
  return out;
}

function hasAdjacentRedNumbers(hexes: Hex[]): boolean {
  const byId = new Map(hexes.map((h) => [h.id, h]));
  for (const h of hexes) {
    if (h.token !== 6 && h.token !== 8) continue;
    for (const n of axialNeighbors(h)) {
      const t = byId.get(hexId(n))?.token;
      if (t === 6 || t === 8) return true;
    }
  }
  return false;
}

export interface GeneratedBoard {
  board: Board;
  robberHex: string;
  seed: number;
}

/**
 * Generate a randomized board for the given mode. Deterministic in `seed`.
 * Re-rolls number placement (bounded) to avoid adjacent 6/8 tokens.
 */
export function generateBoard(mode: BoardMode, seed: number): GeneratedBoard {
  const cfg = MODE_CONFIG[mode];
  const rng = new Rng(seed);
  const topo = buildTopology(boardShape(mode));

  const terrainBag = expand(cfg.terrain) as Terrain[];
  if (terrainBag.length !== topo.hexes.length) throw new Error('terrain count mismatch');

  let attempts = 0;
  for (;;) {
    attempts++;
    const terrain = rng.shuffle(terrainBag);
    const tokens = rng.shuffle(cfg.tokens);
    let ti = 0;
    topo.hexes.forEach((h, i) => {
      h.terrain = terrain[i];
      h.token = terrain[i] === 'desert' ? null : tokens[ti++];
    });
    if (!hasAdjacentRedNumbers(topo.hexes) || attempts >= 500) break;
  }

  // Ports: spread evenly around the coast; spacing >= 3 coastal edges guarantees
  // no two ports share a vertex.
  const coast = coastalEdges(topo);
  const portTypes = rng.shuffle(expand(cfg.ports) as PortType[]);
  const step = coast.length / portTypes.length;
  const offset = rng.int(Math.max(1, Math.floor(step)));
  const ports: Port[] = portTypes.map((type, i) => {
    const edge = coast[(Math.floor(i * step) + offset) % coast.length];
    for (const v of edge.vertices) topo.vertices[v].port = type;
    return { type, edge: edge.id, vertices: edge.vertices };
  });

  const board: Board = {
    mode,
    hexes: topo.hexes,
    hexById: Object.fromEntries(topo.hexes.map((h) => [h.id, h])),
    vertices: topo.vertices,
    edges: topo.edges,
    ports,
  };
  const robberHex = topo.hexes.find((h) => h.terrain === 'desert')!.id;
  return { board, robberHex, seed: rng.seed };
}
