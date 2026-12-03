/**
 * The lot layout of a city over its 7 cells (visual only, see docs/city-rework.md, "Models"):
 * a jittered lattice of building lots in the center cell's tangent frame (model units), with
 * the streets (spokes from the center plaza to the 6 neighbor plazas and on towards the
 * border) and the plazas on the 7 cell centers kept clear, so
 * units always have somewhere to stand. Every point is set on the rendered ground, so the city
 * sits on the terrain as it is: nothing is flattened. Deterministic from the city's cell.
 */
import { Quaternion, Vector3 } from 'three';
import { cellCenter, type CellId } from '@firstfall/sim/grid';
import type { PlanetMap } from '@firstfall/sim/types';
import { neighborsOf } from '@firstfall/sim/queries';
import { hash01 } from '../planet/scatter';
import { cellAnchor } from '../planet/geometry';
import { modelScale } from '../planet/placement';
import type { PlanetSurface } from '../planet/surface';
import type { V3 } from '../models/kit';

/** Lattice spacing of the lots (model units; a cell is about 1.75 across). */
export const LOT_SPACING = 0.26;
/** Half the footprint of a filler building on a lot. */
export const LOT_HALF = 0.11;
/** Half width of a street. */
export const ROAD_HALF = 0.055;
/** Radius of the plaza around a neighbor cell's center (units stand there). */
export const PLAZA_R = 0.3;
/** Radius of the central plaza. */
export const CENTER_PLAZA_R = 0.4;

export interface Lot {
  index: number;
  /** Ground point under the lot's center (local, model units). */
  at: V3;
  /** Yaw of the lot (aligned with its sector's spoke). */
  yaw: number;
  /** Lowest and highest ground under the footprint (local y). */
  low: number;
  high: number;
  /** Distance from the city center in the tangent plane. */
  dist: number;
  /** 0..1: rank by distance from the center (0 = the core). */
  rank: number;
  cell: CellId;
  /** Deterministic per-lot random numbers. */
  r: [number, number, number, number];
}

export interface Road {
  /** Points along the street, on the ground (local). */
  path: V3[];
  /** A spoke (center to a plaza) or an outer street (a plaza towards the border). */
  kind: 'spoke' | 'outer';
}

export interface Plaza {
  at: V3;
  r: number;
  /** Ground ring around the plaza (local), `PLAZA_RING` points per ring step. */
  rings: V3[][];
  center: boolean;
}

export interface CityLayout {
  lots: Lot[];
  roads: Road[];
  plazas: Plaza[];
  /** Max lot distance, for ring preferences. */
  radius: number;
  /** The planet's center in local coordinates (radial up = point - core). */
  core: V3;
  /** Projects a local (x, z) to the ground: the local point on the terrain. */
  ground: (x: number, z: number) => V3;
}

const tmpW = new Vector3();

/** Local frame of a city: its center cell's anchor, in model units. */
function frame(surface: PlanetSurface, center: CellId) {
  const { position, quaternion } = cellAnchor(surface, center);
  const inv = quaternion.clone().invert();
  const scale = modelScale(surface.cellSpacing);
  const toDir = (x: number, z: number): Vector3 =>
    tmpW
      .set(x * scale, 0, z * scale)
      .applyQuaternion(quaternion)
      .add(position)
      .normalize();
  const toLocal = (w: Vector3): V3 => {
    const v = w.clone().sub(position).applyQuaternion(inv).divideScalar(scale);
    return [v.x, v.y, v.z];
  };
  return { position, quaternion: quaternion as Quaternion, inv, scale, toDir, toLocal };
}

/** Distance from p to the segment a-b (x/z). */
function segDist(px: number, pz: number, a: V3, b: V3): number {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[2]) * dz) / l2)) : 0;
  const x = a[0] + t * dx - px;
  const z = a[2] + t * dz - pz;
  return Math.sqrt(x * x + z * z);
}

/** What a site's layout is made of (see `buildSiteLayout`). */
interface SiteSpec {
  /** Plazas (the first is the hub at the site's center). */
  plazas: (f: Helpers) => { at: V3; r: number }[];
  /** Streets: from, to, kind. */
  streets: (f: Helpers, plazas: V3[]) => [V3, V3, Road['kind']][];
  /** Lot directions: lots turn to the closest of these yaws. */
  yaws: (plazas: V3[], streets: [V3, V3, Road['kind']][]) => number[];
  /** May a lot's footprint corner (or center) at x, z on `cell` be built? */
  accept: (cell: CellId, x: number, z: number) => boolean;
  /** Lattice reach from the center. */
  reach: number;
  salt: number;
}

interface Helpers {
  ground: (x: number, z: number) => V3;
  centerLocal: (c: CellId) => V3;
}

/** A layout of lots, streets and plazas around `center` (see the file comment). */
function buildSiteLayout(surface: PlanetSurface, center: CellId, spec: SiteSpec): CityLayout {
  const f = frame(surface, center);
  const ground = (x: number, z: number): V3 => {
    const d = f.toDir(x, z);
    const r = surface.topRadius(d.x, d.y, d.z, center);
    return f.toLocal(d.clone().multiplyScalar(r));
  };
  const cellOf = (x: number, z: number): CellId => {
    const d = f.toDir(x, z);
    return surface.cellAt(d.x, d.y, d.z, center);
  };
  const centerLocal = (c: CellId): V3 => {
    const [x, y, z] = cellCenter(surface.grid, c);
    const d = new Vector3(x, y, z);
    return f.toLocal(d.multiplyScalar(surface.topRadius(x, y, z, c)));
  };
  const helpers: Helpers = { ground, centerLocal };

  const plazaSpecs = spec.plazas(helpers);
  const plazas: Plaza[] = plazaSpecs.map(({ at, r }, i) => {
    const rings: V3[][] = [];
    for (const k of [0.35, 0.7, 1]) {
      const pts: V3[] = [];
      for (let s = 0; s < 18; s++) {
        const a = (s / 18) * Math.PI * 2;
        pts.push(ground(at[0] + Math.cos(a) * r * k, at[2] + Math.sin(a) * r * k));
      }
      rings.push(pts);
    }
    return { at, r, rings, center: i === 0 };
  });
  const plazaAt = plazaSpecs.map((p) => p.at);
  const segs = spec.streets(helpers, plazaAt);
  const roads: Road[] = segs.map(([a, b, kind]) => {
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const n = Math.max(2, Math.ceil(len / 0.09));
    const path: V3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      path.push(ground(a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t));
    }
    return { path, kind };
  });
  const yaws = spec.yaws(plazaAt, segs);

  // Lots on a jittered lattice, clear of plazas and streets.
  const lots: Lot[] = [];
  const reach = spec.reach;
  const rowH = LOT_SPACING * 0.866;
  let idx = 0;
  for (let row = -Math.ceil(reach / rowH); row * rowH <= reach; row++) {
    const off = (row & 1) * LOT_SPACING * 0.5;
    for (let col = -Math.ceil(reach / LOT_SPACING) - 1; col * LOT_SPACING <= reach; col++) {
      const h = (k: number) => hash01(center, idx * 8 + k, spec.salt);
      idx++;
      const x = col * LOT_SPACING + off + (h(0) - 0.5) * 0.05;
      const z = row * rowH + (h(1) - 0.5) * 0.05;
      const dist = Math.hypot(x, z);
      if (dist > reach) continue;
      if (plazaSpecs.some(({ at, r }) => Math.hypot(x - at[0], z - at[2]) < r + LOT_HALF)) continue;
      if (segs.some(([a, b]) => segDist(x, z, a, b) < ROAD_HALF + LOT_HALF * 0.85)) continue;
      const m = LOT_HALF;
      const probes: [number, number][] = [
        [x, z],
        [x + m, z + m],
        [x - m, z + m],
        [x + m, z - m],
        [x - m, z - m],
      ];
      const cell = cellOf(x, z);
      if (!probes.every(([px, pz]) => spec.accept(cellOf(px, pz), px, pz))) continue;
      const ys = probes.map(([px, pz]) => ground(px, pz)[1]);
      // Lots on a steep slope (cliffs, river banks) stay empty.
      const low = Math.min(...ys);
      const high = Math.max(...ys);
      if (high - low > 0.16) continue;
      // Turn to the closest lot direction.
      const a = Math.atan2(x, z);
      let yaw = yaws[0] ?? 0;
      let best = Infinity;
      for (const s of yaws) {
        const d = Math.abs(Math.atan2(Math.sin(a - s), Math.cos(a - s)));
        if (d < best) {
          best = d;
          yaw = s;
        }
      }
      lots.push({
        index: lots.length,
        at: ground(x, z),
        yaw,
        low,
        high,
        dist,
        rank: 0,
        cell,
        r: [h(2), h(3), h(4), h(5)],
      });
    }
  }
  // Rank by distance, with a little noise so the edge of the built area isn't a circle.
  const order = lots
    .map((l) => ({ l, k: l.dist * (0.85 + 0.3 * l.r[0]) }))
    .sort((a, b) => a.k - b.k);
  order.forEach(({ l }, i) => (l.rank = i / Math.max(1, order.length - 1)));
  const radius = Math.max(...lots.map((l) => l.dist), 1);
  return { lots, roads, plazas, radius, core: f.toLocal(new Vector3(0, 0, 0)), ground };
}

function cached(surface: PlanetSurface, key: string, build: () => CityLayout): CityLayout {
  let perSurface = cache.get(surface);
  if (!perSurface) cache.set(surface, (perSurface = new Map()));
  let layout = perSurface.get(key);
  if (!layout) perSurface.set(key, (layout = build()));
  return layout;
}

const cache = new WeakMap<PlanetSurface, Map<string, CityLayout>>();

/** The layout of the city centered on `center` (cached per surface). */
export function cityLayout(surface: PlanetSurface, map: PlanetMap, center: CellId): CityLayout {
  return cached(surface, `c${center}`, () => {
    const ring = neighborsOf(map, center);
    const cells = new Set<CellId>([center, ...ring]);
    return buildSiteLayout(surface, center, {
      plazas: ({ ground, centerLocal }) => [
        { at: ground(0, 0), r: CENTER_PLAZA_R },
        ...ring.map((c) => ({ at: centerLocal(c), r: PLAZA_R })),
      ],
      streets: (_, [hub, ...plazaAt]) =>
        plazaAt.flatMap((p): [V3, V3, Road['kind']][] => {
          // A spoke to the neighbor plaza, then on towards the border.
          const len = Math.hypot(p[0], p[2]) || 1;
          const out: V3 = [p[0] + (p[0] / len) * 1.05, 0, p[2] + (p[2] / len) * 1.05];
          return [
            [hub as V3, p, 'spoke'],
            [p, out, 'outer'],
          ];
        }),
      yaws: ([, ...plazaAt]) => plazaAt.map((p) => Math.atan2(p[0], p[2])),
      accept: (cell) => cells.has(cell),
      reach: 3.1,
      salt: 913,
    });
  });
}

/** Plaza radius at a district's center (units stand there). */
/** How far from its middle a walled district's lot corners reach (inside the wall). */
const WALLED_REACH = 0.74;
export const DISTRICT_PLAZA_R = 0.27;

/**
 * The layout of a district on `cell`: lots over its hex, spilling a little over the edge into
 * free neighbors (`spill`), so it doesn't read as a hexagon; one access street towards its city
 * (`towards`) and a small plaza in the middle.
 */
export function districtLayout(
  surface: PlanetSurface,
  cell: CellId,
  towards: CellId,
  spill: ReadonlySet<CellId>,
  walled = false,
): CityLayout {
  const key = `d${cell}:${towards}:${[...spill].sort((a, b) => a - b).join(',')}:${walled}`;
  return cached(surface, key, () =>
    buildSiteLayout(surface, cell, {
      plazas: ({ ground }) => [{ at: ground(0, 0), r: DISTRICT_PLAZA_R }],
      streets: ({ centerLocal }, [hub]) => {
        const c = centerLocal(towards);
        const len = Math.hypot(c[0], c[2]) || 1;
        return [[hub as V3, [(c[0] / len) * 1.05, 0, (c[2] / len) * 1.05], 'spoke']];
      },
      yaws: (_, streets) => {
        const [, b] = streets[0] ?? [
          [0, 0, 0],
          [0, 0, 1],
        ];
        const y = Math.atan2(b[0], b[2]);
        return [0, 1, 2, 3, 4, 5].map((k) => y + (k * Math.PI) / 3);
      },
      // A walled district keeps its lots inside the wall (which runs inset along the hex edge).
      accept: (c, x, z) =>
        walled
          ? c === cell && Math.hypot(x, z) < WALLED_REACH
          : c === cell ||
            (spill.has(c) &&
              Math.hypot(x, z) < 0.95 + 0.12 * hash01(cell, Math.round(Math.atan2(x, z) * 3), 5)),
      reach: 1.2,
      salt: 917,
    }),
  );
}
