/** Hostile fauna: spawning from nests and per-turn AI. All functions mutate a draft. */
import { BALANCE } from './data/balance';
import { RESOURCE_IDS } from './data/resources';
import { TERRAIN } from './data/terrain';
import { UNITS } from './data/units';
import { resolveUnitAttack } from './combat';
import { allocId, pushLog } from './draft';
import { cellDistance, type CellId } from './grid';
import { occupiedTiles, reconstructPath, searchPaths } from './movement';
import { getMap, gridOf, isPassable, neighborsOf, unitAt } from './queries';
import { randomPick } from './rng';
import type { GameState, Planet, PlanetMap, Resources, Unit } from './types';

type Target =
  { kind: 'unit'; unitId: string; pos: CellId } | { kind: 'city'; cityId: string; pos: CellId };

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id, 'en', { numeric: true });
}

function pickTarget(draft: GameState, map: PlanetMap, unit: Unit): Target | undefined {
  const sight = UNITS[unit.type].sight;
  const grid = gridOf(map);
  const dist = (a: CellId, b: CellId) => cellDistance(grid, a, b);
  const prey = Object.values(draft.units)
    .filter((u) => u.owner === 'player' && u.planetId === unit.planetId)
    .map((u) => ({ u, d: dist(u.pos, unit.pos) }))
    .filter((x) => x.d <= sight)
    .sort((a, b) => a.d - b.d || byId(a.u, b.u));
  const first = prey[0];
  if (first) return { kind: 'unit', unitId: first.u.id, pos: first.u.pos };
  const city = draft.cities
    .filter((c) => c.planetId === unit.planetId && dist(c.pos, unit.pos) <= sight)
    .sort((a, b) => dist(a.pos, unit.pos) - dist(b.pos, unit.pos) || byId(a, b))[0];
  if (city) return { kind: 'city', cityId: city.id, pos: city.pos };
  return undefined;
}

function moveToward(draft: GameState, map: PlanetMap, unit: Unit, goal: CellId): void {
  const search = searchPaths(map, unit.pos, occupiedTiles(draft, unit.planetId, unit.id));
  const best = neighborsOf(map, goal)
    .filter((k) => search.cost.has(k))
    .sort((a, b) => (search.cost.get(a) ?? 0) - (search.cost.get(b) ?? 0) || a - b)[0];
  if (best === undefined) return;
  const path = reconstructPath(search, best) ?? [];
  let spent = 0;
  for (const step of path) {
    const c = search.cost.get(step) ?? Infinity;
    if (c > unit.movesLeft) break;
    unit.pos = step;
    spent = c;
  }
  unit.movesLeft -= spent;
}

function wander(draft: GameState, map: PlanetMap, unit: Unit): void {
  const home = unit.homeNest;
  const grid = gridOf(map);
  const options = neighborsOf(map, unit.pos).filter((n) => {
    const tile = map.tiles[n];
    if (!isPassable(tile) || !tile) return false;
    if ((TERRAIN[tile.terrain].moveCost ?? Infinity) > unit.movesLeft) return false;
    if (unitAt(draft, unit.planetId, n)) return false;
    return home === undefined || cellDistance(grid, n, home) <= BALANCE.faunaLeash;
  });
  if (options.length === 0) return;
  const to = randomPick(draft, options);
  const tile = map.tiles[to];
  unit.movesLeft -= tile ? (TERRAIN[tile.terrain].moveCost ?? 0) : 0;
  unit.pos = to;
}

function strike(draft: GameState, unit: Unit, target: Target): void {
  unit.hasAttacked = true;
  if (target.kind === 'unit') {
    if (draft.units[target.unitId]) resolveUnitAttack(draft, unit.id, target.unitId);
    return;
  }
  // A raid hits only the raided city's own warehouse, not the rest of its network.
  const city = draft.cities.find((c) => c.id === target.cityId);
  if (city) {
    const loss: Partial<Resources> = BALANCE.raidLoss;
    for (const k of RESOURCE_IDS) city.stock[k] = Math.max(0, city.stock[k] - (loss[k] ?? 0));
  }
  pushLog(draft, `${UNITS[unit.type].name} raids ${city?.name ?? 'the city'}! Supplies lost.`);
}

function actUnit(draft: GameState, unit: Unit): void {
  unit.movesLeft = UNITS[unit.type].moves;
  unit.hasAttacked = false;
  const map = getMap(draft, unit.planetId);
  if (!map) return;
  const target = pickTarget(draft, map, unit);
  if (!target) {
    wander(draft, map, unit);
    return;
  }
  const adjacent = () => neighborsOf(map, unit.pos).includes(target.pos);
  if (!adjacent()) moveToward(draft, map, unit, target.pos);
  if (adjacent()) strike(draft, unit, target);
}

/** Every fauna unit acts once, in deterministic id order. */
export function runFaunaTurn(draft: GameState): void {
  const ids = Object.values(draft.units)
    .filter((u) => u.owner === 'fauna')
    .sort(byId)
    .map((u) => u.id);
  for (const id of ids) {
    const unit = draft.units[id];
    if (unit) actUnit(draft, unit); // may have died to a counterattack earlier this turn
  }
}

function playablePlanets(draft: GameState): Planet[] {
  return draft.system.planets.filter((p) => p.map);
}

/** Nests spawn a crawler every `nestSpawnInterval` turns, up to `maxFaunaPerNest` alive each. */
export function spawnFauna(draft: GameState): void {
  if (draft.turn % BALANCE.nestSpawnInterval !== 0) return;
  for (const planet of playablePlanets(draft)) {
    const map = planet.map;
    if (!map) continue;
    const nests = map.tiles.filter((t) => t.nest).map((t) => t.cell);
    for (const nestCell of nests) {
      const alive = Object.values(draft.units).filter((u) => u.homeNest === nestCell).length;
      if (alive >= BALANCE.maxFaunaPerNest) continue;
      const spots = neighborsOf(map, nestCell).filter(
        (n) => isPassable(map.tiles[n]) && !unitAt(draft, planet.id, n),
      );
      if (spots.length === 0) continue;
      const pos = randomPick(draft, spots);
      const def = UNITS.crawler;
      const id = allocId(draft, 'unit');
      draft.units[id] = {
        id,
        type: def.id,
        owner: 'fauna',
        planetId: planet.id,
        pos,
        hp: def.maxHp,
        movesLeft: 0,
        hasAttacked: true,
        homeNest: nestCell,
      };
      pushLog(draft, `A ${def.name} emerges from a nest.`);
    }
  }
}
