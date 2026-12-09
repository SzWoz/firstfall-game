/** Test fixtures: small hand-built states so tests don't depend on procedural generation. */
import {
  cellAtDirection,
  cellCenter,
  cellDistance,
  cellNeighbors,
  getGrid,
  type CellId,
} from './grid';
import type {
  BuildingId,
  DistrictId,
  GameState,
  PlanetMap,
  Resources,
  TerrainId,
  Tile,
  Unit,
  UnitTypeId,
} from './types';
import { UNITS } from './data/units';
import { markCityCells, newCity } from './city';

export const TEST_PLANET = 'planet-test';
export const TEST_CITY = 'city-1';
/** 10 * 5^2 + 2 = 252 cells: small, but every cell used in tests is a hexagon. */
export const TEST_FREQUENCY = 5;

/** An all-plains sphere with the city on the equator (a hexagon cell). */
export function makeTestState(opts: { frequency?: number; seed?: number } = {}): GameState {
  const frequency = opts.frequency ?? TEST_FREQUENCY;
  const grid = getGrid(frequency);
  const tiles: Tile[] = [];
  for (let cell = 0; cell < grid.cellCount; cell++) {
    tiles.push({ cell, terrain: 'plains', elevation: 0.1 });
  }
  const cityPos = cellAtDirection(grid, 0.3, 0.05, 1);
  const map: PlanetMap = { frequency, detailSeed: 1, tiles, rivers: [] };
  const city = newCity(map, TEST_CITY, 'Testopolis', TEST_PLANET, cityPos, {
    food: 50,
    materials: 100,
    energy: 50,
    ore: 0,
    alloys: 0,
  });
  markCityCells(map, city);
  return {
    version: 5,
    seed: 'test',
    rngState: opts.seed ?? 1234,
    turn: 1,
    system: {
      starName: 'Test',
      starColor: '#fff',
      planets: [
        {
          id: TEST_PLANET,
          name: 'Testworld',
          kind: 'rocky',
          orbitRadius: 5,
          orbitSpeed: 0.1,
          orbitPhase: 0,
          radius: 1,
          color: '#0f0',
          playable: true,
          map,
        },
      ],
    },
    startPlanetId: TEST_PLANET,
    cities: [city],
    units: {},
    nextId: 1,
    milestones: { firstNestDestroyed: false },
    log: [],
  };
}

export function testGrid(state: GameState) {
  return getGrid(state.system.planets[0]?.map?.frequency ?? TEST_FREQUENCY);
}

export function cityPos(state: GameState): CellId {
  return (state.cities[0] as { pos: CellId }).pos;
}

export function neighbors(state: GameState, at: CellId): readonly CellId[] {
  return cellNeighbors(testGrid(state), at);
}

export function distance(state: GameState, a: CellId, b: CellId): number {
  return cellDistance(testGrid(state), a, b);
}

/**
 * A roughly straight line of cells starting at `from`: line[k] is exactly k steps away from
 * `from`. `dir` picks the first step (index into from's neighbors). Each next cell continues
 * as straight as possible (furthest along the initial heading).
 */
export function line(state: GameState, from: CellId, length: number, dir = 0): CellId[] {
  const grid = testGrid(state);
  const out = [from];
  const first = cellNeighbors(grid, from)[dir] as CellId;
  const [ox, oy, oz] = cellCenter(grid, from);
  const [fx, fy, fz] = cellCenter(grid, first);
  const h = [fx - ox, fy - oy, fz - oz];
  let cur = from;
  for (let k = 1; k <= length; k++) {
    const options = cellNeighbors(grid, cur).filter((n) => cellDistance(grid, from, n) === k);
    let best = options[0] as CellId;
    let bestScore = -Infinity;
    for (const n of options) {
      const [x, y, z] = cellCenter(grid, n);
      const score =
        (x - ox) * (h[0] as number) + (y - oy) * (h[1] as number) + (z - oz) * (h[2] as number);
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    out.push(best);
    cur = best;
  }
  return out;
}

export function setTerrain(state: GameState, at: CellId, terrain: TerrainId): Tile {
  const tile = state.system.planets[0]?.map?.tiles[at];
  if (!tile) throw new Error('setTerrain: no tile');
  tile.terrain = terrain;
  if (terrain === 'alienNest') tile.nest = { hp: 15 };
  return tile;
}

export function addUnit(
  state: GameState,
  type: UnitTypeId,
  pos: CellId,
  overrides: Partial<Unit> = {},
): Unit {
  const def = UNITS[type];
  const id = overrides.id ?? `unit-t${Object.keys(state.units).length + 1}`;
  const unit: Unit = {
    id,
    type,
    owner: def.owner,
    planetId: TEST_PLANET,
    pos,
    hp: def.maxHp,
    movesLeft: def.moves,
    hasAttacked: false,
    ...overrides,
  };
  state.units[id] = unit;
  return unit;
}

export function tileAt(state: GameState, at: CellId): Tile {
  const t = state.system.planets[0]?.map?.tiles[at];
  if (!t) throw new Error('tileAt: no tile');
  return t;
}

/** The test city's stock (a live reference: assign to its fields to set up a test). */
export function stockOf(state: GameState, cityId = TEST_CITY): Resources {
  const city = state.cities.find((c) => c.id === cityId);
  if (!city) throw new Error(`No city ${cityId}`);
  return city.stock;
}

export function setStock(state: GameState, stock: Partial<Resources>, cityId = TEST_CITY): void {
  const s = stockOf(state, cityId);
  for (const k of Object.keys(s) as (keyof Resources)[]) s[k] = stock[k] ?? 0;
}

/** A cell of the test city's first border ring (distance 2 from the center), by index. */
export function borderCell(state: GameState, i = 0): CellId {
  const city = state.cities[0];
  if (!city) throw new Error('borderCell: no city');
  const c = city.border[i];
  if (c === undefined) throw new Error(`borderCell: no border cell ${i}`);
  return c;
}

/**
 * Puts a finished district of the test city on `at` (bypassing the queue), with `buildings`
 * and `level`. The cell is added to the city's border if it isn't in it.
 */
export function placeDistrict(
  state: GameState,
  at: CellId,
  district: DistrictId,
  opts: { buildings?: BuildingId[]; level?: number; cityId?: string } = {},
): Tile {
  const city = state.cities.find((c) => c.id === (opts.cityId ?? TEST_CITY));
  if (!city) throw new Error('placeDistrict: no city');
  if (!city.border.includes(at)) city.border.push(at);
  const tile = tileAt(state, at);
  tile.district = district;
  tile.ownerCityId = city.id;
  if (opts.buildings) tile.buildings = [...opts.buildings];
  if (opts.level) tile.level = opts.level;
  return tile;
}
