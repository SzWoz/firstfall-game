/**
 * The unit animation pack: every unit type implements the same clips (`AnimationId`), each a
 * pure function of time that poses one figure of the squad (rotations, offsets and scales of its
 * bones). `ClipSet` is a `Record<AnimationId, Clip>`, so a unit type missing a clip won't compile.
 * Visual only: clips may use Math.sin and friends freely, nothing feeds back into the sim.
 */

export const ANIMATION_IDS = [
  'idle',
  'walkMap',
  'walkBattle',
  'attackMap',
  'attackBattle',
  'hurt',
  'block',
  'cover',
  'death',
] as const;
export type AnimationId = (typeof ANIMATION_IDS)[number];

/** States a squad falls back to after a one-shot clip. */
export type RestAnimation = 'idle' | 'cover';

/**
 * Length in seconds of the one-shot clips; the others loop until the state changes (or for the
 * `duration` given to the squad). `death` holds its last frame (the figures are gone by then).
 */
export const ONE_SHOT: Partial<Record<AnimationId, number>> = {
  attackMap: 1.5,
  attackBattle: 1.3,
  hurt: 0.75,
  block: 0.8,
  death: 2.2,
};

/** Where in an attack clip the shot or strike lands (seconds from its start). */
export const ATTACK_IMPACT = 0.5;

/** Values per bone in a pose: offset xyz, rotation xyz (euler, after the rest pose), scale. */
export const POSE_STRIDE = 7;

/** Writes one figure's pose. Every call sets (or adds to) one bone's channel. */
export class Pose<R extends string = string> {
  v: Float32Array;
  constructor(
    readonly index: Record<R, number>,
    size: number,
  ) {
    this.v = new Float32Array(size * POSE_STRIDE);
  }
  reset(): this {
    const v = this.v;
    for (let i = 0; i < v.length; i += POSE_STRIDE) {
      v.fill(0, i, i + 6);
      v[i + 6] = 1;
    }
    return this;
  }
  rot(r: R, x = 0, y = 0, z = 0): this {
    const o = this.index[r] * POSE_STRIDE;
    this.v[o + 3] = x;
    this.v[o + 4] = y;
    this.v[o + 5] = z;
    return this;
  }
  addRot(r: R, x = 0, y = 0, z = 0): this {
    const o = this.index[r] * POSE_STRIDE;
    this.v[o + 3] = this.v[o + 3]! + x;
    this.v[o + 4] = this.v[o + 4]! + y;
    this.v[o + 5] = this.v[o + 5]! + z;
    return this;
  }
  off(r: R, x = 0, y = 0, z = 0): this {
    const o = this.index[r] * POSE_STRIDE;
    this.v[o] = x;
    this.v[o + 1] = y;
    this.v[o + 2] = z;
    return this;
  }
  addOff(r: R, x = 0, y = 0, z = 0): this {
    const o = this.index[r] * POSE_STRIDE;
    this.v[o] = this.v[o]! + x;
    this.v[o + 1] = this.v[o + 1]! + y;
    this.v[o + 2] = this.v[o + 2]! + z;
    return this;
  }
  scale(r: R, s: number): this {
    this.v[this.index[r] * POSE_STRIDE + 6] = s;
    return this;
  }
}

/** What a clip knows about the figure it poses. */
export interface ClipCtx {
  /** Seconds since the clip started. */
  t: number;
  /** Global animation time in seconds (for loops that shouldn't restart with the state). */
  time: number;
  /** 0..1, different for every figure of every squad (desynchronizes the squad). */
  seed: number;
  /** Figure index within the squad (0 = the leader / the biggest) and the squad size. */
  i: number;
  n: number;
  /**
   * Meters the squad has moved over the ground while walking, divided by the figure's size:
   * walk clips take their step phase from it (one cycle per stride length), so the feet stay
   * planted at any ground speed and view scale.
   */
  dist: number;
}

export type Clip<R extends string = string> = (p: Pose<R>, c: ClipCtx) => void;

/** The full clip set of a unit type: one clip per `AnimationId`, enforced by the type. */
export type ClipSet<R extends string = string> = Record<AnimationId, Clip<R>>;

// ---------------------------------------------------------------------------------------------
// Helpers for clips

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Smooth 0..1 ramp of `x` between `a` and `b`. */
export function ramp(x: number, a: number, b: number): number {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
}
/** A pulse rising over `attack` seconds and fading out by `end`. */
export function envelope(t: number, attack: number, end: number): number {
  return ramp(t, 0, attack) * (1 - ramp(t, attack, end));
}
/** Cheap smooth noise in [-1, 1] (sum of incommensurate sines). */
export function wobble(t: number, seed: number): number {
  return (
    0.55 * Math.sin(t * 1.0 + seed * 17.0) +
    0.3 * Math.sin(t * 2.31 + seed * 41.0) +
    0.15 * Math.sin(t * 4.67 + seed * 7.0)
  );
}
/** Hash of a number to 0..1. */
export function hash01(x: number): number {
  const s = Math.sin(x * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}
