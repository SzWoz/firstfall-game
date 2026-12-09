/**
 * Filler buildings of a city: the ordinary blocks between the landmarks, one archetype set per
 * class (1 Landfall, 2 Colony, 3 Town, 4 City, 5 Metropolis). Each draws one building on a lot:
 * base on y = 0, footprint within `LOT_HALF` of the origin, front towards +z. Everything is
 * far-future sci-fi; class 1 is a clean early colony of landed prefab modules, never a shanty.
 * Colors come from the palette tones. Returns the building's height (for skybridges, traffic).
 */
import { shade, mix, type Anim, type ModelBuilder, type V3 } from '../models/kit';
import type { Tones } from '../models/palette';

export const BEACON = '#ff2d2d';
export const PV = '#1b3566';
export const PLANT = '#4f8f3a';

export interface FillCtx {
  t: Tones;
  /** Height multiplier (taller in the core). */
  hk: number;
  /** Lot random numbers. */
  r: readonly [number, number, number, number];
  /** Adds a moving part (lot coordinates); `ModelBuilder.group` can't hold parts. */
  part: (at: V3, anim: Anim, build: (b: ModelBuilder) => void) => void;
}

export type Filler = (b: ModelBuilder, c: FillCtx) => number;

// ---------------------------------------------------------------------------------------------
// Shared bits

/** A red blinking aircraft beacon. */
export function beacon(b: ModelBuilder, at: V3, speed = 0.6) {
  b.sphere('lights', BEACON, 0.007, { at, seg: 6, blink: { mode: 'blink', speed } });
}

/** Lit floor bands around a prism of `sides` (radius `r`) from y0 to y1, every `step`. */
export function prismBands(
  b: ModelBuilder,
  t: Tones,
  sides: number,
  r0: number,
  r1: number,
  y0: number,
  y1: number,
  step: number,
  lit = 0.8,
) {
  const n = Math.max(1, Math.floor((y1 - y0) / step));
  for (let i = 0; i < n; i++) {
    const y = y0 + (i + 0.35) * step;
    const r = r0 + (r1 - r0) * ((y - y0) / (y1 - y0)) + 0.0015;
    const on = b.rand() < lit;
    b.cyl(on ? 'lights' : 'body', on ? t.window : t.dark, r, r, step * 0.32, {
      at: [0, y, 0],
      seg: sides,
      open: true,
      blink: on && b.rand() < 0.05 ? { mode: 'flicker', speed: 0.5 } : undefined,
    });
  }
}

/** Lit floor bands around a box [w, d] from y0 to y1. */
export function boxBands(
  b: ModelBuilder,
  t: Tones,
  w: number,
  d: number,
  y0: number,
  y1: number,
  step: number,
  at: V3 = [0, 0, 0],
  lit = 0.8,
) {
  const n = Math.max(1, Math.floor((y1 - y0) / step));
  for (let i = 0; i < n; i++) {
    const on = b.rand() < lit;
    b.box(on ? 'lights' : 'body', on ? t.window : t.dark, [w + 0.003, step * 0.3, d + 0.003], {
      at: [at[0], at[1] + y0 + (i + 0.35) * step, at[2]],
    });
  }
}

/** A thin glowing ring around something round. */
export function glowRing(
  b: ModelBuilder,
  t: Tones,
  r: number,
  y: number,
  speed = 0.4,
  phase?: number,
) {
  b.torus('lights', t.glow, r, 0.0035, {
    at: [0, y, 0],
    seg: 28,
    blink: { mode: 'pulse', speed, phase },
  });
}

/** Roof kit: a vent box, an antenna and a beacon on a roof at height `h`. */
export function roofKit(b: ModelBuilder, t: Tones, h: number, span: number) {
  b.box('metal', t.metal, [span * 0.35, 0.014, span * 0.3], {
    at: [b.range(-span, span) * 0.3, h, b.range(-span, span) * 0.3],
  });
  const ax = b.range(-span, span) * 0.4;
  const az = b.range(-span, span) * 0.4;
  b.strut('metal', t.metal, [ax, h, az], [ax, h + 0.05, az], 0.003);
  beacon(b, [ax, h + 0.052, az], b.range(0.4, 0.8));
}

// ---------------------------------------------------------------------------------------------
// Class 1: Landfall. Landed prefab modules: hab pods, pressure domes, solar sails, masts.

const habPod: Filler = (b, { t, r }) => {
  const sides = 8;
  const rad = 0.065 + r[1] * 0.02;
  // Landing legs under a raised octagonal module.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.strut(
      'metal',
      t.frame,
      [Math.cos(a) * rad * 1.25, 0, Math.sin(a) * rad * 1.25],
      [Math.cos(a) * rad * 0.7, 0.03, Math.sin(a) * rad * 0.7],
      0.008,
    );
    b.cyl('metal', t.frame, 0.01, 0.012, 0.004, {
      at: [Math.cos(a) * rad * 1.25, 0, Math.sin(a) * rad * 1.25],
      seg: 8,
    });
  }
  b.prism('body', t.hull, sides, rad, 0.06, { at: [0, 0.025, 0] });
  b.prism('body', t.hullShade, sides, rad * 0.98, 0.012, { at: [0, 0.025, 0] });
  prismBands(b, t, sides, rad, rad, 0.04, 0.08, 0.04, 0.9);
  b.prism('metal', t.frameLight, sides, rad * 0.75, 0.014, { at: [0, 0.085, 0], rTop: rad * 0.55 });
  b.dome('glass', t.window, rad * 0.5, { at: [0, 0.099, 0], seg: 8, rings: 3, flat: true });
  b.box('body', t.accent, [rad * 0.7, 0.012, 0.003], { at: [0, 0.06, rad * 0.93] });
  // Airlock with a lit door.
  b.bbox('body', t.hullShade, [0.035, 0.04, 0.04], 0.006, { at: [0, 0.025, rad + 0.01] });
  b.quad('lights', t.glow, 0.018, 0.026, { at: [0, 0.046, rad + 0.031] });
  b.strut('metal', t.metal, [rad * 0.5, 0.09, 0], [rad * 0.5, 0.15, 0], 0.003);
  beacon(b, [rad * 0.5, 0.152, 0]);
  return 0.15;
};

const pressureDome: Filler = (b, { t, r }) => {
  const rad = 0.08 + r[1] * 0.02;
  b.cyl('body', t.frame, rad + 0.01, rad + 0.012, 0.014, { seg: 20 });
  b.dome('body', t.hull, rad, { at: [0, 0.014, 0], seg: 18, rings: 6, scale: [1, 0.8, 1] });
  // Pressure ribs.
  for (let i = 0; i < 3; i++)
    b.torus('metal', t.frameLight, rad * 0.995, 0.003, {
      at: [0, 0.014, 0],
      rot: [Math.PI / 2, (i / 3) * Math.PI, 0],
      arc: Math.PI,
      scale: [1, 1, 0.8],
      seg: 20,
    });
  b.cyl('lights', t.window, rad * 0.97, rad * 0.97, 0.008, {
    at: [0, 0.03, 0],
    seg: 18,
    open: true,
  });
  b.disc('glass', t.window, rad * 0.35, { at: [0, 0.014 + rad * 0.8 + 0.001, 0], seg: 10 });
  // Airlock tunnel.
  b.capsule('body', t.hullShade, 0.018, 0.04, {
    at: [0, 0.03, rad + 0.01],
    rot: [Math.PI / 2, 0, 0],
  });
  b.quad('lights', t.glow, 0.016, 0.016, { at: [0, 0.03, rad + 0.051] });
  return 0.014 + rad * 0.8;
};

const solarSail: Filler = (b, { t, r, part }) => {
  b.prism('metal', t.frame, 6, 0.02, 0.015);
  b.cyl('metal', t.metal, 0.006, 0.008, 0.09, { at: [0, 0.015, 0], seg: 8 });
  const tilt = -0.5 - r[2] * 0.3;
  part([0, 0.105, 0], { kind: 'swing', axis: 'y', speed: 0.05, amp: 0.4 }, (p) => {
    p.box('metal', PV, [0.19, 0.004, 0.12], { rot: [tilt, 0, 0] });
    for (let i = -2; i <= 2; i++)
      p.box('metal', '#4a6fa8', [0.002, 0.005, 0.12], { at: [i * 0.038, 0, 0], rot: [tilt, 0, 0] });
    p.box('lights', t.glow, [0.19, 0.004, 0.003], {
      at: [0, Math.sin(-tilt) * 0.06, Math.cos(tilt) * 0.06],
      blink: { mode: 'pulse', speed: 0.3 },
    });
  });
  b.bbox('body', t.hullShade, [0.04, 0.03, 0.03], 0.005, { at: [0.06, 0, -0.06] });
  b.quad('lights', '#7cf29a', 0.006, 0.006, {
    at: [0.06, 0.02, -0.044],
    blink: { mode: 'pulse', speed: 1 },
  });
  return 0.12;
};

const cargoPods: Filler = (b, { t }) => {
  const n = 2 + Math.floor(b.rand() * 3);
  for (let i = 0; i < n; i++) {
    const top = i >= 3;
    const x = top ? 0 : (i - 1) * 0.06;
    const y = top ? 0.042 : 0;
    const paint = b.rand() < 0.5 ? t.hull : t.frameLight;
    b.bbox('body', paint, [0.052, 0.04, 0.13], 0.007, { at: [x, y, 0] });
    b.box('body', t.accent, [0.054, 0.008, 0.02], { at: [x, y + 0.022, 0.04] });
    b.box('metal', t.frame, [0.054, 0.004, 0.132], { at: [x, y + 0.003, 0] });
    b.quad('lights', b.rand() < 0.3 ? '#ffb02e' : '#7cf29a', 0.006, 0.006, {
      at: [x, y + 0.03, 0.0655],
      blink: { mode: 'pulse', speed: b.range(0.5, 1.5) },
    });
  }
  return 0.085;
};

const commMast: Filler = (b, { t, hk, part }) => {
  const h = 0.24 + 0.08 * hk;
  b.prism('metal', t.frame, 6, 0.04, 0.015);
  const base = 0.03;
  const top = 0.008;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    b.strut(
      'metal',
      t.metal,
      [Math.cos(a) * base, 0.015, Math.sin(a) * base],
      [Math.cos(a) * top, h, Math.sin(a) * top],
      0.004,
    );
  }
  for (let k = 1; k < 5; k++) {
    const y = 0.015 + (k / 5) * (h - 0.015);
    const rr = base + (top - base) * (k / 5);
    b.torus('metal', t.metal, rr, 0.0015, { at: [0, y, 0], seg: 6 });
  }
  part([0, h * 0.75, 0], { kind: 'spin', axis: 'y', speed: 0.4 }, (p) => {
    p.dome('metal', t.hull, 0.03, {
      at: [0.012, 0, 0],
      rot: [0, 0, Math.PI / 2],
      seg: 12,
      rings: 4,
    });
    p.strut('metal', t.metal, [0.012, 0, 0], [0.04, 0, 0], 0.002);
  });
  b.strip(t.glow, [0, h * 0.5, 0], [0, h, 0], 0.003, { mode: 'pulse', speed: 0.5 });
  beacon(b, [0, h + 0.006, 0], 0.5);
  return h;
};

// ---------------------------------------------------------------------------------------------
// Class 2: Colony. Stacked modules, greenhouse domes, landing pads, hab towers.

const moduleStack: Filler = (b, { t, hk, r }) => {
  const levels = 2 + Math.floor(r[1] * 2 + hk * 0.6);
  b.bbox('body', t.frame, [0.2, 0.02, 0.2], 0.005);
  let y = 0.02;
  for (let i = 0; i < levels; i++) {
    const turn = i % 2 === 0;
    const w = turn ? 0.19 : 0.1;
    const d = turn ? 0.1 : 0.19;
    const off: V3 = [b.range(-0.02, 0.02), y, b.range(-0.02, 0.02)];
    const h = 0.05;
    b.bbox('body', i % 3 === 2 ? t.hullShade : t.hull, [w, h, d], 0.008, { at: off });
    boxBands(b, t, w, d, 0, h, h, off, 0.85);
    b.box('body', t.accent, [w + 0.002, 0.006, 0.015], {
      at: [off[0], off[1] + h - 0.012, off[2] + d * 0.3],
    });
    y += h + 0.004;
  }
  roofKit(b, t, y, 0.08);
  return y + 0.06;
};

const greenDome: Filler = (b, { t, r }) => {
  const rad = 0.09 + r[1] * 0.015;
  b.prism('body', t.frame, 12, rad + 0.01, 0.02);
  b.cyl('lights', t.glow, rad + 0.0105, rad + 0.0105, 0.004, {
    at: [0, 0.014, 0],
    seg: 12,
    open: true,
  });
  for (let i = 0; i < 7; i++) {
    const a = b.range(0, Math.PI * 2);
    const d = b.range(0, rad * 0.7);
    b.sphere('body', mix(PLANT, '#8fc25a', b.rand()), b.range(0.018, 0.03), {
      at: [Math.cos(a) * d, 0.035, Math.sin(a) * d],
      seg: 6,
      scale: [1, 1.3, 1],
    });
  }
  b.dome('glass', '#c8f0ff', rad, { at: [0, 0.02, 0], seg: 12, rings: 5, flat: true });
  for (let i = 0; i < 6; i++)
    b.torus('metal', t.frameLight, rad, 0.0022, {
      at: [0, 0.02, 0],
      rot: [Math.PI / 2, (i / 6) * Math.PI, 0],
      arc: Math.PI,
      seg: 14,
    });
  b.torus('lights', '#e070ff', rad * 0.5, 0.003, {
    at: [0, 0.02 + rad * 0.86, 0],
    blink: { mode: 'pulse', speed: 0.25 },
  });
  return rad + 0.02;
};

const landingPad: Filler = (b, { t }) => {
  b.prism('body', t.frame, 6, 0.11, 0.012);
  b.prism('body', t.frameLight, 6, 0.095, 0.002, { at: [0, 0.012, 0] });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.sphere('lights', t.glow, 0.005, {
      at: [Math.cos(a) * 0.1, 0.016, Math.sin(a) * 0.1],
      seg: 6,
      blink: { mode: 'blink', speed: 0.7, phase: i / 6 },
    });
  }
  b.torus('lights', t.accent, 0.05, 0.002, { at: [0, 0.0145, 0], seg: 24 });
  // A parked shuttle: wedge hull, canopy, engine glow.
  if (b.rand() < 0.7) {
    b.group({ at: [0, 0.03, 0], rot: [0, b.range(0, 6), 0] }, (s) => {
      s.plate(
        'body',
        t.hull,
        [
          [0, 0.08],
          [0.05, -0.05],
          [0, -0.035],
          [-0.05, -0.05],
        ],
        0.02,
        { rot: [-Math.PI / 2, 0, 0] },
      );
      s.plate(
        'body',
        t.hullShade,
        [
          [0, 0.04],
          [0.025, -0.04],
          [-0.025, -0.04],
        ],
        0.03,
        { at: [0, 0.01, 0], rot: [-Math.PI / 2, 0, 0] },
      );
      s.sphere('glass', t.window, 0.014, { at: [0, 0.018, 0.03], scale: [1, 0.6, 1.6], seg: 8 });
      s.box('lights', t.glow, [0.03, 0.008, 0.004], {
        at: [0, 0.002, -0.042],
        blink: { mode: 'pulse', speed: 0.5 },
      });
      for (const sx of [-1, 1])
        s.strut('metal', t.frame, [sx * 0.02, 0, 0], [sx * 0.028, -0.018, 0], 0.003);
    });
  }
  return 0.06;
};

const habTower: Filler = (b, { t, hk, r }) => {
  const sides = 8;
  const rad = 0.07 + r[2] * 0.015;
  const h = 0.16 + 0.1 * hk + r[1] * 0.05;
  b.prism('body', t.frame, sides, rad + 0.015, 0.015);
  b.prism('body', t.hull, sides, rad, h, { at: [0, 0.015, 0], rTop: rad * 0.92 });
  prismBands(b, t, sides, rad, rad * 0.92, 0.03, h, 0.035);
  b.box('body', t.accent, [0.012, h * 0.8, 0.01], { at: [0, 0.03, rad * 0.97] });
  b.prism('metal', t.frameLight, sides, rad * 0.8, 0.02, {
    at: [0, h + 0.015, 0],
    rTop: rad * 0.6,
  });
  glowRing(b, t, rad * 0.96, h + 0.012);
  roofKit(b, t, h + 0.035, 0.05);
  return h + 0.09;
};

// ---------------------------------------------------------------------------------------------
// Class 3: Town. Faceted mid-rise blocks, terraces, twin blocks.

const facetBlock: Filler = (b, { t, hk, r }) => {
  const sides = r[1] < 0.5 ? 6 : 8;
  const rad = 0.095;
  const h = 0.26 + 0.18 * hk + r[2] * 0.08;
  b.prism('body', t.frame, sides, rad + 0.012, 0.02);
  b.prism('body', r[3] < 0.3 ? t.hullShade : t.hull, sides, rad, h, {
    at: [0, 0.02, 0],
    rTop: rad * 0.8,
  });
  prismBands(b, t, sides, rad, rad * 0.8, 0.04, h, 0.03);
  // Vertical accent fin and a lit crown.
  b.strut('body', t.accent, [0, 0.04, rad * 0.98], [0, h, rad * 0.8], 0.012);
  b.strip(t.glow, [0, 0.04, rad + 0.004], [0, h + 0.01, rad * 0.8 + 0.006], 0.003, {
    mode: 'pulse',
    speed: 0.3,
  });
  b.prism('metal', t.frameLight, sides, rad * 0.82, 0.016, { at: [0, h + 0.02, 0] });
  glowRing(b, t, rad * 0.82, h + 0.035, 0.3);
  roofKit(b, t, h + 0.036, 0.05);
  return h + 0.09;
};

const terraceBlock: Filler = (b, { t, hk }) => {
  const steps = 3 + Math.floor(hk * 1.5);
  let w = 0.21;
  let y = 0;
  for (let i = 0; i < steps; i++) {
    const h = 0.055;
    b.bbox('body', i % 2 ? t.hullShade : t.hull, [w, h, w * 0.8], 0.006, { at: [0, y, -i * 0.01] });
    boxBands(b, t, w, w * 0.8, 0, h, h, [0, y, -i * 0.01]);
    // Green terrace strip on the step.
    if (i < steps - 1)
      b.box('body', mix(PLANT, '#6fa84a', b.rand()), [w * 0.9, 0.008, 0.025], {
        at: [0, y + h, w * 0.4 - 0.03 - i * 0.01],
      });
    y += h;
    w *= 0.82;
  }
  b.dome('glass', t.window, w * 0.4, { at: [0, y, -steps * 0.01], seg: 10, rings: 3, flat: true });
  roofKit(b, t, y, 0.04);
  return y + 0.06;
};

const twinBlock: Filler = (b, { t, hk, r }) => {
  const h1 = 0.22 + 0.14 * hk + r[1] * 0.06;
  const h2 = h1 * (0.7 + 0.2 * r[2]);
  for (const [x, h] of [
    [-0.055, h1],
    [0.055, h2],
  ] as const) {
    b.bbox('body', t.hull, [0.085, h, 0.17], 0.01, { at: [x, 0, 0] });
    boxBands(b, t, 0.085, 0.17, 0.02, h, 0.03, [x, 0, 0]);
    b.box('metal', t.frameLight, [0.07, 0.012, 0.15], { at: [x, h, 0] });
    beacon(b, [x, h + 0.016, 0.06]);
  }
  // Glass skybridges between the two.
  for (const y of [h2 * 0.45, h2 * 0.8]) {
    b.box('glass', t.window, [0.03, 0.022, 0.04], { at: [0, y, 0] });
    b.box('lights', t.glow, [0.03, 0.002, 0.042], { at: [0, y, 0] });
  }
  b.box('body', t.accent, [0.087, 0.012, 0.172], { at: [-0.055, h1 * 0.6, 0] });
  return h1 + 0.03;
};

// ---------------------------------------------------------------------------------------------
// Class 4: City. Towers with setbacks, arcology terraces, slab towers with glow fins.

const setbackTower: Filler = (b, { t, hk, r }) => {
  const sides = r[1] < 0.4 ? 4 : 8;
  let rad = 0.1;
  const total = 0.5 + 0.45 * hk + r[2] * 0.12;
  const segs = 3;
  b.prism('body', t.frame, sides, rad + 0.012, 0.02, { rot: [0, Math.PI / sides, 0] });
  let y = 0.02;
  for (let i = 0; i < segs; i++) {
    const h = (total / segs) * (1.15 - i * 0.15);
    const rTop = rad * 0.93;
    b.prism('body', i === 1 ? t.hullShade : t.hull, sides, rad, h, {
      at: [0, y, 0],
      rTop,
      rot: [0, Math.PI / sides, 0],
    });
    prismBands(b, t, sides, rad, rTop, y + 0.01, y + h, 0.028);
    b.prism('metal', t.frameLight, sides, rTop + 0.006, 0.01, {
      at: [0, y + h, 0],
      rot: [0, Math.PI / sides, 0],
    });
    glowRing(b, t, rTop + 0.007, y + h + 0.011, 0.35, i / segs);
    y += h + 0.01;
    rad = rTop * 0.82;
  }
  b.cone('metal', t.metal, rad * 0.6, 0.1, { at: [0, y, 0], seg: 8 });
  beacon(b, [0, y + 0.1, 0], 0.45);
  // Vertical accent lines up the faces.
  b.strip(t.accent, [0, 0.03, 0.098], [0, total * 0.4, 0.094], 0.006);
  return y + 0.1;
};

const arcology: Filler = (b, { t, hk }) => {
  const tiers = 4 + Math.floor(hk * 2);
  let rad = 0.11;
  let y = 0;
  for (let i = 0; i < tiers; i++) {
    const h = 0.05;
    b.prism('body', i % 2 ? t.hullShade : t.hull, 8, rad, h, { at: [0, y, 0], rTop: rad * 0.96 });
    prismBands(b, t, 8, rad, rad * 0.96, y, y + h, h, 0.9);
    // Hanging gardens on every terrace ring.
    b.torus('body', mix(PLANT, '#7bbf4f', b.rand()), rad * 0.88, 0.012, {
      at: [0, y + h + 0.002, 0],
      seg: 16,
      scale: [1, 0.5, 1],
    });
    y += h;
    rad *= 0.8;
  }
  b.dome('glass', t.window, rad * 1.1, { at: [0, y, 0], seg: 12, rings: 4, flat: true });
  b.cyl('metal', t.metal, 0.004, 0.006, 0.12, { at: [0, y + rad, 0], seg: 6 });
  beacon(b, [0, y + rad + 0.12, 0]);
  return y + rad + 0.12;
};

const slabTower: Filler = (b, { t, hk, r }) => {
  const h = 0.48 + 0.4 * hk + r[1] * 0.1;
  const w = 0.2;
  const d = 0.1;
  b.bbox('body', t.frame, [w + 0.02, 0.025, d + 0.03], 0.006);
  b.bbox('body', t.hull, [w, h, d], 0.012, { at: [0, 0.025, 0] });
  boxBands(b, t, w, d, 0.04, h, 0.026, [0, 0.025, 0]);
  for (const sx of [-1, 1]) {
    b.box('body', t.accent, [0.012, h * 0.9, d + 0.016], { at: [sx * (w / 2 + 0.002), 0.03, 0] });
    b.strip(
      t.glow,
      [sx * (w / 2 + 0.009), 0.04, d / 2 + 0.009],
      [sx * (w / 2 + 0.009), h, d / 2 + 0.009],
      0.003,
      { mode: 'pulse', speed: 0.25 },
    );
  }
  b.box('metal', t.frameLight, [w * 0.7, 0.03, d * 0.8], { at: [0, h + 0.025, 0] });
  b.holo(t.glow, 0.09, 0.04, { at: [0, h + 0.09, 0] });
  beacon(b, [w * 0.3, h + 0.06, 0]);
  return h + 0.12;
};

// ---------------------------------------------------------------------------------------------
// Class 5: Metropolis. Megatowers, twisted towers and needle spires.

const megatower: Filler = (b, c) => {
  const { t, hk, r } = c;
  const sides = 6;
  const total = 0.95 + 0.6 * hk + r[2] * 0.2;
  let rad = 0.11;
  b.prism('body', t.frame, sides, rad + 0.015, 0.03);
  let y = 0.03;
  const segs = 4;
  for (let i = 0; i < segs; i++) {
    const h = total / segs;
    const rTop = rad * 0.88;
    b.prism('body', i % 2 ? t.hullShade : t.hull, sides, rad, h, { at: [0, y, 0], rTop });
    prismBands(b, t, sides, rad, rTop, y + 0.01, y + h, 0.024, 0.85);
    // Sky lobby ring between the segments.
    b.prism('glass', t.window, sides, rTop + 0.012, 0.016, { at: [0, y + h, 0] });
    b.torus('lights', t.glow, rTop + 0.016, 0.004, {
      at: [0, y + h + 0.008, 0],
      seg: 30,
      blink: { mode: 'pulse', speed: 0.4, phase: i / segs },
    });
    y += h + 0.016;
    rad = rTop;
  }
  // Corner fins running up the tower.
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    b.strut(
      'body',
      t.accent,
      [Math.cos(a) * 0.115, 0.03, Math.sin(a) * 0.115],
      [Math.cos(a) * rad * 0.9, y, Math.sin(a) * rad * 0.9],
      0.01,
    );
  }
  b.cone('metal', t.metal, rad * 0.7, 0.2, { at: [0, y, 0], seg: 6 });
  b.strip(t.glow, [0, y, 0], [0, y + 0.25, 0], 0.004, { mode: 'pulse', speed: 0.6 });
  beacon(b, [0, y + 0.255, 0], 0.4);
  b.holo(t.glow, 0.07, 0.035, { at: [0, y - 0.1, rad + 0.03] });
  return y + 0.26;
};

const twistTower: Filler = (b, { t, hk, r }) => {
  const floors = 18 + Math.floor(hk * 10 + r[1] * 6);
  const fh = 0.04;
  for (let i = 0; i < floors; i++) {
    const y = i * fh;
    const s = 1 - (i / floors) * 0.35;
    b.bbox('body', i % 4 === 3 ? t.accent : t.hull, [0.15 * s, fh * 0.7, 0.11 * s], 0.006, {
      at: [0, y, 0],
      rot: [0, i * 0.08, 0],
    });
    b.box(
      b.rand() < 0.85 ? 'lights' : 'body',
      b.rand() < 0.85 ? t.window : t.dark,
      [0.145 * s, fh * 0.26, 0.105 * s],
      { at: [0, y + fh * 0.7, 0], rot: [0, i * 0.08, 0] },
    );
  }
  const top = floors * fh;
  b.cyl('metal', t.metal, 0.004, 0.012, 0.15, { at: [0, top, 0], seg: 6 });
  beacon(b, [0, top + 0.15, 0], 0.5);
  return top + 0.15;
};

const needleSpire: Filler = (b, { t, hk }) => {
  const h = 0.8 + 0.5 * hk;
  b.prism('body', t.frame, 3, 0.1, 0.03);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    b.strut('body', t.hull, [Math.cos(a) * 0.09, 0.03, Math.sin(a) * 0.09], [0, h, 0], 0.022);
    b.strut('lights', t.glow, [Math.cos(a) * 0.092, 0.03, Math.sin(a) * 0.092], [0, h, 0], 0.004, {
      blink: { mode: 'pulse', speed: 0.35, phase: k / 3 },
    });
  }
  b.prism('glass', t.window, 6, 0.05, 0.08, { at: [0, h * 0.55, 0], rTop: 0.035 });
  b.torus('lights', t.accent, 0.06, 0.004, { at: [0, h * 0.55, 0], seg: 20 });
  beacon(b, [0, h + 0.005, 0], 0.35);
  return h;
};

/** Filler archetypes of each class (1..5), with weights. */
export const FILLERS: Record<number, [Filler, number][]> = {
  1: [
    [habPod, 4],
    [pressureDome, 3],
    [solarSail, 2],
    [cargoPods, 2],
    [commMast, 0.6],
  ],
  2: [
    [moduleStack, 4],
    [habTower, 3],
    [greenDome, 1.5],
    [landingPad, 1],
  ],
  3: [
    [facetBlock, 4],
    [terraceBlock, 2],
    [twinBlock, 2],
  ],
  4: [
    [setbackTower, 4],
    [slabTower, 2.5],
    [arcology, 1.5],
  ],
  5: [
    [megatower, 3],
    [twistTower, 2],
    [needleSpire, 0.8],
  ],
};

/** Picks an archetype of `cls` by a 0..1 number. */
export function pickFiller(cls: number, u: number): Filler {
  const set = FILLERS[Math.max(1, Math.min(5, cls))] as [Filler, number][];
  const total = set.reduce((s, [, w]) => s + w, 0);
  let x = u * total;
  for (const [f, w] of set) {
    if (x < w) return f;
    x -= w;
  }
  return (set[0] as [Filler, number])[0];
}

/** Foundation tone of a lot (a cast pad sunk into the ground). */
export function padColor(t: Tones, cls: number) {
  return cls <= 1 ? mix(t.frame, t.dirt, 0.35) : shade(t.frame, 1.1);
}
