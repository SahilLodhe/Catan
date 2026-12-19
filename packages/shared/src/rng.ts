// mulberry32: tiny, fast, deterministic 32-bit PRNG. State is a single uint32 so
// it lives directly in GameState and keeps applyAction pure.

export function nextRandom(seed: number): { value: number; seed: number } {
  const s = (seed + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { value, seed: s };
}

/** Stateful wrapper used while building/mutating a draft. */
export class Rng {
  constructor(public seed: number) {
    this.seed = seed >>> 0;
  }
  next(): number {
    const { value, seed } = nextRandom(this.seed);
    this.seed = seed;
    return value;
  }
  int(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }
  shuffle<T>(arr: T[]): T[] {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}
