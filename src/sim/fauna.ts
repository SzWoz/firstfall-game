/** Hostile fauna: spawning from nests and per-turn AI. All functions mutate a draft. */
import { BALANCE } from '../data/balance';
import { TERRAIN } from '../data/terrain';
import { UNITS } from '../data/units';
import { resolveUnitAttack } from './combat';
import { allocId, pushLog } from './draft';
import { areNeighbors, hexDistance, hexKey, hexNeighbors, parseHexKey, type HexCoord } from './hex';
import { occupiedTiles, reconstructPath, searchPaths } from './movement';
import { getMap, isPassable, unitAt } from './queries';
import { randomPick } from './rng';
import type { GameState, Planet, Unit } from './types';

type Target =
  { kind: 'unit'; unitId: string; pos: HexCoord } | { kind: 'city'; cityId: string; pos: HexCoord };

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id, 'en', { numeric: true });
}

function pickTarget(draft: GameState, unit: Unit): Target | undefined {
  const sight = UNITS[unit.type].sight;
  const prey = Object.values(draft.units)
    .filter((u) => u.owner === 'player' && u.planetId === unit.planetId)
    .map((u) => ({ u, d: hexDistance(u.pos, unit.pos) }))
    .filter((x) => x.d <= sight)
    .sort((a, b) => a.d - b.d || byId(a.u, b.u));
  const first = prey[0];
  if (first) return { kind: 'unit', unitId: first.u.id, pos: first.u.pos };
  const city = draft.cities
    .filter((c) => c.planetId === unit.planetId && hexDistance(c.pos, unit.pos) <= sight)
    .sort((a, b) => hexDistance(a.pos, unit.pos) - hexDistance(b.pos, unit.pos) || byId(a, b))[0];
  if (city) return { kind: 'city', cityId: city.id, pos: city.pos };
  return undefined;
}

function moveToward(draft: GameState, unit: Unit, goal: HexCoord): void {
  const map = getMap(draft, unit.planetId);
  if (!map) return;
  const search = searchPaths(map, unit.pos, occupiedTiles(draft, unit.planetId, unit.id));
  const best = hexNeighbors(goal)
    .map(hexKey)
    .filter((k) => search.cost[k] !== undefined)
    .sort((a, b) => (search.cost[a] ?? 0) - (search.cost[b] ?? 0))[0];
  if (best === undefined) return;
  const path = reconstructPath(search, best) ?? [];
  let spent = 0;
  for (const step of path) {
    const c = search.cost[step] ?? Infinity;
    if (c > unit.movesLeft) break;
    unit.pos = parseHexKey(step);
    spent = c;
  }
  unit.movesLeft -= spent;
}

function wander(draft: GameState, unit: Unit): void {
  const map = getMap(draft, unit.planetId);
  if (!map) return;
  const home = unit.homeNest ? parseHexKey(unit.homeNest) : undefined;
  const options = hexNeighbors(unit.pos).filter((n) => {
    const tile = map.tiles[hexKey(n)];
    if (!isPassable(tile) || !tile) return false;
    if ((TERRAIN[tile.terrain].moveCost ?? Infinity) > unit.movesLeft) return false;
    if (unitAt(draft, unit.planetId, n)) return false;
    return !home || hexDistance(n, home) <= BALANCE.faunaLeash;
  });
  if (options.length === 0) return;
  const to = randomPick(draft, options);
  const tile = map.tiles[hexKey(to)];
  unit.movesLeft -= tile ? (TERRAIN[tile.terrain].moveCost ?? 0) : 0;
  unit.pos = to;
}

function strike(draft: GameState, unit: Unit, target: Target): void {
  unit.hasAttacked = true;
  if (target.kind === 'unit') {
    if (draft.units[target.unitId]) resolveUnitAttack(draft, unit.id, target.unitId);
    return;
  }
  const loss = BALANCE.raidLoss;
  draft.resources = {
    food: Math.max(0, draft.resources.food - loss.food),
    materials: Math.max(0, draft.resources.materials - loss.materials),
    energy: Math.max(0, draft.resources.energy - loss.energy),
  };
  const city = draft.cities.find((c) => c.id === target.cityId);
  pushLog(draft, `${UNITS[unit.type].name} raids ${city?.name ?? 'the city'}! Supplies lost.`);
}

function actUnit(draft: GameState, unit: Unit): void {
  unit.movesLeft = UNITS[unit.type].moves;
  unit.hasAttacked = false;
  const target = pickTarget(draft, unit);
  if (!target) {
    wander(draft, unit);
    return;
  }
  if (!areNeighbors(unit.pos, target.pos)) moveToward(draft, unit, target.pos);
  if (areNeighbors(unit.pos, target.pos)) strike(draft, unit, target);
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
    const nests = Object.keys(map.tiles)
      .filter((k) => map.tiles[k]?.nest)
      .sort();
    for (const nestKey of nests) {
      const alive = Object.values(draft.units).filter((u) => u.homeNest === nestKey).length;
      if (alive >= BALANCE.maxFaunaPerNest) continue;
      const spots = hexNeighbors(parseHexKey(nestKey)).filter(
        (n) => isPassable(map.tiles[hexKey(n)]) && !unitAt(draft, planet.id, n),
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
        homeNest: nestKey,
      };
      pushLog(draft, `A ${def.name} emerges from a nest.`);
    }
  }
}
