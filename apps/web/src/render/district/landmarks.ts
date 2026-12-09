/**
 * District buildings (production buildings and the former upgrades) and each district type's
 * core, as landmarks on a district's lots: base on y = 0, footprint within
 * `DISTRICT_LANDMARK_HALF`, front towards +z, tier = the district level (1 a clean landed
 * prefab outpost, 2 the finished building, 3 with extras). Solid hulls in the habitat style,
 * no ground discs: each stands on the sunk foundation `districtModel` gives its lot. Visual
 * only. The perimeter wall has no lot: `render/walls.ts` draws one outline around neighboring
 * walled cells (its entry here is one segment, for the battle view).
 */
import type { BuildingId, DistrictId } from '@firstfall/sim/types';
import { BUILDINGS } from '@firstfall/sim/data/buildings';
import { mix, type ModelBuilder } from '../models/kit';
import { BEACON, PLANT, PV, beacon, boxBands, glowRing, prismBands, roofKit } from '../city/filler';
import { marker, type Landmark } from '../city/landmarks';

export const DISTRICT_LANDMARK_HALF = 0.2;

type DistrictBuildingId = Exclude<
  BuildingId,
  'habStack' | 'fabricator' | 'trainingHall' | 'powerCore' | 'medBay' | 'shieldPylon'
>;

const MOLTEN = '#ff7a1a';
const WATER = '#2f7fd1';
const ORE = '#c98a3a';

/** Where in the district a building prefers to stand: 0 next to the plaza, 1 the edge. */
export const DISTRICT_RING: Partial<Record<BuildingId, number>> = {
  housingBlock: 0.4,
  solarArray: 0.8,
  irrigation: 0.7,
  hydroponics: 0.4,
  oreExtractor: 0.5,
  smelter: 0.7,
  drillYard: 0.6,
  defenseTurret: 1,
  fusionCell: 0.3,
  cropDrones: 0.5,
  autoHaulers: 0.6,
  holoTraining: 0.4,
};

// ---------------------------------------------------------------------------------------------
// Production buildings

const housingBlock: Landmark = (b, { t, tier }) => {
  const floors = 2 + tier;
  for (const [x, z, k] of [
    [-0.06, -0.03, 0],
    [0.07, 0.04, 1],
  ] as const) {
    const h = 0.045 * (floors - k);
    b.prism('body', k ? t.hullShade : t.hull, 8, 0.075, h, { at: [x, 0, z], rTop: 0.07 });
    for (let y = 0.03; y < h; y += 0.045)
      b.cyl('lights', t.window, 0.0745, 0.0745, 0.012, {
        at: [x, 0 + y, z],
        seg: 8,
        open: true,
      });
    b.dome('glass', t.window, 0.04, { at: [x, 0 + h, z], seg: 8, rings: 3, flat: true });
    beacon(b, [x + 0.03, 0.03 + h, z]);
  }
  b.capsule('glass', t.window, 0.012, 0.08, { at: [0, 0.07, 0], rot: [0, 0.5, Math.PI / 2] });
  b.box('body', t.accent, [0.012, 0.08, 0.01], { at: [-0.06, 0.03, 0.044] });
  marker(b, 'housingBlock', [0.07, 0.035, 0.113], 0.04);
};

const solarArray: Landmark = (b, { t, tier, part }) => {
  // A solar collector tower: an octagonal hull with lit bands, and petal arrays around its
  // crown that slowly track the sun; a battery hall at its foot.
  const h = 0.16 + 0.04 * tier;
  b.bbox('body', t.hullShade, [0.26, 0.05, 0.1], 0.01, { at: [0, 0, 0.09] });
  boxBands(b, t, 0.26, 0.1, 0.01, 0.05, 0.04, [0, 0, 0.09], 0.9);
  for (let i = 0; i < 4; i++)
    b.box('lights', '#7cf29a', [0.03, 0.006, 0.003], {
      at: [-0.09 + i * 0.06, 0.035, 0.141],
      blink: { mode: 'pulse', speed: 0.6, phase: i / 4 },
    });
  b.prism('body', t.hull, 8, 0.06, h, { at: [0, 0, -0.04], rTop: 0.045 });
  b.group({ at: [0, 0, -0.04] }, (g) => prismBands(g, t, 8, 0.06, 0.045, 0.03, h, 0.04, 0.6));
  b.prism('body', t.frame, 8, 0.05, 0.02, { at: [0, h, -0.04] });
  glowRing(b, t, 0.052, h + 0.01);
  const n = tier === 1 ? 4 : tier === 2 ? 6 : 8;
  part([0, h + 0.02, -0.04], { kind: 'spin', axis: 'y', speed: 0.05 }, (p) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      p.group(
        { at: [Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1], rot: [0, -a + Math.PI / 2, 0] },
        (q) => {
          q.plate(
            'metal',
            PV,
            [
              [-0.045, 0],
              [0.045, 0],
              [0.03, 0.09],
              [-0.03, 0.09],
            ],
            0.004,
            {
              rot: [-Math.PI / 2 + 0.35, 0, 0],
              at: [0, 0, 0.045],
            },
          );
          q.box('metal', t.frame, [0.01, 0.01, 0.06], { at: [0, -0.005, 0.02] });
        },
      );
    }
    p.sphere('lights', t.glow, 0.012, {
      at: [0, 0.03, 0],
      seg: 8,
      blink: { mode: 'pulse', speed: 0.4 },
    });
  });
  beacon(b, [0, h + 0.07, -0.04]);
  marker(b, 'solarArray', [0, 0.02, 0.141], 0.04);
};

const irrigation: Landmark = (b, { t, tier, emit }) => {
  // A water plant: twin domed tanks with lit level gauges, a pump hall and pipes out to the
  // fields.
  b.bbox('body', t.hullShade, [0.2, 0.07, 0.09], 0.01, { at: [0, 0, 0.09] });
  boxBands(b, t, 0.2, 0.09, 0.015, 0.07, 0.03, [0, 0, 0.09]);
  b.plate(
    'body',
    t.hull,
    [
      [-0.105, 0],
      [0.105, 0],
      [0.09, 0.02],
      [-0.09, 0.02],
    ],
    0.1,
    {
      at: [0, 0.07, 0.09],
    },
  );
  const tanks = tier >= 3 ? [-0.11, 0, 0.11] : [-0.07, 0.07];
  const th = 0.11 + 0.03 * tier;
  for (const x of tanks) {
    b.cyl('body', t.hull, 0.05, 0.052, th, { at: [x, 0, -0.06], seg: 16 });
    b.dome('body', t.hullShade, 0.05, { at: [x, th, -0.06], seg: 16, rings: 5 });
    b.cyl('glass', WATER, 0.0505, 0.0505, th * 0.6, {
      at: [x, 0.02, -0.06],
      seg: 16,
      open: true,
      arc: 0.5,
      arcStart: -0.25,
    });
    b.cyl('lights', '#5ec8ff', 0.0515, 0.0515, 0.005, {
      at: [x, th * 0.55, -0.06],
      seg: 16,
      open: true,
      blink: { mode: 'pulse', speed: 0.3 },
    });
    b.cyl('metal', t.frameLight, 0.01, 0.01, 0.12, {
      at: [x, 0.04, -0.01],
      rot: [Math.PI / 2, 0, 0],
      seg: 8,
    });
  }
  b.cyl('metal', WATER, 0.012, 0.012, 0.26, {
    at: [0.13, 0.03, 0.05],
    rot: [0, 0, Math.PI / 2],
    seg: 8,
  });
  beacon(b, [tanks[0] as number, th + 0.06, -0.06]);
  if (tier >= 2)
    emit({
      kind: 'mist',
      at: [0.0, 0.11, 0.09],
      count: 10,
      rate: 0.6,
      rise: 0.06,
      size: 0.02,
      spread: 0.04,
    });
  marker(b, 'irrigation', [0, 0.04, 0.136], 0.04);
};

const hydroponics: Landmark = (b, { t, tier, part }) => {
  // A big vertical farm: a glass tower of green floors with magenta grow light, on a lit
  // logistics podium, with a fan crown.
  b.bbox('body', t.hullShade, [0.3, 0.05, 0.26], 0.012);
  boxBands(b, t, 0.3, 0.26, 0.01, 0.05, 0.04);
  const floors = 3 + tier;
  const rad = 0.11;
  const fh = 0.045;
  let y = 0.05;
  for (let i = 0; i < floors; i++) {
    const r = rad - i * 0.004;
    b.prism('body', t.hull, 8, r + 0.004, 0.008, { at: [0, y, 0] });
    b.prism('body', mix(PLANT, '#9ad35a', (i % 3) / 3), 8, r * 0.82, fh * 0.45, {
      at: [0, y + 0.008, 0],
    });
    b.prism('glass', '#e9d6ff', 8, r, fh - 0.008, { at: [0, y + 0.008, 0] });
    b.cyl('lights', '#e070ff', r * 0.99, r * 0.99, 0.004, {
      at: [0, y + fh - 0.01, 0],
      seg: 8,
      open: true,
      blink: { mode: 'pulse', speed: 0.3, phase: i / floors },
    });
    y += fh;
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    b.box('body', t.hullShade, [0.012, y - 0.05, 0.016], {
      at: [Math.cos(a) * (rad + 0.002), 0.05, Math.sin(a) * (rad + 0.002)],
      rot: [0, -a, 0],
    });
  }
  b.prism('body', t.hull, 8, rad - floors * 0.004 + 0.004, 0.025, { at: [0, y, 0], rTop: 0.07 });
  glowRing(b, t, 0.072, y + 0.026);
  part([0, y + 0.03, 0], { kind: 'spin', axis: 'y', speed: 1.5 }, (p) => {
    for (let k = 0; k < 4; k++)
      p.box('metal', t.frameLight, [0.12, 0.004, 0.02], { rot: [0.25, (k * Math.PI) / 4, 0] });
  });
  beacon(b, [0, y + 0.06, 0]);
  marker(b, 'hydroponics', [0, 0.025, 0.131], 0.05);
};

const oreExtractor: Landmark = (b, { t, tier, part, emit }) => {
  // A sealed mining tower over the shaft: a tapered armored hull with a lit core window, a
  // drill-head ring spinning at its crown, a hopper hall and an enclosed conveyor.
  const h = 0.22 + 0.05 * tier;
  b.prism('body', t.frame, 8, 0.11, 0.04);
  b.prism('body', t.hullShade, 8, 0.09, h, { at: [0, 0.04, 0], rTop: 0.05 });
  b.group({ at: [0, 0, 0] }, (g) => prismBands(g, t, 8, 0.09, 0.05, 0.06, h, 0.05, 0.5));
  b.box('lights', '#ffb02e', [0.02, h * 0.7, 0.004], {
    at: [0, 0.06, 0.083],
    rot: [-0.17, 0, 0],
    blink: { mode: 'pulse', speed: 0.5 },
  });
  for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
    b.plate(
      'body',
      t.hull,
      [
        [0, 0],
        [0.04, 0],
        [0, h * 0.6],
      ],
      0.016,
      {
        at: [Math.sin(a) * 0.085, 0.04, Math.cos(a) * 0.085],
        rot: [0, a - Math.PI / 2, 0],
      },
    );
  part([0, 0.04 + h, 0], { kind: 'spin', axis: 'y', speed: 2 }, (p) => {
    p.torus('metal', t.metal, 0.05, 0.008, { seg: 16 });
    p.torus('lights', '#ffb02e', 0.05, 0.004, { at: [0, 0.008, 0], seg: 16 });
    for (let k = 0; k < 3; k++)
      p.box('metal', t.frameLight, [0.1, 0.008, 0.012], { rot: [0, (k * Math.PI) / 3, 0] });
  });
  b.cyl('metal', t.frameLight, 0.012, 0.016, 0.07, { at: [0, 0.04 + h, 0], seg: 8 });
  beacon(b, [0, 0.12 + h, 0]);
  // Hopper hall and an enclosed conveyor with chasing lights.
  b.bbox('body', t.hull, [0.1, 0.07, 0.08], 0.01, { at: [0.12, 0, 0.12] });
  b.box('body', ORE, [0.102, 0.012, 0.082], { at: [0.12, 0.05, 0.12] });
  b.strut('body', t.frameLight, [0.05, 0.12, 0.05], [0.11, 0.07, 0.11], 0.03);
  for (let i = 0; i < 3; i++)
    b.sphere('lights', '#ffb02e', 0.004, {
      at: [0.06 + i * 0.02, 0.12 - i * 0.017, 0.07 + i * 0.02],
      seg: 6,
      blink: { mode: 'blink', speed: 1.5, phase: i / 3 },
    });
  emit({
    kind: 'dust',
    at: [0.12, 0.08, 0.12],
    count: 10,
    rate: 0.5,
    rise: 0.05,
    size: 0.025,
    spread: 0.04,
  });
  marker(b, 'oreExtractor', [0, 0.05, 0.096], 0.04);
};

const smelter: Landmark = (b, { t, tier, emit }) => {
  // A foundry block: an armored hall with a molten slit, a crucible bay and cooling stacks
  // with glowing rings.
  const h = 0.1 + 0.02 * tier;
  b.bbox('body', t.frame, [0.3, 0.03, 0.2], 0.01);
  b.bbox('body', t.hullShade, [0.28, h, 0.18], 0.014, { at: [0, 0.03, -0.01] });
  b.box('body', t.accent, [0.282, 0.012, 0.182], { at: [0, 0.03 + h * 0.7, -0.01] });
  b.plate(
    'body',
    t.hull,
    [
      [-0.15, 0],
      [0.15, 0],
      [0.12, 0.03],
      [-0.12, 0.03],
    ],
    0.18,
    { at: [0, 0.03 + h, -0.01] },
  );
  b.quad('lights', MOLTEN, 0.16, 0.012, {
    at: [0, 0.03 + h * 0.4, 0.081],
    blink: { mode: 'flicker', speed: 1 },
  });
  b.quad('lights', MOLTEN, 0.07, 0.05, {
    at: [-0.08, 0.055, 0.081],
    blink: { mode: 'pulse', speed: 0.7 },
  });
  emit({
    kind: 'sparks',
    at: [-0.08, 0.06, 0.09],
    count: 10,
    rate: 1.4,
    rise: 0.06,
    size: 0.008,
    spread: 0.03,
  });
  const stacks = tier + 1;
  for (let i = 0; i < stacks; i++) {
    const x = -0.09 + i * (0.18 / Math.max(1, stacks - 1));
    const sh = 0.14 + 0.02 * tier;
    b.prism('metal', t.frameLight, 8, 0.024, sh, { at: [x, 0.06 + h, -0.06], rTop: 0.018 });
    b.cyl('lights', MOLTEN, 0.0215, 0.0215, 0.008, {
      at: [x, 0.06 + h + sh * 0.7, -0.06],
      seg: 8,
      open: true,
    });
    emit({
      kind: 'smoke',
      at: [x, 0.06 + h + sh, -0.06],
      count: 12,
      rate: 0.3,
      rise: 0.3,
      size: 0.03,
      grow: 3,
    });
  }
  beacon(b, [-0.09, 0.08 + h + 0.14 + 0.02 * tier, -0.06]);
  marker(b, 'smelter', [0.08, 0.06, 0.081], 0.04);
};

const drillYard: Landmark = (b, { t, tier, part }) => {
  // An armored drill hall: a sloped bunker with lit slits and a red stripe, and a covered holo
  // arena with sparring holograms beside it.
  const red = BUILDINGS.drillYard.color;
  b.plate(
    'body',
    t.hullShade,
    [
      [-0.14, 0],
      [0.14, 0],
      [0.11, 0.1],
      [-0.11, 0.1],
    ],
    0.14,
    { at: [0, 0, -0.07] },
  );
  boxBands(b, t, 0.24, 0.142, 0.02, 0.08, 0.03, [0, 0, -0.07], 0.8);
  b.box('lights', red, [0.25, 0.006, 0.004], {
    at: [0, 0.085, 0.002],
    blink: { mode: 'pulse', speed: 0.4 },
  });
  roofKit(b, t, 0.1, 0.1);
  // Arena: a low octagonal ring wall with projector posts.
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    if (k === 2) continue;
    b.box('body', t.frame, [0.055, 0.03, 0.012], {
      at: [Math.cos(a) * 0.09, 0, 0.09 + Math.sin(a) * 0.09],
      rot: [0, -a + Math.PI / 2, 0],
    });
  }
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    b.prism('body', t.hull, 6, 0.01, 0.08, {
      at: [Math.cos(a) * 0.09, 0, 0.09 + Math.sin(a) * 0.09],
    });
    b.sphere('lights', red, 0.007, {
      at: [Math.cos(a) * 0.09, 0.085, 0.09 + Math.sin(a) * 0.09],
      seg: 6,
      blink: { mode: 'pulse', speed: 0.8 },
    });
  }
  part([0, 0.01, 0.09], { kind: 'spin', axis: 'y', speed: 0.4 }, (p) => {
    for (let i = 0; i < 1 + tier; i++)
      p.holo(red, 0.025, 0.06, {
        at: [Math.cos(i * 2.1) * 0.04, 0.03, Math.sin(i * 2.1) * 0.04],
        rot: [0, i * 2.1, 0],
      });
  });
  beacon(b, [0.1, 0.11, -0.07]);
  marker(b, 'drillYard', [0, 0.05, 0.002], 0.04);
};

// ---------------------------------------------------------------------------------------------
// Former upgrades

/** One wall segment with its shield fence (the battle view's model of the perimeter wall). */
const perimeterWall: Landmark = (b, { t }) => {
  b.plate(
    'body',
    t.hullShade,
    [
      [-0.15, 0],
      [0.15, 0],
      [0.13, 0.08],
      [-0.13, 0.08],
    ],
    0.04,
    {},
  );
  b.box('body', t.accent, [0.26, 0.01, 0.042], { at: [0, 0.05, 0] });
  b.box('lights', t.glow, [0.26, 0.004, 0.004], {
    at: [0, 0.084, 0],
    blink: { mode: 'pulse', speed: 0.5 },
  });
};

const defenseTurret: Landmark = (b, { t, tier, part }) => {
  b.prism('body', t.hullShade, 8, 0.08, 0.06, { at: [0, 0, 0], rTop: 0.06 });
  b.cyl('lights', BUILDINGS.defenseTurret.color, 0.0605, 0.0605, 0.006, {
    at: [0, 0.07, 0],
    seg: 8,
    open: true,
  });
  part([0, 0.08, 0], { kind: 'swing', axis: 'y', speed: 0.3, amp: 1.4 }, (p) => {
    p.bbox('body', t.hull, [0.07, 0.04, 0.08], 0.01);
    p.sphere('glass', t.window, 0.012, { at: [0.022, 0.03, 0.03], seg: 8 });
    for (const sx of tier >= 2 ? [-0.015, 0.015] : [0])
      p.cyl('metal', t.dark, 0.006, 0.007, 0.1, {
        at: [sx, 0.02, 0.04],
        rot: [Math.PI / 2, 0, 0],
        seg: 8,
      });
    p.sphere('lights', BEACON, 0.004, {
      at: [-0.025, 0.042, 0],
      seg: 6,
      blink: { mode: 'blink', speed: 1 },
    });
    if (tier === 3) p.beam('#ffe8c4', [0, 0.02, 0.05], [0, -0.3, 1], 0.35, 0.05);
  });
};

const fusionCell: Landmark = (b, { t, tier, part }) => {
  const blue = BUILDINGS.fusionCell.color;
  b.cyl('body', t.hull, 0.07, 0.08, 0.08, { at: [0, 0, 0], seg: 12 });
  b.cyl('glass', '#aee9ff', 0.071, 0.071, 0.03, { at: [0, 0.05, 0], seg: 12, open: true });
  b.cyl('lights', blue, 0.05, 0.05, 0.03, {
    at: [0, 0.05, 0],
    seg: 12,
    blink: { mode: 'pulse', speed: 0.8 },
  });
  part([0, 0.15, 0], { kind: 'spin', axis: 'y', speed: 1.5 }, (p) => {
    p.torus('lights', blue, 0.05, 0.004, { rot: [0.4, 0, 0], seg: 24 });
    if (tier >= 3) p.torus('lights', t.glow, 0.035, 0.003, { rot: [-0.5, 0, 0.3], seg: 20 });
    p.sphere('lights', '#e8fbff', 0.014, { seg: 8, blink: { mode: 'pulse', speed: 1.5 } });
  });
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    b.strut(
      'metal',
      t.frame,
      [Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12],
      [Math.cos(a) * 0.04, 0.12, Math.sin(a) * 0.04],
      0.008,
    );
  }
};

const cropDrones: Landmark = (b, { t, tier, part }) => {
  // A drone hangar tower: a hexagonal hull with lit charging bays on every floor and a landing
  // crown; the swarm of big crop drones circles over the fields.
  const lime = BUILDINGS.cropDrones.color;
  const h = 0.16 + 0.03 * tier;
  b.prism('body', t.frame, 6, 0.1, 0.03);
  b.prism('body', t.hull, 6, 0.08, h, { at: [0, 0.03, 0], rTop: 0.07 });
  for (let y = 0.05; y < h; y += 0.045)
    for (let k = 0; k < 6; k += 2) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      b.quad('lights', lime, 0.04, 0.014, {
        at: [Math.cos(a) * 0.069, 0.03 + y, Math.sin(a) * 0.069],
        rot: [0, -a + Math.PI / 2, 0],
        blink: { mode: 'pulse', speed: 0.5, phase: y },
      });
    }
  b.prism('body', t.hullShade, 6, 0.11, 0.015, { at: [0, 0.03 + h, 0] });
  b.torus('lights', lime, 0.06, 0.003, { at: [0, 0.047 + h, 0], seg: 6 });
  beacon(b, [0.09, 0.05 + h, 0]);
  const big = (q: typeof b) => {
    q.bbox('body', t.hull, [0.04, 0.014, 0.05], 0.006);
    q.box('body', lime, [0.042, 0.004, 0.02], { at: [0, 0.01, 0] });
    for (const [x, z] of [
      [-0.03, -0.03],
      [0.03, -0.03],
      [-0.03, 0.03],
      [0.03, 0.03],
    ] as const)
      q.torus('metal', t.frame, 0.015, 0.002, { at: [x, 0.01, z], seg: 12 });
    q.cyl('glass', '#e070ff', 0.008, 0.012, 0.012, { at: [0, -0.012, 0], seg: 8 });
    q.sphere('lights', lime, 0.004, {
      at: [0, -0.014, 0],
      seg: 6,
      blink: { mode: 'blink', speed: 1.2 },
    });
  };
  const n = 1 + tier;
  part([0, 0.1 + h, 0], { kind: 'spin', axis: 'y', speed: 0.5 }, (p) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      p.group({ at: [Math.cos(a) * 0.2, (i % 2) * 0.03, Math.sin(a) * 0.2], rot: [0, -a, 0] }, big);
    }
  });
  part([0, 0.06 + h, 0], { kind: 'bob', axis: 'y', speed: 0.4, amp: 0.02 }, big);
};

const autoHaulers: Landmark = (b, { t, tier, part }) => {
  // A logistics depot: a hangar with lit loading bays, big armored hover haulers parked in
  // them, one gliding in and out, and an overhead gantry crane moving cargo pods.
  const amber = BUILDINGS.autoHaulers.color;
  const hauler = (q: ModelBuilder, cargo: boolean) => {
    q.plate(
      'body',
      t.hull,
      [
        [-0.035, 0],
        [0.035, 0],
        [0.03, 0.03],
        [-0.025, 0.035],
        [-0.035, 0.02],
      ],
      0.08,
      {
        rot: [0, Math.PI / 2, 0],
      },
    );
    q.box('body', amber, [0.082, 0.008, 0.072], { at: [0, 0.014, 0] });
    q.bbox('glass', t.window, [0.05, 0.016, 0.02], 0.004, { at: [0, 0.022, 0.03] });
    if (cargo) q.bbox('body', t.crate, [0.06, 0.03, 0.05], 0.004, { at: [0, 0.035, -0.012] });
    for (const sx of [-1, 1])
      q.box('lights', t.glow, [0.004, 0.004, 0.07], {
        at: [sx * 0.042, -0.002, 0],
        blink: { mode: 'pulse', speed: 0.8 },
      });
    q.box('lights', '#fff1c4', [0.05, 0.005, 0.003], { at: [0, 0.012, 0.041] });
  };
  // Hangar: three bays facing +z.
  const hh = 0.08 + 0.015 * tier;
  b.bbox('body', t.frame, [0.34, 0.02, 0.2], 0.008, { at: [0, 0, -0.06] });
  b.plate(
    'body',
    t.hullShade,
    [
      [-0.17, 0],
      [0.17, 0],
      [0.15, hh],
      [0.06, hh + 0.03],
      [-0.06, hh + 0.03],
      [-0.15, hh],
    ],
    0.16,
    {
      at: [0, 0.02, -0.08],
    },
  );
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.1;
    b.quad('lights', t.window, 0.075, hh * 0.65, { at: [x, 0.02 + hh * 0.34, 0.002] });
    b.box('lights', amber, [0.08, 0.004, 0.004], {
      at: [x, 0.02 + hh * 0.72, 0.004],
      blink: { mode: 'pulse', speed: 0.5, phase: i / 3 },
    });
    b.box('body', t.frame, [0.012, hh, 0.012], { at: [x + 0.05, 0.02, 0.0] });
  }
  b.box('body', t.frame, [0.012, hh, 0.012], { at: [-0.15, 0.02, 0] });
  for (const x of [-0.1, 0.1]) b.group({ at: [x, 0.03, 0.04] }, (q) => hauler(q, x < 0));
  // Gantry crane over the yard.
  for (const x of [-0.16, 0.16])
    b.prism('body', t.hull, 4, 0.012, 0.17, { at: [x, 0, 0.12], rot: [0, Math.PI / 4, 0] });
  b.bbox('body', t.hullShade, [0.34, 0.02, 0.03], 0.005, { at: [0, 0.17, 0.12] });
  b.box('lights', amber, [0.34, 0.004, 0.004], { at: [0, 0.17, 0.136] });
  part([0, 0.17, 0.12], { kind: 'bob', axis: 'x', speed: 0.12, amp: 0.11 }, (p) => {
    p.bbox('metal', t.frameLight, [0.04, 0.02, 0.04], 0.004, { at: [0, -0.02, 0] });
    p.strut('metal', t.metal, [0, -0.02, 0], [0, -0.07, 0], 0.003);
    p.bbox('body', t.crate, [0.05, 0.035, 0.04], 0.004, { at: [0, -0.105, 0] });
    p.box('lights', amber, [0.052, 0.004, 0.042], { at: [0, -0.072, 0] });
  });
  // The moving hauler: in and out of the middle bay.
  part([0, 0.03, 0.1], { kind: 'bob', axis: 'z', speed: 0.1, amp: 0.07 }, (p) => hauler(p, true));
  beacon(b, [0, 0.055 + hh, -0.08]);
  beacon(b, [0.16, 0.18, 0.12]);
};

const holoTraining: Landmark = (b, { t, tier, part }) => {
  const cyan = BUILDINGS.holoTraining.color;
  // An open arena with projector posts and sparring holograms.
  for (let k = 0; k < 8; k++) {
    if (k === 2) continue;
    const a = (k / 8) * Math.PI * 2;
    b.box('body', t.frame, [0.11, 0.025, 0.014], {
      at: [Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15],
      rot: [0, -a + Math.PI / 2, 0],
    });
  }
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    b.cyl('metal', t.hull, 0.008, 0.01, 0.1, {
      at: [Math.cos(a) * 0.15, 0, Math.sin(a) * 0.15],
      seg: 6,
    });
    b.sphere('lights', cyan, 0.008, {
      at: [Math.cos(a) * 0.15, 0.12, Math.sin(a) * 0.15],
      seg: 8,
      blink: { mode: 'pulse', speed: 0.7 },
    });
  }
  part([0, 0.07, 0], { kind: 'spin', axis: 'y', speed: 0.5 }, (p) => {
    for (let i = 0; i < 1 + tier; i++)
      p.holo(cyan, 0.03, 0.07, {
        at: [Math.cos(i * 2) * 0.06, 0, Math.sin(i * 2) * 0.06],
        rot: [0, i * 2, 0],
      });
  });
  b.beam(cyan, [0, 0.16, 0], [0, -1, 0], 0.14, 0.12);
};

/** Model per district building. */
export const DISTRICT_LANDMARKS: Record<DistrictBuildingId, Landmark> = {
  housingBlock,
  solarArray,
  irrigation,
  hydroponics,
  oreExtractor,
  smelter,
  drillYard,
  perimeterWall,
  defenseTurret,
  fusionCell,
  cropDrones,
  autoHaulers,
  holoTraining,
};

// ---------------------------------------------------------------------------------------------
// District cores: the first structure of every district, on the lot nearest its center.

const habitatCore: Landmark = (b, { t, tier }) => {
  const h = 0.06 + 0.03 * tier;
  b.prism('body', t.hull, 8, 0.12, h, { at: [0, 0, 0], rTop: 0.11 });
  prismBands(b, t, 8, 0.12, 0.11, 0.01, h, 0.03);
  b.dome('glass', t.window, 0.1, { at: [0, h, 0], seg: 10, rings: 4, flat: true });
  glowRing(b, t, 0.105, h + 0.002);
  b.box('body', t.accent, [0.04, 0.05, 0.01], { at: [0, 0.02, 0.112] });
  b.cyl('metal', t.metal, 0.004, 0.005, 0.12, { at: [0.08, h, 0], seg: 6 });
  beacon(b, [0.08, h + 0.12, 0]);
};

const farmCore: Landmark = (b, { t, tier, part }) => {
  // Agri control: a terraced glass-roofed hall with seed silos behind it and a turning
  // weather mast.
  const h = 0.07 + 0.02 * tier;
  b.bbox('body', t.frame, [0.3, 0.025, 0.22], 0.01);
  b.bbox('body', t.hull, [0.26, h, 0.12], 0.012, { at: [0, 0.025, 0.04] });
  boxBands(b, t, 0.26, 0.12, 0.015, h, 0.03, [0, 0.025, 0.04]);
  b.prism('glass', '#d8f6ff', 4, 0.1, 0.04, {
    at: [0, 0.025 + h, 0.04],
    rTop: 0.04,
    rot: [0, Math.PI / 4, 0],
    scale: [1.25, 1, 0.6],
  });
  b.box('lights', '#a3e635', [0.262, 0.006, 0.122], {
    at: [0, 0.025 + h * 0.6, 0.04],
    blink: { mode: 'pulse', speed: 0.3 },
  });
  const sh = 0.16 + 0.04 * tier;
  for (const x of [-0.09, 0, 0.09]) {
    b.cyl('body', t.hullShade, 0.04, 0.042, sh, { at: [x, 0.025, -0.07], seg: 14 });
    b.dome('body', t.hull, 0.04, { at: [x, 0.025 + sh, -0.07], seg: 14, rings: 4 });
    b.group({ at: [x, 0, -0.07] }, (g) => glowRing(g, t, 0.042, 0.025 + sh * 0.75));
  }
  b.box('body', t.hull, [0.2, 0.02, 0.03], { at: [0, 0.025 + sh - 0.03, -0.07] });
  b.prism('metal', t.frameLight, 6, 0.006, 0.12, { at: [0.11, 0.025 + h, 0.06] });
  part([0.11, 0.145 + h, 0.06], { kind: 'spin', axis: 'y', speed: 1.2 }, (p) => {
    for (let k = 0; k < 3; k++)
      p.box('metal', t.frameLight, [0.05, 0.003, 0.008], { rot: [0, (k * Math.PI) / 1.5, 0] });
  });
  beacon(b, [-0.09, 0.07 + sh, -0.07]);
};

const mineCore: Landmark = (b, { t, tier, part, emit }) => {
  // A sealed shaft head: an armored hoist tower over the shaft with a spinning winding wheel
  // in a lit crown, and a winding house with lit bands.
  const h = 0.24 + 0.05 * tier;
  b.bbox('body', t.frame, [0.28, 0.03, 0.24], 0.01);
  b.prism('body', t.hullShade, 4, 0.1, h, {
    at: [0, 0.03, 0.03],
    rTop: 0.07,
    rot: [0, Math.PI / 4, 0],
  });
  b.group({ at: [0, 0, 0.03], rot: [0, Math.PI / 4, 0] }, (g) =>
    prismBands(g, t, 4, 0.1, 0.07, 0.06, h, 0.05, 0.6),
  );
  b.box('body', t.accent, [0.016, h * 0.85, 0.01], { at: [0, 0.04, 0.1], rot: [-0.1, 0, 0] });
  b.bbox('glass', t.window, [0.12, 0.04, 0.12], 0.01, { at: [0, 0.03 + h, 0.03] });
  b.bbox('body', t.hull, [0.13, 0.015, 0.13], 0.005, { at: [0, 0.07 + h, 0.03] });
  part([0, 0.05 + h, 0.03], { kind: 'spin', axis: 'z', speed: 1.4 }, (p) => {
    p.torus('metal', t.metal, 0.035, 0.005, { rot: [Math.PI / 2, 0, 0], seg: 16 });
    p.torus('lights', '#ffb02e', 0.02, 0.002, { rot: [Math.PI / 2, 0, 0], seg: 12 });
  });
  b.bbox('body', t.hull, [0.24, 0.08, 0.08], 0.01, { at: [0, 0.03, -0.08] });
  boxBands(b, t, 0.24, 0.08, 0.02, 0.08, 0.03, [0, 0.03, -0.08]);
  roofKit(b, t, 0.11, 0.08);
  beacon(b, [0, 0.1 + h, 0.03]);
  emit({
    kind: 'steam',
    at: [0.08, 0.12, -0.08],
    count: 8,
    rate: 0.4,
    rise: 0.15,
    size: 0.02,
    grow: 2,
  });
};

const barracksCore: Landmark = (b, { t, tier, part }) => {
  // Command bunker: a stepped armored block with lit slits and a red stripe, a command tower
  // with a glass bridge, a radar and a turning holo emblem.
  const red = '#ef4444';
  const h = 0.08 + 0.02 * tier;
  b.bbox('body', t.frame, [0.32, 0.03, 0.24], 0.01);
  b.plate(
    'body',
    t.hullShade,
    [
      [-0.15, 0],
      [0.15, 0],
      [0.12, h],
      [-0.12, h],
    ],
    0.2,
    { at: [0, 0.03, 0] },
  );
  boxBands(b, t, 0.25, 0.2, 0.02, h - 0.01, 0.03, [0, 0.03, 0], 0.8);
  b.box('lights', red, [0.26, 0.006, 0.004], {
    at: [0, 0.03 + h * 0.8, 0.101],
    blink: { mode: 'pulse', speed: 0.5 },
  });
  const th = 0.12 + 0.04 * tier;
  b.prism('body', t.hull, 6, 0.05, th, { at: [0.05, 0.03 + h, -0.03], rTop: 0.04 });
  b.prism('glass', t.window, 6, 0.055, 0.03, { at: [0.05, 0.03 + h + th, -0.03] });
  b.prism('body', t.frame, 6, 0.06, 0.012, { at: [0.05, 0.06 + h + th, -0.03] });
  part([0.05, 0.075 + h + th, -0.03], { kind: 'spin', axis: 'y', speed: 1 }, (p) => {
    p.box('metal', t.frameLight, [0.09, 0.018, 0.006], { at: [0, 0.01, 0] });
  });
  part([-0.08, 0.06 + h, 0.02], { kind: 'spin', axis: 'y', speed: 0.8 }, (p) =>
    p.holo(red, 0.05, 0.05),
  );
  beacon(b, [0.05, 0.1 + h + th, -0.03]);
};

export const DISTRICT_CORES: Record<DistrictId, Landmark> = {
  habitat: habitatCore,
  farm: farmCore,
  mine: mineCore,
  barracks: barracksCore,
};
