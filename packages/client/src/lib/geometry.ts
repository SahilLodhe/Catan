import type { Board, EdgeId, Hex, PortType, VertexId } from '@hex/shared';

/** Hex size: distance from a hex centre to a corner, in SVG units. */
export const S = 38;

export interface Pt {
  x: number;
  y: number;
}

/** Board lattice coordinates -> SVG pixels (pointy-top hexes). */
export const toPixel = (x: number, y: number): Pt => ({ x: (x * Math.sqrt(3) * S) / 2, y: (y * S) / 2 });

export interface HexLayout {
  hex: Hex;
  c: Pt;
  points: string;
}
export interface PortLayout {
  id: EdgeId;
  type: PortType;
  vertices: [VertexId, VertexId];
  badge: Pt;
  a: Pt;
  b: Pt;
}
export interface Layout {
  hexes: HexLayout[];
  vertex: Record<VertexId, Pt>;
  edge: Record<EdgeId, [Pt, Pt]>;
  ports: PortLayout[];
  viewBox: string;
}

export function buildLayout(board: Board): Layout {
  const vertex: Record<VertexId, Pt> = {};
  for (const v of Object.values(board.vertices)) vertex[v.id] = toPixel(v.x, v.y);
  const edge: Record<EdgeId, [Pt, Pt]> = {};
  for (const e of Object.values(board.edges)) edge[e.id] = [vertex[e.vertices[0]], vertex[e.vertices[1]]];

  const hexes: HexLayout[] = board.hexes.map((hex) => {
    const pts = hex.vertices.map((v) => vertex[v]);
    const c = { x: pts.reduce((s, p) => s + p.x, 0) / 6, y: pts.reduce((s, p) => s + p.y, 0) / 6 };
    return { hex, c, points: pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ') };
  });

  const centre = {
    x: hexes.reduce((s, h) => s + h.c.x, 0) / hexes.length,
    y: hexes.reduce((s, h) => s + h.c.y, 0) / hexes.length,
  };
  // Port badges sit just off the coast, pushed away from the board centre.
  const ports: PortLayout[] = board.ports.map((p) => {
    const a = vertex[p.vertices[0]];
    const b = vertex[p.vertices[1]];
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const d = { x: m.x - centre.x, y: m.y - centre.y };
    const len = Math.hypot(d.x, d.y) || 1;
    return { id: p.edge, type: p.type, vertices: p.vertices, a, b, badge: { x: m.x + (d.x / len) * S * 1.0, y: m.y + (d.y / len) * S * 1.0 } };
  });

  const xs = [...Object.values(vertex).map((p) => p.x), ...ports.map((p) => p.badge.x)];
  const ys = [...Object.values(vertex).map((p) => p.y), ...ports.map((p) => p.badge.y)];
  const pad = S * 0.8;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  return { hexes, vertex, edge, ports, viewBox: `${minX} ${minY} ${Math.max(...xs) + pad - minX} ${Math.max(...ys) + pad - minY}` };
}
