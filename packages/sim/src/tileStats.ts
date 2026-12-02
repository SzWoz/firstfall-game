/**
 * Tile stats: natural qualities of a tile (fertility, sunlight, minerals, geothermal), derived
 * from data and never stored. Sources, in order: the terrain's base stats (TERRAIN_STATS), every
 * matching situational rule (STAT_RULES), the tile's feature (FEATURES). Districts turn stats into
 * extra income via DistrictDef.statYield.
 */
import { DISTRICTS } from './data/districts';
import { FEATURES } from './data/features';
import { TERRAIN } from './data/terrain';
import { STAT_RULES, TERRAIN_STATS, TILE_STAT_IDS } from './data/tileStats';
import { cellLatitude, cellNeighbors, getGrid, type CellId } from './grid';
import type { DistrictId, PlanetMap, Resources, Tile, TileStats } from './types';

/** What a stat rule sees about a tile. */
export interface StatContext {
  map: PlanetMap;
  tile: Tile;
  neighbors: Tile[];
  /** -1 south pole, 0 equator, 1 north pole. */
  latitude: number;
}

export interface StatSource {
  /** 'terrain' | `rule:<id>` | `feature:<id>` */
  id: string;
  label: string;
  stats: Partial<TileStats>;
}

export const emptyStats = (): TileStats => ({
  fertility: 0,
  sunlight: 0,
  minerals: 0,
  geothermal: 0,
});

const isLand = (t: Tile) => TERRAIN[t.terrain].moveCost !== null;

/** Every source contributing to a tile's stats, for UI breakdowns. Empty for water and nests. */
export function tileStatSources(map: PlanetMap, cell: CellId): StatSource[] {
  const tile = map.tiles[cell];
  if (!tile || !isLand(tile)) return [];
  const grid = getGrid(map.frequency);
  const ctx: StatContext = {
    map,
    tile,
    neighbors: cellNeighbors(grid, cell).map((n) => map.tiles[n] as Tile),
    latitude: cellLatitude(grid, cell),
  };
  const out: StatSource[] = [
    { id: 'terrain', label: TERRAIN[tile.terrain].name, stats: TERRAIN_STATS[tile.terrain] },
  ];
  for (const rule of STAT_RULES) {
    if (rule.applies(ctx)) out.push({ id: `rule:${rule.id}`, label: rule.label, stats: rule.add });
  }
  if (tile.feature) {
    const f = FEATURES[tile.feature];
    out.push({ id: `feature:${f.id}`, label: f.name, stats: f.stats });
  }
  return out;
}

/** Summed stats of a tile, each clamped to >= 0. */
export function tileStats(map: PlanetMap, cell: CellId): TileStats {
  const out = emptyStats();
  for (const src of tileStatSources(map, cell)) {
    for (const id of TILE_STAT_IDS) out[id] += src.stats[id] ?? 0;
  }
  for (const id of TILE_STAT_IDS) out[id] = Math.max(0, out[id]);
  return out;
}

/** Extra income a district would get from this tile's stats (integers, may be empty). */
export function districtStatBonus(
  map: PlanetMap,
  cell: CellId,
  district: DistrictId,
): Partial<Resources> {
  const def = DISTRICTS[district];
  if (def.statYield.length === 0) return {};
  const stats = tileStats(map, cell);
  const out: Partial<Resources> = {};
  for (const y of def.statYield) {
    const gain = Math.floor(stats[y.stat] / y.per);
    if (gain > 0) out[y.resource] = (out[y.resource] ?? 0) + gain;
  }
  return out;
}

/** Full per-turn income of a district on this tile: its base income plus the stat bonus. */
export function districtYield(
  map: PlanetMap,
  cell: CellId,
  district: DistrictId,
): Partial<Resources> {
  const out: Partial<Resources> = { ...DISTRICTS[district].income };
  const bonus = districtStatBonus(map, cell, district);
  for (const [k, v] of Object.entries(bonus) as [keyof Resources, number][]) {
    out[k] = (out[k] ?? 0) + v;
  }
  return out;
}
