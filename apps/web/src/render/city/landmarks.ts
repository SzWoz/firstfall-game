/**
 * City buildings as landmarks: one model per city `BuildingId`, three tiers by city level
 * (`landmarkTier`): 1 the landed early-colony version, 2 the finished building, 3 with extras
 * (drones, holograms, rings). A landmark stands on a lot with its neighbors cleared: base on
 * y = 0, footprint within `LANDMARK_HALF`, front towards +z. Visual only.
 */
import type { BuildingId } from '@firstfall/sim/types';
import { BUILDINGS } from '@firstfall/sim/data/buildings';
import { mix, type Anim, type EmitterSpec, type ModelBuilder, type V3 } from '../models/kit';
import type { Tones } from '../models/palette';
import { PLANT, beacon } from './filler';

export const LANDMARK_HALF = 0.26;

export interface LandmarkCtx {
  t: Tones;
  tier: number;
  part: (at: V3, anim: Anim, build: (b: ModelBuilder) => void) => void;
  emit: (e: EmitterSpec) => void;
}

/** Landmark tier of a city level (1, 2-3, 4-5). */
export function landmarkTier(level: number): number {
  return level <= 1 ? 1 : level <= 3 ? 2 : 3;
}

/** Where in the city a building prefers to stand: 0 the core, 1 the edge. */
export const LANDMARK_RING: Partial<Record<BuildingId, number>> = {
  powerCore: 0.15,
  medBay: 0.35,
  habStack: 0.45,
  shieldPylon: 0.25,
  trainingHall: 0.75,
  fabricator: 0.9,
};

export type Landmark = (b: ModelBuilder, c: LandmarkCtx) => void;

/** A low cast pad with a lit edge, the landmark's ground floor. */
export function pad(b: ModelBuilder, t: Tones, r: number, sides = 8, lit = true) {
  b.prism('body', t.frame, sides, r, 0.018);
  b.prism('body', mix(t.frame, t.hull, 0.2), sides, r * 0.94, 0.003, { at: [0, 0.018, 0] });
  if (lit)
    b.cyl('lights', t.glow, r + 0.001, r + 0.001, 0.004, {
      at: [0, 0.011, 0],
      seg: sides,
      open: true,
    });
}

/** Lit floor bands around a prism. */
export function bands(
  b: ModelBuilder,
  t: Tones,
  sides: number,
  r: number,
  y0: number,
  y1: number,
  step: number,
) {
  for (let y = y0 + step * 0.4; y < y1; y += step)
    b.cyl('lights', t.window, r + 0.0015, r + 0.0015, step * 0.3, {
      at: [0, y, 0],
      seg: sides,
      open: true,
    });
}

/** The building's own color as a lit marker band on the front. */
export function marker(b: ModelBuilder, id: BuildingId, at: V3, w = 0.06) {
  b.box('lights', BUILDINGS[id].color, [w, 0.012, 0.004], {
    at,
    blink: { mode: 'pulse', speed: 0.4 },
  });
}

/** A small hovering drone (body, rotor ring, light). */
export function drone(p: ModelBuilder, t: Tones, color: string) {
  p.sphere('body', t.hull, 0.012, { scale: [1.4, 0.6, 1.4], seg: 8 });
  p.torus('metal', t.frame, 0.02, 0.0025, { seg: 12 });
  p.sphere('lights', color, 0.004, {
    at: [0, -0.007, 0],
    seg: 6,
    blink: { mode: 'blink', speed: 1.2 },
  });
}

// ---------------------------------------------------------------------------------------------

const habStack: Landmark = (b, { t, tier, part }) => {
  const id: BuildingId = 'habStack';
  pad(b, t, 0.25, 8, tier > 1);
  if (tier === 1) {
    // Three stacked hab rings around a lift core, linked by pressure tubes.
    b.cyl('metal', t.frame, 0.02, 0.025, 0.24, { at: [0, 0.018, 0], seg: 8 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const x = Math.cos(a) * 0.13;
      const z = Math.sin(a) * 0.13;
      for (let k = 0; k < 2 + (i % 2); k++) {
        const y = 0.018 + k * 0.065;
        b.prism('body', k % 2 ? t.hullShade : t.hull, 8, 0.07, 0.058, { at: [x, y, z] });
        b.cyl('lights', t.window, 0.0715, 0.0715, 0.012, {
          at: [x, y + 0.03, z],
          seg: 8,
          open: true,
        });
      }
      b.capsule('glass', t.window, 0.012, 0.07, {
        at: [x * 0.5, 0.09, z * 0.5],
        rot: [0, -a, Math.PI / 2],
      });
    }
    marker(b, id, [0, 0.2, 0.03]);
    beacon(b, [0, 0.27, 0]);
    return;
  }
  // Twin residential towers with glass bridges and roof gardens.
  const h = tier === 2 ? 0.45 : 0.62;
  for (const sx of [-1, 1]) {
    const x = sx * 0.1;
    const hh = sx < 0 ? h : h * 0.82;
    b.prism('body', t.hull, 8, 0.09, hh, { at: [x, 0.018, 0], rTop: 0.08 });
    bands(b, t, 8, 0.085, 0.04, hh, 0.028);
    b.strut('body', t.accent, [x, 0.04, 0.088], [x, hh, 0.078], 0.014);
    b.prism('metal', t.frameLight, 8, 0.082, 0.014, { at: [x, hh + 0.018, 0] });
    b.dome('body', mix(PLANT, '#7bbf4f', 0.3), 0.06, {
      at: [x, hh + 0.032, 0],
      seg: 10,
      rings: 3,
      scale: [1, 0.35, 1],
    });
    b.dome('glass', t.window, 0.07, { at: [x, hh + 0.032, 0], seg: 10, rings: 4, flat: true });
    beacon(b, [x, hh + 0.11, 0]);
  }
  for (const y of [0.16, 0.3, h * 0.72]) {
    b.box('glass', t.window, [0.06, 0.03, 0.05], { at: [0, y, 0] });
    b.box('lights', t.glow, [0.06, 0.003, 0.052], { at: [0, y, 0] });
  }
  marker(b, id, [-0.1, 0.06, 0.092]);
  if (tier === 3) {
    // A slow garden ring hovering around the taller tower.
    part([-0.1, h * 0.55, 0], { kind: 'spin', axis: 'y', speed: 0.15 }, (p) => {
      p.torus('metal', t.frameLight, 0.15, 0.006, { seg: 36 });
      p.torus('body', mix(PLANT, '#8fc25a', 0.4), 0.15, 0.009, {
        at: [0, 0.008, 0],
        seg: 36,
        scale: [1, 0.4, 1],
      });
      for (let i = 0; i < 6; i++)
        p.sphere('lights', t.glow, 0.005, {
          at: [Math.cos(i) * 0.15, -0.004, Math.sin(i) * 0.15],
          seg: 6,
          blink: { mode: 'pulse', speed: 0.5, phase: i / 6 },
        });
    });
  }
};

const fabricator: Landmark = (b, { t, tier, part, emit }) => {
  const id: BuildingId = 'fabricator';
  pad(b, t, 0.26, 4, tier > 1);
  const hallH = tier === 1 ? 0.09 : 0.13;
  // Long print hall with a sawtooth glazed roof.
  b.bbox('body', t.hull, [0.34, hallH, 0.2], 0.01, { at: [0, 0.018, -0.02] });
  b.box('body', t.accent, [0.342, 0.016, 0.202], { at: [0, 0.018 + hallH * 0.55, -0.02] });
  const teeth = 5;
  for (let i = 0; i < teeth; i++) {
    const x = -0.15 + (i + 0.5) * (0.3 / teeth);
    b.plate(
      'body',
      t.frameLight,
      [
        [-0.03, 0],
        [0.03, 0],
        [0.03, 0.04],
      ],
      0.19,
      { at: [x, 0.018 + hallH, -0.02] },
    );
    b.quad('glass', t.window, 0.06, 0.04, {
      at: [x + 0.03 - 0.001, 0.018 + hallH + 0.02, -0.02],
      rot: [0, Math.PI / 2, 0],
      scale: [3.1, 1, 1],
    });
    b.quad('lights', t.window, 0.05, 0.03, {
      at: [x + 0.029, 0.018 + hallH + 0.018, -0.02],
      rot: [0, Math.PI / 2, 0],
      scale: [3, 1, 1],
    });
  }
  // Loading bay with a lit door and a print gantry moving over the yard.
  b.quad('lights', '#ffb02e', 0.08, 0.05, {
    at: [0.05, 0.05, 0.081],
    blink: { mode: 'pulse', speed: 0.3 },
  });
  b.box('body', t.frame, [0.3, 0.004, 0.08], { at: [0, 0.018, 0.14] });
  for (const sx of [-1, 1])
    b.strut('metal', t.frame, [sx * 0.14, 0.018, 0.17], [sx * 0.14, 0.14, 0.17], 0.01);
  b.strut('metal', t.frame, [-0.14, 0.14, 0.17], [0.14, 0.14, 0.17], 0.012);
  part([0, 0.135, 0.17], { kind: 'bob', axis: 'x', speed: 0.5, amp: 0.1 }, (p) => {
    p.box('metal', t.accent, [0.04, 0.02, 0.03]);
    p.strut('metal', t.metal, [0, 0, 0], [0, -0.07, 0], 0.005);
    p.cone('lights', '#ff9b3d', 0.008, 0.014, {
      at: [0, -0.085, 0],
      rot: [Math.PI, 0, 0],
      seg: 8,
      blink: { mode: 'flicker', speed: 2 },
    });
  });
  emit({
    kind: 'sparks',
    at: [0, 0.05, 0.17],
    count: 10,
    rate: 1.2,
    rise: 0.04,
    size: 0.008,
    spread: 0.03,
  });
  // Intake stacks.
  const stacks = tier === 1 ? 1 : 2;
  for (let i = 0; i < stacks; i++) {
    const x = -0.12 + i * 0.07;
    const h = 0.22 + tier * 0.04;
    b.cyl('metal', t.frameLight, 0.022, 0.028, h, { at: [x, 0.018, -0.1], seg: 10 });
    b.cyl('lights', t.glow, 0.0225, 0.0225, 0.006, { at: [x, h * 0.7, -0.1], seg: 10, open: true });
    beacon(b, [x, 0.018 + h + 0.006, -0.1]);
    emit({
      kind: 'steam',
      at: [x, 0.018 + h, -0.1],
      count: 14,
      rate: 0.35,
      rise: 0.25,
      size: 0.03,
      grow: 2.5,
    });
  }
  marker(b, id, [-0.08, 0.018 + hallH * 0.3, 0.081]);
  if (tier === 3)
    part([0, 0.34, 0], { kind: 'spin', axis: 'y', speed: 0.6 }, (p) => {
      p.group({ at: [0.12, 0, 0] }, (q) => drone(q, t, '#ffb02e'));
      p.group({ at: [-0.12, 0.03, 0] }, (q) => drone(q, t, '#ffb02e'));
    });
};

const trainingHall: Landmark = (b, { t, tier, part }) => {
  const id: BuildingId = 'trainingHall';
  const red = BUILDINGS[id].color;
  pad(b, t, 0.25, 6, tier > 1);
  // Armored drill hall: a faceted wedge with red markings.
  const h = tier === 1 ? 0.08 : 0.12;
  b.plate(
    'body',
    t.hullShade,
    [
      [-0.16, 0],
      [0.16, 0],
      [0.13, h],
      [-0.13, h],
    ],
    0.18,
    { at: [0, 0.018, -0.04] },
  );
  b.box('body', t.frame, [0.27, 0.014, 0.16], { at: [0, 0.018 + h, -0.04] });
  b.box('lights', red, [0.25, 0.006, 0.003], {
    at: [0, 0.018 + h * 0.6, 0.052],
    blink: { mode: 'pulse', speed: 0.5 },
  });
  for (let i = 0; i < 3; i++)
    b.quad('lights', t.window, 0.04, 0.02, { at: [-0.08 + i * 0.08, 0.018 + h * 0.3, 0.051] });
  // Firing range lane with holo targets.
  b.box('body', t.frame, [0.06, 0.004, 0.2], { at: [0.17, 0.018, 0.02] });
  for (let i = 0; i < 3; i++)
    b.holo(red, 0.03, 0.04, { at: [0.17, 0.05, -0.06 + i * 0.012], rot: [0, 0, 0] });
  b.box('lights', red, [0.002, 0.002, 0.2], { at: [0.14, 0.022, 0.02] });
  b.box('lights', red, [0.002, 0.002, 0.2], { at: [0.2, 0.022, 0.02] });
  // Banner mast with a holo emblem.
  b.cyl('metal', t.metal, 0.004, 0.005, 0.24, { at: [-0.18, 0.018, 0.1], seg: 6 });
  part([-0.18, 0.22, 0.1], { kind: 'spin', axis: 'y', speed: 0.8 }, (p) => {
    p.holo(red, 0.05, 0.05);
  });
  marker(b, id, [0, 0.05, 0.051]);
  if (tier >= 2) {
    // Watch tower with a sweeping searchlight.
    b.prism('body', t.hull, 6, 0.03, 0.26, { at: [0.15, 0.018, -0.12], rTop: 0.022 });
    b.prism('glass', t.window, 6, 0.04, 0.03, { at: [0.15, 0.278, -0.12] });
    beacon(b, [0.15, 0.32, -0.12]);
    part([0.15, 0.29, -0.12], { kind: 'swing', axis: 'y', speed: 0.4, amp: 1.2 }, (p) => {
      p.cyl('metal', t.frame, 0.01, 0.012, 0.02, { rot: [Math.PI / 2, 0, 0], seg: 8 });
      p.beam('#fff3c4', [0, 0, 0.02], [0, -0.5, 1], 0.4, 0.06);
    });
  }
  if (tier === 3)
    part([0, 0.32, 0], { kind: 'spin', axis: 'y', speed: 0.5 }, (p) => {
      p.group({ at: [0.15, 0, 0] }, (q) => drone(q, t, red));
    });
};

const powerCore: Landmark = (b, { t, tier, part, emit }) => {
  const id: BuildingId = 'powerCore';
  const blue = BUILDINGS[id].color;
  pad(b, t, 0.26, 12);
  // Shielded reactor drum with a glowing core seen through a glass band.
  const h = tier === 1 ? 0.12 : 0.18;
  b.cyl('body', t.hull, 0.12, 0.14, h, { at: [0, 0.018, 0], seg: 12 });
  b.cyl('glass', '#aee9ff', 0.121, 0.121, 0.04, {
    at: [0, 0.018 + h * 0.45, 0],
    seg: 12,
    open: true,
  });
  b.cyl('lights', blue, 0.08, 0.08, 0.04, {
    at: [0, 0.018 + h * 0.45, 0],
    seg: 12,
    blink: { mode: 'pulse', speed: 0.7 },
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.box('metal', t.frame, [0.02, h, 0.03], {
      at: [Math.cos(a) * 0.135, 0.018, Math.sin(a) * 0.135],
      rot: [0, -a, 0],
    });
  }
  b.dome('metal', t.frameLight, 0.1, {
    at: [0, 0.018 + h, 0],
    seg: 12,
    rings: 4,
    flat: true,
    scale: [1, 0.5, 1],
  });
  // Energy rings spinning above the dome.
  part([0, 0.018 + h + 0.1, 0], { kind: 'spin', axis: 'y', speed: 1.4 }, (p) => {
    p.torus('lights', blue, 0.07, 0.005, {
      rot: [0.3, 0, 0],
      seg: 30,
      blink: { mode: 'pulse', speed: 1.1 },
    });
    p.torus('lights', t.glow, 0.05, 0.004, {
      rot: [-0.5, 0, 0.4],
      seg: 24,
      blink: { mode: 'pulse', speed: 0.9 },
    });
    p.sphere('lights', '#e8fbff', 0.02, { seg: 10, blink: { mode: 'pulse', speed: 1.6 } });
  });
  // Coolant towers.
  for (const sx of tier === 1 ? [1] : [-1, 1]) {
    const x = sx * 0.19;
    b.cyl('body', t.hullShade, 0.035, 0.05, 0.16, { at: [x, 0.018, 0.12], seg: 14 });
    b.torus('lights', blue, 0.036, 0.003, { at: [x, 0.15, 0.12], seg: 14 });
    emit({
      kind: 'steam',
      at: [x, 0.18, 0.12],
      count: 16,
      rate: 0.3,
      rise: 0.3,
      size: 0.04,
      grow: 2.5,
    });
  }
  marker(b, id, [0, 0.04, 0.14]);
  if (tier === 3)
    part([0, 0.03, 0], { kind: 'spin', axis: 'y', speed: -0.3 }, (p) => {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        p.sphere('lights', blue, 0.006, {
          at: [Math.cos(a) * 0.24, 0, Math.sin(a) * 0.24],
          seg: 6,
          blink: { mode: 'blink', speed: 0.8, phase: i / 12 },
        });
      }
    });
};

const medBay: Landmark = (b, { t, tier, part }) => {
  const id: BuildingId = 'medBay';
  const rose = BUILDINGS[id].color;
  pad(b, t, 0.25, 10, tier > 1);
  const white = mix(t.hull, '#ffffff', 0.5);
  // Rounded clinic wings around a glass atrium.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const x = Math.cos(a) * 0.12;
    const z = Math.sin(a) * 0.12;
    b.capsule('body', white, 0.05, 0.1, {
      at: [x, 0.07, z],
      rot: [Math.PI / 2, 0, a + Math.PI / 2],
      scale: [1, 1, 0.9],
    });
    b.cyl('lights', t.window, 0.0505, 0.0505, 0.014, {
      at: [x, 0.06, z],
      seg: 14,
      open: true,
      scale: [1, 1, 1],
    });
  }
  b.cyl('body', white, 0.08, 0.09, 0.1, { at: [0, 0.018, 0], seg: 16 });
  b.dome('glass', '#d8f6ff', 0.085, { at: [0, 0.118, 0], seg: 14, rings: 5, flat: true });
  b.torus('lights', rose, 0.088, 0.004, {
    at: [0, 0.112, 0],
    seg: 30,
    blink: { mode: 'pulse', speed: 0.6 },
  });
  // Lit medical cross (the building's color), a modern sci-fi plate.
  b.box('lights', rose, [0.04, 0.012, 0.004], { at: [0, 0.07, 0.093] });
  b.box('lights', rose, [0.012, 0.04, 0.004], { at: [0, 0.056, 0.093] });
  // Medevac pad.
  b.prism('body', t.frame, 6, 0.06, 0.012, { at: [0.17, 0.018, 0.13] });
  b.torus('lights', rose, 0.05, 0.003, { at: [0.17, 0.032, 0.13], seg: 18 });
  if (tier >= 2)
    part([0.17, 0.09, 0.13], { kind: 'bob', axis: 'y', speed: 1.1, amp: 0.02 }, (p) =>
      drone(p, t, rose),
    );
  if (tier === 3)
    // A slowly turning gene-helix hologram over the atrium.
    part([0, 0.27, 0], { kind: 'spin', axis: 'y', speed: 0.7 }, (p) => {
      for (let i = 0; i < 14; i++) {
        const y = -0.06 + i * 0.01;
        const a = i * 0.7;
        for (const s of [0, Math.PI])
          p.sphere('lights', t.glow, 0.004, {
            at: [Math.cos(a + s) * 0.025, y, Math.sin(a + s) * 0.025],
            seg: 6,
          });
        p.strut(
          'beams',
          t.glow,
          [Math.cos(a) * 0.025, y, Math.sin(a) * 0.025],
          [-Math.cos(a) * 0.025, y, -Math.sin(a) * 0.025],
          0.002,
        );
      }
    });
  marker(b, id, [0, 0.03, 0.093]);
};

const shieldPylon: Landmark = (b, { t, tier, part }) => {
  const id: BuildingId = 'shieldPylon';
  const violet = BUILDINGS[id].color;
  pad(b, t, 0.2, 3);
  const h = 0.45 + tier * 0.1;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    b.strut(
      'body',
      t.hull,
      [Math.cos(a) * 0.15, 0.018, Math.sin(a) * 0.15],
      [Math.cos(a) * 0.03, h, Math.sin(a) * 0.03],
      0.03,
    );
    b.strut(
      'lights',
      violet,
      [Math.cos(a) * 0.155, 0.02, Math.sin(a) * 0.155],
      [Math.cos(a) * 0.035, h, Math.sin(a) * 0.035],
      0.005,
      { blink: { mode: 'pulse', speed: 0.5, phase: k / 3 } },
    );
  }
  b.cyl('metal', t.frame, 0.03, 0.04, 0.05, { at: [0, h - 0.02, 0], seg: 6 });
  // Floating emitter crystal.
  part([0, h + 0.09, 0], { kind: 'spin', axis: 'y', speed: 1 }, (p) => {
    p.prism('lights', violet, 4, 0.03, 0.05, { rTop: 0.001, blink: { mode: 'pulse', speed: 0.8 } });
    p.prism('lights', violet, 4, 0.03, 0.05, {
      rot: [Math.PI, 0, 0],
      rTop: 0.001,
      blink: { mode: 'pulse', speed: 0.8 },
    });
    p.torus('lights', t.glow, 0.06, 0.003, { rot: [0.4, 0, 0], seg: 20 });
  });
  b.beam(violet, [0, h + 0.09, 0], [0, 1, 0], 0.25, 0.04);
  marker(b, id, [0, 0.05, 0.05], 0.04);
  beacon(b, [0.15, 0.05, 0]);
};

/**
 * The ship the colony landed in, always on the lot nearest the center: the heart of a level 1
 * city, a monument later (a lit memorial ring from tier 2).
 */
export const colonyLander: Landmark = (b, { t, tier, part }) => {
  pad(b, t, 0.24, 8, tier > 1);
  // Four splayed landing legs with pads.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const foot: V3 = [Math.cos(a) * 0.2, 0.018, Math.sin(a) * 0.2];
    b.strut('metal', t.frame, foot, [Math.cos(a) * 0.1, 0.11, Math.sin(a) * 0.1], 0.016);
    b.strut('metal', t.metal, foot, [Math.cos(a) * 0.08, 0.06, Math.sin(a) * 0.08], 0.008);
    b.cyl('metal', t.frame, 0.025, 0.03, 0.008, { at: foot, seg: 8 });
  }
  // Faceted hull: engine skirt, main body, command deck.
  b.prism('metal', t.frame, 8, 0.1, 0.05, { at: [0, 0.05, 0], rTop: 0.13 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    b.cyl('lights', t.glow, 0.018, 0.026, 0.02, {
      at: [Math.cos(a) * 0.06, 0.035, Math.sin(a) * 0.06],
      seg: 10,
      blink: { mode: 'pulse', speed: 0.3 },
    });
  }
  b.prism('body', t.hull, 8, 0.13, 0.14, { at: [0, 0.1, 0], rTop: 0.11 });
  b.cyl('lights', t.window, 0.127, 0.123, 0.012, { at: [0, 0.16, 0], seg: 8, open: true });
  b.box('body', t.accent, [0.03, 0.12, 0.01], { at: [0, 0.11, 0.124] });
  b.prism('body', t.hullShade, 8, 0.11, 0.06, { at: [0, 0.24, 0], rTop: 0.06 });
  b.prism('glass', t.window, 8, 0.062, 0.03, { at: [0, 0.3, 0], rTop: 0.04 });
  b.cyl('metal', t.metal, 0.004, 0.006, 0.12, { at: [0.03, 0.33, 0], seg: 6 });
  beacon(b, [0.03, 0.455, 0], 0.5);
  // Cargo ramp down to the plaza, lit.
  b.box('metal', t.frameLight, [0.07, 0.006, 0.14], { at: [0, 0.07, 0.17], rot: [-0.45, 0, 0] });
  b.quad('lights', t.window, 0.06, 0.05, { at: [0, 0.13, 0.131] });
  if (tier >= 2)
    part([0, 0.03, 0], { kind: 'spin', axis: 'y', speed: 0.2 }, (p) => {
      p.torus('lights', t.glow, 0.235, 0.004, { seg: 40, blink: { mode: 'pulse', speed: 0.4 } });
    });
};

/** Landmark model per city building. */
export const LANDMARKS: Partial<Record<BuildingId, Landmark>> = {
  habStack,
  fabricator,
  trainingHall,
  powerCore,
  medBay,
  shieldPylon,
};
