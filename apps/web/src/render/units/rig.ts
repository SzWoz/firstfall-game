/**
 * Rigged unit models: a squad is one skinned model whose bones are the parts of every figure
 * (body, head, arms, legs, weapon...). Each bone's geometry is drawn with the procedural model
 * kit (`ModelBuilder`, same primitives, layers and materials as districts and buildings) in the
 * bone's own space, then everything is merged into one geometry per layer with rigid skin
 * weights, so a whole squad costs one draw call per layer and animating it is one transform per
 * bone. Visual only. Units: meters of a figure (a marine is about 1.8 tall), +y up, front +z.
 */
import { BufferAttribute, Euler, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LAYERS, ModelBuilder, mulberry, type Layer, type Layers, type V3 } from '../models/kit';

export interface BoneDef {
  name: string;
  /** Index of the parent bone; -1 for the squad root. */
  parent: number;
  /** Rest position relative to the parent (already scaled by the figure's size). */
  at: V3;
  /** Rest orientation (euler, relative to the parent). */
  rot: V3;
}

export interface FigureRig<R extends string = string> {
  /** Bone index per role. */
  bones: Record<R, number>;
  /** Size of the figure (size variants); clip offsets are scaled by it. */
  scale: number;
}

export interface UnitRig<R extends string = string> {
  bones: BoneDef[];
  /** Inverse rest matrices of the bones (relative to the squad root). */
  inverses: Matrix4[];
  /** The roles every figure has, in pose order. */
  roles: readonly R[];
  figures: FigureRig<R>[];
  layers: Layers;
}

/** Builds the bones of one figure; see `RigBuilder.figure`. */
export interface FigureBuilder<R extends string> {
  /**
   * A bone `role` under `parent` (a role of this figure, or the figure's root when omitted)
   * at `at` (figure meters, before the size scale); `build` draws its geometry around the pivot.
   */
  bone(
    role: R,
    parent: R | null,
    at: V3,
    build: (b: ModelBuilder) => void,
    o?: { rot?: V3 },
  ): FigureBuilder<R>;
  /** Random number in [a, b) for per-figure variation (deterministic). */
  range(a: number, b: number): number;
  /** Deterministic coin flip with probability `p`. */
  chance(p: number): boolean;
}

interface PendingGeo {
  bone: number;
  layers: Layers;
}

const tmpQ = new Quaternion();
const tmpE = new Euler();
const tmpS = new Vector3();
const tmpP = new Vector3();

/** Collects the figures of a squad and merges them into one rigged model. */
export class RigBuilder<R extends string> {
  private bones: BoneDef[] = [];
  private world: Matrix4[] = [];
  private geos: PendingGeo[] = [];
  private figures: FigureRig<R>[] = [];
  private seed: number;

  constructor(
    private readonly roles: readonly R[],
    seed = 1,
  ) {
    this.seed = seed;
  }

  private addBone(name: string, parent: number, at: V3, rot: V3): number {
    const i = this.bones.length;
    this.bones.push({ name, parent, at, rot });
    tmpE.set(...rot);
    tmpQ.setFromEuler(tmpE);
    const local = new Matrix4().compose(tmpP.set(...at), tmpQ, tmpS.set(1, 1, 1));
    this.world.push(
      parent < 0 ? local : new Matrix4().multiplyMatrices(this.world[parent]!, local),
    );
    return i;
  }

  /**
   * A figure standing at `at` on the squad's ground, `scale` times its authored size. The figure
   * gets a `root` bone at its feet (role `rootRole`); add the rest with `bone`.
   */
  figure(rootRole: R, at: V3, scale: number, build: (f: FigureBuilder<R>) => void): this {
    const bones = {} as Record<R, number>;
    const rand = mulberry(this.seed + this.figures.length * 7919);
    bones[rootRole] = this.addBone(`${this.figures.length}.${rootRole}`, -1, at, [0, 0, 0]);
    const fb: FigureBuilder<R> = {
      bone: (role, parent, p, draw, o = {}) => {
        const parentIdx = bones[parent ?? rootRole];
        if (parentIdx === undefined) throw new Error(`rig: unknown parent bone ${parent}`);
        const idx = this.addBone(
          `${this.figures.length}.${role}`,
          parentIdx,
          [p[0] * scale, p[1] * scale, p[2] * scale],
          o.rot ?? [0, 0, 0],
        );
        bones[role] = idx;
        const mb = new ModelBuilder(Math.floor(rand() * 1e9));
        draw(mb);
        const spec = mb.build();
        // Scale the bone's geometry to the figure's size around its pivot.
        if (scale !== 1) for (const g of Object.values(spec.layers)) g?.scale(scale, scale, scale);
        this.geos.push({ bone: idx, layers: spec.layers });
        return fb;
      },
      range: (a, b) => a + (b - a) * rand(),
      chance: (p) => rand() < p,
    };
    build(fb);
    for (const r of this.roles)
      if (bones[r] === undefined) throw new Error(`rig: figure without bone ${r}`);
    this.figures.push({ bones, scale });
    return this;
  }

  build(): UnitRig<R> {
    const perLayer: Record<Layer, BufferGeometry[]> = {
      body: [],
      metal: [],
      glass: [],
      lights: [],
      beams: [],
    };
    for (const { bone, layers } of this.geos) {
      for (const l of LAYERS) {
        const g = layers[l];
        if (!g) continue;
        g.applyMatrix4(this.world[bone]!);
        const n = g.getAttribute('position').count;
        const idx = new Uint16Array(4 * n);
        const w = new Float32Array(4 * n);
        for (let v = 0; v < n; v++) {
          idx[4 * v] = bone;
          w[4 * v] = 1;
        }
        g.setAttribute('skinIndex', new BufferAttribute(idx, 4));
        g.setAttribute('skinWeight', new BufferAttribute(w, 4));
        perLayer[l].push(g);
      }
    }
    const layers: Layers = {};
    for (const l of LAYERS) {
      const list = perLayer[l];
      if (!list.length) continue;
      const g = mergeGeometries(list);
      if (!g) throw new Error(`unit rig layer ${l}: merge failed`);
      for (const p of list) p.dispose();
      g.computeBoundingSphere();
      layers[l] = g;
    }
    return {
      bones: this.bones,
      inverses: this.world.map((m) => m.clone().invert()),
      roles: this.roles,
      figures: this.figures,
      layers,
    };
  }
}
