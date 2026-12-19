import { RESOURCES } from './constants';
import type { Resource, ResourceCounts } from './types';

export const emptyResources = (): ResourceCounts => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });

export function resourcesOf(partial: Partial<ResourceCounts>): ResourceCounts {
  const out = emptyResources();
  for (const r of RESOURCES) out[r] = partial[r] ?? 0;
  return out;
}

export const totalResources = (rc: Partial<ResourceCounts>): number =>
  RESOURCES.reduce((sum, r) => sum + (rc[r] ?? 0), 0);

export function hasResources(have: ResourceCounts, need: Partial<ResourceCounts>): boolean {
  return RESOURCES.every((r) => have[r] >= (need[r] ?? 0));
}

export function isResource(x: unknown): x is Resource {
  return typeof x === 'string' && (RESOURCES as readonly string[]).includes(x);
}

/**
 * Strictly parse untrusted resource counts: must be a plain object whose keys are
 * all resources and whose values are non-negative safe integers. Returns null otherwise.
 */
export function parseResourceCounts(x: unknown): ResourceCounts | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return null;
  const out = emptyResources();
  for (const [k, v] of Object.entries(x)) {
    if (!isResource(k)) return null;
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) return null;
    out[k] = v;
  }
  return out;
}

/** Mutating transfer helpers (used only on draft state inside applyAction). */
export function addInto(target: ResourceCounts, delta: Partial<ResourceCounts>, sign = 1): void {
  for (const r of RESOURCES) target[r] += sign * (delta[r] ?? 0);
}
