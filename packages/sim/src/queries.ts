/** Read-only helpers over GameState. Shared by sim logic, render and UI. */
import { BALANCE } from './data/balance';
import { BUILDINGS } from './data/buildings';
import { RESOURCE_IDS, emptyResources } from './data/resources';
import { DISTRICTS, maxDistrictLevel } from './data/districts';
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

/** Tiles owned by a city: its 7 cells and its districts (not the rest of its border). */
export function ownedTiles(map: PlanetMap, cityId: string): Tile[] {
  return map.tiles.filter((t) => t.ownerCityId === cityId);
}

/** The cells a city covers: its center, then the center's neighbors in ring order. */
export function cityCells(map: PlanetMap, city: City): CellId[] {
  return [city.pos, ...neighborsOf(map, city.pos)];
}

/** The city covering `at` (one of its 7 cells), if any. */
export function cityAt(state: GameState, planetId: string, at: CellId): City | undefined {
  const map = getMap(state, planetId);
  const tile = map?.tiles[at];
  if (!map || !tile?.ownerCityId || tile.district) return undefined;
  const city = getCity(state, tile.ownerCityId);
  return city && city.planetId === planetId ? city : undefined;
}

/** City level from its population (1..BALANCE.cityLevelPop.length). */
export function cityLevel(city: City): number {
  let level = 1;
  BALANCE.cityLevelPop.forEach((pop, i) => {
    if (city.pop >= pop) level = i + 1;
  });
  return level;
}

/** Highest city level. */
export const MAX_CITY_LEVEL = BALANCE.cityLevelPop.length;

/** Food a city needs to gather for its next pop. */
export function growthThreshold(pop: number): number {
  return BALANCE.growthBase + BALANCE.growthPerPop * pop;
}

/** Most population the city can hold: base, its buildings, its districts and their buildings. */
export function cityHousing(state: GameState, city: City): number {
  let room = BALANCE.baseHousing;
  for (const b of city.buildings) room += BUILDINGS[b].housing;
  const map = getMap(state, city.planetId);
  if (map)
    for (const t of ownedTiles(map, city.id)) {
      if (!t.district) continue;
      room += DISTRICTS[t.district].housing;
      for (const b of districtBuildings(t)) room += BUILDINGS[b].housing;
    }
  return room;
}

/** Cells of one city's territory: its 7 cells, then its border cells. */
export function cityTerritory(state: GameState, city: City): CellId[] {
  const map = getMap(state, city.planetId);
  return map ? [...cityCells(map, city), ...city.border] : [];
}

/**
 * Territory is the union of every city's 7 cells and border on the planet (derived; the border
 * cells are stored on the city, see `City.border`).
 */
export function getTerritory(state: GameState, planetId: string): Set<CellId> {
  const out = new Set<CellId>();
  for (const city of state.cities)
    if (city.planetId === planetId) for (const c of cityTerritory(state, city)) out.add(c);
  return out;
}

/** The city whose territory holds `at`. */
export function territoryCity(state: GameState, planetId: string, at: CellId): City | undefined {
  return state.cities.find((c) => c.planetId === planetId && cityTerritory(state, c).includes(at));
}

export function cityForBuild(state: GameState, planetId: string): City | undefined {
  // Single-city slice: the first city on the planet.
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

/** A district's buildings in build order (empty for tiles without a district). */
export function districtBuildings(tile: Tile): BuildingId[] {
  return tile.district ? (tile.buildings ?? []) : [];
}

/** A district's level (1 when unset; 0 for a tile without a district). */
export function districtLevel(tile: Tile): number {
  if (!tile.district) return 0;
  const max = maxDistrictLevel(DISTRICTS[tile.district]);
  return Math.min(max, Math.max(1, Math.floor(tile.level ?? 1)));
}

/**
 * Defense bonus of a tile for the unit standing on it: terrain, plus the district's buildings,
 * or on a city's cells the city's buildings.
 */
export function tileDefenseBonus(state: GameState, planetId: string, tile: Tile): number {
  let bonus = TERRAIN[tile.terrain].defenseBonus;
  for (const b of districtBuildings(tile)) bonus += BUILDINGS[b].defense;
  const city = cityAt(state, planetId, tile.cell);
  if (city) for (const b of city.buildings) bonus += BUILDINGS[b].defense;
  return bonus;
}

export function playerUnitCap(state: GameState): number {
  let cap = BALANCE.baseUnitCap;
  for (const city of state.cities) {
    for (const b of city.buildings) cap += BUILDINGS[b].unitCap;
    const map = getMap(state, city.planetId);
    if (!map) continue;
    for (const t of ownedTiles(map, city.id)) {
      if (!t.district) continue;
      cap += DISTRICTS[t.district].unitCap;
      for (const b of districtBuildings(t)) cap += BUILDINGS[b].unitCap;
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
