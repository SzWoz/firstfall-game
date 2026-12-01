/** Read-only helpers over GameState. Shared by sim logic, render and UI. */
import { BALANCE } from './data/balance';
import { DISTRICTS } from './data/districts';
import { TERRAIN } from './data/terrain';
import { UNITS } from './data/units';
import { districtYield } from './tileStats';
import { cellNeighbors, getGrid, type CellId, type SphereGrid } from './grid';
import type { City, GameState, Planet, PlanetMap, Resources, Tile, Unit } from './types';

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
  return Object.values(state.units).find((u) => u.planetId === planetId && u.pos === at);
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
  return {
    food: a.food + sign * (b.food ?? 0),
    materials: a.materials + sign * (b.materials ?? 0),
    energy: a.energy + sign * (b.energy ?? 0),
  };
}

export function canAfford(have: Resources, cost: Partial<Resources>): boolean {
  return (
    have.food >= (cost.food ?? 0) &&
    have.materials >= (cost.materials ?? 0) &&
    have.energy >= (cost.energy ?? 0)
  );
}

/** Net per-turn change of resources: city centers + districts (with tile stat bonuses) - unit upkeep. */
export function computeIncome(state: GameState): Resources {
  let income: Resources = { food: 0, materials: 0, energy: 0 };
  for (const city of state.cities) {
    income = addResources(income, BALANCE.cityCenterIncome);
    const map = getMap(state, city.planetId);
    if (!map) continue;
    for (const t of ownedTiles(map, city.id)) {
      if (t.district) income = addResources(income, districtYield(map, t.cell, t.district));
    }
  }
  for (const u of Object.values(state.units)) {
    if (u.owner === 'player') income.food -= UNITS[u.type].upkeepFood;
  }
  return income;
}

export function playerUnitCap(state: GameState): number {
  let cap = BALANCE.baseUnitCap;
  for (const city of state.cities) {
    const map = getMap(state, city.planetId);
    if (!map) continue;
    for (const t of ownedTiles(map, city.id)) {
      if (t.district) cap += DISTRICTS[t.district].unitCap;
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
