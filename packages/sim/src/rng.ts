/**
 * Deterministic seeded RNG (mulberry32). The whole generator state is a single
 * uint32 stored in GameState.rngState, so saving/loading preserves the sequence.
 * Never use Math.random() in src/sim.
 */

export type RngState = number;

/** Anything carrying an RNG state, e.g. a GameState draft. Functions below mutate it. */
export interface RngHolder {
  rngState: RngState;
}

/** Pure step: returns a float in [0, 1) and the next state. */
export function rngStep(state: RngState): [value: number, next: RngState] {
  const next = (state + 0x6d2b79f5) | 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [value, next >>> 0];
}

/** Float in [0, 1); advances holder.rngState. */
export function random(holder: RngHolder): number {
  const [value, next] = rngStep(holder.rngState);
  holder.rngState = next;
  return value;
}

/** Integer in [min, max] inclusive. */
export function randomInt(holder: RngHolder, min: number, max: number): number {
  return min + Math.floor(random(holder) * (max - min + 1));
}

export function randomPick<T>(holder: RngHolder, items: readonly T[]): T {
  if (items.length === 0) throw new Error('randomPick on empty array');
  return items[randomInt(holder, 0, items.length - 1)] as T;
}

/** Fisher-Yates shuffle returning a new array. */
export function shuffled<T>(holder: RngHolder, items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(holder, 0, i);
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

/** Turn a user-facing seed (number or text) into a uint32 initial state. */
export function seedFrom(input: string | number): RngState {
  const text = String(input);
  // FNV-1a 32-bit
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
