// Axial / cube hex coordinates (pointy-top orientation) plus an integer lattice
// used to derive canonical, float-free vertex and edge ids.

export interface Axial {
  q: number;
  r: number;
}
export interface Cube {
  x: number;
  y: number;
  z: number;
}

export const axialToCube = ({ q, r }: Axial): Cube => ({ x: q, y: -q - r, z: r });
export const cubeToAxial = ({ x, z }: Cube): Axial => ({ q: x, r: z });

export const AXIAL_DIRECTIONS: readonly Axial[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export const axialAdd = (a: Axial, b: Axial): Axial => ({ q: a.q + b.q, r: a.r + b.r });
export const axialNeighbors = (h: Axial): Axial[] => AXIAL_DIRECTIONS.map((d) => axialAdd(h, d));

export function cubeDistance(a: Cube, b: Cube): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z));
}
export const hexDistance = (a: Axial, b: Axial): number => cubeDistance(axialToCube(a), axialToCube(b));

export const hexId = ({ q, r }: Axial): string => `h:${q},${r}`;

/**
 * Lattice coordinates: x in units of sqrt(3)/2 * size, y in units of size/2.
 * A pointy-top hex centre maps to (2q + r, 3r); its corners are integer offsets.
 */
export const hexCenterLattice = ({ q, r }: Axial): { x: number; y: number } => ({ x: 2 * q + r, y: 3 * r });

/** Corner offsets clockwise from the top corner. */
export const CORNER_OFFSETS: readonly [number, number][] = [
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 2],
  [-1, 1],
  [-1, -1],
];

export const vertexKey = (x: number, y: number): string => `v:${x},${y}`;
export const edgeKey = (a: string, b: string): string => (a < b ? `e:${a}|${b}` : `e:${b}|${a}`);

export function hexCorners(h: Axial): { x: number; y: number }[] {
  const c = hexCenterLattice(h);
  return CORNER_OFFSETS.map(([dx, dy]) => ({ x: c.x + dx, y: c.y + dy }));
}

/** Convert lattice coordinates to Cartesian (hex size = 1) for rendering. */
export const latticeToPixel = (x: number, y: number): { x: number; y: number } => ({
  x: (x * Math.sqrt(3)) / 2,
  y: y / 2,
});
