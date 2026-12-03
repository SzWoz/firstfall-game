/**
 * One merged model per district, built like a small city (docs/city-rework.md, "Models"), with
 * no plate: lots over the district's hex (spilling a little into free neighbors), an access
 * street towards its city, the district's core on the lot nearest the middle, every built
 * building on its own lot (build order, preferred ring), and filler of the district's own style
 * that fills a larger share of the lots with every level. The perimeter wall is drawn by
 * `render/walls.ts`, joined with its neighbors' walls. Every structure stands on its own sunk foundation at the
 * ground height of its lot. Cached per (cell, level, buildings, neighbors, palette). Visual only.
 */
import { neighborsOf, districtBuildings, districtLevel } from '@firstfall/sim/queries';
import type { CellId } from '@firstfall/sim/grid';
import type { BuildingId, DistrictId, PlanetMap, Tile } from '@firstfall/sim/types';
import { ModelBuilder, mix, shade, type ModelSpec } from '../models/kit';
import { paletteKey, tones, type ModelPalette } from '../models/palette';
import type { PlanetSurface } from '../planet/surface';
import {
  districtLayout,
  DISTRICT_PLAZA_R,
  LOT_HALF,
  ROAD_HALF,
  type CityLayout,
} from '../city/layout';
import { foundation, onLot, PAVE_LIFT, placeLandmarks, street } from '../city/cityModel';
import { padColor } from '../city/filler';
import type { Landmark } from '../city/landmarks';
import { districtFiller } from './filler';
import { DISTRICT_CORES, DISTRICT_LANDMARKS, DISTRICT_RING } from './landmarks';

/** Share of the lots built at each district level. */
const FILL = [0.6, 0.85, 1];
/**
 * Lots within this distance of a building's lot are cleared for it: only its own lot, so the
 * filler packs in around it. Buildings are drawn at `LANDMARK_SCALE` to fit between the
 * neighboring lots' filler.
 */
const CLEAR = 0.2;
const LANDMARK_SCALE = 0.85;
const LANDMARK_FOOT = 0.15;

/** Can a district spill its lots onto this neighbor? (free land only) */
function spillable(t: Tile | undefined): boolean {
  return (
    !!t &&
    !t.district &&
    t.ownerCityId === undefined &&
    !t.nest &&
    t.terrain !== 'water' &&
    t.terrain !== 'deepWater'
  );
}

function buildDistrict(tile: Tile, layout: CityLayout, palette: ModelPalette): ModelSpec {
  const id = tile.district as DistrictId;
  const level = districtLevel(tile);
  const tier = level;
  const t = tones(palette);
  const b = new ModelBuilder(tile.cell * 11 + 5);
  const buildings = districtBuildings(tile);

  // The access street, as far as the built area reaches.
  const fill = FILL[level - 1] ?? 1;
  const reach =
    Math.max(DISTRICT_PLAZA_R, ...layout.lots.filter((l) => l.rank < fill).map((l) => l.dist)) +
    0.12;
  const paving = level <= 1 ? mix(t.frame, t.dirt, 0.45) : shade(t.frame, 0.78);
  for (const road of layout.roads) {
    const path = road.path.filter((p) => Math.hypot(p[0], p[2]) <= reach);
    if (path.length >= 2)
      b.add('body', street(layout, path, ROAD_HALF * 0.85, PAVE_LIFT), paving, { flat: true });
  }

  // The core, then the buildings in build order.
  const wanted: [BuildingId | 'core', number][] = [
    ['core', 0],
    ...buildings
      .filter((bid) => bid !== 'perimeterWall')
      .map((bid): [BuildingId, number] => [bid, DISTRICT_RING[bid] ?? 0.5]),
  ];
  const { placed, taken } = placeLandmarks(layout, wanted, CLEAR, 1);
  for (const { id: what, lot, cleared } of placed) {
    const model: Landmark | undefined =
      what === 'core'
        ? DISTRICT_CORES[id]
        : (DISTRICT_LANDMARKS as Partial<Record<BuildingId, Landmark>>)[what];
    if (!model) continue;
    const span = {
      at: lot.at,
      low: Math.min(...cleared.map((o) => o.low)),
      high: Math.max(...cleared.map((o) => o.high)),
    };
    onLot(b, layout, lot.at, lot.yaw, (g, part, emit) => {
      const top = foundation(
        g,
        shade(t.frame, 0.7),
        span,
        LANDMARK_FOOT,
        tier >= 2 ? t.glow : undefined,
      );
      const k = LANDMARK_SCALE;
      g.group({ at: [0, top, 0], scale: [k, k, k] }, (m) =>
        model(m, {
          t,
          tier,
          part: (p, anim, fn) =>
            part([p[0] * k, p[1] * k + top, p[2] * k], anim, (pb) =>
              pb.group({ scale: [k, k, k] }, fn),
            ),
          emit: (e) =>
            emit({
              ...e,
              at: [e.at[0] * k, e.at[1] * k + top, e.at[2] * k],
              size: e.size === undefined ? undefined : e.size * k,
            }),
        }),
      );
    });
  }

  // Filler in the district's style.
  for (const lot of layout.lots) {
    if (taken.has(lot.index) || lot.rank >= fill) continue;
    const filler = districtFiller(id, tier, lot.r[0]);
    const hk = id === 'habitat' ? (1 - lot.rank) * (0.4 + 0.4 * lot.r[2]) : tier;
    const cls = id === 'habitat' ? tier : 1;
    onLot(b, layout, lot.at, lot.yaw, (g, part) => {
      const top = foundation(
        g,
        id === 'habitat' ? padColor(t, cls) : shade(t.frame, 0.7),
        lot,
        LOT_HALF + 0.008,
      );
      g.group({ at: [0, top, 0] }, (m) =>
        filler(m, {
          t,
          hk,
          r: lot.r,
          part: (p, anim, fn) => part([p[0], p[1] + top, p[2]], anim, fn),
        }),
      );
    });
  }

  return b.build();
}

const cache = new WeakMap<PlanetSurface, Map<string, ModelSpec>>();

/**
 * The model of the district on `tile` (cached per surface, level, buildings, free neighbors and
 * palette). `cityPos` is its city's center, where the access street leads.
 */
export function districtModel(
  surface: PlanetSurface,
  map: PlanetMap,
  tile: Tile,
  cityPos: CellId,
  palette: ModelPalette,
): ModelSpec {
  const walled = districtBuildings(tile).includes('perimeterWall');
  const spill = walled
    ? new Set<CellId>()
    : new Set(neighborsOf(map, tile.cell).filter((c) => spillable(map.tiles[c])));
  const layout = districtLayout(surface, tile.cell, cityPos, spill, walled);
  let perSurface = cache.get(surface);
  if (!perSurface) cache.set(surface, (perSurface = new Map()));
  const key = `${tile.cell}:${tile.district}:${districtLevel(tile)}:${districtBuildings(tile).join(',')}:${[...spill].join(',')}:${cityPos}:${paletteKey(palette)}`;
  let spec = perSurface.get(key);
  if (!spec) {
    spec = buildDistrict(tile, layout, palette);
    perSurface.set(key, spec);
  }
  return spec;
}
