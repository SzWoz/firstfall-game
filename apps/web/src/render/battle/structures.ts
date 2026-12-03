/**
 * Procedural models of the battlefield's built and geological obstacles that need more than an
 * instanced mesh: perimeter wall segments, wall gate pylons, geothermal vent stacks and a
 * fallback district block. Built with the model kit in model units (a battle cell is about
 * 1 / BATTLE_MODEL_SCALE wide there), cached per palette. Visual only.
 */
import { ModelBuilder, type ModelSpec } from '../models/kit';
import { paletteKey, tones, type ModelPalette } from '../models/palette';

/** World units per model unit on the battlefield (a building slot model fills about a cell). */
export const BATTLE_MODEL_SCALE = 3.8;

const cache = new Map<string, ModelSpec>();
function cached(key: string, build: (b: ModelBuilder) => void): ModelSpec {
  let spec = cache.get(key);
  if (!spec) {
    const b = new ModelBuilder(key.length * 31 + 7);
    build(b);
    spec = b.build();
    cache.set(key, spec);
  }
  return spec;
}

/**
 * One wall segment, as long as a battle cell is wide, running along x (the ring's tangent),
 * outer face towards +z: a faceted armored barrier on a footing with buttresses, a glowing trim
 * band and a red beacon on the pylon.
 */
export function wallSegmentModel(palette: ModelPalette): ModelSpec {
  return cached(`wall:${paletteKey(palette)}`, (b) => {
    const t = tones(palette);
    const L = 0.5;
    b.bbox('body', t.dark, [L, 0.035, 0.16], 0.01);
    b.bbox('body', t.hullShade, [L, 0.2, 0.1], 0.012, { at: [0, 0.03, 0] });
    b.bbox('metal', t.frame, [L * 0.98, 0.03, 0.12], 0.008, { at: [0, 0.23, 0] });
    for (const x of [-L / 2 + 0.03, 0, L / 2 - 0.03]) {
      b.bbox('metal', t.frame, [0.05, 0.28, 0.13], 0.01, { at: [x, 0, 0] });
      b.box('body', t.accent, [0.052, 0.02, 0.132], { at: [x, 0.17, 0] });
    }
    for (const side of [-1, 1]) {
      b.strip(
        t.glow,
        [-L / 2 + 0.05, 0.19, side * 0.052],
        [L / 2 - 0.05, 0.19, side * 0.052],
        0.006,
        {
          mode: 'steady',
        },
      );
      // Panel seams.
      for (const x of [-0.12, 0.12])
        b.box('metal', t.dark, [0.006, 0.15, 0.004], { at: [x, 0.05, side * 0.051] });
    }
    b.sphere('lights', '#ff3b30', 0.012, { at: [0, 0.3, 0], blink: { mode: 'blink', speed: 0.6 } });
  });
}

/** A gate: two pylons with emitter heads (the shield door appears when the gate is sealed). */
export function gateModel(palette: ModelPalette): ModelSpec {
  return cached(`gate:${paletteKey(palette)}`, (b) => {
    const t = tones(palette);
    for (const x of [-0.22, 0.22]) {
      b.bbox('body', t.hullShade, [0.06, 0.32, 0.08], 0.01, { at: [x, 0, 0] });
      b.box('metal', t.frame, [0.07, 0.03, 0.09], { at: [x, 0.32, 0] });
      b.band(t.glow, 0.022, 0.012, [x, 0.25, 0], { mode: 'pulse', speed: 0.8 });
    }
    b.box('body', t.accent, [0.5, 0.008, 0.02], { at: [0, 0.002, 0.05] });
    b.box('body', t.accent, [0.5, 0.008, 0.02], { at: [0, 0.002, -0.05] });
  });
}

/** A geothermal vent stack: a rock cone with glowing fissures, venting steam. */
export function ventModel(): ModelSpec {
  return cached('vent', (b) => {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const r = 0.09 + b.range(0, 0.03);
      b.rock('body', i % 2 ? '#4a3f38' : '#5a4c42', 0.07 + b.range(0, 0.03), {
        at: [Math.cos(a) * r, 0.04 + b.range(0, 0.04), Math.sin(a) * r],
        flat: true,
      });
    }
    b.cyl('body', '#3d332d', 0.05, 0.12, 0.22, { seg: 7, flat: true });
    b.cyl('lights', '#ff7a1a', 0.045, 0.045, 0.012, {
      at: [0, 0.215, 0],
      blink: { mode: 'pulse', speed: 0.5 },
    });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      b.strip(
        '#ff5a0a',
        [Math.cos(a) * 0.1, 0.02, Math.sin(a) * 0.1],
        [Math.cos(a) * 0.06, 0.18, Math.sin(a) * 0.06],
        0.006,
        {
          mode: 'pulse',
          speed: 0.7,
          phase: i / 3,
        },
      );
    }
    b.emit({
      kind: 'steam',
      at: [0, 0.23, 0],
      count: 18,
      rise: 0.6,
      size: 0.06,
      grow: 2.5,
      spread: 0.05,
    });
  });
}

/** A district block (when the slot's building can't be told): a prefab hall with lit windows. */
export function blockModel(palette: ModelPalette, tier: number): ModelSpec {
  return cached(`block:${tier}:${paletteKey(palette)}`, (b) => {
    const t = tones(palette);
    const worn = tier <= 1;
    b.bbox('body', worn ? t.worn : t.hull, [0.3, 0.14, 0.22], 0.015);
    b.bbox('metal', t.frame, [0.32, 0.02, 0.24], 0.006, { at: [0, 0.14, 0] });
    if (!worn) b.strip(t.glow, [-0.15, 0.1, 0.112], [0.15, 0.1, 0.112], 0.005);
    b.windows([0.3, 0.14, 0.22], [0, 0, 0], {
      faces: ['front', 'back'],
      rows: 2,
      cols: 5,
      band: [0.3, 0.85],
    });
    b.cyl('metal', t.frame, 0.004, 0.004, 0.12, { at: [0.11, 0.16, -0.06] });
    b.sphere('lights', '#ff3b30', 0.008, { at: [0.11, 0.28, -0.06], blink: { mode: 'blink' } });
  });
}

/**
 * An alien nest: a lumpy chitin mound with ribbed spires, translucent egg sacs and pulsing
 * bioluminescent pods, breathing out spores.
 */
export function nestModel(): ModelSpec {
  return cached('nest', (b) => {
    const chitin = '#3b2440';
    const flesh = '#6d2f6b';
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + b.range(0, 0.4);
      const r = i === 0 ? 0 : 0.16 + b.range(0, 0.08);
      b.rock('body', i % 2 ? chitin : flesh, i === 0 ? 0.2 : 0.09 + b.range(0, 0.05), {
        at: [Math.cos(a) * r, i === 0 ? 0.08 : 0.03, Math.sin(a) * r],
        scale: [1, 0.7, 1],
        flat: true,
      });
    }
    b.dome('body', flesh, 0.2, { at: [0, 0.06, 0], scale: [1, 0.9, 1] });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      const lean = 0.25 + b.range(0, 0.2);
      b.cone('body', chitin, 0.035, 0.32 + b.range(0, 0.12), {
        at: [Math.cos(a) * 0.13, 0.08, Math.sin(a) * 0.13],
        rot: [Math.sin(a) * lean, 0, -Math.cos(a) * lean],
        seg: 6,
        flat: true,
      });
    }
    for (let i = 0; i < 7; i++) {
      const a = b.range(0, Math.PI * 2);
      const r = 0.12 + b.range(0, 0.14);
      b.sphere('glass', '#c084fc', 0.03 + b.range(0, 0.02), {
        at: [Math.cos(a) * r, 0.05 + b.range(0, 0.06), Math.sin(a) * r],
        seg: 8,
      });
      b.sphere('lights', '#f0abfc', 0.014, {
        at: [Math.cos(a) * r, 0.05 + b.range(0, 0.06), Math.sin(a) * r],
        blink: { mode: 'pulse', speed: 0.5 + b.range(0, 0.5) },
      });
    }
    b.emit({
      kind: 'mist',
      at: [0, 0.24, 0],
      count: 16,
      rise: 0.35,
      size: 0.05,
      grow: 2,
      spread: 0.12,
      color: '#d8b4fe',
      opacity: 0.35,
    });
  });
}
