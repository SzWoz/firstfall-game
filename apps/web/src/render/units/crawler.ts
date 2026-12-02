/**
 * Crawler: a brood of five armored swarm bugs of different sizes. Low, elongated bodies of
 * overlapping carapace plates with a spiked spine, six walking legs, a pair of raised scythe
 * claws, snapping mandibles and amber eyes; glowing green weak points show between the plates
 * and in the sac under the tail. Fixed creature colors (fauna has no faction palette).
 */
import { envelope, ramp, wobble, type ClipCtx, type ClipSet, type Pose } from './animations';
import { RigBuilder, type FigureBuilder } from './rig';
import { defineUnitModel } from './types';

const ROLES = [
  'root',
  'body',
  'abdomen',
  'head',
  'mandL',
  'mandR',
  'clawL',
  'clawR',
  'leg0',
  'leg1',
  'leg2',
  'leg3',
  'leg4',
  'leg5',
] as const;
type R = (typeof ROLES)[number];
type P = Pose<R>;

const PI = Math.PI;

const CHITIN = '#3e2b41';
const PLATE = '#6a4366';
const PLATE_EDGE = '#8a5f80';
const BELLY = '#9a7560';
const BONE = '#cdbb98';
const BONE_DARK = '#8f7c60';
const GLOW = '#a8ff3e';
const EYE = '#ffae1f';
const ICHOR = '#9be33f';

/** Legs: [side (-1 left, +1 right), z of the hip]. Indices 0-2 left front to back, 3-5 right. */
const LEGS: [number, number][] = [
  [-1, 0.16],
  [-1, -0.03],
  [-1, -0.21],
  [1, 0.16],
  [1, -0.03],
  [1, -0.21],
];
const LEG_ROLES = ['leg0', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5'] as const;
/** Tripod gait: these legs move together, the others half a cycle later. */
const TRIPOD_A = new Set([0, 4, 2]);

/** The brood (meters, front +z) and the size of each bug. */
const BROOD: { at: [number, number, number]; s: number }[] = [
  { at: [0, 0, 0.35], s: 1.25 },
  { at: [-0.95, 0, -0.2], s: 0.95 },
  { at: [0.95, 0, -0.3], s: 1.0 },
  { at: [-0.3, 0, -1.05], s: 0.72 },
  { at: [0.55, 0, 0.95], s: 0.66 },
];

function bug(f: FigureBuilder<R>) {
  const spikes = f.chance(0.7);
  f.bone('body', null, [0, 0.55, 0], (b) => {
    b.sphere('body', CHITIN, 0.27, { at: [0, -0.02, 0.02], scale: [1, 0.55, 1.25], seg: 10 });
    b.sphere('body', BELLY, 0.22, { at: [0, -0.08, 0.02], scale: [1, 0.4, 1.2], seg: 8 });
    // Overlapping dorsal plates, front to back, with glowing seams between them.
    for (let i = 0; i < 3; i++) {
      const z = 0.22 - i * 0.2;
      b.prism('metal', i % 2 ? PLATE : PLATE_EDGE, 7, 0.24 - i * 0.015, 0.07, {
        at: [0, 0.08 - i * 0.005, z],
        rot: [-0.25, 0, 0],
        scale: [1.05, 1, 0.75],
        rTop: 0.17,
      });
      if (i > 0)
        for (const sx of [-1, 1])
          b.sphere('lights', GLOW, 0.035, {
            at: [0.18 * sx, 0.05, z + 0.1],
            seg: 6,
            blink: { mode: 'pulse', speed: 0.5 + 0.2 * i },
          });
      if (spikes || i === 0)
        b.cone('body', BONE_DARK, 0.04, 0.2 - i * 0.03, {
          at: [0, 0.12, z - 0.02],
          rot: [-0.6, 0, 0],
          seg: 5,
        });
    }
    // Spurs on the flanks.
    for (const sx of [-1, 1])
      b.cone('body', BONE_DARK, 0.03, 0.14, {
        at: [0.22 * sx, 0.02, 0.05],
        rot: [0, 0, -sx * 1.2],
        seg: 5,
      });
  });
  f.bone('abdomen', 'body', [0, 0.03, -0.3], (b) => {
    const segs: [number, number, number][] = [
      [0.23, 0.02, -0.17],
      [0.19, 0.06, -0.4],
      [0.13, 0.11, -0.59],
    ];
    segs.forEach(([r, y, z], i) => {
      b.sphere('body', CHITIN, r, { at: [0, y, z], scale: [1, 0.68, 1.1], seg: 9 });
      b.prism('metal', PLATE, 6, r * 0.85, 0.05, {
        at: [0, y + r * 0.5, z],
        rot: [-0.2, 0, 0],
        rTop: r * 0.6,
      });
      b.torus('lights', GLOW, r * 0.82, 0.012, {
        at: [0, y - 0.02, z + r * 0.75],
        rot: [PI / 2, 0, 0],
        seg: 12,
        blink: { mode: 'pulse', speed: 0.7, phase: i * 0.25 },
      });
    });
    b.cone('body', BONE, 0.055, 0.26, { at: [0, 0.14, -0.68], rot: [-1.15, 0, 0], seg: 6 });
    b.sphere('lights', GLOW, 0.09, {
      at: [0, -0.04, -0.42],
      scale: [1, 0.7, 1.3],
      seg: 8,
      blink: { mode: 'pulse', speed: 0.9 },
    });
  });
  f.bone('head', 'body', [0, 0.03, 0.34], (b) => {
    b.sphere('body', CHITIN, 0.15, { at: [0, 0, 0.08], scale: [1.05, 0.72, 1.3], seg: 9 });
    b.prism('metal', PLATE_EDGE, 6, 0.13, 0.05, {
      at: [0, 0.06, 0.05],
      rot: [-0.35, 0, 0],
      rTop: 0.07,
    });
    // A crest of backward spines and four amber eyes.
    for (let i = 0; i < 3; i++)
      b.cone('body', BONE_DARK, 0.025, 0.16, {
        at: [(i - 1) * 0.06, 0.08, 0.02],
        rot: [-1.0, 0, (i - 1) * -0.4],
        seg: 5,
      });
    for (const sx of [-1, 1]) {
      b.sphere('lights', EYE, 0.026, { at: [0.07 * sx, 0.05, 0.2], seg: 6 });
      b.sphere('lights', EYE, 0.018, { at: [0.11 * sx, 0.02, 0.15], seg: 6 });
    }
  });
  for (const [role, sx] of [
    ['mandL', -1],
    ['mandR', 1],
  ] as const)
    f.bone(role, 'head', [0.07 * sx, -0.04, 0.22], (b) => {
      b.strut('body', BONE, [0, 0, 0], [0.05 * sx, -0.02, 0.1], 0.035, { round: true });
      b.strut('body', BONE, [0.05 * sx, -0.02, 0.1], [-0.02 * sx, -0.03, 0.2], 0.028, {
        round: true,
      });
      b.cone('body', BONE, 0.018, 0.06, {
        at: [-0.02 * sx, -0.03, 0.2],
        rot: [PI / 2, 0, 0.8 * sx],
        seg: 5,
      });
    });
  for (const [role, sx] of [
    ['clawL', -1],
    ['clawR', 1],
  ] as const)
    f.bone(role, 'body', [0.2 * sx, 0.06, 0.24], (b) => {
      // A raised scythe: armored upper limb, then a serrated blade hanging forward.
      const elbow: [number, number, number] = [0.1 * sx, 0.34, 0.1];
      b.strut('body', CHITIN, [0, 0, 0], elbow, 0.07, { round: true });
      b.sphere('metal', PLATE, 0.05, { at: elbow, seg: 7 });
      b.strut('body', BONE, elbow, [0.08 * sx, 0.06, 0.42], 0.05);
      for (let i = 1; i < 4; i++) {
        const k = i / 4;
        b.cone('body', BONE_DARK, 0.014, 0.06, {
          at: [0.1 * sx - 0.02 * k * sx, 0.34 - 0.28 * k, 0.1 + 0.32 * k],
          rot: [-0.6, 0, 0],
          seg: 4,
        });
      }
      b.cone('body', BONE, 0.025, 0.1, { at: [0.08 * sx, 0.06, 0.42], rot: [2.2, 0, 0], seg: 5 });
    });
  LEGS.forEach(([sx, z], i) => {
    f.bone(LEG_ROLES[i]!, 'body', [0.19 * sx, -0.05, z], (b) => {
      const spread = z * 0.6;
      const knee: [number, number, number] = [0.28 * sx, 0.22, spread];
      const foot: [number, number, number] = [0.5 * sx, -0.5, spread * 1.8];
      b.strut('body', CHITIN, [0, 0, 0], knee, 0.055, { round: true });
      b.cone('metal', PLATE, 0.03, 0.1, { at: knee, rot: [0, 0, -sx * 0.4], seg: 5 });
      b.strut('body', PLATE_EDGE, knee, foot, 0.035, { round: true });
      b.sphere('body', BONE_DARK, 0.02, { at: foot, seg: 5 });
    });
  });
}

function buildBrood() {
  const rig = new RigBuilder<R>(ROLES, 913);
  for (const { at, s } of BROOD) rig.figure('root', at, s, (f) => bug(f));
  return rig.build();
}

// ---------------------------------------------------------------------------------------------
// Clips

/** Six legs in a tripod gait at phase `ph`; `amp` swings, `lift` raises the stepping feet. */
function gait(p: P, ph: number, amp: number, lift: number) {
  LEGS.forEach(([sx], i) => {
    const q = ph + (TRIPOD_A.has(i) ? 0 : PI);
    const swing = amp * Math.sin(q);
    const up = lift * Math.max(0, Math.cos(q));
    p.addRot(LEG_ROLES[i]!, 0, -sx * swing, sx * up);
  });
  p.addOff('body', 0, 0.02 * Math.abs(Math.sin(2 * ph)))
    .addRot('body', 0, 0, 0.04 * Math.sin(ph))
    .addRot('abdomen', 0, 0.12 * Math.sin(ph * 0.5));
}

/** Mandibles open by `k` (0 shut), with a nervous twitch. */
function mandibles(p: P, c: ClipCtx, k: number, twitch = 1) {
  const tw = twitch * 0.25 * Math.pow(Math.max(0, Math.sin(c.time * 6.5 + c.seed * 20)), 8);
  const open = k + tw + 0.04 * Math.sin(c.time * 23 + c.seed * 5) * twitch;
  p.addRot('mandL', 0, -open).addRot('mandR', 0, open);
}

function personal(p: P, c: ClipCtx) {
  p.rot('root', 0, (c.seed - 0.5) * 0.8);
}

/** All legs folded up (`k` 1) or splayed down (`k` -1). */
function legsLift(p: P, k: number) {
  LEGS.forEach(([sx], i) => p.addRot(LEG_ROLES[i]!, 0, 0, sx * k));
}

const idle = (p: P, c: ClipCtx) => {
  personal(p, c);
  const br = Math.sin(c.time * 1.3 + c.seed * 7);
  p.addOff('body', 0, 0.015 * br)
    .addRot('abdomen', 0.06 * br + 0.04 * wobble(c.time * 0.5, c.seed))
    .addRot('head', 0.08 * wobble(c.time * 0.6, c.seed + 2), 0.35 * wobble(c.time * 0.4, c.seed))
    .addRot('clawL', 0.08 * Math.sin(c.time * 0.8 + c.seed * 3))
    .addRot('clawR', 0.08 * Math.sin(c.time * 0.8 + c.seed * 3 + 1.2));
  mandibles(p, c, 0.1);
  // Now and then one leg taps the ground.
  const k = Math.floor(c.time * 0.7 + c.seed * 6) % 6;
  const tap = Math.max(0, Math.sin((c.time * 0.7 + c.seed * 6) * 2 * PI));
  const [sx] = LEGS[k]!;
  p.addRot(LEG_ROLES[k]!, 0, 0, sx * 0.3 * tap);
};

const walkMap = (p: P, c: ClipCtx) => {
  personal(p, c);
  gait(p, c.time * 2 * PI * 2.6 + c.seed * 2, 0.34, 0.32);
  p.addRot('clawL', -0.15).addRot('clawR', -0.15);
  mandibles(p, c, 0.1);
};

const walkBattle = (p: P, c: ClipCtx) => {
  personal(p, c);
  gait(p, c.time * 2 * PI * 4.2 + c.seed * 2, 0.44, 0.38);
  p.addOff('body', 0, -0.07)
    .addRot('body', 0.12)
    .addRot('head', -0.1)
    .addRot('clawL', -0.35)
    .addRot('clawR', -0.35)
    .addRot('abdomen', -0.1);
  legsLift(p, 0.12);
  mandibles(p, c, 0.25);
};

/** Rear up, then lunge and strike with both claws at `impact`, then recover. */
function lunge(p: P, c: ClipCtx, impact: number, len: number) {
  personal(p, c);
  const t = c.t - c.seed * 0.12;
  const rear = ramp(t, 0, impact - 0.15) * (1 - ramp(t, impact - 0.12, impact));
  const strike = ramp(t, impact - 0.14, impact) * (1 - ramp(t, impact + 0.1, len));
  p.addRot('body', -0.4 * rear + 0.28 * strike)
    .addOff('body', 0, 0.1 * rear - 0.05 * strike)
    .addOff('root', 0, 0, -0.08 * rear + 0.38 * strike)
    .addRot('head', 0.2 * rear - 0.15 * strike)
    .addRot('clawL', -0.75 * rear + 1.25 * strike)
    .addRot('clawR', -0.75 * rear + 1.25 * strike)
    .addRot('abdomen', 0.25 * rear - 0.2 * strike);
  legsLift(p, -0.15 * rear + 0.1 * strike);
  gait(p, t * 30, 0.12 * strike, 0.15 * strike);
  mandibles(p, c, 0.55 * rear + 0.1 * strike, 0.3);
}

const attackMap = (p: P, c: ClipCtx) => lunge(p, c, 0.5, 1.5);
const attackBattle = (p: P, c: ClipCtx) => lunge(p, c, 0.5, 1.3);

const hurt = (p: P, c: ClipCtx) => {
  personal(p, c);
  const e = envelope(c.t - c.seed * 0.06, 0.05, 0.7);
  const side = c.seed < 0.5 ? -1 : 1;
  p.addOff('root', 0, 0, -0.14 * e)
    .addRot('body', -0.15 * e, 0, 0.28 * side * e + 0.06 * e * Math.sin(c.t * 45))
    .addRot('head', -0.3 * e, 0.3 * side * e)
    .addRot('clawL', -0.5 * e)
    .addRot('clawR', -0.4 * e)
    .addRot('abdomen', 0.3 * e);
  legsLift(p, -0.22 * e);
  mandibles(p, c, 0.6 * e);
};

const block = (p: P, c: ClipCtx) => {
  personal(p, c);
  const e = envelope(c.t - c.seed * 0.05, 0.1, 0.8);
  // Head down behind the raised carapace, claws crossed in front, tail curled over.
  p.addRot('body', 0.28 * e)
    .addOff('body', 0, -0.09 * e)
    .addRot('head', 0.3 * e)
    .addRot('clawL', 0.7 * e, -0.45 * e)
    .addRot('clawR', 0.7 * e, 0.45 * e)
    .addRot('abdomen', -0.45 * e);
  legsLift(p, 0.15 * e);
  mandibles(p, c, 0, 0.2);
};

const cover = (p: P, c: ClipCtx) => {
  personal(p, c);
  const br = Math.sin(c.time * 1.1 + c.seed * 7);
  p.addOff('body', 0, -0.17 + 0.01 * br)
    .addRot('body', 0.06)
    .addRot('clawL', 0.45)
    .addRot('clawR', 0.45)
    .addRot('abdomen', 0.12 + 0.04 * br)
    .addRot('head', 0, 0.45 * wobble(c.time * 0.3, c.seed));
  legsLift(p, 0.3);
  mandibles(p, c, 0.05, 0.6);
};

const death = (p: P, c: ClipCtx) => {
  const t = c.t - c.seed * 0.1;
  const side = c.seed < 0.5 ? -1 : 1;
  const flip = ramp(t, 0, 0.45);
  const curl = ramp(t, 0.1, 0.7);
  const twitch = (1 - ramp(t, 0.5, 1.1)) * Math.sin(t * 38);
  personal(p, c);
  p.addRot('body', 0, 0, side * 2.7 * flip)
    .addOff('body', 0, 0.12 * Math.sin(PI * flip) - 0.32 * flip)
    .addRot('clawL', 1.1 * curl)
    .addRot('clawR', 1.1 * curl)
    .addRot('abdomen', 0.6 * curl)
    .addRot('head', 0.4 * curl);
  legsLift(p, 0.95 * curl + 0.12 * twitch);
  mandibles(p, c, 0.5 * curl, 0);
  const gone = ramp(t, 1.0, 1.7);
  p.addOff('root', 0, -0.3 * gone).scale('root', 1 - gone);
};

const CLIPS: ClipSet<R> = {
  idle,
  walkMap,
  walkBattle,
  attackMap,
  attackBattle,
  hurt,
  block,
  cover,
  death,
};

export const CRAWLER_MODEL = defineUnitModel<R>({
  roles: ROLES,
  build: buildBrood,
  base: () => {},
  clips: CLIPS,
  colors: 'fauna',
  size: 0.72,
  hit: [1.7, 1.2],
  fx: {
    hurt: {
      kind: 'mist',
      at: [0, 0.6, 0.2],
      size: 0.12,
      grow: 0.6,
      spread: 0.55,
      rise: 0.6,
      gravity: 1.1,
      opacity: 0.95,
      count: 24,
      rate: 1.4,
      color: ICHOR,
      color2: '#4a7413',
    },
    attack: {
      kind: 'dust',
      at: [0, 0.05, 0.8],
      size: 0.28,
      spread: 0.6,
      rise: 0.25,
      count: 14,
      rate: 0.9,
    },
    death: {
      kind: 'mist',
      at: [0, 0.4, 0],
      size: 0.14,
      grow: 0.8,
      spread: 0.7,
      rise: 0.45,
      gravity: 0.8,
      opacity: 0.9,
      count: 20,
      rate: 0.9,
      color: ICHOR,
      color2: '#3b5c10',
    },
    walk: {
      kind: 'dust',
      at: [0, 0.03, -0.3],
      size: 0.22,
      spread: 0.8,
      rise: 0.15,
      count: 12,
      rate: 0.8,
      opacity: 0.3,
    },
  },
});
