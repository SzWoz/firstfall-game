/**
 * Player actions as typed commands. applyCommand never mutates its input; on failure it returns
 * the original state together with a human-readable error.
 */
import { DISTRICTS } from '../data/districts';
import { UNITS } from '../data/units';
import { resolveNestAttack, resolveUnitAttack } from './combat';
import { allocId, cloneState, pushLog } from './draft';
import { areNeighbors, hexKey, hexNeighbors, type HexCoord } from './hex';
import { reachableTiles } from './movement';
import {
  addResources,
  canAfford,
  cityForBuild,
  getCity,
  getMap,
  isInBuildRange,
  isPassable,
  ownedTiles,
  playerUnitCap,
  playerUnitCount,
  unitAt,
} from './queries';
import type { City, DistrictId, GameState, Tile, UnitTypeId } from './types';

export type Command =
  | { type: 'buildDistrict'; planetId: string; at: HexCoord; district: DistrictId }
  | { type: 'trainUnit'; cityId: string; unit: UnitTypeId }
  | { type: 'moveUnit'; unitId: string; to: HexCoord }
  | { type: 'attack'; unitId: string; target: HexCoord };

export type CommandResult =
  { ok: true; state: GameState } | { ok: false; state: GameState; error: string };

type Handler<C extends Command> = (draft: GameState, cmd: C) => string | undefined;

/** Read-only validation for building a district; returns an error message or undefined. */
export function buildDistrictError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'buildDistrict' }>, 'type'>,
): string | undefined {
  const def = DISTRICTS[cmd.district];
  if (!def) return 'Unknown district type.';
  const map = getMap(state, cmd.planetId);
  if (!map) return 'This planet has no surface map.';
  const tile = map.tiles[hexKey(cmd.at)];
  if (!tile) return 'Tile is off the map.';
  if (tile.ownerCityId) return 'Tile is already developed.';
  if (!def.allowedTerrain.includes(tile.terrain))
    return `${def.name} cannot be built on this terrain.`;
  if (!isInBuildRange(state, cmd.planetId, cmd.at)) return 'Tile must border your territory.';
  const occupant = unitAt(state, cmd.planetId, cmd.at);
  if (occupant && occupant.owner !== 'player') return 'Hostile creatures occupy this tile.';
  if (!cityForBuild(state, cmd.planetId)) return 'No city on this planet.';
  if (!canAfford(state.resources, { materials: def.cost }))
    return `Not enough materials (${def.cost} needed).`;
  return undefined;
}

const buildDistrict: Handler<Extract<Command, { type: 'buildDistrict' }>> = (draft, cmd) => {
  const error = buildDistrictError(draft, cmd);
  if (error) return error;
  const def = DISTRICTS[cmd.district];
  const tile = getMap(draft, cmd.planetId)?.tiles[hexKey(cmd.at)] as Tile;
  const city = cityForBuild(draft, cmd.planetId) as City;

  draft.resources = addResources(draft.resources, { materials: def.cost }, -1);
  tile.district = cmd.district;
  tile.ownerCityId = city.id;
  pushLog(draft, `${def.name} built.`);
  return undefined;
};

function findSpawnTile(
  draft: GameState,
  cityId: string,
  planetId: string,
  unit: UnitTypeId,
): Tile | undefined {
  const map = getMap(draft, planetId);
  const city = getCity(draft, cityId);
  if (!map || !city) return undefined;
  const producers = ownedTiles(map, cityId).filter(
    (t) => t.district && DISTRICTS[t.district].enablesUnits.includes(unit),
  );
  const candidates: Tile[] = [];
  for (const p of producers) candidates.push(p);
  for (const p of producers)
    for (const n of hexNeighbors(p.coord)) {
      const t = map.tiles[hexKey(n)];
      if (t) candidates.push(t);
    }
  const center = map.tiles[hexKey(city.pos)];
  if (center) candidates.push(center);
  return candidates.find((t) => isPassable(t) && !unitAt(draft, planetId, t.coord));
}

const trainUnit: Handler<Extract<Command, { type: 'trainUnit' }>> = (draft, cmd) => {
  const def = UNITS[cmd.unit];
  if (!def || def.owner !== 'player') return 'Unit cannot be trained.';
  const city = getCity(draft, cmd.cityId);
  if (!city) return 'City not found.';
  const map = getMap(draft, city.planetId);
  if (!map) return 'City planet has no map.';
  const hasProducer = ownedTiles(map, city.id).some(
    (t) => t.district && DISTRICTS[t.district].enablesUnits.includes(cmd.unit),
  );
  if (!hasProducer) return `Requires a district that trains ${def.name}s.`;
  if (playerUnitCount(draft) >= playerUnitCap(draft))
    return 'Unit limit reached. Build more Habitats.';
  if (!canAfford(draft.resources, def.cost)) return 'Not enough resources.';
  const spawn = findSpawnTile(draft, city.id, city.planetId, cmd.unit);
  if (!spawn) return 'No free tile to deploy the unit.';

  draft.resources = addResources(draft.resources, def.cost, -1);
  const id = allocId(draft, 'unit');
  draft.units[id] = {
    id,
    type: def.id,
    owner: 'player',
    planetId: city.planetId,
    pos: spawn.coord,
    hp: def.maxHp,
    movesLeft: 0,
    hasAttacked: true,
  };
  pushLog(draft, `${def.name} trained in ${city.name}.`);
  return undefined;
};

const moveUnit: Handler<Extract<Command, { type: 'moveUnit' }>> = (draft, cmd) => {
  const unit = draft.units[cmd.unitId];
  if (!unit || unit.owner !== 'player') return 'You can only move your own units.';
  const cost = reachableTiles(draft, unit)[hexKey(cmd.to)];
  if (cost === undefined) return 'Destination is out of reach.';
  unit.pos = { q: cmd.to.q, r: cmd.to.r };
  unit.movesLeft -= cost;
  return undefined;
};

const attack: Handler<Extract<Command, { type: 'attack' }>> = (draft, cmd) => {
  const unit = draft.units[cmd.unitId];
  if (!unit || unit.owner !== 'player') return 'You can only attack with your own units.';
  if (unit.hasAttacked) return 'This unit has already attacked this turn.';
  if (!areNeighbors(unit.pos, cmd.target)) return 'Target must be adjacent.';
  const map = getMap(draft, unit.planetId);
  const tile = map?.tiles[hexKey(cmd.target)];
  if (!tile) return 'Invalid target.';
  const enemy = unitAt(draft, unit.planetId, cmd.target);
  unit.hasAttacked = true;
  unit.movesLeft = 0;
  if (enemy && enemy.owner !== unit.owner) {
    resolveUnitAttack(draft, unit.id, enemy.id);
    return undefined;
  }
  if (tile.nest) {
    resolveNestAttack(draft, unit.id, tile);
    return undefined;
  }
  return 'Nothing hostile there.';
};

export function applyCommand(state: GameState, cmd: Command): CommandResult {
  const draft = cloneState(state);
  let error: string | undefined;
  switch (cmd.type) {
    case 'buildDistrict':
      error = buildDistrict(draft, cmd);
      break;
    case 'trainUnit':
      error = trainUnit(draft, cmd);
      break;
    case 'moveUnit':
      error = moveUnit(draft, cmd);
      break;
    case 'attack':
      error = attack(draft, cmd);
      break;
    default: {
      const never: never = cmd;
      error = `Unknown command ${JSON.stringify(never)}`;
    }
  }
  return error === undefined ? { ok: true, state: draft } : { ok: false, state, error };
}
