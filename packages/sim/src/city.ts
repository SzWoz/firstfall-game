/**
 * Cities: founding, population growth, city levels and border claims (docs/city-rework.md).
 *
 * A city covers its center cell and the center's neighbors (`cityCells`). Its territory is those
 * cells plus its border: the ring around them at founding, then a few cells claimed every time
 * the city reaches a new level. Claims are scored deterministically (no RNG): nearest to the
 * center first, so the shape stays compact, then the most useful cells.
 */
import { BALANCE } from './data/balance';
import { BUILDINGS } from './data/buildings';
import { DISTRICT_IDS, DISTRICTS } from './data/districts';
import { pushLog } from './draft';
import { cellDistance, cellsInRange, type CellId } from './grid';
import type { NetworkTurn } from './economy';
import {
  cityCells,
  cityHousing,
  cityLevel,
  cityTerritory,
  getMap,
  getTerritory,
  gridOf,
  growthThreshold,
  isPassable,
  neighborsOf,
} from './queries';
import { districtStatBonus } from './tileStats';
import type { City, GameState, PlanetMap, Resources } from './types';

/** A new city on `pos` (the caller marks its cells, see `markCityCells`). */
export function newCity(
  map: PlanetMap,
  id: string,
  name: string,
  planetId: string,
  pos: CellId,
  stock: Resources,
): City {
  const grid = gridOf(map);
  const border = cellsInRange(grid, pos, 2).filter((c) => cellDistance(grid, pos, c) === 2);
  return {
    id,
    name,
    planetId,
    pos,
    stock,
    pop: BALANCE.startPop,
    growth: 0,
    buildings: [],
    queue: [],
    border,
    borderLevel: 1,
  };
}

/** Marks the 7 cells of a city as owned by it (map tiles are mutated). */
export function markCityCells(map: PlanetMap, city: City): void {
  for (const c of cityCells(map, city)) {
    const t = map.tiles[c];
    if (t) t.ownerCityId = city.id;
  }
}

/**
 * How much a city wants a cell for its border (higher first). Distance to the center dominates;
 * within one distance land that some district can use wins, more so with a feature or good
 * stats; water and nests come last.
 */
export function borderScore(map: PlanetMap, center: CellId, cell: CellId): number {
  const tile = map.tiles[cell];
  if (!tile) return -Infinity;
  let value = 0;
  if (!isPassable(tile)) value -= 6;
  else {
    const fits = DISTRICT_IDS.filter((d) => DISTRICTS[d].allowedTerrain.includes(tile.terrain));
    if (fits.length > 0) value += 3;
    if (tile.feature) value += 4;
    let best = 0;
    for (const d of fits) {
      const bonus = districtStatBonus(map, cell, d);
      best = Math.max(
        best,
        Object.values(bonus).reduce((a, b) => a + (b ?? 0), 0),
      );
    }
    value += best;
  }
  return -100 * cellDistance(gridOf(map), center, cell) + value;
}

/** Cells a city could claim next, best first (read-only). */
export function borderCandidates(state: GameState, city: City): CellId[] {
  const map = getMap(state, city.planetId);
  if (!map) return [];
  const taken = getTerritory(state, city.planetId);
  const seen = new Set<CellId>();
  for (const c of cityTerritory(state, city))
    for (const n of neighborsOf(map, c)) if (!taken.has(n)) seen.add(n);
  return [...seen]
    .map((cell) => ({ cell, score: borderScore(map, city.pos, cell) }))
    .sort((a, b) => b.score - a.score || a.cell - b.cell)
    .map((x) => x.cell);
}

/** Draft only: the city claims up to `count` border cells, one at a time. */
export function claimBorder(draft: GameState, city: City, count: number): CellId[] {
  const claimed: CellId[] = [];
  for (let i = 0; i < count; i++) {
    const next = borderCandidates(draft, city)[0];
    if (next === undefined) break;
    city.border.push(next);
    claimed.push(next);
  }
  return claimed;
}

/** Draft only: border claims for every level the city reached and hasn't claimed for yet. */
function claimForLevels(draft: GameState, city: City): void {
  const level = cityLevel(city);
  while (city.borderLevel < level) {
    city.borderLevel += 1;
    claimBorder(draft, city, BALANCE.borderClaims[city.borderLevel - 1] ?? 0);
    pushLog(draft, `${city.name} grows to level ${city.borderLevel}; its border expands.`);
  }
}

/**
 * Draft only: population growth after production. Each network's food balance (after units and
 * pops ate, see `produce`) is split evenly between its cities; a positive share, plus the
 * growth of the city's buildings, goes into the growth box. A full box adds a pop while there
 * is housing. A network that went hungry makes every one of its cities lose its box and a pop.
 */
export function growCities(
  draft: GameState,
  reports: readonly { network: string[]; turn: NetworkTurn }[],
): void {
  for (const { network, turn } of reports) {
    const cities = network
      .map((id) => draft.cities.find((c) => c.id === id))
      .filter((c): c is City => c !== undefined);
    if (cities.length === 0) continue;
    const share = Math.floor(Math.max(0, turn.net.food) / cities.length);
    for (const city of cities) {
      if (turn.shortfall.food > 0) {
        city.growth = 0;
        if (city.pop > 1) {
          city.pop -= 1;
          pushLog(draft, `${city.name} is starving: its population falls to ${city.pop}.`);
        }
        continue;
      }
      let gain = share;
      for (const b of city.buildings) gain += BUILDINGS[b].growth;
      city.growth += gain;
      const need = growthThreshold(city.pop);
      if (city.growth < need) continue;
      if (city.pop >= cityHousing(draft, city)) {
        city.growth = need;
        continue;
      }
      city.growth -= need;
      city.pop += 1;
      pushLog(draft, `${city.name} grows to ${city.pop} pop.`);
      claimForLevels(draft, city);
    }
  }
}
