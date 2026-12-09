/**
 * The procedural model kit: every district and building model is built in code from primitives
 * (no downloaded model files) with `ModelBuilder`, merged into one geometry per material layer,
 * and animated on the GPU (lights, particles) or by a cheap per-frame transform (moving parts).
 * Visual only: nothing here feeds the sim. Rules for new models: see CLAUDE.md, "Models".
 *
 * Units: model units, a cell is about 1.75 across (see `modelScale`), +y is up, the model stands
 * on y = 0. A building's front faces +z (Structures turns it towards the district's center).
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Euler,
  ExtrudeGeometry,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Blending,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type V3 = [number, number, number];
export type ColorLike = string | Color;

/**
 * Material layers. Every layer of a model is one merged, vertex-colored geometry drawn with one
 * shared material, so a model costs a handful of draw calls however detailed it is.
 * - body: painted surfaces (concrete, panels, soil, plants)
 * - metal: shinier machinery, solar cells, pipes, water
 * - glass: translucent glazing (domes, greenhouses)
 * - lights: self-lit windows, lamps, beacons, glowing metal (animated, see `Blink`)
 * - beams: additive light cones (floodlights, searchlights), fading out along their length
 */
export type Layer = 'body' | 'metal' | 'glass' | 'lights' | 'beams';
export const LAYERS: readonly Layer[] = ['body', 'metal', 'glass', 'lights', 'beams'];
export type Layers = Partial<Record<Layer, BufferGeometry>>;

/** How a light behaves over time (computed in the vertex shader, no CPU cost). */
export interface Blink {
  /** steady: barely-visible flicker (windows); flicker: unstable tube; blink: short flashes
   * (beacons); pulse: smooth breathing (furnaces, grow lights). */
  mode?: 'steady' | 'flicker' | 'blink' | 'pulse';
  /** Cycles per second (blink, pulse) or flicker speed. */
  speed?: number;
  /** 0..1 offset within the cycle, e.g. to chase lights around a ring. */
  phase?: number;
}
const BLINK_MODE = { steady: 0, flicker: 1, blink: 2, pulse: 3 } as const;

/** Transform-only animation of a model part (around its pivot). */
export type Anim =
  | { kind: 'spin'; axis: 'x' | 'y' | 'z'; speed: number }
  | { kind: 'swing'; axis: 'x' | 'y' | 'z'; speed: number; amp: number }
  | { kind: 'bob'; axis: 'x' | 'y' | 'z'; speed: number; amp: number };

/** Particle stream presets: smoke (dark, thick), steam (white), dust (low, brown), sparks
 * (additive, fall back down), mist (fine spray). */
export type EmitterKind = 'smoke' | 'steam' | 'dust' | 'sparks' | 'mist';

export interface EmitterSpec {
  kind: EmitterKind;
  /** Source point (model units). */
  at: V3;
  /** Overrides of the kind's preset. */
  count?: number;
  /** Particle lifetimes per second. */
  rate?: number;
  /** How high a particle climbs over its life. */
  rise?: number;
  /** Puff size (model units) at birth; grows by `grow` over its life. */
  size?: number;
  grow?: number;
  /** Sideways scatter. */
  spread?: number;
  /** Wind push over a lifetime (model units). */
  drift?: V3;
  /** Downward pull (sparks). */
  gravity?: number;
  opacity?: number;
  color?: string;
  /** Color at the end of a particle's life. */
  color2?: string;
}

export interface PartSpec {
  /** Pivot position and base orientation in the model. */
  at: V3;
  rot?: V3;
  anim: Anim;
  /** The moving sub-model (it may have moving parts of its own). */
  model: ModelSpec;
}

export interface ModelSpec {
  layers: Layers;
  parts: PartSpec[];
  emitters: EmitterSpec[];
}

/** Shared animation clock (seconds) and drawing-buffer height, ticked by `ModelClock`. */
export const MODEL_TIME = { value: 0 };
export const VIEW_HEIGHT = { value: 1000 };

// ---------------------------------------------------------------------------------------------
// Materials

export const BODY_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.78,
  metalness: 0.05,
});
export const METAL_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.4,
  metalness: 0.28,
});
export const GLASS_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.08,
  metalness: 0.25,
  transparent: true,
  opacity: 0.38,
  depthWrite: false,
  side: DoubleSide,
});
export const BEAM_MATERIAL = new MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.16,
  blending: AdditiveBlending,
  depthWrite: false,
  side: DoubleSide,
});

/** Per-instance hash input, so identical buildings don't blink or puff in sync. */
const SEED_GLSL = /* glsl */ `
  uniform float uSeed;
  uniform float uTime;
`;

const LIGHTS_VERTEX = /* glsl */ `
  ${SEED_GLSL}
  attribute vec3 aBlink;
  varying vec3 vColor;
  varying float vI;
  void main() {
    vColor = color;
    float t = uTime * aBlink.y + aBlink.x + uSeed * 7.31;
    int mode = int(aBlink.z + 0.5);
    float i = 1.0;
    if (mode == 0) {
      i = 0.93 + 0.07 * sin(uTime * 0.7 + aBlink.x * 40.0 + uSeed * 19.0);
    } else if (mode == 1) {
      float n = sin(t * 17.0) * sin(t * 7.3 + 1.7) * sin(t * 3.1 + 0.4);
      i = n > -0.25 ? 1.0 : 0.35;
    } else if (mode == 2) {
      float f = fract(t);
      i = 0.1 + 0.9 * smoothstep(0.0, 0.04, f) * (1.0 - smoothstep(0.1, 0.22, f));
    } else {
      i = 0.6 + 0.4 * sin(t * 6.2831853);
    }
    vI = i;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LIGHTS_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vI;
  void main() {
    gl_FragColor = vec4(vColor * vI * 1.5, 1.0);
    #include <colorspace_fragment>
  }
`;

/** Self-lit layer. One per model instance (it carries the instance seed); one shader program. */
export function lightsMaterial(seed: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: LIGHTS_VERTEX,
    fragmentShader: LIGHTS_FRAGMENT,
    vertexColors: true,
    uniforms: { uTime: MODEL_TIME, uSeed: { value: seed } },
  });
}

const PARTICLE_VERTEX = /* glsl */ `
  ${SEED_GLSL}
  uniform float uViewH;
  uniform float uRate;
  uniform float uRise;
  uniform float uSize;
  uniform float uGrow;
  uniform float uSpread;
  uniform float uGravity;
  uniform vec3 uDrift;
  attribute float aSeed;
  attribute vec3 aRand;
  varying float vLife;
  varying float vSeed;
  void main() {
    float life = fract(uTime * uRate + aSeed + uSeed * 3.7);
    vec3 side = vec3(aRand.x - 0.5, 0.0, aRand.z - 0.5) * 2.0;
    float climb = uRise * (1.0 - pow(1.0 - life, 1.7)) * (0.75 + 0.5 * aRand.y);
    vec3 p = position
      + side * uSpread * (0.25 + life)
      + vec3(0.0, climb - uGravity * life * life, 0.0)
      + uDrift * life * life;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float worldScale = length(modelMatrix[0].xyz);
    float size = uSize * (1.0 + uGrow * life) * (0.7 + 0.6 * aRand.y);
    gl_PointSize = size * worldScale * projectionMatrix[1][1] * uViewH * 0.5 / max(-mv.z, 0.001);
    vLife = life;
    vSeed = aSeed;
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uColor2;
  uniform float uOpacity;
  uniform float uSoft;
  varying float vLife;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float lump = 0.82 + 0.18 * sin(gl_PointCoord.x * 9.0 + vSeed * 31.0)
                             * sin(gl_PointCoord.y * 8.0 + vSeed * 17.0);
    float shape = (1.0 - smoothstep(uSoft, 1.0, d)) * lump;
    float fade = smoothstep(0.0, 0.1, vLife) * (1.0 - smoothstep(0.5, 1.0, vLife));
    gl_FragColor = vec4(mix(uColor, uColor2, vLife), shape * fade * uOpacity);
    #include <colorspace_fragment>
  }
`;

interface EmitterPreset {
  count: number;
  rate: number;
  rise: number;
  size: number;
  grow: number;
  spread: number;
  drift: V3;
  gravity: number;
  opacity: number;
  color: string;
  color2: string;
  soft: number;
  blending: Blending;
}

const PRESETS: Record<EmitterKind, EmitterPreset> = {
  smoke: {
    count: 26,
    rate: 0.16,
    rise: 0.75,
    size: 0.07,
    grow: 2.6,
    spread: 0.05,
    drift: [0.22, 0, 0.08],
    gravity: 0,
    opacity: 0.55,
    color: '#4a4744',
    color2: '#a8a39c',
    soft: 0.2,
    blending: NormalBlending,
  },
  steam: {
    count: 18,
    rate: 0.3,
    rise: 0.45,
    size: 0.05,
    grow: 2.2,
    spread: 0.035,
    drift: [0.12, 0, 0.05],
    gravity: 0,
    opacity: 0.5,
    color: '#f4f7fa',
    color2: '#dfe6ec',
    soft: 0.15,
    blending: NormalBlending,
  },
  dust: {
    count: 16,
    rate: 0.25,
    rise: 0.12,
    size: 0.05,
    grow: 2.4,
    spread: 0.12,
    drift: [0.12, 0, 0.04],
    gravity: 0,
    opacity: 0.42,
    color: '#a58a6a',
    color2: '#c9b597',
    soft: 0.1,
    blending: NormalBlending,
  },
  sparks: {
    count: 22,
    rate: 0.9,
    rise: 0.18,
    size: 0.016,
    grow: -0.6,
    spread: 0.08,
    drift: [0, 0, 0],
    gravity: 0.2,
    opacity: 1,
    color: '#ffe08a',
    color2: '#ff4d14',
    soft: 0.3,
    blending: AdditiveBlending,
  },
  mist: {
    count: 12,
    rate: 0.6,
    rise: 0.02,
    size: 0.016,
    grow: 1.4,
    spread: 0.025,
    drift: [0, 0, 0],
    gravity: 0.06,
    opacity: 0.22,
    color: '#e8f6ff',
    color2: '#ffffff',
    soft: 0.05,
    blending: NormalBlending,
  },
};

function resolved(e: EmitterSpec): EmitterPreset {
  const p = PRESETS[e.kind];
  return {
    ...p,
    count: e.count ?? p.count,
    rate: e.rate ?? p.rate,
    rise: e.rise ?? p.rise,
    size: e.size ?? p.size,
    grow: e.grow ?? p.grow,
    spread: e.spread ?? p.spread,
    drift: e.drift ?? p.drift,
    gravity: e.gravity ?? p.gravity,
    opacity: e.opacity ?? p.opacity,
    color: e.color ?? p.color,
    color2: e.color2 ?? p.color2,
  };
}

/** Particle material for one emitter of one model instance (all share one shader program). */
export function emitterMaterial(e: EmitterSpec, seed: number): ShaderMaterial {
  const p = resolved(e);
  return new ShaderMaterial({
    vertexShader: PARTICLE_VERTEX,
    fragmentShader: PARTICLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: p.blending,
    uniforms: {
      uTime: MODEL_TIME,
      uViewH: VIEW_HEIGHT,
      uSeed: { value: seed },
      uRate: { value: p.rate },
      uRise: { value: p.rise },
      uSize: { value: p.size },
      uGrow: { value: p.grow },
      uSpread: { value: p.spread },
      uGravity: { value: p.gravity },
      uDrift: { value: new Vector3(...p.drift) },
      uColor: { value: new Color(p.color) },
      uColor2: { value: new Color(p.color2) },
      uOpacity: { value: p.opacity },
      uSoft: { value: p.soft },
    },
  });
}

const emitterGeometries = new WeakMap<EmitterSpec, BufferGeometry>();

/** The emitter's points: all at the source, with per-particle seeds (cached per spec). */
export function emitterGeometry(e: EmitterSpec): BufferGeometry {
  const cached = emitterGeometries.get(e);
  if (cached) return cached;
  const p = resolved(e);
  const rand = mulberry(hashString(`${e.kind}${e.at.join(',')}`));
  const pos = new Float32Array(p.count * 3);
  const seed = new Float32Array(p.count);
  const r = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    pos.set(e.at, 3 * i);
    seed[i] = (i + rand() * 0.6) / p.count;
    r.set([rand(), rand(), rand()], 3 * i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new BufferAttribute(seed, 1));
  g.setAttribute('aRand', new BufferAttribute(r, 3));
  // Particles move in the shader: bound the whole plume for culling.
  const reach = p.rise + p.spread * 2 + Math.hypot(...p.drift) + p.size * (2 + p.grow);
  g.computeBoundingSphere();
  if (g.boundingSphere) {
    g.boundingSphere.center.set(e.at[0], e.at[1] + p.rise / 2, e.at[2]);
    g.boundingSphere.radius = reach;
  }
  emitterGeometries.set(e, g);
  return g;
}

/** Materials to warm up with the planet view (so a first district never waits on a compile). */
export function modelWarmupMaterials() {
  return {
    meshes: [BODY_MATERIAL, METAL_MATERIAL, GLASS_MATERIAL, BEAM_MATERIAL, lightsMaterial(0)],
    points: emitterMaterial({ kind: 'steam', at: [0, 0, 0] }, 0),
  };
}

// ---------------------------------------------------------------------------------------------
// Geometry builder

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** `color` darkened (k < 1) or brightened (k > 1). */
export function shade(color: ColorLike, k: number): Color {
  return new Color(color).multiplyScalar(k);
}
/** Mix of two colors. */
export function mix(a: ColorLike, b: ColorLike, t: number): Color {
  return new Color(a).lerp(new Color(b), t);
}

export interface Place {
  /** Where the primitive's anchor goes (bottom center for boxes, cylinders, cones, domes;
   * center for spheres, tori, quads, rocks). */
  at?: V3;
  rot?: V3;
  scale?: V3;
  blink?: Blink;
  /** Faceted look: flat normals per face (prisms, rocks, low-poly domes). */
  flat?: boolean;
}

const tmpM = new Matrix4();
const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpS = new Vector3();
const tmpP = new Vector3();
const Y = new Vector3(0, 1, 0);

/**
 * Collects primitives per layer and merges them. Each primitive is painted with one color;
 * lights also get their blink attribute. Use the shape helpers, or `add` for any geometry.
 */
export class ModelBuilder {
  private geos: Record<Layer, BufferGeometry[]> = {
    body: [],
    metal: [],
    glass: [],
    lights: [],
    beams: [],
  };
  private partSpecs: PartSpec[] = [];
  private emitterSpecs: EmitterSpec[] = [];
  /** Deterministic randomness for variation (lit windows, rock shapes...). */
  readonly rand: () => number;

  constructor(seed = 1) {
    this.rand = mulberry(seed);
  }

  /** Random number in [a, b). */
  range(a: number, b: number): number {
    return a + (b - a) * this.rand();
  }

  add(layer: Layer, geo: BufferGeometry, color: ColorLike, o: Place = {}): this {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.deleteAttribute('uv');
    tmpE.set(...(o.rot ?? [0, 0, 0]));
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP.set(...(o.at ?? [0, 0, 0])), tmpQ, tmpS.set(...(o.scale ?? [1, 1, 1])));
    g = g.applyMatrix4(tmpM);
    if (o.flat) g.computeVertexNormals();
    const c = new Color(color);
    const n = g.getAttribute('position').count;
    const col = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], 3 * i);
    g.setAttribute('color', new BufferAttribute(col, 3));
    if (layer === 'lights') {
      const b = o.blink ?? {};
      const v: V3 = [b.phase ?? this.rand(), b.speed ?? 1, BLINK_MODE[b.mode ?? 'steady']];
      const arr = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) arr.set(v, 3 * i);
      g.setAttribute('aBlink', new BufferAttribute(arr, 3));
    }
    this.geos[layer].push(g);
    return this;
  }

  /** Box of size [w, h, d] standing on `at`. */
  box(layer: Layer, color: ColorLike, size: V3, o: Place = {}): this {
    return this.add(layer, new BoxGeometry(...size).translate(0, size[1] / 2, 0), color, o);
  }

  /** Cylinder (or frustum) standing on `at`. */
  cyl(
    layer: Layer,
    color: ColorLike,
    rTop: number,
    rBottom: number,
    h: number,
    o: Place & { seg?: number; open?: boolean; arc?: number; arcStart?: number } = {},
  ): this {
    const g = new CylinderGeometry(
      rTop,
      rBottom,
      h,
      o.seg ?? 16,
      1,
      o.open ?? false,
      o.arcStart ?? 0,
      o.arc ?? Math.PI * 2,
    ).translate(0, h / 2, 0);
    return this.add(layer, g, color, o);
  }

  /** Cone standing on `at`. */
  cone(layer: Layer, color: ColorLike, r: number, h: number, o: Place & { seg?: number } = {}) {
    return this.add(layer, new ConeGeometry(r, h, o.seg ?? 16).translate(0, h / 2, 0), color, o);
  }

  /** A straight prism with `sides` faces (chamfered boxes, hex modules), standing on `at`. */
  prism(
    layer: Layer,
    color: ColorLike,
    sides: number,
    r: number,
    h: number,
    o: Place & { rTop?: number } = {},
  ): this {
    const g = new CylinderGeometry(o.rTop ?? r, r, h, sides, 1).translate(0, h / 2, 0);
    return this.add(layer, g, color, { flat: true, ...o });
  }

  /** A capsule along y centered on `at` (`len` is the straight part). */
  capsule(layer: Layer, color: ColorLike, r: number, len: number, o: Place = {}): this {
    return this.add(layer, new CapsuleGeometry(r, len, 4, 12), color, o);
  }

  /** A thin glowing ring band around a round module (an open cylinder at radius `r`). */
  band(color: ColorLike, r: number, h: number, at: V3, blink?: Blink, seg = 20): this {
    const g = new CylinderGeometry(r, r, h, seg, 1, true).translate(0, h / 2, 0);
    return this.add('lights', g, color, { at, blink });
  }

  /** A thin glowing strip from `a` to `b` (trim lights). */
  strip(color: ColorLike, a: V3, b: V3, thick = 0.004, blink?: Blink): this {
    return this.strut('lights', color, a, b, thick, { blink });
  }

  /** A hologram panel: an additive face with a flickering frame, facing +z unless rotated. */
  holo(color: ColorLike, w: number, h: number, o: Place = {}): this {
    this.add('beams', new PlaneGeometry(w, h), color, o);
    this.add('beams', new PlaneGeometry(w, h), color, o);
    const at = o.at ?? [0, 0, 0];
    const frame = new PlaneGeometry(w * 1.04, 0.003).translate(0, h / 2, 0.001);
    const frame2 = new PlaneGeometry(w * 1.04, 0.003).translate(0, -h / 2, 0.001);
    this.add('lights', frame, color, { ...o, at, blink: { mode: 'flicker', speed: 0.5 } });
    this.add('lights', frame2, color, { ...o, at, blink: { mode: 'flicker', speed: 0.5 } });
    return this;
  }

  /** Sphere centered on `at`. */
  sphere(layer: Layer, color: ColorLike, r: number, o: Place & { seg?: number } = {}): this {
    const s = o.seg ?? 12;
    return this.add(layer, new SphereGeometry(r, s, Math.max(4, Math.round(s * 0.66))), color, o);
  }

  /** Upper hemisphere with its rim on `at` (`rings` latitude bands; few = faceted). */
  dome(
    layer: Layer,
    color: ColorLike,
    r: number,
    o: Place & { seg?: number; rings?: number } = {},
  ): this {
    const s = o.seg ?? 16;
    const g = new SphereGeometry(
      r,
      s,
      o.rings ?? Math.max(3, s / 2),
      0,
      Math.PI * 2,
      0,
      Math.PI / 2,
    );
    return this.add(layer, g, color, o);
  }

  /** Torus centered on `at`, lying flat (in the x/z plane) unless rotated. */
  torus(
    layer: Layer,
    color: ColorLike,
    radius: number,
    tube: number,
    o: Place & { arc?: number; seg?: number } = {},
  ): this {
    const g = new TorusGeometry(radius, tube, 6, o.seg ?? 24, o.arc ?? Math.PI * 2).rotateX(
      -Math.PI / 2,
    );
    return this.add(layer, g, color, o);
  }

  /** Flat rectangle facing +z, centered on `at`. */
  quad(layer: Layer, color: ColorLike, w: number, h: number, o: Place = {}): this {
    return this.add(layer, new PlaneGeometry(w, h), color, o);
  }

  /** Flat disc facing up, centered on `at`. */
  disc(layer: Layer, color: ColorLike, r: number, o: Place & { seg?: number } = {}): this {
    return this.add(layer, new CircleGeometry(r, o.seg ?? 20).rotateX(-Math.PI / 2), color, o);
  }

  /** An irregular rock centered on `at`. */
  rock(layer: Layer, color: ColorLike, r: number, o: Place = {}): this {
    const rot: V3 = o.rot ?? [this.range(0, 3), this.range(0, 3), this.range(0, 3)];
    return this.add(layer, new DodecahedronGeometry(r, 0), color, { ...o, rot });
  }

  /** A beam (square or round) from `a` to `b`: girders, legs, braces, pipes. */
  strut(
    layer: Layer,
    color: ColorLike,
    a: V3,
    b: V3,
    thick: number,
    o: { round?: boolean; blink?: Blink } = {},
  ): this {
    const va = new Vector3(...a);
    const d = new Vector3(...b).sub(va);
    const len = d.length();
    const g = o.round
      ? new CylinderGeometry(thick / 2, thick / 2, len, 8)
      : new BoxGeometry(thick, len, thick);
    g.applyQuaternion(tmpQ.setFromUnitVectors(Y, d.normalize()));
    g.translate(va.x + (b[0] - a[0]) / 2, va.y + (b[1] - a[1]) / 2, va.z + (b[2] - a[2]) / 2);
    return this.add(layer, g, color, { blink: o.blink });
  }

  /** A light cone from `apex` along `dir`, fading out over `length` (beams layer). */
  beam(color: ColorLike, apex: V3, dir: V3, length: number, radius: number): this {
    const g = new ConeGeometry(radius, length, 18, 1, true).translate(0, -length / 2, 0);
    // Apex sits at y = 0, the open end at y = -length: fade the color out along it.
    const pos = g.getAttribute('position');
    const c = new Color(color);
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const k = Math.pow(1 + pos.getY(i) / length, 1.5);
      col.set([c.r * k, c.g * k, c.b * k], 3 * i);
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.applyQuaternion(
      tmpQ.setFromUnitVectors(new Vector3(0, -1, 0), new Vector3(...dir).normalize()),
    );
    g.translate(...apex);
    const ng = g.toNonIndexed();
    g.dispose();
    ng.deleteAttribute('uv');
    this.geos.beams.push(ng);
    return this;
  }

  /**
   * A grid of windows on one face of a box of `size` standing on `at` (rotated by `rotY`): lit
   * ones go to the lights layer (steady, a few flickering), dark ones to the body as glass.
   */
  windows(
    size: V3,
    at: V3,
    o: {
      faces: ('front' | 'back' | 'left' | 'right')[];
      rows: number;
      cols: number;
      /** Window size relative to its grid cell. */
      fill?: [number, number];
      /** Height range of the window band (relative to the box height). */
      band?: [number, number];
      lit?: number;
      colors?: string[];
      dark?: string;
      rotY?: number;
    },
  ): this {
    const [w, h, d] = size;
    const [fx, fy] = o.fill ?? [0.55, 0.5];
    const [b0, b1] = o.band ?? [0.1, 0.92];
    const colors = o.colors ?? ['#ffd88a', '#ffe7b3', '#ffc96b', '#cfe8ff'];
    const rotY = o.rotY ?? 0;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    for (const face of o.faces) {
      const along = face === 'front' || face === 'back' ? w : d;
      const out = face === 'front' || face === 'back' ? d / 2 : w / 2;
      const yaw = { front: 0, back: Math.PI, right: Math.PI / 2, left: -Math.PI / 2 }[face];
      const cw = along / o.cols;
      const ch = ((b1 - b0) * h) / o.rows;
      for (let r = 0; r < o.rows; r++) {
        for (let c = 0; c < o.cols; c++) {
          const u = -along / 2 + cw * (c + 0.5);
          const y = b0 * h + ch * (r + 0.5);
          // Local point on the +z face, turned to the face, then by the box's yaw.
          const lx = u * Math.cos(yaw) + (out + 0.002) * Math.sin(yaw);
          const lz = -u * Math.sin(yaw) + (out + 0.002) * Math.cos(yaw);
          const p: V3 = [at[0] + lx * cos + lz * sin, at[1] + y, at[2] - lx * sin + lz * cos];
          const lit = this.rand() < (o.lit ?? 0.65);
          const flicker = lit && this.rand() < 0.06;
          this.quad(
            lit ? 'lights' : 'body',
            lit ? colors[Math.floor(this.rand() * colors.length)]! : (o.dark ?? '#2b3440'),
            cw * fx,
            ch * fy,
            {
              at: p,
              rot: [0, yaw + rotY, 0],
              blink: flicker ? { mode: 'flicker', speed: 0.6 } : undefined,
            },
          );
        }
      }
    }
    return this;
  }

  /**
   * A lofted tube through `rings` (centers along any path, each an ellipse of radii `r` =
   * [side, depth] across the path): tapered limbs, hulls, tails, hoses. `power` > 2 squares the
   * section towards a rounded rectangle (4 = clearly boxy). The side radius lies along `hint`
   * (default +x) projected off the path. Smooth normals unless `flat`; both ends are capped
   * unless `caps` says otherwise. `at` / `rot` / `scale` place the whole tube.
   */
  loft(
    layer: Layer,
    color: ColorLike,
    rings: LoftRing[],
    o: Place & { seg?: number; power?: number; hint?: V3; caps?: [boolean, boolean] } = {},
  ): this {
    return this.add(layer, loftGeometry(rings, o), color, o);
  }

  /** A round hose of radius `r` along a smooth curve through `points` (Catmull-Rom). */
  hose(
    layer: Layer,
    color: ColorLike,
    points: V3[],
    r: number,
    o: Place & { seg?: number; samples?: number } = {},
  ): this {
    const curve = new CatmullRomCurve3(points.map((p) => new Vector3(...p)));
    const n = o.samples ?? Math.max(4, points.length * 3);
    const rings: LoftRing[] = curve
      .getSpacedPoints(n)
      .map((p) => ({ at: [p.x, p.y, p.z] as V3, r }));
    return this.add(layer, loftGeometry(rings, { seg: o.seg ?? 6 }), color, o);
  }

  /**
   * A flat slab with the outline `pts` (x, y; counter-clockwise) and thickness `thick` along z,
   * centered on z = 0, with chamfered edges: armor plates, fins, blades, panels. Faceted.
   */
  plate(
    layer: Layer,
    color: ColorLike,
    pts: [number, number][],
    thick: number,
    o: Place & { bevel?: number } = {},
  ): this {
    const g = this.plateGeo(pts, thick, o.bevel ?? thick * 0.3);
    return this.add(layer, g, color, { flat: true, ...o });
  }

  /** Box of size [w, h, d] with chamfered edges (`bevel`), standing on `at`. */
  bbox(layer: Layer, color: ColorLike, size: V3, bevel: number, o: Place = {}): this {
    const [w, h, d] = size;
    const g = this.plateGeo(
      [
        [-w / 2, 0],
        [w / 2, 0],
        [w / 2, h],
        [-w / 2, h],
      ],
      d,
      bevel,
    );
    return this.add(layer, g, color, { flat: true, ...o });
  }

  private plateGeo(pts: [number, number][], thick: number, b: number): BufferGeometry {
    // The bevel never exceeds a fraction of the outline's smaller side (a long thin slab extruded
    // along its length would otherwise fold over itself).
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const side = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const bevel = Math.min(b, thick * 0.45, side * 0.25);
    const shape = new Shape(pts.map(([x, y]) => new Vector2(x, y)));
    return new ExtrudeGeometry(shape, {
      depth: Math.max(1e-4, thick - 2 * bevel),
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 1,
      curveSegments: 1,
    }).translate(0, 0, -(thick - 2 * bevel) / 2);
  }

  /**
   * A static sub-assembly drawn in its own frame (`build` around the origin), then placed by
   * `at` / `rot` / `scale` and merged into this model's layers: a plate with its scuffs and
   * trim, a pod with its lights. Moving parts and emitters inside it are not supported.
   */
  group(o: Place, build: (b: ModelBuilder) => void): this {
    tmpE.set(...(o.rot ?? [0, 0, 0]));
    tmpQ.setFromEuler(tmpE);
    const m = new Matrix4().compose(
      tmpP.set(...(o.at ?? [0, 0, 0])),
      tmpQ,
      tmpS.set(...(o.scale ?? [1, 1, 1])),
    );
    return this.transform(m, build);
  }

  /** Like `group`, but placed by any matrix (e.g. a scale across an axis). */
  transform(m: Matrix4, build: (b: ModelBuilder) => void): this {
    const sub = new ModelBuilder(Math.floor(this.rand() * 1e9));
    build(sub);
    if (sub.partSpecs.length || sub.emitterSpecs.length)
      throw new Error('ModelBuilder.group: parts and emitters are not supported');
    for (const l of LAYERS) {
      for (const g of sub.geos[l]) {
        g.applyMatrix4(m);
        this.geos[l].push(g);
      }
    }
    return this;
  }

  /** A moving sub-model: `build` draws it around its pivot, `at` places the pivot. */
  part(
    at: V3,
    anim: Anim,
    build: (b: ModelBuilder) => void,
    o: { rot?: V3; seed?: number } = {},
  ): this {
    const b = new ModelBuilder(o.seed ?? Math.floor(this.rand() * 1e9));
    build(b);
    this.partSpecs.push({ at, rot: o.rot, anim, model: b.build() });
    return this;
  }

  /** A particle stream (see `EmitterKind`). Inside a part, it moves with the part. */
  emit(e: EmitterSpec): this {
    this.emitterSpecs.push(e);
    return this;
  }

  build(): ModelSpec {
    const layers: Layers = {};
    for (const l of LAYERS) {
      const list = this.geos[l];
      if (!list.length) continue;
      const g = mergeGeometries(list);
      if (!g) throw new Error(`model layer ${l}: merge failed`);
      for (const p of list) p.dispose();
      g.computeBoundingSphere();
      layers[l] = g;
    }
    return { layers, parts: this.partSpecs, emitters: this.emitterSpecs };
  }
}

/** One ring of a loft: its center and radii ([across along the hint, the other way]). */
export interface LoftRing {
  at: V3;
  r: number | [number, number];
}

/** See `ModelBuilder.loft`. */
export function loftGeometry(
  rings: LoftRing[],
  o: { seg?: number; power?: number; hint?: V3; caps?: [boolean, boolean] } = {},
): BufferGeometry {
  const seg = o.seg ?? 10;
  const e = 2 / (o.power ?? 2);
  const n = rings.length;
  const hint = new Vector3(...(o.hint ?? [1, 0, 0]));
  const alt = new Vector3(0, 0, 1);
  const pos: number[] = [];
  const idx: number[] = [];
  const P = rings.map((r) => new Vector3(...r.at));
  const t = new Vector3();
  const u = new Vector3();
  const v = new Vector3();
  const frames: { t: Vector3; u: Vector3; v: Vector3 }[] = [];
  for (let i = 0; i < n; i++) {
    t.subVectors(P[Math.min(n - 1, i + 1)]!, P[Math.max(0, i - 1)]!).normalize();
    u.copy(hint).addScaledVector(t, -hint.dot(t));
    if (u.lengthSq() < 1e-6) u.copy(alt).addScaledVector(t, -alt.dot(t));
    u.normalize();
    v.crossVectors(t, u);
    frames.push({ t: t.clone(), u: u.clone(), v: v.clone() });
  }
  const ring = (i: number) => {
    const r = rings[i]!.r;
    const [a, b] = typeof r === 'number' ? [r, r] : r;
    const f = frames[i]!;
    for (let j = 0; j < seg; j++) {
      const ang = (j / seg) * Math.PI * 2;
      const c = Math.cos(ang);
      const s = Math.sin(ang);
      const x = Math.sign(c) * Math.pow(Math.abs(c), e) * a;
      const y = Math.sign(s) * Math.pow(Math.abs(s), e) * b;
      const p = P[i]!;
      pos.push(
        p.x + f.u.x * x + f.v.x * y,
        p.y + f.u.y * x + f.v.y * y,
        p.z + f.u.z * x + f.v.z * y,
      );
    }
  };
  for (let i = 0; i < n; i++) ring(i);
  // Winding: outward faces are counter-clockwise (t x u = v, so going round u -> v along +t
  // the quad (i, j), (i, j + 1), (i + 1, j) faces outwards).
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      const c = a + seg;
      const d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
  const [cap0, cap1] = o.caps ?? [true, true];
  const cap = (i: number, end: boolean) => {
    const base = pos.length / 3;
    const p = P[i]!;
    pos.push(p.x, p.y, p.z);
    for (let j = 0; j < seg; j++) {
      const k = (i * seg + j) * 3;
      pos.push(pos[k]!, pos[k + 1]!, pos[k + 2]!);
    }
    for (let j = 0; j < seg; j++) {
      const a = base + 1 + j;
      const b = base + 1 + ((j + 1) % seg);
      if (end) idx.push(base, a, b);
      else idx.push(base, b, a);
    }
  };
  if (cap0) cap(0, false);
  if (cap1) cap(n - 1, true);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Euler rotation that turns +y towards `dir` (to lay a standing primitive along a line). */
export function alignY(dir: V3): V3 {
  const q = new Quaternion().setFromUnitVectors(Y, new Vector3(...dir).normalize());
  const e = new Euler().setFromQuaternion(q);
  return [e.x, e.y, e.z];
}

/** Point at radius `r` and angle `a` on a district plate (the slot layout's convention). */
export function polar(r: number, a: number, y = 0): V3 {
  return [r * Math.cos(a), y, -r * Math.sin(a)];
}

/** Yaw that turns a model's +z towards the plate center from angle `a`. */
export function faceCenter(a: number): number {
  return Math.atan2(-Math.cos(a), Math.sin(a));
}

/** Angle of building slot `i` of `n` on a district plate (see `slotOffset`). */
export function slotAngle(i: number, n: number): number {
  return Math.PI / 2 + (i * 2 * Math.PI) / n;
}

/** Angles halfway between neighboring slots: where upgrades stand. */
export function gapAngles(n: number): number[] {
  const k = Math.max(1, n);
  return Array.from({ length: k }, (_, i) => slotAngle(i, k) + Math.PI / k);
}
