/**
 * Filler of a district: the ordinary structures between its buildings, in the district's own
 * style, built like the city's blocks (solid faceted hulls, lit floor bands, glow rings, domes,
 * roof machinery), never bare scaffolds or loose props. They grow with the level: `FillCtx.hk`
 * carries the tier (1..3) for farms, mines and barracks; habitats use the city's filler classes
 * 1..3. Same contract as the city filler: base on y = 0, footprint within `LOT_HALF`, returns
 * the height. Visual only.
 */
import type { DistrictId } from '@firstfall/sim/types';
import { mix } from '../models/kit';
import {
  PLANT,
  beacon,
  boxBands,
  glowRing,
  pickFiller,
  prismBands,
  roofKit,
  type Filler,
} from '../city/filler';

const ORE = '#c98a3a';
const GROW = '#e070ff';
const RED = '#ef4444';

// --- Farm: vertical farms, glazed grow halls, nutrient tanks ---------------------------------

const verticalFarm: Filler = (b, { t, hk, r, part }) => {
  const floors = 2 + Math.round(hk) + Math.floor(r[1] * 2);
  const rad = 0.085;
  const fh = 0.05;
  b.prism('body', t.frame, 8, rad + 0.012, 0.02);
  let y = 0.02;
  for (let i = 0; i < floors; i++) {
    // Each floor: a slab, a ring of plants behind glass and a magenta grow band.
    b.prism('body', t.hull, 8, rad, 0.008, { at: [0, y, 0] });
    b.prism('body', mix(PLANT, '#8fc25a', (i % 3) / 3), 8, rad * 0.8, fh * 0.45, {
      at: [0, y + 0.008, 0],
    });
    b.prism('glass', '#d8f6ff', 8, rad * 0.98, fh - 0.008, { at: [0, y + 0.008, 0] });
    b.cyl('lights', GROW, rad * 0.99, rad * 0.99, 0.004, {
      at: [0, y + fh - 0.01, 0],
      seg: 8,
      open: true,
      blink: { mode: 'pulse', speed: 0.3, phase: i / floors },
    });
    y += fh;
  }
  // Structural fins and a crown with a turning ventilator.
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 8;
    b.box('body', t.hullShade, [0.014, y - 0.02, 0.02], {
      at: [Math.cos(a) * rad, 0.02, Math.sin(a) * rad],
      rot: [0, -a, 0],
    });
  }
  b.prism('body', t.hull, 8, rad, 0.02, { at: [0, y, 0], rTop: rad * 0.85 });
  glowRing(b, t, rad * 0.86, y + 0.021);
  part([0, y + 0.03, 0], { kind: 'spin', axis: 'y', speed: 2 }, (p) => {
    for (let k = 0; k < 3; k++)
      p.box('metal', t.frameLight, [0.09, 0.004, 0.016], { rot: [0.25, (k * Math.PI) / 3, 0] });
  });
  beacon(b, [0, y + 0.06, 0]);
  return y + 0.06;
};

const growHall: Filler = (b, { t, hk }) => {
  const n = hk >= 2 ? 3 : 2;
  b.bbox('body', t.frame, [0.23, 0.022, 0.22], 0.006);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * (0.21 / n);
    const w = 0.2 / n;
    // Plant rows under a faceted glass roof, lit from inside.
    b.box('body', mix(PLANT, '#9ad35a', i / n), [w * 0.8, 0.02, 0.19], { at: [x, 0.022, 0] });
    b.prism('glass', '#e9d6ff', 3, w * 0.62, 0.2, {
      at: [x, 0.022, 0.1],
      rot: [Math.PI / 2, 0, 0],
      scale: [1, 1, 0.9],
    });
    b.box('lights', GROW, [0.004, 0.004, 0.19], {
      at: [x, 0.05 + 0.01 * hk, 0],
      blink: { mode: 'pulse', speed: 0.35, phase: i / n },
    });
  }
  b.bbox('body', t.hull, [0.23, 0.05, 0.03], 0.006, { at: [0, 0.022, -0.1] });
  boxBands(b, t, 0.23, 0.03, 0.01, 0.05, 0.05, [0, 0.022, -0.1]);
  b.box('body', t.accent, [0.232, 0.008, 0.032], { at: [0, 0.062, -0.1] });
  return 0.1;
};

const nutrientTanks: Filler = (b, { t, hk }) => {
  b.bbox('body', t.hullShade, [0.2, 0.05, 0.14], 0.01);
  boxBands(b, t, 0.2, 0.14, 0.01, 0.05, 0.05, [0, 0, 0], 0.7);
  const rTank = 0.045 + 0.008 * hk;
  for (const x of [-0.05, 0.05]) {
    b.cyl('body', t.hull, rTank, rTank, 0.06 + 0.03 * hk, { at: [x, 0.05, 0], seg: 14 });
    b.dome('body', t.hull, rTank, { at: [x, 0.11 + 0.03 * hk, 0], seg: 14, rings: 5 });
    b.cyl('glass', '#7fd8c4', rTank + 0.001, rTank + 0.001, 0.02, {
      at: [x, 0.07, 0],
      seg: 14,
      open: true,
    });
    b.cyl('lights', '#7cf29a', rTank + 0.002, rTank + 0.002, 0.004, {
      at: [x, 0.1, 0],
      seg: 14,
      open: true,
      blink: { mode: 'pulse', speed: 0.5 },
    });
  }
  b.cyl('metal', t.frameLight, 0.01, 0.01, 0.1, {
    at: [0.05, 0.12, 0],
    rot: [0, 0, Math.PI / 2],
    seg: 8,
  });
  beacon(b, [0.05, 0.16 + 0.03 * hk, 0]);
  return 0.16 + 0.03 * hk;
};

// --- Mine: processing blocks, ore silos, conveyor galleries, drill towers ---------------------

const processingBlock: Filler = (b, { t, hk, r, part }) => {
  const h = 0.08 + 0.035 * hk + r[1] * 0.04;
  b.bbox('body', t.frame, [0.226, 0.024, 0.166], 0.006);
  b.bbox('body', t.hullShade, [0.21, h, 0.15], 0.01);
  boxBands(b, t, 0.21, 0.15, 0.03, h - 0.01, 0.035, [0, 0, 0], 0.7);
  b.plate(
    'body',
    t.hull,
    [
      [-0.11, 0],
      [0.11, 0],
      [0.09, 0.02],
      [-0.09, 0.02],
    ],
    0.16,
    { at: [0, h, 0] },
  );
  b.box('body', ORE, [0.204, 0.01, 0.152], { at: [0, h * 0.55, 0] });
  // Roof vents with fans and a side intake.
  for (const x of [-0.05, 0.04]) {
    b.cyl('metal', t.frameLight, 0.03, 0.032, 0.02, { at: [x, h, 0], seg: 10 });
    part([x, h + 0.021, 0], { kind: 'spin', axis: 'y', speed: 5 }, (p) => {
      for (let k = 0; k < 3; k++)
        p.box('metal', t.metal, [0.05, 0.003, 0.01], { rot: [0.3, (k * Math.PI) / 3, 0] });
    });
  }
  b.cyl('body', t.hull, 0.03, 0.03, 0.14, {
    at: [0.11, 0.05, 0],
    rot: [0, 0, Math.PI / 2],
    seg: 10,
  });
  b.quad('lights', '#ffb02e', 0.05, 0.03, {
    at: [-0.04, 0.025, 0.081],
    blink: { mode: 'pulse', speed: 0.3 },
  });
  return h + 0.04;
};

const oreSilos: Filler = (b, { t, hk, r }) => {
  const h = 0.14 + 0.05 * hk + r[1] * 0.04;
  b.bbox('body', t.frame, [0.22, 0.03, 0.12], 0.006);
  const xs = hk >= 2 ? [-0.07, 0, 0.07] : [-0.04, 0.04];
  for (const x of xs) {
    b.cyl('body', t.hull, 0.034, 0.034, h, { at: [x, 0.03, 0], seg: 12 });
    b.cone('body', t.hullShade, 0.035, 0.03, { at: [x, 0.03 + h, 0], seg: 12 });
    b.group({ at: [x, 0, 0] }, (g) => prismBands(g, t, 12, 0.034, 0.034, 0.05, h * 0.6, 0.04, 0.6));
    b.cyl('lights', ORE, 0.035, 0.035, 0.005, { at: [x, 0.03 + h * 0.85, 0], seg: 12, open: true });
  }
  // A gallery over the tops.
  b.box('body', t.hullShade, [0.2, 0.025, 0.035], { at: [0, 0.03 + h - 0.01, 0] });
  b.box('lights', t.window, [0.2, 0.006, 0.036], { at: [0, 0.03 + h, 0] });
  beacon(b, [xs[0] as number, 0.06 + h + 0.005, 0]);
  return h + 0.07;
};

const conveyorGallery: Filler = (b, { t, hk }) => {
  const top = 0.14 + 0.05 * hk;
  // A ground hopper, an enclosed inclined gallery and a transfer tower.
  b.bbox('body', t.hullShade, [0.08, 0.06, 0.08], 0.01, { at: [0, 0, -0.07] });
  b.box('body', ORE, [0.082, 0.008, 0.082], { at: [0, 0.045, -0.07] });
  b.prism('body', t.hull, 4, 0.05, top + 0.04, { at: [0, 0, 0.07], rot: [0, Math.PI / 4, 0] });
  prismBands(b, t, 4, 0.05, 0.05, 0.03, top, 0.04, 0.8);
  const a: [number, number, number] = [0, 0.05, -0.05];
  const c: [number, number, number] = [0, top, 0.05];
  b.strut('body', t.frameLight, a, c, 0.04);
  for (let i = 0; i < 5; i++) {
    const k = (i + 0.5) / 5;
    b.sphere('lights', '#ffb02e', 0.005, {
      at: [0.021, a[1] + (c[1] - a[1]) * k, a[2] + (c[2] - a[2]) * k],
      seg: 6,
      blink: { mode: 'blink', speed: 1.2, phase: i / 5 },
    });
  }
  beacon(b, [0, top + 0.045, 0.07]);
  return top + 0.05;
};

const drillTower: Filler = (b, { t, hk, part }) => {
  const h = 0.2 + 0.07 * hk;
  b.prism('body', t.frame, 8, 0.1, 0.025);
  b.cyl('lights', ORE, 0.07, 0.07, 0.006, {
    at: [0, 0.026, 0],
    seg: 16,
    open: false,
    blink: { mode: 'pulse', speed: 0.6 },
  });
  b.prism('body', t.hull, 8, 0.075, h, { at: [0, 0.025, 0], rTop: 0.035 });
  prismBands(b, t, 8, 0.075, 0.035, 0.05, h, 0.04, 0.7);
  b.box('body', t.accent, [0.014, h * 0.8, 0.012], { at: [0, 0.03, 0.06], rot: [-0.16, 0, 0] });
  part([0, 0.03 + h, 0], { kind: 'spin', axis: 'y', speed: 1.5 }, (p) => {
    p.torus('lights', t.glow, 0.05, 0.004, { seg: 20 });
    p.box('metal', t.metal, [0.1, 0.006, 0.01]);
  });
  beacon(b, [0, h + 0.05, 0]);
  return h + 0.05;
};

// --- Barracks: armored blocks, hangars, sentry towers ----------------------------------------

const barracksBlock: Filler = (b, { t, hk, r }) => {
  const h = 0.08 + 0.04 * hk + r[1] * 0.03;
  b.bbox('body', t.frame, [0.226, 0.03, 0.176], 0.008);
  b.bbox('body', t.hullShade, [0.2, h, 0.16], 0.012);
  boxBands(b, t, 0.2, 0.16, 0.03, h - 0.01, 0.032, [0, 0, 0], 0.75);
  b.box('lights', RED, [0.2, 0.005, 0.004], {
    at: [0, h * 0.8, 0.086],
    blink: { mode: 'pulse', speed: 0.4 },
  });
  b.plate(
    'body',
    t.frame,
    [
      [-0.1, 0],
      [0.1, 0],
      [0.085, 0.016],
      [-0.085, 0.016],
    ],
    0.15,
    { at: [0, h, 0] },
  );
  roofKit(b, t, h + 0.016, 0.07);
  return h + 0.08;
};

const hangar: Filler = (b, { t, hk, part }) => {
  const h = 0.08 + 0.025 * hk;
  b.plate(
    'body',
    t.hull,
    [
      [-0.11, 0],
      [0.11, 0],
      [0.08, h],
      [0.03, h + 0.025],
      [-0.03, h + 0.025],
      [-0.08, h],
    ],
    0.2,
    {},
  );
  b.box('body', t.accent, [0.22, 0.01, 0.202], { at: [0, h * 0.35, 0] });
  // Lit bay door, half open, with a dropship nose inside.
  b.quad('lights', t.window, 0.12, h * 0.7, { at: [0, h * 0.38, 0.101] });
  b.box('body', t.hullShade, [0.13, h * 0.25, 0.006], { at: [0, h * 0.75, 0.102] });
  b.box('lights', RED, [0.13, 0.004, 0.004], { at: [0, h * 0.74, 0.106] });
  part([0, 0.02, 0.15], { kind: 'bob', axis: 'z', speed: 0.15, amp: 0.02 }, (p) => {
    p.plate(
      'body',
      t.hullShade,
      [
        [0, 0.06],
        [0.04, -0.03],
        [-0.04, -0.03],
      ],
      0.025,
      { rot: [-Math.PI / 2, 0, 0] },
    );
    p.sphere('glass', t.window, 0.012, { at: [0, 0.012, 0.02], scale: [1, 0.6, 1.6], seg: 8 });
  });
  return h + 0.03;
};

const sentryTower: Filler = (b, { t, hk, part }) => {
  const h = 0.2 + 0.06 * hk;
  b.prism('body', t.frame, 6, 0.07, 0.03);
  b.prism('body', t.hullShade, 6, 0.05, h, { at: [0, 0.03, 0], rTop: 0.035 });
  prismBands(b, t, 6, 0.05, 0.035, 0.06, h, 0.05, 0.5);
  b.prism('glass', t.window, 6, 0.055, 0.035, { at: [0, 0.03 + h, 0] });
  b.prism('body', t.frame, 6, 0.06, 0.012, { at: [0, 0.065 + h, 0] });
  b.box('lights', RED, [0.003, h * 0.7, 0.003], { at: [0, 0.05, 0.045] });
  part([0, 0.08 + h, 0], { kind: 'spin', axis: 'y', speed: 1.2 }, (p) => {
    p.box('metal', t.frameLight, [0.08, 0.02, 0.006], { at: [0, 0.01, 0] });
    p.beam('#ffe8c4', [0, 0.005, 0.01], [0, -0.4, 1], 0.3, 0.05);
  });
  beacon(b, [0.03, h + 0.1, 0]);
  return h + 0.11;
};

type Weighted = [Filler, number][];

const SETS: Record<Exclude<DistrictId, 'habitat'>, Weighted> = {
  farm: [
    [growHall, 3],
    [verticalFarm, 2.5],
    [nutrientTanks, 1],
  ],
  mine: [
    [processingBlock, 3],
    [oreSilos, 2],
    [drillTower, 1.5],
    [conveyorGallery, 1.2],
  ],
  barracks: [
    [barracksBlock, 3],
    [hangar, 2],
    [sentryTower, 1],
  ],
};

/** A filler of the district type at `tier` for the lot number `u` (0..1). */
export function districtFiller(id: DistrictId, tier: number, u: number): Filler {
  if (id === 'habitat') return pickFiller(tier, u);
  const set = SETS[id];
  const total = set.reduce((s, [, w]) => s + w, 0);
  let x = u * total;
  for (const [f, w] of set) {
    if (x < w) return f;
    x -= w;
  }
  return (set[0] as [Filler, number])[0];
}
