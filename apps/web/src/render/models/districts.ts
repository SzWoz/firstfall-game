/**
 * District plates by level: the ground a district stands on. Level 1 is a bare, makeshift plate
 * with the building pads and nothing else; level 2 is a finished deck with paths, a center pad
 * and trim lights; level 3 adds light rings, pylons and a hologram emblem. Everything else on
 * the plate comes from buildings (slots) and upgrades (the gaps between slots, see upgrades.ts).
 * Buildings stand within 0.24 of their slot center; the center (units stand there) stays clear.
 * A new district type won't compile without an entry in `DISTRICT_GROUND`.
 */
import { DISTRICTS } from '@firstfall/sim/data/districts';
import type { DistrictId } from '@firstfall/sim/types';
import { Color } from 'three';
import { DISTRICT_PLATE_HEIGHT, DISTRICT_PLATE_RADIUS } from '../planet/placement';
import { faceCenter, ModelBuilder, polar, shade, slotAngle, type ModelSpec } from './kit';
import { paletteKey, tones, type ModelCtx, type ModelPalette } from './palette';

const H = DISTRICT_PLATE_HEIGHT;
const R = DISTRICT_PLATE_RADIUS;
/** Slot ring radius (see `slotOffset`). */
const SLOT_R = 0.4;
/** Radius kept clear at the center for units. */
const CENTER = 0.17;

/** Ground of a makeshift (level 1) plate per district type. */
const DISTRICT_GROUND: Record<DistrictId, string> = {
  habitat: '#8a857b',
  farm: '#6b4e33',
  mine: '#6e6257',
  barracks: '#7b7468',
};

function makeshift(b: ModelBuilder, { t }: ModelCtx, id: DistrictId, n: number) {
  const ground = new Color(DISTRICT_GROUND[id]);
  b.cyl('body', shade(ground, 0.7), R + 0.02, R + 0.07, 0.3, { at: [0, -0.3, 0], seg: 28 });
  b.cyl('body', ground, R - 0.01, R + 0.02, H, { seg: 28 });
  // Scuffs and patches: the ground was levelled, nothing more.
  for (let k = 0; k < 9; k++) {
    const p = polar(b.range(0.2, 0.62), b.range(0, Math.PI * 2), H + 0.0005);
    b.disc('body', shade(ground, b.range(0.82, 0.95)), b.range(0.04, 0.09), { at: p, seg: 9 });
  }
  for (let i = 0; i < n; i++) {
    const a = slotAngle(i, n);
    b.prism('body', t.worn, 6, 0.235, 0.012, {
      at: polar(SLOT_R, a, H),
      rot: [0, a + b.range(-0.2, 0.2), 0],
    });
  }
}

function finished(b: ModelBuilder, { t, tier }: ModelCtx, id: DistrictId, n: number) {
  const mark = new Color(DISTRICTS[id].color);
  b.cyl('body', t.dark, R + 0.02, R + 0.07, 0.3, { at: [0, -0.3, 0], seg: 40 });
  b.cyl('body', t.frame, R, R + 0.02, H, { seg: 40 });
  // Faction paint on the rim and a metal cap.
  b.cyl('body', t.accent, R + 0.012, R + 0.018, 0.022, { at: [0, H - 0.04, 0], seg: 40 });
  b.torus('metal', t.metal, R - 0.004, 0.01, { at: [0, H, 0], seg: 56 });
  b.torus('lights', t.glow, R - 0.022, 0.003, { at: [0, H + 0.002, 0], seg: 56 });
  // Inlaid deck rings.
  b.torus('body', t.frameLight, 0.6, 0.006, { at: [0, H, 0], seg: 48 });
  b.torus('body', t.frameLight, 0.27, 0.004, { at: [0, H, 0], seg: 40 });
  // Center pad with the district's mark.
  b.prism('body', t.frameLight, 6, CENTER, 0.006, { at: [0, H, 0] });
  b.torus('lights', mark, CENTER - 0.025, 0.004, { at: [0, H + 0.007, 0], seg: 6 });
  for (let k = 0; k < 6; k++)
    b.sphere('lights', t.glow, 0.007, {
      at: polar(CENTER - 0.005, (k * Math.PI) / 3 + Math.PI / 6, H + 0.007),
      seg: 6,
      blink: { mode: 'pulse', speed: 0.4, phase: k / 6 },
    });
  for (let i = 0; i < n; i++) {
    const a = slotAngle(i, n);
    // Path from the center to the slot, with glow edges from level 3 on.
    b.box('body', t.hull, [0.07, 0.004, SLOT_R - CENTER], {
      at: polar(CENTER + (SLOT_R - CENTER) / 2, a, H),
      rot: [0, faceCenter(a), 0],
    });
    if (tier >= 3)
      for (const s of [-1, 1]) {
        const off = polar(0.037, a + Math.PI / 2, 0);
        const p0 = polar(CENTER, a, H + 0.004);
        const p1 = polar(SLOT_R - 0.23, a, H + 0.004);
        b.strip(
          t.glow,
          [p0[0] + s * off[0], p0[1], p0[2] + s * off[2]],
          [p1[0] + s * off[0], p1[1], p1[2] + s * off[2]],
          0.003,
        );
      }
    // Building pad with a glowing edge.
    b.prism('body', t.frameLight, 6, 0.24, 0.01, { at: polar(SLOT_R, a, H), rot: [0, a, 0] });
    b.torus('lights', shade(t.glow, 0.7), 0.24, 0.0025, {
      at: polar(SLOT_R, a, H + 0.011),
      rot: [0, a + Math.PI / 6, 0],
      seg: 6,
    });
  }
  if (tier < 3) return;
  // Level 3: chasing lights on the rim, light pylons beside the slots, a hologram emblem.
  for (let k = 0; k < 40; k++)
    b.sphere('lights', t.glow, 0.006, {
      at: polar(R + 0.019, (k / 40) * Math.PI * 2, H - 0.03),
      seg: 6,
      blink: { mode: 'blink', speed: 0.35, phase: k / 40 },
    });
  for (let i = 0; i < n; i++) {
    for (const s of [-1, 1]) {
      const a = slotAngle(i, n) + s * 0.42;
      const p = polar(R - 0.045, a, H);
      b.prism('body', t.hull, 4, 0.012, 0.12, { at: p, rTop: 0.007, rot: [0, a, 0] });
      b.sphere('lights', t.glow, 0.008, { at: [p[0], H + 0.125, p[2]], seg: 8 });
    }
  }
  b.part([0, H + 0.012, 0], { kind: 'spin', axis: 'y', speed: 0.3 }, (h) => {
    for (let k = 0; k < 6; k++) {
      const a0 = (k * Math.PI) / 3;
      const a1 = a0 + Math.PI / 4;
      h.strip(mark, polar(CENTER - 0.045, a0, 0), polar(CENTER - 0.045, a1, 0), 0.003, {
        mode: 'flicker',
        speed: 0.4,
      });
    }
  });
}

function plate(id: DistrictId, n: number, ctx: ModelCtx): ModelSpec {
  const b = new ModelBuilder(31 + id.length * 7);
  if (ctx.tier <= 1) makeshift(b, ctx, id, n);
  else finished(b, ctx, id, n);
  return b.build();
}

const cache = new Map<string, ModelSpec>();

/** The plate of a district of type `id` with `slots` slots at `level`, in the palette's colors. */
export function districtModel(
  id: DistrictId,
  slots: number,
  level: number,
  palette: ModelPalette,
): ModelSpec {
  const key = `${id}:${slots}:${level}:${paletteKey(palette)}`;
  let spec = cache.get(key);
  if (!spec) {
    spec = plate(id, slots, { t: tones(palette), tier: level });
    cache.set(key, spec);
  }
  return spec;
}
