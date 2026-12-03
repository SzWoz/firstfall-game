/**
 * One merged model per city (docs/city-rework.md, "Models"): streets and plazas draped on the
 * ground, the colony lander, a landmark for every city building (in build order, each on the
 * free lot nearest its preferred ring), and filler blocks that get denser and taller with the
 * city level: the built share of the lots grows from about a fifth (level 1) to all of them
 * (level 5), and each lot's class falls from the city level in the core to lower classes at
 * the edge. Every building stands upright on its own sunk foundation at the ground height of
 * its lot, so the city follows the terrain. Air traffic rings, drones and the shield dome are
 * moving parts. Built once per (city cell, level, buildings, palette) and cached. Visual only.
 */
import { BufferAttribute, BufferGeometry, Euler, Quaternion, Vector3 } from 'three';
import type { BuildingId, City, PlanetMap } from '@firstfall/sim/types';
import { cityLevel } from '@firstfall/sim/queries';
import {
  ModelBuilder,
  mix,
  shade,
  type Anim,
  type EmitterSpec,
  type ModelSpec,
  type V3,
} from '../models/kit';
import { paletteKey, tones, type ModelPalette, type Tones } from '../models/palette';
import type { PlanetSurface } from '../planet/surface';
import { cityLayout, LOT_HALF, ROAD_HALF, type CityLayout, type Lot } from './layout';
import { padColor, pickFiller } from './filler';
import { colonyLander, LANDMARK_HALF, LANDMARK_RING, LANDMARKS, landmarkTier } from './landmarks';

/** Share of the lots built at each city level. */
const FILL = [0.28, 0.5, 0.7, 0.88, 1];
/** Lots within this distance of a landmark's lot are cleared for it. */
const LANDMARK_CLEAR = 0.34;
/** Lift of streets and plazas above the ground (they sit on it like a thin cast layer). */
export const PAVE_LIFT = 0.012;

const Y = new Vector3(0, 1, 0);

/** Orientation of a lot: upright along the planet's radius there, turned by its yaw. */
export function lotFrame(layout: CityLayout, at: V3, yaw: number) {
  const up = new Vector3(
    at[0] - layout.core[0],
    at[1] - layout.core[1],
    at[2] - layout.core[2],
  ).normalize();
  const q = new Quaternion()
    .setFromUnitVectors(Y, up)
    .multiply(new Quaternion().setFromAxisAngle(Y, yaw));
  const e = new Euler().setFromQuaternion(q, 'XYZ');
  const rot: V3 = [e.x, e.y, e.z];
  const toCity = (p: V3): V3 => {
    const v = new Vector3(...p).applyQuaternion(q);
    return [at[0] + v.x, at[1] + v.y, at[2] + v.z];
  };
  return { rot, toCity };
}

/** Draws `build` on a lot frame, routing its parts and emitters through the city builder. */
export function onLot(
  b: ModelBuilder,
  layout: CityLayout,
  at: V3,
  yaw: number,
  build: (
    g: ModelBuilder,
    part: (at: V3, anim: Anim, build: (b: ModelBuilder) => void) => void,
    emit: (e: EmitterSpec) => void,
  ) => void,
) {
  const { rot, toCity } = lotFrame(layout, at, yaw);
  const parts: [V3, Anim, (b: ModelBuilder) => void][] = [];
  const emits: EmitterSpec[] = [];
  b.group({ at, rot }, (g) =>
    build(
      g,
      (p, anim, fn) => parts.push([p, anim, fn]),
      (e) => emits.push(e),
    ),
  );
  for (const [p, anim, fn] of parts) b.part(toCity(p), anim, fn, { rot });
  for (const e of emits) b.emit({ ...e, at: toCity(e.at) });
}

/** A ribbon of `half` width along `path`, draped on the ground, with skirts into it. */
export function street(layout: CityLayout, path: V3[], half: number, lift: number): BufferGeometry {
  const pos: number[] = [];
  const left: V3[] = [];
  const right: V3[] = [];
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)] as V3;
    const c = path[Math.min(path.length - 1, i + 1)] as V3;
    let dx = c[0] - a[0];
    let dz = c[2] - a[2];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const p = path[i] as V3;
    const L = layout.ground(p[0] - dz * half, p[2] + dx * half);
    const R = layout.ground(p[0] + dz * half, p[2] - dx * half);
    left.push([L[0], L[1] + lift, L[2]]);
    right.push([R[0], R[1] + lift, R[2]]);
  }
  const tri = (a: V3, b: V3, c: V3) => pos.push(...a, ...b, ...c);
  const down = (p: V3): V3 => [p[0], p[1] - 0.05, p[2]];
  for (let i = 0; i + 1 < path.length; i++) {
    const l0 = left[i] as V3;
    const l1 = left[i + 1] as V3;
    const r0 = right[i] as V3;
    const r1 = right[i + 1] as V3;
    tri(l0, r1, r0);
    tri(l0, l1, r1);
    tri(l0, down(l1), l1);
    tri(l0, down(l0), down(l1));
    tri(r0, r1, down(r1));
    tri(r0, down(r1), down(r0));
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return g;
}

/** A plaza draped on the ground from its sampled rings (center fan + rings + skirt). */
export function plazaGeometry(center: V3, rings: V3[][], lift: number): BufferGeometry {
  const pos: number[] = [];
  const up = (p: V3): V3 => [p[0], p[1] + lift, p[2]];
  const c = up(center);
  const tri = (a: V3, b: V3, d: V3) => pos.push(...a, ...b, ...d);
  const first = rings[0] as V3[];
  const n = first.length;
  for (let i = 0; i < n; i++) tri(c, up(first[(i + 1) % n] as V3), up(first[i] as V3));
  for (let k = 0; k + 1 < rings.length; k++) {
    const a = rings[k] as V3[];
    const b = rings[k + 1] as V3[];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(up(a[i] as V3), up(a[j] as V3), up(b[j] as V3));
      tri(up(a[i] as V3), up(b[j] as V3), up(b[i] as V3));
    }
  }
  const outer = rings[rings.length - 1] as V3[];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = up(outer[i] as V3);
    const b = up(outer[j] as V3);
    const lo = (p: V3): V3 => [p[0], p[1] - 0.05, p[2]];
    tri(a, lo(b), b);
    tri(a, lo(a), lo(b));
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return g;
}

/** Streets, plazas and their lights. */
function drawGround(b: ModelBuilder, layout: CityLayout, t: Tones, level: number, reach: number) {
  const paving = level <= 1 ? mix(t.frame, t.dirt, 0.45) : shade(t.frame, 0.78);
  const plaza = mix(paving, t.hull, 0.12);
  for (const whole of layout.roads) {
    // Streets reach as far as the built-up area.
    const path = whole.path.filter((p) => Math.hypot(p[0], p[2]) <= reach);
    if (path.length < 2) continue;
    const road = { ...whole, path };
    const half = road.kind === 'outer' ? ROAD_HALF * 0.8 : ROAD_HALF;
    b.add('body', street(layout, road.path, half, PAVE_LIFT), paving, { flat: true });
    if (level >= 2) {
      // Lit center dashes.
      for (let i = 0; i + 1 < road.path.length; i += 2) {
        const p = road.path[i] as V3;
        const q = road.path[i + 1] as V3;
        b.strip(
          mix(t.glow, t.frame, 0.35),
          [p[0], p[1] + PAVE_LIFT + 0.002, p[2]],
          [p[0] + (q[0] - p[0]) * 0.6, q[1] + PAVE_LIFT + 0.002, p[2] + (q[2] - p[2]) * 0.6],
          0.006,
          { mode: 'steady' },
        );
      }
    }
    if (level >= 3) {
      // Light posts along the street.
      for (let i = 1; i < road.path.length - 1; i += 3) {
        const p = road.path[i] as V3;
        const q = road.path[i + 1] as V3;
        const dx = q[0] - p[0];
        const dz = q[2] - p[2];
        const l = Math.hypot(dx, dz) || 1;
        const s = i % 2 ? 1 : -1;
        const x = p[0] + (-dz / l) * (half + 0.012) * s;
        const z = p[2] + (dx / l) * (half + 0.012) * s;
        const g = layout.ground(x, z);
        b.strut('metal', t.frame, [x, g[1], z], [x, g[1] + 0.05, z], 0.004);
        b.sphere('lights', t.window, 0.006, { at: [x, g[1] + 0.052, z], seg: 6 });
      }
    }
  }
  for (const p of layout.plazas) {
    // Squares come with the town: the central one at level 2, the others at level 3.
    if (level < (p.center ? 2 : 3)) continue;
    b.add('body', plazaGeometry(p.at, p.rings, PAVE_LIFT + 0.001), plaza, { flat: true });
    const outer = p.rings[p.rings.length - 1] as V3[];
    {
      // A lit rim (dashed at the outer plazas).
      for (let i = 0; i < outer.length; i++) {
        if (!p.center && i % 2) continue;
        const a = outer[i] as V3;
        const c = outer[(i + 1) % outer.length] as V3;
        b.strip(
          t.glow,
          [a[0], a[1] + PAVE_LIFT + 0.003, a[2]],
          [c[0], c[1] + PAVE_LIFT + 0.003, c[2]],
          0.006,
          { mode: 'pulse', speed: 0.25, phase: i / outer.length },
        );
      }
    }
  }
}

/** Picks each landmark's lot (build order) and the lots it clears. */
/**
 * Picks each landmark's lot, in order: the free lot closest to its preferred ring (0 the
 * center, 1 the edge) with its whole neighborhood (`clear`) free and fairly level; the lots
 * around it are cleared for it.
 */
export function placeLandmarks<K>(
  layout: CityLayout,
  wanted: readonly (readonly [K, number])[],
  clear: number,
  minNear = 4,
) {
  const taken = new Set<number>();
  const placed: { id: K; lot: Lot; cleared: Lot[] }[] = [];
  for (const [id, ring] of wanted) {
    const target = ring * layout.radius;
    let best: Lot | undefined;
    let bestScore = Infinity;
    for (const lot of layout.lots) {
      if (taken.has(lot.index)) continue;
      const near = layout.lots.filter(
        (o) => Math.hypot(o.at[0] - lot.at[0], o.at[2] - lot.at[2]) < clear,
      );
      // A landmark needs its whole neighborhood free and fairly level.
      if (near.some((o) => taken.has(o.index)) || near.length < minNear) continue;
      const lo = Math.min(...near.map((o) => o.low));
      const hi = Math.max(...near.map((o) => o.high));
      const score = Math.abs(lot.dist - target) + (hi - lo) * 2 + lot.r[1] * 0.12;
      if (score < bestScore) {
        bestScore = score;
        best = lot;
      }
    }
    if (!best) continue;
    const pick = best;
    const cleared = layout.lots.filter(
      (o) => Math.hypot(o.at[0] - pick.at[0], o.at[2] - pick.at[2]) < clear,
    );
    for (const o of cleared) taken.add(o.index);
    placed.push({ id, lot: pick, cleared });
  }
  return { placed, taken };
}

/** A foundation pad sunk into the ground under a footprint of half size `half`. */
export function foundation(
  g: ModelBuilder,
  color: ReturnType<typeof mix>,
  lot: { low: number; high: number; at: V3 },
  half: number,
  glow?: ReturnType<typeof mix>,
) {
  const bottom = lot.low - lot.at[1] - 0.06;
  const top = lot.high - lot.at[1] + 0.012;
  g.bbox('body', color, [half * 2, top - bottom, half * 2], 0.008, { at: [0, bottom, 0] });
  if (glow)
    g.box('lights', glow, [half * 2 + 0.003, 0.003, half * 2 + 0.003], { at: [0, top - 0.006, 0] });
  return top;
}

function buildCity(
  surface: PlanetSurface,
  map: PlanetMap,
  city: City,
  palette: ModelPalette,
): ModelSpec {
  const layout = cityLayout(surface, map, city.pos);
  const level = cityLevel(city);
  const t = tones(palette);
  const b = new ModelBuilder(city.pos * 7 + 13);
  const fill = FILL[level - 1] ?? 1;
  const reach = Math.max(0, ...layout.lots.filter((l) => l.rank < fill).map((l) => l.dist)) + 0.15;
  drawGround(b, layout, t, level, reach);

  // Landmarks: the lander, then the city buildings in build order.
  const tier = landmarkTier(level);
  const wanted: [BuildingId | 'lander', number][] = [
    ['lander', 0],
    ...city.buildings
      .filter((id) => LANDMARKS[id])
      .map((id): [BuildingId, number] => [id, LANDMARK_RING[id] ?? 0.5]),
  ];
  const { placed, taken } = placeLandmarks(layout, wanted, LANDMARK_CLEAR);
  for (const { id, lot, cleared } of placed) {
    const model = id === 'lander' ? colonyLander : LANDMARKS[id];
    if (!model) continue;
    const span = {
      at: lot.at,
      low: Math.min(...cleared.map((o) => o.low)),
      high: Math.max(...cleared.map((o) => o.high)),
    };
    onLot(b, layout, lot.at, lot.yaw, (g, part, emit) => {
      const top = foundation(
        g,
        padColor(t, level),
        span,
        LANDMARK_HALF,
        level >= 2 ? t.glow : undefined,
      );
      g.group({ at: [0, top, 0] }, (m) =>
        model(m, {
          t,
          tier,
          part: (p, anim, fn) => part([p[0], p[1] + top, p[2]], anim, fn),
          emit: (e) => emit({ ...e, at: [e.at[0], e.at[1] + top, e.at[2]] }),
        }),
      );
    });
  }

  // Filler: the built share of the lots, densest in the core.
  const spread = Math.min(level - 1, 2);
  const tall: { at: V3; h: number }[] = [];
  for (const lot of layout.lots) {
    if (taken.has(lot.index) || lot.rank >= fill) continue;
    // Open yards between the first buildings of a young colony.
    if (level <= 2 && lot.r[3] < 0.22) continue;
    const u = lot.rank / fill;
    let cls = level - Math.floor(u * (spread + 1));
    if (lot.r[1] < 0.18) cls -= 1;
    cls = Math.max(1, Math.min(level, cls));
    const hk = (1 - u) * (0.55 + 0.45 * lot.r[2]);
    const filler = pickFiller(cls, lot.r[0]);
    const yaw = lot.yaw + (cls <= 2 ? Math.round(lot.r[3] * 3) * (Math.PI / 2) : 0);
    onLot(b, layout, lot.at, yaw, (g, part) => {
      const top = foundation(
        g,
        padColor(t, cls),
        lot,
        LOT_HALF + 0.012,
        cls >= 3 ? mix(t.glow, t.frame, 0.3) : undefined,
      );
      let h = 0;
      g.group({ at: [0, top, 0] }, (m) => {
        h = filler(m, {
          t,
          hk,
          r: lot.r,
          part: (p, anim, fn) => part([p[0], p[1] + top, p[2]], anim, fn),
        });
      });
      if (cls >= 3) tall.push({ at: [lot.at[0], lot.at[1] + top, lot.at[2]], h });
    });
  }

  // Skybridges between neighboring towers.
  if (level >= 3) {
    for (let i = 0; i < tall.length; i++) {
      for (let j = i + 1; j < tall.length; j++) {
        const a = tall[i] as { at: V3; h: number };
        const c = tall[j] as { at: V3; h: number };
        const d = Math.hypot(a.at[0] - c.at[0], a.at[2] - c.at[2]);
        if (d > 0.34 || b.rand() > 0.35) continue;
        const y = Math.min(a.h, c.h) * b.range(0.4, 0.75);
        const p: V3 = [a.at[0], a.at[1] + y, a.at[2]];
        const q: V3 = [c.at[0], c.at[1] + y, c.at[2]];
        b.strut('glass', t.window, p, q, 0.026);
        b.strut('lights', t.glow, [p[0], p[1] - 0.012, p[2]], [q[0], q[1] - 0.012, q[2]], 0.004);
      }
    }
  }

  // Air traffic: rings of hover cars circling the city, more lanes with each level.
  const hub = layout.plazas[0]?.at ?? [0, 0, 0];
  for (let k = 0; k < level - 2; k++) {
    const r = 1.05 + k * 0.45;
    const cars = 8 + level * 3;
    const dir = k % 2 ? -1 : 1;
    b.part(
      [hub[0], hub[1] + 0.38 + k * 0.22, hub[2]],
      { kind: 'spin', axis: 'y', speed: dir * (0.18 - k * 0.03) },
      (p) => {
        for (let i = 0; i < cars; i++) {
          const a = (i / cars) * Math.PI * 2 + p.range(-0.15, 0.15);
          const rr = r + p.range(-0.08, 0.08);
          const y = p.range(-0.03, 0.03);
          p.group(
            {
              at: [Math.cos(a) * rr, y, Math.sin(a) * rr],
              rot: [0, -a + (dir > 0 ? Math.PI : 0), 0],
            },
            (c) => {
              c.capsule('body', i % 3 ? t.hull : t.accent, 0.008, 0.02, {
                rot: [Math.PI / 2, 0, 0],
              });
              c.sphere('glass', t.window, 0.006, { at: [0, 0.004, 0.008], seg: 6 });
              c.sphere('lights', '#ff3b3b', 0.004, { at: [0, 0, -0.018], seg: 6 });
              c.sphere('lights', t.glow, 0.004, { at: [0, 0, 0.018], seg: 6 });
            },
          );
        }
        // Faint lane markers at the top levels.
        if (level >= 5) p.torus('beams', t.glow, r, 0.004, { seg: 64 });
      },
    );
  }

  // Drones over the core.
  if (level >= 4) {
    for (let i = 0; i < level * 2; i++) {
      const a = b.range(0, Math.PI * 2);
      const d = b.range(0.4, 1.6);
      const at: V3 = [Math.cos(a) * d, hub[1] + b.range(0.5, 1.1), Math.sin(a) * d];
      b.part(at, { kind: 'spin', axis: 'y', speed: b.range(0.4, 1) * (i % 2 ? 1 : -1) }, (p) => {
        p.part(
          [b.range(0.05, 0.12), 0, 0],
          { kind: 'bob', axis: 'y', speed: 1.3, amp: 0.015 },
          (q) => {
            q.sphere('body', t.hull, 0.01, { scale: [1.3, 0.6, 1.3], seg: 8 });
            q.torus('metal', t.frame, 0.016, 0.002, { seg: 10 });
            q.sphere('lights', t.glow, 0.0035, {
              at: [0, -0.006, 0],
              seg: 6,
              blink: { mode: 'blink', speed: 1.4 },
            });
          },
        );
      });
    }
  }

  // A holo emblem turning high over the central plaza.
  if (level >= 3) {
    b.part(
      [hub[0], hub[1] + 0.95 + level * 0.08, hub[2]],
      { kind: 'spin', axis: 'y', speed: 0.3 },
      (p) => {
        p.torus('lights', t.glow, 0.16, 0.004, { seg: 40, blink: { mode: 'pulse', speed: 0.5 } });
        p.torus('lights', t.accent, 0.12, 0.003, { rot: [Math.PI / 2, 0, 0], seg: 32 });
        p.holo(t.glow, 0.12, 0.12);
      },
    );
  }

  // The shield dome of a shield pylon: a faint lattice over the whole city.
  if (city.buildings.includes('shieldPylon')) {
    const R = layout.radius + 0.35;
    const glow = mix('#818cf8', t.glow, 0.3);
    b.part([hub[0], hub[1], hub[2]], { kind: 'spin', axis: 'y', speed: 0.03 }, (p) => {
      for (let k = 1; k <= 5; k++) {
        const lat = (k / 6) * (Math.PI / 2);
        p.torus('beams', glow, R * Math.cos(lat), 0.006, {
          at: [0, R * Math.sin(lat) * 0.45, 0],
          seg: 64,
        });
      }
      // Meridians.
      for (let k = 0; k < 12; k++) {
        const th = (k / 12) * Math.PI * 2;
        const pt = (phi: number): V3 => [
          R * Math.cos(phi) * Math.cos(th),
          R * Math.sin(phi) * 0.45,
          R * Math.cos(phi) * Math.sin(th),
        ];
        for (let i = 0; i < 8; i++)
          p.strut(
            'beams',
            glow,
            pt((i / 8) * (Math.PI / 2)),
            pt(((i + 1) / 8) * (Math.PI / 2)),
            0.008,
          );
      }
    });
  }

  return b.build();
}

const cache = new WeakMap<PlanetSurface, Map<string, ModelSpec>>();

/** The model of a city (cached per surface, level, buildings and palette). */
export function cityModel(
  surface: PlanetSurface,
  map: PlanetMap,
  city: City,
  palette: ModelPalette,
): ModelSpec {
  let perSurface = cache.get(surface);
  if (!perSurface) cache.set(surface, (perSurface = new Map()));
  const key = `${city.pos}:${cityLevel(city)}:${city.buildings.join(',')}:${paletteKey(palette)}`;
  let spec = perSurface.get(key);
  if (!spec) {
    spec = buildCity(surface, map, city, palette);
    perSurface.set(key, spec);
  }
  return spec;
}
