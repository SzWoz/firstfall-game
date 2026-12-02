/**
 * Marine: a squad of five colonial line infantry. Poor, mass-produced kit, not power armor:
 * padded fatigues, flak vests, simple helmets with visors, rebreathers, backpacks and pouches,
 * cheap taped-up rifles; the squad leader carries a radio with an antenna, and the others wear
 * whatever the depot had (scavenged helmets, odd vests, a light machine gun, a bandage).
 * Uniform accents (shoulder pads, stripes, armbands) come from the faction palette.
 */
import { shade, mix, type ModelBuilder, type V3 } from '../models/kit';
import type { Tones } from '../models/palette';
import { envelope, ramp, wobble, type ClipCtx, type ClipSet, type Pose } from './animations';
import { RigBuilder, type FigureBuilder } from './rig';
import { defineUnitModel } from './types';

const ROLES = [
  'root',
  'hips',
  'legL',
  'kneeL',
  'legR',
  'kneeR',
  'torso',
  'head',
  'armL',
  'armR',
  'gun',
  'flash',
] as const;
type R = (typeof ROLES)[number];
type P = Pose<R>;

const PI = Math.PI;

interface Kit {
  lead?: boolean;
  /** Shoulder pads: both, the left only, none. */
  pads: 'both' | 'left' | 'none';
  helmet: 'issue' | 'scavenged';
  vest: 'issue' | 'scavenged';
  gun: 'rifle' | 'lmg';
  bandage?: boolean;
  sleeves?: boolean;
  skin: string;
}

/** Formation (meters, front +z) and gear of the five figures; index 0 is the leader. */
const SQUAD: { at: V3; kit: Kit }[] = [
  {
    at: [0, 0, 0.45],
    kit: {
      lead: true,
      pads: 'both',
      helmet: 'issue',
      vest: 'issue',
      gun: 'rifle',
      skin: '#c99c7a',
    },
  },
  {
    at: [-0.56, 0, 0.06],
    kit: {
      pads: 'none',
      helmet: 'scavenged',
      vest: 'issue',
      gun: 'rifle',
      bandage: true,
      skin: '#8a5c43',
    },
  },
  {
    at: [0.57, 0, 0.0],
    kit: { pads: 'left', helmet: 'issue', vest: 'issue', gun: 'lmg', skin: '#e1b997' },
  },
  {
    at: [-0.29, 0, -0.52],
    kit: { pads: 'both', helmet: 'issue', vest: 'scavenged', gun: 'rifle', skin: '#b98563' },
  },
  {
    at: [0.33, 0, -0.5],
    kit: {
      pads: 'none',
      helmet: 'issue',
      vest: 'issue',
      gun: 'rifle',
      sleeves: true,
      skin: '#6b4a35',
    },
  },
];

interface Colors {
  fatigue: string;
  fatigueDk: string;
  vest: string;
  vestDk: string;
  scav: string;
  accent: string;
  accentDk: string;
  helmet: string;
  rustHelmet: string;
  webbing: string;
  pouch: string;
  boots: string;
  mask: string;
  filter: string;
  gunMetal: string;
  polymer: string;
  tape: string;
  pack: string;
  bedroll: string;
  visor: string;
  glow: string;
  canister: string;
}

function colors(t: Tones): Colors {
  const hex = (c: { getHexString(): string }) => `#${c.getHexString()}`;
  const fatigue = hex(mix('#6f7a5c', t.frame, 0.22));
  const vest = hex(mix('#968c6c', t.worn, 0.3));
  return {
    fatigue,
    fatigueDk: hex(shade(fatigue, 0.72)),
    vest,
    vestDk: hex(shade(vest, 0.78)),
    scav: '#6e5843',
    accent: hex(t.accent),
    accentDk: hex(t.accentDark),
    helmet: hex(mix('#747c63', t.frame, 0.3)),
    rustHelmet: hex(mix(t.rust, '#5a5246', 0.35)),
    webbing: '#3b382b',
    pouch: '#5e5a43',
    boots: '#2c251d',
    mask: '#232629',
    filter: '#50555a',
    gunMetal: '#30343a',
    polymer: '#463d31',
    tape: hex(t.tarp),
    pack: '#656c50',
    bedroll: hex(mix(t.tarp, '#6b6350', 0.4)),
    visor: hex(mix(t.glow, '#0c1820', 0.6)),
    glow: hex(t.glow),
    canister: hex(t.metal),
  };
}

// Where the hands are (arm space): the rifle's grip in the right hand, the left hand on the
// handguard. The rifle points forward and a little left, across the body (low ready).
const ELBOW_R: V3 = [-0.02, -0.25, 0.05];
const HAND_R: V3 = [-0.1, -0.3, 0.22];
const ELBOW_L: V3 = [0.05, -0.25, 0.08];
const HAND_L: V3 = [0.27, -0.34, 0.38];
const GUN_REST: V3 = [0.15, -0.36, 0];

function leg(f: FigureBuilder<R>, c: Colors, side: 'L' | 'R', k: Kit) {
  const sx = side === 'L' ? -1 : 1;
  f.bone(side === 'L' ? 'legL' : 'legR', 'hips', [0.09 * sx, -0.07, 0], (b) => {
    b.capsule('body', c.fatigue, 0.068, 0.27, { at: [0, -0.2, 0] });
    // Cargo pocket on the outside of the thigh.
    b.box('body', c.fatigueDk, [0.035, 0.1, 0.09], { at: [0.06 * sx, -0.3, 0] });
    if (side === 'R' && k.lead)
      b.box('body', c.webbing, [0.05, 0.12, 0.08], { at: [0.07, -0.2, -0.01] });
  });
  f.bone(side === 'L' ? 'kneeL' : 'kneeR', side === 'L' ? 'legL' : 'legR', [0, -0.42, 0], (b) => {
    b.box('body', k.pads === 'none' ? c.vestDk : c.accentDk, [0.1, 0.09, 0.05], {
      at: [0, -0.06, 0.045],
    });
    b.capsule('body', c.fatigue, 0.058, 0.25, { at: [0, -0.2, 0] });
    b.cyl('body', c.webbing, 0.066, 0.066, 0.06, { at: [0, -0.37, 0], seg: 8 });
    b.box('body', c.boots, [0.115, 0.1, 0.25], { at: [0, -0.43, 0.035] });
    b.box('body', '#17130f', [0.12, 0.025, 0.26], { at: [0, -0.44, 0.035] });
  });
}

function torso(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('torso', 'hips', [0, 0.06, 0], (b) => {
    const vest = k.vest === 'scavenged' ? c.scav : c.vest;
    b.box('body', c.fatigue, [0.34, 0.46, 0.2], { at: [0, 0, 0] });
    // Flak vest with plates, a collar, the faction stripe and chest pouches.
    b.box('body', vest, [0.38, 0.3, 0.26], { at: [0, 0.1, 0], flat: true });
    b.box('body', shade(vest, 0.8), [0.3, 0.05, 0.24], { at: [0, 0.4, 0] });
    b.box('body', shade(vest, 0.88), [0.2, 0.18, 0.012], { at: [0, 0.16, 0.131] });
    if (k.vest === 'issue') b.box('body', c.accent, [0.386, 0.03, 0.266], { at: [0, 0.33, 0] });
    else b.box('body', c.tape, [0.08, 0.2, 0.27], { at: [-0.1, 0.12, 0], rot: [0, 0, 0.4] });
    for (let i = 0; i < 3; i++)
      b.box('body', c.pouch, [0.075, 0.08, 0.04], { at: [-0.1 + 0.1 * i, 0.12, 0.13] });
    b.box('body', c.webbing, [0.05, 0.5, 0.272], { at: [0.11, 0.0, 0], rot: [0, 0, -0.35] });
    // Backpack with a bedroll and the rebreather's tank and hose.
    const big = k.gun === 'lmg';
    b.box('body', c.pack, [0.3, big ? 0.4 : 0.34, big ? 0.19 : 0.16], {
      at: [0, 0.05, big ? -0.205 : -0.19],
    });
    b.box('body', shade(c.pack, 0.82), [0.31, 0.06, 0.17], { at: [0, 0.36, -0.19] });
    b.box('body', c.webbing, [0.02, 0.36, 0.17], { at: [-0.08, 0.04, -0.19] });
    b.box('body', c.webbing, [0.02, 0.36, 0.17], { at: [0.08, 0.04, -0.19] });
    b.cyl('body', c.bedroll, 0.06, 0.06, 0.32, {
      at: [0.16, 0.45, -0.2],
      rot: [0, 0, PI / 2],
      seg: 10,
    });
    b.cyl('metal', c.canister, 0.04, 0.04, 0.26, { at: [-0.18, 0.06, -0.25], seg: 10 });
    b.cyl('metal', shade(c.canister, 0.6), 0.025, 0.025, 0.03, {
      at: [-0.18, 0.32, -0.25],
      seg: 8,
    });
    b.strut('metal', c.mask, [-0.18, 0.34, -0.25], [-0.12, 0.47, -0.08], 0.022, { round: true });
    b.strut('metal', c.mask, [-0.12, 0.47, -0.08], [-0.06, 0.52, 0.06], 0.022, { round: true });
    if (k.lead) {
      // Radio and antenna, with a blinking tip.
      b.box('metal', '#3a3f3a', [0.1, 0.16, 0.08], { at: [0.19, 0.08, -0.22] });
      b.quad('lights', c.glow, 0.03, 0.015, { at: [0.241, 0.2, -0.2], rot: [0, PI / 2, 0] });
      b.strut('metal', '#22262a', [0.2, 0.24, -0.24], [0.25, 1.05, -0.32], 0.012, {
        round: true,
      });
      b.sphere('lights', '#ff3b2f', 0.022, {
        at: [0.25, 1.06, -0.32],
        blink: { mode: 'blink', speed: 0.8 },
      });
    }
    if (big)
      b.cyl('metal', c.gunMetal, 0.07, 0.07, 0.08, {
        at: [0.12, -0.02, -0.33],
        rot: [PI / 2, 0, 0],
        seg: 12,
      });
  });
}

function head(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('head', 'torso', [0, 0.49, 0], (b) => {
    b.cyl('body', c.fatigueDk, 0.056, 0.062, 0.07, { at: [0, -0.01, 0], seg: 10 });
    b.sphere('body', k.skin, 0.1, { at: [0, 0.14, 0], seg: 12 });
    const helmet = k.helmet === 'scavenged' ? c.rustHelmet : c.helmet;
    b.dome('body', helmet, 0.13, {
      at: [0, 0.15, -0.005],
      seg: 12,
      rings: 5,
      scale: [1, 0.95, 1.08],
      flat: true,
    });
    b.cyl('body', shade(helmet, 0.8), 0.138, 0.14, 0.026, { at: [0, 0.13, -0.005], seg: 12 });
    if (k.helmet === 'issue') b.box('body', c.accent, [0.03, 0.02, 0.25], { at: [0, 0.27, -0.01] });
    else b.box('body', c.tape, [0.27, 0.03, 0.05], { at: [0, 0.2, 0.03], rot: [0, 0.3, 0] });
    // Visor, its frame, the rebreather mask and its two filters.
    b.box('glass', c.visor, [0.2, 0.065, 0.05], { at: [0, 0.125, 0.082] });
    b.box('body', '#2a2d30', [0.21, 0.012, 0.056], { at: [0, 0.19, 0.082] });
    b.box('body', c.mask, [0.1, 0.07, 0.06], { at: [0, 0.035, 0.075] });
    for (const sx of [-1, 1])
      b.cyl('metal', c.filter, 0.03, 0.03, 0.045, {
        at: [0.05 * sx, 0.07, 0.1],
        rot: [0, 0, (-sx * PI) / 2],
        seg: 10,
      });
    b.quad('lights', c.glow, 0.05, 0.008, { at: [0, 0.135, 0.108], blink: { mode: 'steady' } });
    if (k.lead)
      b.sphere('lights', c.glow, 0.014, {
        at: [-0.13, 0.17, 0.02],
        blink: { mode: 'pulse', speed: 0.6 },
      });
  });
}

function arms(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const pad = (b: ModelBuilder) => {
    b.dome('body', c.accent, 0.078, { at: [0, -0.03, 0], scale: [1, 0.75, 1.1], seg: 10 });
    b.box('body', c.accentDk, [0.02, 0.05, 0.05], { at: [0, -0.06, 0.06] });
  };
  const sleeve = k.sleeves ? k.skin : c.fatigue;
  f.bone('armL', 'torso', [-0.22, 0.41, 0], (b) => {
    if (k.pads !== 'none') pad(b);
    b.capsule('body', c.fatigue, 0.05, 0.16, { at: [0, -0.13, 0] });
    if (k.bandage) b.cyl('body', '#e9e4d6', 0.056, 0.056, 0.05, { at: [0, -0.15, 0], seg: 8 });
    else b.cyl('body', c.accent, 0.053, 0.053, 0.035, { at: [0, -0.09, 0], seg: 8 });
    b.strut('body', sleeve, ELBOW_L, HAND_L, 0.08, { round: true });
    b.sphere('body', '#2b2a26', 0.045, { at: HAND_L, seg: 8 });
  });
  f.bone('armR', 'torso', [0.22, 0.41, 0], (b) => {
    if (k.pads === 'both') pad(b);
    b.capsule('body', c.fatigue, 0.05, 0.16, { at: [0, -0.13, 0] });
    b.strut('body', sleeve, ELBOW_R, HAND_R, 0.08, { round: true });
    b.sphere('body', '#2b2a26', 0.045, { at: HAND_R, seg: 8 });
  });
  const lmg = k.gun === 'lmg';
  f.bone(
    'gun',
    'armR',
    HAND_R,
    (b) => {
      b.box('body', c.polymer, [0.035, 0.08, 0.04], { at: [0, -0.08, -0.01], rot: [-0.3, 0, 0] });
      b.box('metal', c.gunMetal, [0.055, 0.085, 0.28], { at: [0, -0.02, -0.06] });
      b.box('body', c.polymer, [0.045, 0.07, 0.2], { at: [0, -0.045, -0.3] });
      b.box('body', '#1d1b18', [0.05, 0.09, 0.02], { at: [0, -0.06, -0.4] });
      b.box('body', c.polymer, [0.06, 0.06, 0.2], { at: [0, -0.01, 0.17] });
      b.box('body', c.tape, [0.066, 0.068, 0.03], { at: [0, -0.015, 0.13] });
      b.cyl('metal', c.gunMetal, 0.013, 0.013, lmg ? 0.3 : 0.2, {
        at: [0, 0.02, 0.27],
        rot: [PI / 2, 0, 0],
        seg: 8,
      });
      b.cyl('metal', '#1a1c1f', 0.021, 0.021, 0.05, {
        at: [0, 0.02, lmg ? 0.56 : 0.47],
        rot: [PI / 2, 0, 0],
        seg: 8,
      });
      if (lmg) {
        b.cyl('metal', c.gunMetal, 0.06, 0.06, 0.05, {
          at: [0.025, -0.09, 0.03],
          rot: [0, 0, PI / 2],
          seg: 12,
        });
        b.strut('metal', '#1a1c1f', [-0.03, 0, 0.42], [-0.06, -0.12, 0.47], 0.012);
        b.strut('metal', '#1a1c1f', [0.03, 0, 0.42], [0.06, -0.12, 0.47], 0.012);
      } else
        b.box('metal', '#1d1f22', [0.04, 0.13, 0.06], { at: [0, -0.14, 0.05], rot: [0.25, 0, 0] });
      b.box('metal', '#1d1f22', [0.03, 0.035, 0.07], { at: [0, 0.065, -0.02] });
      b.quad('lights', '#ff5a3c', 0.012, 0.012, { at: [0, 0.085, -0.056], rot: [0, PI, 0] });
    },
    { rot: GUN_REST },
  );
  f.bone('flash', 'gun', [0, 0.02, lmg ? 0.62 : 0.53], (b) => {
    b.cone('lights', '#ffc94d', 0.05, 0.2, { at: [0, 0, 0], rot: [PI / 2, 0, 0], seg: 7 });
    b.quad('lights', '#fff0b3', 0.26, 0.07, { at: [0, 0, 0.1], rot: [0, PI / 2, 0] });
    b.quad('lights', '#fff0b3', 0.07, 0.26, { at: [0, 0, 0.1], rot: [PI / 2, 0, 0] });
    b.sphere('lights', '#fffbe8', 0.04, { at: [0, 0, 0.02], seg: 8 });
  });
}

function buildMarines(t: Tones) {
  const c = colors(t);
  const rig = new RigBuilder<R>(ROLES, 4242);
  SQUAD.forEach(({ at, kit }, i) => {
    const s = [1.02, 0.98, 1.0, 1.03, 0.96][i] ?? 1;
    rig.figure('root', at, s, (f) => {
      f.bone('hips', null, [0, 0.92, 0], (b) => {
        b.box('body', c.fatigue, [0.32, 0.2, 0.2], { at: [0, -0.13, 0] });
        b.box('body', c.webbing, [0.35, 0.05, 0.23], { at: [0, -0.02, 0] });
        for (const sx of [-1, 1])
          b.box('body', c.pouch, [0.07, 0.07, 0.05], { at: [0.1 * sx, -0.07, 0.11] });
        b.box('body', c.pouch, [0.12, 0.08, 0.05], { at: [0, -0.07, -0.12] });
        b.cyl('metal', '#55594a', 0.035, 0.035, 0.1, { at: [0.18, -0.09, -0.04], seg: 8 });
      });
      leg(f, c, 'L', kit);
      leg(f, c, 'R', kit);
      torso(f, c, kit);
      head(f, c, kit);
      arms(f, c, kit);
    });
  });
  return rig.build();
}

// ---------------------------------------------------------------------------------------------
// Clips

/** Rifle raised to the shoulder: 0 = low ready, 1 = aiming along the facing. */
function aim(p: P, k: number) {
  p.addRot('armL', -0.62 * k)
    .addRot('armR', -0.62 * k)
    .addRot('gun', 0.42 * k)
    .addRot('torso', 0, 0.36 * k)
    .addRot('head', 0.05 * k, -0.3 * k);
}

/** Muzzle flash and recoil while firing: bursts every `period` seconds within [from, to). */
function fire(p: P, t: number, from: number, to: number, period: number) {
  if (t < from || t >= to) return;
  const ph = ((t - from) / period) % 1;
  if (ph < 0.35) {
    p.scale('flash', 1.3 + 0.6 * Math.sin(t * 90));
    p.addRot('armL', -0.06).addRot('armR', -0.06).addRot('torso', -0.03);
  }
}

/** Legs, knees and hips of a walking stride at phase `ph`. */
function stride(p: P, ph: number, amp: number, lift: number, bias = 0) {
  const s = Math.sin(ph);
  const cph = Math.cos(ph);
  p.addRot('legL', bias - amp * s)
    .addRot('legR', bias + amp * s)
    .addRot('kneeL', -bias * 0.9 + 0.12 + lift * Math.max(0, cph))
    .addRot('kneeR', -bias * 0.9 + 0.12 + lift * Math.max(0, -cph))
    .addOff('hips', 0, 0.025 * Math.abs(cph) - 0.02)
    .addRot('torso', 0, 0.07 * s)
    .addRot('armL', 0.05 * s)
    .addRot('armR', 0.05 * s);
}

/** Slight per-figure difference in where they stand and look. */
function personal(p: P, c: ClipCtx) {
  p.rot('root', 0, (c.seed - 0.5) * 0.5).off('root', (c.seed - 0.5) * 0.1, 0, 0);
}

function breathe(p: P, c: ClipCtx, k = 1) {
  const br = Math.sin(c.time * 1.7 + c.seed * 6.3);
  p.addRot('torso', 0.025 * br * k).addOff('hips', 0, 0.004 * br * k);
}

/** Kneeling (left knee up, right knee down). */
function kneel(p: P, k: number) {
  p.addOff('hips', 0, -0.42 * k, -0.06 * k)
    .addRot('legL', -1.45 * k)
    .addRot('kneeL', 1.45 * k)
    .addRot('legR', -0.12 * k)
    .addRot('kneeR', 1.55 * k)
    .addRot('torso', 0.22 * k);
}

const idle = (p: P, c: ClipCtx) => {
  personal(p, c);
  breathe(p, c);
  const look = wobble(c.time * 0.3, c.seed);
  p.addRot('head', 0.06 * wobble(c.time * 0.2, c.seed + 3), (c.i === 0 ? 0.9 : 0.55) * look);
  // Weight shift from one leg to the other and the rifle drifting a little.
  const shift = Math.sin(c.time * 0.45 + c.seed * 9);
  p.addRot('hips', 0, 0, 0.035 * shift)
    .addRot('legL', 0, 0, -0.035 * shift)
    .addRot('legR', 0, 0, -0.035 * shift)
    .addRot('torso', 0, 0, -0.03 * shift);
  p.addRot('armR', 0.04 * wobble(c.time * 0.5, c.seed + 1));
  p.addRot('armL', 0.04 * wobble(c.time * 0.5, c.seed + 1));
  // Now and then one of them glances down the sights.
  const glance = envelope(((c.time * 0.11 + c.seed * 3.7) % 1) * 9, 0.6, 2.2);
  aim(p, 0.6 * glance);
};

const walkMap = (p: P, c: ClipCtx) => {
  personal(p, c);
  const ph = c.time * 2 * PI * 1.8 + c.seed * 0.9;
  stride(p, ph, 0.45, 0.75);
  p.addRot('torso', 0.07).addRot('head', -0.04, 0.15 * wobble(c.time * 0.4, c.seed));
};

const walkBattle = (p: P, c: ClipCtx) => {
  personal(p, c);
  const ph = c.time * 2 * PI * 2.5 + c.seed * 1.3;
  p.addOff('hips', 0, -0.16).addRot('torso', 0.38).addRot('head', -0.3);
  stride(p, ph, 0.5, 0.7, -0.4);
  aim(p, 0.65);
};

function volley(p: P, c: ClipCtx, impact: number, len: number) {
  personal(p, c);
  breathe(p, c, 0.5);
  const lag = c.seed * 0.2;
  const k = ramp(c.t, 0, impact - 0.15) * (1 - ramp(c.t, len - 0.35, len));
  aim(p, k);
  p.addOff('hips', 0, -0.05 * k)
    .addRot('legL', -0.15 * k)
    .addRot('kneeL', 0.2 * k);
  fire(p, c.t, impact - 0.06 + lag, impact + 0.34 + lag, c.i === 2 ? 0.09 : 0.14);
}

const attackMap = (p: P, c: ClipCtx) => volley(p, c, 0.45, 1.5);
const attackBattle = (p: P, c: ClipCtx) => volley(p, c, 0.5, 1.3);

const hurt = (p: P, c: ClipCtx) => {
  personal(p, c);
  const e = envelope(c.t - c.seed * 0.08, 0.06, 0.7);
  const side = c.seed < 0.5 ? -1 : 1;
  p.addRot('torso', -0.38 * e, 0, 0.25 * side * e)
    .addOff('hips', 0, -0.05 * e, -0.07 * e)
    .addRot('head', -0.35 * e, 0.2 * side * e)
    .addRot('armL', 0.35 * e)
    .addRot('armR', 0.25 * e)
    .addRot('gun', 0.3 * e)
    .addRot('legR', -0.25 * e)
    .addRot('kneeR', 0.4 * e);
};

const block = (p: P, c: ClipCtx) => {
  personal(p, c);
  const e = envelope(c.t - c.seed * 0.06, 0.1, 0.8);
  p.addOff('hips', 0, -0.26 * e)
    .addRot('torso', 0.5 * e)
    .addRot('head', 0.45 * e)
    .addRot('legL', -0.6 * e)
    .addRot('kneeL', 1.0 * e)
    .addRot('legR', -0.45 * e)
    .addRot('kneeR', 0.85 * e)
    .addRot('armL', -1.1 * e, 0, -0.2 * e)
    .addRot('armR', -0.5 * e);
};

const cover = (p: P, c: ClipCtx) => {
  personal(p, c);
  breathe(p, c, 0.6);
  kneel(p, 1);
  // Every few seconds a figure peeks over the cover with its rifle up.
  const cyc = (c.time * 0.22 + c.seed * 5.1) % 1;
  const peek = envelope(cyc * 4.5, 0.3, 1.4);
  p.addOff('hips', 0, 0.14 * peek).addRot('torso', -0.15 * peek);
  aim(p, 0.3 + 0.7 * peek);
  p.addRot('head', 0.15 * (1 - peek), 0.4 * wobble(c.time * 0.35, c.seed) * (1 - peek));
};

const death = (p: P, c: ClipCtx) => {
  personal(p, c);
  const t = c.t;
  const back = c.seed < 0.6;
  const buckle = ramp(t, 0, 0.25);
  const fall = ramp(t, 0.12, 0.62);
  p.addOff('hips', 0, -0.25 * buckle)
    .addRot('legL', -0.5 * buckle)
    .addRot('legR', -0.3 * buckle)
    .addRot('kneeL', 0.9 * buckle)
    .addRot('kneeR', 0.7 * buckle)
    .addRot('root', (back ? -1.3 : 1.35) * fall)
    .addOff('root', 0, 0.12 * fall, (back ? -0.2 : 0.2) * fall)
    .addRot('torso', (back ? -0.2 : 0.2) * fall, 0, (c.seed - 0.5) * 0.6 * fall)
    .addRot('head', (back ? -0.4 : 0.3) * fall, (c.seed - 0.5) * fall)
    .addRot('armL', (back ? -1.4 : 0.6) * fall, 0, -0.4 * fall)
    .addRot('armR', (back ? -0.9 : 0.4) * fall, 0, 0.5 * fall)
    .addRot('gun', 0.9 * fall);
  // Then they sink into the ground and are gone.
  const gone = ramp(t, 1.0, 1.75);
  p.addOff('root', 0, -0.35 * gone).scale('root', 1 - gone);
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

export const MARINE_MODEL = defineUnitModel<R>({
  roles: ROLES,
  build: buildMarines,
  base: (p) => p.scale('flash', 0),
  clips: CLIPS,
  colors: 'faction',
  size: 1,
  hit: [1.2, 1.8],
  fx: {
    hurt: {
      kind: 'sparks',
      at: [0, 1.1, 0.2],
      size: 0.09,
      spread: 0.45,
      rise: 0.5,
      gravity: 0.9,
      count: 22,
      rate: 1.6,
    },
    attack: {
      kind: 'smoke',
      at: [0, 1.25, 1.1],
      size: 0.12,
      grow: 2.2,
      rise: 0.5,
      spread: 0.35,
      count: 14,
      rate: 0.9,
      opacity: 0.32,
      drift: [0, 0, 0.2],
      color: '#9b968d',
      color2: '#d4d0c8',
    },
    death: {
      kind: 'dust',
      at: [0, 0.05, 0],
      size: 0.3,
      spread: 0.7,
      rise: 0.35,
      count: 16,
      rate: 0.7,
    },
  },
});
