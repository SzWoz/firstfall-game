/**
 * Battles on the strategic map: opening a battle from a map attack, engagement, reinforcement
 * queues, playing rounds against the map state and writing results back. Functions taking a
 * `draft` mutate it (a private clone, CLAUDE.md rule 3); the others are read-only.
 */
import { BALANCE } from '../data/balance';
import { UNITS } from '../data/units';
import { allocId, pushLog } from '../draft';
import type { CellId } from '../grid';
import { byUnitId, getMap, unitsAt } from '../queries';
import { random } from '../rng';
import type { BattleState, GameState, ReinforcementEntry, Tile, Unit, UnitOrder } from '../types';
import { aiOrders } from './ai';
import { generateBattleField, patchOfMapCell } from './field';
import { otherSide, tacticalOf } from './query';
import {
  battleOutcome,
  enterReinforcements,
  freeCellsInPatch,
  resolveRound,
  type BattleEvent,
} from './resolve';

export function battlesOf(state: GameState): BattleState[] {
  return state.battles ?? [];
}

export function getBattle(state: GameState, battleId: string): BattleState | undefined {
  return battlesOf(state).find((b) => b.id === battleId);
}

/** The battle a map unit is fighting in (on the field, not queued), if any. */
export function battleOfUnit(state: GameState, unitId: string): BattleState | undefined {
  return battlesOf(state).find((b) => b.units.some((u) => u.id === unitId));
}

/** Engaged units fight on a battlefield and can't move or attack on the map. */
export function isEngaged(state: GameState, unitId: string): boolean {
  return battleOfUnit(state, unitId) !== undefined;
}

/** True when a map unit waits in some battle's reinforcement queue. */
export function isQueued(state: GameState, unitId: string): boolean {
  return battlesOf(state).some((b) =>
    (['player', 'fauna'] as const).some((o) => b.queues[o].some((e) => e.unitId === unitId)),
  );
}

/** A tile is busy when a battle is fought over it or engaged units stand on it. */
export function isTileInBattle(state: GameState, planetId: string, at: CellId): boolean {
  if (battlesOf(state).some((b) => b.planetId === planetId && b.at === at)) return true;
  return unitsAt(state, planetId, at).some((u) => isEngaged(state, u.id));
}

/** Places units of one side in a patch (nearest its center first); returns those that fit. */
function deploy(battle: BattleState, units: readonly Unit[], patch: number): Unit[] {
  const placed: Unit[] = [];
  for (const u of units) {
    if (battle.units.filter((x) => x.owner === u.owner).length >= BALANCE.battleMaxUnits) break;
    const cell = freeCellsInPatch(battle, patch)[0];
    if (cell === undefined) break;
    battle.units.push({
      id: u.id,
      owner: u.owner,
      type: u.type,
      cell,
      hp: u.hp,
      ap: tacticalOf(u.type).ap,
      stance: 'hold',
    });
    placed.push(u);
  }
  battle.units.sort(byUnitId);
  return placed;
}

/**
 * Mutates the draft: opens a battle of `attackers` (one army, next to `at`) against everything
 * hostile on `at`: the whole army there and the nest, as a structure with the nest's hp. The
 * battle RNG is seeded from the game RNG, which advances once. The attackers' attack and moves
 * are spent. Callers check that no unit involved is engaged and the tile isn't in a battle.
 */
export function openBattle(
  draft: GameState,
  planetId: string,
  at: CellId,
  attackers: readonly Unit[],
): BattleState {
  const first = attackers[0];
  const map = getMap(draft, planetId);
  if (!first || !map) throw new Error('openBattle: no attackers or map');
  const seed = Math.floor(random(draft) * 4294967296) >>> 0;
  const field = generateBattleField(draft, planetId, at, seed);
  const attacker = first.owner;
  const defender = otherSide(attacker);
  const battle: BattleState = {
    id: allocId(draft, 'battle'),
    planetId,
    at,
    attacker,
    defender,
    round: 0,
    roundsThisTurn: 0,
    rngState: (seed ^ 0x9e3779b9) >>> 0,
    field,
    units: [],
    structures: [],
    queues: { player: [], fauna: [] },
  };
  const tile = map.tiles[at] as Tile;
  if (tile.nest) {
    battle.structures.push({
      id: `nest-${at}`,
      kind: 'nest',
      owner: 'fauna',
      cell: field.patches[0]?.center as number,
      hp: tile.nest.hp,
      defense: BALANCE.nestDefense,
    });
  }
  const defenders = unitsAt(draft, planetId, at).filter((u) => u.owner === defender);
  deploy(battle, defenders, 0);
  const patch = patchOfMapCell(field, first.pos) ?? 0;
  deploy(battle, [...attackers].sort(byUnitId), patch);
  for (const u of attackers) {
    u.hasAttacked = true;
    u.movesLeft = 0;
  }
  if (!draft.battles) draft.battles = [];
  draft.battles.push(battle);
  const who = attacker === 'player' ? 'Your troops attack' : 'Hostile creatures attack your troops';
  pushLog(draft, `${who}: a battle begins.`);
  return battle;
}

/**
 * Mutates the draft's battle: drops field units whose map unit is gone, and refreshes the
 * queues from the map (an entry stays while its unit lives, stands on one of the field's
 * patches and isn't engaged anywhere; its hp and patch are updated).
 */
export function refreshBattle(draft: GameState, battle: BattleState): void {
  battle.units = battle.units.filter((u) => draft.units[u.id]);
  for (const owner of ['player', 'fauna'] as const) {
    const kept: ReinforcementEntry[] = [];
    for (const e of battle.queues[owner]) {
      const u = draft.units[e.unitId];
      if (!u || u.owner !== owner || u.planetId !== battle.planetId) continue;
      if (isEngaged(draft, u.id)) continue;
      const patch = patchOfMapCell(battle.field, u.pos);
      if (patch === undefined) continue;
      kept.push({ unitId: u.id, type: u.type, hp: u.hp, patch });
    }
    battle.queues[owner] = kept;
  }
}

/**
 * Mutates the draft: every army of a battle's sides standing on one of its 7 map hexes, not
 * engaged and not queued elsewhere, joins that side's queue (battles in id order; armies by
 * lowest unit id, then units by id). Queued units then enter while their side has room.
 */
export function joinReinforcements(draft: GameState): void {
  for (const battle of battlesOf(draft)) {
    refreshBattle(draft, battle);
    for (const owner of [battle.attacker, battle.defender]) {
      const joining = Object.values(draft.units)
        .filter(
          (u) =>
            u.owner === owner &&
            u.planetId === battle.planetId &&
            patchOfMapCell(battle.field, u.pos) !== undefined &&
            !isEngaged(draft, u.id) &&
            !isQueued(draft, u.id),
        )
        .sort((a, b) => {
          const armyA = unitsAt(draft, a.planetId, a.pos)[0] as Unit;
          const armyB = unitsAt(draft, b.planetId, b.pos)[0] as Unit;
          return byUnitId(armyA, armyB) || byUnitId(a, b);
        });
      for (const u of joining) {
        battle.queues[owner].push({
          unitId: u.id,
          type: u.type,
          hp: u.hp,
          patch: patchOfMapCell(battle.field, u.pos) as number,
        });
      }
    }
    enterReinforcements(battle, 0);
  }
}

/** Mutates the draft: a nest destroyed in battle turns into plains (milestone as on the map). */
function destroyNest(draft: GameState, tile: Tile): void {
  tile.terrain = 'plains';
  delete tile.nest;
  pushLog(draft, 'Your troops destroy an alien nest!');
  if (!draft.milestones.firstNestDestroyed) {
    draft.milestones.firstNestDestroyed = true;
    pushLog(draft, 'Milestone reached: first alien nest destroyed.');
  }
}

/**
 * Mutates the draft: writes a battle's state back to the map after a round. Field units' hp go
 * to their map units, units killed this round are removed for good, the nest's hp is written
 * back (a destroyed nest becomes plains).
 */
function writeBack(draft: GameState, battle: BattleState, events: readonly BattleEvent[]): void {
  for (const u of battle.units) {
    const m = draft.units[u.id];
    if (m) m.hp = u.hp;
  }
  const tile = getMap(draft, battle.planetId)?.tiles[battle.at];
  for (const e of events) {
    if (e.type !== 'death') continue;
    const m = draft.units[e.id];
    if (m) {
      delete draft.units[e.id];
      pushLog(
        draft,
        `${m.owner === 'player' ? 'Your' : 'A'} ${UNITS[m.type].name} falls in battle.`,
      );
    } else if (tile?.nest && e.id === `nest-${battle.at}`) {
      destroyNest(draft, tile);
    }
  }
  for (const s of battle.structures) if (s.kind === 'nest' && tile?.nest) tile.nest.hp = s.hp;
}

/** Mutates the draft: removes a finished battle and logs the outcome. */
function finishBattle(draft: GameState, battle: BattleState): void {
  draft.battles = battlesOf(draft).filter((b) => b.id !== battle.id);
  if (draft.battles.length === 0) delete draft.battles;
  const won = battle.result?.winner === 'player';
  const reason = battle.result?.reason;
  let how: string;
  if (reason === 'retreat') how = 'your troops retreat';
  else if (reason === 'timeout')
    how = battle.attacker === 'player' ? 'your troops withdraw' : 'the attackers withdraw';
  else how = won ? 'the enemy is wiped out' : 'your troops are wiped out';
  pushLog(draft, `Battle ${won ? 'won' : 'lost'}: ${how}.`);
}

function replaceBattle(draft: GameState, next: BattleState): void {
  draft.battles = battlesOf(draft).map((b) => (b.id === next.id ? next : b));
}

/**
 * Mutates the draft: plays one round of a battle. `playerOrders` are the player's orders
 * (validated by the caller) or 'auto' for the AI; the fauna side always uses the AI. Writes the
 * result back to the map and removes the battle when it ends. Returns the round's timeline.
 */
export function playRound(
  draft: GameState,
  battleId: string,
  playerOrders: readonly UnitOrder[] | 'auto',
): BattleEvent[] {
  const battle = getBattle(draft, battleId);
  if (!battle) return [];
  refreshBattle(draft, battle);
  const early = battleOutcome(battle);
  if (early) {
    battle.result = early;
    finishBattle(draft, battle);
    return [{ tick: 0, type: 'end', result: early }];
  }
  const player = playerOrders === 'auto' ? aiOrders(battle, 'player') : playerOrders;
  const { battle: next, events } = resolveRound(battle, player, aiOrders(battle, 'fauna'));
  replaceBattle(draft, next);
  writeBack(draft, next, events);
  if (next.result) finishBattle(draft, next);
  return events;
}

/** Mutates the draft: the player's side leaves the battle; the survivors stay on their tiles. */
export function retreatFromBattle(draft: GameState, battleId: string): void {
  const battle = getBattle(draft, battleId);
  if (!battle) return;
  battle.result = { winner: 'fauna', reason: 'retreat' };
  finishBattle(draft, battle);
}

/**
 * Mutates the draft (endTurn): every battle plays the rounds it has left this map turn with the
 * AI on both sides, in battle id order.
 */
export function autoPlayBattles(draft: GameState): void {
  for (const id of battlesOf(draft).map((b) => b.id)) {
    for (;;) {
      const b = getBattle(draft, id);
      if (!b || b.roundsThisTurn >= BALANCE.battleRoundsPerTurn) break;
      playRound(draft, id, 'auto');
    }
  }
}

/** Mutates the draft (endTurn): a new map turn gives every battle its rounds again. */
export function resetBattleRounds(draft: GameState): void {
  for (const b of battlesOf(draft)) b.roundsThisTurn = 0;
}
