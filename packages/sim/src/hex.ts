/**
 * Hex grid math in axial coordinates (q, r), pointy-top orientation.
 * Rectangular maps are stored using "odd-r" offset layout (odd rows shifted right).
 * Reference: https://www.redblobgames.com/grids/hexagons/
 */

export interface HexCoord {
  q: number;
  r: number;
}

/** Stable string key for use in Record<HexKey, ...> maps. */
export type HexKey = string;

export interface OffsetCoord {
  col: number;
  row: number;
}

export interface Point2 {
  x: number;
  y: number;
}

/** Neighbor directions, clockwise starting from east. */
export const HEX_DIRECTIONS: readonly HexCoord[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

export function hex(q: number, r: number): HexCoord {
  return { q, r };
}

export function hexKey(h: HexCoord): HexKey {
  return `${h.q},${h.r}`;
}

export function parseHexKey(key: HexKey): HexCoord {
  const [q, r] = key.split(',').map(Number);
  if (q === undefined || r === undefined || Number.isNaN(q) || Number.isNaN(r)) {
    throw new Error(`Invalid hex key: ${key}`);
  }
  return { q, r };
}

export function hexEquals(a: HexCoord, b: HexCoord): boolean {
  return a.q === b.q && a.r === b.r;
}

export function hexAdd(a: HexCoord, b: HexCoord): HexCoord {
  return { q: a.q + b.q, r: a.r + b.r };
}

export function hexSubtract(a: HexCoord, b: HexCoord): HexCoord {
  return { q: a.q - b.q, r: a.r - b.r };
}

export function hexNeighbors(h: HexCoord): HexCoord[] {
  return HEX_DIRECTIONS.map((d) => hexAdd(h, d));
}

export function hexDistance(a: HexCoord, b: HexCoord): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export function areNeighbors(a: HexCoord, b: HexCoord): boolean {
  return hexDistance(a, b) === 1;
}

/** All hexes within `radius` steps of center (inclusive), center first. */
export function hexesInRange(center: HexCoord, radius: number): HexCoord[] {
  const out: HexCoord[] = [];
  for (let dq = -radius; dq <= radius; dq++) {
    const rMin = Math.max(-radius, -dq - radius);
    const rMax = Math.min(radius, -dq + radius);
    for (let dr = rMin; dr <= rMax; dr++) {
      out.push({ q: center.q + dq, r: center.r + dr });
    }
  }
  out.sort((a, b) => hexDistance(center, a) - hexDistance(center, b));
  return out;
}

/** Round fractional axial coordinates to the nearest hex (via cube rounding). */
export function hexRound(q: number, r: number): HexCoord {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) {
    rq = -rr - rs;
  } else if (dr > ds) {
    rr = -rq - rs;
  }
  // Normalize -0 to 0 so keys and equality stay clean.
  return { q: rq + 0, r: rr + 0 };
}

export function offsetToAxial(o: OffsetCoord): HexCoord {
  const q = o.col - (o.row - (o.row & 1)) / 2;
  return { q: q + 0, r: o.row };
}

export function axialToOffset(h: HexCoord): OffsetCoord {
  const col = h.q + (h.r - (h.r & 1)) / 2;
  return { col: col + 0, row: h.r };
}

const SQRT3 = Math.sqrt(3);

/** Center of a pointy-top hex in a 2D plane, for hexes of circumradius `size`. */
export function axialToPixel(h: HexCoord, size: number): Point2 {
  return {
    x: size * (SQRT3 * h.q + (SQRT3 / 2) * h.r),
    y: size * (1.5 * h.r),
  };
}

export function pixelToAxial(p: Point2, size: number): HexCoord {
  const q = ((SQRT3 / 3) * p.x - (1 / 3) * p.y) / size;
  const r = ((2 / 3) * p.y) / size;
  return hexRound(q, r);
}
