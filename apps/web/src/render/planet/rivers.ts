/**
 * River channels for the globe, derived only from `map.rivers` and the uncarved ground height.
 * Visual only.
 *
 * Each sim river polyline is resampled as a Catmull-Rom spline on the sphere into a dense
 * "course": points every ~`step` world units with a water surface height, a wet half-width, a
 * bed depth and a bank slope. A smooth noise field (seeded by `map.detailSeed`) adds small
 * meanders and width variation on top of the sim's path. The water level follows the sim's `river.elevation`, but never sits
 * above the local ground (minus `BANK_MIN`), never cuts deeper than `MAX_CUT` on its own, and
 * never rises downstream; a tributary ends exactly at its parent's water level.
 *
 * The carver lowers the ground into a bed and valley along every course: a flat-bottomed bed up
 * to the water's edge, then banks rising with the course's slope (gentler, so the valley is wider,
 * on big rivers), blended into the terrain with a smooth minimum. River segments are bucketed by
 * grid cell, so a ground sample only visits the segments near its cell.
 */
import { cellAtDirection, cellsInRange, type CellId, type SphereGrid } from '@firstfall/sim/grid';
import { makeFractalNoise, subSeed } from '@firstfall/sim/noise';
import type { PlanetMap } from '@firstfall/sim/types';
import { LAND_SCALE, PLANET_RADIUS } from './surface';

/** Tuning knobs (world units: planet radius 20, a cell is ~1.4 across). */
export const RIVER_LOOK = {
  /** Dense course spacing along the river. */
  step: 0.07,
  /**
   * Small visual meanders: the course is displaced by a smooth 3D noise field (the same field
   * for every river, so confluences stay joined). Amplitude in world units, noise frequency on
   * the unit sphere.
   */
  wiggle: 0.16,
  wiggleFrequency: 15,
  /** Relative width variation along the river (noise). */
  widthJitter: 0.3,
  /** Wet half-width = cellSpacing * (halfBase + halfScale * river.width). */
  halfBase: 0.022,
  halfScale: 0.17,
  /**
   * Minimum half-width of the carved bed: about one surface-mesh edge, so the mesh can always
   * dip below the water under the centerline.
   */
  minFloor: 0.2,
  /** Bed depth below the water surface: depthBase + depthScale * width. */
  depthBase: 0.03,
  depthScale: 0.05,
  /** Lowest bed height while the river's water is above sea level. */
  minBed: 0.006,
  /** Water stays at least this far below the uncarved ground at the centerline. */
  bankMin: 0.035,
  /** ... and on its own cuts at most this deep (running downhill may cut deeper: gorges). */
  maxCut: 0.14,
  /** Bank slope (rise per world unit) at the source; divided by (1 + slopeWiden * width). */
  bankSlope: 0.5,
  slopeWiden: 1.6,
  /** How far from the water's edge banks are shaped before the carve fades out. */
  reach: 1.6,
  /** Smooth-minimum radius blending the valley walls into the terrain. */
  blend: 0.03,
  /** Distance beyond the water's edge over which the ground looks wet. */
  wetReach: 0.35,
  /** Lowest water level (just under the sea surface, where the river meets the ocean). */
  seaWater: -0.02,
};

/** A river resampled for rendering; all heights and lengths in world units. */
export interface RiverCourse {
  /** Unit-sphere points source to mouth, flattened xyz. */
  points: Float64Array;
  /** Water surface height (relative to sea level) per point. */
  water: Float32Array;
  /** Half-width of the water per point. */
  half: Float32Array;
  /** Distance from the source per point. */
  along: Float32Array;
  /** For a tributary: the parent's half-width where it joins (the ribbon fades out over it). */
  joinHalf: number | null;
}

export interface RiverCarver {
  courses: RiverCourse[];
  /**
   * Carves ground height `h` (world units relative to sea level) at unit direction (x, y, z)
   * whose nearest cell is `near`. Sets `water` (river water height there, or -Infinity outside
   * any channel) and `wet` (0..1) as side outputs.
   */
  carve(x: number, y: number, z: number, near: CellId, h: number): number;
  water: number;
  wet: number;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

const pointKey = (p: readonly number[], i: number) => `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;

/**
 * Builds the river courses and the carver. `ground(x, y, z)` is the uncarved ground height
 * (world units) at a unit direction; `cellSpacing` is in world units.
 */
export function createRiverCarver(
  map: PlanetMap,
  grid: SphereGrid,
  cellSpacing: number,
  ground: (x: number, y: number, z: number) => number,
): RiverCarver {
  const L = RIVER_LOOK;
  const seed = map.detailSeed;
  const warp = [21, 22, 23].map((k) =>
    makeFractalNoise(subSeed(seed, k), { frequency: L.wiggleFrequency, octaves: 2 }),
  );
  const jitter = makeFractalNoise(subSeed(seed, 24), { frequency: 30, octaves: 2 });
  const wiggle = L.wiggle / PLANET_RADIUS;
  const rivers = map.rivers.filter((r) => r.width.length >= 2);

  // Confluences: a tributary's last point is a (non-last) point of the river it joins.
  const owner = new Map<string, { river: number; index: number }>();
  rivers.forEach((r, ri) => {
    for (let i = 0; i < r.width.length - 1; i++) {
      const key = pointKey(r.path, i);
      if (!owner.has(key)) owner.set(key, { river: ri, index: i });
    }
  });

  const courses: (RiverCourse | undefined)[] = new Array(rivers.length);
  const ctrlToDense: Int32Array[] = new Array(rivers.length);
  const extra: { depth: Float32Array; slope: Float32Array }[] = new Array(rivers.length);
  const visiting = new Set<number>();

  const build = (ri: number): RiverCourse | undefined => {
    const done = courses[ri];
    if (done) return done;
    if (visiting.has(ri)) return undefined;
    visiting.add(ri);
    const river = rivers[ri]!;
    const n = river.width.length;
    const join = owner.get(pointKey(river.path, n - 1));
    const parent = join && join.river !== ri ? build(join.river) : undefined;

    // Catmull-Rom through the control points (unit sphere), re-normalized.
    const P = river.path;
    const ctrl = (i: number, k: number): number => {
      if (i < 0) return 2 * P[k]! - P[3 + k]!;
      if (i >= n) return 2 * P[3 * (n - 1) + k]! - P[3 * (n - 2) + k]!;
      return P[3 * i + k]!;
    };
    const pts: number[] = [];
    /** Appends a point: normalized, then displaced by the meander field and re-normalized. */
    const emit = (x0: number, y0: number, z0: number) => {
      const l0 = Math.hypot(x0, y0, z0);
      const x = x0 / l0;
      const y = y0 / l0;
      const z = z0 / l0;
      const wx = x + wiggle * warp[0]!(x, y, z);
      const wy = y + wiggle * warp[1]!(x, y, z);
      const wz = z + wiggle * warp[2]!(x, y, z);
      const l1 = Math.hypot(wx, wy, wz);
      pts.push(wx / l1, wy / l1, wz / l1);
    };
    const widths: number[] = [];
    const elev: number[] = [];
    const map2 = new Int32Array(n);
    for (let i = 0; i < n - 1; i++) {
      map2[i] = pts.length / 3;
      const dx = P[3 * i + 3]! - P[3 * i]!;
      const dy = P[3 * i + 4]! - P[3 * i + 1]!;
      const dz = P[3 * i + 5]! - P[3 * i + 2]!;
      const chord = Math.sqrt(dx * dx + dy * dy + dz * dz) * PLANET_RADIUS;
      const m = Math.max(1, Math.ceil(chord / L.step));
      for (let s = 0; s < m; s++) {
        const t = s / m;
        const t2 = t * t;
        const t3 = t2 * t;
        const v = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          const p0 = ctrl(i - 1, k);
          const p1 = ctrl(i, k);
          const p2 = ctrl(i + 1, k);
          const p3 = ctrl(i + 2, k);
          v[k] =
            0.5 *
            (2 * p1 +
              (-p0 + p2) * t +
              (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
              (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
        }
        emit(v[0]!, v[1]!, v[2]!);
        widths.push(river.width[i]! + (river.width[i + 1]! - river.width[i]!) * t);
        elev.push(river.elevation[i]! + (river.elevation[i + 1]! - river.elevation[i]!) * t);
      }
    }
    map2[n - 1] = pts.length / 3;
    emit(P[3 * (n - 1)]!, P[3 * (n - 1) + 1]!, P[3 * (n - 1) + 2]!);
    widths.push(river.width[n - 1]!);
    elev.push(river.elevation[n - 1]!);

    const count = widths.length;
    const points = Float64Array.from(pts);
    const water = new Float32Array(count);
    const half = new Float32Array(count);
    const along = new Float32Array(count);
    const depth = new Float32Array(count);
    const slope = new Float32Array(count);
    let dist = 0;
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        dist +=
          Math.hypot(
            points[3 * i]! - points[3 * i - 3]!,
            points[3 * i + 1]! - points[3 * i - 2]!,
            points[3 * i + 2]! - points[3 * i - 1]!,
          ) * PLANET_RADIUS;
      }
      along[i] = dist;
      const w = widths[i]!;
      const jit =
        1 + L.widthJitter * jitter(points[3 * i]!, points[3 * i + 1]!, points[3 * i + 2]!);
      half[i] = cellSpacing * (L.halfBase + L.halfScale * w) * jit;
      depth[i] = L.depthBase + L.depthScale * w;
      slope[i] = L.bankSlope / (1 + L.slopeWiden * w);
      const g = ground(points[3 * i]!, points[3 * i + 1]!, points[3 * i + 2]!);
      const target = Math.max(0, elev[i]!) * LAND_SCALE;
      water[i] = Math.max(Math.min(target, g - L.bankMin), g - L.maxCut);
    }
    // Smooth the water surface, then make it non-increasing downstream.
    for (let pass = 0; pass < 4; pass++) {
      let prev = water[0]!;
      for (let i = 1; i < count - 1; i++) {
        const cur = water[i]!;
        water[i] = 0.25 * prev + 0.5 * cur + 0.25 * water[i + 1]!;
        prev = cur;
      }
    }
    for (let i = 1; i < count; i++) water[i] = Math.min(water[i]!, water[i - 1]!);
    let joinHalf: number | null = null;
    if (parent && join) {
      const at = ctrlToDense[join.river]![join.index]!;
      const level = parent.water[at]!;
      joinHalf = parent.half[at]!;
      const total = along[count - 1]!;
      for (let i = 0; i < count; i++) {
        const w = Math.min(water[i]!, level + 0.05 * (total - along[i]!));
        water[i] = Math.max(w, level);
      }
    }
    for (let i = 0; i < count; i++) water[i] = Math.max(water[i]!, L.seaWater);

    const course: RiverCourse = { points, water, half, along, joinHalf };
    courses[ri] = course;
    ctrlToDense[ri] = map2;
    extra[ri] = { depth, slope };
    visiting.delete(ri);
    return course;
  };
  for (let ri = 0; ri < rivers.length; ri++) build(ri);
  const list = courses.filter((c): c is RiverCourse => c !== undefined);

  // Flatten all courses; a segment is identified by its first point's global index.
  let total = 0;
  for (const c of list) total += c.half.length;
  const P = new Float64Array(3 * total);
  const W = new Float32Array(total);
  const H = new Float32Array(total);
  const D = new Float32Array(total);
  const S = new Float32Array(total);
  const segs: number[] = [];
  let off = 0;
  courses.forEach((c, ri) => {
    if (!c) return;
    const ex = extra[ri]!;
    const cnt = c.half.length;
    P.set(c.points, 3 * off);
    W.set(c.water, off);
    H.set(c.half, off);
    D.set(ex.depth, off);
    S.set(ex.slope, off);
    for (let i = 0; i < cnt - 1; i++) segs.push(off + i);
    off += cnt;
  });

  // Bucket segments by every cell whose Voronoi region may lie within their reach.
  const spacingUnit = cellSpacing / PLANET_RADIUS;
  const buckets = new Map<CellId, number[]>();
  let hint: CellId = 0;
  for (const s of segs) {
    const mx = P[3 * s]! + P[3 * s + 3]!;
    const my = P[3 * s + 1]! + P[3 * s + 4]!;
    const mz = P[3 * s + 2]! + P[3 * s + 5]!;
    hint = cellAtDirection(grid, mx, my, mz, hint);
    const reach = (Math.max(H[s]!, H[s + 1]!, L.minFloor) + L.reach + L.step) / PLANET_RADIUS;
    const k = Math.ceil(reach / spacingUnit + 0.75);
    for (const c of cellsInRange(grid, hint, k)) {
      let b = buckets.get(c);
      if (!b) buckets.set(c, (b = []));
      b.push(s);
    }
  }
  const bucketArr = new Map<CellId, Int32Array>();
  for (const [c, b] of buckets) bucketArr.set(c, Int32Array.from(b));

  const carver: RiverCarver = {
    courses: list,
    water: -Infinity,
    wet: 0,
    carve(x, y, z, near, h) {
      carver.water = -Infinity;
      carver.wet = 0;
      const bucket = bucketArr.get(near);
      if (!bucket) return h;
      let best = Infinity;
      let bestD = Infinity;
      let bestWater = -Infinity;
      let bestE = 0;
      let wet = 0;
      for (let j = 0; j < bucket.length; j++) {
        const s = bucket[j]!;
        const ax = P[3 * s]!;
        const ay = P[3 * s + 1]!;
        const az = P[3 * s + 2]!;
        const bx = P[3 * s + 3]! - ax;
        const by = P[3 * s + 4]! - ay;
        const bz = P[3 * s + 5]! - az;
        const px = x - ax;
        const py = y - ay;
        const pz = z - az;
        const bb = bx * bx + by * by + bz * bz;
        let t = bb > 0 ? (px * bx + py * by + pz * bz) / bb : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = px - bx * t;
        const qy = py - by * t;
        const qz = pz - bz * t;
        const d = Math.sqrt(qx * qx + qy * qy + qz * qz) * PLANET_RADIUS;
        const half = H[s]! + (H[s + 1]! - H[s]!) * t;
        const e = Math.max(half, L.minFloor);
        const R = e + L.reach;
        if (d >= R) continue;
        const w = W[s]! + (W[s + 1]! - W[s]!) * t;
        let T: number;
        if (d < e) {
          // Above sea level the bed stays above it too, so the sea never floods up the channel.
          const dep = Math.min(D[s]! + (D[s + 1]! - D[s]!) * t, Math.max(0, w - L.minBed));
          T = w - dep * (1 - smoothstep(0.55 * e, e, d));
        } else {
          const sl = S[s]! + (S[s + 1]! - S[s]!) * t;
          const o = d - e;
          T = w + sl * o * (1 + 0.6 * o);
        }
        const cut = smoothstep(0.7 * R, R, d);
        T += 2 * cut * cut;
        if (T < best) best = T;
        if (d < bestD) {
          bestD = d;
          bestWater = w;
          bestE = e;
        }
        const wt = 1 - smoothstep(e, e + L.wetReach, d);
        if (wt > wet) wet = wt;
      }
      if (best === Infinity) return h;
      carver.wet = wet;
      if (bestD < bestE * 1.15) carver.water = bestWater;
      return smin(h, best, L.blend);
    },
  };
  return carver;
}
