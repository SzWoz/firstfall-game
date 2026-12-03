/**
 * One squad on screen: the shared rig of its type drawn as skinned meshes (one per material
 * layer) over its own bones, posed every frame by the type's clips. Holds the animation state
 * machine (state changes, one-shot clips falling back to the rest state, short cross-fades,
 * figures falling as hp drops) and the particle bursts. Visual only.
 */
import type { UnitTypeId } from '@firstfall/sim/types';
import {
  Bone,
  DoubleSide,
  Euler,
  Group,
  Matrix4,
  Points,
  Quaternion,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
  Vector3,
  type Material,
} from 'three';
import {
  BEAM_MATERIAL,
  BODY_MATERIAL,
  emitterGeometry,
  emitterMaterial,
  GLASS_MATERIAL,
  LAYERS,
  METAL_MATERIAL,
  type EmitterSpec,
  type Layer,
} from '../models/kit';
import type { ModelPalette } from '../models/palette';
import {
  hash01,
  ONE_SHOT,
  Pose,
  POSE_STRIDE,
  type AnimationId,
  type RestAnimation,
} from './animations';
import type { UnitRig } from './rig';
import type { UnitFx, UnitModelDef } from './types';
import { UNIT_MODELS, unitRig } from './unitModels';

/** Clock of the unit shaders (seconds, wrapped), set by every squad each frame. */
export const UNIT_TIME = { value: 0 };

/** Cross-fade between two clips of a figure (seconds). */
const BLEND = 0.18;
/** How fast a squad turns to its facing (per second). */
const TURN_RATE = 7;
/**
 * Slowest stride while a walk clip plays (meters per second): a walk forced on a squad that
 * stands still still steps.
 */
const MIN_WALK_SPEED = 0.4;
/** A jump longer than this in one frame (meters) is a teleport (a new placement), not a walk. */
const MAX_STEP = 6;

export interface SquadAnimProps {
  /** The clip to play. */
  state: AnimationId;
  /** Change it to restart the same state (a second hit, the next shot). */
  stateKey?: string | number;
  /** Seconds the state had already been running when it started (to sync with a playback). */
  stateAge?: number;
  /** Plays a looping state only this long (e.g. a walk while the map position moves). */
  duration?: number;
  /** What follows a one-shot clip or a bounded state (default idle). */
  rest?: RestAnimation;
  /** 0..1: fewer figures stand as hp drops (0 = all down). */
  hpFrac: number;
  /** Yaw of the squad's front (+z) in its parent's frame; unset keeps the current one. */
  facing?: number;
  /** 0..1: sinks the squad into the ground (fading out). */
  fade?: number;
}

const SKIN_LIGHTS_VERTEX = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  uniform float uSeed;
  uniform float uTime;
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
    #include <begin_vertex>
    #include <skinbase_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
  }
`;

const SKIN_LIGHTS_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vI;
  void main() {
    gl_FragColor = vec4(vColor * vI * 1.5, 1.0);
    #include <colorspace_fragment>
  }
`;

/** The self-lit layer of a skinned squad (the kit's blink modes, plus skinning). */
export function skinnedLightsMaterial(seed: number): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: SKIN_LIGHTS_VERTEX,
    fragmentShader: SKIN_LIGHTS_FRAGMENT,
    vertexColors: true,
    side: DoubleSide,
    uniforms: { uTime: UNIT_TIME, uSeed: { value: seed } },
  });
}

const SHARED: Record<Exclude<Layer, 'lights'>, Material> = {
  body: BODY_MATERIAL,
  metal: METAL_MATERIAL,
  glass: GLASS_MATERIAL,
  beams: BEAM_MATERIAL,
};

const noRaycast = () => {};
const IDENTITY = new Matrix4();
const tmpE = new Euler();
const tmpQ = new Quaternion();
const tmpP = new Vector3();
const tmpS = new Vector3();

/** Dev builds: live squads by seed (`unitSeed(id)`), to inspect their clips from the console. */
export const DEV_SQUADS = new Map<number, SquadInstance>();
/** Dev builds: `window.__squadForce = { state: 'death', stateKey: 1 }` makes every squad play a
 * clip (to check the animations); `null` gives control back. */
type DevWindow = { __squads?: typeof DEV_SQUADS; __squadForce?: Partial<SquadAnimProps> | null };
if (import.meta.env.DEV) (window as unknown as DevWindow).__squads = DEV_SQUADS;

interface FxSlot {
  kind: keyof UnitFx;
  points: Points;
  material: ShaderMaterial;
}

export class SquadInstance {
  /** Add this to the scene (meters of the figures; scale it to the view). */
  readonly group = new Group();
  private readonly def: UnitModelDef;
  private readonly rig: UnitRig;
  private readonly bones: Bone[];
  private readonly restP: Vector3[];
  private readonly restQ: Quaternion[];
  private readonly skeleton: Skeleton;
  private readonly lights: ShaderMaterial;
  private readonly fx: FxSlot[] = [];
  private readonly pose: Pose;
  private readonly cur: Float32Array[];
  private readonly from: Float32Array[];
  private readonly blendAt: number[];
  private readonly clipSig: string[];
  private readonly downAt: (number | null)[];
  private readonly figSeed: number[];
  private stateSig = '';
  private start = 0;
  private first = true;
  private yaw = 0;
  private last = 0;
  /** World position of the squad last frame (null before the first frame). */
  private lastPos: Vector3 | null = null;
  /** Meters walked over the ground (see `ClipCtx.dist`). */
  private walked = 0;
  private readonly seed: number;
  /** Dev builds: the clips this squad switched to, in order. */
  readonly history: AnimationId[] = [];
  /** What the squad plays (for debugging: `DEV_SQUADS` in dev builds). */
  debug: { state: AnimationId; clip: AnimationId; t: number } = {
    state: 'idle',
    clip: 'idle',
    t: 0,
  };

  constructor(type: UnitTypeId, palette: ModelPalette, seed: number) {
    this.def = UNIT_MODELS[type];
    this.rig = unitRig(type, palette);
    const rig = this.rig;
    this.restP = rig.bones.map((b) => new Vector3(...b.at));
    this.restQ = rig.bones.map((b) => new Quaternion().setFromEuler(new Euler(...b.rot)));
    this.bones = rig.bones.map((d, i) => {
      const b = new Bone();
      b.name = d.name;
      b.position.copy(this.restP[i]!);
      b.quaternion.copy(this.restQ[i]!);
      return b;
    });
    rig.bones.forEach((d, i) =>
      (d.parent < 0 ? this.group : this.bones[d.parent]!).add(this.bones[i]!),
    );
    this.skeleton = new Skeleton(this.bones, rig.inverses);
    this.lights = skinnedLightsMaterial(seed);
    for (const l of LAYERS) {
      const g = rig.layers[l];
      if (!g) continue;
      const mesh = new SkinnedMesh(g, l === 'lights' ? this.lights : SHARED[l]);
      mesh.bind(this.skeleton, IDENTITY);
      mesh.frustumCulled = false;
      mesh.raycast = noRaycast;
      this.group.add(mesh);
    }
    for (const kind of ['hurt', 'attack', 'death', 'walk'] as const) {
      const spec: EmitterSpec | undefined = this.def.fx[kind];
      if (!spec) continue;
      const material = emitterMaterial(spec, seed);
      material.uniforms.uTime = UNIT_TIME;
      const points = new Points(emitterGeometry(spec), material);
      points.visible = false;
      points.frustumCulled = false;
      points.raycast = noRaycast;
      this.group.add(points);
      this.fx.push({ kind, points, material });
    }
    const index = {} as Record<string, number>;
    rig.roles.forEach((r, i) => (index[r] = i));
    this.pose = new Pose(index, rig.roles.length);
    const n = rig.figures.length;
    const size = rig.roles.length * POSE_STRIDE;
    this.cur = Array.from({ length: n }, () => new Float32Array(size));
    this.from = Array.from({ length: n }, () => new Float32Array(size));
    this.blendAt = Array.from({ length: n }, () => -1e9);
    this.clipSig = Array.from({ length: n }, () => '');
    this.downAt = Array.from({ length: n }, () => null);
    this.figSeed = Array.from({ length: n }, (_, i) => hash01(seed * 1000 + i * 13.7));
    this.seed = seed;
  }

  /** Poses the squad at `now` (seconds, performance clock). */
  update(now: number, props: SquadAnimProps): void {
    const force = import.meta.env.DEV ? (window as unknown as DevWindow).__squadForce : null;
    if (force) props = { ...props, ...force };
    const dt = this.first ? 0 : Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    const { state, rest = 'idle' } = props;
    const sig = `${state}|${props.stateKey ?? ''}`;
    if (sig !== this.stateSig) {
      this.stateSig = sig;
      this.start = now - (props.stateAge ?? 0);
    }
    let clip: AnimationId = state;
    let t = now - this.start;
    let clipStart = this.start;
    const len = ONE_SHOT[state] ?? props.duration;
    if (state !== 'death' && len !== undefined && t >= len) {
      clip = rest;
      t -= len;
      clipStart += len;
    }

    // Facing and fading of the whole squad.
    if (props.facing !== undefined) {
      if (this.first) this.yaw = props.facing;
      else {
        let d = props.facing - this.yaw;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        this.yaw += d * (1 - Math.exp(-dt * TURN_RATE));
      }
    }
    this.group.rotation.y = this.yaw;
    if (import.meta.env.DEV && this.debug.clip !== clip) this.history.push(clip);
    this.debug = { state, clip, t };
    if (import.meta.env.DEV) DEV_SQUADS.set(this.seed, this);
    const fade = props.fade ?? 1;
    this.group.position.y = -(1 - fade) * 0.6;

    // Ground covered since the last frame, in figure meters: drives the walk clips' strides.
    this.group.getWorldPosition(tmpP);
    this.group.getWorldScale(tmpS);
    const moved = this.lastPos ? tmpP.distanceTo(this.lastPos) / Math.max(1e-6, tmpS.x) : 0;
    if (this.lastPos) this.lastPos.copy(tmpP);
    else this.lastPos = tmpP.clone();
    if (clip === 'walkMap' || clip === 'walkBattle')
      this.walked += Math.max(moved > MAX_STEP ? 0 : moved, MIN_WALK_SPEED * dt);

    const figs = this.rig.figures;
    const n = figs.length;
    const standing =
      state === 'death' || props.hpFrac <= 0
        ? 0
        : Math.min(n, Math.max(1, Math.ceil(n * props.hpFrac - 1e-6)));
    const deathLen = ONE_SHOT.death ?? 1.8;
    let lastFall = -1;
    for (let i = 0; i < n; i++) {
      const down = i >= standing;
      if (!down) this.downAt[i] = null;
      else if (this.downAt[i] === null)
        this.downAt[i] = this.first ? -1e9 : state === 'death' ? this.start + 0.11 * i : now;
      const fig = figs[i]!;
      const da = this.downAt[i] ?? null;
      const figClip: AnimationId = da !== null ? 'death' : clip;
      const ft = da !== null ? now - da : t;
      if (da !== null && ft >= deathLen) {
        this.hide(fig.bones.root ?? 0);
        continue;
      }
      if (da !== null && ft < 1.2 && ft >= 0) lastFall = i;
      const p = this.pose.reset();
      this.def.base(p);
      this.def.clips[figClip](p, {
        t: Math.max(0, ft),
        time: now,
        seed: this.figSeed[i]!,
        i,
        n,
        dist: this.walked / fig.scale,
      });
      const target = p.v;
      const cs = `${figClip}|${da !== null ? da : ONE_SHOT[figClip] ? clipStart : ''}`;
      const cur = this.cur[i]!;
      if (this.first) {
        cur.set(target);
        this.clipSig[i] = cs;
      } else if (cs !== this.clipSig[i]) {
        this.clipSig[i] = cs;
        this.from[i]!.set(cur);
        this.blendAt[i] = now;
      }
      const k = Math.min(1, (now - this.blendAt[i]!) / BLEND);
      if (k >= 1) cur.set(target);
      else {
        const f = this.from[i]!;
        const e = k * k * (3 - 2 * k);
        for (let j = 0; j < cur.length; j++) cur[j] = f[j]! + (target[j]! - f[j]!) * e;
      }
      this.apply(fig.bones, fig.scale, cur);
    }

    // Particle bursts.
    const attacking = clip === 'attackMap' || clip === 'attackBattle';
    for (const slot of this.fx) {
      let on = false;
      if (slot.kind === 'hurt') on = clip === 'hurt' && t < 0.6;
      else if (slot.kind === 'attack') on = attacking && t > 0.4 && t < 1.0;
      else if (slot.kind === 'walk') on = clip === 'walkMap' || clip === 'walkBattle';
      else if (slot.kind === 'death' && lastFall >= 0) {
        on = true;
        const root = this.bones[figs[lastFall]!.bones.root ?? 0]!;
        slot.points.position.set(root.position.x, 0, root.position.z);
      }
      slot.points.visible = on;
    }
    this.first = false;
  }

  private hide(root: number) {
    this.bones[root]!.scale.setScalar(0);
  }

  private apply(roles: Record<string, number>, scale: number, v: Float32Array) {
    const list = this.rig.roles;
    for (let j = 0; j < list.length; j++) {
      const bi = roles[list[j]!]!;
      const bone = this.bones[bi]!;
      const o = j * POSE_STRIDE;
      const rp = this.restP[bi]!;
      bone.position.set(rp.x + v[o]! * scale, rp.y + v[o + 1]! * scale, rp.z + v[o + 2]! * scale);
      tmpE.set(v[o + 3]!, v[o + 4]!, v[o + 5]!);
      bone.quaternion.copy(this.restQ[bi]!).multiply(tmpQ.setFromEuler(tmpE));
      bone.scale.setScalar(Math.max(0, v[o + 6]!));
    }
  }

  dispose(): void {
    if (DEV_SQUADS.get(this.seed) === this) DEV_SQUADS.delete(this.seed);
    this.skeleton.dispose();
    this.lights.dispose();
    for (const f of this.fx) f.material.dispose();
  }
}

/** A stable 0..1 seed from a unit id. */
export function unitSeed(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}
