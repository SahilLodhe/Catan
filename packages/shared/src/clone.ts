// structuredClone exists in Node >= 17 and all modern browsers, but isn't in the
// ES2022 lib typings (this package deliberately has no DOM/Node types).
export const clone = <T>(v: T): T => (globalThis as unknown as { structuredClone<U>(x: U): U }).structuredClone(v);
