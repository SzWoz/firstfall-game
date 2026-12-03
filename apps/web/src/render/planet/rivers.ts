/**
 * River channels for the globe, derived only from `map.rivers` and the uncarved ground height.
 * Visual only.
 *
 * Each sim river polyline is resampled as a Catmull-Rom spline on the sphere into a dense
 * "course": points every ~`step` world units with a water surface height and a wet half-width.
 * Small meanders scaled to the river's width (seeded by `map.detailSeed`) and some width
 * variation are added on top of the sim's path; a tributary bends back onto its parent's
 * junction point, so confluences stay joined. The water level follows the sim's
 * `river.elevation`, but sits a little below the local ground, never more than `maxCut` below
 * it, and never rises downstream; a tributary ends exactly at its parent's water level.
 *
 * The carver only shapes a broad, shallow, smooth valley (a compact Gaussian-like kernel)
 * along each course; the water ribbon itself defines the river's outline. Near the coast the
 * carve fades out and carved land never drops to sea level, so the ocean never floods up a
 * river. River segments are bucketed by grid cell, so a ground sample only visits the segments
 * near its cell.
 */
import { cellAtDirection, cellsInRange, type CellId, type SphereGrid } from '@firstfall/sim/grid';
import { makeFractalNoise, subSeed } from '@firstfall/sim/noise';
import type { PlanetMap } from '@firstfall/sim/types';
import { BASE_PLANET_RADIUS, LAND_SCALE, WORLD_SCALE } from './surface';

/**
 * Tuning knobs, lengths and heights in tuned units (world units / WORLD_SCALE; a cell is ~1.4
 * tuned units across on every planet). `createRiverCarver` scales them to world units.
 */
export const RIVER_LOOK = {
  /** Dense course spacing along the river. */
  step: 0.06,
  /**
   * Wet half-width = cellSpacing * (halfBase + halfScale * river.width ^ halfPower): headwaters
   * are hairlines, only the big rivers get wide.
   */
  halfBase: 0.008,
  halfScale: 0.15,
  halfPower: 1.5,
  /** Relative width variation along the river (noise). */
  widthJitter: 0.25,
  /**
   * Small meanders on top of the sim's path: a lateral, slightly irregular sine whose wavelength
   * is `meanderWave` water widths (at least `meanderMinWave`) and whose amplitude is
   * `meanderAmp` wavelengths, so small streams wiggle tightly and big rivers swing lazily.
   */
  meanderWave: 12,
  meanderMinWave: 0.8,
  meanderAmp: 0.07,
  /** Water surface below the uncarved ground at the centerline: sinkBase + sinkScale * width. */
  sinkBase: 0.004,
  sinkScale: 0.012,
  /** The water level never sits more than this below the uncarved ground. */
  maxCut: 0.03,
  /** Bed below the water at the centerline: bedBase + bedScale * width. */
  bedBase: 0.003,
  bedScale: 0.016,
  /** The carve lowers the ground by at most this. */
  maxCarve: 0.045,
  /** Radius of the smooth (Gaussian-like) valley: valleyBase + valleyScale * half-width. */
  valleyBase: 0.3,
  valleyScale: 4,
  /** Near the coast (ground height in this range) the carve fades out completely. */
  coastLow: 0.012,
  coastHigh: 0.07,
  /** Carved land never drops below this (or its uncarved height), so the sea never floods in. */
  minLand: 0.012,
  /** Damp band: reaches this far past the water's edge (at least `wetMin` from the center). */
  wetReach: 0.05,
  wetMin: 0.14,
  /** Lowest water level (just under the sea surface, where the river meets the ocean). */
  seaWater: -0.02,
};

/** Knobs that are not lengths or heights (ratios, exponents, multiples of a width). */
const UNITLESS = new Set<keyof typeof RIVER_LOOK>([
  'halfBase',
  'halfScale',
  'halfPower',
  'widthJitter',
  'meanderWave',
  'meanderAmp',
  'valleyScale',
]);

/** RIVER_LOOK with every length and height multiplied by `unit`. */
function scaledLook(unit: number): typeof RIVER_LOOK {
  const out = { ...RIVER_LOOK };
  for (const k of Object.keys(out) as (keyof typeof RIVER_LOOK)[])
    if (!UNITLESS.has(k)) out[k] *= unit;
  return out;
}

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

const pointKey = (p: readonly number[], i: number) => `${p[3 * i]},${p[3 * i + 1]},${p[3 * i + 2]}`;

/**
 * Builds the river courses and the carver. `ground(x, y, z)` is the uncarved ground height
 * (world units) at a unit direction; `radius` (the globe's sea-level radius) and `cellSpacing`
 * are in world units.
 */
export function createRiverCarver(
  map: PlanetMap,
  grid: SphereGrid,
  radius: number,
  cellSpacing: number,
  ground: (x: number, y: number, z: number) => number,
): RiverCarver {
  const L = scaledLook(WORLD_SCALE);
  const seed = map.detailSeed;
  const jitter = makeFractalNoise(subSeed(seed, 24), {
    frequency: (30 * radius) / BASE_PLANET_RADIUS,
    octaves: 2,
  });
  const meanderNoise = makeFractalNoise(subSeed(seed, 25), { frequency: 1, octaves: 2 });
  const rivers = map.rivers.filter((r) => r.width.length >= 2);
  const halfOf = (w: number) => cellSpacing * (L.halfBase + L.halfScale * w ** L.halfPower);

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
  const extra: { bed: Float32Array; valley: Float32Array }[] = new Array(rivers.length);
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
    const raw: number[] = [];
    const emit = (x: number, y: number, z: number) => {
      const l = Math.hypot(x, y, z);
      raw.push(x / l, y / l, z / l);
    };
    const widths: number[] = [];
    const elev: number[] = [];
    const map2 = new Int32Array(n);
    for (let i = 0; i < n - 1; i++) {
      map2[i] = raw.length / 3;
      const dx = P[3 * i + 3]! - P[3 * i]!;
      const dy = P[3 * i + 4]! - P[3 * i + 1]!;
      const dz = P[3 * i + 5]! - P[3 * i + 2]!;
      const chord = Math.sqrt(dx * dx + dy * dy + dz * dz) * radius;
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
    map2[n - 1] = raw.length / 3;
    emit(P[3 * (n - 1)]!, P[3 * (n - 1) + 1]!, P[3 * (n - 1) + 2]!);
    widths.push(river.width[n - 1]!);
    elev.push(river.elevation[n - 1]!);
    const count = widths.length;

    // Meanders: lateral offsets along the raw course, phase advancing by wavelengths.
    const rawAlong = new Float32Array(count);
    for (let i = 1; i < count; i++) {
      rawAlong[i] =
        rawAlong[i - 1]! +
        Math.hypot(
          raw[3 * i]! - raw[3 * i - 3]!,
          raw[3 * i + 1]! - raw[3 * i - 2]!,
          raw[3 * i + 2]! - raw[3 * i - 1]!,
        ) *
          radius;
    }
    const rawTotal = rawAlong[count - 1]!;
    const pts = new Float64Array(3 * count);
    // A tributary bends into its parent's (already meandering) junction point.
    let dJoin: [number, number, number] | null = null;
    let blendLen = 0;
    if (parent && join) {
      const at = ctrlToDense[join.river]![join.index]!;
      dJoin = [
        parent.points[3 * at]! - raw[3 * (count - 1)]!,
        parent.points[3 * at + 1]! - raw[3 * (count - 1) + 1]!,
        parent.points[3 * at + 2]! - raw[3 * (count - 1) + 2]!,
      ];
      const endWave = Math.max(L.meanderMinWave, L.meanderWave * 2 * halfOf(widths[count - 1]!));
      blendLen = Math.max(endWave, 3 * parent.half[at]!);
    }
    const phase0 = 6.2831853 * meanderNoise(ri * 0.731, 3.7, 1.1);
    let phase = 0;
    for (let i = 0; i < count; i++) {
      const a = rawAlong[i]!;
      const wave = Math.max(L.meanderMinWave, L.meanderWave * 2 * halfOf(widths[i]!));
      if (i > 0) phase += (a - rawAlong[i - 1]!) / wave;
      const j0 = Math.max(0, i - 1);
      const j1 = Math.min(count - 1, i + 1);
      const tx = raw[3 * j1]! - raw[3 * j0]!;
      const ty = raw[3 * j1 + 1]! - raw[3 * j0 + 1]!;
      const tz = raw[3 * j1 + 2]! - raw[3 * j0 + 2]!;
      const px = raw[3 * i]!;
      const py = raw[3 * i + 1]!;
      const pz = raw[3 * i + 2]!;
      // Lateral direction: tangent x up.
      let sx = ty * pz - tz * py;
      let sy = tz * px - tx * pz;
      let sz = tx * py - ty * px;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx /= sl;
      sy /= sl;
      sz /= sl;
      // Irregular: the phase wanders and the amplitude swells and fades (some straight reaches).
      const irregular = meanderNoise(phase * 0.4, ri * 1.37, 0.5);
      const swell = Math.max(0, 0.55 + 1.6 * meanderNoise(phase * 0.22, ri * 1.37, 4.2));
      const amp = L.meanderAmp * wave * swell * smoothstep(0, 1.5 * wave, a);
      const off =
        (amp *
          (Math.sin(6.2831853 * phase + phase0 + 3 * irregular) +
            0.3 * Math.sin(6.2831853 * 2.3 * phase + 1.7 * phase0))) /
        radius;
      let ox = sx * off;
      let oy = sy * off;
      let oz = sz * off;
      if (dJoin) {
        const s = smoothstep(rawTotal - blendLen, rawTotal, a);
        ox += (dJoin[0] - ox) * s;
        oy += (dJoin[1] - oy) * s;
        oz += (dJoin[2] - oz) * s;
      }
      const x = px + ox;
      const y = py + oy;
      const z = pz + oz;
      const l = Math.hypot(x, y, z);
      pts[3 * i] = x / l;
      pts[3 * i + 1] = y / l;
      pts[3 * i + 2] = z / l;
    }
    if (dJoin && parent && join) {
      // Exactly on the parent's point (no rounding drift).
      const at = ctrlToDense[join.river]![join.index]!;
      for (let k = 0; k < 3; k++) pts[3 * (count - 1) + k] = parent.points[3 * at + k]!;
    }

    const points = pts;
    const water = new Float32Array(count);
    const half = new Float32Array(count);
    const along = new Float32Array(count);
    const bed = new Float32Array(count);
    const valley = new Float32Array(count);
    let dist = 0;
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        dist +=
          Math.hypot(
            points[3 * i]! - points[3 * i - 3]!,
            points[3 * i + 1]! - points[3 * i - 2]!,
            points[3 * i + 2]! - points[3 * i - 1]!,
          ) * radius;
      }
      along[i] = dist;
      const w = widths[i]!;
      const jit =
        1 + L.widthJitter * jitter(points[3 * i]!, points[3 * i + 1]!, points[3 * i + 2]!);
      half[i] = halfOf(w) * jit;
      bed[i] = L.bedBase + L.bedScale * w;
      valley[i] = L.valleyBase + L.valleyScale * half[i]!;
      const g = ground(points[3 * i]!, points[3 * i + 1]!, points[3 * i + 2]!);
      const target = Math.max(0, elev[i]!) * LAND_SCALE;
      water[i] = Math.max(Math.min(target, g - (L.sinkBase + L.sinkScale * w)), g - L.maxCut);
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
    extra[ri] = { bed, valley };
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
  const B = new Float32Array(total);
  const V = new Float32Array(total);
  const segs: number[] = [];
  let off = 0;
  courses.forEach((c, ri) => {
    if (!c) return;
    const ex = extra[ri]!;
    const cnt = c.half.length;
    P.set(c.points, 3 * off);
    W.set(c.water, off);
    H.set(c.half, off);
    B.set(ex.bed, off);
    V.set(ex.valley, off);
    for (let i = 0; i < cnt - 1; i++) segs.push(off + i);
    off += cnt;
  });

  // Bucket segments by every cell whose Voronoi region may lie within their reach.
  const spacingUnit = cellSpacing / radius;
  const buckets = new Map<CellId, number[]>();
  let hint: CellId = 0;
  for (const s of segs) {
    const mx = P[3 * s]! + P[3 * s + 3]!;
    const my = P[3 * s + 1]! + P[3 * s + 4]!;
    const mz = P[3 * s + 2]! + P[3 * s + 5]!;
    hint = cellAtDirection(grid, mx, my, mz, hint);
    const wr = Math.max(L.wetMin, Math.max(H[s]!, H[s + 1]!) + L.wetReach);
    const reach = (Math.max(V[s]!, V[s + 1]!, wr) + L.step) / radius;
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
      let cut = 0;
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
        const d = Math.sqrt(qx * qx + qy * qy + qz * qz) * radius;
        const e = H[s]! + (H[s + 1]! - H[s]!) * t;
        const R = V[s]! + (V[s + 1]! - V[s]!) * t;
        const wr = Math.max(L.wetMin, e + L.wetReach);
        if (d >= R && d >= wr) continue;
        const w = W[s]! + (W[s + 1]! - W[s]!) * t;
        if (d < R) {
          // Smooth, compact Gaussian-like valley towards a shallow bed under the water.
          const r = d / R;
          const k = (1 - r * r) ** 3;
          const bedH = w - (B[s]! + (B[s + 1]! - B[s]!) * t);
          const c = Math.min(L.maxCarve, Math.max(0, h - bedH)) * k;
          if (c > cut) cut = c;
        }
        if (d < bestD) {
          bestD = d;
          bestWater = w;
          bestE = e;
        }
        const strength = 0.45 + 0.55 * smoothstep(0.03 * WORLD_SCALE, 0.2 * WORLD_SCALE, e);
        const wt = (1 - smoothstep(0.7 * e, wr, d)) * strength;
        if (wt > wet) wet = wt;
      }
      carver.wet = wet;
      if (bestD < bestE * 1.1) carver.water = bestWater;
      if (cut <= 0) return h;
      // No carving near the coast: the sea must never flood up a channel.
      cut *= smoothstep(L.coastLow, L.coastHigh, h);
      return Math.max(h - cut, Math.min(h, L.minLand));
    },
  };
  return carver;
}
