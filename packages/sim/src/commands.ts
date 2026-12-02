/**
 * Player actions as typed commands. applyCommand never mutates its input; on failure it returns
 * the original state together with a human-readable error.
 */
import { BUILDINGS } from './data/buildings';
import { DISTRICTS, maxDistrictLevel } from './data/districts';
import { UPGRADES } from './data/upgrades';
import { UNITS } from './data/units';
import { BALANCE } from './data/balance';
import {
  getBattle,
  isEngaged,
  isTileInBattle,
  openBattle,
  playRound,
  retreatFromBattle,
} from './battle/engage';
import { battleAbilitiesError, battleOrdersError } from './battle/query';
import { canAffordFrom, payFrom } from './economy';
import { allocId, cloneState, pushLog } from './draft';
import { isCell, type CellId } from './grid';
import { reachableTiles } from './movement';
import {
  cityForBuild,
  districtLevel,
  districtSlots,
  districtUpgrades,
  getCity,
  getMap,
  isInBuildRange,
  gridOf,
  isPassable,
  neighborsOf,
  ownedTiles,
  playerUnitCap,
  playerUnitCount,
  hasArmyRoom,
  unitGroup,
  unitsAt,
} from './queries';
import type {
  AbilityUse,
  BattleState,
  BuildingId,
  City,
  DistrictId,
  GameState,
  Tile,
  Unit,
  UnitOrder,
  UnitTypeId,
  UpgradeId,
} from './types';

export type Command =
  | { type: 'buildDistrict'; planetId: string; at: CellId; district: DistrictId }
  | { type: 'buildBuilding'; planetId: string; at: CellId; slot: number; building: BuildingId }
  | { type: 'upgradeDistrict'; planetId: string; at: CellId }
  | { type: 'buildUpgrade'; planetId: string; at: CellId; slot: number; upgrade: UpgradeId }
  | { type: 'trainUnit'; cityId: string; unit: UnitTypeId }
  /** Moves units standing on one tile together; a subset splits the army, a friendly tile merges. */
  | { type: 'moveUnits'; unitIds: string[]; to: CellId }
  /** The listed units (one tile) open a battle against the adjacent enemy army or nest. */
  | { type: 'attack'; unitIds: string[]; target: CellId }
  /** The player's orders for the next round of a battle; the round is resolved at once. */
  | { type: 'battleOrders'; battleId: string; orders: UnitOrder[]; abilities?: AbilityUse[] }
  /** Plays the rest of this map turn's rounds of a battle with the AI on both sides. */
  | { type: 'battleAutoResolve'; battleId: string }
  /** The player's side leaves the battle; the survivors stay on their map tiles. */
  | { type: 'battleRetreat'; battleId: string };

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
  const tile = isCell(gridOf(map), cmd.at) ? map.tiles[cmd.at] : undefined;
  if (!tile) return 'Tile is off the map.';
  if (tile.ownerCityId) return 'Tile is already developed.';
  if (!def.allowedTerrain.includes(tile.terrain))
    return `${def.name} cannot be built on this terrain.`;
  if (!isInBuildRange(state, cmd.planetId, cmd.at)) return 'Tile must border your territory.';
  if (unitsAt(state, cmd.planetId, cmd.at).some((u) => u.owner !== 'player'))
    return 'Hostile creatures occupy this tile.';
  const city = cityForBuild(state, cmd.planetId);
  if (!city) return 'No city on this planet.';
  if (!canAffordFrom(state, city.id, { materials: def.cost }))
    return `Not enough materials (${def.cost} needed).`;
  return undefined;
}

const buildDistrict: Handler<Extract<Command, { type: 'buildDistrict' }>> = (draft, cmd) => {
  const error = buildDistrictError(draft, cmd);
  if (error) return error;
  const def = DISTRICTS[cmd.district];
  const tile = getMap(draft, cmd.planetId)?.tiles[cmd.at] as Tile;
  const city = cityForBuild(draft, cmd.planetId) as City;

  payFrom(draft, city.id, { materials: def.cost });
  tile.district = cmd.district;
  tile.ownerCityId = city.id;
  tile.buildings = districtSlots(tile);
  pushLog(draft, `${def.name} built.`);
  return undefined;
};

/** Read-only validation for building in a district slot; returns an error message or undefined. */
export function buildBuildingError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'buildBuilding' }>, 'type'>,
): string | undefined {
  const def = BUILDINGS[cmd.building];
  if (!def) return 'Unknown building type.';
  const map = getMap(state, cmd.planetId);
  if (!map) return 'This planet has no surface map.';
  const tile = isCell(gridOf(map), cmd.at) ? map.tiles[cmd.at] : undefined;
  if (!tile) return 'Tile is off the map.';
  if (!tile.district || !tile.ownerCityId) return 'Buildings need one of your districts.';
  if (def.district !== tile.district)
    return `${def.name} belongs in a ${DISTRICTS[def.district].name} district.`;
  const slots = districtSlots(tile);
  if (!Number.isInteger(cmd.slot) || cmd.slot < 0 || cmd.slot >= slots.length)
    return 'No such building slot.';
  if (slots[cmd.slot]) return 'This slot is already built.';
  if (!canAffordFrom(state, tile.ownerCityId, def.cost)) return 'Not enough resources.';
  return undefined;
}

const buildBuilding: Handler<Extract<Command, { type: 'buildBuilding' }>> = (draft, cmd) => {
  const error = buildBuildingError(draft, cmd);
  if (error) return error;
  const def = BUILDINGS[cmd.building];
  const tile = getMap(draft, cmd.planetId)?.tiles[cmd.at] as Tile;
  payFrom(draft, tile.ownerCityId as string, def.cost);
  const slots = districtSlots(tile);
  slots[cmd.slot] = cmd.building;
  tile.buildings = slots;
  pushLog(draft, `${def.name} built.`);
  return undefined;
};

/** One of your districts at `at`, or an error message. */
function ownDistrict(state: GameState, planetId: string, at: CellId): Tile | string {
  const map = getMap(state, planetId);
  if (!map) return 'This planet has no surface map.';
  const tile = isCell(gridOf(map), at) ? map.tiles[at] : undefined;
  if (!tile) return 'Tile is off the map.';
  if (!tile.district || !tile.ownerCityId) return 'This needs one of your districts.';
  return tile;
}

/** Read-only validation for raising a district's level; returns an error message or undefined. */
export function upgradeDistrictError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'upgradeDistrict' }>, 'type'>,
): string | undefined {
  const tile = ownDistrict(state, cmd.planetId, cmd.at);
  if (typeof tile === 'string') return tile;
  const def = DISTRICTS[tile.district as DistrictId];
  const level = districtLevel(tile);
  if (level >= maxDistrictLevel(def)) return 'The district is at its highest level.';
  const cost = def.levelCosts[level - 1] ?? {};
  if (!canAffordFrom(state, tile.ownerCityId as string, cost)) return 'Not enough resources.';
  return undefined;
}

const upgradeDistrict: Handler<Extract<Command, { type: 'upgradeDistrict' }>> = (draft, cmd) => {
  const error = upgradeDistrictError(draft, cmd);
  if (error) return error;
  const tile = getMap(draft, cmd.planetId)?.tiles[cmd.at] as Tile;
  const def = DISTRICTS[tile.district as DistrictId];
  const level = districtLevel(tile);
  payFrom(draft, tile.ownerCityId as string, def.levelCosts[level - 1] ?? {});
  tile.level = level + 1;
  tile.upgrades = districtUpgrades(tile);
  pushLog(draft, `${def.name} raised to level ${level + 1}.`);
  return undefined;
};

/** Read-only validation for building in an upgrade slot; returns an error message or undefined. */
export function buildUpgradeError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'buildUpgrade' }>, 'type'>,
): string | undefined {
  const def = UPGRADES[cmd.upgrade];
  if (!def) return 'Unknown upgrade.';
  const tile = ownDistrict(state, cmd.planetId, cmd.at);
  if (typeof tile === 'string') return tile;
  if (!def.districts.includes(tile.district as DistrictId))
    return `${def.name} cannot be built in a ${DISTRICTS[tile.district as DistrictId].name} district.`;
  const slots = districtUpgrades(tile);
  if (!Number.isInteger(cmd.slot) || cmd.slot < 0 || cmd.slot >= slots.length)
    return 'No such upgrade slot. Raise the district level first.';
  if (slots[cmd.slot]) return 'This upgrade slot is already used.';
  if (slots.includes(cmd.upgrade)) return `${def.name} is already built here.`;
  if (!canAffordFrom(state, tile.ownerCityId as string, def.cost)) return 'Not enough resources.';
  return undefined;
}

const buildUpgrade: Handler<Extract<Command, { type: 'buildUpgrade' }>> = (draft, cmd) => {
  const error = buildUpgradeError(draft, cmd);
  if (error) return error;
  const def = UPGRADES[cmd.upgrade];
  const tile = getMap(draft, cmd.planetId)?.tiles[cmd.at] as Tile;
  payFrom(draft, tile.ownerCityId as string, def.cost);
  const slots = districtUpgrades(tile);
  slots[cmd.slot] = cmd.upgrade;
  tile.upgrades = slots;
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
    for (const n of neighborsOf(map, p.cell)) {
      const t = map.tiles[n];
      if (t) candidates.push(t);
    }
  const center = map.tiles[city.pos];
  if (center) candidates.push(center);
  return candidates.find((t) => isPassable(t) && hasArmyRoom(draft, planetId, t.cell, 'player', 1));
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
  if (!canAffordFrom(draft, city.id, def.cost)) return 'Not enough resources.';
  const spawn = findSpawnTile(draft, city.id, city.planetId, cmd.unit);
  if (!spawn) return 'No free tile to deploy the unit.';

  payFrom(draft, city.id, def.cost);
  const id = allocId(draft, 'unit');
  draft.units[id] = {
    id,
    type: def.id,
    owner: 'player',
    planetId: city.planetId,
    pos: spawn.cell,
    hp: def.maxHp,
    movesLeft: 0,
    hasAttacked: true,
    homeCityId: city.id,
  };
  pushLog(draft, `${def.name} trained in ${city.name}.`);
  return undefined;
};

/** Read-only validation for moving a group of units; returns an error message or undefined. */
export function moveUnitsError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'moveUnits' }>, 'type'>,
): string | undefined {
  const group = unitGroup(state, cmd.unitIds, 'player');
  if (typeof group === 'string') return group;
  if (group.some((u) => isEngaged(state, u.id))) return 'Units in a battle can not move.';
  if (!reachableTiles(state, group).has(cmd.to)) return 'Destination is out of reach.';
  return undefined;
}

const moveUnits: Handler<Extract<Command, { type: 'moveUnits' }>> = (draft, cmd) => {
  const error = moveUnitsError(draft, cmd);
  if (error) return error;
  const group = unitGroup(draft, cmd.unitIds, 'player') as Unit[];
  const cost = reachableTiles(draft, group).get(cmd.to) as number;
  for (const u of group) {
    u.pos = cmd.to;
    u.movesLeft -= cost;
  }
  return undefined;
};

/** Read-only validation for an attack; returns an error message or undefined. */
export function attackError(
  state: GameState,
  cmd: Omit<Extract<Command, { type: 'attack' }>, 'type'>,
): string | undefined {
  const group = unitGroup(state, cmd.unitIds, 'player');
  if (typeof group === 'string') return group;
  if (group.some((u) => isEngaged(state, u.id))) return 'Units in a battle can not attack.';
  if (group.some((u) => u.hasAttacked)) return 'A selected unit has already attacked this turn.';
  const first = group[0] as Unit;
  const map = getMap(state, first.planetId);
  if (!map || !neighborsOf(map, first.pos).includes(cmd.target)) return 'Target must be adjacent.';
  const tile = map.tiles[cmd.target];
  if (!tile) return 'Invalid target.';
  const enemies = unitsAt(state, first.planetId, cmd.target).some((u) => u.owner !== 'player');
  if (!enemies && !tile.nest) return 'Nothing hostile there.';
  if (isTileInBattle(state, first.planetId, cmd.target))
    return 'A battle is already fought there; armies next to it join as reinforcements.';
  return undefined;
}

/** Opens a battle of the group against the whole army (and nest) on the target tile. */
const attack: Handler<Extract<Command, { type: 'attack' }>> = (draft, cmd) => {
  const error = attackError(draft, cmd);
  if (error) return error;
  const group = unitGroup(draft, cmd.unitIds, 'player') as Unit[];
  openBattle(draft, (group[0] as Unit).planetId, cmd.target, group);
  return undefined;
};

/** A battle the player can still play rounds in this map turn, or an error message. */
export function battleRoundError(state: GameState, battleId: string): string | undefined {
  const battle = getBattle(state, battleId);
  if (!battle) return 'No such battle.';
  if (battle.result) return 'This battle is over.';
  if (battle.roundsThisTurn >= BALANCE.battleRoundsPerTurn)
    return 'This battle has played its rounds for this turn.';
  return undefined;
}

const battleOrders: Handler<Extract<Command, { type: 'battleOrders' }>> = (draft, cmd) => {
  const roundError = battleRoundError(draft, cmd.battleId);
  if (roundError) return roundError;
  const error = battleOrdersError(
    getBattle(draft, cmd.battleId) as BattleState,
    'player',
    cmd.orders,
  );
  if (error) return error;
  const abilities = cmd.abilities ?? [];
  const abilityError = battleAbilitiesError(
    getBattle(draft, cmd.battleId) as BattleState,
    'player',
    abilities,
  );
  if (abilityError) return abilityError;
  playRound(draft, cmd.battleId, cmd.orders, abilities);
  return undefined;
};

const battleAutoResolve: Handler<Extract<Command, { type: 'battleAutoResolve' }>> = (
  draft,
  cmd,
) => {
  const error = battleRoundError(draft, cmd.battleId);
  if (error) return error;
  for (;;) {
    const b = getBattle(draft, cmd.battleId);
    if (!b || b.roundsThisTurn >= BALANCE.battleRoundsPerTurn) break;
    playRound(draft, cmd.battleId, 'auto');
  }
  return undefined;
};

const battleRetreat: Handler<Extract<Command, { type: 'battleRetreat' }>> = (draft, cmd) => {
  if (!getBattle(draft, cmd.battleId)) return 'No such battle.';
  retreatFromBattle(draft, cmd.battleId);
  return undefined;
};

export function applyCommand(state: GameState, cmd: Command): CommandResult {
  const draft = cloneState(state);
  let error: string | undefined;
  switch (cmd.type) {
    case 'buildDistrict':
      error = buildDistrict(draft, cmd);
      break;
    case 'buildBuilding':
      error = buildBuilding(draft, cmd);
      break;
    case 'upgradeDistrict':
      error = upgradeDistrict(draft, cmd);
      break;
    case 'buildUpgrade':
      error = buildUpgrade(draft, cmd);
      break;
    case 'trainUnit':
      error = trainUnit(draft, cmd);
      break;
    case 'moveUnits':
      error = moveUnits(draft, cmd);
      break;
    case 'attack':
      error = attack(draft, cmd);
      break;
    case 'battleOrders':
      error = battleOrders(draft, cmd);
      break;
    case 'battleAutoResolve':
      error = battleAutoResolve(draft, cmd);
      break;
    case 'battleRetreat':
      error = battleRetreat(draft, cmd);
      break;
    default: {
      const never: never = cmd;
      error = `Unknown command ${JSON.stringify(never)}`;
    }
  }
  return error === undefined ? { ok: true, state: draft } : { ok: false, state, error };
}
