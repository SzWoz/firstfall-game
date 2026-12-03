/**
 * Perimeter walls as one structure per walled area (visual only): every cell of a site with a
 * perimeter wall (a district with one, or all 7 cells of a city with one) is walled; the wall
 * runs along the outline of each group of neighboring walled cells, a little inside it, so the
 * walls of neighboring sites join into one ring and never overlap. Towers stand on the corners,
 * gates open where a street leaves (a district towards its city, a city's outer streets).
 */
import { Euler, Quaternion, Vector3 } from 'three';
import { cellCenter, cellCorners, type CellId } from '@firstfall/sim/grid';
import { cityCells, cityLevel, districtBuildings, districtLevel } from '@firstfall/sim/queries';
import type { City, PlanetMap } from '@firstfall/sim/types';
import { ModelBuilder, type ModelSpec, type V3 } from './models/kit';
import { paletteKey, tones, type ModelPalette } from './models/palette';
import { cellAnchor } from './planet/geometry';
import { modelScale } from './planet/placement';
import type { PlanetSurface } from './planet/surface';
import { landmarkTier } from './city/landmarks';

/** How far the wall sits inside the walled area (share of the way to the inner cell center). */
const INSET = 0.08;
const Y = new Vector3(0, 1, 0);

export interface WallRing {
  /** The cell whose anchor the model is drawn around. */
  anchor: CellId;
  spec: ModelSpec;
}

interface Edge {
  a: string;
  b: string;
  inner: CellId;
  gate: boolean;
}

/** Walled cells with their tier. */
function walledCells(map: PlanetMap, cities: readonly City[]): Map<CellId, number> {
  const out = new Map<CellId, number>();
  for (const c of cities)
    if (c.buildings.includes('perimeterWall'))
      for (const cell of cityCells(map, c)) out.set(cell, landmarkTier(cityLevel(c)));
  for (const t of map.tiles)
    if (t.district && districtBuildings(t).includes('perimeterWall'))
      out.set(t.cell, Math.min(3, districtLevel(t)));
  return out;
}

const key = (v: readonly number[]) => v.map((x) => x.toFixed(6)).join(',');

/** The wall rings of a planet (cached per surface, walled cells and palette). */
export function wallRings(
  surface: PlanetSurface,
  map: PlanetMap,
  cities: readonly City[],
  palette: ModelPalette,
): WallRing[] {
  const walled = walledCells(map, cities);
  if (walled.size === 0) return [];
  const sig = `${[...walled].map(([c, t]) => `${c}.${t}`).join(',')}:${paletteKey(palette)}`;
  let perSurface = cache.get(surface);
  if (!perSurface) cache.set(surface, (perSurface = new Map()));
  let rings = perSurface.get(sig);
  if (!rings) perSurface.set(sig, (rings = buildRings(surface, map, cities, walled, palette)));
  return rings;
}

const cache = new WeakMap<PlanetSurface, Map<string, WallRing[]>>();

function buildRings(
  surface: PlanetSurface,
  map: PlanetMap,
  cities: readonly City[],
  walled: Map<CellId, number>,
  palette: ModelPalette,
): WallRing[] {
  const grid = surface.grid;
  const cityOf = new Map<CellId, City>();
  for (const c of cities) for (const cell of cityCells(map, c)) cityOf.set(cell, c);
  const center = (c: CellId) => new Vector3(...cellCenter(grid, c));

  // Boundary edges: shared corners of a walled cell and an unwalled neighbor.
  const points = new Map<string, Vector3>();
  const inners = new Map<string, Vector3[]>();
  const edges: Edge[] = [];
  for (const cell of walled.keys()) {
    const mine = cellCorners(grid, cell);
    for (const nb of grid.neighbors[cell] ?? []) {
      if (walled.has(nb)) continue;
      const theirs = new Set(cellCorners(grid, nb).map(key));
      const shared = mine.filter((p) => theirs.has(key(p)));
      if (shared.length !== 2) continue;
      const [a, b] = shared.map(key) as [string, string];
      shared.forEach((p) => {
        points.set(key(p), new Vector3(...p));
        const list = inners.get(key(p)) ?? [];
        list.push(center(cell));
        inners.set(key(p), list);
      });
      // A gate where a street crosses: a district towards its city, a city's outer streets.
      const t = map.tiles[cell];
      const city = cityOf.get(cell);
      let gate = false;
      if (t?.district) gate = cityOf.get(nb) !== undefined;
      else if (city && cell !== city.pos) {
        const out = center(cell).sub(center(city.pos));
        const step = center(nb).sub(center(cell));
        gate = out.normalize().dot(step.normalize()) > 0.9;
      }
      edges.push({ a, b, inner: cell, gate });
    }
  }

  // Chain the edges into closed loops.
  const byPoint = new Map<string, Edge[]>();
  for (const e of edges) for (const k of [e.a, e.b]) byPoint.set(k, [...(byPoint.get(k) ?? []), e]);
  const used = new Set<Edge>();
  const loops: { pts: string[]; edges: Edge[] }[] = [];
  for (const start of edges) {
    if (used.has(start)) continue;
    const pts = [start.a];
    const list: Edge[] = [];
    let e: Edge | undefined = start;
    let at = start.a;
    while (e && !used.has(e)) {
      used.add(e);
      list.push(e);
      at = e.a === at ? e.b : e.a;
      pts.push(at);
      const here = at;
      e = byPoint.get(here)?.find((x) => !used.has(x));
    }
    loops.push({ pts, edges: list });
  }

  const t = tones(palette);
  return loops.map(({ pts, edges: loopEdges }) => {
    const anchorCell = loopEdges[0]?.inner as CellId;
    const { position, quaternion } = cellAnchor(surface, anchorCell);
    const inv = quaternion.clone().invert();
    const scale = modelScale(surface.cellSpacing);
    const toLocal = (w: Vector3): V3 => {
      const v = w.clone().sub(position).applyQuaternion(inv).divideScalar(scale);
      return [v.x, v.y, v.z];
    };
    const core = toLocal(new Vector3(0, 0, 0));
    // A point of the loop on the ground, inset towards the walled cells.
    const ground = (dir: Vector3): V3 => {
      const d = dir.clone().normalize();
      return toLocal(d.multiplyScalar(surface.topRadius(d.x, d.y, d.z, anchorCell)));
    };
    const inset = (k: string): Vector3 => {
      const p = points.get(k) as Vector3;
      const ins = inners.get(k) ?? [];
      const avg = ins.reduce((s, c) => s.add(c), new Vector3()).divideScalar(ins.length || 1);
      return p.clone().lerp(avg, INSET);
    };
    const b = new ModelBuilder(anchorCell * 3 + 1);
    const corners = pts.map(inset);
    loopEdges.forEach((e, i) => {
      const tier = walled.get(e.inner) ?? 1;
      const p0 = corners[i] as Vector3;
      const p1 = corners[i + 1] as Vector3;
      const n = 4;
      for (let s = 0; s < n; s++) {
        // The gate: the middle two pieces stay open, pylons on both sides.
        if (e.gate && (s === 1 || s === 2)) continue;
        const a = ground(p0.clone().lerp(p1, s / n));
        const c = ground(p0.clone().lerp(p1, (s + 1) / n));
        segment(b, t, a, c, core, tier, e.gate && (s === 0 || s === 3) ? (s === 0 ? 1 : 0) : -1);
      }
      tower(b, t, ground(p0), core, tier);
    });
    return { anchor: anchorCell, spec: b.build() };
  });
}

/** Rotation of a piece standing upright (radial up at `at`), turned so +z runs along `dir`. */
function upright(at: V3, core: V3, dir?: V3): V3 {
  const up = new Vector3(at[0] - core[0], at[1] - core[1], at[2] - core[2]).normalize();
  const q = new Quaternion().setFromUnitVectors(Y, up);
  if (dir) {
    const along = new Vector3(...dir).applyQuaternion(q.clone().invert());
    q.multiply(new Quaternion().setFromAxisAngle(Y, Math.atan2(along.x, along.z)));
  }
  const e = new Euler().setFromQuaternion(q, 'XYZ');
  return [e.x, e.y, e.z];
}

/** One wall piece from a to c; `pylon` 1 / 0 puts a gate pylon at its end / start. */
function segment(
  b: ModelBuilder,
  t: ReturnType<typeof tones>,
  a: V3,
  c: V3,
  core: V3,
  tier: number,
  pylon: number,
) {
  const len = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
  const mid0: V3 = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2];
  const rot = upright(mid0, core, [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
  const h = 0.06 + 0.015 * tier;
  const low = Math.min(a[1], c[1]) - 0.05;
  const mid: V3 = [(a[0] + c[0]) / 2, low, (a[2] + c[2]) / 2];
  b.group({ at: mid, rot }, (g) => {
    const top = h + Math.abs(a[1] - c[1]) + 0.05;
    // Sloped armored body, a darker plinth, faction stripe and a walkway lip.
    g.plate(
      'body',
      t.hullShade,
      [
        [-0.03, 0],
        [0.03, 0],
        [0.018, top],
        [-0.018, top],
      ],
      len + 0.006,
      { bevel: 0.006 },
    );
    g.box('body', t.frame, [0.064, 0.06, len + 0.006]);
    g.box('body', t.accent, [0.046, 0.01, len], { at: [0, top * 0.62, 0] });
    g.box('metal', t.frameLight, [0.05, 0.008, len + 0.006], { at: [0, top, 0] });
    if (tier >= 2)
      g.box('lights', t.glow, [0.004, 0.024, len * 0.96], {
        at: [0, top + 0.008, 0],
        blink: { mode: 'pulse', speed: 0.35 },
      });
    if (pylon >= 0) {
      const z = (pylon === 1 ? 1 : -1) * (len / 2);
      g.prism('body', t.hull, 6, 0.04, top + 0.09, { at: [0, 0, z], rTop: 0.03 });
      g.cyl('lights', t.glow, 0.0305, 0.0305, 0.01, { at: [0, top + 0.05, z], seg: 6, open: true });
      g.sphere('lights', '#ff2d2d', 0.008, {
        at: [0, top + 0.1, z],
        seg: 6,
        blink: { mode: 'blink', speed: 0.6 },
      });
    }
  });
}

/** A corner tower. */
function tower(b: ModelBuilder, t: ReturnType<typeof tones>, at: V3, core: V3, tier: number) {
  const h = 0.1 + 0.02 * tier;
  b.group({ at: [at[0], at[1] - 0.05, at[2]], rot: upright(at, core) }, (g) => {
    g.prism('body', t.frame, 8, 0.055, 0.07);
    g.prism('body', t.hull, 8, 0.045, h, { at: [0, 0.05, 0], rTop: 0.038 });
    g.cyl('lights', tier >= 2 ? t.glow : t.window, 0.0395, 0.0395, 0.012, {
      at: [0, 0.05 + h * 0.75, 0],
      seg: 8,
      open: true,
    });
    g.prism('metal', t.frameLight, 8, 0.046, 0.014, { at: [0, 0.05 + h, 0] });
    if (tier >= 3) g.dome('glass', t.window, 0.026, { at: [0, 0.064 + h, 0], seg: 8, rings: 3 });
  });
}
