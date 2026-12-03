/**
 * Marine: a squad of five colonial line troopers, centuries from now. Mass-produced and worn,
 * but full space gear: a big rounded-angular helmet that encloses the head, with a dark
 * wrap-around visor (a lit HUD line inside), a raised crest ridge in the faction paint, ear and
 * sensor pods and a side lens; a ribbed neck seal with hoses; chunky faceted armor shells on
 * chest and back over a dark flexible undersuit, layered abdomen plates; large rounded
 * pauldrons, thick bracers with ribbed cuffs, bulky gauntlets with segmented fingers; a heavy
 * utility belt with pouches, a console module and a medical pouch; thigh, knee and shin plates
 * and armored boots; a long, dark rifle with an integrated scope and a long shroud. Two-tone
 * paint from the palette (light worn hull plates, accent stripes and panels, glow lights), with
 * scuffs, mismatched plates and per-figure gear. The leader has a long antenna on the pack and a
 * holo drone hovering over him.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import {
  alignY,
  mix,
  shade,
  type ColorLike,
  type LoftRing,
  type ModelBuilder,
  type V3,
} from '../models/kit';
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

/** Plate paint: standard issue (hull), a worn replacement, or full faction paint. */
type PlateKind = 'issue' | 'scav' | 'paint';
type ShinKind = 'long' | 'short' | 'bare';

interface Kit {
  lead?: boolean;
  /** Current pattern (smooth) or an older, faceted, worn one. */
  helmet: 'issue' | 'old';
  /** Left and right pauldron. */
  pauldrons: [PlateKind, PlateKind];
  chest: PlateKind;
  shins: [ShinKind, ShinKind];
  knees: [boolean, boolean];
  gun: 'rifle' | 'heavy';
  sling?: 'bag' | 'cutter' | 'cells';
  /** Sealant patches on the undersuit. */
  patch?: boolean;
  /** Hazard tape round the helmet. */
  tape?: boolean;
  /** Which side carries the sensor lens. */
  lens: -1 | 1;
}

/** Formation (meters, front +z) and gear of the five figures; index 0 is the leader. */
const SQUAD: { at: V3; s: number; kit: Kit }[] = [
  {
    at: [0.05, 0, 0.78],
    s: 1.122,
    kit: {
      lead: true,
      helmet: 'issue',
      pauldrons: ['paint', 'paint'],
      chest: 'issue',
      shins: ['long', 'long'],
      knees: [true, true],
      gun: 'rifle',
      lens: 1,
    },
  },
  {
    at: [-0.95, 0, 0.18],
    s: 1.067,
    kit: {
      helmet: 'old',
      pauldrons: ['scav', 'issue'],
      chest: 'issue',
      shins: ['short', 'long'],
      knees: [true, false],
      gun: 'rifle',
      sling: 'bag',
      patch: true,
      lens: -1,
    },
  },
  {
    at: [0.98, 0, 0.0],
    s: 1.144,
    kit: {
      helmet: 'issue',
      pauldrons: ['issue', 'paint'],
      chest: 'paint',
      shins: ['long', 'long'],
      knees: [true, true],
      gun: 'heavy',
      sling: 'cells',
      lens: 1,
    },
  },
  {
    at: [-0.42, 0, -0.85],
    s: 1.1,
    kit: {
      helmet: 'issue',
      tape: true,
      pauldrons: ['issue', 'scav'],
      chest: 'scav',
      shins: ['bare', 'short'],
      knees: [false, true],
      gun: 'rifle',
      sling: 'cutter',
      lens: 1,
    },
  },
  {
    at: [0.56, 0, -0.92],
    s: 1.045,
    kit: {
      helmet: 'old',
      tape: true,
      pauldrons: ['paint', 'issue'],
      chest: 'issue',
      shins: ['long', 'bare'],
      knees: [true, true],
      gun: 'rifle',
      sling: 'bag',
      patch: true,
      lens: -1,
    },
  },
];

interface Colors {
  hull: string;
  hullDk: string;
  worn: string;
  wornDk: string;
  scuff: string;
  under: string;
  underLt: string;
  rib: string;
  rubber: string;
  accent: string;
  accentDk: string;
  red: string;
  glow: string;
  hud: string;
  visor: string;
  visorGlass: string;
  metal: string;
  gunmetal: string;
  gun: string;
  gunDk: string;
  dark: string;
  tarp: string;
  sealant: string;
}

const hex = (c: ColorLike) => (typeof c === 'string' ? c : `#${c.getHexString()}`);

function colors(t: Tones): Colors {
  const hull = mix(t.hull, t.worn, 0.3);
  const worn = mix(t.worn, t.rust, 0.16);
  const under = shade(t.frame, 0.62);
  return {
    hull: hex(hull),
    hullDk: hex(shade(hull, 0.72)),
    worn: hex(worn),
    wornDk: hex(shade(worn, 0.7)),
    scuff: hex(mix(t.wornDark, t.dark, 0.35)),
    under: hex(under),
    underLt: hex(shade(t.frame, 0.9)),
    rib: hex(mix(t.frame, t.dark, 0.6)),
    rubber: '#16181c',
    accent: hex(t.accent),
    accentDk: hex(t.accentDark),
    red: '#d4382c',
    glow: hex(t.glow),
    hud: hex(mix(t.glow, '#ffffff', 0.25)),
    visor: '#07090d',
    visorGlass: hex(mix(t.glow, '#04070b', 0.86)),
    metal: hex(t.metal),
    gunmetal: hex(mix(t.dark, t.metal, 0.32)),
    gun: hex(mix(t.dark, t.frame, 0.3)),
    gunDk: hex(t.dark),
    dark: hex(t.dark),
    tarp: hex(t.tarp),
    sealant: '#c9b98a',
  };
}

function plateColor(c: Colors, k: PlateKind): string {
  return k === 'scav' ? c.worn : k === 'paint' ? c.accent : c.hull;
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

/** A short painted band round a limb (a loft ring pair), e.g. accent stripes on bracers. */
function band(b: ModelBuilder, color: string, from: V3, dir: V3, r: [number, number], w: number) {
  b.loft(
    'body',
    color,
    [
      { at: from, r },
      { at: [from[0] + dir[0] * w, from[1] + dir[1] * w, from[2] + dir[2] * w], r },
    ],
    { seg: 12, power: 2.4, caps: [false, false] },
  );
}

// ---------------------------------------------------------------------------------------------
// Skeleton layout (figure meters, front +z)

const HIPS: V3 = [0, 0.86, 0];
const LEG = 0.41;
const SHIN = 0.39;
const SHOULDER_L: V3 = [-0.205, 0.385, 0];
const SHOULDER_R: V3 = [0.205, 0.385, 0];

// Build: the parts are authored at slim proportions and reshaped per bone (`shapes`) into a
// stocky armored trooper: shorter legs and torso, a wider, deeper torso and hips, thicker
// limbs and a slightly smaller helmet. Bone positions follow their parent's shape.
const LEG_K = 0.36 / LEG;
const SHIN_K = 0.34 / SHIN;
const TORSO_S: V3 = [1.2, 0.9, 1.22];
const HIPS_S: V3 = [1.2, 1, 1.2];
/** Effective (reshaped) segment lengths and shoulder joints, for the IK and aim solvers. */
const LEG_E = LEG * LEG_K;
const SHIN_E = SHIN * SHIN_K;
const SHOULDER_LE: V3 = [SHOULDER_L[0] * TORSO_S[0], SHOULDER_L[1] * TORSO_S[1], 0];
const SHOULDER_RE: V3 = [SHOULDER_R[0] * TORSO_S[0], SHOULDER_R[1] * TORSO_S[1], 0];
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
      c.under,
      [
        { at: [0, 0.07, 0], r: [0.148, 0.1] },
        { at: [0, -0.03, 0], r: [0.162, 0.108] },
        { at: [0, -0.12, 0.0], r: [0.15, 0.1] },
        { at: [0, -0.17, 0.0], r: [0.1, 0.08] },
      ],
      { seg: 16, power: 2.6 },
    );
    // Heavy utility belt: a thick strap with hull-colored buckles and pouches all round.
    b.loft(
      'body',
      c.underLt,
      [
        { at: [0, 0.03, 0], r: [0.176, 0.122] },
        { at: [0, 0.0, 0], r: [0.182, 0.126] },
        { at: [0, -0.035, 0], r: [0.178, 0.123] },
      ],
      { seg: 18, power: 2.8 },
    );
    for (const y of [0.024, -0.03])
      b.loft(
        'body',
        c.rubber,
        [
          { at: [0, y - 0.004, 0], r: [0.184, 0.128] },
          { at: [0, y + 0.004, 0], r: [0.184, 0.128] },
        ],
        { seg: 18, power: 2.8, caps: [false, false] },
      );
    // Buckle with a lit status bar.
    b.bbox('body', c.hull, [0.07, 0.06, 0.03], 0.01, { at: [0, -0.03, 0.12] });
    b.quad('lights', c.glow, 0.04, 0.007, {
      at: [0, 0.0, 0.1355],
      blink: { mode: 'pulse', speed: 0.4 },
    });
    // Console module on the left front: a small display with bars and two keys.
    b.group({ at: [-0.085, -0.04, 0.115], rot: [0, -0.4, 0] }, (g) => {
      g.bbox('metal', c.gunmetal, [0.07, 0.055, 0.035], 0.008, { at: [0, 0, 0] });
      g.quad('lights', c.hud, 0.046, 0.022, {
        at: [0, 0.03, 0.0182],
        blink: { mode: 'flicker', speed: 0.25 },
      });
      for (let i = 0; i < 3; i++)
        g.quad('lights', i === 2 ? '#ffb02e' : c.glow, 0.006, 0.01 + i * 0.004, {
          at: [-0.012 + i * 0.012, 0.012, 0.0185],
          blink: { mode: 'pulse', speed: 0.6 + i * 0.3, phase: i / 3 },
        });
      g.box('body', c.red, [0.01, 0.008, 0.004], { at: [0.026, 0.01, 0.018] });
    });
    // Medical pouch on the right front with a red cross.
    b.group({ at: [0.09, -0.045, 0.11], rot: [0, 0.42, 0] }, (g) => {
      g.bbox('body', c.hull, [0.06, 0.06, 0.04], 0.01, { at: [0, 0, 0] });
      g.box('body', c.hullDk, [0.064, 0.012, 0.044], { at: [0, 0.055, 0] });
      g.quad('body', c.red, 0.03, 0.01, { at: [0, 0.03, 0.0205] });
      g.quad('body', c.red, 0.01, 0.03, { at: [0, 0.03, 0.0205] });
    });
    // Pouches round the sides and back.
    for (const [a, w] of [
      [1.25, 0.05],
      [-1.25, 0.05],
      [2.3, 0.06],
      [-2.3, 0.06],
    ] as [number, number][]) {
      const x = Math.sin(a) * 0.17;
      const z = Math.cos(a) * 0.12;
      b.bbox('body', a > 2 || a < -2 ? c.worn : c.hull, [w, 0.065, 0.04], 0.01, {
        at: [x, -0.07, z],
        rot: [0, a, 0],
      });
      b.box('body', c.rubber, [w + 0.004, 0.01, 0.044], { at: [x, -0.012, z], rot: [0, a, 0] });
    }
    // Hip plates over the sides and a groin plate.
    for (const sx of [-1, 1])
      b.group({ at: [0.186 * sx, -0.045, 0.0], rot: [0, (sx * PI) / 2, 0.12 * sx] }, (g) => {
        g.plate(
          'body',
          c.hull,
          [
            [-0.065, 0],
            [0.065, 0],
            [0.055, -0.1],
            [0.0, -0.12],
            [-0.055, -0.1],
          ],
          0.022,
          { bevel: 0.008 },
        );
        g.strip(c.accent, [-0.05, -0.012, 0.0115], [0.05, -0.012, 0.0115], 0.006);
        scuffs(g, 0.1, -0.1, -0.02, 0.011, c.scuff);
      });
    b.group({ at: [0, -0.075, 0.112], rot: [-0.12, 0, 0] }, (g) =>
      g.plate(
        'body',
        c.hullDk,
        [
          [-0.045, 0.02],
          [0.045, 0.02],
          [0.03, -0.07],
          [-0.03, -0.07],
        ],
        0.02,
      ),
    );
    // Spare cells on the right hip.
    for (let i = 0; i < (k.sling === 'cells' ? 3 : 1); i++) {
      const z = -0.07 - i * 0.042;
      b.cyl('metal', c.gunmetal, 0.017, 0.017, 0.07, { at: [0.2, -0.13, z], seg: 8 });
      b.cyl('lights', c.glow, 0.011, 0.011, 0.012, {
        at: [0.2, -0.062, z],
        seg: 8,
        blink: { mode: 'pulse', speed: 0.3 },
      });
    }
    if (k.patch)
      b.quad('body', c.sealant, 0.05, 0.04, { at: [-0.12, -0.14, 0.085], rot: [0, -0.5, 0.3] });
  });
}

function leg(f: FigureBuilder<R>, c: Colors, k: Kit, side: 0 | 1) {
  const sx = side === 0 ? -1 : 1;
  const legR: R = side === 0 ? 'legL' : 'legR';
  const kneeR: R = side === 0 ? 'kneeL' : 'kneeR';
  const footR: R = side === 0 ? 'footL' : 'footR';
  const shin = k.shins[side];
  const thighCol = k.chest === 'scav' && side === 1 ? c.worn : c.hull;
  f.bone(legR, 'hips', [0.093 * sx, -0.07, 0], (b) => {
    b.loft(
      'body',
      c.under,
      [
        { at: [0, 0.03, 0], r: [0.08, 0.086] },
        { at: [0.004 * sx, -0.1, 0.006], r: [0.082, 0.088] },
        { at: [0, -0.28, 0.0], r: [0.066, 0.07] },
        { at: [0, -LEG + 0.02, 0], r: [0.056, 0.06] },
      ],
      { seg: 12, power: 2.2 },
    );
    // Thigh armor: a curved front shell (a partial loft) and an outer side plate.
    b.loft(
      'body',
      thighCol,
      [
        { at: [0.004 * sx, -0.04, 0.03], r: [0.086, 0.078] },
        { at: [0.004 * sx, -0.14, 0.032], r: [0.084, 0.074] },
        { at: [0, -0.25, 0.022], r: [0.068, 0.062] },
      ],
      { seg: 12, power: 2.6 },
    );
    b.group({ at: [0.088 * sx, -0.12, 0.0], rot: [0, (sx * PI) / 2, 0] }, (g) => {
      g.plate(
        'body',
        thighCol,
        [
          [-0.05, 0.07],
          [0.05, 0.07],
          [0.045, -0.09],
          [-0.04, -0.1],
        ],
        0.02,
      );
      g.strip(k.lead ? c.accent : c.hullDk, [-0.035, 0.05, 0.0105], [-0.03, -0.08, 0.0105], 0.008);
      scuffs(g, 0.08, -0.08, 0.05, 0.01, c.scuff);
    });
    b.group({ at: [0, -0.14, 0.104], rot: [-0.03, 0, 0] }, (g) =>
      scuffs(g, 0.1, -0.08, 0.08, 0, c.scuff),
    );
    // Thigh strap with a holstered tool on the outside of the right leg.
    if (side === 1) {
      b.loft(
        'body',
        c.rubber,
        [
          { at: [0, -0.205, 0], r: [0.074, 0.075] },
          { at: [0, -0.222, 0], r: [0.074, 0.075] },
        ],
        { seg: 12, power: 2.4 },
      );
      b.bbox('body', c.underLt, [0.03, 0.11, 0.07], 0.008, { at: [0.09, -0.27, -0.005] });
    }
    if (k.patch && side === 0)
      b.quad('body', c.sealant, 0.04, 0.05, { at: [-0.072, -0.3, 0.035], rot: [0, -1.0, 0.4] });
  });
  f.bone(kneeR, legR, [0, -LEG, 0], (b) => {
    // Segmented knee joint: ribbed rubber rings, then the armored shin.
    ribs(b, c.rib, [0, 0.035, 0], [0, -1, 0], 0.062, 3, 0.026);
    b.loft(
      'body',
      c.under,
      [
        { at: [0, 0.01, 0], r: [0.056, 0.06] },
        { at: [0, -0.1, -0.012], r: [0.06, 0.07] },
        { at: [0, -0.24, -0.006], r: [0.049, 0.053] },
        { at: [0, -SHIN + 0.04, 0], r: [0.046, 0.048] },
      ],
      { seg: 12, power: 2.2 },
    );
    if (k.knees[side]) {
      // Rounded knee cap with a faction stripe.
      b.dome('body', c.hull, 0.06, {
        at: [0, 0.02, 0.045],
        rot: [PI / 2 - 0.15, 0, 0],
        scale: [1, 0.55, 1.1],
        seg: 12,
        rings: 4,
      });
      b.box('body', c.accent, [0.018, 0.05, 0.012], { at: [0, 0.03, 0.08], rot: [-0.25, 0, 0] });
    }
    if (shin !== 'bare') {
      const len = shin === 'long' ? 0.28 : 0.18;
      const col = shin === 'short' ? c.worn : c.hull;
      b.loft(
        'body',
        col,
        [
          { at: [0, -0.05, 0.012], r: [0.064, 0.064] },
          { at: [0, -0.05 - len * 0.45, 0.008], r: [0.064, 0.066] },
          { at: [0, -0.05 - len, 0.008], r: [0.054, 0.056] },
        ],
        { seg: 12, power: 2.8 },
      );
      b.group({ at: [0, -0.05, 0.075], rot: [0.04, 0, 0] }, (g) => {
        g.plate(
          'body',
          shade(col, 0.92),
          [
            [-0.03, 0],
            [0.03, 0],
            [0.026, -len + 0.03],
            [0, -len + 0.01],
            [-0.026, -len + 0.03],
          ],
          0.014,
        );
        g.strip(c.accent, [0, -0.02, 0.0075], [0, -len * 0.55, 0.0075], 0.008);
        scuffs(g, 0.06, -len, -0.02, 0.007, c.scuff);
      });
    } else {
      // Bare shin: tape wrapped over the undersuit.
      for (let i = 0; i < 3; i++)
        b.torus('body', c.tarp, 0.052, 0.008, {
          at: [0, -0.1 - i * 0.03, -0.004],
          rot: [0.15, 0, 0],
          seg: 10,
        });
    }
  });
  f.bone(footR, kneeR, [0, -SHIN, 0], (b) => {
    // Ankle seal and an armored magnetic boot: a hull shell over a thick dark sole.
    ribs(b, c.rib, [0, 0.045, 0], [0, -1, 0], 0.054, 2, 0.022);
    b.loft(
      'body',
      c.hull,
      [
        { at: [0, 0.045, -0.01], r: [0.058, 0.06] },
        { at: [0, -0.02, -0.012], r: [0.064, 0.07] },
      ],
      { seg: 12, power: 2.8 },
    );
    b.loft(
      'body',
      c.hull,
      [
        { at: [0, -0.04, -0.09], r: [0.056, 0.045] },
        { at: [0, -0.035, -0.01], r: [0.062, 0.06] },
        { at: [0, -0.05, 0.08], r: [0.06, 0.042] },
        { at: [0, -0.06, 0.15], r: [0.05, 0.024] },
      ],
      { seg: 10, power: 3, hint: [1, 0, 0] },
    );
    b.bbox('body', c.rubber, [0.128, 0.034, 0.28], 0.009, { at: [0, -0.095, 0.03] });
    b.bbox('body', c.hullDk, [0.11, 0.028, 0.06], 0.008, {
      at: [0, -0.05, 0.12],
      rot: [0.35, 0, 0],
    });
    b.box('body', c.accent, [0.008, 0.03, 0.08], { at: [0.06 * sx, -0.04, 0.0] });
    b.quad('lights', c.glow, 0.004, 0.012, {
      at: [0.0645 * sx, -0.07, -0.04],
      rot: [0, (sx * PI) / 2, 0],
    });
  });
}

function torso(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const chest = plateColor(c, k.chest);
  f.bone('torso', 'hips', [0, 0.05, 0], (b) => {
    // Dark flexible undersuit (seen at the waist, arms and neck).
    b.loft(
      'body',
      c.under,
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
    // Layered abdomen plates: three overlapping bands, each wider at the top.
    for (let i = 0; i < 3; i++) {
      const y = 0.05 + i * 0.048;
      const w = 1 + i * 0.05;
      b.loft(
        'body',
        i === 1 && k.chest === 'scav' ? c.worn : c.hull,
        [
          { at: [0, y + 0.02, 0.012], r: [0.152 * w, 0.112 * w] },
          { at: [0, y - 0.006, 0.012], r: [0.148 * w, 0.11 * w] },
          { at: [0, y - 0.018, 0.01], r: [0.138 * w, 0.102 * w] },
        ],
        { seg: 16, power: 2.7 },
      );
    }
    // Chunky cuirass: one shell over chest and back, flattened at the front and back.
    b.loft(
      'body',
      chest,
      [
        { at: [0, 0.17, 0.01], r: [0.168, 0.12] },
        { at: [0, 0.22, 0.014], r: [0.194, 0.136] },
        { at: [0, 0.31, 0.012], r: [0.208, 0.14] },
        { at: [0, 0.385, 0.0], r: [0.19, 0.124] },
        { at: [0, 0.44, -0.008], r: [0.13, 0.096] },
      ],
      { seg: 16, power: 3 },
    );
    // Faceted chest plates over the shell: two pectoral facets and a keel ridge.
    for (const sx of [-1, 1])
      b.group({ at: [0.075 * sx, 0.3, 0.146], rot: [-0.18, 0.32 * sx, 0] }, (g) => {
        g.plate(
          'body',
          shade(chest, 0.96),
          [
            [-0.065, -0.075],
            [0.065, -0.06],
            [0.07, 0.045],
            [0.03, 0.07],
            [-0.065, 0.06],
          ],
          0.022,
          { bevel: 0.008 },
        );
        scuffs(g, 0.11, -0.06, 0.05, 0.011, k.chest === 'scav' ? c.wornDk : c.scuff);
      });
    b.group({ at: [0, 0.27, 0.16], rot: [-0.12, 0, 0] }, (g) => {
      g.plate(
        'body',
        shade(chest, 0.82),
        [
          [-0.018, -0.09],
          [0.018, -0.09],
          [0.022, 0.08],
          [-0.022, 0.08],
        ],
        0.016,
      );
    });
    // Faction stripe, red warning chevrons, a unit number and glowing trim.
    if (k.chest !== 'paint') {
      b.group({ at: [-0.08, 0.27, 0.163], rot: [-0.18, -0.32, 0] }, (g) => {
        g.plate(
          'body',
          c.accent,
          [
            [-0.05, -0.02],
            [0.05, -0.01],
            [0.05, 0.012],
            [-0.05, 0.002],
          ],
          0.006,
        );
      });
    }
    for (let i = 0; i < 3; i++)
      b.group({ at: [0.07 + i * 0.022, 0.215, 0.152], rot: [-0.18, 0.32, 0] }, (g) =>
        g.plate(
          'body',
          c.red,
          [
            [-0.006, 0.0],
            [0.006, 0.0],
            [0.012, 0.022],
            [0.0, 0.022],
          ],
          0.005,
        ),
      );
    b.quad('body', c.dark, 0.03, 0.016, { at: [0.09, 0.34, 0.163], rot: [-0.2, 0.32, 0] });
    for (const sx of [-1, 1])
      b.strip(c.glow, [0.03 * sx, 0.205, 0.158], [0.12 * sx, 0.215, 0.13], 0.005);
    // Back shell panel under the pack, with a vent.
    b.group({ at: [0, 0.27, -0.13], rot: [0.08, PI, 0] }, (g) => {
      g.plate(
        'body',
        c.hullDk,
        [
          [-0.13, -0.09],
          [0.13, -0.09],
          [0.15, 0.08],
          [0.0, 0.13],
          [-0.15, 0.08],
        ],
        0.02,
      );
    });
    // Neck seal: a hull collar ring the helmet's neck rings lock into, with a lit seam.
    b.torus('body', c.hull, 0.092, 0.026, {
      at: [0, 0.448, -0.005],
      scale: [1, 1, 0.92],
      seg: 18,
    });
    b.torus('lights', c.glow, 0.1, 0.004, { at: [0, 0.465, -0.005], scale: [1, 1, 0.92], seg: 18 });
    // Air hoses from the pack over the shoulders into the collar.
    for (const sx of [-1, 1])
      b.hose(
        'body',
        c.rubber,
        [
          [0.075 * sx, 0.41, -0.17],
          [0.11 * sx, 0.48, -0.11],
          [0.115 * sx, 0.49, -0.02],
          [0.08 * sx, 0.455, 0.06],
        ],
        0.016,
        { seg: 6, samples: 12 },
      );
    // Slung kit: a strap across the chest and what hangs from it.
    if (k.sling) {
      b.hose(
        'body',
        k.sling === 'cutter' ? c.rubber : c.tarp,
        [
          [-0.18, 0.43, 0.04],
          [-0.1, 0.33, 0.17],
          [0.06, 0.18, 0.17],
          [0.17, 0.05, 0.11],
        ],
        0.012,
        { seg: 4, samples: 10 },
      );
      if (k.sling === 'bag') {
        b.bbox('body', c.tarp, [0.12, 0.12, 0.07], 0.02, {
          at: [0.17, -0.1, -0.03],
          rot: [0, 0, 0.1],
        });
        b.box('body', shade(c.tarp, 0.75), [0.124, 0.03, 0.074], {
          at: [0.17, -0.0, -0.03],
          rot: [0, 0, 0.1],
        });
      }
    }
  });
}

function pack(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const heavy = k.gun === 'heavy';
  f.bone('pack', 'torso', [0, 0.26, -0.13], (b) => {
    const w = heavy ? 0.28 : 0.24;
    // Compact life-support pack: a hull casing with a dark core, twin air tanks and LEDs.
    b.bbox('body', c.hull, [w, 0.27, 0.09], 0.025, { at: [0, -0.16, -0.06] });
    b.bbox('body', c.hullDk, [w + 0.012, 0.035, 0.095], 0.01, { at: [0, 0.07, -0.06] });
    b.box('body', c.accent, [w + 0.004, 0.018, 0.092], { at: [0, -0.1, -0.06] });
    for (const sx of [-1, 1]) {
      const x = (w / 2 - 0.045) * sx;
      b.cyl('metal', c.metal, 0.04, 0.04, 0.22, { at: [x, -0.14, -0.13], seg: 12 });
      b.sphere('metal', c.metal, 0.04, { at: [x, 0.08, -0.13], seg: 12, scale: [1, 0.6, 1] });
      b.sphere('metal', c.metal, 0.04, { at: [x, -0.14, -0.13], seg: 12, scale: [1, 0.6, 1] });
      b.torus('body', c.accentDk, 0.042, 0.006, { at: [x, 0.02, -0.13], seg: 12 });
      b.cyl('metal', c.gunmetal, 0.013, 0.013, 0.04, { at: [x, 0.1, -0.13], seg: 6 });
    }
    // Scrubber spine with a vent grille between the tanks.
    b.bbox('metal', c.gunmetal, [0.07, 0.22, 0.05], 0.01, { at: [0, -0.13, -0.12] });
    for (let i = 0; i < 5; i++)
      b.box('body', c.dark, [0.056, 0.008, 0.008], { at: [0, -0.09 + i * 0.032, -0.146] });
    b.strip(c.glow, [0, -0.12, -0.147], [0, 0.06, -0.147], 0.004);
    // Status lights on the side: air, power, a warning amber.
    const leds: [string, number][] = [
      ['#5dff8a', 0.25],
      [c.glow, 0.6],
      ['#ffb02e', 1.3],
    ];
    leds.forEach(([col, sp], i) =>
      b.quad('lights', col, 0.016, 0.012, {
        at: [w / 2 + 0.002, 0.0 - i * 0.025, -0.03],
        rot: [0, PI / 2, 0],
        blink: { mode: i === 2 ? 'blink' : 'pulse', speed: sp },
      }),
    );
    b.quad('lights', c.red, 0.012, 0.012, {
      at: [-(w / 2 + 0.002), 0.03, -0.06],
      rot: [0, -PI / 2, 0],
      blink: { mode: 'blink', speed: 0.7 },
    });
    if (heavy)
      // A power line from the pack to the heavy gun's cell.
      b.hose(
        'body',
        c.rubber,
        [
          [0.14, -0.15, -0.04],
          [0.2, -0.22, 0.04],
          [0.22, -0.3, 0.12],
        ],
        0.014,
        { seg: 5 },
      );
    if (k.sling === 'cutter') {
      // A plasma cutter strapped diagonally across the pack.
      b.group({ at: [0, -0.04, -0.18], rot: [0, 0, 0.8] }, (g) => {
        g.cyl('metal', c.gunmetal, 0.018, 0.022, 0.34, { at: [0, -0.17, 0], seg: 8 });
        g.cyl('metal', c.metal, 0.03, 0.03, 0.05, { at: [0, 0.05, 0], seg: 8 });
        g.cone('lights', '#ff8a3a', 0.012, 0.03, { at: [0, 0.17, 0], seg: 6 });
      });
    }
    if (k.lead) {
      // Comms block for the leader's antenna.
      b.bbox('metal', c.gunmetal, [0.06, 0.12, 0.06], 0.01, { at: [0.11, 0.05, -0.08] });
      b.quad('lights', '#ff3b2f', 0.012, 0.012, {
        at: [0.141, 0.13, -0.08],
        rot: [0, PI / 2, 0],
        blink: { mode: 'blink', speed: 1.1 },
      });
    }
  });
  f.bone('ant', 'pack', [0.11, 0.17, -0.08], (b) => {
    if (k.lead) {
      b.cyl('metal', c.dark, 0.008, 0.005, 0.72, { at: [0, 0, 0], seg: 5 });
      for (const y of [0.24, 0.46])
        b.cyl('metal', c.gunmetal, 0.014, 0.014, 0.02, { at: [0, y, 0], seg: 6 });
      b.sphere('lights', '#ff3b2f', 0.016, {
        at: [0, 0.73, 0],
        seg: 6,
        blink: { mode: 'blink', speed: 0.8 },
      });
    } else {
      b.cyl('metal', c.dark, 0.006, 0.004, 0.16, { at: [0, -0.04, 0], seg: 4 });
      b.sphere('lights', c.glow, 0.008, {
        at: [0, 0.12, 0],
        seg: 4,
        blink: { mode: 'pulse', speed: 0.5 },
      });
    }
  });
}

/** Helmet shell: center and radii (head space) and the section squareness. */
const HC: V3 = [0, 0.158, -0.01];
const HR: V3 = [0.154, 0.164, 0.172];
const HPOW = 2.4;

/** Rings of the helmet shell (an egg of superellipse sections), `e` larger all round. */
function helmetRings(e: number, a0: number, a1: number, n: number, sx = 1): LoftRing[] {
  const rings: LoftRing[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * i) / (n - 1);
    const k = Math.cos(a);
    rings.push({
      at: [0, HC[1] + (HR[1] + e) * Math.sin(a), HC[2]],
      r: [(HR[0] + e) * k * sx, (HR[2] + e) * k],
    });
  }
  return rings;
}

/**
 * A point on the helmet surface (plus `e` out) at elevation `a` (0 = the equator at the front,
 * pi/2 = the top, pi = the back) and side offset `x`.
 */
function helmetPoint(a: number, x: number, e: number): V3 {
  const k = Math.abs(Math.cos(a));
  const rx = (HR[0] + e) * Math.max(k, 1e-3);
  const rz = (HR[2] + e) * k;
  const u = Math.min(0.999, Math.abs(x) / rx);
  const z = Math.sign(Math.cos(a)) * rz * Math.pow(1 - Math.pow(u, HPOW), 1 / HPOW);
  return [x, HC[1] + (HR[1] + e) * Math.sin(a), HC[2] + z];
}

/** A ridge along the helmet from elevation `a0` to `a1` at side offset `x`. */
function helmetRidge(
  b: ModelBuilder,
  color: string,
  layer: 'body' | 'lights',
  a0: number,
  a1: number,
  x: number,
  r: [number, number],
  e: number,
  n = 10,
) {
  const rings: LoftRing[] = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    const taper = Math.min(1, Math.min(s, 1 - s) * 6 + 0.35);
    rings.push({ at: helmetPoint(a0 + (a1 - a0) * s, x, e), r: [r[0] * taper, r[1] * taper] });
  }
  b.loft(layer, color, rings, { seg: 8, power: 3.4 });
}

function head(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('head', 'torso', [0, 0.47, -0.005], (b) => {
    const old = k.helmet === 'old';
    const shellCol = old ? c.worn : c.hull;
    // Segmented neck: ribbed rings from the collar up into the helmet.
    ribs(b, c.gunmetal, [0, -0.012, 0], [0, 1, 0], 0.078, 3, 0.021);
    // The shell: a big rounded-angular helmet that encloses the head.
    b.loft('body', shellCol, helmetRings(0, -0.72, 1.42, 10), {
      seg: old ? 12 : 18,
      power: HPOW,
      flat: old,
    });
    // Lower rim of the shell, a little proud, over the neck.
    b.loft('body', shade(shellCol, 0.8), helmetRings(0.006, -0.74, -0.6, 2), {
      seg: 18,
      power: HPOW,
      caps: [false, false],
    });
    // Raised crest ridge from the brow over the top to the back, in the faction paint, with
    // two thin stripes either side (red on the leader).
    helmetRidge(b, c.accent, 'body', 0.42, 2.55, 0, [0.026, 0.018], 0.008, 12);
    for (const sx of [-1, 1])
      helmetRidge(
        b,
        k.lead ? c.red : c.accentDk,
        'body',
        0.5,
        1.9,
        0.045 * sx,
        [0.006, 0.004],
        0.002,
        8,
      );
    for (let i = 0; i < 3; i++) {
      const p = helmetPoint(0.75 + i * 0.12, 0, 0.026);
      b.box('body', c.dark, [0.034, 0.004, 0.012], {
        at: p,
        rot: [-(0.75 + i * 0.12) + PI / 2, 0, 0],
      });
    }
    // Wrap-around visor: five dark facets round the front, a glass cover and a lit HUD line.
    const vy = HC[1] - 0.03;
    const facets = [-1.2, -0.6, 0, 0.6, 1.2];
    facets.forEach((th) => {
      const rx = HR[0] * 0.995;
      const rz = HR[2] * 0.985;
      const x = rx * Math.sin(th);
      const z = HC[2] + rz * Math.cos(th);
      const yaw = Math.atan2(Math.sin(th) / rx, Math.cos(th) / rz);
      const w = 2 * Math.hypot(rx * Math.cos(th), rz * Math.sin(th)) * Math.sin(0.315);
      const h = Math.abs(th) > 1 ? 0.1 : 0.122;
      b.group({ at: [x, vy, z], rot: [0, yaw, 0] }, (g) => {
        g.plate(
          'metal',
          c.visor,
          [
            [-w / 2, -h * 0.55],
            [w / 2, -h * 0.55],
            [w / 2, h * 0.45],
            [-w / 2, h * 0.45],
          ],
          0.024,
          { rot: [-0.18, 0, 0], at: [0, 0, 0.004] },
        );
        g.plate(
          'lights',
          c.hud,
          [
            [-w / 2, h * 0.26],
            [w / 2, h * 0.26],
            [w / 2, h * 0.26 + 0.006],
            [-w / 2, h * 0.26 + 0.006],
          ],
          0.003,
          { rot: [-0.18, 0, 0], at: [0, 0, 0.017] },
        );
        g.plate(
          'glass',
          c.visorGlass,
          [
            [-w / 2 - 0.003, -h * 0.57],
            [w / 2 + 0.003, -h * 0.57],
            [w / 2 + 0.003, h * 0.47],
            [-w / 2 - 0.003, h * 0.47],
          ],
          0.004,
          { rot: [-0.18, 0, 0], at: [0, 0, 0.02] },
        );
      });
    });
    // Brow lip over the visor and a chin guard under it.
    b.loft(
      'body',
      shade(shellCol, 0.88),
      facets.map((th) => ({
        at: [HR[0] * 1.02 * Math.sin(th), vy + 0.066, HC[2] + HR[2] * 1.02 * Math.cos(th)] as V3,
        r: [0.018, 0.012] as [number, number],
      })),
      { seg: 6, power: 3, hint: [0, 1, 0] },
    );
    b.group({ at: [0, vy - 0.074, HC[2] + HR[2] * 0.8], rot: [0.45, 0, 0] }, (g) => {
      g.plate(
        'body',
        shade(shellCol, 0.85),
        [
          [-0.06, -0.015],
          [0.06, -0.015],
          [0.075, 0.02],
          [-0.075, 0.02],
        ],
        0.026,
      );
      for (let i = 0; i < 3; i++)
        g.box('body', c.dark, [0.04, 0.004, 0.004], { at: [0, -0.005 + i * 0.008, 0.014] });
    });
    // Hoses from the jaw down into the collar.
    for (const sx of [-1, 1])
      b.hose(
        'body',
        c.rubber,
        [
          [0.075 * sx, 0.06, 0.1],
          [0.085 * sx, 0.02, 0.095],
          [0.075 * sx, -0.015, 0.07],
        ],
        0.013,
        { seg: 6 },
      );
    // Ear pods on both sides, a sensor lens on one.
    for (const sx of [-1, 1]) {
      const px = (HR[0] + 0.004) * sx;
      b.cyl('body', shellCol, 0.05, 0.054, 0.03, {
        at: [px, HC[1] - 0.01, HC[2] - 0.01],
        rot: [0, 0, (-sx * PI) / 2],
        seg: 14,
      });
      b.cyl('metal', c.gunmetal, 0.036, 0.04, 0.012, {
        at: [px + 0.03 * sx, HC[1] - 0.01, HC[2] - 0.01],
        rot: [0, 0, (-sx * PI) / 2],
        seg: 12,
      });
      b.torus('body', c.accent, 0.046, 0.005, {
        at: [px + 0.031 * sx, HC[1] - 0.01, HC[2] - 0.01],
        rot: [0, 0, PI / 2],
        seg: 14,
      });
      b.quad('lights', c.glow, 0.004, 0.026, {
        at: [px + 0.043 * sx, HC[1] - 0.01, HC[2] - 0.01],
        rot: [0, (sx * PI) / 2, 0],
        blink: { mode: 'pulse', speed: 0.7 },
      });
    }
    {
      const sx = k.lens;
      const at: V3 = [0.125 * sx, HC[1] + 0.062, HC[2] + 0.098];
      b.cyl('metal', c.gunmetal, 0.02, 0.024, 0.035, { at, rot: [PI / 2, 0, 0], seg: 10 });
      b.sphere('lights', k.lead ? c.red : c.glow, 0.013, {
        at: [at[0], at[1], at[2] + 0.036],
        seg: 8,
        blink: { mode: 'pulse', speed: 0.5 },
      });
      b.sphere('glass', c.visorGlass, 0.018, { at: [at[0], at[1], at[2] + 0.034], seg: 8 });
    }
    if (k.lead) {
      // Leader: a headlamp on the left pod and a holo-marker over the helmet.
      b.cyl('metal', c.gunmetal, 0.016, 0.02, 0.05, {
        at: [-0.15, HC[1] + 0.03, 0.03],
        rot: [PI / 2, 0, 0],
        seg: 8,
      });
      b.disc('lights', '#fff2d0', 0.015, { at: [-0.15, HC[1] + 0.03, 0.081], rot: [PI / 2, 0, 0] });
      b.beam('#fff2d0', [-0.15, HC[1] + 0.03, 0.085], [0, -0.15, 1], 0.6, 0.12);
    }
    if (k.tape)
      b.loft('body', '#d9b33a', helmetRings(0.004, 0.62, 0.7, 2), {
        seg: 12,
        power: HPOW,
        caps: [false, false],
      });
    if (old) {
      // Older pattern: rivets round the rim, a worn patch and a scrape.
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * PI * 2 + 0.35;
        b.sphere('metal', c.gunmetal, 0.007, {
          at: [Math.sin(a) * 0.132, HC[1] - 0.085, HC[2] + Math.cos(a) * 0.148],
          seg: 4,
        });
      }
      b.group({ at: helmetPoint(1.1, -0.07, 0.001), rot: [-1.1 + PI / 2, -0.4, 0] }, (g) =>
        scuffs(g, 0.08, -0.03, 0.03, 0, c.wornDk),
      );
    } else {
      b.group({ at: helmetPoint(1.0, 0.08, 0.001), rot: [-1.0 + PI / 2, 0.45, 0] }, (g) =>
        scuffs(g, 0.06, -0.02, 0.02, 0, c.scuff),
      );
    }
  });
}

function arm(f: FigureBuilder<R>, c: Colors, k: Kit, side: 0 | 1) {
  const sx = side === 0 ? -1 : 1;
  const role: R = side === 0 ? 'armL' : 'armR';
  const pauldron = k.pauldrons[side];
  const elbow = side === 0 ? ELBOW_L : ELBOW_R;
  f.bone(role, 'torso', side === 0 ? SHOULDER_L : SHOULDER_R, (b) => {
    b.sphere('body', c.under, 0.066, { at: [0, -0.01, 0], seg: 12 });
    b.loft(
      'body',
      c.under,
      [
        { at: [0, -0.02, 0], r: 0.06 },
        { at: [elbow[0] * 0.5, elbow[1] * 0.5, elbow[2] * 0.5], r: 0.056 },
        { at: [elbow[0] * 0.9, elbow[1] * 0.9, elbow[2] * 0.9], r: 0.048 },
      ],
      { seg: 10 },
    );
    const el = Math.hypot(...elbow);
    const dir: V3 = [elbow[0] / el, elbow[1] / el, elbow[2] / el];
    ribs(b, c.rib, [elbow[0] * 0.84, elbow[1] * 0.84, elbow[2] * 0.84], dir, 0.052, 2, 0.022);
    // Upper-arm armor sleeve with a faction band.
    const ea = (k: number): V3 => [elbow[0] * k, elbow[1] * k, elbow[2] * k];
    b.loft(
      'body',
      c.hull,
      [
        { at: ea(0.12), r: 0.066 },
        { at: ea(0.45), r: 0.068 },
        { at: ea(0.74), r: 0.06 },
        { at: ea(0.8), r: 0.052 },
      ],
      { seg: 12, power: 2.4 },
    );
    band(b, c.accent, ea(0.56), dir, [0.0695, 0.0695], 0.02);
    b.group({ at: ea(0.4), rot: alignY(dir) }, (g) =>
      g.group({ at: [0.068 * sx, 0, 0], rot: [0, (sx * PI) / 2, 0] }, (h) =>
        scuffs(h, 0.06, -0.04, 0.04, 0, c.scuff),
      ),
    );
    // Large rounded pauldron: a domed shell, a lower lame, faction paint and a marking.
    const col = plateColor(c, pauldron);
    const big = pauldron !== 'scav';
    const r = big ? 0.104 : 0.09;
    b.group({ at: [0.026 * sx, 0.0, 0], rot: [0, 0, -0.5 * sx] }, (g) => {
      g.dome('body', col, r, {
        scale: [1, 1.0, 1.1],
        seg: big ? 18 : 8,
        rings: big ? 6 : 3,
        flat: !big,
      });
      g.loft(
        'body',
        shade(col, 0.82),
        [
          { at: [0, 0.004, 0], r: [r * 1.03, r * 1.11] },
          { at: [0, -0.02, 0], r: [r * 1.02, r * 1.1] },
        ],
        { seg: big ? 18 : 8, power: 2.2 },
      );
      if (pauldron !== 'paint') {
        // A faction stripe over the top, or a painted disc.
        g.dome('body', c.accent, r * 1.012, {
          scale: [0.32, 1.0, 1.1],
          seg: 10,
          rings: 5,
          at: [0.012 * sx, 0, 0],
        });
      } else {
        g.sphere('body', c.red, 0.03, {
          at: [0.045 * sx, r * 0.6, 0.02],
          scale: [1, 0.35, 1],
          seg: 10,
        });
      }
      scuffs(g, 0.1, -0.01, 0.01, r * 0.75, c.scuff);
    });
    b.group({ at: [0.085 * sx, -0.09, 0], rot: [0, (sx * PI) / 2, -0.12 * sx] }, (g) => {
      g.plate(
        'body',
        shade(col, 0.9),
        [
          [-0.06, 0],
          [0.06, 0],
          [0.052, -0.05],
          [-0.052, -0.05],
        ],
        0.018,
      );
      g.strip(c.glow, [-0.045, -0.012, 0.0095], [0.045, -0.012, 0.0095], 0.004);
    });
    if (k.patch && side === 1)
      b.quad('body', c.sealant, 0.05, 0.03, { at: [0.06, -0.19, 0.01], rot: [0, PI / 2, 0.3] });
  });
}

function forearm(b: ModelBuilder, c: Colors, from: V3, to: V3, lead: boolean, left: boolean) {
  const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const at = (k: number): V3 => [from[0] + d[0] * k, from[1] + d[1] * k, from[2] + d[2] * k];
  const len = Math.hypot(...d);
  b.sphere('body', c.rib, 0.05, { at: from, seg: 10 });
  b.loft(
    'body',
    c.under,
    [
      { at: at(0), r: 0.048 },
      { at: at(0.4), r: 0.047 },
      { at: at(0.85), r: 0.038 },
    ],
    { seg: 10 },
  );
  // Thick armored bracer with accent bands and a ribbed cuff at the wrist.
  b.group({ at: at(0.12), rot: alignY(d) }, (g) => {
    g.loft(
      'body',
      c.hull,
      [
        { at: [0, 0, 0], r: [0.056, 0.058] },
        { at: [0, len * 0.3, 0], r: [0.062, 0.062] },
        { at: [0, len * 0.6, 0], r: [0.056, 0.056] },
        { at: [0, len * 0.66, 0], r: [0.05, 0.05] },
      ],
      { seg: 12, power: 2.6 },
    );
    for (let i = 0; i < 3; i++)
      band(
        g,
        i === 1 ? c.red : c.accent,
        [0, len * (0.08 + i * 0.05), 0],
        [0, 1, 0],
        [0.0635, 0.0635],
        0.014,
      );
    ribs(g, c.rib, [0, len * 0.7, 0], [0, 1, 0], 0.046, 3, 0.017);
    // Wrist display (glowing on the leader), and a glow seam along the outside.
    g.bbox(left ? 'metal' : 'body', left ? c.gunmetal : c.hullDk, [0.04, 0.06, 0.016], 0.004, {
      at: [0, len * 0.38, -0.062],
    });
    if (left)
      g.quad(lead ? 'lights' : 'metal', lead ? c.hud : '#0b1016', 0.03, 0.045, {
        at: [0, len * 0.41, -0.0705],
        rot: [0, PI, 0],
        blink: { mode: 'flicker', speed: 0.3 },
      });
    g.quad('lights', c.glow, 0.004, len * 0.25, {
      at: [0.0625, len * 0.38, 0],
      rot: [0, PI / 2, 0],
    });
  });
  // Bulky gauntlet: an armored back of the hand and four segmented fingers round the grip.
  b.group({ at: to, rot: alignY(d) }, (g) => {
    g.bbox('body', c.under, [0.066, 0.06, 0.07], 0.012, { at: [0, -0.03, 0] });
    g.bbox('body', c.hull, [0.07, 0.05, 0.03], 0.008, { at: [0, -0.02, -0.03] });
    for (let i = 0; i < 4; i++) {
      const x = -0.024 + i * 0.016;
      g.bbox('body', c.rib, [0.014, 0.024, 0.02], 0.004, { at: [x, 0.026, -0.022] });
      g.bbox('body', c.under, [0.014, 0.02, 0.024], 0.004, {
        at: [x, 0.04, 0.0],
        rot: [0.9, 0, 0],
      });
      g.bbox('body', c.rib, [0.013, 0.02, 0.02], 0.004, { at: [x, 0.03, 0.026], rot: [1.9, 0, 0] });
    }
    g.bbox('body', c.rib, [0.02, 0.04, 0.022], 0.005, {
      at: [0.04, 0.0, 0.02],
      rot: [0.4, 0, -0.5],
    });
  });
}

function gun(f: FigureBuilder<R>, c: Colors, k: Kit) {
  const heavy = k.gun === 'heavy';
  const shroudR = heavy ? 0.04 : 0.032;
  const muzzle = heavy ? 0.7 : 0.66;
  f.bone(
    'gun',
    'foreR',
    [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]],
    (b) => {
      // Side profiles in the y/z plane (z = forward), extruded across x.
      const side = (pts: [number, number][]) => pts.map(([z, y]) => [-z, y] as [number, number]);
      const SIDE: V3 = [0, PI / 2, 0];
      const wide = heavy ? 0.068 : 0.056;
      // Receiver: a long, dark, angular body.
      b.plate(
        'body',
        c.gun,
        side([
          [-0.16, 0.02],
          [0.27, 0.02],
          [0.29, 0.06],
          [0.27, 0.112],
          [0.02, 0.122],
          [-0.09, 0.118],
          [-0.16, 0.09],
        ]),
        wide,
        { rot: SIDE, bevel: 0.012 },
      );
      // Side panels, a red line and small glowing status dashes.
      for (const sx of [-1, 1]) {
        b.plate(
          'metal',
          c.gunDk,
          side([
            [-0.1, 0.035],
            [0.2, 0.035],
            [0.22, 0.07],
            [-0.08, 0.075],
          ]),
          0.006,
          { rot: SIDE, at: [(wide / 2) * sx, 0, 0] },
        );
        b.strip(
          c.red,
          [(wide / 2 + 0.004) * sx, 0.09, -0.12],
          [(wide / 2 + 0.004) * sx, 0.098, 0.05],
          0.004,
        );
        b.quad('lights', c.glow, 0.03, 0.006, {
          at: [(wide / 2 + 0.0045) * sx, 0.05, 0.12],
          rot: [0, (sx * PI) / 2, 0],
          blink: { mode: 'pulse', speed: 0.4 },
        });
      }
      b.quad('body', c.accent, 0.05, 0.016, {
        at: [wide / 2 + 0.0042, 0.1, 0.18],
        rot: [0, PI / 2, 0],
      });
      // Grip, angled back, trigger guard and magazine.
      b.plate(
        'body',
        c.rubber,
        side([
          [-0.03, 0.02],
          [0.02, 0.02],
          [-0.02, -0.085],
          [-0.065, -0.085],
        ]),
        0.04,
        { rot: SIDE },
      );
      b.strut('metal', c.dark, [0, 0.0, 0.02], [0, -0.025, 0.06], 0.008);
      if (heavy) {
        // Drum cell under the receiver, with a glowing window.
        b.cyl('metal', c.gunmetal, 0.07, 0.07, 0.06, {
          at: [-0.03, -0.04, 0.12],
          rot: [0, 0, PI / 2],
          seg: 16,
        });
        b.torus('lights', c.glow, 0.05, 0.006, {
          at: [-0.031, -0.04, 0.12],
          rot: [0, PI / 2, 0],
          seg: 14,
          blink: { mode: 'pulse', speed: 0.5 },
        });
      } else {
        b.plate(
          'metal',
          c.gunmetal,
          side([
            [0.07, 0.02],
            [0.13, 0.02],
            [0.115, -0.1],
            [0.06, -0.095],
          ]),
          0.036,
          { rot: SIDE },
        );
        b.quad('lights', c.glow, 0.004, 0.06, {
          at: [0.0185, -0.035, 0.095],
          rot: [0, PI / 2, 0.1],
        });
      }
      // Solid stock with a rubber butt pad.
      b.plate(
        'body',
        c.gun,
        side([
          [-0.15, 0.11],
          [-0.15, 0.0],
          [-0.24, -0.03],
          [-0.32, -0.045],
          [-0.33, 0.09],
          [-0.25, 0.105],
        ]),
        0.044,
        { rot: SIDE, bevel: 0.01 },
      );
      b.bbox('body', c.rubber, [0.048, 0.145, 0.025], 0.008, { at: [0, -0.05, -0.335] });
      // Integrated scope on top: a tube with a lit eyepiece, a glass objective and two mounts.
      const sy = 0.162;
      b.cyl('metal', c.gunDk, 0.022, 0.022, 0.2, {
        at: [0, sy, -0.07],
        rot: [PI / 2, 0, 0],
        seg: 12,
      });
      b.cyl('metal', c.gunmetal, 0.028, 0.024, 0.04, {
        at: [0, sy, 0.11],
        rot: [PI / 2, 0, 0],
        seg: 12,
      });
      b.cyl('metal', c.gunmetal, 0.024, 0.026, 0.03, {
        at: [0, sy, -0.09],
        rot: [PI / 2, 0, 0],
        seg: 12,
      });
      b.disc('glass', c.visorGlass, 0.024, { at: [0, sy, 0.151], rot: [PI / 2, 0, 0], seg: 12 });
      b.disc('lights', c.glow, 0.012, { at: [0, sy, -0.091], rot: [-PI / 2, 0, 0], seg: 10 });
      b.sphere('lights', c.red, 0.006, {
        at: [0.024, sy + 0.012, 0.03],
        seg: 4,
        blink: { mode: 'blink', speed: 0.9 },
      });
      for (const z of [-0.03, 0.08])
        b.bbox('metal', c.gunmetal, [0.026, 0.04, 0.03], 0.005, { at: [0, 0.112, z] });
      // Long barrel shroud with vent slots and a muzzle brake.
      const z0 = 0.28;
      const by = 0.068;
      const sl = muzzle - z0 - 0.07;
      b.prism('body', c.gun, 8, shroudR, sl, {
        at: [0, by, z0],
        rot: [PI / 2, 0, 0],
        rTop: shroudR * 0.92,
      });
      for (let i = 0; i < 4; i++)
        for (const sx of [-1, 1])
          b.box('body', c.dark, [0.004, 0.012, 0.04], {
            at: [shroudR * 0.93 * sx, by + 0.004, z0 + 0.06 + i * 0.065],
          });
      b.torus('lights', c.glow, shroudR * 0.98, 0.004, {
        at: [0, by, z0 + sl * 0.82],
        rot: [PI / 2, 0, 0],
        seg: 12,
        blink: { mode: 'pulse', speed: 1.2 },
      });
      b.cyl('metal', c.gunDk, 0.016, 0.016, 0.06, {
        at: [0, by, z0 + sl],
        rot: [PI / 2, 0, 0],
        seg: 10,
      });
      b.bbox('metal', c.gunmetal, [0.04, 0.03, 0.04], 0.006, {
        at: [0, by - 0.015, muzzle - 0.045],
      });
      b.torus('lights', c.hud, 0.012, 0.003, {
        at: [0, by, muzzle - 0.005],
        rot: [PI / 2, 0, 0],
        seg: 10,
      });
      if (heavy) {
        // Twin coil rails along the shroud and a carry handle.
        for (const sx of [-1, 1])
          b.cyl('metal', c.gunmetal, 0.009, 0.009, sl, {
            at: [0.035 * sx, by + 0.03, z0],
            rot: [PI / 2, 0, 0],
            seg: 6,
          });
        b.strut('metal', c.dark, [0, 0.12, 0.17], [0, 0.155, 0.2], 0.012);
        b.strut('metal', c.dark, [0, 0.155, 0.2], [0, 0.155, 0.27], 0.012);
      }
      // Fore grip under the receiver (the left hand holds it).
      b.plate(
        'body',
        c.rubber,
        side([
          [GRIP_L[2] - 0.02, 0.03],
          [GRIP_L[2] + 0.02, 0.03],
          [GRIP_L[2] + 0.015, GRIP_L[1] - 0.03],
          [GRIP_L[2] - 0.02, GRIP_L[1] - 0.03],
        ]),
        0.03,
        { rot: SIDE },
      );
    },
    { rot: GUN_REST },
  );
  f.bone('flash', 'gun', [0, 0.068, muzzle], (b) => {
    b.cone('lights', '#e8fdff', 0.04, 0.22, { at: [0, 0, 0], rot: [PI / 2, 0, 0], seg: 7 });
    b.quad('lights', c.hud, 0.24, 0.05, { at: [0, 0, 0.08], rot: [0, PI / 2, 0] });
    b.quad('lights', c.hud, 0.05, 0.24, { at: [0, 0, 0.08], rot: [PI / 2, 0, 0] });
    b.torus('lights', c.glow, 0.05, 0.008, { at: [0, 0, 0.03], rot: [PI / 2, 0, 0], seg: 12 });
    b.sphere('lights', '#ffffff', 0.032, { at: [0, 0, 0.01], seg: 8 });
  });
}

function drone(f: FigureBuilder<R>, c: Colors, k: Kit) {
  f.bone('drone', null, [0.34, 1.86, 0.12], (b) => {
    if (!k.lead) return;
    // A small holo drone: faceted body, two ducted rotors, a sensor eye and a holo chevron.
    b.prism('body', c.hull, 6, 0.06, 0.04, { at: [0, -0.02, 0], rTop: 0.04 });
    b.prism('metal', c.gunmetal, 6, 0.04, 0.025, { at: [0, -0.045, 0], rTop: 0.06 });
    b.box('body', c.accent, [0.1, 0.008, 0.02], { at: [0, 0.021, 0] });
    for (const sx of [-1, 1]) {
      b.torus('metal', c.gunmetal, 0.035, 0.008, { at: [0.085 * sx, 0.0, 0], seg: 12 });
      b.disc('beams', c.glow, 0.03, { at: [0.085 * sx, 0.002, 0], seg: 12 });
      b.strut('metal', c.dark, [0.04 * sx, 0, 0], [0.06 * sx, 0, 0], 0.01);
    }
    b.sphere('lights', c.hud, 0.016, {
      at: [0, -0.045, 0.03],
      seg: 8,
      blink: { mode: 'pulse', speed: 1.4 },
    });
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
function leftElbow(
  armR: V3,
  foreR: V3,
  gunR: V3,
  armOff: V3 = [0, 0, 0],
  gunOff: V3 = [0, 0, 0],
): Vector3 {
  boneMatrix(
    mArmR,
    [
      SHOULDER_RE[0] - SHOULDER_LE[0],
      SHOULDER_RE[1] - SHOULDER_LE[1],
      SHOULDER_RE[2] - SHOULDER_LE[2],
    ],
    [0, 0, 0],
    armR,
    armOff,
  );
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

const scaleM = (v: V3) => new Matrix4().makeScale(v[0], v[1], v[2]);

/** Scales by `k` across the axis from the origin along `dir` (thicker limbs, same length). */
function across(dir: V3, k: number): Matrix4 {
  const q = new Quaternion().setFromUnitVectors(
    new Vector3(0, 1, 0),
    new Vector3(...dir).normalize(),
  );
  const r = new Matrix4().makeRotationFromQuaternion(q);
  return r
    .clone()
    .multiply(scaleM([k, 1, k]))
    .multiply(r.invert());
}

/** The reshaping of every bone's geometry (bone space); see LEG_K etc. */
function shapes(): Partial<Record<R, Matrix4>> {
  const legS = scaleM([1.24, LEG_K, 1.22]);
  const shinS = scaleM([1.24, SHIN_K, 1.22]);
  const bootS = scaleM([1.2, 1.05, 1.06]);
  const foreR: V3 = [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]];
  const foreL: V3 = [
    HAND_L[0] - ELBOW_L_GUN[0],
    HAND_L[1] - ELBOW_L_GUN[1],
    HAND_L[2] - ELBOW_L_GUN[2],
  ];
  return {
    hips: scaleM(HIPS_S),
    legL: legS,
    legR: legS,
    kneeL: shinS,
    kneeR: shinS,
    footL: bootS,
    footR: bootS,
    torso: scaleM(TORSO_S),
    pack: scaleM([1.12, 0.9, 1.15]),
    head: scaleM([0.9, 0.9, 0.9]),
    armL: across(ELBOW_L, 1.24),
    armR: across(ELBOW_R, 1.24),
    foreL: across(foreL, 1.2),
    foreR: across(foreR, 1.2),
  };
}

/** A figure builder that reshapes each bone's geometry and places bones in shaped parents. */
function shaped(f: FigureBuilder<R>, shape: Partial<Record<R, Matrix4>>): FigureBuilder<R> {
  const out: FigureBuilder<R> = {
    bone: (role, parent, at, draw, o) => {
      const pm = shape[parent ?? 'root'];
      const p = pm ? new Vector3(...at).applyMatrix4(pm) : new Vector3(...at);
      const m = shape[role];
      f.bone(role, parent, [p.x, p.y, p.z], m ? (b) => b.transform(m, draw) : draw, o);
      return out;
    },
    range: (a, b) => f.range(a, b),
    chance: (pr) => f.chance(pr),
  };
  return out;
}

function buildMarines(t: Tones) {
  const c = colors(t);
  const rig = new RigBuilder<R>(ROLES, 4242);
  const shape = shapes();
  SQUAD.forEach(({ at, s, kit }) => {
    rig.figure('root', at, s, (f0) => {
      const f = shaped(f0, shape);
      pelvis(f, c, kit);
      leg(f, c, kit, 0);
      leg(f, c, kit, 1);
      torso(f, c, kit);
      pack(f, c, kit);
      head(f, c, kit);
      arm(f, c, kit, 0);
      arm(f, c, kit, 1);
      f.bone('foreR', 'armR', ELBOW_R, (b) =>
        forearm(
          b,
          c,
          [0, 0, 0],
          [HAND_R[0] - ELBOW_R[0], HAND_R[1] - ELBOW_R[1], HAND_R[2] - ELBOW_R[2]],
          !!kit.lead,
          false,
        ),
      );
      gun(f, c, kit);
      f.bone('foreL', 'gun', ELBOW_L_GUN, (b) =>
        forearm(
          b,
          c,
          [0, 0, 0],
          [HAND_L[0] - ELBOW_L_GUN[0], HAND_L[1] - ELBOW_L_GUN[1], HAND_L[2] - ELBOW_L_GUN[2]],
          !!kit.lead,
          true,
        ),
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
  const e = leftElbow(
    rotOf(p, 'armR'),
    rotOf(p, 'foreR'),
    rotOf(p, 'gun'),
    offOf(p, 'armR'),
    offOf(p, 'gun'),
  );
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
  const h = new Vector3(...hand).applyQuaternion(untwist).sub(new Vector3(...SHOULDER_RE));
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
  const q1 = new Quaternion().setFromUnitVectors(
    new Vector3(...ELBOW_R).normalize(),
    elbow.clone().normalize(),
  );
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
const AIM = solveAim([0.15, 0.36, 0.37], [0.6, -1, -0.2]);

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

/** One shot `st` seconds ago: a muzzle flash and a recoil kick into the shoulder. */
function kick(p: P, t: number, st: number) {
  const k = Math.exp(-st * 18) * ramp(st, 0, 0.015);
  if (st < 0.05) p.scale('flash', 1.1 + 0.6 * Math.sin(t * 97) * Math.sin(t * 41));
  p.addRot('gun', -0.14 * k)
    .addOff('gun', 0, 0.004 * k, -0.03 * k)
    .addRot('foreR', -0.07 * k)
    .addRot('armR', -0.04 * k)
    .addRot('torso', -0.045 * k, 0.02 * k)
    .addRot('head', -0.04 * k)
    .addOff('hips', 0, 0, -0.01 * k);
}

/**
 * Controlled bursts within [from, to): `n` shots `rate` apart, then a pause of `gap` to bring
 * the muzzle back on target.
 */
function bursts(p: P, t: number, from: number, to: number, n: number, rate: number, gap: number) {
  if (t < from) return;
  const cyc = n * rate + gap;
  const u = t - from;
  const b = Math.floor(u / cyc);
  const v = u - b * cyc;
  const shot = Math.min(n - 1, Math.floor(v / rate));
  if (from + b * cyc + shot * rate >= to) return;
  kick(p, t, v - shot * rate);
}

/** Hip joint height above the ankle with the leg straight. */
const HIP_H = LEG_E + SHIN_E;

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
  const c2 = (d * d - LEG_E * LEG_E - SHIN_E * SHIN_E) / (2 * LEG_E * SHIN_E);
  const k = Math.acos(Math.max(-1, Math.min(1, c2)));
  const phi = Math.atan2(z, h) + Math.atan2(SHIN_E * Math.sin(k), LEG_E + SHIN_E * Math.cos(k));
  const t1 = -phi - pitch;
  p.addRot(leg, t1)
    .addRot(knee, k)
    .addRot(foot, -(t1 + k + pitch) + toe);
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

/**
 * One foot over a step cycle (phase `ph`): planted and sliding back by `step` over the stance
 * share `st` of the cycle, then lifted forward. Below 0.5 both feet are off the ground for a
 * moment (a run). The body covers `step / st` per cycle.
 */
function footCycle(ph: number, step: number, lift: number, st = 0.6): [number, number, number] {
  const u = (((ph / (2 * PI)) % 1) + 1) % 1;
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
function stride(
  p: P,
  ph: number,
  step: number,
  lift: number,
  drop = 0.02,
  bobK = 1,
  swayK = 1,
  st = 0.6,
) {
  const [lz, ly, lt] = footCycle(ph, step, lift, st);
  const [rz, ry, rt] = footCycle(ph + PI, step, lift, st);
  const bob = 0.022 * bobK * (0.5 + 0.5 * Math.cos(2 * ph));
  const yaw = 0.11 * Math.cos(ph);
  stance(p, drop + bob, [lz, ly], [rz, ry], 0, [lt, rt]);
  // The pelvis turns with the leading leg; the torso counters it (fully when `swayK` is 0, so
  // a rifle at the shoulder stays on target).
  p.addRot('hips', 0, yaw, 0.04 * Math.sin(ph))
    .addRot('torso', 0, -yaw - 0.3 * swayK * yaw, -0.035 * swayK * Math.sin(ph))
    .addRot('head', 0, 0.3 * swayK * yaw, 0.015 * swayK * Math.sin(ph))
    .addRot('pack', 0.06 * Math.sin(2 * ph - 0.9))
    .addRot('ant', 0.12 * Math.sin(2 * ph - 1.6), 0, 0.06 * Math.sin(ph - 1));
}

/** The sector each figure watches when the squad halts (yaw), so it covers all round. */
const SECTOR = [0, -0.6, 0.65, -1.05, 1.1];

/**
 * Per-figure facing (its sector, scaled by `sector`, plus a little personal offset), a step
 * aside, and the leader's drone, which hovers in every clip.
 */
function personal(p: P, c: ClipCtx, sector: number) {
  const yaw = (c.seed - 0.5) * 0.22 + sector * (SECTOR[c.i % SECTOR.length] ?? 0);
  p.rot('root', 0, yaw).off('root', (c.seed - 0.5) * 0.08, 0, 0);
  const tm = c.time;
  p.off(
    'drone',
    0.12 * Math.sin(tm * 0.5 + c.seed * 6),
    0.06 * Math.sin(tm * 1.3),
    0.1 * Math.cos(tm * 0.5 + c.seed * 6),
  ).rot('drone', 0.08 * Math.sin(tm * 0.9), tm * 0.8, 0.08 * Math.cos(tm * 1.1));
}

function breathe(p: P, c: ClipCtx, k = 1) {
  const br = Math.sin(c.time * 1.6 + c.seed * 6.3);
  p.addRot('torso', 0.02 * br * k)
    .addRot('head', -0.012 * br * k)
    .addOff('hips', 0, 0.003 * br * k)
    .addRot('armR', -0.01 * br * k)
    .addRot('pack', 0.012 * br * k)
    .addRot(
      'ant',
      0.03 * Math.sin(c.time * 2.1 + c.seed * 4),
      0,
      0.03 * Math.sin(c.time * 1.7 + c.seed),
    );
}

/**
 * Combat-ready stance: knees bent and the weight low, feet staggered about shoulder width
 * (left forward), hips and torso leaning over the rifle.
 */
function ready(p: P, k = 1, drop = 0.085) {
  stance(p, drop * k, [0.13 * k, 0], [-0.11 * k, 0], 0.07 * k, [0, 0.14 * k]);
  p.addRot('legL', 0, 0, -0.07 * k)
    .addRot('legR', 0, 0, 0.07 * k)
    .addRot('footL', 0, 0, 0.07 * k)
    .addRot('footR', 0, 0, -0.07 * k)
    .addRot('torso', 0.1 * k)
    .addRot('head', -0.12 * k);
}

/** Kneeling on the right knee, left foot planted, crouched over the rifle. */
function kneel(p: P, k: number) {
  p.addOff('hips', 0, -0.35 * k, -0.04 * k)
    .addRot('hips', 0.12 * k)
    .addRot('legL', -1.5 * k, 0, -0.1 * k)
    .addRot('kneeL', 1.5 * k)
    .addRot('footL', -0.08 * k)
    .addRot('legR', 0.05 * k, 0, 0.1 * k)
    .addRot('kneeR', 1.62 * k)
    .addRot('footR', 0.65 * k)
    .addRot('torso', 0.12 * k)
    .addRot('head', -0.14 * k);
}

/** Wraps a clip with the pieces every clip shares; `sector` spreads the facings. */
function clip(fn: (p: P, c: ClipCtx) => void, sector = 0) {
  return (p: P, c: ClipCtx) => {
    personal(p, c, sector);
    fn(p, c);
    leftArm(p);
  };
}

/** Whether a figure takes a knee: when the squad halts (idle) and when it opens fire. */
const kneelsAtHalt = (c: ClipCtx) => c.i === 3;
const kneelsToFire = (c: ClipCtx) => c.i === 1 || c.i === 4;

const idle = clip((p, c) => {
  breathe(p, c);
  // Each figure sweeps its sector: head first, the torso and rifle following.
  const sweep = wobble(c.time * 0.22, c.seed);
  const look = wobble(c.time * 0.31, c.seed + 4);
  if (kneelsAtHalt(c)) {
    kneel(p, 1);
    aim(p, 0.35);
    p.addRot('torso', 0, 0.3 * sweep).addRot('head', 0.05 * look, 0.25 * sweep);
    return;
  }
  ready(p);
  // Small weight shifts from foot to foot.
  const shift = Math.sin(c.time * 0.35 + c.seed * 9);
  p.addOff('hips', 0.012 * shift, 0, 0)
    .addRot('hips', 0, 0, 0.03 * shift)
    .addRot('torso', 0, 0, -0.03 * shift);
  // Rifle at low ready, both hands on it, muzzle down and forward, sweeping with the eyes.
  aim(p, 0.36);
  p.addRot('torso', 0, 0.26 * sweep)
    .addRot('head', 0.05 * look, 0.24 * sweep + 0.1 * look)
    .addRot('armR', 0.03 * wobble(c.time * 0.45, c.seed + 1));
  // Now and then one of them brings the rifle up and checks through the scope.
  const cyc = (c.time * 0.08 + c.seed * 3.7) % 1;
  aim(p, 0.75 * envelope(cyc * 9, 0.5, 2.6));
}, 1);

/**
 * Map move: a cell is several meters for the squad, so it covers it at a steady run. The step
 * phase follows the ground covered (`c.dist`), one cycle per `MAP_STEP / MAP_STANCE` meters, so
 * the planted feet never slide whatever the speed.
 */
const MAP_STEP = 0.78;
const MAP_STANCE = 0.4;
/** Battle advance: a crouched combat run, rifle shouldered. */
const BATTLE_STEP = 0.74;
const BATTLE_STANCE = 0.42;

const walkMap = clip((p, c) => {
  // Patrol run: rifle at low ready, eyes moving, the spacing to the others breathing a little.
  const ph = (2 * PI * c.dist * MAP_STANCE) / MAP_STEP + c.seed * 1.9;
  stride(p, ph, MAP_STEP, 0.15, 0.17, 0.9, 0.8, MAP_STANCE);
  p.addRot('torso', 0.1).addRot('head', -0.08, 0.3 * wobble(c.time * 0.3, c.seed));
  aim(p, 0.3);
  p.addRot('armR', 0.02 * Math.sin(2 * ph - 0.5)).addRot('foreR', 0.02 * Math.sin(2 * ph - 0.9));
  p.addOff(
    'root',
    0.04 * Math.sin(c.time * 0.27 + c.seed * 4),
    0,
    0.06 * Math.sin(c.time * 0.35 + c.seed * 6.3),
  );
}, 0.15);

const walkBattle = clip((p, c) => {
  // Tactical advance: crouched, rifle shouldered and on target, short rolling heel-to-toe
  // steps with no bob, the torso steady over the hips.
  const ph = (2 * PI * c.dist * BATTLE_STANCE) / BATTLE_STEP + c.seed * 1.3;
  stride(p, ph, BATTLE_STEP, 0.12, 0.2, 0.25, 0, BATTLE_STANCE);
  p.addRot('torso', 0.1).addRot('head', -0.06).addRot('gun', -0.06);
  aim(p, 1);
}, 0.12);

function volley(p: P, c: ClipCtx, impact: number, len: number) {
  breathe(p, c, 0.4);
  const lag = c.seed * 0.22;
  const t = c.t;
  const k = ramp(t, 0, impact - 0.12) * (1 - ramp(t, len - 0.35, len));
  if (kneelsToFire(c)) {
    // Drops to a knee to fire, the torso upright behind the rifle.
    kneel(p, k);
    p.addRot('torso', -0.06 * k).addRot('gun', -0.06 * k);
  } else {
    // Bladed stance: feet staggered, legs and hips turned off the line of fire, knees bent,
    // weight forward; the shoulders stay square to the rifle.
    stance(p, 0.075 * k, [0.17 * k, 0], [-0.17 * k, 0], 0.05 * k, [0, 0.25 * k]);
    p.addRot('hips', 0, 0.3 * k).addRot('torso', 0.05 * k, -0.3 * k);
  }
  aim(p, k);
  const heavy = c.i === 2;
  bursts(p, t, impact - 0.05 + lag, impact + 0.5 + lag, heavy ? 5 : 3, heavy ? 0.07 : 0.09, 0.3);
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
  // Low behind cover on one knee, rifle up; every few seconds a figure rises to peek and aim
  // over it, then ducks again.
  breathe(p, c, 0.7);
  kneel(p, 1);
  p.addOff('hips', 0, -0.03, 0).addRot('torso', 0.14).addRot('head', -0.05);
  const cyc = (c.time * 0.2 + c.seed * 5.1) % 1;
  const peek = envelope(cyc * 4.5, 0.35, 1.5);
  p.addOff('hips', 0, 0.13 * peek)
    .addRot('torso', -0.22 * peek)
    .addRot('head', 0.12 * peek);
  aim(p, 0.5 + 0.5 * peek);
  const scan = wobble(c.time * 0.35, c.seed);
  p.addRot('head', 0.1 * (1 - peek), 0.4 * scan * (1 - peek));
}, 1);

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
  p.addRot(
    'torso',
    -0.5 * jerk + dir * 0.18 * fall + 0.3 * buckle * settle,
    0.3 * side * jerk,
    0.2 * side * fall,
  )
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
