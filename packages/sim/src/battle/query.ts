/**
 * Read-only battle helpers shared by the resolver, the AI and the battle view: who stands where,
 * paths and AP costs, hit chances, visibility and order validation. Nothing here mutates.
 */
import { BALANCE } from '../data/balance';
import { BATTLE_ABILITIES, type BattleAbilityDef } from '../data/battlefield';
import { UNITS, type TacticalStats } from '../data/units';
import { baseDamage } from '../combat';
import type {
  AbilityUse,
  BattleCellId,
  BattleField,
  BattleState,
  BattleStep,
  BattleStructure,
  BattleTrait,
  BattleUnit,
  Owner,
  UnitOrder,
} from '../types';
import { hexesInRange } from './hexgrid';
import {
  axialOf,
  cellIdOf,
  coverAgainst,
  enterCost,
  fieldCell,
  fieldDistance,
  fieldNeighbors,
  hasLineOfSight,
  isOpenCell,
} from './field';

export const BATTLE_STANCES = ['overwatch', 'hold', 'advance', 'retreat'] as const;
/** Most steps in one unit's orders, and most cells in one move step. */
export const MAX_ORDER_STEPS = 6;
export const MAX_PATH_CELLS = 32;

/** How a shot is fired: aimed (an order or a hold), overwatch reaction, advancing snap shot. */
export type ShotMode = 'aimed' | 'overwatch' | 'advance';

export function otherSide(owner: Owner): Owner {
  return owner === 'player' ? 'fauna' : 'player';
}

export function tacticalOf(type: BattleUnit['type']): TacticalStats {
  return UNITS[type].tactical;
}

export function battleUnit(battle: BattleState, id: string): BattleUnit | undefined {
  return battle.units.find((u) => u.id === id);
}

/** A unit or structure that can be attacked, by id. */
export interface BattleTarget {
  id: string;
  owner: Owner;
  cell: BattleCellId;
  defense: number;
  structure: boolean;
}

export function targetOf(battle: BattleState, id: string): BattleTarget | undefined {
  const u = battleUnit(battle, id);
  if (u)
    return { id, owner: u.owner, cell: u.cell, defense: UNITS[u.type].defense, structure: false };
  const s = battle.structures.find((x: BattleStructure) => x.id === id);
  if (s) return { id, owner: s.owner, cell: s.cell, defense: s.defense, structure: true };
  return undefined;
}

/** Every enemy of `owner` that can be attacked (units by id, then structures). */
export function enemyTargets(battle: BattleState, owner: Owner): BattleTarget[] {
  const out: BattleTarget[] = [];
  for (const u of battle.units)
    if (u.owner !== owner) out.push(targetOf(battle, u.id) as BattleTarget);
  for (const s of battle.structures)
    if (s.owner !== owner) out.push(targetOf(battle, s.id) as BattleTarget);
  return out;
}

/** Cells holding a unit or structure, except the units listed in `except`. */
export function occupiedCells(
  battle: BattleState,
  except: ReadonlySet<string> = new Set(),
): Set<BattleCellId> {
  const out = new Set<BattleCellId>();
  for (const u of battle.units) if (!except.has(u.id)) out.add(u.cell);
  for (const s of battle.structures) out.add(s.cell);
  return out;
}

export interface FieldSearch {
  /** Movement points to reach each cell. */
  cost: Map<BattleCellId, number>;
  prev: Map<BattleCellId, BattleCellId>;
}

/**
 * Cheapest paths over open cells (slow cells cost 2), not entering `blocked`. Costs are small
 * integers, so a bucket queue in insertion order keeps it deterministic.
 */
export function searchField(
  field: BattleField,
  from: BattleCellId,
  blocked: ReadonlySet<BattleCellId>,
  maxCost = Infinity,
): FieldSearch {
  const cost = new Map<BattleCellId, number>([[from, 0]]);
  const prev = new Map<BattleCellId, BattleCellId>();
  const buckets: BattleCellId[][] = [[from]];
  for (let c = 0; c < buckets.length; c++) {
    for (const cur of buckets[c] ?? []) {
      if (cost.get(cur) !== c) continue;
      for (const n of fieldNeighbors(field, cur)) {
        if (blocked.has(n) || !isOpenCell(field, n)) continue;
        const nc = c + enterCost(field, n);
        if (nc > maxCost) continue;
        const known = cost.get(n);
        if (known !== undefined && known <= nc) continue;
        cost.set(n, nc);
        prev.set(n, cur);
        while (buckets.length <= nc) buckets.push([]);
        (buckets[nc] as BattleCellId[]).push(n);
      }
    }
  }
  return { cost, prev };
}

/** Path from the search origin to `to`, origin excluded; undefined if unreachable. */
export function fieldPath(search: FieldSearch, to: BattleCellId): BattleCellId[] | undefined {
  if (!search.cost.has(to)) return undefined;
  const path: BattleCellId[] = [];
  let cur: BattleCellId | undefined = to;
  while (cur !== undefined && search.prev.has(cur)) {
    path.unshift(cur);
    cur = search.prev.get(cur);
  }
  return path;
}

/** Movement points of a path (slow cells cost 2). */
export function pathPoints(field: BattleField, path: readonly BattleCellId[]): number {
  return path.reduce((sum, c) => sum + enterCost(field, c), 0);
}

/** AP a move along `path` costs: 1 AP per `speed` movement points, rounded up. */
export function moveApCost(
  field: BattleField,
  type: BattleUnit['type'],
  path: readonly BattleCellId[],
): number {
  return Math.ceil(pathPoints(field, path) / tacticalOf(type).speed);
}

/** AP an order step costs. */
export function stepApCost(field: BattleField, type: BattleUnit['type'], step: BattleStep): number {
  return step.kind === 'move' ? moveApCost(field, type, step.path) : 1;
}

/** Cheapest path for a unit to `to` around the current units, or undefined. */
export function battlePath(
  battle: BattleState,
  unitId: string,
  to: BattleCellId,
): BattleCellId[] | undefined {
  const u = battleUnit(battle, unitId);
  if (!u) return undefined;
  return fieldPath(searchField(battle.field, u.cell, occupiedCells(battle, new Set([u.id]))), to);
}

/** Cells a unit can reach this round with `ap` AP (default: its AP), with their AP cost. */
export function battleReachable(
  battle: BattleState,
  unitId: string,
  ap?: number,
): Map<BattleCellId, number> {
  const out = new Map<BattleCellId, number>();
  const u = battleUnit(battle, unitId);
  if (!u) return out;
  const t = tacticalOf(u.type);
  const budget = (ap ?? u.ap) * t.speed;
  const search = searchField(battle.field, u.cell, occupiedCells(battle, new Set([u.id])), budget);
  for (const [cell, points] of search.cost)
    if (cell !== u.cell) out.set(cell, Math.ceil(points / t.speed));
  return out;
}

function modePenalty(mode: ShotMode): number {
  if (mode === 'overwatch') return BALANCE.battleOverwatchPenalty;
  if (mode === 'advance') return BALANCE.battleAdvancePenalty;
  return 0;
}

/**
 * Hit chance (percent) of a unit of type `type` on cell `from` attacking cell `to`: 0 when out
 * of range or line of sight. Ranged: aim − cover facing the shooter − range penalty (per cell
 * beyond half range) + high ground − overwatch / advance penalty, clamped to
 * [battleMinHit, battleMaxHit]. Melee strikes on an adjacent cell always hit (100).
 */
export function hitChanceFrom(
  field: BattleField,
  type: BattleUnit['type'],
  from: BattleCellId,
  to: BattleCellId,
  mode: ShotMode = 'aimed',
): number {
  const t = tacticalOf(type);
  const d = fieldDistance(field, from, to);
  if (d === 0 || d > t.range) return 0;
  if (t.melee) return 100;
  if (!hasLineOfSight(field, from, to)) return 0;
  const cover = coverAgainst(field, to, from);
  let chance = t.aim - modePenalty(mode);
  if (cover === 1) chance -= BALANCE.battleHalfCover;
  if (cover === 2) chance -= BALANCE.battleFullCover;
  chance -= Math.max(0, d - Math.ceil(t.range / 2)) * BALANCE.battleRangePenalty;
  if (fieldCell(field, from)?.high && !fieldCell(field, to)?.high)
    chance += BALANCE.battleHighGround;
  return Math.min(BALANCE.battleMaxHit, Math.max(BALANCE.battleMinHit, chance));
}

/** Hit chance of unit `shooterId` against unit or structure `targetId` where they stand now. */
export function battleHitChance(
  battle: BattleState,
  shooterId: string,
  targetId: string,
  mode: ShotMode = 'aimed',
): number {
  const u = battleUnit(battle, shooterId);
  const t = targetOf(battle, targetId);
  if (!u || !t || t.owner === u.owner) return 0;
  return hitChanceFrom(battle.field, u.type, u.cell, t.cell, mode);
}

/** Damage before the ±1 roll that a unit type deals to a target with `defense`. */
export function expectedDamage(type: BattleUnit['type'], defense: number): number {
  return Math.max(1, Math.round(baseDamage(UNITS[type].attack, defense)));
}

/** Sight radius of a unit on a cell (+1 on high ground). */
export function sightFrom(
  field: BattleField,
  type: BattleUnit['type'],
  cell: BattleCellId,
): number {
  return tacticalOf(type).sight + (fieldCell(field, cell)?.high ? 1 : 0);
}

/** Cells some unit of `owner` sees (within sight and line of sight), sorted by id. */
export function battleVisibleCells(battle: BattleState, owner: Owner): BattleCellId[] {
  const seen = new Set<BattleCellId>();
  const field = battle.field;
  const eyes = battle.units.filter((u) => u.owner === owner);
  for (const s of battle.structures) if (s.owner === owner) seen.add(s.cell);
  field.cells.forEach((c, id) => {
    if (!c || seen.has(id)) return;
    for (const u of eyes) {
      const d = fieldDistance(field, u.cell, id);
      if (d <= sightFrom(field, u.type, u.cell) && (d <= 1 || hasLineOfSight(field, u.cell, id))) {
        seen.add(id);
        return;
      }
    }
  });
  return [...seen].sort((a, b) => a - b);
}

/**
 * Validates one side's orders for the next round; returns an error message or undefined. Each
 * listed unit must be on the field and of `owner`, listed once; moves must follow adjacent open
 * cells from where the unit will be; shots need a ranged unit and melee a melee unit, both at an
 * enemy; the steps' AP must fit the unit's AP. Runtime situations (a blocked cell, a dead or
 * hidden target) are handled by the resolver, not rejected here.
 */
export function battleOrdersError(
  battle: BattleState,
  owner: Owner,
  orders: readonly UnitOrder[],
): string | undefined {
  if (battle.result) return 'This battle is over.';
  const seen = new Set<string>();
  for (const o of orders) {
    if (seen.has(o.unitId)) return 'A unit has two sets of orders.';
    seen.add(o.unitId);
    const u = battleUnit(battle, o.unitId);
    if (!u || u.owner !== owner) return 'You can only command your own units on the field.';
    if (!(BATTLE_STANCES as readonly string[]).includes(o.stance)) return 'Unknown stance.';
    if (o.steps.length > MAX_ORDER_STEPS) return 'Too many steps.';
    const t = tacticalOf(u.type);
    let pos = u.cell;
    let ap = 0;
    for (const step of o.steps) {
      if (step.kind === 'move') {
        if (step.path.length === 0 || step.path.length > MAX_PATH_CELLS) return 'Invalid path.';
        for (const c of step.path) {
          if (!fieldNeighbors(battle.field, pos).includes(c))
            return 'Paths must follow adjacent cells.';
          if (!isOpenCell(battle.field, c)) return 'Paths can not cross obstacles.';
          if (battle.structures.some((s) => s.cell === c)) return 'Paths can not cross structures.';
          pos = c;
        }
      } else {
        const target = targetOf(battle, step.target);
        if (!target || target.owner === owner) return 'Attacks must target an enemy.';
        if (step.kind === 'shoot' && t.melee) return 'This unit fights in melee.';
        if (step.kind === 'melee' && !t.melee) return 'This unit has no melee attack.';
      }
      ap += stepApCost(battle.field, u.type, step);
    }
    if (ap > u.ap) return 'Not enough action points.';
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Side abilities (traits with an `ability`, data/battlefield.ts BATTLE_ABILITIES)

/** Most ability uses in one side's orders (one per trait). */
export const MAX_ABILITY_USES = 8;

export function battleTrait(battle: BattleState, id: string): BattleTrait | undefined {
  return battle.field.traits?.find((t) => t.id === id);
}

/** Rounds until a trait's ability can be used again (0 = ready now). */
export function abilityReadyIn(battle: BattleState, traitId: string): number {
  return Math.max(0, (battle.cooldowns?.[traitId] ?? 0) - battle.round);
}

export interface BattleAbility {
  trait: BattleTrait;
  def: BattleAbilityDef;
  /** Rounds until it is ready (0 = ready). */
  readyIn: number;
}

/** The side abilities `owner` has in this battle, in trait order. */
export function battleAbilities(battle: BattleState, owner: Owner): BattleAbility[] {
  const out: BattleAbility[] = [];
  for (const trait of battle.field.traits ?? []) {
    if (trait.owner !== owner || !trait.ability) continue;
    out.push({
      trait,
      def: BATTLE_ABILITIES[trait.ability],
      readyIn: abilityReadyIn(battle, trait.id),
    });
  }
  return out;
}

/** Field cells within `radius` of `center`, in id order. */
export function cellsInRadius(
  field: BattleField,
  center: BattleCellId,
  radius: number,
): BattleCellId[] {
  const out: BattleCellId[] = [];
  for (const a of hexesInRange(axialOf(field, center), radius)) {
    const id = cellIdOf(field, a);
    if (id !== undefined) out.push(id);
  }
  return out.sort((a, b) => a - b);
}

/** Why `target` is no valid target for the area ability of `trait`, or undefined. */
export function abilityTargetError(
  battle: BattleState,
  trait: BattleTrait,
  target: BattleCellId | undefined,
): string | undefined {
  if (!trait.ability) return 'This has no ability.';
  const def = BATTLE_ABILITIES[trait.ability];
  if (def.target !== 'area') return target === undefined ? undefined : 'It takes no target.';
  if (target === undefined || !fieldCell(battle.field, target)) return 'Pick a target cell.';
  if (fieldDistance(battle.field, trait.cell, target) > def.range) return 'Out of range.';
  if (def.sight) {
    const own = (id: BattleCellId) => {
      const c = fieldCell(battle.field, id);
      return c?.patch === trait.patch && (c.obstacle === 'building' || c.obstacle === 'wall');
    };
    if (!hasLineOfSight(battle.field, trait.cell, target, own)) return 'No line of sight.';
  }
  return undefined;
}

/** Cells an area ability of `trait` can target, in id order (empty for other abilities). */
export function abilityReach(battle: BattleState, trait: BattleTrait): BattleCellId[] {
  if (!trait.ability || BATTLE_ABILITIES[trait.ability].target !== 'area') return [];
  return cellsInRadius(battle.field, trait.cell, BATTLE_ABILITIES[trait.ability].range).filter(
    (c) => !abilityTargetError(battle, trait, c),
  );
}

/** The cells a use of an ability acts on: the area around its target, or the wall's gates. */
export function abilityCells(battle: BattleState, use: AbilityUse): BattleCellId[] {
  const trait = battleTrait(battle, use.source);
  if (!trait) return [];
  const def = BATTLE_ABILITIES[use.ability];
  if (def.target === 'gates') return [...(trait.gates ?? [])];
  return use.target === undefined ? [] : cellsInRadius(battle.field, use.target, def.radius);
}

/**
 * Validates one side's ability uses for the next round; returns an error message or undefined.
 * Each must name a trait of `owner` giving that ability, at most once, ready (off cooldown),
 * with a valid target for area abilities.
 */
export function battleAbilitiesError(
  battle: BattleState,
  owner: Owner,
  uses: readonly AbilityUse[],
): string | undefined {
  if (battle.result) return 'This battle is over.';
  if (uses.length > MAX_ABILITY_USES) return 'Too many abilities.';
  const seen = new Set<string>();
  for (const use of uses) {
    if (seen.has(use.source)) return 'An ability is used twice.';
    seen.add(use.source);
    const trait = battleTrait(battle, use.source);
    if (!trait || trait.owner !== owner || trait.ability !== use.ability)
      return 'Your side has no such ability here.';
    if (abilityReadyIn(battle, trait.id) > 0)
      return `${BATTLE_ABILITIES[use.ability].name} is not ready.`;
    const error = abilityTargetError(battle, trait, use.target);
    if (error) return error;
  }
  return undefined;
}
