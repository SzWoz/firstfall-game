/**
 * Building models, one per `BuildingId` (a new building won't compile without one). Each stands
 * in a district slot: footprint within 0.24 model units of the slot center, base on y = 0, front
 * towards +z (Structures turns it to face the district's center). A building follows its
 * district's level (`ctx.tier`): 1 is a makeshift colony version (worn prefab parts, tarps,
 * crates, dim flickering lamps), 2 the finished far-future building (clean hulls, glow trims,
 * window bands), 3 adds advanced extras (towers, drones, holograms). Hull, frame, paint and glow
 * come from the palette (`ctx.t`). See CLAUDE.md, "Models".
 */
import type { BuildingId } from '@firstfall/sim/types';
import { CircleGeometry, CylinderGeometry, TorusGeometry, type Color } from 'three';
import { faceCenter, ModelBuilder, mix, polar, shade, type ModelSpec, type V3 } from './kit';
import { paletteKey, tones, type ModelCtx, type ModelPalette, type Tones } from './palette';

const PV = '#1b3566';
const PV_LINE = '#4a6fa8';
const BEACON = '#ff2d2d';
const MOLTEN = '#ff7a1a';
const PLANT = '#5f9e3a';
const WATER = '#2f7fd1';

// ---------------------------------------------------------------------------------------------
// Shared pieces

/** Four legs from a square (half size `base`) tapering to `top` over height `h`. */
function legs(
  b: ModelBuilder,
  at: V3,
  base: number,
  top: number,
  h: number,
  color: Color,
  t = 0.008,
) {
  const [x, y, z] = at;
  for (const [sx, sz] of [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ] as const)
    b.strut(
      'body',
      color,
      [x + sx * base, y, z + sz * base],
      [x + sx * top, y + h, z + sz * top],
      t,
    );
}

/** A stack of supply crates with straps. */
function crates(b: ModelBuilder, t: Tones, at: V3, n = 3) {
  for (let k = 0; k < n; k++) {
    const s = b.range(0.025, 0.035);
    const p: V3 = [
      at[0] + b.range(-0.03, 0.03),
      at[1] + (k === n - 1 && n > 2 ? 0.03 : 0),
      at[2] + b.range(-0.03, 0.03),
    ];
    const yaw = b.range(0, 1.5);
    b.box('body', shade(t.crate, b.range(0.85, 1.1)), [s, s, s], { at: p, rot: [0, yaw, 0] });
    b.box('body', t.wornDark, [s + 0.002, s * 0.2, s + 0.002], {
      at: [p[0], p[1] + s * 0.4, p[2]],
      rot: [0, yaw, 0],
    });
  }
}

/** A worn barrel. */
function barrel(b: ModelBuilder, t: Tones, at: V3) {
  const c = b.rand() < 0.5 ? t.rust : t.tarp;
  b.cyl('body', c, 0.014, 0.014, 0.04, { at, seg: 10 });
  b.torus('body', shade(c, 0.7), 0.0145, 0.002, { at: [at[0], at[1] + 0.012, at[2]], seg: 10 });
  b.torus('body', shade(c, 0.7), 0.0145, 0.002, { at: [at[0], at[1] + 0.028, at[2]], seg: 10 });
}

/** A makeshift work lamp: pole, a dim flickering bulb and a weak cone. */
function workLamp(b: ModelBuilder, t: Tones, at: V3, h = 0.14) {
  b.strut('body', t.wornDark, at, [at[0], at[1] + h, at[2]], 0.005);
  b.sphere('lights', '#ffcf7a', 0.007, {
    at: [at[0], at[1] + h, at[2]],
    seg: 6,
    blink: { mode: 'flicker', speed: 0.4 },
  });
  b.beam('#ffd9a0', [at[0], at[1] + h - 0.005, at[2]], [0, -1, 0], h * 0.9, h * 0.35);
}

/** A worn prefab container: corrugated walls, a door, a couple of small windows. */
function container(b: ModelBuilder, t: Tones, size: V3, at: V3, yaw = 0, lit = 1) {
  const [w, h, d] = size;
  b.box('body', t.worn, size, { at, rot: [0, yaw, 0] });
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const place = (x: number, y: number, z: number): V3 => [
    at[0] + x * cos + z * sin,
    at[1] + y,
    at[2] - x * sin + z * cos,
  ];
  for (let k = 1; k < Math.round(w / 0.018); k++) {
    const x = -w / 2 + k * 0.018;
    for (const s of [-1, 1])
      b.box('body', t.wornDark, [0.003, h * 0.92, 0.003], {
        at: place(x, h * 0.04, s * (d / 2 + 0.001)),
        rot: [0, yaw, 0],
      });
  }
  b.box('body', t.wornDark, [w + 0.004, 0.006, d + 0.004], {
    at: place(0, h - 0.006, 0),
    rot: [0, yaw, 0],
  });
  b.quad('body', t.dark, 0.026, h * 0.7, {
    at: place(-w / 3, h * 0.35, d / 2 + 0.004),
    rot: [0, yaw, 0],
  });
  for (let k = 0; k < 2; k++) {
    const on = k < lit;
    b.quad(on ? 'lights' : 'body', on ? '#ffcf7a' : t.dark, 0.02, 0.014, {
      at: place(w / 8 + k * 0.04, h * 0.6, d / 2 + 0.004),
      rot: [0, yaw, 0],
      blink: on ? { mode: b.rand() < 0.5 ? 'flicker' : 'steady', speed: 0.3 } : undefined,
    });
  }
  // Rust streaks.
  for (let k = 0; k < 3; k++)
    b.box('body', t.rust, [0.006, h * b.range(0.2, 0.5), 0.002], {
      at: place(b.range(-w / 2.5, w / 2.5), h * 0.3, d / 2 + 0.0025),
      rot: [0, yaw, 0],
    });
}

/** A tarp lean-to on two posts, facing +z (turned by `yaw`). */
function tarp(b: ModelBuilder, t: Tones, at: V3, w: number, yaw = 0) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.005);
    const z = 0.03;
    const p: V3 = [at[0] + x * cos + z * sin, at[1], at[2] - x * sin + z * cos];
    b.strut('body', t.wornDark, p, [p[0], p[1] + 0.05, p[2]], 0.004);
  }
  b.box('body', t.tarp, [w, 0.003, 0.07], {
    at: [at[0], at[1] + 0.055, at[2]],
    rot: [-0.35, yaw, 0],
  });
}

/** A red blinking beacon. */
function beacon(b: ModelBuilder, at: V3, speed = 0.5) {
  b.sphere('lights', BEACON, 0.006, { at, seg: 6, blink: { mode: 'blink', speed } });
}

/** Clean futuristic base: a faceted podium with a glow band. */
function podium(b: ModelBuilder, t: Tones, at: V3, r: number, sides = 8, h = 0.02) {
  b.prism('body', t.frame, sides, r, h, { at, rTop: r * 0.95 });
  b.band(t.glow, r * 0.955, 0.004, [at[0], at[1] + h * 0.55, at[2]], { mode: 'steady' }, sides);
}

/** A slim antenna spire with a blinking tip. */
function spire(b: ModelBuilder, t: Tones, at: V3, h: number) {
  b.prism('body', t.hull, 4, 0.008, h, { at, rTop: 0.002 });
  b.sphere('lights', t.glow, 0.005, { at: [at[0], at[1] + h * 0.6, at[2]], seg: 6 });
  beacon(b, [at[0], at[1] + h + 0.004, at[2]], 0.45);
}

/** A small fan spinning on a housing. */
function fan(b: ModelBuilder, t: Tones, at: V3, r: number, speed = 6) {
  b.cyl('metal', t.dark, r * 1.15, r * 1.15, 0.01, { at, seg: 14 });
  b.part([at[0], at[1] + 0.011, at[2]], { kind: 'spin', axis: 'y', speed }, (f) => {
    for (let k = 0; k < 4; k++)
      f.box('metal', t.metal, [r * 1.9, 0.002, r * 0.35], { rot: [0.25, (k * Math.PI) / 4, 0] });
  });
}

// ---------------------------------------------------------------------------------------------
// Housing Block

function housingBlock(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    b.box('body', t.dirt, [0.36, 0.004, 0.3], { at: [0, 0, -0.01] });
    container(b, t, [0.2, 0.075, 0.1], [-0.03, 0.004, -0.05], 0, 1);
    container(b, t, [0.17, 0.07, 0.095], [0.0, 0.079, -0.055], 0.12, 1);
    container(b, t, [0.1, 0.07, 0.16], [0.14, 0.004, -0.02], 0, 0);
    // Ladder to the upper container.
    for (const s of [-1, 1])
      b.strut(
        'body',
        t.wornDark,
        [0.075 + s * 0.012, 0.004, 0.0],
        [0.075 + s * 0.012, 0.15, -0.01],
        0.003,
      );
    for (let k = 1; k < 7; k++)
      b.strut(
        'body',
        t.wornDark,
        [0.063, k * 0.021, -k * 0.0014],
        [0.087, k * 0.021, -k * 0.0014],
        0.002,
      );
    tarp(b, t, [-0.05, 0.004, 0.06], 0.14);
    crates(b, t, [-0.15, 0.004, 0.1]);
    barrel(b, t, [0.15, 0.004, 0.11]);
    // A salvaged panel and a wire antenna on the roof.
    b.box('metal', PV, [0.07, 0.003, 0.05], { at: [0.02, 0.152, -0.06], rot: [0.4, 0.1, 0] });
    b.strut('body', t.wornDark, [-0.05, 0.149, -0.08], [-0.05, 0.27, -0.08], 0.003);
    beacon(b, [-0.05, 0.273, -0.08], 0.35);
    workLamp(b, t, [0.05, 0.004, 0.11], 0.11);
    // A small generator puffing.
    b.box('body', t.rust, [0.04, 0.03, 0.03], { at: [-0.16, 0.004, -0.11] });
    b.strut('body', t.dark, [-0.15, 0.034, -0.115], [-0.15, 0.07, -0.115], 0.006, { round: true });
    b.emit({
      kind: 'smoke',
      at: [-0.15, 0.074, -0.115],
      size: 0.015,
      rise: 0.25,
      opacity: 0.3,
      rate: 0.25,
    });
    return;
  }
  // Finished: a stacked octagonal residential tower with window bands and a garden dome.
  const c: V3 = [0.02, 0, 0.02];
  podium(b, t, c, 0.165, 8, 0.022);
  const R = 0.105;
  const LH = 0.082;
  const levels = tier >= 3 ? 5 : 4;
  for (let l = 0; l < levels; l++) {
    const y = 0.022 + l * LH;
    const r = R * (l % 2 ? 0.94 : 1);
    const turn: V3 = [0, l % 2 ? Math.PI / 8 : 0, 0];
    b.prism('body', t.hull, 8, r, LH - 0.012, { at: [c[0], y, c[2]], rot: turn });
    b.prism('body', t.frame, 8, r * 1.07, 0.012, { at: [c[0], y + LH - 0.012, c[2]], rot: turn });
    b.add(
      'lights',
      new CylinderGeometry(r * 1.004, r * 1.004, 0.026, 8, 1, true).translate(0, 0.013, 0),
      t.window,
      {
        at: [c[0], y + 0.024, c[2]],
        rot: turn,
        blink: { mode: l === 2 ? 'flicker' : 'steady', speed: 0.2 },
      },
    );
    b.add('lights', new CylinderGeometry(r * 1.075, r * 1.075, 0.003, 8, 1, true), t.glow, {
      at: [c[0], y + LH - 0.008, c[2]],
      rot: turn,
    });
    // Glass balcony ring on every other level.
    if (l % 2 === 0 && l > 0)
      b.cyl('glass', '#bfe6ff', r * 1.16, r * 1.16, 0.02, {
        at: [c[0], y, c[2]],
        seg: 8,
        open: true,
      });
  }
  const top = 0.022 + levels * LH;
  // Faction stripe down the front.
  b.box('body', t.accent, [0.03, top - 0.03, 0.004], { at: [c[0], 0.03, c[2] + R * 0.93 + 0.002] });
  // Garden dome and spire on the roof.
  b.prism('body', t.frame, 8, R * 0.9, 0.01, { at: [c[0], top, c[2]] });
  for (let k = 0; k < 6; k++)
    b.sphere('body', shade(PLANT, b.range(0.8, 1.1)), 0.016, {
      at: [c[0] + b.range(-0.04, 0.04), top + 0.02, c[2] + b.range(-0.04, 0.04)],
      seg: 6,
    });
  b.dome('glass', '#cdeffd', R * 0.82, {
    at: [c[0], top + 0.01, c[2]],
    seg: 8,
    rings: 3,
    flat: true,
  });
  spire(b, t, [c[0] + 0.05, top + 0.01, c[2] - 0.05], 0.13);
  // Lift tube with a cabin riding up and down.
  const lift: V3 = [c[0] + 0.125, 0.022, c[2] - 0.03];
  b.cyl('glass', '#cdeffd', 0.022, 0.022, top - 0.02, { at: lift, seg: 10, open: true });
  b.prism('body', t.frame, 6, 0.026, 0.012, { at: [lift[0], top - 0.01, lift[2]] });
  b.part(
    [lift[0], 0.03 + (top - 0.06) / 2, lift[2]],
    { kind: 'bob', axis: 'y', speed: 0.35, amp: (top - 0.08) / 2 },
    (p) => {
      p.prism('body', t.hull, 6, 0.018, 0.03);
      p.band(t.glow, 0.0182, 0.006, [0, 0.012, 0], undefined, 6);
    },
  );
  // Entrance canopy.
  const e: V3 = [c[0] - 0.02, 0.022, c[2] + R + 0.02];
  b.box('body', t.frame, [0.09, 0.006, 0.05], { at: [e[0], 0.08, e[2]] });
  b.strip(t.glow, [e[0] - 0.045, 0.08, e[2] + 0.025], [e[0] + 0.045, 0.08, e[2] + 0.025], 0.004);
  b.beam(t.window, [e[0], 0.078, e[2]], [0, -1, 0.2], 0.07, 0.04);
  if (tier < 3) return;
  // Level 3: a slim second tower joined by a sky bridge, a holo sign and roof pad lights.
  const s: V3 = [-0.12, 0, -0.11];
  podium(b, t, s, 0.07, 6, 0.02);
  const sh = 0.46;
  b.prism('body', t.hull, 6, 0.05, sh, { at: [s[0], 0.02, s[2]], rTop: 0.04 });
  for (let k = 0; k < 9; k++) {
    const y = 0.04 + k * 0.047;
    const r = 0.05 - (0.01 * (y - 0.02)) / sh + 0.0008;
    b.band(k % 3 === 2 ? t.glow : t.window, r, 0.018, [s[0], y, s[2]], undefined, 6);
  }
  spire(b, t, [s[0], 0.02 + sh, s[2]], 0.1);
  b.strut(
    'glass',
    '#cdeffd',
    [s[0] + 0.04, 0.26, s[2] + 0.03],
    [c[0] - 0.08, 0.26, c[2] - 0.06],
    0.03,
  );
  b.strip(t.glow, [s[0] + 0.04, 0.245, s[2] + 0.03], [c[0] - 0.08, 0.245, c[2] - 0.06], 0.003);
  b.holo(t.glow, 0.06, 0.035, { at: [c[0] + 0.07, 0.09, c[2] + R + 0.035], rot: [0, 0.3, 0] });
  for (let k = 0; k < 8; k++)
    b.sphere('lights', t.glow, 0.004, {
      at: [
        c[0] + Math.cos((k * Math.PI) / 4) * R * 0.85,
        top + 0.012,
        c[2] + Math.sin((k * Math.PI) / 4) * R * 0.85,
      ],
      seg: 6,
      blink: { mode: 'blink', speed: 0.6, phase: k / 8 },
    });
}

// ---------------------------------------------------------------------------------------------
// Solar Array

/** A solar flower: a mast with hexagonal cells opening around a hub, slowly turning. */
function solarFlower(
  b: ModelBuilder,
  t: Tones,
  at: V3,
  h: number,
  r: number,
  petals: number,
  speed: number,
) {
  podium(b, t, at, r * 0.55, 6, 0.016);
  b.prism('body', t.hull, 6, 0.014, h, { at: [at[0], 0.016, at[2]], rTop: 0.01 });
  b.strip(t.glow, [at[0], 0.03, at[2] + 0.012], [at[0], h, at[2] + 0.009], 0.003, {
    mode: 'pulse',
    speed: 0.4,
  });
  b.part([at[0], h + 0.016, at[2]], { kind: 'spin', axis: 'y', speed }, (p) => {
    p.prism('body', t.frame, 6, 0.022, 0.016);
    p.sphere('lights', t.glow, 0.01, {
      at: [0, 0.018, 0],
      seg: 8,
      blink: { mode: 'pulse', speed: 0.5 },
    });
    for (let k = 0; k < petals; k++) {
      const a = (k / petals) * Math.PI * 2;
      const yaw = faceCenter(a) + Math.PI;
      const cell = new CylinderGeometry(r * 0.48, r * 0.48, 0.004, 6, 1).rotateX(-0.38);
      p.add('metal', cell, PV, { at: polar(r * 0.62, a, 0.012), rot: [0, yaw, 0], flat: true });
      const rim = new TorusGeometry(r * 0.48, 0.002, 3, 6).rotateX(-Math.PI / 2).rotateX(-0.38);
      p.add('metal', rim, t.frameLight, { at: polar(r * 0.62, a, 0.0145), rot: [0, yaw, 0] });
      const line = new CylinderGeometry(0.0012, 0.0012, r * 0.9, 4)
        .rotateZ(Math.PI / 2)
        .rotateX(-0.38);
      p.add('metal', line, PV_LINE, { at: polar(r * 0.62, a, 0.0148), rot: [0, yaw, 0] });
      p.strut('body', t.frame, [0, 0.008, 0], polar(r * 0.3, a, 0.01), 0.006);
    }
  });
}

function solarArray(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    b.box('body', t.dirt, [0.4, 0.004, 0.34], { at: [0, 0, -0.01] });
    const panels: [number, number, number, number][] = [
      // x, z, yaw, tilt
      [-0.11, -0.07, 0.1, 0.5],
      [0.02, -0.09, -0.05, 0.45],
      [0.13, -0.02, 0.25, 0.55],
      [-0.06, 0.06, -0.15, 0.4],
    ];
    panels.forEach(([x, z, yaw, tilt], i) => {
      const y = 0.045 + (i % 2) * 0.01;
      for (const s of [-1, 1])
        b.strut(
          'body',
          t.wornDark,
          [x + s * 0.04, 0.004, z],
          [x + s * 0.04, y - 0.005, z - 0.005],
          0.005,
        );
      b.box('metal', i === 2 ? '#3d4a5c' : PV, [0.1, 0.004, 0.07], {
        at: [x, y, z],
        rot: [tilt, yaw, 0],
      });
      b.box('body', t.worn, [0.104, 0.003, 0.074], { at: [x, y - 0.002, z], rot: [tilt, yaw, 0] });
    });
    // Cables to a battery crate.
    b.strut('body', t.dark, [-0.11, 0.006, -0.06], [0.07, 0.006, 0.09], 0.004, { round: true });
    b.strut('body', t.dark, [0.13, 0.006, -0.01], [0.08, 0.006, 0.09], 0.004, { round: true });
    b.box('body', t.crate, [0.06, 0.04, 0.04], { at: [0.09, 0.004, 0.1] });
    b.sphere('lights', '#22c55e', 0.004, {
      at: [0.09, 0.036, 0.121],
      seg: 6,
      blink: { mode: 'blink', speed: 0.7 },
    });
    b.sphere('lights', '#f59e0b', 0.004, {
      at: [0.105, 0.036, 0.121],
      seg: 6,
      blink: { mode: 'flicker', speed: 0.5 },
    });
    crates(b, t, [-0.14, 0.004, 0.11], 2);
    return;
  }
  solarFlower(b, t, [-0.06, 0, 0.02], tier >= 3 ? 0.17 : 0.14, 0.13, 6, 0.06);
  solarFlower(b, t, [0.12, 0, -0.08], 0.1, 0.085, 6, -0.08);
  // Inverter pylon with pulsing conduits to both flowers.
  const inv: V3 = [0.13, 0, 0.11];
  b.prism('body', t.frame, 4, 0.03, 0.08, { at: inv, rTop: 0.022, rot: [0, Math.PI / 4, 0] });
  b.box('body', t.accent, [0.004, 0.06, 0.03], { at: [inv[0] + 0.02, 0.01, inv[2]] });
  for (let k = 0; k < 3; k++)
    b.band(
      t.glow,
      0.0285 - k * 0.0028,
      0.004,
      [inv[0], 0.02 + k * 0.02, inv[2]],
      { mode: 'pulse', speed: 0.6, phase: k * 0.2 },
      4,
    );
  b.strip(t.glow, [inv[0], 0.003, inv[2]], [-0.06, 0.003, 0.02], 0.005, {
    mode: 'pulse',
    speed: 0.9,
  });
  b.strip(t.glow, [inv[0], 0.003, inv[2]], [0.12, 0.003, -0.08], 0.005, {
    mode: 'pulse',
    speed: 0.9,
    phase: 0.5,
  });
  if (tier < 3) return;
  // Level 3: a floating collector over the big flower, beaming down.
  b.part([-0.06, 0.29, 0.02], { kind: 'bob', axis: 'y', speed: 0.7, amp: 0.012 }, (o) => {
    o.sphere('glass', '#d7f3ff', 0.03, { seg: 14 });
    o.sphere('lights', t.glow, 0.016, { seg: 10, blink: { mode: 'pulse', speed: 0.6 } });
    o.part([0, 0, 0], { kind: 'spin', axis: 'y', speed: 1.2 }, (r) => {
      r.torus('metal', t.hull, 0.045, 0.003, { rot: [0.4, 0, 0], seg: 28 });
    });
    o.beam(t.glow, [0, -0.03, 0], [0, -1, 0], 0.09, 0.02);
  });
}

// ---------------------------------------------------------------------------------------------
// Irrigation

function irrigation(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    // A salvaged tank on stilts, a pump shed, leaky pipes and a puddle.
    const k: V3 = [-0.1, 0, -0.1];
    legs(b, k, 0.04, 0.032, 0.12, t.wornDark, 0.006);
    for (const s of [-1, 1])
      b.strut(
        'body',
        t.wornDark,
        [k[0] - 0.035, 0.03, k[2] + s * 0.036],
        [k[0] + 0.035, 0.09, k[2] + s * 0.036],
        0.003,
      );
    b.cyl('body', t.rust, 0.05, 0.05, 0.08, { at: [k[0], 0.12, k[2]], seg: 12 });
    b.cyl('body', t.worn, 0.052, 0.052, 0.008, { at: [k[0], 0.2, k[2]], seg: 12 });
    b.torus('body', shade(t.rust, 0.7), 0.051, 0.003, { at: [k[0], 0.16, k[2]], seg: 12 });
    container(b, t, [0.09, 0.06, 0.07], [0.1, 0, -0.11], 0, 1);
    b.strut('metal', t.metal, [0.05, 0.012, -0.1], [k[0] + 0.03, 0.012, k[2] + 0.02], 0.01, {
      round: true,
    });
    b.strut('metal', t.metal, [k[0], 0.012, k[2] + 0.04], [k[0], 0.12, k[2] + 0.02], 0.008, {
      round: true,
    });
    b.strut('metal', t.metal, [0.08, 0.008, -0.07], [0.02, 0.008, 0.12], 0.008, { round: true });
    b.emit({ kind: 'mist', at: [0.035, 0.012, 0.08], count: 8, spread: 0.01 });
    b.disc('metal', WATER, 0.045, { at: [0.03, 0.003, 0.09], seg: 10, scale: [1.3, 1, 1] });
    tarp(b, t, [-0.13, 0, 0.08], 0.1, 0.4);
    barrel(b, t, [-0.05, 0, 0.11]);
    barrel(b, t, [-0.02, 0, 0.13]);
    workLamp(b, t, [0.16, 0, 0.03], 0.12);
    return;
  }
  // Finished: an atmospheric condenser tower with spinning condenser rings, a reservoir dome
  // and a low pivot sprinkler.
  const c: V3 = [-0.07, 0, -0.07];
  podium(b, t, c, 0.075, 8, 0.03);
  const H = tier >= 3 ? 0.4 : 0.34;
  b.cyl('body', t.hull, 0.024, 0.034, H, { at: [c[0], 0.03, c[2]], seg: 12 });
  b.box('body', t.accent, [0.008, H * 0.8, 0.004], { at: [c[0], 0.05, c[2] + 0.031] });
  const rings = tier >= 3 ? 4 : 3;
  for (let k = 0; k < rings; k++) {
    const y = 0.11 + k * ((H - 0.12) / rings);
    const rr = 0.062 - k * 0.006;
    b.part(
      [c[0], y, c[2]],
      { kind: 'spin', axis: 'y', speed: (k % 2 ? -1 : 1) * (0.7 + k * 0.3) },
      (r) => {
        r.torus('metal', t.hull, rr, 0.005, { seg: 24 });
        r.torus('lights', t.glow, rr, 0.0018, { at: [0, 0.005, 0], seg: 24 });
        for (let v = 0; v < 6; v++)
          r.box('metal', t.frameLight, [0.03, 0.022, 0.002], {
            at: polar(rr - 0.017, (v * Math.PI) / 3, -0.011),
            rot: [0, (v * Math.PI) / 3 + 0.5, 0],
          });
      },
    );
  }
  b.dome('body', t.frame, 0.03, { at: [c[0], 0.03 + H, c[2]], seg: 12 });
  beacon(b, [c[0], 0.065 + H, c[2]]);
  b.emit({
    kind: 'steam',
    at: [c[0], 0.07 + H, c[2]],
    size: 0.03,
    opacity: 0.3,
    rate: 0.2,
    rise: 0.25,
  });
  // Reservoir dome with a glowing water level.
  const r: V3 = [0.11, 0, -0.1];
  podium(b, t, r, 0.068, 8, 0.016);
  b.cyl('metal', WATER, 0.056, 0.056, 0.03, { at: [r[0], 0.016, r[2]], seg: 16 });
  b.band(t.glow, 0.0565, 0.004, [r[0], 0.04, r[2]], { mode: 'pulse', speed: 0.3 }, 16);
  b.dome('glass', '#cdeffd', 0.058, { at: [r[0], 0.016, r[2]], seg: 12, rings: 4 });
  b.strut('body', t.frame, [c[0] + 0.05, 0.02, c[2]], [r[0] - 0.05, 0.02, r[2]], 0.012, {
    round: true,
  });
  b.strip(t.glow, [c[0] + 0.05, 0.027, c[2]], [r[0] - 0.05, 0.027, r[2]], 0.003, {
    mode: 'pulse',
    speed: 1.1,
  });
  // Pivot sprinkler sweeping the front.
  const pv: V3 = [0.06, 0, 0.09];
  b.prism('body', t.hull, 6, 0.016, 0.07, { at: pv, rTop: 0.011 });
  b.sphere('lights', t.glow, 0.006, {
    at: [pv[0], 0.074, pv[2]],
    seg: 6,
    blink: { mode: 'pulse', speed: 0.7 },
  });
  b.part([pv[0], 0.065, pv[2]], { kind: 'spin', axis: 'y', speed: 0.35 }, (a) => {
    a.strut('body', t.hull, [0, 0, 0], [0.14, -0.012, 0], 0.008);
    a.strip(t.glow, [0, -0.005, 0], [0.14, -0.017, 0], 0.003);
    for (const x of [0.06, 0.12]) {
      a.prism('body', t.frame, 4, 0.006, 0.05, { at: [x, -0.065, 0] });
      a.emit({ kind: 'mist', at: [x, -0.02, 0] });
    }
  });
  if (tier < 3) return;
  // Level 3: a holo readout and a maintenance drone circling the condenser.
  b.holo(t.glow, 0.05, 0.03, { at: [r[0], 0.12, r[2] + 0.03] });
  b.part([c[0], 0.26, c[2]], { kind: 'spin', axis: 'y', speed: -0.8 }, (o) => {
    o.part([0.1, 0, 0], { kind: 'bob', axis: 'y', speed: 2, amp: 0.01 }, (d) => {
      d.capsule('body', t.hull, 0.01, 0.018, { rot: [Math.PI / 2, 0, 0] });
      d.sphere('lights', t.glow, 0.005, {
        at: [0, -0.008, 0.01],
        seg: 6,
        blink: { mode: 'blink', speed: 1.5 },
      });
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Hydroponics

function hydroponics(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    // A hoop tunnel under dirty film with a few plants and a weak grow lamp.
    const L = 0.3;
    const r = 0.08;
    b.box('body', t.dirt, [L + 0.03, 0.006, 2 * r + 0.02], { at: [0, 0, -0.02] });
    b.add(
      'glass',
      new CylinderGeometry(r, r, L, 12, 1, true, 0, Math.PI).rotateZ(Math.PI / 2),
      '#cfdcc2',
      { at: [0, 0.006, -0.02] },
    );
    for (let k = 0; k <= 5; k++)
      b.add(
        'body',
        new TorusGeometry(r + 0.001, 0.003, 4, 12, Math.PI).rotateY(Math.PI / 2),
        t.wornDark,
        {
          at: [-L / 2 + (k * L) / 5, 0.006, -0.02],
        },
      );
    for (const dz of [-0.035, 0.035]) {
      b.box('body', '#3b2f25', [L - 0.04, 0.014, 0.03], { at: [0, 0.006, -0.02 + dz] });
      for (let k = 0; k < 8; k++)
        b.sphere('body', shade(PLANT, b.range(0.6, 0.95)), b.range(0.007, 0.011), {
          at: [-L / 2 + 0.04 + k * 0.032, 0.026, -0.02 + dz + b.range(-0.005, 0.005)],
          seg: 6,
        });
    }
    b.box('lights', '#d58cf0', [L * 0.5, 0.003, 0.004], {
      at: [0, 0.07, -0.02],
      blink: { mode: 'flicker', speed: 0.3 },
    });
    b.add('body', new CircleGeometry(r, 10, 0, Math.PI).rotateY(Math.PI / 2), t.tarp, {
      at: [-L / 2 - 0.001, 0.006, -0.02],
    });
    barrel(b, t, [0.16, 0, 0.09]);
    barrel(b, t, [0.13, 0, 0.11]);
    crates(b, t, [-0.12, 0, 0.12], 2);
    b.strut('metal', t.metal, [0.15, 0.03, 0.09], [L / 2, 0.03, 0.0], 0.006, { round: true });
    return;
  }
  // Finished: a faceted greenhouse dome with tiered planters under pink grow lights, an airlock
  // module and nutrient tanks.
  const c: V3 = [-0.04, 0, 0.03];
  const R = 0.13;
  podium(b, t, c, R + 0.012, 8, 0.02);
  const y0 = 0.02;
  for (let k = 0; k < 3; k++) {
    const rr = R * (0.85 - k * 0.25);
    const y = y0 + k * 0.028;
    b.cyl('body', '#3b2f25', rr, rr, 0.016, { at: [c[0], y, c[2]], seg: 16 });
    b.cyl('body', t.frame, rr + 0.003, rr + 0.003, 0.012, {
      at: [c[0], y, c[2]],
      seg: 16,
      open: true,
    });
    const n = Math.round(rr * 90);
    for (let p = 0; p < n; p++) {
      const a = (p / n) * Math.PI * 2;
      b.sphere('body', shade(PLANT, b.range(0.75, 1.1)), 0.01, {
        at: [c[0] + Math.cos(a) * (rr - 0.012), y + 0.02, c[2] + Math.sin(a) * (rr - 0.012)],
        seg: 6,
      });
    }
    b.torus('lights', '#f0abfc', rr - 0.01, 0.002, {
      at: [c[0], y + 0.06 - k * 0.006, c[2]],
      seg: 24,
      blink: { mode: 'pulse', speed: 0.15, phase: k * 0.3 },
    });
  }
  b.cyl('glass', '#bdf5b0', 0.012, 0.012, 0.1, { at: [c[0], y0, c[2]], seg: 8 });
  b.cyl('lights', '#a3e635', 0.006, 0.006, 0.1, {
    at: [c[0], y0, c[2]],
    seg: 6,
    blink: { mode: 'pulse', speed: 0.3 },
  });
  b.dome('glass', '#d5f5e3', R, { at: [c[0], y0, c[2]], seg: 8, rings: 4, flat: true });
  for (let k = 0; k < 8; k++)
    b.add(
      'metal',
      new TorusGeometry(R + 0.001, 0.0022, 3, 10, Math.PI / 2).rotateY((k * Math.PI) / 4),
      t.hull,
      {
        at: [c[0], y0, c[2]],
      },
    );
  b.torus('metal', t.hull, R * 0.71, 0.0022, { at: [c[0], y0 + R * 0.7, c[2]], seg: 8 });
  fan(b, t, [c[0], y0 + R - 0.004, c[2]], 0.014, 4);
  b.emit({
    kind: 'steam',
    at: [c[0], y0 + R + 0.02, c[2]],
    size: 0.025,
    opacity: 0.3,
    rate: 0.3,
    rise: 0.2,
  });
  // Airlock tunnel and module.
  const m: V3 = [0.14, 0, 0.1];
  b.capsule('glass', '#cdeffd', 0.02, 0.05, { at: [0.08, 0.04, 0.07], rot: [0, 0, Math.PI / 2] });
  b.prism('body', t.hull, 6, 0.045, 0.06, { at: m, rot: [0, 0.3, 0] });
  b.prism('body', t.frame, 6, 0.048, 0.01, { at: [m[0], 0.06, m[2]], rot: [0, 0.3, 0] });
  b.add('lights', new CylinderGeometry(0.0452, 0.0452, 0.012, 6, 1, true), t.window, {
    at: [m[0], 0.034, m[2]],
    rot: [0, 0.3, 0],
  });
  b.box('body', t.accent, [0.03, 0.004, 0.03], { at: [m[0], 0.07, m[2]] });
  // Nutrient tanks.
  for (const [x, z] of [
    [0.15, -0.02],
    [0.12, -0.08],
  ] as const) {
    b.capsule('metal', shade(PLANT, 0.6), 0.02, 0.05, { at: [x, 0.045, z] });
    b.band('#a3e635', 0.0205, 0.025, [x, 0.03, z], { mode: 'pulse', speed: 0.4 }, 12);
    b.strut('body', t.frame, [x - 0.02, 0.02, z], [c[0] + R * 0.8, 0.02, c[2] - 0.03], 0.008, {
      round: true,
    });
  }
  if (tier < 3) return;
  // Level 3: a vertical farm tower with lit plant floors turning slowly.
  const v: V3 = [0.03, 0, -0.17];
  podium(b, t, v, 0.05, 6, 0.016);
  b.cyl('glass', '#cdeffd', 0.042, 0.042, 0.36, { at: [v[0], 0.016, v[2]], seg: 12, open: true });
  b.part([v[0], 0.016, v[2]], { kind: 'spin', axis: 'y', speed: 0.15 }, (f) => {
    for (let k = 0; k < 8; k++) {
      f.cyl('body', '#3b2f25', 0.034, 0.034, 0.008, { at: [0, 0.02 + k * 0.043, 0], seg: 10 });
      for (let p = 0; p < 6; p++)
        f.sphere('body', shade(PLANT, 0.8 + (p % 3) * 0.1), 0.009, {
          at: polar(0.024, (p * Math.PI) / 3 + k, 0.035 + k * 0.043),
          seg: 5,
        });
      f.disc('lights', '#f0abfc', 0.03, {
        at: [0, 0.058 + k * 0.043, 0],
        rot: [Math.PI, 0, 0],
        seg: 10,
        blink: { mode: 'pulse', speed: 0.15, phase: k / 8 },
      });
    }
  });
  b.prism('body', t.frame, 12, 0.046, 0.014, { at: [v[0], 0.376, v[2]] });
  spire(b, t, [v[0], 0.39, v[2]], 0.06);
}

// ---------------------------------------------------------------------------------------------
// Ore Extractor

function oreExtractor(b: ModelBuilder, { t, tier }: ModelCtx) {
  const ore = mix('#8d6e63', '#a0522d', 0.3);
  if (tier <= 1) {
    // A crude tripod drill with a pulley, a smoking generator and a hand-dug ore pile.
    const d: V3 = [-0.05, 0, -0.04];
    b.disc('body', t.dark, 0.035, { at: [d[0], 0.002, d[2]], seg: 10 });
    for (let k = 0; k < 3; k++) {
      const f = polar(0.1, (k * Math.PI * 2) / 3 + 0.3, 0);
      b.strut(
        'body',
        k === 1 ? t.rust : t.wornDark,
        [d[0] + f[0], 0, d[2] + f[2]],
        [d[0], 0.3, d[2]],
        0.009,
      );
    }
    b.part([d[0], 0.29, d[2]], { kind: 'spin', axis: 'x', speed: 3 }, (p) => {
      p.add('metal', new TorusGeometry(0.018, 0.004, 5, 14).rotateY(Math.PI / 2), t.metal);
      p.strut('metal', t.metal, [0, -0.018, 0], [0, 0.018, 0], 0.003);
    });
    b.part([d[0], 0, d[2]], { kind: 'bob', axis: 'y', speed: 1.8, amp: 0.025 }, (p) => {
      p.strut('metal', t.dark, [0, 0.06, 0], [0, 0.27, 0], 0.002);
      p.cyl('metal', t.rust, 0.014, 0.014, 0.05, { at: [0, 0.04, 0], seg: 8 });
      p.cone('metal', t.dark, 0.014, 0.03, { at: [0, 0.04, 0], rot: [Math.PI, 0, 0], seg: 8 });
    });
    b.emit({ kind: 'dust', at: [d[0], 0.01, d[2]], rate: 0.35, spread: 0.05, rise: 0.05 });
    const g: V3 = [0.12, 0, -0.1];
    b.box('body', t.rust, [0.07, 0.045, 0.05], { at: g });
    b.box('body', t.wornDark, [0.074, 0.006, 0.054], { at: [g[0], 0.045, g[2]] });
    b.strut('body', t.dark, [g[0] + 0.02, 0.05, g[2]], [g[0] + 0.02, 0.11, g[2] - 0.01], 0.008, {
      round: true,
    });
    b.emit({
      kind: 'smoke',
      at: [g[0] + 0.02, 0.115, g[2] - 0.01],
      size: 0.02,
      rise: 0.35,
      opacity: 0.45,
    });
    b.strut('body', t.dark, [g[0] - 0.035, 0.01, g[2]], [d[0] + 0.03, 0.01, d[2]], 0.004, {
      round: true,
    });
    for (let k = 0; k < 14; k++) {
      const a = b.range(0, Math.PI * 2);
      const rr = b.range(0, 0.05);
      b.rock('body', k % 3 ? ore : shade(ore, 0.7), b.range(0.012, 0.022), {
        at: [0.1 + Math.cos(a) * rr, (0.05 - rr) * 0.6 + 0.008, 0.1 + Math.sin(a) * rr * 0.7],
        flat: true,
      });
    }
    crates(b, t, [-0.14, 0, 0.1], 2);
    workLamp(b, t, [0.02, 0, 0.09], 0.13);
    return;
  }
  // Finished: a plasma bore gantry over a glowing borehole, an enclosed conveyor and an ore silo.
  const d: V3 = [-0.05, 0, -0.05];
  podium(b, t, d, 0.12, 8, 0.016);
  b.disc('body', t.dark, 0.04, { at: [d[0], 0.017, d[2]], seg: 16 });
  b.torus('lights', MOLTEN, 0.042, 0.004, {
    at: [d[0], 0.018, d[2]],
    seg: 20,
    blink: { mode: 'pulse', speed: 1.2 },
  });
  b.emit({ kind: 'sparks', at: [d[0], 0.02, d[2]], count: 14, rise: 0.08, spread: 0.04 });
  b.emit({ kind: 'dust', at: [d[0], 0.02, d[2]], rate: 0.3, spread: 0.05, rise: 0.06 });
  const GH = tier >= 3 ? 0.36 : 0.3;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      b.strut(
        'body',
        t.hull,
        [d[0] + sx * 0.09, 0.016, d[2] + sz * 0.07],
        [d[0] + sx * 0.03, GH, d[2] + sz * 0.05],
        0.016,
      );
  b.box('body', t.frame, [0.08, 0.03, 0.12], { at: [d[0], GH - 0.01, d[2]] });
  b.box('body', t.accent, [0.082, 0.008, 0.122], { at: [d[0], GH + 0.012, d[2]] });
  b.strip(t.glow, [d[0] - 0.04, GH, d[2] + 0.061], [d[0] + 0.04, GH, d[2] + 0.061], 0.003);
  beacon(b, [d[0], GH + 0.03, d[2]], 0.8);
  b.part([d[0], 0, d[2]], { kind: 'bob', axis: 'y', speed: 1.6, amp: 0.035 }, (p) => {
    p.cyl('metal', t.metal, 0.008, 0.008, GH - 0.14, { at: [0, 0.13, 0], seg: 8 });
    p.capsule('body', t.hull, 0.026, 0.05, { at: [0, 0.1, 0] });
    p.band(t.glow, 0.0265, 0.006, [0, 0.08, 0], { mode: 'pulse', speed: 1.6 }, 16);
    p.band(t.glow, 0.0265, 0.006, [0, 0.11, 0], { mode: 'pulse', speed: 1.6, phase: 0.5 }, 16);
    p.cone('metal', t.dark, 0.022, 0.04, { at: [0, 0.07, 0], rot: [Math.PI, 0, 0], seg: 10 });
  });
  // Enclosed conveyor to the silo.
  const s: V3 = [0.13, 0, 0.1];
  const c0: V3 = [d[0] + 0.05, 0.03, d[2] + 0.06];
  const c1: V3 = [s[0] - 0.03, 0.15, s[2] - 0.02];
  b.strut('body', t.frame, c0, c1, 0.026, { round: true });
  b.strip(t.glow, [c0[0], c0[1] + 0.015, c0[2]], [c1[0], c1[1] + 0.015, c1[2]], 0.003, {
    mode: 'blink',
    speed: 1.5,
  });
  for (const f of [0.35, 0.7])
    b.prism('body', t.frameLight, 4, 0.006, c0[1] + (c1[1] - c0[1]) * f, {
      at: [c0[0] + (c1[0] - c0[0]) * f, 0, c0[2] + (c1[2] - c0[2]) * f],
    });
  podium(b, t, s, 0.055, 6, 0.014);
  b.prism('body', t.hull, 6, 0.042, 0.15, { at: [s[0], 0.014, s[2]] });
  b.prism('body', t.frame, 6, 0.042, 0.03, { at: [s[0], 0.164, s[2]], rTop: 0.015 });
  for (let k = 0; k < 4; k++)
    b.band(
      k < 3 ? '#fbbf24' : t.dark,
      0.0425,
      0.02,
      [s[0], 0.03 + k * 0.032, s[2]],
      k < 3 ? { mode: 'pulse', speed: 0.3, phase: k * 0.1 } : undefined,
      6,
    );
  // Control pod with a window band.
  const cp: V3 = [0.12, 0, -0.12];
  b.capsule('body', t.hull, 0.03, 0.04, { at: [cp[0], 0.035, cp[2]], rot: [0, 0, Math.PI / 2] });
  b.add(
    'lights',
    new CylinderGeometry(0.0305, 0.0305, 0.03, 14, 1, true).rotateZ(Math.PI / 2),
    t.window,
    {
      at: [cp[0], 0.04, cp[2]],
    },
  );
  b.box('body', t.accent, [0.06, 0.004, 0.004], { at: [cp[0], 0.062, cp[2] + 0.028] });
  if (tier < 3) return;
  // Level 3: a survey drone circling the rig, scanning the ground.
  b.part([d[0], 0.24, d[2]], { kind: 'spin', axis: 'y', speed: 0.6 }, (o) => {
    o.part([0.16, 0, 0], { kind: 'bob', axis: 'y', speed: 1.4, amp: 0.015 }, (dr) => {
      dr.prism('body', t.hull, 6, 0.02, 0.012);
      dr.torus('metal', t.frame, 0.026, 0.003, { at: [0, 0.006, 0], seg: 16 });
      dr.sphere('lights', t.glow, 0.006, { at: [0, -0.002, 0], seg: 6 });
      dr.beam(t.glow, [0, -0.004, 0], [0.1, -1, 0], 0.22, 0.05);
    });
  });
  b.holo(t.glow, 0.05, 0.03, { at: [cp[0], 0.1, cp[2] + 0.04] });
}

// ---------------------------------------------------------------------------------------------
// Smelter

function smelter(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    // A patched-together kiln with a crooked chimney, a crucible and scrap.
    const k: V3 = [-0.03, 0, -0.04];
    for (let l = 0; l < 4; l++)
      b.box(
        'body',
        l % 2 ? t.wornDark : shade(t.rust, 0.8),
        [0.14 - l * 0.02, 0.032, 0.11 - l * 0.012],
        {
          at: [k[0], l * 0.032, k[2]],
          rot: [0, l * 0.06, 0],
        },
      );
    b.quad('lights', MOLTEN, 0.04, 0.03, {
      at: [k[0], 0.03, k[2] + 0.056],
      blink: { mode: 'pulse', speed: 0.9 },
    });
    b.beam('#ff9a4a', [k[0], 0.03, k[2] + 0.06], [0, -0.4, 1], 0.08, 0.04);
    let p: V3 = [k[0] + 0.03, 0.128, k[2] - 0.02];
    for (let s = 0; s < 4; s++) {
      const q: V3 = [p[0] + b.range(-0.008, 0.008), p[1] + 0.06, p[2] + b.range(-0.008, 0.008)];
      b.strut('body', s % 2 ? t.rust : t.wornDark, p, q, 0.026, { round: true });
      p = q;
    }
    b.emit({
      kind: 'smoke',
      at: [p[0], p[1] + 0.01, p[2]],
      size: 0.04,
      rise: 0.7,
      opacity: 0.6,
      color: '#3a3633',
    });
    const cr: V3 = [0.09, 0, 0.08];
    legs(b, cr, 0.025, 0.02, 0.04, t.wornDark, 0.005);
    b.cyl('metal', t.dark, 0.026, 0.02, 0.035, { at: [cr[0], 0.04, cr[2]], seg: 12 });
    b.disc('lights', '#ffb347', 0.022, {
      at: [cr[0], 0.074, cr[2]],
      blink: { mode: 'pulse', speed: 1.1 },
    });
    b.emit({
      kind: 'sparks',
      at: [cr[0], 0.078, cr[2]],
      count: 14,
      rate: 0.7,
      rise: 0.12,
      spread: 0.04,
    });
    b.emit({ kind: 'sparks', at: [k[0], 0.03, k[2] + 0.06], count: 10 });
    for (let s = 0; s < 10; s++)
      b.rock('metal', s % 2 ? t.metal : t.rust, b.range(0.01, 0.02), {
        at: [0.13 + b.range(-0.04, 0.04), 0.008, -0.1 + b.range(-0.03, 0.03)],
        flat: true,
        scale: [1.4, 0.5, 1],
      });
    barrel(b, t, [-0.15, 0, 0.09]);
    workLamp(b, t, [-0.14, 0, -0.12], 0.12);
    return;
  }
  // Finished: an arc foundry hall with glowing slits, an induction furnace with hot coils,
  // slender exhaust stacks and a molten pour.
  const h: V3 = [0.03, 0, -0.04];
  const hall = { rot: [0, Math.PI / 4, 0] as V3, scale: [1.25, 1, 0.85] as V3 };
  b.prism('body', t.frame, 4, 0.13, 0.016, { at: h, ...hall });
  b.prism('body', t.hull, 4, 0.115, 0.1, { at: [h[0], 0.016, h[2]], rTop: 0.1, ...hall });
  b.prism('body', t.frame, 4, 0.102, 0.014, { at: [h[0], 0.116, h[2]], rTop: 0.085, ...hall });
  for (let k = 0; k < 6; k++) {
    const x = h[0] - 0.08 + k * 0.032;
    b.strip(MOLTEN, [x, 0.04, h[2] + 0.071], [x, 0.09, h[2] + 0.066], 0.006, {
      mode: 'pulse',
      speed: 0.5 + k * 0.07,
      phase: k / 6,
    });
    b.box('metal', t.frameLight, [0.004, 0.02, 0.06], { at: [x, 0.13, h[2]] });
  }
  b.box('body', t.accent, [0.17, 0.008, 0.004], { at: [h[0], 0.1, h[2] + 0.069] });
  // Induction furnace.
  const f: V3 = [-0.12, 0, 0.07];
  podium(b, t, f, 0.06, 8, 0.016);
  b.cyl('body', t.hull, 0.04, 0.046, 0.16, { at: [f[0], 0.016, f[2]], seg: 16 });
  for (let k = 0; k < 4; k++)
    b.torus('lights', k % 2 ? '#ffb347' : MOLTEN, 0.047 - k * 0.0015, 0.004, {
      at: [f[0], 0.04 + k * 0.032, f[2]],
      seg: 20,
      blink: { mode: 'pulse', speed: 0.4, phase: k * 0.15 },
    });
  b.dome('body', t.frame, 0.042, { at: [f[0], 0.176, f[2]], seg: 16 });
  b.strut('body', t.frame, [f[0], 0.2, f[2]], [h[0] - 0.1, 0.1, h[2] + 0.02], 0.016, {
    round: true,
  });
  // Pour channel into a crucible.
  const cr: V3 = [-0.03, 0, 0.13];
  b.strut('body', t.dark, [f[0] + 0.03, 0.03, f[2] + 0.03], [cr[0] - 0.02, 0.03, cr[2]], 0.016);
  b.strip(MOLTEN, [f[0] + 0.03, 0.039, f[2] + 0.03], [cr[0] - 0.02, 0.039, cr[2]], 0.007, {
    mode: 'pulse',
    speed: 0.8,
  });
  b.cyl('metal', t.dark, 0.028, 0.022, 0.04, { at: cr, seg: 14 });
  b.disc('lights', '#ffb347', 0.024, {
    at: [cr[0], 0.038, cr[2]],
    blink: { mode: 'pulse', speed: 1.1 },
  });
  b.emit({ kind: 'sparks', at: [f[0] + 0.03, 0.04, f[2] + 0.035] });
  b.emit({
    kind: 'sparks',
    at: [cr[0], 0.045, cr[2]],
    count: 12,
    rate: 0.7,
    rise: 0.12,
    spread: 0.04,
  });
  // Exhaust stacks with glow rings.
  for (const [x, z, sh] of [
    [0.12, -0.13, tier >= 3 ? 0.5 : 0.42],
    [0.05, -0.15, tier >= 3 ? 0.42 : 0.35],
  ] as const) {
    podium(b, t, [x, 0, z], 0.034, 8, 0.014);
    b.cyl('body', t.hull, 0.018, 0.026, sh, { at: [x, 0.014, z], seg: 14 });
    b.cyl('body', t.accent, 0.0222, 0.0232, 0.02, { at: [x, 0.014 + sh * 0.45, z], seg: 14 });
    b.band(t.glow, 0.0187, 0.006, [x, sh - 0.01, z], { mode: 'pulse', speed: 0.5 }, 14);
    b.torus('metal', t.frame, 0.019, 0.004, { at: [x, sh + 0.014, z], seg: 14 });
    beacon(b, [x, sh + 0.03, z], 0.55);
    b.emit({
      kind: 'smoke',
      at: [x, sh + 0.02, z],
      size: 0.03,
      opacity: 0.4,
      color: '#6b6763',
      color2: '#bdb8b0',
    });
  }
  if (tier < 3) return;
  // Level 3: a plasma coil tower crackling at the top.
  const pc: V3 = [0.15, 0, 0.1];
  podium(b, t, pc, 0.04, 6, 0.014);
  b.prism('body', t.frame, 6, 0.012, 0.24, { at: [pc[0], 0.014, pc[2]] });
  for (let k = 0; k < 7; k++)
    b.torus('metal', k % 2 ? t.hull : t.metal, 0.028 - k * 0.002, 0.005, {
      at: [pc[0], 0.04 + k * 0.028, pc[2]],
      seg: 16,
    });
  b.sphere('lights', t.glow, 0.016, {
    at: [pc[0], 0.27, pc[2]],
    seg: 10,
    blink: { mode: 'flicker', speed: 1 },
  });
  let a: V3 = [pc[0], 0.27, pc[2]];
  for (let k = 0; k < 4; k++) {
    const q: V3 = [
      a[0] + b.range(-0.03, 0.03),
      a[1] + b.range(-0.02, 0.03),
      a[2] + b.range(-0.03, 0.03),
    ];
    b.strip(t.glow, a, q, 0.0025, { mode: 'flicker', speed: 1.5 + k * 0.3 });
    a = q;
  }
}

// ---------------------------------------------------------------------------------------------
// Drill Yard

function drillYard(b: ModelBuilder, { t, tier }: ModelCtx) {
  if (tier <= 1) {
    // A dirt yard with scrap barricades, barrels, a tent, a painted target and a lookout.
    b.box('body', t.dirt, [0.38, 0.004, 0.32]);
    for (let k = 0; k < 5; k++)
      b.box('body', k % 2 ? t.worn : t.rust, [b.range(0.05, 0.08), b.range(0.02, 0.035), 0.012], {
        at: [-0.12 + k * 0.05, 0.004, 0.05 + b.range(-0.04, 0.04)],
        rot: [0, b.range(-0.5, 0.5), b.range(-0.1, 0.1)],
      });
    for (const [x, z] of [
      [0.12, 0.1],
      [0.14, 0.12],
      [0.1, 0.13],
    ] as const)
      barrel(b, t, [x, 0.004, z]);
    b.add('body', new CylinderGeometry(0.055, 0.055, 0.12, 3, 1).rotateZ(Math.PI / 2), t.tarp, {
      at: [-0.1, 0.03, -0.09],
      rot: [0, 0.2, 0],
      flat: true,
    });
    for (const s of [-1, 1])
      b.strut(
        'body',
        t.wornDark,
        [0.1 + s * 0.02, 0.004, -0.12],
        [0.1 + s * 0.02, 0.06, -0.12],
        0.004,
      );
    b.disc('body', '#e8e4da', 0.024, {
      at: [0.1, 0.05, -0.118],
      rot: [Math.PI / 2, 0, 0],
      seg: 14,
    });
    b.disc('body', '#b33a2f', 0.014, {
      at: [0.1, 0.05, -0.117],
      rot: [Math.PI / 2, 0, 0],
      seg: 14,
    });
    b.disc('body', '#e8e4da', 0.006, {
      at: [0.1, 0.05, -0.1165],
      rot: [Math.PI / 2, 0, 0],
      seg: 10,
    });
    const lk: V3 = [0.15, 0.004, -0.02];
    legs(b, lk, 0.025, 0.02, 0.12, t.wornDark, 0.006);
    b.box('body', t.worn, [0.055, 0.008, 0.055], { at: [lk[0], 0.124, lk[2]] });
    b.box('body', t.tarp, [0.055, 0.02, 0.004], { at: [lk[0], 0.132, lk[2] + 0.026] });
    workLamp(b, t, [lk[0] + 0.02, 0.132, lk[2] - 0.02], 0.05);
    crates(b, t, [-0.15, 0.004, 0.12], 3);
    return;
  }
  // Finished: a hex training arena with holo targets, obstacle blocks, an armory pod and a
  // sentry pylon with a sweeping sensor.
  podium(b, t, [0, 0, 0], 0.2, 6, 0.012);
  b.prism('body', t.frameLight, 6, 0.17, 0.002, { at: [0, 0.012, 0] });
  b.torus('lights', t.glow, 0.17, 0.003, { at: [0, 0.015, 0], seg: 6, rot: [0, Math.PI / 6, 0] });
  b.strip(t.glow, [-0.14, 0.015, 0], [0.14, 0.015, 0], 0.003);
  for (const [x, z, w, h] of [
    [-0.08, 0.06, 0.05, 0.03],
    [-0.02, 0.09, 0.035, 0.05],
    [0.05, 0.05, 0.05, 0.025],
    [-0.1, -0.02, 0.03, 0.045],
  ] as const) {
    b.prism('body', t.hull, 4, w * 0.7, h, {
      at: [x, 0.014, z],
      rot: [0, Math.PI / 4 + x, 0],
      rTop: w * 0.6,
    });
    b.box('body', t.accent, [w * 0.8, 0.004, w * 0.8], {
      at: [x, 0.014 + h * 0.6, z],
      rot: [0, x, 0],
    });
  }
  for (let k = 0; k < 3; k++) {
    const x = -0.06 + k * 0.06;
    b.prism('body', t.frame, 4, 0.012, 0.008, { at: [x, 0.014, -0.12] });
    b.holo('#ff6b5a', 0.035, 0.05, { at: [x, 0.05, -0.12] });
    b.sphere('lights', '#ff6b5a', 0.004, {
      at: [x, 0.05, -0.119],
      seg: 6,
      blink: { mode: 'blink', speed: 0.7, phase: k / 3 },
    });
  }
  // Armory pod.
  const ar: V3 = [0.13, 0, 0.09];
  b.capsule('body', t.hull, 0.03, 0.06, { at: [ar[0], 0.035, ar[2]], rot: [0, 0.5, Math.PI / 2] });
  b.add(
    'lights',
    new CylinderGeometry(0.0305, 0.0305, 0.05, 14, 1, true).rotateZ(Math.PI / 2),
    t.window,
    {
      at: [ar[0], 0.04, ar[2]],
      rot: [0, 0.5, 0],
    },
  );
  // Sentry pylon.
  const sp: V3 = [0.15, 0, -0.08];
  const sh = tier >= 3 ? 0.28 : 0.22;
  b.prism('body', t.frame, 6, 0.03, 0.02, { at: sp });
  b.prism('body', t.hull, 4, 0.016, sh - 0.02, { at: [sp[0], 0.02, sp[2]], rTop: 0.01 });
  b.box('body', t.accent, [0.004, sh * 0.5, 0.012], { at: [sp[0] + 0.012, 0.04, sp[2]] });
  b.part(
    [sp[0], sh, sp[2]],
    { kind: 'swing', axis: 'y', speed: 0.4, amp: 1.3 },
    (s) => {
      s.prism('body', t.frame, 6, 0.02, 0.016);
      s.sphere('lights', t.glow, 0.008, { at: [0, 0.008, 0.018], seg: 8 });
      s.beam(t.glow, [0, 0.008, 0.02], [0, -0.6, 1], 0.3, 0.05);
    },
    { rot: [0, Math.PI * 0.8, 0] },
  );
  beacon(b, [sp[0], sh + 0.025, sp[2]], 0.6);
  if (tier < 3) return;
  // Level 3: a target drone flying a circuit and a holo scoreboard.
  b.part([0, 0.16, 0], { kind: 'spin', axis: 'y', speed: 0.9 }, (o) => {
    o.part([0.12, 0, 0], { kind: 'bob', axis: 'y', speed: 2.3, amp: 0.03 }, (d) => {
      d.sphere('body', t.hull, 0.012, { seg: 10 });
      d.torus('metal', t.frame, 0.016, 0.002, { seg: 14 });
      d.sphere('lights', '#ff3b30', 0.005, {
        at: [0, 0.012, 0],
        seg: 6,
        blink: { mode: 'blink', speed: 2 },
      });
    });
  });
  b.holo(t.glow, 0.08, 0.04, { at: [-0.13, 0.08, -0.06], rot: [0, 0.9, 0] });
}

/**
 * Stand-in for buildings that don't have their own model yet (city buildings; former upgrades,
 * drawn by upgrades.ts on the globe): an octagonal prefab module with a glass band, a glow
 * ring and the building's color as a marker. Replaced in the city / district model rework
 * (docs/city-rework.md).
 */
function module(color: string) {
  return (b: ModelBuilder, { t, tier }: ModelCtx) => {
    const h = 0.08 + 0.03 * tier;
    b.cyl('body', t.hull, 0.13, 0.15, h, { at: [0, h / 2, 0], seg: 8 });
    b.cyl('glass', t.window, 0.132, 0.132, 0.02, { at: [0, h * 0.7, 0], seg: 8 });
    b.cyl('metal', t.frame, 0.09, 0.11, 0.03, { at: [0, h + 0.015, 0], seg: 8 });
    b.torus('lights', t.glow, 0.15, 0.004, {
      at: [0, 0.012, 0],
      rot: [Math.PI / 2, 0, 0],
      seg: 24,
      blink: { mode: 'pulse', speed: 0.6 },
    });
    b.box('lights', color, [0.05, 0.012, 0.004], { at: [0, h * 0.4, 0.146] });
    b.sphere('lights', BEACON, 0.006, {
      at: [0, h + 0.04, 0],
      seg: 6,
      blink: { mode: 'blink', speed: 1.3 },
    });
  };
}

type BuildingModel = (b: ModelBuilder, ctx: ModelCtx) => void;

/** Model per building type; a new building won't compile without one. */
const BUILDING_MODELS: Record<BuildingId, BuildingModel> = {
  housingBlock,
  solarArray,
  irrigation,
  hydroponics,
  oreExtractor,
  smelter,
  drillYard,
  perimeterWall: module('#94a3b8'),
  defenseTurret: module('#f97316'),
  fusionCell: module('#38bdf8'),
  cropDrones: module('#a3e635'),
  autoHaulers: module('#facc15'),
  holoTraining: module('#22d3ee'),
  habStack: module('#e2e8f0'),
  fabricator: module('#f59e0b'),
  powerCore: module('#38bdf8'),
  medBay: module('#f43f5e'),
  trainingHall: module('#ef4444'),
  shieldPylon: module('#818cf8'),
};

const cache = new Map<string, ModelSpec>();

/** A building at its district's `level`, in the palette's colors (built once, then cached). */
export function buildingModel(id: BuildingId, level: number, palette: ModelPalette): ModelSpec {
  const key = `${id}:${level}:${paletteKey(palette)}`;
  let spec = cache.get(key);
  if (!spec) {
    const b = new ModelBuilder(101 + id.length * 13);
    BUILDING_MODELS[id](b, { t: tones(palette), tier: level });
    spec = b.build();
    cache.set(key, spec);
  }
  return spec;
}
