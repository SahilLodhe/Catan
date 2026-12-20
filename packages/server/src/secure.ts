import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Action, GameState } from '@hex/shared';

/** Fresh 32-bit seed from the OS CSPRNG. */
export const secureSeed = (): number => randomInt(0, 2 ** 32);

/** Fisher-Yates shuffle driven by the OS CSPRNG (full entropy, unlike the engine's 32-bit PRNG). */
export function secureShuffle<T>(items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const newToken = (): string => randomBytes(24).toString('base64url');

/** Constant-time string comparison for session tokens. */
export function tokensEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// No 0/O/1/I/L: room codes get read aloud and typed by hand.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newRoomCode = (): string => Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** Actions whose outcome depends on the engine's PRNG. */
const RANDOM_ACTIONS = new Set<Action['type']>(['ROLL_DICE', 'STEAL']);

/**
 * The engine's PRNG is a 32-bit stream: a client that watched a few dice could recover its
 * state and predict every later roll and steal. So before each random action the server
 * replaces the PRNG state with a fresh CSPRNG seed, making each outcome independent of
 * every previous one. The seed is returned so it can be kept for audit/replay.
 */
export function reseedForAction(state: GameState, action: Action): { state: GameState; seed: number | null } {
  if (!RANDOM_ACTIONS.has(action.type)) return { state, seed: null };
  const seed = secureSeed();
  return { state: { ...state, rng: seed }, seed };
}
