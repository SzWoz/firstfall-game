/** Read-only helpers over GameState. Shared by sim logic, render and UI. */
import { BALANCE } from './data/balance';
import { BUILDINGS } from './data/buildings';
import { RESOURCE_IDS, emptyResources } from './data/resources';
import { DISTRICTS, maxDistrictLevel } from './data/districts';
import { UPGRADES } from './data/upgrades';
import { TERRAIN } from './data/terrain';
import { nestLevelDef } from './data/fauna';
import { cellNeighbors, getGrid, type CellId, type SphereGrid } from './grid';
import type {
  BuildingId,
  City,
  GameState,
  NestState,
  Owner,
  Planet,
  PlanetMap,
  Resources,
  Tile,
  Unit,
  UpgradeId,
} from './types';

export function getPlanet(state: GameState, planetId: string): Planet | undefined {
  return state.system.planets.find((p) => p.id === planetId);
}

export function getMap(state: GameState, planetId: string): PlanetMap | undefined {
  return getPlanet(state, planetId)?.map;
}

/** The geodesic grid a map lives on. */
export function gridOf(map: PlanetMap): SphereGrid {
  return getGrid(map.frequency);
}

export function getTile(map: PlanetMap, at: CellId): Tile | undefined {
  return map.tiles[at];
}

/** Neighbor cells of `at` on this map's grid. */
export function neighborsOf(map: PlanetMap, at: CellId): readonly CellId[] {
  return cellNeighbors(gridOf(map), at);
}

export function getCity(state: GameState, cityId: string): City | undefined {
  return state.cities.find((c) => c.id === cityId);
}

export function unitsOnPlanet(state: GameState, planetId: string): Unit[] {
  return Object.values(state.units).filter((u) => u.planetId === planetId);
}

export function unitAt(state: GameState, planetId: string, at: CellId): Unit | undefined {
  return unitsAt(state, planetId, at)[0];
}

export function byUnitId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id, 'en', { numeric: true });
}

/**
 * The units on a tile, sorted by id. They all have one owner and form that owner's army there
 * (at most `BALANCE.armySize`); armies are derived, never stored.
 */
export function unitsAt(state: GameState, planetId: string, at: CellId): Unit[] {
  return Object.values(state.units)
    .filter((u) => u.planetId === planetId && u.pos === at)
    .sort(byUnitId);
}

/** True when `count` more units of `owner` may stand on the tile (no other owner, room left). */
export function hasArmyRoom(
  state: GameState,
  planetId: string,
  at: CellId,
  owner: Owner,
  count: number,
  except: ReadonlySet<string> = new Set(),
): boolean {
  const here = unitsAt(state, planetId, at).filter((u) => !except.has(u.id));
  if (here.some((u) => u.owner !== owner)) return false;
  return here.length + count <= BALANCE.armySize;
}

/**
 * The units given by id, if they form a group that can act together: at least one, no
 * duplicates, all owned by `owner` and standing on the same tile. Otherwise an error message.
 */
export function unitGroup(
  state: GameState,
  unitIds: readonly string[],
  owner: Owner,
): Unit[] | string {
  if (unitIds.length === 0) return 'Select at least one unit.';
  if (new Set(unitIds).size !== unitIds.length) return 'A unit is listed twice.';
  const units: Unit[] = [];
  for (const id of unitIds) {
    const u = state.units[id];
    if (!u || u.owner !== owner) return 'You can only command your own units.';
    units.push(u);
  }
  const first = units[0] as Unit;
  if (units.some((u) => u.planetId !== first.planetId || u.pos !== first.pos))
    return 'The units must stand on the same tile.';
  return units.sort(byUnitId);
}

/** A nest's level (1 when unset). */
export function nestLevel(nest: NestState): number {
  return nestLevelDef(nest.level ?? 1).level;
}

/** Fauna of the nest at `cell` alive on its planet. */
export function nestFauna(state: GameState, planetId: string, cell: CellId): Unit[] {
  return Object.values(state.units)
    .filter((u) => u.owner === 'fauna' && u.planetId === planetId && u.homeNest === cell)
    .sort(byUnitId);
}

export function isPassable(tile: Tile | undefined): boolean {
  return tile !== undefined && TERRAIN[tile.terrain].moveCost !== null;
}

/** Tiles owned by a city: its center and districts (not the surrounding territory). */
export function ownedTiles(map: PlanetMap, cityId: string): Tile[] {
  return map.tiles.filter((t) => t.ownerCityId === cityId);
}

/**
 * Territory is derived, never stored: every owned tile plus its neighbors, clipped to the map.
 * It therefore grows automatically as districts are built.
 */
export function getTerritory(state: GameState, planetId: string): Set<CellId> {
  const map = getMap(state, planetId);
  const out = new Set<CellId>();
  if (!map) return out;
  for (const city of state.cities.filter((c) => c.planetId === planetId)) {
    for (const t of ownedTiles(map, city.id)) {
      out.add(t.cell);
      for (const n of neighborsOf(map, t.cell)) out.add(n);
    }
  }
  return out;
}

/** A tile may receive a district if it is in the territory or directly adjacent to it. */
export function isInBuildRange(state: GameState, planetId: string, at: CellId): boolean {
  const map = getMap(state, planetId);
  if (!map) return false;
  const territory = getTerritory(state, planetId);
  if (territory.has(at)) return true;
  return neighborsOf(map, at).some((n) => territory.has(n));
}

export function cityForBuild(state: GameState, planetId: string): City | undefined {
  // Single-city slice: the first city on the planet owns new districts.
  return state.cities.find((c) => c.planetId === planetId);
}

export function addResources(a: Resources, b: Partial<Resources>, sign = 1): Resources {
  const out = emptyResources();
  for (const k of RESOURCE_IDS) out[k] = a[k] + sign * (b[k] ?? 0);
  return out;
}

export function canAfford(have: Resources, cost: Partial<Resources>): boolean {
  return RESOURCE_IDS.every((k) => have[k] >= (cost[k] ?? 0));
}

/**
 * The building in every slot of a district tile (null = empty), always `DistrictDef.slots` long.
 * Empty for tiles without a district.
 */
export function districtSlots(tile: Tile): (BuildingId | null)[] {
  if (!tile.district) return [];
  const n = DISTRICTS[tile.district].slots;
  const out: (BuildingId | null)[] = [];
  for (let i = 0; i < n; i++) out.push(tile.buildings?.[i] ?? null);
  return out;
}

/** A district's level (1 when unset; 0 for a tile without a district). */
export function districtLevel(tile: Tile): number {
  if (!tile.district) return 0;
  const max = maxDistrictLevel(DISTRICTS[tile.district]);
  return Math.min(max, Math.max(1, Math.floor(tile.level ?? 1)));
}

/** The district's upgrade slots, one per level above 1 (null = empty). */
export function districtUpgrades(tile: Tile): (UpgradeId | null)[] {
  const n = Math.max(0, districtLevel(tile) - 1);
  const out: (UpgradeId | null)[] = [];
  for (let i = 0; i < n; i++) out.push(tile.upgrades?.[i] ?? null);
  return out;
}

/** Defense bonus of a tile for the unit standing on it: terrain plus district upgrades. */
export function tileDefenseBonus(tile: Tile): number {
  let bonus = TERRAIN[tile.terrain].defenseBonus;
  for (const u of districtUpgrades(tile)) if (u) bonus += UPGRADES[u].defense;
  return bonus;
}

export function playerUnitCap(state: GameState): number {
  let cap = BALANCE.baseUnitCap;
  for (const city of state.cities) {
    const map = getMap(state, city.planetId);
    if (!map) continue;
    for (const t of ownedTiles(map, city.id)) {
      if (!t.district) continue;
      cap += DISTRICTS[t.district].unitCap;
      for (const b of districtSlots(t)) if (b) cap += BUILDINGS[b].unitCap;
      for (const u of districtUpgrades(t)) if (u) cap += UPGRADES[u].unitCap;
    }
  }
  return cap;
}

export function playerUnitCount(state: GameState): number {
  return Object.values(state.units).filter((u) => u.owner === 'player').length;
}

/** "FF+<turn>" calendar label. */
export function formatYear(turn: number): string {
  return `FF+${turn}`;
}
