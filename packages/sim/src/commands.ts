/**
 * Player actions as typed commands. applyCommand never mutates its input; on failure it returns
 * the original state together with a human-readable error.
 */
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
import { cloneState } from './draft';
import type { CellId } from './grid';
import { reachableTiles } from './movement';
import { dequeue, enqueue, moveQueueItem } from './queue';
import { getMap, neighborsOf, unitGroup, unitsAt } from './queries';
import type {
  AbilityUse,
  BattleState,
  GameState,
  QueueOrder,
  QueueSite,
  Unit,
  UnitOrder,
} from './types';

export type Command =
  /** Pays for an order and adds it to the end of a city's or district's production queue. */
  | { type: 'enqueue'; site: QueueSite; order: QueueOrder }
  /** Cancels the order at `index` of a queue (full refund). */
  | { type: 'dequeue'; site: QueueSite; index: number }
  /** Moves the order at `from` of a queue to position `to`. */
  | { type: 'moveQueueItem'; site: QueueSite; from: number; to: number }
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
    case 'enqueue':
      error = enqueue(draft, cmd.site, cmd.order);
      break;
    case 'dequeue':
      error = dequeue(draft, cmd.site, cmd.index);
      break;
    case 'moveQueueItem':
      error = moveQueueItem(draft, cmd.site, cmd.from, cmd.to);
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
