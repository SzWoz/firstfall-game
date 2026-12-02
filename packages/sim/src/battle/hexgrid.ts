/**
 * Flat hex grid in axial coordinates (q, r; the third cube coordinate is s = -q - r) for the
 * tactical battlefield. Integer arithmetic only, so every result is exact and deterministic.
 */

export interface Axial {
  q: number;
  r: number;
}

/** The six neighbor directions in ring order (each is the previous one rotated by 60°). */
export const HEX_DIRS: readonly Axial[] = [
  { q: 1, r: 0 },
  { q: 0, r: 1 },
  { q: -1, r: 1 },
  { q: -1, r: 0 },
  { q: 0, r: -1 },
  { q: 1, r: -1 },
];

export function hexAdd(a: Axial, b: Axial): Axial {
  return { q: a.q + b.q, r: a.r + b.r };
}

export function hexScale(a: Axial, k: number): Axial {
  return { q: a.q * k, r: a.r * k };
}

/** Rotates by `steps` × 60° around the origin (in the direction of `HEX_DIRS`). */
export function hexRotate(a: Axial, steps: number): Axial {
  let { q, r } = a;
  const n = ((steps % 6) + 6) % 6;
  for (let i = 0; i < n; i++) {
    // (q, r, s) -> (-r, -s, -q): one step in HEX_DIRS order (written to never produce -0).
    [q, r] = [0 - r, q + r];
  }
  return { q, r };
}

export function hexDistance(a: Axial, b: Axial): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

export function hexNeighbors(a: Axial): Axial[] {
  return HEX_DIRS.map((d) => hexAdd(a, d));
}

/** Every hex within `radius` of `center`, ordered by r, then q. */
export function hexesInRange(center: Axial, radius: number): Axial[] {
  const out: Axial[] = [];
  for (let dr = -radius; dr <= radius; dr++) {
    const lo = Math.max(-radius, -dr - radius);
    const hi = Math.min(radius, -dr + radius);
    for (let dq = lo; dq <= hi; dq++) out.push({ q: center.q + dq, r: center.r + dr });
  }
  return out;
}

/** The hexes exactly `radius` away from `center`, walking the ring from `center + HEX_DIRS[4] * radius`. */
export function hexRing(center: Axial, radius: number): Axial[] {
  if (radius <= 0) return [{ q: center.q, r: center.r }];
  const out: Axial[] = [];
  let h = hexAdd(center, hexScale(HEX_DIRS[4] as Axial, radius));
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < radius; j++) {
      out.push(h);
      h = hexAdd(h, HEX_DIRS[i] as Axial);
    }
  }
  return out;
}

/** Nearest integer to num / den (den > 0), halves rounded up. */
function divRound(num: number, den: number): number {
  return Math.floor((2 * num + den) / (2 * den));
}

/**
 * The cube line from `a` to `b` (both ends included, hexDistance + 1 hexes). Each sample is
 * nudged by a tiny fixed offset so points on a hex edge always fall on the same side; all
 * arithmetic is on integers scaled by the line length.
 */
export function hexLine(a: Axial, b: Axial): Axial[] {
  const n = hexDistance(a, b);
  if (n === 0) return [{ q: a.q, r: a.r }];
  const as = -a.q - a.r;
  const bs = -b.q - b.r;
  const scale = n * 1000;
  const out: Axial[] = [];
  for (let i = 0; i <= n; i++) {
    // Cube coordinates times `scale`, nudged by (+1, +2, -3) (sums to zero).
    const x = (a.q * n + (b.q - a.q) * i) * 1000 + 1;
    const y = (a.r * n + (b.r - a.r) * i) * 1000 + 2;
    const z = (as * n + (bs - as) * i) * 1000 - 3;
    let rx = divRound(x, scale);
    let ry = divRound(y, scale);
    const rz = divRound(z, scale);
    const dx = Math.abs(rx * scale - x);
    const dy = Math.abs(ry * scale - y);
    const dz = Math.abs(rz * scale - z);
    if (dx > dy && dx > dz) rx = 0 - ry - rz;
    else if (dy > dz) ry = 0 - rx - rz;
    out.push({ q: rx, r: ry });
  }
  return out;
}
