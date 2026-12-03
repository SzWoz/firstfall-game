/**
 * Models of the buildings that used to be district upgrades (walls, turrets, boosts). One is
 * drawn in plate coordinates (the deck top at y = DISTRICT_PLATE_HEIGHT): its base stands in its
 * upgrade slot's gap between two building slots (`angle`), and it may reach over the whole plate
 * (walls on the rim, drones and haulers circling). Structures look like what they do; boosts
 * show as machines and drones working the district. See CLAUDE.md, "Models".
 */
import type { BuildingId } from '@firstfall/sim/types';

/** Buildings drawn by this module, around the plate rather than on a slot. */
export type UpgradeId = Extract<
  BuildingId,
  'perimeterWall' | 'defenseTurret' | 'fusionCell' | 'cropDrones' | 'autoHaulers' | 'holoTraining'
>;
import { DISTRICT_PLATE_HEIGHT, DISTRICT_PLATE_RADIUS } from '../planet/placement';
import { faceCenter, ModelBuilder, polar, shade, type ModelSpec, type V3 } from './kit';
import { paletteKey, tones, type ModelPalette, type Tones } from './palette';

const H = DISTRICT_PLATE_HEIGHT;
const R = DISTRICT_PLATE_RADIUS;
/** Where an upgrade's base stands, from the plate center. */
const BASE_R = 0.56;

/** Armored wall ring on the rim with gate pylons and a shimmering shield fence. */
function perimeterWall(b: ModelBuilder, t: Tones, angle: number) {
  const r = R - 0.035;
  const n = 36;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const p = polar(r, a, H);
    const yaw = faceCenter(a);
    // Armored panel with a buttress at each joint.
    b.box('body', k % 2 ? t.frame : t.frameLight, [0.09, 0.07, 0.022], {
      at: [p[0], H + 0.035, p[2]],
      rot: [0, yaw, 0],
    });
    b.box('body', t.dark, [0.014, 0.075, 0.034], {
      at: polar(r, a + Math.PI / n, H + 0.037),
      rot: [0, yaw + Math.PI / n, 0],
    });
    b.box('body', k % 2 ? t.hull : t.hullShade, [0.1, 0.012, 0.03], {
      at: [p[0], H + 0.07, p[2]],
      rot: [0, yaw, 0],
    });
    b.box('body', t.accent, [0.1, 0.008, 0.002], {
      at: polar(r + 0.019, a, H + 0.035),
      rot: [0, yaw, 0],
    });
  }
  b.torus('lights', t.glow, r, 0.003, { at: [0, H + 0.083, 0], seg: 72 });
  // Pylons: three, one of them at this upgrade's gap.
  for (let k = 0; k < 3; k++) {
    const a = angle + (k * Math.PI * 2) / 3;
    const p = polar(r, a, H);
    b.prism('body', t.hull, 6, 0.03, 0.16, { at: p, rTop: 0.02 });
    b.prism('body', t.frame, 6, 0.034, 0.02, { at: [p[0], H + 0.07, p[2]] });
    b.band(t.glow, 0.0205, 0.012, [p[0], H + 0.13, p[2]], { mode: 'pulse', speed: 0.5 }, 6);
    b.sphere('lights', '#ff3b30', 0.007, {
      at: [p[0], H + 0.168, p[2]],
      seg: 6,
      blink: { mode: 'blink', speed: 0.5, phase: k / 3 },
    });
  }
  // Shield fence: a faint band above the wall with drifting bright streaks.
  b.cyl('glass', shade(t.glow, 0.8), r, r, 0.07, { at: [0, H + 0.085, 0], seg: 64, open: true });
  b.part([0, H + 0.085, 0], { kind: 'spin', axis: 'y', speed: 0.25 }, (f) => {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const p = polar(r + 0.001, a, 0);
      f.strip(t.glow, p, [p[0], 0.07, p[2]], 0.002, { mode: 'pulse', speed: 0.7, phase: k / 5 });
    }
  });
}

/** An automated gun on a pedestal, scanning, with muzzle flashes. */
function defenseTurret(b: ModelBuilder, t: Tones, angle: number) {
  const p = polar(BASE_R, angle, H);
  b.prism('body', t.frame, 6, 0.07, 0.03, { at: p, rTop: 0.06 });
  b.prism('body', t.hull, 6, 0.045, 0.05, { at: [p[0], H + 0.03, p[2]], rTop: 0.035 });
  b.band(t.glow, 0.061, 0.004, [p[0], H + 0.026, p[2]], { mode: 'steady' }, 6);
  // Ammo crates.
  const side = polar(0.075, angle + Math.PI / 2, 0);
  b.box('body', t.accentDark, [0.04, 0.025, 0.03], {
    at: [p[0] + side[0], H, p[2] + side[2]],
    rot: [0, faceCenter(angle), 0],
  });
  b.part(
    [p[0], H + 0.08, p[2]],
    { kind: 'swing', axis: 'y', speed: 0.6, amp: 1.1 },
    (h) => {
      h.prism('body', t.hull, 8, 0.045, 0.045, { rTop: 0.036 });
      h.box('body', t.frame, [0.07, 0.035, 0.055], { at: [0, 0.008, 0.01] });
      h.box('body', t.accent, [0.072, 0.006, 0.057], { at: [0, 0.03, 0.01] });
      for (const s of [-1, 1]) {
        h.cyl('metal', t.dark, 0.007, 0.008, 0.09, {
          at: [s * 0.018, 0.024, 0.035],
          rot: [Math.PI / 2, 0, 0],
          seg: 8,
        });
        h.torus('metal', t.metal, 0.009, 0.002, {
          at: [s * 0.018, 0.024, 0.1],
          rot: [Math.PI / 2, 0, 0],
          seg: 10,
        });
        h.sphere('lights', '#ffd27a', 0.012, {
          at: [s * 0.018, 0.024, 0.132],
          seg: 6,
          blink: { mode: 'blink', speed: 2.4, phase: s > 0 ? 0 : 0.5 },
        });
      }
      h.sphere('lights', '#ff3b30', 0.008, {
        at: [0, 0.03, 0.04],
        seg: 8,
        blink: { mode: 'pulse', speed: 1.2 },
      });
      h.beam('#ff6b5a', [0, 0.03, 0.045], [0, -0.15, 1], 0.3, 0.012);
    },
    { rot: [0, faceCenter(angle) + Math.PI, 0] },
  );
}

/** A reactor core: a glowing sphere inside two spinning rings, conduits to the center. */
function fusionCell(b: ModelBuilder, t: Tones, angle: number) {
  const p = polar(BASE_R, angle, H);
  b.prism('body', t.frame, 8, 0.075, 0.025, { at: p, rTop: 0.068 });
  b.band(t.glow, 0.069, 0.004, [p[0], H + 0.021, p[2]], { mode: 'pulse', speed: 0.6 }, 8);
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI * 2) / 3;
    const f = polar(0.055, a, 0);
    b.strut(
      'body',
      t.hull,
      [p[0] + f[0], H + 0.025, p[2] + f[2]],
      [p[0] + f[0] * 0.5, H + 0.13, p[2] + f[2] * 0.5],
      0.012,
    );
  }
  const core: V3 = [p[0], H + 0.11, p[2]];
  b.sphere('lights', t.glow, 0.032, { at: core, seg: 14, blink: { mode: 'pulse', speed: 0.8 } });
  b.sphere('glass', shade(t.glow, 0.7), 0.045, { at: core, seg: 16 });
  b.part(core, { kind: 'spin', axis: 'y', speed: 1.1 }, (r1) => {
    r1.part([0, 0, 0], { kind: 'spin', axis: 'x', speed: 1.7 }, (r2) => {
      r2.torus('metal', t.hull, 0.06, 0.004, { seg: 32 });
      r2.torus('lights', t.glow, 0.06, 0.0015, { at: [0, 0.004, 0], seg: 32 });
    });
    r1.torus('metal', t.frameLight, 0.072, 0.004, { rot: [Math.PI / 2, 0, 0], seg: 32 });
  });
  b.sphere('lights', '#ff3b30', 0.006, {
    at: [p[0], H + 0.2, p[2]],
    seg: 6,
    blink: { mode: 'blink', speed: 0.5 },
  });
  // Conduit to the center pad.
  b.strip(t.glow, polar(BASE_R - 0.075, angle, H + 0.003), polar(0.18, angle, H + 0.003), 0.006, {
    mode: 'pulse',
    speed: 1.2,
  });
  b.emit({
    kind: 'steam',
    at: [p[0], H + 0.16, p[2]],
    size: 0.025,
    rate: 0.25,
    rise: 0.22,
    opacity: 0.25,
  });
}

/** One crop drone: a pod with four ducted rotors and nav lights, spraying. */
function drone(d: ModelBuilder, t: Tones) {
  d.capsule('body', t.hull, 0.014, 0.03, { rot: [Math.PI / 2, 0, 0] });
  d.box('body', t.accent, [0.012, 0.004, 0.03], { at: [0, 0.012, 0] });
  for (const [x, z] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    d.strut('body', t.frame, [0, 0, 0], [x * 0.032, 0.004, z * 0.03], 0.005);
    d.torus('metal', t.frame, 0.014, 0.003, { at: [x * 0.032, 0.004, z * 0.03], seg: 12 });
    d.disc('glass', '#d7e3ef', 0.012, { at: [x * 0.032, 0.005, z * 0.03], seg: 10 });
  }
  d.sphere('lights', '#22c55e', 0.004, {
    at: [0.012, 0, 0.022],
    seg: 6,
    blink: { mode: 'blink', speed: 1.3 },
  });
  d.sphere('lights', '#ef4444', 0.004, {
    at: [-0.012, 0, 0.022],
    seg: 6,
    blink: { mode: 'blink', speed: 1.3, phase: 0.5 },
  });
  d.sphere('lights', t.glow, 0.005, { at: [0, -0.012, 0], seg: 6 });
  d.emit({ kind: 'mist', at: [0, -0.016, 0], count: 10, gravity: 0.14, spread: 0.02 });
}

/** A drone dock in the gap and a swarm circling the fields at different heights. */
function cropDrones(b: ModelBuilder, t: Tones, angle: number) {
  const p = polar(BASE_R, angle, H);
  b.prism('body', t.frame, 6, 0.075, 0.02, { at: p });
  b.prism('body', t.frameLight, 6, 0.06, 0.004, { at: [p[0], H + 0.02, p[2]] });
  for (let k = 0; k < 6; k++)
    b.sphere('lights', t.glow, 0.005, {
      at: [
        p[0] + Math.cos((k * Math.PI) / 3) * 0.066,
        H + 0.022,
        p[2] + Math.sin((k * Math.PI) / 3) * 0.066,
      ],
      seg: 6,
      blink: { mode: 'blink', speed: 0.8, phase: k / 6 },
    });
  b.prism('body', t.hull, 4, 0.012, 0.09, { at: [p[0], H, p[2]], rot: [0, angle, 0] });
  b.sphere('lights', t.glow, 0.006, {
    at: [p[0], H + 0.095, p[2]],
    seg: 6,
    blink: { mode: 'pulse', speed: 1 },
  });
  const flights: [number, number, number, number][] = [
    // radius, height, speed, start angle
    [0.48, 0.3, 0.4, 0],
    [0.58, 0.38, -0.3, 2.1],
    [0.36, 0.24, 0.55, 4.2],
  ];
  for (const [r, h, speed, start] of flights)
    b.part(
      [0, H + h, 0],
      { kind: 'spin', axis: 'y', speed },
      (orbit) => {
        orbit.part(
          [r, 0, 0],
          { kind: 'bob', axis: 'y', speed: 1.7, amp: 0.012 },
          (d) => drone(d, t),
          {
            rot: [0, speed > 0 ? 0 : Math.PI, 0],
          },
        );
      },
      { rot: [0, start, 0] },
    );
}

/** One autonomous hauler: a low cab-less truck with an ore bed, headlights and a beacon. */
function hauler(h: ModelBuilder, t: Tones) {
  h.box('body', t.frame, [0.05, 0.016, 0.085], { at: [0, 0.012, 0] });
  h.prism('body', t.hull, 4, 0.032, 0.022, {
    at: [0, 0.028, 0.026],
    rot: [0, Math.PI / 4, 0],
    scale: [1, 1, 0.5],
  });
  h.box('body', t.accent, [0.052, 0.005, 0.02], { at: [0, 0.04, 0.026] });
  h.box('metal', '#c9a227', [0.05, 0.026, 0.05], { at: [0, 0.028, -0.016], rot: [0.12, 0, 0] });
  for (let k = 0; k < 5; k++)
    h.rock('body', '#8d6e63', 0.011, {
      at: [h.range(-0.015, 0.015), 0.055, -0.016 + h.range(-0.015, 0.015)],
    });
  for (const z of [-0.03, 0, 0.03])
    for (const s of [-1, 1])
      h.cyl('body', '#1f2937', 0.012, 0.012, 0.01, {
        at: [s * 0.03, 0.012, z],
        rot: [0, 0, Math.PI / 2],
        seg: 10,
      });
  for (const s of [-1, 1]) {
    h.sphere('lights', '#fffbe6', 0.005, { at: [s * 0.017, 0.03, 0.045], seg: 6 });
    h.beam('#fff6cf', [s * 0.017, 0.03, 0.047], [0, -0.25, 1], 0.12, 0.03);
    h.sphere('lights', '#ff3b30', 0.004, { at: [s * 0.02, 0.022, -0.043], seg: 6 });
  }
  h.strip(t.glow, [-0.026, 0.02, -0.04], [-0.026, 0.02, 0.04], 0.003);
  h.strip(t.glow, [0.026, 0.02, -0.04], [0.026, 0.02, 0.04], 0.003);
  h.sphere('lights', '#f59e0b', 0.006, {
    at: [0, 0.046, 0.03],
    seg: 6,
    blink: { mode: 'blink', speed: 1.4 },
  });
  h.emit({ kind: 'dust', at: [0, 0.005, -0.05], size: 0.025, rise: 0.05, rate: 0.5, spread: 0.03 });
}

/** A ring road on the rim, a charging dock in the gap and two haulers driving around. */
function autoHaulers(b: ModelBuilder, t: Tones, angle: number) {
  const ROAD = R - 0.055;
  b.torus('body', t.dark, ROAD, 0.032, { at: [0, H, 0], seg: 72, scale: [1, 0.12, 1] });
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    const p0 = polar(ROAD, a, H + 0.0045);
    const p1 = polar(ROAD, a + 0.07, H + 0.0045);
    b.strip(t.glow, p0, p1, 0.003, { mode: 'blink', speed: 0.6, phase: k / 36 });
  }
  // Charging dock in the gap, over the road.
  const p = polar(ROAD, angle, H);
  const yaw = faceCenter(angle);
  for (const s of [-1, 1]) {
    const q = polar(0.055, angle + Math.PI / 2, 0);
    b.prism('body', t.hull, 4, 0.012, 0.09, {
      at: [p[0] + s * q[0] * 1.2, H, p[2] + s * q[2] * 1.2],
      rot: [0, yaw + Math.PI / 4, 0],
    });
  }
  b.box('body', t.frame, [0.15, 0.012, 0.07], {
    at: [p[0], H + 0.09, p[2]],
    rot: [0, yaw + Math.PI / 2, 0],
  });
  b.box('lights', t.glow, [0.13, 0.002, 0.05], {
    at: [p[0], H + 0.089, p[2]],
    rot: [0, yaw + Math.PI / 2, 0],
    blink: { mode: 'pulse', speed: 0.5 },
  });
  b.beam(t.glow, [p[0], H + 0.088, p[2]], [0, -1, 0], 0.09, 0.07);
  for (const start of [0, Math.PI])
    b.part(
      [0, H + 0.004, 0],
      { kind: 'spin', axis: 'y', speed: 0.28 },
      (o) =>
        o.part(
          [ROAD, 0, 0],
          { kind: 'bob', axis: 'y', speed: 9, amp: 0.0015 },
          (h) => hauler(h, t),
          { rot: [0, Math.PI, 0] },
        ),
      { rot: [0, start + angle, 0] },
    );
}

/** A hologram projector: a ring of light with flickering fighters and targets turning in it. */
function holoTraining(b: ModelBuilder, t: Tones, angle: number) {
  const p = polar(BASE_R, angle, H);
  b.prism('body', t.frame, 8, 0.085, 0.02, { at: p, rTop: 0.08 });
  b.prism('body', t.hull, 8, 0.05, 0.012, { at: [p[0], H + 0.02, p[2]] });
  b.band(t.glow, 0.081, 0.004, [p[0], H + 0.016, p[2]], { mode: 'pulse', speed: 0.9 }, 8);
  b.disc('lights', t.glow, 0.045, {
    at: [p[0], H + 0.033, p[2]],
    seg: 8,
    blink: { mode: 'flicker', speed: 0.7 },
  });
  b.part([p[0], H + 0.035, p[2]], { kind: 'spin', axis: 'y', speed: 0.5 }, (h) => {
    h.cyl('beams', t.glow, 0.075, 0.05, 0.16, { open: true, seg: 20 });
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3;
      const f = polar(0.035, a, 0);
      h.capsule('lights', t.glow, 0.008, 0.03, {
        at: [f[0], 0.04, f[2]],
        blink: { mode: 'flicker', speed: 0.8 },
      });
      h.sphere('lights', t.glow, 0.008, {
        at: [f[0], 0.074, f[2]],
        seg: 6,
        blink: { mode: 'flicker', speed: 0.8 },
      });
    }
    h.holo(t.glow, 0.04, 0.04, { at: [0, 0.1, 0.06] });
    h.holo(t.glow, 0.04, 0.04, { at: [0, 0.1, -0.06], rot: [0, Math.PI, 0] });
  });
}

type UpgradeModel = (b: ModelBuilder, t: Tones, angle: number) => void;

/** Model per upgrade type; a new upgrade won't compile without one. */
const UPGRADE_MODELS: Record<UpgradeId, UpgradeModel> = {
  perimeterWall,
  defenseTurret,
  fusionCell,
  cropDrones,
  autoHaulers,
  holoTraining,
};

/** Is this building drawn by `upgradeModel`? */
export function isUpgradeModel(id: BuildingId): id is UpgradeId {
  return id in UPGRADE_MODELS;
}

const cache = new Map<string, ModelSpec>();

/** An upgrade standing in the gap at `angle` of a district plate, in the palette's colors. */
export function upgradeModel(id: UpgradeId, angle: number, palette: ModelPalette): ModelSpec {
  const key = `${id}:${angle.toFixed(4)}:${paletteKey(palette)}`;
  let spec = cache.get(key);
  if (!spec) {
    const b = new ModelBuilder(97 + id.length);
    UPGRADE_MODELS[id](b, tones(palette), angle);
    spec = b.build();
    cache.set(key, spec);
  }
  return spec;
}
