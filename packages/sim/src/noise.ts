/**
 * Seeded 3D gradient noise, sampled on the unit sphere for planet generation (and, with the map's
 * detailSeed, by the renderer for visual surface detail). Lattice gradients come from an integer
 * hash of (seed, x, y, z), so no tables are stored and results only use exactly-rounded
 * arithmetic (no trigonometry): identical in every JS engine.
 */

export type Noise3 = (x: number, y: number, z: number) => number;

function hash(seed: number, x: number, y: number, z: number): number {
  let h = seed ^ Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x1b873593);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// The 12 cube-edge gradient directions of improved Perlin noise.
const GRAD = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1,
  0, 1, -1, 0, -1, -1,
];

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

function corner(s: number, ix: number, iy: number, iz: number, fx: number, fy: number, fz: number) {
  // h % 12 computed in int32 range: h = 2q + b  =>  h % 12 = 2 * (q % 6) + b.
  const h = hash(s, ix, iy, iz);
  const g = (2 * ((h >>> 1) % 6) + (h & 1)) * 3;
  return (GRAD[g] as number) * fx + (GRAD[g + 1] as number) * fy + (GRAD[g + 2] as number) * fz;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Signed gradient noise in roughly [-1, 1], with features about 1 unit apart. */
export function makeGradientNoise(seed: number): Noise3 {
  const s = seed | 0;
  return (x, y, z) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const z0 = Math.floor(z);
    const fx = x - x0;
    const fy = y - y0;
    const fz = z - z0;
    const u = fade(fx);
    const v = fade(fy);
    const w = fade(fz);
    const n000 = corner(s, x0, y0, z0, fx, fy, fz);
    const n100 = corner(s, x0 + 1, y0, z0, fx - 1, fy, fz);
    const n010 = corner(s, x0, y0 + 1, z0, fx, fy - 1, fz);
    const n110 = corner(s, x0 + 1, y0 + 1, z0, fx - 1, fy - 1, fz);
    const n001 = corner(s, x0, y0, z0 + 1, fx, fy, fz - 1);
    const n101 = corner(s, x0 + 1, y0, z0 + 1, fx - 1, fy, fz - 1);
    const n011 = corner(s, x0, y0 + 1, z0 + 1, fx, fy - 1, fz - 1);
    const n111 = corner(s, x0 + 1, y0 + 1, z0 + 1, fx - 1, fy - 1, fz - 1);
    return lerp(
      lerp(lerp(n000, n100, u), lerp(n010, n110, u), v),
      lerp(lerp(n001, n101, u), lerp(n011, n111, u), v),
      w,
    );
  };
}

export interface FractalOptions {
  /** Spatial frequency of the first octave (features per unit). */
  frequency: number;
  octaves: number;
  /** Amplitude falloff per octave (default 0.5). */
  gain?: number;
  /** Frequency growth per octave (default 2). */
  lacunarity?: number;
}

/** Fractal (fBm) noise normalized to roughly [-1, 1]. Octaves use derived seeds. */
export function makeFractalNoise(seed: number, opts: FractalOptions): Noise3 {
  const gain = opts.gain ?? 0.5;
  const lac = opts.lacunarity ?? 2;
  const layers: { n: Noise3; f: number; a: number }[] = [];
  let f = opts.frequency;
  let a = 1;
  let norm = 0;
  for (let i = 0; i < opts.octaves; i++) {
    layers.push({ n: makeGradientNoise(hash(seed, i, 7, 13)), f, a });
    norm += a;
    f *= lac;
    a *= gain;
  }
  return (x, y, z) => {
    let sum = 0;
    for (const l of layers) sum += l.n(x * l.f, y * l.f, z * l.f) * l.a;
    return sum / norm;
  };
}

/**
 * Ridged multifractal: sharp crests along the zero-lines of the noise, in [0, 1]. Each octave is
 * weighted by the previous one so detail concentrates on the ridges (mountain-range look).
 */
export function makeRidgedNoise(seed: number, opts: FractalOptions): Noise3 {
  const gain = opts.gain ?? 0.5;
  const lac = opts.lacunarity ?? 2;
  const layers: { n: Noise3; f: number; a: number }[] = [];
  let f = opts.frequency;
  let a = 1;
  let norm = 0;
  for (let i = 0; i < opts.octaves; i++) {
    layers.push({ n: makeGradientNoise(hash(seed, i, 31, 5)), f, a });
    norm += a;
    f *= lac;
    a *= gain;
  }
  return (x, y, z) => {
    let sum = 0;
    let weight = 1;
    for (const l of layers) {
      let r = 1 - Math.abs(l.n(x * l.f, y * l.f, z * l.f));
      r *= r;
      sum += r * l.a * weight;
      weight = Math.min(1, Math.max(0, r * 1.5));
    }
    return sum / norm;
  };
}

/** Derives an independent uint32 seed for a named purpose. */
export function subSeed(seed: number, salt: number): number {
  return hash(seed, salt, salt * 3 + 1, 977);
}
