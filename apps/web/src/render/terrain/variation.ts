/**
 * Visual-only per-tile variation (never affects the simulation, so plain hashing is fine here).
 * Variants are chosen from smooth low-frequency noise so they form patches instead of a checkerboard.
 */
import type { HexCoord } from '@firstfall/sim/hex';

function hash2(x: number, y: number, salt: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(salt, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise(x: number, y: number, salt: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const s = (t: number) => t * t * (3 - 2 * t);
  const tx = s(x - x0);
  const ty = s(y - y0);
  const a = hash2(x0, y0, salt) + (hash2(x0 + 1, y0, salt) - hash2(x0, y0, salt)) * tx;
  const b = hash2(x0, y0 + 1, salt) + (hash2(x0 + 1, y0 + 1, salt) - hash2(x0, y0 + 1, salt)) * tx;
  return a + (b - a) * ty;
}

/** Which texture variant a tile uses; neighbours usually agree. */
export function variantIndex(h: HexCoord, count: number, salt = 1): number {
  if (count <= 1) return 0;
  const n = smoothNoise(h.q / 3.2 + h.r * 0.31, h.r / 3.2, salt);
  return Math.min(count - 1, Math.floor(n * count));
}

/** Small per-tile brightness jitter in [1 - amount, 1 + amount]. */
export function brightnessJitter(h: HexCoord, amount = 0.07): number {
  return 1 - amount + hash2(h.q, h.r, 7) * amount * 2;
}
