/**
 * Marine: a squad of five colonial conscripts, centuries from now. Cheap, mass-produced and
 * worn, but space gear: sealed environment suits with ribbed, segmented joints, vacuum helmets
 * with a glowing visor strip and a rebreather jaw, air hoses to a compact life-support pack with
 * status lights, angular faceted armor plates (chest, shoulders, knees, shins) that are scuffed,
 * patched and mismatched, and coil-gun rifles with a glowing power cell and a lit coil barrel.
 * The leader has a long antenna on the pack and a small holo drone hovering over him. Faction
 * paint (stripes, plates, pauldrons) and the glow come from the palette.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { alignY, mix, shade, type ColorLike, type ModelBuilder, type V3 } from '../models/kit';
import type { Tones } from '../models/palette';
import {
  clamp01,
  envelope,
  ramp,
  wobble,
  type ClipCtx,
  type ClipSet,
  type Pose,
} from './animations';
import { RigBuilder, type FigureBuilder } from './rig';
import { defineUnitModel } from './types';

const ROLES = [
  'root',
  'hips',
  'legL',
  'kneeL',
  'footL',
  'legR',
  'kneeR',
  'footR',
  'torso',
  'pack',
  'ant',
  'head',
  'armL',
  'foreL',
  'armR',
  'foreR',
  'gun',
  'flash',
  'drone',
] as const;
type R = (typeof ROLES)[number];
type P = Pose<R>;

const PI = Math.PI;

type PlateKind = 'issue' | 'scav' | 'paint';
type ShinKind = 'long' | 'short' | 'bare';

interface Kit {
  lead?: boolean;
  helmet: 'issue' | 'old';
  crest?: boolean;
  /** Left and right pauldron (null: none). */
  pauldrons: [PlateKind | null, PlateKind | null];
  chest: PlateKind;
  shins: [ShinKind, ShinKind];
  knees: [boolean, boolean];
  gun: 'rifle' | 'heavy';
  sling?: 'bag' | 'cutter' | 'cells';
  /** Sealant patches on the suit. */
  patch?: boolean;
  /** Hazard tape round the helmet. */
  tape?: boolean;
}

/** Formation (meters, front +z) and gear of the five figures; index 0 is the leader. */
const SQUAD: { at: V3; s: number; kit: Kit }[] = [
  {
    at: [0, 0, 0.45],
    s: 1.02,
    kit: {
      lead: true,
      helmet: 'issue',
      crest: true,
      pauldrons: ['paint', 'paint'],
      chest: 'issue',
      shins: ['long', 'long'],
      knees: [true, true],
      gun: 'rifle',
    },
  },
  {
    at: [-0.58, 0, 0.05],
    s: 0.97,
    kit: {
      helmet: 'old',
      pauldrons: ['scav', null],
      chest: 'issue',
      shins: ['short', 'long'],
      knees: [true, false],
      gun: 'rifle',
      sling: 'bag',
      patch: true,
    },
  },
  {
    at: [0.6, 0, -0.02],
    s: 1.04,
    kit: {
      helmet: 'issue',
      pauldrons: ['issue', 'paint'],
      chest: 'issue',
      shins: ['long', 'long'],
      knees: [true, true],
      gun: 'heavy',
      sling: 'cells',
    },
  },
  {
    at: [-0.3, 0, -0.55],
    s: 1.0,
    kit: {
      helmet: 'issue',
      tape: true,
      pauldrons: [null, null],
      chest: 'scav',
      shins: ['bare', 'short'],
      knees: [false, true],
      gun: 'rifle',
      sling: 'cutter',
    },
  },
  {
    at: [0.34, 0, -0.52],
    s: 0.95,
    kit: {
      helmet: 'old',
      tape: true,
      pauldrons: [null, 'issue'],
      chest: 'paint',
      shins: ['long', 'bare'],
      knees: [true, true],
      gun: 'rifle',
      sling: 'bag',
      patch: true,
    },
  },
];

interface Colors {
  suit: string;
  suitLt: string;
  joint: string;
  rubber: string;
  plate: string;
  plateDk: string;
  scav: string;
  scavDk: string;
  old: string;
  accent: string;
  accentDk: string;
  glow: string;
  visor: string;
  glass: string;
  metal: string;
  gunmetal: string;
  dark: string;
  shell: string;
  coil: string;
  tarp: string;
  sealant: string;
}

const hex = (c: ColorLike) => (typeof c === 'string' ? c : `#${c.getHexString()}`);

function colors(t: Tones): Colors {
  const suit = mix(t.frame, '#7d846c', 0.62);
  const plate = shade(mix(t.worn, t.hull, 0.1), 0.86);
  const scav = mix(t.worn, t.rust, 0.5);
  return {
    suit: hex(suit),
    suitLt: hex(shade(suit, 1.3)),
    joint: hex(mix(suit, '#15171a', 0.55)),
    rubber: '#1b1d20',
    plate: hex(plate),
    plateDk: hex(shade(plate, 0.68)),
    scav: hex(scav),
    scavDk: hex(shade(scav, 0.7)),
    old: hex(mix('#8a8676', t.rust, 0.22)),
    accent: hex(t.accent),
    accentDk: hex(t.accentDark),
    glow: hex(t.glow),
    visor: hex(mix(t.glow, '#ffffff', 0.25)),
    glass: hex(mix(t.glow, '#06121a', 0.82)),
    metal: hex(t.metal),
    gunmetal: hex(mix(t.dark, t.metal, 0.32)),
    dark: hex(t.dark),
    shell: hex(mix(t.worn, t.frame, 0.45)),
    coil: hex(mix('#b4733d', t.metal, 0.2)),
    tarp: hex(t.tarp),
    sealant: '#c9b98a',
  };
}

function plateColor(c: Colors, k: PlateKind): string {
  return k === 'scav' ? c.scav : k === 'paint' ? c.accent : c.plate;
}

/** A few scuffs and chips on a plate face (plate-local xy, front face at `z`). */
function scuffs(b: ModelBuilder, w: number, y0: number, y1: number, z: number, color: string) {
  const n = 2 + Math.floor(b.range(0, 3));
  for (let i = 0; i < n; i++)
    b.quad('body', color, b.range(0.008, 0.03), b.range(0.004, 0.012), {
      at: [b.range(-w * 0.35, w * 0.35), b.range(y0, y1), z + 0.0015],
      rot: [0, 0, b.range(-0.6, 0.6)],
    });
}

/**
 * Ribbed rubber rings of a segmented suit joint: `n` rounded bands of radius `r` from `at`
 * along `dir` (unit vector), `gap` apart.
 */
function ribs(b: ModelBuilder, color: string, at: V3, dir: V3, r: number, n: number, gap: number) {
  const w = gap * 0.42;
  for (let i = 0; i < n; i++) {
    const p = (k: number): V3 => [
      at[0] + dir[0] * (i * gap + k),
      at[1] + dir[1] * (i * gap + k),
      at[2] + dir[2] * (i * gap + k),
    ];
    b.loft(
      'body',
      color,
      [
        { at: p(-w), r: r * 0.9 },
        { at: p(-w * 0.5), r },
        { at: p(w * 0.5), r },
        { at: p(w), r: r * 0.9 },
      ],
      { seg: 12, caps: [false, false] },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Skeleton layout (figure meters, front +z)

const HIPS: V3 = [0, 0.96, 0];
const LEG = 0.41;
const SHIN = 0.39;
const SHOULDER_L: V3 = [-0.205, 0.385, 0];
const SHOULDER_R: V3 = [0.205, 0.385, 0];
/** Right arm: elbow by the side, the hand on the rifle's grip (arm space). */
const ELBOW_R: V3 = [0.0, -0.27, -0.06];
const HAND_R: V3 = [-0.12, -0.29, 0.16];
/** The rifle at low ready (rotation in the right hand), pointing forward, down and across. */
const GUN_REST: V3 = [0.5, -0.5, 0];
/** Left hand on the rifle's fore grip and the left elbow below it (rifle space). */
const GRIP_L: V3 = [0, -0.035, 0.23];
/** Left elbow (left arm space): low by the side, a little forward. */
const ELBOW_L: V3 = [0.08, -0.25, 0.14];

// ---------------------------------------------------------------------------------------------
// Geometry

function pelvis(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('hips', null, HIPS, (b) => {
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, 0.07, 0], r: [0.148, 0.1] },
        { at: [0, -0.03, 0], r: [0.162, 0.108] },
        { at: [0, -0.12, 0.0], r: [0.15, 0.1] },
        { at: [0, -0.17, 0.0], r: [0.1, 0.08] },
      ],
      { seg: 16, power: 2.6 },
    );
    // Utility belt with a lit buckle, pouches, spare cells and a rear pack.
    b.loft(
      'body',
      c.rubber,
      [
        { at: [0, 0.025, 0], r: [0.17, 0.115] },
        { at: [0, -0.03, 0], r: [0.172, 0.117] },
      ],
      { seg: 16, power: 2.8 },
    );
    b.bbox('metal', c.gunmetal, [0.075, 0.05, 0.03], 0.006, { at: [0, -0.03, 0.115] });
    b.quad('lights', c.glow, 0.035, 0.008, { at: [0, -0.005, 0.131], blink: { mode: 'pulse', speed: 0.4 } });
    for (const sx of [-1, 1]) {
      b.bbox('body', c.suitLt, [0.055, 0.065, 0.04], 0.008, {
        at: [0.085 * sx, -0.06, 0.1],
        rot: [0, 0.35 * sx, 0],
      });
      b.box('body', c.rubber, [0.058, 0.012, 0.042], { at: [0.085 * sx, -0.005, 0.1], rot: [0, 0.35 * sx, 0] });
      // Side armor flaps over the hips.
      b.group({ at: [0.178 * sx, -0.02, 0.0], rot: [0, (sx * PI) / 2, 0.1 * sx] }, (g) => {
        g.plate(
          'body',
          c.plate,
          [
            [-0.06, 0],
            [0.06, 0],
            [0.05, -0.11],
            [0.0, -0.125],
            [-0.05, -0.105],
          ],
          0.018,
        );
        scuffs(g, 0.1, -0.1, -0.02, 0.009, c.plateDk);
      });
    }
    // Spare power cells on the right hip.
    for (let i = 0; i < (k.sling === 'cells' ? 3 : 2); i++) {
      const z = -0.05 + i * 0.045;
      b.cyl('metal', c.gunmetal, 0.018, 0.018, 0.075, { at: [0.19, -0.11, z], seg: 8 });
      b.cyl('lights', c.glow, 0.012, 0.012, 0.012, { at: [0.19, -0.04, z], seg: 8, blink: { mode: 'pulse', speed: 0.3 } });
    }
    b.bbox('body', c.suitLt, [0.14, 0.08, 0.05], 0.01, { at: [0, -0.08, -0.13] });
    if (k.patch) b.quad('body', c.sealant, 0.05, 0.04, { at: [-0.1, -0.09, 0.103], rot: [0, -0.4, 0.3] });
  });
}

function leg(f: FigureBuilder<R>, c: Colors, k: Kit, side: 0 | 1) {
  const sx = side === 0 ? -1 : 1;
  const legR: R = side === 0 ? 'legL' : 'legR';
  const kneeR: R = side === 0 ? 'kneeL' : 'kneeR';
  const footR: R = side === 0 ? 'footL' : 'footR';
  const shin = k.shins[side];
  f.bone(legR, 'hips', [0.093 * sx, -0.07, 0], (b) => {
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, 0.03, 0], r: [0.078, 0.085] },
        { at: [0.004 * sx, -0.1, 0.006], r: [0.08, 0.086] },
        { at: [0, -0.28, 0.0], r: [0.064, 0.068] },
        { at: [0, -LEG + 0.02, 0], r: [0.054, 0.058] },
      ],
      { seg: 12, power: 2.2 },
    );
    // Thigh plate, angled out a little; a strap and a holstered tool on the outside.
    b.group({ at: [0.012 * sx, -0.05, 0.092], rot: [-0.06, 0.22 * sx, 0] }, (g) => {
      g.plate(
        'body',
        k.chest === 'scav' && side === 1 ? c.scav : c.plate,
        [
          [-0.055, 0],
          [0.055, 0],
          [0.05, -0.16],
          [0.0, -0.19],
          [-0.05, -0.16],
        ],
        0.02,
      );
      scuffs(g, 0.09, -0.15, -0.02, 0.01, c.plateDk);
    });
    b.loft(
      'body',
      c.rubber,
      [
        { at: [0, -0.215, 0], r: [0.07, 0.074] },
        { at: [0, -0.24, 0], r: [0.07, 0.074] },
      ],
      { seg: 12, power: 2.2 },
    );
    if (side === 1)
      b.bbox('body', c.suitLt, [0.03, 0.12, 0.08], 0.008, { at: [0.08, -0.26, -0.005] });
    if (k.patch && side === 0)
      b.quad('body', c.sealant, 0.04, 0.05, { at: [-0.07, -0.3, 0.035], rot: [0, -1.0, 0.4] });
  });
  f.bone(kneeR, legR, [0, -LEG, 0], (b) => {
    // Segmented knee joint: ribbed rubber rings.
    ribs(b, c.joint, [0, 0.035, 0], [0, -1, 0], 0.06, 3, 0.026);
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, 0.01, 0], r: [0.054, 0.058] },
        { at: [0, -0.1, -0.012], r: [0.058, 0.068] },
        { at: [0, -0.24, -0.006], r: [0.047, 0.051] },
        { at: [0, -SHIN + 0.04, 0], r: [0.044, 0.046] },
      ],
      { seg: 12, power: 2.2 },
    );
    if (k.knees[side])
      b.group({ at: [0, 0.035, 0.066], rot: [-0.2, 0, 0] }, (g) => {
        g.plate(
          'body',
          c.plate,
          [
            [-0.045, -0.035],
            [0.045, -0.035],
            [0.055, 0.02],
            [0.0, 0.055],
            [-0.055, 0.02],
          ],
          0.026,
        );
        g.strip(c.glow, [-0.03, 0.005, 0.014], [0.03, 0.005, 0.014], 0.005);
      });
    if (shin !== 'bare') {
      const len = shin === 'long' ? 0.27 : 0.17;
      b.group({ at: [0, -0.045, 0.07], rot: [0.08, 0, 0] }, (g) => {
        g.plate(
          'body',
          side === 0 && k.chest === 'paint' ? c.accent : shin === 'short' ? c.old : c.plate,
          [
            [-0.05, 0],
            [0.05, 0],
            [0.056, -len * 0.3],
            [0.042, -len],
            [0.0, -len - 0.03],
            [-0.042, -len],
            [-0.056, -len * 0.3],
          ],
          0.024,
        );
        g.strip(c.glow, [0.044, -0.03, 0.013], [0.036, -len + 0.02, 0.013], 0.005);
        scuffs(g, 0.08, -len, -0.02, 0.012, c.plateDk);
      });
    } else {
      // Bare shin: a wrap of tape over the suit.
      for (let i = 0; i < 3; i++)
        b.torus('body', c.tarp, 0.05, 0.008, { at: [0, -0.1 - i * 0.03, -0.004], rot: [0.15, 0, 0], seg: 10 });
    }
  });
  f.bone(footR, kneeR, [0, -SHIN, 0], (b) => {
    // Ankle seal and a heavy magnetic boot.
    ribs(b, c.joint, [0, 0.045, 0], [0, -1, 0], 0.052, 2, 0.022);
    b.loft(
      'body',
      c.dark,
      [
        { at: [0, -0.04, -0.085], r: [0.05, 0.045] },
        { at: [0, -0.03, -0.01], r: [0.056, 0.058] },
        { at: [0, -0.05, 0.08], r: [0.054, 0.04] },
        { at: [0, -0.06, 0.15], r: [0.045, 0.022] },
      ],
      { seg: 10, power: 3, hint: [1, 0, 0] },
    );
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, 0.04, -0.005], r: [0.048, 0.05] },
        { at: [0, -0.03, -0.005], r: [0.056, 0.06] },
      ],
      { seg: 10, power: 2.6 },
    );
    b.bbox('body', c.rubber, [0.118, 0.032, 0.27], 0.008, { at: [0, -0.09, 0.03] });
    b.bbox('metal', c.gunmetal, [0.1, 0.03, 0.06], 0.008, { at: [0, -0.05, 0.11], rot: [0.35, 0, 0] });
    b.quad('lights', c.glow, 0.004, 0.012, { at: [0.0575 * sx, -0.07, -0.02], rot: [0, (sx * PI) / 2, 0] });
  });
}

function torso(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('torso', 'hips', [0, 0.05, 0], (b) => {
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, 0.0, 0], r: [0.142, 0.098] },
        { at: [0, 0.1, 0.004], r: [0.148, 0.104] },
        { at: [0, 0.22, 0.01], r: [0.178, 0.12] },
        { at: [0, 0.33, 0.0], r: [0.19, 0.118] },
        { at: [0, 0.41, -0.01], r: [0.165, 0.1] },
        { at: [0, 0.46, -0.01], r: [0.09, 0.08] },
      ],
      { seg: 18, power: 2.5 },
    );
    // Ribbed, flexible abdomen of the suit.
    for (let i = 0; i < 3; i++)
      b.loft(
        'body',
        c.joint,
        [
          { at: [0, 0.02 + i * 0.045, 0.003], r: [0.15, 0.104] },
          { at: [0, 0.042 + i * 0.045, 0.003], r: [0.152, 0.106] },
        ],
        { seg: 16, power: 2.5 },
      );
    // Faceted cuirass: a keel plate on the sternum and two angled rib plates.
    const chest = plateColor(c, k.chest);
    b.group({ at: [0, 0.16, 0.128], rot: [-0.1, 0, 0] }, (g) => {
      g.plate(
        'body',
        chest,
        [
          [-0.075, 0],
          [0.075, 0],
          [0.105, 0.11],
          [0.095, 0.18],
          [0.03, 0.195],
          [-0.03, 0.195],
          [-0.095, 0.18],
          [-0.105, 0.11],
        ],
        0.036,
        { bevel: 0.01 },
      );
      g.plate(
        'body',
        shade(chest, 0.86),
        [
          [-0.012, 0.01],
          [0.012, 0.01],
          [0.012, 0.18],
          [-0.012, 0.18],
        ],
        0.01,
        { at: [0, 0, 0.02] },
      );
      // Glowing trim along the lower edges, the faction stripe and a unit number.
      g.strip(c.glow, [-0.072, 0.012, 0.019], [-0.1, 0.11, 0.019], 0.006);
      g.strip(c.glow, [0.072, 0.012, 0.019], [0.1, 0.11, 0.019], 0.006);
      if (k.chest !== 'paint')
        g.plate(
          'body',
          c.accent,
          [
            [-0.088, 0.15],
            [-0.03, 0.15],
            [-0.03, 0.175],
            [-0.084, 0.175],
          ],
          0.008,
          { at: [0, 0, 0.018] },
        );
      g.quad('body', c.dark, 0.03, 0.018, { at: [0.055, 0.17, 0.0185], rot: [0, 0, 0] });
      scuffs(g, 0.16, 0.03, 0.2, 0.0185, k.chest === 'scav' ? c.scavDk : c.plateDk);
    });
    // Upper chest plate across the collarbones, overlapping the keel.
    b.group({ at: [0, 0.335, 0.112], rot: [-0.5, 0, 0] }, (g) => {
      g.plate(
        'body',
        shade(chest, 0.9),
        [
          [-0.1, 0],
          [0.1, 0],
          [0.14, 0.03],
          [0.12, 0.075],
          [-0.12, 0.075],
          [-0.14, 0.03],
        ],
        0.026,
      );
      g.strip(c.glow, [-0.09, 0.004, 0.0135], [0.09, 0.004, 0.0135], 0.005);
      scuffs(g, 0.2, 0.01, 0.06, 0.0135, c.plateDk);
    });
    for (const sx of [-1, 1])
      b.group({ at: [0.15 * sx, 0.15, 0.072], rot: [-0.05, 0.85 * sx, 0] }, (g) => {
        g.plate(
          'body',
          k.chest === 'scav' && sx > 0 ? c.plate : chest,
          [
            [-0.055, 0],
            [0.05, 0],
            [0.055, 0.13],
            [0.0, 0.17],
            [-0.05, 0.15],
          ],
          0.026,
        );
        scuffs(g, 0.08, 0.02, 0.14, 0.013, c.plateDk);
      });
    // Back plate under the pack.
    b.group({ at: [0, 0.14, -0.118], rot: [0.05, PI, 0] }, (g) =>
      g.plate(
        'body',
        c.plateDk,
        [
          [-0.12, 0],
          [0.12, 0],
          [0.14, 0.2],
          [0.0, 0.26],
          [-0.14, 0.2],
        ],
        0.024,
      ),
    );
    // Neck seal: a metal collar ring the helmet locks onto, with a lit seam.
    b.torus('metal', c.gunmetal, 0.088, 0.024, { at: [0, 0.455, -0.005], scale: [1, 1, 0.92], seg: 18 });
    b.torus('lights', c.glow, 0.096, 0.005, { at: [0, 0.47, -0.005], scale: [1, 1, 0.92], seg: 18 });
    // Air hoses from the pack over the shoulders to the collar.
    for (const sx of [-1, 1])
      b.hose(
        'body',
        c.rubber,
        [
          [0.075 * sx, 0.41, -0.16],
          [0.11 * sx, 0.49, -0.1],
          [0.12 * sx, 0.5, 0.0],
          [0.085 * sx, 0.45, 0.07],
        ],
        0.017,
        { seg: 6, samples: 12 },
      );
    // Slung kit: a strap across the chest and what hangs from it.
    if (k.sling) {
      b.hose(
        'body',
        k.sling === 'cutter' ? c.rubber : c.tarp,
        [
          [-0.165, 0.43, 0.04],
          [-0.09, 0.32, 0.158],
          [0.06, 0.14, 0.158],
          [0.155, 0.02, 0.1],
        ],
        0.012,
        { seg: 4, samples: 10 },
      );
      if (k.sling === 'bag') {
        b.bbox('body', c.tarp, [0.12, 0.13, 0.07], 0.02, { at: [0.16, -0.1, -0.02], rot: [0, 0, 0.1] });
        b.box('body', shade(c.tarp, 0.75), [0.124, 0.03, 0.074], { at: [0.16, 0.0, -0.02], rot: [0, 0, 0.1] });
      }
    }
  });
}

function pack(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const heavy = k.gun === 'heavy';
  f.bone('pack', 'torso', [0, 0.26, -0.125], (b) => {
    const w = heavy ? 0.3 : 0.26;
    b.bbox('body', c.shell, [w, 0.3, 0.1], 0.02, { at: [0, -0.18, -0.05] });
    b.bbox('body', shade(c.shell, 0.82), [w + 0.01, 0.04, 0.105], 0.01, { at: [0, 0.07, -0.05] });
    // Twin air tanks with valves.
    for (const sx of [-1, 1]) {
      const x = (w / 2 - 0.045) * sx;
      b.cyl('metal', c.metal, 0.044, 0.044, 0.26, { at: [x, -0.16, -0.135], seg: 12 });
      b.sphere('metal', c.metal, 0.044, { at: [x, 0.1, -0.135], seg: 12, scale: [1, 0.6, 1] });
      b.sphere('metal', c.metal, 0.044, { at: [x, -0.16, -0.135], seg: 12, scale: [1, 0.6, 1] });
      b.torus('body', c.accentDk, 0.046, 0.006, { at: [x, 0.02, -0.135], seg: 12 });
      b.cyl('metal', c.gunmetal, 0.014, 0.014, 0.04, { at: [x, 0.12, -0.135], seg: 6 });
      b.cyl('metal', c.gunmetal, 0.017, 0.017, 0.035, { at: [0.075 * sx, 0.11, -0.03], seg: 8 });
    }
    // Scrubber spine with a vent grille between the tanks.
    b.bbox('metal', c.gunmetal, [0.07, 0.24, 0.05], 0.01, { at: [0, -0.14, -0.12] });
    for (let i = 0; i < 5; i++)
      b.box('body', c.dark, [0.056, 0.008, 0.008], { at: [0, -0.1 + i * 0.035, -0.146] });
    b.strip(c.glow, [0, -0.13, -0.147], [0, 0.07, -0.147], 0.004);
    // Status lights on the side: air, power, a warning amber.
    const leds: [string, number][] = [
      ['#5dff8a', 0.25],
      [c.glow, 0.6],
      ['#ffb02e', 1.3],
    ];
    leds.forEach(([col, sp], i) =>
      b.quad('lights', col, 0.016, 0.012, {
        at: [w / 2 + 0.002, 0.0 - i * 0.025, -0.02],
        rot: [0, PI / 2, 0],
        blink: { mode: i === 2 ? 'blink' : 'pulse', speed: sp },
      }),
    );
    b.quad('lights', c.glow, 0.05, 0.005, { at: [-(w / 2 + 0.002), 0.03, -0.05], rot: [0, -PI / 2, 0] });
    if (heavy) {
      // A power line from the pack to the heavy gun's cell.
      b.hose('body', c.rubber, [
        [0.15, -0.15, -0.04],
        [0.2, -0.22, 0.04],
        [0.22, -0.3, 0.12],
      ], 0.014, { seg: 5 });
    }
    if (k.sling === 'cutter') {
      // A plasma cutter strapped diagonally across the pack.
      b.group({ at: [0, -0.04, -0.19], rot: [0, 0, 0.8] }, (g) => {
        g.cyl('metal', c.gunmetal, 0.018, 0.022, 0.34, { at: [0, -0.17, 0], seg: 8 });
        g.cyl('metal', c.metal, 0.03, 0.03, 0.05, { at: [0, 0.05, 0], seg: 8 });
        g.cone('lights', '#ff8a3a', 0.012, 0.03, { at: [0, 0.17, 0], seg: 6 });
      });
    }
    if (k.lead) {
      // Comms block for the leader's antenna.
      b.bbox('metal', c.gunmetal, [0.06, 0.12, 0.06], 0.01, { at: [0.11, 0.05, -0.08] });
      b.quad('lights', '#ff3b2f', 0.012, 0.012, { at: [0.141, 0.13, -0.08], rot: [0, PI / 2, 0], blink: { mode: 'blink', speed: 1.1 } });
    }
  });
  f.bone('ant', 'pack', [0.11, 0.17, -0.08], (b) => {
    if (k.lead) {
      b.cyl('metal', c.dark, 0.008, 0.005, 0.72, { at: [0, 0, 0], seg: 5 });
      for (const y of [0.24, 0.46]) b.cyl('metal', c.gunmetal, 0.014, 0.014, 0.02, { at: [0, y, 0], seg: 6 });
      b.sphere('lights', '#ff3b2f', 0.016, { at: [0, 0.73, 0], seg: 6, blink: { mode: 'blink', speed: 0.8 } });
    } else {
      b.cyl('metal', c.dark, 0.006, 0.004, 0.16, { at: [0, -0.04, 0], seg: 4 });
      b.sphere('lights', c.glow, 0.008, { at: [0, 0.12, 0], seg: 4, blink: { mode: 'pulse', speed: 0.5 } });
    }
  });
}

function head(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('head', 'torso', [0, 0.47, -0.005], (b) => {
    b.loft(
      'body',
      c.joint,
      [
        { at: [0, -0.01, 0], r: 0.07 },
        { at: [0, 0.07, 0.005], r: 0.062 },
      ],
      { seg: 12 },
    );
    const old = k.helmet === 'old';
    const shellCol = old ? c.old : c.shell;
    // The helmet shell: faceted, wider at the jaw, with a raised brow.
    b.loft(
      'body',
      shellCol,
      old
        ? [
            { at: [0, 0.045, -0.01], r: [0.118, 0.13] },
            { at: [0, 0.1, -0.005], r: [0.136, 0.146] },
            { at: [0, 0.19, -0.005], r: [0.134, 0.144] },
            { at: [0, 0.26, -0.01], r: [0.1, 0.112] },
            { at: [0, 0.295, -0.015], r: [0.04, 0.05] },
          ]
        : [
            { at: [0, 0.045, -0.015], r: [0.122, 0.13] },
            { at: [0, 0.11, -0.005], r: [0.138, 0.15] },
            { at: [0, 0.2, -0.005], r: [0.132, 0.146] },
            { at: [0, 0.255, -0.015], r: [0.108, 0.12] },
            { at: [0, 0.285, -0.025], r: [0.05, 0.06] },
          ],
      { seg: old ? 14 : 10, power: old ? 2.1 : 2.6, flat: !old },
    );
    // Visor: a dark recessed faceplate, the glowing strip in three facets, a glass cover.
    const vz = old ? 0.142 : 0.148;
    b.group({ at: [0, 0.15, vz - 0.012], rot: [-0.08, 0, 0] }, (g) => {
      g.plate(
        'metal',
        '#0a0d11',
        [
          [-0.1, -0.035],
          [0.1, -0.035],
          [0.115, 0.01],
          [0.08, 0.045],
          [-0.08, 0.045],
          [-0.115, 0.01],
        ],
        0.03,
      );
      const vy = old ? 0.0 : 0.005;
      const vh = old ? 0.016 : 0.022;
      g.plate('lights', c.visor, [
        [-0.05, vy - vh / 2],
        [0.05, vy - vh / 2],
        [0.05, vy + vh / 2],
        [-0.05, vy + vh / 2],
      ], 0.008, { at: [0, 0, 0.014] });
      for (const sx of [-1, 1])
        g.plate('lights', c.visor, [
          [0, vy - vh / 2],
          [0.05, vy - vh / 2 + 0.004],
          [0.05, vy + vh / 2 - 0.004],
          [0, vy + vh / 2],
        ], 0.008, { at: [0.048 * sx, 0, 0.008], rot: [0, sx > 0 ? -0.45 : PI + 0.45, 0] });
      if (old)
        g.plate('lights', c.visor, [
          [-0.008, -0.03],
          [0.008, -0.03],
          [0.008, 0],
          [-0.008, 0],
        ], 0.008, { at: [0, 0, 0.014] });
      g.plate('glass', c.glass, [
        [-0.105, -0.03],
        [0.105, -0.03],
        [0.11, 0.012],
        [0.075, 0.04],
        [-0.075, 0.04],
        [-0.11, 0.012],
      ], 0.006, { at: [0, 0, 0.02] });
    });
    // Brow ridge over the visor.
    b.group({ at: [0, 0.205, vz - 0.01], rot: [0.25, 0, 0] }, (g) =>
      g.plate('body', shade(shellCol, 0.85), [
        [-0.11, 0],
        [0.11, 0],
        [0.085, 0.03],
        [-0.085, 0.03],
      ], 0.03),
    );
    // Rebreather jaw: an angular snout with a grille, two filter cans and their hoses.
    b.group({ at: [0, 0.06, 0.12], rot: [0.3, 0, 0] }, (g) => {
      g.bbox('metal', c.gunmetal, [0.085, 0.07, 0.06], 0.012, { at: [0, -0.03, 0] });
      for (let i = 0; i < 3; i++)
        g.box('body', c.dark, [0.06, 0.006, 0.006], { at: [0, -0.015 + i * 0.016, 0.031] });
      g.quad('lights', c.glow, 0.012, 0.006, { at: [0.03, 0.03, 0.031], blink: { mode: 'pulse', speed: 0.9 } });
    });
    for (const sx of [-1, 1]) {
      b.cyl('metal', c.metal, 0.026, 0.026, 0.045, { at: [0.065 * sx, 0.05, 0.11], rot: [0.5, 0, 0.7 * sx], seg: 10 });
      b.cyl('body', c.dark, 0.02, 0.02, 0.012, { at: [0.095 * sx, 0.075, 0.132], rot: [0.5, 0, 0.7 * sx], seg: 10 });
      b.hose('body', c.rubber, [
        [0.07 * sx, 0.04, 0.1],
        [0.09 * sx, 0.0, 0.08],
        [0.085 * sx, -0.025, 0.06],
      ], 0.014, { seg: 6 });
      // Comms pod on each side of the helmet.
      b.cyl('metal', c.gunmetal, 0.04, 0.042, 0.03, { at: [0.128 * sx, 0.14, -0.01], rot: [0, 0, (-sx * PI) / 2], seg: 8 });
      b.cyl('metal', c.dark, 0.026, 0.026, 0.008, { at: [0.157 * sx, 0.14, -0.01], rot: [0, 0, (-sx * PI) / 2], seg: 8 });
      b.quad('lights', c.glow, 0.004, 0.03, { at: [0.162 * sx, 0.14, 0.012], rot: [0, (sx * PI) / 2, 0], blink: { mode: 'pulse', speed: 0.7 } });
    }
    if (k.crest) {
      b.plate('body', c.accent, [
        [0.0, 0.0],
        [0.26, 0.0],
        [0.22, 0.03],
        [0.04, 0.035],
      ], 0.03, { at: [0, 0.27, 0.13], rot: [0, PI / 2, 0] });
      b.sphere('lights', c.glow, 0.012, { at: [-0.135, 0.2, 0.05], seg: 6, blink: { mode: 'pulse', speed: 0.6 } });
      b.cyl('metal', c.gunmetal, 0.018, 0.02, 0.05, { at: [0.135, 0.18, 0.04], rot: [PI / 2, 0, 0], seg: 8 });
      b.beam('#fff2d0', [0.135, 0.18, 0.1], [0, -0.15, 1], 0.6, 0.12);
    } else if (!old) {
      b.plate('body', shade(shellCol, 0.8), [
        [0.0, 0.0],
        [0.2, 0.0],
        [0.17, 0.018],
        [0.03, 0.02],
      ], 0.025, { at: [0, 0.275, 0.1], rot: [0, PI / 2, 0] });
    }
    if (k.tape)
      b.loft('body', '#d9b33a', [
        { at: [0, 0.225, -0.01], r: [0.123, 0.135] },
        { at: [0, 0.24, -0.012], r: [0.117, 0.13] },
      ], { seg: 10, power: 2.6, caps: [false, false] });
    if (old) {
      // Older pattern: rivets round the rim and a rusty scrape.
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * PI * 2;
        b.sphere('metal', c.gunmetal, 0.007, { at: [Math.sin(a) * 0.13, 0.07, Math.cos(a) * 0.14 - 0.01], seg: 4 });
      }
    }
  });
}

/** Euler that turns +y along a -> b, and the midpoint (for primitives laid along a bone). */
function arm(f: FigureBuilder<R>, c: Colors, k: Kit, side: 0 | 1) {
  const sx = side === 0 ? -1 : 1;
  const role: R = side === 0 ? 'armL' : 'armR';
  const pauldron = k.pauldrons[side];
  const elbow = side === 0 ? ELBOW_L : ELBOW_R;
  f.bone(role, 'torso', side === 0 ? SHOULDER_L : SHOULDER_R, (b) => {
    b.sphere('body', c.suit, 0.064, { at: [0, -0.01, 0], seg: 12 });
    b.loft(
      'body',
      c.suit,
      [
        { at: [0, -0.02, 0], r: 0.058 },
        { at: [elbow[0] * 0.5, elbow[1] * 0.5, elbow[2] * 0.5], r: 0.054 },
        { at: [elbow[0] * 0.9, elbow[1] * 0.9, elbow[2] * 0.9], r: 0.046 },
      ],
      { seg: 10 },
    );
    {
      const el = Math.hypot(...elbow);
      const dir: V3 = [elbow[0] / el, elbow[1] / el, elbow[2] / el];
      ribs(b, c.joint, [elbow[0] * 0.86, elbow[1] * 0.86, elbow[2] * 0.86], dir, 0.05, 2, 0.022);
    }
    if (pauldron) {
      const col = plateColor(c, pauldron);
      // Layered, faceted pauldron: a hexagonal shell and a lower plate on the upper arm.
      b.dome('body', col, 0.078, {
        at: [0.012 * sx, -0.005, 0],
        rot: [0, 0, -0.42 * sx],
        scale: [1.0, 0.62, 1.1],
        seg: 6,
        rings: 2,
        flat: true,
      });
      b.group({ at: [0.068 * sx, -0.07, 0], rot: [0, (sx * PI) / 2, -0.1 * sx] }, (g) => {
        g.plate(
          'body',
          shade(col, 0.88),
          [
            [-0.05, 0],
            [0.05, 0],
            [0.045, -0.06],
            [-0.045, -0.06],
          ],
          0.018,
        );
        g.strip(c.glow, [-0.04, -0.012, 0.0095], [0.04, -0.012, 0.0095], 0.005);
      });
      if (pauldron !== 'paint')
        b.box('body', c.accent, [0.02, 0.012, 0.11], { at: [0.06 * sx, 0.035, 0], rot: [0, 0, -0.5 * sx] });
    } else {
      ribs(b, c.joint, [0, -0.045, 0], [0, -1, 0], 0.062, 2, 0.024);
    }
    if (k.patch && side === 1)
      b.quad('body', c.sealant, 0.05, 0.03, { at: [0.058, -0.16, 0.01], rot: [0, PI / 2, 0.3] });
  });
}

function forearm(b: ModelBuilder, c: Colors, from: V3, to: V3, lead: boolean, left: boolean) {
  const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const at = (k: number): V3 => [from[0] + d[0] * k, from[1] + d[1] * k, from[2] + d[2] * k];
  b.sphere('body', c.joint, 0.048, { at: from, seg: 10 });
  b.loft(
    'body',
    c.suit,
    [
      { at: at(0), r: 0.046 },
      { at: at(0.4), r: 0.045 },
      { at: at(0.85), r: 0.036 },
    ],
    { seg: 10 },
  );
  // Gauntlet: a faceted armored cuff with a lit seam (and a wrist display on the left).
  const len = Math.hypot(...d);
  b.group({ at: at(0.25), rot: alignY(d) }, (g) => {
    g.loft(
      'body',
      c.plate,
      [
        { at: [0, 0, 0], r: [0.05, 0.052] },
        { at: [0, len * 0.42, 0], r: [0.047, 0.047] },
        { at: [0, len * 0.5, 0], r: [0.04, 0.04] },
      ],
      { seg: 8, power: 2.4, flat: true },
    );
    g.quad('lights', c.glow, 0.004, len * 0.3, { at: [0.05, len * 0.22, 0], rot: [0, PI / 2, 0] });
    if (left)
      g.quad(lead ? 'lights' : 'metal', lead ? '#8af7ff' : '#0b1016', 0.035, 0.05, {
        at: [0, len * 0.22, -0.051],
        rot: [0, PI, 0],
        blink: { mode: 'flicker', speed: 0.3 },
      });
  });
  // Gloved hand closed round the grip, with an armored back.
  b.sphere('body', c.dark, 0.036, { at: to, seg: 10, scale: [0.85, 1, 1.2] });
  b.bbox('body', c.rubber, [0.05, 0.028, 0.06], 0.008, { at: [to[0], to[1] + 0.012, to[2]] });
  b.bbox('body', c.plateDk, [0.045, 0.01, 0.045], 0.003, { at: [to[0], to[1] + 0.036, to[2] - 0.005] });
}

function gun(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const heavy = k.gun === 'heavy';
  f.bone(
    'gun',
    'foreR',
    [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]],
    (b) => {
      // Side profiles in the y/z plane (x = forward), extruded across.
      const side = (pts: [number, number][]) => pts.map(([z, y]) => [-z, y] as [number, number]);
      const SIDE: V3 = [0, PI / 2, 0];
      const len = heavy ? 0.36 : 0.3;
      // Receiver: a long angular shell over a dark core.
      b.plate(
        'body',
        c.shell,
        side([
          [-0.15, 0.03],
          [0.22, 0.03],
          [0.24, 0.07],
          [0.18, 0.115],
          [-0.06, 0.12],
          [-0.15, 0.09],
        ]),
        heavy ? 0.075 : 0.06,
        { rot: SIDE, bevel: 0.01 },
      );
      b.plate(
        'metal',
        c.gunmetal,
        side([
          [-0.13, 0.0],
          [0.2, 0.0],
          [0.2, 0.05],
          [-0.13, 0.05],
        ]),
        heavy ? 0.06 : 0.048,
        { rot: SIDE },
      );
      b.strip(c.glow, [0.031, 0.08, -0.1], [0.031, 0.1, 0.16], 0.005);
      b.strip(c.glow, [-0.031, 0.08, -0.1], [-0.031, 0.1, 0.16], 0.005);
      b.quad('body', c.accent, 0.06, 0.02, { at: [heavy ? 0.0381 : 0.0311, 0.06, 0.02], rot: [0, PI / 2, 0] });
      // Grip, angled back, and the trigger guard.
      b.plate('body', c.rubber, side([
        [-0.03, 0.02],
        [0.02, 0.02],
        [-0.02, -0.08],
        [-0.06, -0.08],
      ]), 0.038, { rot: SIDE });
      b.strut('metal', c.dark, [0, -0.0, 0.02], [0, -0.025, 0.06], 0.008);
      // Open skeletal stock with a shoulder pad.
      b.strut('metal', c.gunmetal, [0, 0.09, -0.14], [0, 0.07, -0.3], 0.022);
      b.strut('metal', c.gunmetal, [0, 0.02, -0.12], [0, -0.01, -0.29], 0.018);
      b.bbox('body', c.rubber, [0.04, 0.12, 0.03], 0.01, { at: [0, -0.03, -0.305] });
      // Power cell: a glowing core in a glass sleeve, slotted in the rear of the receiver.
      const cx = heavy ? 0.055 : 0.042;
      b.cyl('lights', c.glow, 0.017, 0.017, 0.12, { at: [cx, 0.075, -0.13], rot: [PI / 2, 0, 0], seg: 8, blink: { mode: 'pulse', speed: 0.35 } });
      b.cyl('glass', c.glass, 0.025, 0.025, 0.125, { at: [cx, 0.075, -0.132], rot: [PI / 2, 0, 0], seg: 10 });
      for (const z of [-0.135, -0.005])
        b.cyl('metal', c.metal, 0.028, 0.028, 0.012, { at: [cx, 0.075, z], rot: [PI / 2, 0, 0], seg: 10 });
      if (heavy) {
        // A drum cell on the left side and a carry handle.
        b.cyl('metal', c.gunmetal, 0.065, 0.065, 0.06, { at: [-0.06, 0.04, 0.02], rot: [0, 0, PI / 2], seg: 14 });
        b.torus('lights', c.glow, 0.05, 0.006, { at: [-0.091, 0.04, 0.02], rot: [0, 0, PI / 2], seg: 14, blink: { mode: 'pulse', speed: 0.5 } });
        b.strut('metal', c.dark, [0, 0.12, -0.05], [0, 0.16, 0.0], 0.014);
        b.strut('metal', c.dark, [0, 0.16, 0.0], [0, 0.16, 0.1], 0.014);
        b.strut('metal', c.dark, [0, 0.16, 0.1], [0, 0.12, 0.14], 0.014);
      }
      // Holo sight: a thin frame with a hovering reticle.
      b.strut('metal', c.dark, [0, 0.12, 0.06], [0, 0.155, 0.06], 0.008);
      b.holo(c.glow, 0.034, 0.024, { at: [0, 0.165, 0.06] });
      // Coil barrel: copper rings round a rail, lit gaps chasing to the emitter.
      const z0 = 0.2;
      const by = 0.065;
      b.cyl('metal', c.dark, 0.012, 0.012, len + 0.04, { at: [0, by, z0], rot: [PI / 2, 0, 0], seg: 8 });
      b.bbox('metal', c.gunmetal, [0.018, 0.014, len], 0.004, { at: [0, by - 0.045, z0 + len / 2] });
      const rings = heavy ? 7 : 5;
      for (let i = 0; i < rings; i++) {
        const z = z0 + 0.03 + (i * (len - 0.05)) / (rings - 1);
        b.torus('metal', c.coil, heavy ? 0.034 : 0.027, heavy ? 0.011 : 0.009, { at: [0, by, z], rot: [PI / 2, 0, 0], seg: 12 });
        if (i < rings - 1)
          b.torus('lights', c.glow, heavy ? 0.022 : 0.018, 0.004, {
            at: [0, by, z + (len - 0.05) / (rings - 1) / 2],
            rot: [PI / 2, 0, 0],
            seg: 10,
            blink: { mode: 'pulse', speed: 1.2, phase: i / rings },
          });
      }
      if (heavy)
        for (const sx of [-1, 1])
          b.cyl('metal', c.dark, 0.008, 0.008, len, { at: [0.03 * sx, by, z0], rot: [PI / 2, 0, 0], seg: 6 });
      // Emitter head with a lit ring.
      b.prism('metal', c.gunmetal, 6, heavy ? 0.04 : 0.032, 0.05, { at: [0, by, z0 + len], rot: [PI / 2, 0, 0], rTop: heavy ? 0.03 : 0.024 });
      b.torus('lights', c.visor, heavy ? 0.026 : 0.02, 0.005, { at: [0, by, z0 + len + 0.051], rot: [PI / 2, 0, 0], seg: 12 });
      // Fore grip under the barrel (the left hand holds it).
      b.plate('body', c.rubber, side([
        [GRIP_L[2] - 0.02, 0.03],
        [GRIP_L[2] + 0.02, 0.03],
        [GRIP_L[2] + 0.015, GRIP_L[1] - 0.03],
        [GRIP_L[2] - 0.02, GRIP_L[1] - 0.03],
      ]), 0.03, { rot: SIDE });
    },
    { rot: GUN_REST },
  );
  const muzzle = (heavy ? 0.36 : 0.3) + 0.26;
  f.bone('flash', 'gun', [0, 0.065, muzzle], (b) => {
    b.cone('lights', '#e8fdff', 0.04, 0.22, { at: [0, 0, 0], rot: [PI / 2, 0, 0], seg: 7 });
    b.quad('lights', c.visor, 0.24, 0.05, { at: [0, 0, 0.08], rot: [0, PI / 2, 0] });
    b.quad('lights', c.visor, 0.05, 0.24, { at: [0, 0, 0.08], rot: [PI / 2, 0, 0] });
    b.torus('lights', c.glow, 0.05, 0.008, { at: [0, 0, 0.03], rot: [PI / 2, 0, 0], seg: 12 });
    b.sphere('lights', '#ffffff', 0.032, { at: [0, 0, 0.01], seg: 8 });
  });
}

function drone(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('drone', null, [0.34, 1.98, 0.12], (b) => {
    if (!k.lead) return;
    // A small holo drone: faceted body, two ducted rotors, a sensor eye and a holo chevron.
    b.prism('body', c.shell, 6, 0.06, 0.04, { at: [0, -0.02, 0], rTop: 0.04 });
    b.prism('metal', c.gunmetal, 6, 0.04, 0.025, { at: [0, -0.045, 0], rTop: 0.06 });
    for (const sx of [-1, 1]) {
      b.torus('metal', c.gunmetal, 0.035, 0.008, { at: [0.085 * sx, 0.0, 0], seg: 12 });
      b.disc('beams', c.glow, 0.03, { at: [0.085 * sx, 0.002, 0], seg: 12 });
      b.strut('metal', c.dark, [0.04 * sx, 0, 0], [0.06 * sx, 0, 0], 0.01);
    }
    b.sphere('lights', c.visor, 0.016, { at: [0, -0.045, 0.03], seg: 8, blink: { mode: 'pulse', speed: 1.4 } });
    b.beam(c.glow, [0, -0.05, 0.03], [0, -0.55, 1], 0.4, 0.07);
    b.holo(c.glow, 0.07, 0.07, { at: [0, 0.11, 0], rot: [0, 0, PI / 4] });
    b.holo(c.glow, 0.07, 0.07, { at: [0, 0.11, 0], rot: [0, PI / 2, PI / 4] });
  });
}

/** The left elbow in rifle space (the left forearm hangs from the rifle; see `leftArm`). */
let ELBOW_L_GUN: V3 = [0, 0, 0];
const HAND_L: V3 = GRIP_L;

// Rest transforms of the right arm chain, to find the left elbow and to aim the left arm.
const mArmR = new Matrix4();
const mForeR = new Matrix4();
const mGun = new Matrix4();
const mTmp = new Matrix4();
const qTmp = new Quaternion();
const eTmp = new Euler();
const vTmp = new Vector3();
const ONE = new Vector3(1, 1, 1);

function boneMatrix(out: Matrix4, at: V3, rest: V3, rot: V3, off: V3 = [0, 0, 0]) {
  eTmp.set(rest[0], rest[1], rest[2]);
  qTmp.setFromEuler(eTmp);
  const q2 = new Quaternion().setFromEuler(eTmp.set(rot[0], rot[1], rot[2]));
  qTmp.multiply(q2);
  return out.compose(vTmp.set(at[0] + off[0], at[1] + off[1], at[2] + off[2]), qTmp, ONE);
}

/** Left elbow in left-arm space for these right arm / rifle pose rotations (all in meters). */
function leftElbow(armR: V3, foreR: V3, gunR: V3, armOff: V3 = [0, 0, 0], gunOff: V3 = [0, 0, 0]): Vector3 {
  boneMatrix(mArmR, [SHOULDER_R[0] - SHOULDER_L[0], SHOULDER_R[1] - SHOULDER_L[1], SHOULDER_R[2] - SHOULDER_L[2]], [0, 0, 0], armR, armOff);
  boneMatrix(mForeR, ELBOW_R, [0, 0, 0], foreR);
  boneMatrix(
    mGun,
    [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]],
    GUN_REST,
    gunR,
    gunOff,
  );
  mTmp.multiplyMatrices(mArmR, mForeR).multiply(mGun);
  return new Vector3(...ELBOW_L_GUN).applyMatrix4(mTmp);
}
{
  leftElbow([0, 0, 0], [0, 0, 0], [0, 0, 0]);
  const e = new Vector3(...ELBOW_L).applyMatrix4(mTmp.clone().invert());
  ELBOW_L_GUN = [e.x, e.y, e.z];
}
const ELBOW_L_DIR = new Vector3(...ELBOW_L).normalize();

function buildMarines(t: Tones) {
  const c = colors(t);
  const rig = new RigBuilder<R>(ROLES, 4242);
  SQUAD.forEach(({ at, s, kit }) => {
    rig.figure('root', at, s, (f) => {
      pelvis(f, c, kit);
      leg(f, c, kit, 0);
      leg(f, c, kit, 1);
      torso(f, c, kit);
      pack(f, c, kit);
      head(f, c, kit);
      arm(f, c, kit, 0);
      arm(f, c, kit, 1);
      f.bone('foreR', 'armR', ELBOW_R, (b) => forearm(b, c, [0, 0, 0], [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]], !!kit.lead, false));
      gun(f, c, kit);
      f.bone('foreL', 'gun', ELBOW_L_GUN, (b) =>
        forearm(b, c, [0, 0, 0], [HAND_L[0] - ELBOW_L_GUN[0], HAND_L[1] - ELBOW_L_GUN[1], HAND_L[2] - ELBOW_L_GUN[2]], !!kit.lead, true),
      );
      drone(f, c, kit);
    });
  });
  return rig.build();
}

// ---------------------------------------------------------------------------------------------
// Clips

const IDX: Record<R, number> = Object.fromEntries(ROLES.map((r, i) => [r, i])) as Record<R, number>;
const rotOf = (p: P, r: R): V3 => {
  const o = IDX[r] * 7;
  return [p.v[o + 3]!, p.v[o + 4]!, p.v[o + 5]!];
};
const offOf = (p: P, r: R): V3 => {
  const o = IDX[r] * 7;
  return [p.v[o]!, p.v[o + 1]!, p.v[o + 2]!];
};

/** Turns the left upper arm towards where the rifle put the left elbow (the hand is on it). */
function leftArm(p: P) {
  const e = leftElbow(rotOf(p, 'armR'), rotOf(p, 'foreR'), rotOf(p, 'gun'), offOf(p, 'armR'), offOf(p, 'gun'));
  const lo = offOf(p, 'armL');
  e.x -= lo[0];
  e.y -= lo[1];
  e.z -= lo[2];
  qTmp.setFromUnitVectors(ELBOW_L_DIR, e.normalize());
  eTmp.setFromQuaternion(qTmp);
  p.rot('armL', eTmp.x, eTmp.y, eTmp.z);
}

/** Torso turn into the shot (the shooting shoulder goes back). */
const AIM_TWIST = 0.4;

/**
 * Two-bone solve of the right arm for the rifle at the shoulder: the grip hand at `hand`
 * (facing frame: torso space before the twist), the rifle level along the facing, the elbow
 * bent down and out. Returns the pose rotations of armR, foreR and gun.
 */
function solveAim(hand: V3, pole: V3): { arm: V3; fore: V3; gun: V3 } {
  const twist = new Quaternion().setFromEuler(new Euler(0, AIM_TWIST, 0));
  const untwist = twist.clone().invert();
  // Into twisted torso space, then arm space.
  const h = new Vector3(...hand).applyQuaternion(untwist).sub(new Vector3(...SHOULDER_R));
  const a = new Vector3(...ELBOW_R).length();
  const f0 = new Vector3(HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]);
  const bl = f0.length();
  const d = Math.min(h.length(), a + bl - 1e-3);
  const n = h.clone().normalize();
  const cosA = clamp01((a * a + d * d - bl * bl) / (2 * a * d));
  const pv = new Vector3(...pole).addScaledVector(n, -new Vector3(...pole).dot(n)).normalize();
  const elbow = n
    .clone()
    .multiplyScalar(a * cosA)
    .addScaledVector(pv, a * Math.sqrt(1 - cosA * cosA));
  const handAt = n.clone().multiplyScalar(d);
  const q1 = new Quaternion().setFromUnitVectors(new Vector3(...ELBOW_R).normalize(), elbow.clone().normalize());
  const foreDir = handAt.clone().sub(elbow).normalize().applyQuaternion(q1.clone().invert());
  const q2 = new Quaternion().setFromUnitVectors(f0.clone().normalize(), foreDir);
  // The rifle: level along the facing, i.e. turned back by the twist in torso space.
  const rest = new Quaternion().setFromEuler(new Euler(...GUN_REST));
  const q3 = q1.clone().multiply(q2).multiply(rest).invert().multiply(untwist);
  const eul = (q: Quaternion): V3 => {
    const e = new Euler().setFromQuaternion(q);
    return [e.x, e.y, e.z];
  };
  return { arm: eul(q1), fore: eul(q2), gun: eul(q3) };
}

/** The aiming pose: grip hand in front of the right shoulder, the sights at eye level. */
const AIM = solveAim([0.07, 0.42, 0.36], [0.6, -1, -0.2]);

/**
 * Rifle raised to the shoulder: 0 = low ready, 1 = aiming along the facing (the stock in the
 * shoulder, the cheek on it). Right arm and forearm lift, the torso turns into the shot.
 */
function aim(p: P, k: number) {
  p.addRot('armR', AIM.arm[0] * k, AIM.arm[1] * k, AIM.arm[2] * k)
    .addRot('foreR', AIM.fore[0] * k, AIM.fore[1] * k, AIM.fore[2] * k)
    .addRot('gun', AIM.gun[0] * k, AIM.gun[1] * k, AIM.gun[2] * k)
    .addRot('torso', 0.03 * k, AIM_TWIST * k, 0)
    .addRot('head', 0.12 * k, -AIM_TWIST * 0.85 * k, 0.14 * k);
}

/** Shots within [from, to): a muzzle flash and a recoil kick that settles before the next. */
function fire(p: P, t: number, from: number, to: number, period: number) {
  if (t < from || t >= to + period) return;
  const n = Math.floor((t - from) / period);
  const shotT = t - from - n * period;
  if (from + n * period >= to) return;
  const kick = Math.exp(-shotT * 18) * ramp(shotT, 0, 0.015);
  if (shotT < 0.06) p.scale('flash', 1.1 + 0.6 * Math.sin(t * 97) * Math.sin(t * 41));
  p.addRot('gun', -0.16 * kick)
    .addOff('gun', 0, 0.004 * kick, -0.035 * kick)
    .addRot('foreR', -0.08 * kick)
    .addRot('armR', -0.04 * kick)
    .addRot('torso', -0.05 * kick, 0.02 * kick)
    .addRot('head', -0.05 * kick)
    .addOff('hips', 0, 0, -0.012 * kick);
}

/** Hip joint height above the ankle with the leg straight. */
const HIP_H = LEG + SHIN;

/**
 * Two-bone solve of one leg: the ankle at `z` ahead of the hip joint and `y` above its rest
 * height, the hips dropped by `drop` and pitched by `pitch`; the foot stays level (plus `toe`,
 * positive = toes down).
 */
function legIK(p: P, side: 0 | 1, z: number, y: number, drop: number, pitch: number, toe: number) {
  const leg: R = side === 0 ? 'legL' : 'legR';
  const knee: R = side === 0 ? 'kneeL' : 'kneeR';
  const foot: R = side === 0 ? 'footL' : 'footR';
  const h = HIP_H - drop - y;
  const d = Math.min(Math.hypot(h, z), HIP_H - 1e-4);
  const c2 = (d * d - LEG * LEG - SHIN * SHIN) / (2 * LEG * SHIN);
  const k = Math.acos(Math.max(-1, Math.min(1, c2)));
  const phi = Math.atan2(z, h) + Math.atan2(SHIN * Math.sin(k), LEG + SHIN * Math.cos(k));
  const t1 = -phi - pitch;
  p.addRot(leg, t1).addRot(knee, k).addRot(foot, -(t1 + k + pitch) + toe);
}

/**
 * Both feet planted (left, right: [ahead of the hip, lifted]) while the hips drop by `drop`:
 * the knees bend just as much as they must, so the boots never sink into the ground.
 */
function stance(
  p: P,
  drop: number,
  l: [number, number],
  r: [number, number],
  pitch = 0,
  toes: [number, number] = [0, 0],
) {
  p.addOff('hips', 0, -drop, 0).addRot('hips', pitch);
  legIK(p, 0, l[0], l[1], drop, pitch, toes[0]);
  legIK(p, 1, r[0], r[1], drop, pitch, toes[1]);
}

/** One foot over a step cycle (phase `ph`): planted and sliding back, then lifted forward. */
function footCycle(ph: number, step: number, lift: number): [number, number, number] {
  const u = (((ph / (2 * PI)) % 1) + 1) % 1;
  const st = 0.6;
  if (u < st) {
    const k = u / st;
    const off = ramp(k, 0.75, 1);
    // Heel rises at the end of the stance (toe-off).
    return [step * (0.5 - k), 0.05 * off, 0.45 * off];
  }
  const k = (u - st) / (1 - st);
  const e = k * k * (3 - 2 * k);
  return [step * (-0.5 + e), lift * Math.sin(PI * Math.min(1, k * 1.15)), -0.25 * Math.sin(PI * k)];
}

/**
 * A walking stride at phase `ph`: feet on proper step cycles (solved per leg), hips bobbing low
 * at double support, pelvis turning with the leading leg, torso and arms countering it.
 */
function stride(p: P, ph: number, step: number, lift: number, drop = 0.02) {
  const [lz, ly, lt] = footCycle(ph, step, lift);
  const [rz, ry, rt] = footCycle(ph + PI, step, lift);
  const bob = 0.022 * (0.5 + 0.5 * Math.cos(2 * ph));
  const yaw = 0.11 * Math.cos(ph);
  stance(p, drop + bob, [lz, ly], [rz, ry], 0, [lt, rt]);
  p.addRot('hips', 0, yaw, 0.04 * Math.sin(ph))
    .addRot('torso', 0, -1.3 * yaw, -0.035 * Math.sin(ph))
    .addRot('head', 0, 0.3 * yaw, 0.015 * Math.sin(ph))
    .addRot('pack', 0.06 * Math.sin(2 * ph - 0.9))
    .addRot('ant', 0.12 * Math.sin(2 * ph - 1.6), 0, 0.06 * Math.sin(ph - 1));
}

/** Per-figure stance (yaw, a step aside) and the leader's drone, which hovers in every clip. */
function personal(p: P, c: ClipCtx) {
  p.rot('root', 0, (c.seed - 0.5) * 0.45).off('root', (c.seed - 0.5) * 0.1, 0, 0);
  const tm = c.time;
  p.off('drone', 0.12 * Math.sin(tm * 0.5 + c.seed * 6), 0.06 * Math.sin(tm * 1.3), 0.1 * Math.cos(tm * 0.5 + c.seed * 6))
    .rot('drone', 0.08 * Math.sin(tm * 0.9), tm * 0.8, 0.08 * Math.cos(tm * 1.1));
}

function breathe(p: P, c: ClipCtx, k = 1) {
  const br = Math.sin(c.time * 1.6 + c.seed * 6.3);
  p.addRot('torso', 0.02 * br * k)
    .addRot('head', -0.012 * br * k)
    .addOff('hips', 0, 0.003 * br * k)
    .addRot('armR', -0.01 * br * k)
    .addRot('pack', 0.012 * br * k)
    .addRot('ant', 0.03 * Math.sin(c.time * 2.1 + c.seed * 4), 0, 0.03 * Math.sin(c.time * 1.7 + c.seed));
}

/** Kneeling on the right knee, left foot planted, crouched over the rifle. */
function kneel(p: P, k: number) {
  p.addOff('hips', 0, -0.4 * k, -0.04 * k)
    .addRot('hips', 0.12 * k)
    .addRot('legL', -1.5 * k, 0, -0.08 * k)
    .addRot('kneeL', 1.5 * k)
    .addRot('footL', -0.08 * k)
    .addRot('legR', 0.05 * k, 0, 0.08 * k)
    .addRot('kneeR', 1.62 * k)
    .addRot('footR', 0.65 * k)
    .addRot('torso', 0.18 * k)
    .addRot('head', -0.2 * k);
}

/** Wraps a clip with the pieces every clip shares. */
function clip(fn: (p: P, c: ClipCtx) => void) {
  return (p: P, c: ClipCtx) => {
    personal(p, c);
    fn(p, c);
    leftArm(p);
  };
}

const idle = clip((p, c) => {
  breathe(p, c);
  const look = wobble(c.time * 0.28, c.seed);
  p.addRot('head', 0.06 * wobble(c.time * 0.2, c.seed + 3), (c.i === 0 ? 0.7 : 0.45) * look);
  p.addRot('torso', 0, 0.12 * look);
  // Weight shifts from one leg to the other: one knee relaxes, the hip drops on that side.
  const shift = Math.sin(c.time * 0.4 + c.seed * 9);
  stance(p, 0.02 + 0.012 * Math.abs(shift), [0.03 + 0.02 * c.seed, 0], [-0.03, 0]);
  p.addRot('hips', 0, 0, 0.04 * shift).addRot('torso', 0, 0, -0.035 * shift);
  p.addRot('armR', 0.04 * wobble(c.time * 0.45, c.seed + 1), 0, 0.02 * wobble(c.time * 0.3, c.seed + 5));
  // Now and then one of them checks the rifle or glances down the sights.
  const cyc = (c.time * 0.09 + c.seed * 3.7) % 1;
  const glance = envelope(cyc * 10, 0.5, 2.4);
  aim(p, 0.75 * glance);
});

const walkMap = clip((p, c) => {
  const ph = c.time * 2 * PI * 1.7 + c.seed * 1.9;
  stride(p, ph, 0.56, 0.13);
  p.addRot('torso', 0.06).addRot('head', -0.04, 0.15 * wobble(c.time * 0.4, c.seed));
  // The rifle bounces with the steps.
  p.addRot('armR', 0.04 * Math.sin(2 * ph - 0.5)).addRot('foreR', 0.03 * Math.sin(2 * ph - 0.9));
});

const walkBattle = clip((p, c) => {
  // Crouched advance, rifle up, short quick steps; the torso stays steady over the sights.
  const ph = c.time * 2 * PI * 2.2 + c.seed * 1.3;
  stride(p, ph, 0.42, 0.12, 0.15);
  p.addRot('torso', 0.3, 0.1 * Math.sin(ph)).addRot('head', -0.4);
  aim(p, 0.8);
  p.addRot('armR', 0.02 * Math.sin(2 * ph)).addRot('gun', 0.02 * Math.sin(2 * ph + 1));
});

function volley(p: P, c: ClipCtx, impact: number, len: number) {
  breathe(p, c, 0.4);
  const lag = c.seed * 0.18;
  const t = c.t;
  const k = ramp(t, 0, impact - 0.1) * (1 - ramp(t, len - 0.4, len));
  aim(p, k);
  // Braced stance: one foot forward, knees bent, weight forward.
  stance(p, 0.055 * k, [0.2 * k, 0], [-0.17 * k, 0], 0, [0, 0.2 * k]);
  p.addRot('torso', 0.08 * k);
  const heavy = c.i === 2;
  fire(p, t, impact - 0.05 + lag, impact + (heavy ? 0.45 : 0.3) + lag, heavy ? 0.08 : 0.15);
}

const attackMap = clip((p, c) => volley(p, c, 0.45, 1.5));
const attackBattle = clip((p, c) => volley(p, c, 0.5, 1.3));

const hurt = clip((p, c) => {
  // A violent jerk away from the hit, a stagger step back, then recovery.
  const t = c.t - c.seed * 0.06;
  const e = Math.exp(-Math.max(0, t) * 5) * ramp(t, 0, 0.05);
  const step = envelope(t, 0.18, 0.7);
  const side = c.seed < 0.5 ? -1 : 1;
  // The hips are knocked back; the right foot steps back to catch the weight.
  const back = 0.09 * e + 0.05 * step;
  const lift = 0.07 * Math.sin(PI * ramp(t, 0.05, 0.4)) * (1 - ramp(t, 0.4, 0.45));
  p.addOff('hips', 0, 0, -back);
  stance(p, 0.02 + 0.07 * step, [0.03 + back, 0], [0.0 + back - 0.24 * step, lift], -0.08 * e);
  p.addRot('torso', -0.42 * e, 0.3 * side * e, 0.22 * side * e)
    .addRot('head', -0.45 * e + 0.2 * step, 0.25 * side * e, 0.15 * side * e)
    .addRot('armR', 0.35 * e, 0, 0.2 * side * e)
    .addRot('foreR', 0.25 * e)
    .addRot('gun', 0.25 * e)
    .addRot('pack', -0.12 * e)
    .addRot('ant', -0.3 * e, 0, 0.2 * side * e);
});

const block = clip((p, c) => {
  // Brace: drop low, turn a shoulder to the threat and tuck the helmet behind the rifle.
  const e = envelope(c.t - c.seed * 0.06, 0.12, 0.8);
  stance(p, 0.24 * e, [0.22 * e, 0], [-0.2 * e, 0], 0, [0, 0.35 * e]);
  p.addRot('hips', 0, 0.35 * e)
    .addRot('torso', 0.45 * e, 0.25 * e, 0)
    .addRot('head', 0.35 * e, -0.2 * e)
    .addRot('armR', -0.9 * e, 0, 0.15 * e)
    .addRot('foreR', -0.6 * e)
    .addRot('gun', 0.2 * e, 0.6 * e, 0.4 * e);
});

const cover = clip((p, c) => {
  breathe(p, c, 0.7);
  kneel(p, 1);
  // Every few seconds a figure rises to peek over the cover and aims, then ducks again.
  const cyc = (c.time * 0.2 + c.seed * 5.1) % 1;
  const peek = envelope(cyc * 4.5, 0.35, 1.5);
  p.addOff('hips', 0, 0.12 * peek).addRot('torso', -0.16 * peek).addRot('head', 0.12 * peek);
  aim(p, 0.25 + 0.75 * peek);
  const scan = wobble(c.time * 0.35, c.seed);
  p.addRot('head', 0.12 * (1 - peek), 0.45 * scan * (1 - peek));
});

const death = clip((p, c) => {
  const t = Math.max(0, c.t - c.seed * 0.08);
  const back = c.seed < 0.6;
  const dir = back ? -1 : 1;
  const side = c.seed < 0.3 || c.seed > 0.8 ? -1 : 1;
  // The hit snaps the body back and the knees give; then the figure topples stiffly over its
  // feet, the legs straightening as it goes down, hits the ground, bounces once and lies still.
  const jerk = Math.exp(-t * 6) * ramp(t, 0, 0.05);
  const buckle = ramp(t, 0.04, 0.4);
  const fall = ramp(t, 0.22, 0.82);
  const fall2 = fall * fall;
  const land = ramp(t, 0.8, 0.86);
  const bounce = Math.sin(clamp01((t - 0.82) / 0.22) * PI) * 0.05;
  const limp = ramp(t, 0.55, 1.1);
  const settle = 1 - 0.85 * fall;
  p.addRot('torso', -0.5 * jerk + dir * 0.18 * fall + 0.3 * buckle * settle, 0.3 * side * jerk, 0.2 * side * fall)
    .addRot('head', -0.5 * jerk + dir * 0.3 * fall2 + 0.3 * buckle * settle, 0.5 * side * limp, 0)
    .addOff('hips', 0, -0.3 * buckle * settle, -0.05 * buckle * dir * settle)
    .addRot('legL', -0.7 * buckle * settle - 0.12 * limp, 0, -0.1 * limp)
    .addRot('legR', -0.4 * buckle * settle - 0.05 * limp, 0, 0.14 * limp)
    .addRot('kneeL', 1.2 * buckle * settle + 0.25 * limp)
    .addRot('kneeR', 0.8 * buckle * settle + 0.1 * limp)
    .addRot('footL', -0.4 * buckle * settle + 0.3 * limp)
    .addRot('footR', -0.3 * buckle * settle + 0.3 * limp)
    .addRot('root', dir * 1.5 * fall2, 0, side * 0.1 * fall)
    .addOff('root', 0, (back ? 0.2 : 0.15) * land + bounce, dir * 0.12 * fall2)
    .addRot('armR', (back ? -1.5 : 0.4) * fall, 0, side * 0.5 * limp)
    .addRot('foreR', -0.5 * limp)
    .addRot('gun', 0.6 * limp, 0.7 * limp, 0.3 * limp)
    .addRot('pack', -0.2 * jerk)
    .addRot('ant', -0.6 * fall, 0, 0.4 * side * fall);
  // Then the body sinks into the ground and is gone.
  const gone = ramp(t, 1.5, 2.15);
  p.addOff('root', 0, -0.45 * gone).scale('root', 1 - gone);
});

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
      at: [0, 1.2, 0.2],
      size: 0.08,
      spread: 0.45,
      rise: 0.55,
      gravity: 1.0,
      count: 26,
      rate: 1.6,
    },
    attack: {
      kind: 'smoke',
      at: [0, 1.3, 1.0],
      size: 0.1,
      grow: 2.4,
      rise: 0.45,
      spread: 0.3,
      count: 14,
      rate: 0.9,
      opacity: 0.28,
      drift: [0, 0, 0.25],
      color: '#9fb6c2',
      color2: '#dfe8ee',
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
