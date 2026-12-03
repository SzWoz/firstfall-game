/** Hostile fauna: spawning from nests and per-turn AI. All functions mutate a draft. */
import { BALANCE } from './data/balance';
import { MAX_NEST_LEVEL, nestLevelDef } from './data/fauna';
import { RESOURCE_IDS } from './data/resources';
import { TERRAIN } from './data/terrain';
import { UNITS } from './data/units';
import { isEngaged, isTileInBattle, openBattle } from './battle/engage';
import { allocId, pushLog } from './draft';
import { cellDistance, type CellId } from './grid';
import { occupiedTiles, reconstructPath, searchPaths } from './movement';
import {
  byUnitId,
  getMap,
  gridOf,
  isPassable,
  neighborsOf,
  nestFauna,
  nestLevel,
  unitAt,
  unitsAt,
} from './queries';
import { randomPick } from './rng';
import type { GameState, Planet, PlanetMap, Resources, Unit } from './types';

type Target = { kind: 'army'; pos: CellId } | { kind: 'city'; cityId: string; pos: CellId };

/** A fauna army: the fauna units on one tile, acting together (sorted by id). */
type Pack = Unit[];

function lead(pack: Pack): Unit {
  return pack[0] as Unit;
}

function pickTarget(draft: GameState, map: PlanetMap, pack: Pack): Target | undefined {
  const at = lead(pack).pos;
  const planetId = lead(pack).planetId;
  const sight = Math.min(...pack.map((u) => UNITS[u.type].sight));
  const grid = gridOf(map);
  const dist = (a: CellId, b: CellId) => cellDistance(grid, a, b);
  const prey = Object.values(draft.units)
    .filter((u) => u.owner === 'player' && u.planetId === planetId)
    .filter((u) => !isTileInBattle(draft, planetId, u.pos))
    .map((u) => ({ u, d: dist(u.pos, at) }))
    .filter((x) => x.d <= sight)
    .sort((a, b) => a.d - b.d || byUnitId(a.u, b.u));
  const first = prey[0];
  if (first) return { kind: 'army', pos: first.u.pos };
  const city = draft.cities
    .filter((c) => c.planetId === planetId && dist(c.pos, at) <= sight)
    .sort((a, b) => dist(a.pos, at) - dist(b.pos, at) || byUnitId(a, b))[0];
  if (city) return { kind: 'city', cityId: city.id, pos: city.pos };
  return undefined;
}

function movePack(pack: Pack, to: CellId, cost: number): void {
  for (const u of pack) {
    u.pos = to;
    u.movesLeft -= cost;
  }
}

function moveToward(draft: GameState, map: PlanetMap, pack: Pack, goal: CellId): void {
  const ids = new Set(pack.map((u) => u.id));
  const search = searchPaths(map, lead(pack).pos, occupiedTiles(draft, lead(pack).planetId, ids));
  const best = neighborsOf(map, goal)
    .filter((k) => search.cost.has(k))
    .sort((a, b) => (search.cost.get(a) ?? 0) - (search.cost.get(b) ?? 0) || a - b)[0];
  if (best === undefined) return;
  const path = reconstructPath(search, best) ?? [];
  const moves = Math.min(...pack.map((u) => u.movesLeft));
  let to: CellId | undefined;
  let spent = 0;
  for (const step of path) {
    const c = search.cost.get(step) ?? Infinity;
    if (c > moves) break;
    to = step;
    spent = c;
  }
  if (to !== undefined) movePack(pack, to, spent);
}

function wander(draft: GameState, map: PlanetMap, pack: Pack): void {
  const home = lead(pack).homeNest;
  const grid = gridOf(map);
  const moves = Math.min(...pack.map((u) => u.movesLeft));
  const options = neighborsOf(map, lead(pack).pos).filter((n) => {
    const tile = map.tiles[n];
    if (!isPassable(tile) || !tile) return false;
    if ((TERRAIN[tile.terrain].moveCost ?? Infinity) > moves) return false;
    if (unitAt(draft, lead(pack).planetId, n)) return false;
    return home === undefined || cellDistance(grid, n, home) <= BALANCE.faunaLeash;
  });
  if (options.length === 0) return;
  const to = randomPick(draft, options);
  const tile = map.tiles[to];
  movePack(pack, to, tile ? (TERRAIN[tile.terrain].moveCost ?? 0) : 0);
}

/**
 * The pack opens a battle against the player army on the target tile (it is fought from the
 * next map turn on); a city is raided at once.
 */
function strike(draft: GameState, pack: Pack, target: Target): void {
  for (const u of pack) u.hasAttacked = true;
  const planetId = lead(pack).planetId;
  if (target.kind === 'army') {
    if (isTileInBattle(draft, planetId, target.pos)) return;
    if (isTileInBattle(draft, planetId, lead(pack).pos)) return;
    openBattle(draft, planetId, target.pos, pack);
    return;
  }
  // A raid hits only the raided city's own warehouse, not the rest of its network.
  const city = draft.cities.find((c) => c.id === target.cityId);
  if (city) {
    const loss: Partial<Resources> = BALANCE.raidLoss;
    for (const k of RESOURCE_IDS) city.stock[k] = Math.max(0, city.stock[k] - (loss[k] ?? 0));
  }
  const who = UNITS[lead(pack).type].name;
  const verb = pack.length > 1 ? `A pack of ${pack.length} ${who}s raids` : `${who} raids`;
  pushLog(draft, `${verb} ${city?.name ?? 'the city'}! Supplies lost.`);
}

function actPack(draft: GameState, pack: Pack): void {
  for (const u of pack) {
    u.movesLeft = UNITS[u.type].moves;
    u.hasAttacked = false;
  }
  const map = getMap(draft, lead(pack).planetId);
  if (!map) return;
  const target = pickTarget(draft, map, pack);
  if (!target) {
    wander(draft, map, pack);
    return;
  }
  const adjacent = () => neighborsOf(map, lead(pack).pos).includes(target.pos);
  if (!adjacent()) moveToward(draft, map, pack, target.pos);
  if (adjacent()) strike(draft, pack, target);
}

/**
 * Every fauna pack (the fauna on one tile, minus units engaged in a battle) acts once, in order
 * of its lowest unit id.
 */
export function runFaunaTurn(draft: GameState): void {
  const packs = new Map<string, string[]>();
  for (const u of Object.values(draft.units).sort(byUnitId)) {
    if (u.owner !== 'fauna') continue;
    const key = `${u.planetId}:${u.pos}`;
    const ids = packs.get(key);
    if (ids) ids.push(u.id);
    else packs.set(key, [u.id]);
  }
  for (const ids of packs.values()) {
    // Engaged units fight in their battle instead.
    const pack = ids
      .map((id) => draft.units[id])
      .filter((u): u is Unit => Boolean(u) && !isEngaged(draft, (u as Unit).id));
    if (pack.length > 0) actPack(draft, pack);
  }
}

function playablePlanets(draft: GameState): Planet[] {
  return draft.system.planets.filter((p) => p.map);
}

/** Nests gain a level every `BALANCE.nestLevelUpTurns` turns since their last level-up. */
export function ageNests(draft: GameState): void {
  for (const planet of playablePlanets(draft)) {
    for (const tile of planet.map?.tiles ?? []) {
      const nest = tile.nest;
      if (!nest) continue;
      const level = nestLevel(nest);
      if (level >= MAX_NEST_LEVEL) continue;
      if (draft.turn - (nest.leveledAt ?? 0) < BALANCE.nestLevelUpTurns) continue;
      nest.level = level + 1;
      nest.leveledAt = draft.turn;
      pushLog(draft, `An alien nest grows to level ${level + 1}.`);
    }
  }
}

/**
 * While a nest has fewer living units than its level's capacity, its respawn timer counts down
 * and spawns one unit (a tier the level allows) when it runs out; a full nest's timer stands
 * still, so it starts again only when one of its units dies. A new unit joins a pack of the same
 * nest next to it when there is room, else takes a free neighbor tile.
 */
export function spawnFauna(draft: GameState): void {
  for (const planet of playablePlanets(draft)) {
    const map = planet.map;
    if (!map) continue;
    for (const tile of map.tiles) {
      const nest = tile.nest;
      if (!nest) continue;
      const def = nestLevelDef(nestLevel(nest));
      const alive = nestFauna(draft, planet.id, tile.cell);
      if (alive.length >= def.capacity) {
        delete nest.respawnIn;
        continue;
      }
      const left = (nest.respawnIn ?? def.respawnTurns) - 1;
      if (left > 0) {
        nest.respawnIn = left;
        continue;
      }
      const near = neighborsOf(map, tile.cell).filter((n) => isPassable(map.tiles[n]));
      const packs = near.filter((n) => {
        const here = unitsAt(draft, planet.id, n);
        return (
          here.length > 0 &&
          here.every((u) => u.homeNest === tile.cell) &&
          here.length < BALANCE.armySize
        );
      });
      const free = near.filter((n) => unitsAt(draft, planet.id, n).length === 0);
      const spots = packs.length > 0 ? packs : free;
      if (spots.length === 0) {
        nest.respawnIn = 1; // blocked: try again next turn
        continue;
      }
      const pos = randomPick(draft, spots);
      const types = Object.values(UNITS).filter(
        (u) => u.owner === 'fauna' && def.tiers.includes(u.tier),
      );
      const unit = randomPick(draft, types);
      const id = allocId(draft, 'unit');
      draft.units[id] = {
        id,
        type: unit.id,
        owner: 'fauna',
        planetId: planet.id,
        pos,
        hp: unit.maxHp,
        movesLeft: 0,
        hasAttacked: true,
        homeNest: tile.cell,
      };
      if (alive.length + 1 < def.capacity) nest.respawnIn = def.respawnTurns;
      else delete nest.respawnIn;
      pushLog(draft, `A ${unit.name} emerges from a nest.`);
    }
  }
}
