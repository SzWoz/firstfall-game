/**
 * Battle AI: computes one side's orders for the next round from the battle state. Used for the
 * fauna every round, and for the player's units on auto-resolve and at endTurn. Deterministic:
 * units are handled in id order, ties broken by cell id, nothing random.
 *
 * - Melee units (Crawlers) charge the nearest enemy they see (or, seeing none, the nearest
 *   enemy at all), each taking a different free cell next to it, and strike when they get there.
 * - Ranged units weigh staying put (two shots) against moving up to 1 AP to a cell with cover
 *   and a shot (one shot); with nothing in sight they advance one AP towards the nearest enemy,
 *   preferring cover, and go on overwatch.
 * - Side abilities (`aiAbilities`) are used as soon as they are ready: area abilities against
 *   enemies on the reachable cell covering the most visible enemy units, a supply drop on the
 *   cell covering the most own units, seal gates while a visible enemy unit is within
 *   `SEAL_DISTANCE` of a gate. Nothing in reach: not used.
 */
import type {
  AbilityUse,
  BattleCellId,
  BattleState,
  BattleStep,
  BattleUnit,
  Owner,
  UnitOrder,
} from '../types';
import { coverAgainst, fieldDistance, fieldNeighbors, isOpenCell } from './field';
import {
  abilityReach,
  battleAbilities,
  battleVisibleCells,
  cellsInRadius,
  enemyTargets,
  expectedDamage,
  fieldPath,
  hitChanceFrom,
  moveApCost,
  searchField,
  tacticalOf,
  type BattleTarget,
} from './query';

/** Score of one cover level for a ranged unit's position, against two shots' worth of damage. */
const COVER_WEIGHT = 200;
/** Seal the gates when a visible enemy unit is this close to one. */
const SEAL_DISTANCE = 3;

function nearest(
  battle: BattleState,
  from: BattleCellId,
  targets: readonly BattleTarget[],
): BattleTarget | undefined {
  let best: BattleTarget | undefined;
  let bestD = Infinity;
  for (const t of targets) {
    const d = fieldDistance(battle.field, from, t.cell);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

/** Truncates a path to the longest prefix the unit can pay with `ap` AP. */
function affordable(
  battle: BattleState,
  u: BattleUnit,
  path: readonly BattleCellId[],
  ap: number,
): BattleCellId[] {
  const out: BattleCellId[] = [];
  for (const c of path) {
    if (moveApCost(battle.field, u.type, [...out, c]) > ap) break;
    out.push(c);
  }
  return out;
}

function meleeOrder(
  battle: BattleState,
  u: BattleUnit,
  targets: BattleTarget[],
  blocked: Set<BattleCellId>,
): UnitOrder {
  const t = tacticalOf(u.type);
  const order: UnitOrder = { unitId: u.id, stance: 'hold', steps: [] };
  const target = nearest(battle, u.cell, targets);
  if (!target) return order;
  if (fieldDistance(battle.field, u.cell, target.cell) === 1) {
    order.steps.push({ kind: 'melee', target: target.id });
    return order;
  }
  const search = searchField(battle.field, u.cell, blocked);
  const goals = fieldNeighbors(battle.field, target.cell)
    .filter((c) => search.cost.has(c) && isOpenCell(battle.field, c))
    .sort((a, b) => (search.cost.get(a) ?? 0) - (search.cost.get(b) ?? 0) || a - b);
  const goal = goals[0];
  if (goal === undefined) return order;
  const full = fieldPath(search, goal) ?? [];
  if (moveApCost(battle.field, u.type, full) <= t.ap - 1) {
    order.steps.push({ kind: 'move', path: full }, { kind: 'melee', target: target.id });
    blocked.add(goal);
    return order;
  }
  const path = affordable(battle, u, full, t.ap);
  if (path.length > 0) {
    order.steps.push({ kind: 'move', path });
    blocked.add(path[path.length - 1] as BattleCellId);
  }
  return order;
}

function rangedOrder(
  battle: BattleState,
  u: BattleUnit,
  visible: BattleTarget[],
  all: BattleTarget[],
  blocked: Set<BattleCellId>,
): UnitOrder {
  const t = tacticalOf(u.type);
  const field = battle.field;
  const bestShot = (from: BattleCellId) => {
    let best: BattleTarget | undefined;
    let score = 0;
    for (const target of visible) {
      const s =
        hitChanceFrom(field, u.type, from, target.cell) * expectedDamage(u.type, target.defense);
      if (s > score) {
        score = s;
        best = target;
      }
    }
    return { best, score };
  };
  const threat = nearest(
    battle,
    u.cell,
    all.filter((x) => !x.structure),
  );
  const coverAt = (c: BattleCellId) => (threat ? coverAgainst(field, c, threat.cell) : 0);

  const search = searchField(field, u.cell, blocked, t.speed);
  const cells = [...search.cost.keys()].filter((c) => c !== u.cell).sort((a, b) => a - b);

  const here = bestShot(u.cell);
  let choice: { cell: BattleCellId; value: number; target?: BattleTarget } = {
    cell: u.cell,
    value: here.best ? 2 * here.score + COVER_WEIGHT * coverAt(u.cell) : -1,
    target: here.best,
  };
  for (const c of cells) {
    const shot = bestShot(c);
    if (!shot.best) continue;
    const value = shot.score + COVER_WEIGHT * coverAt(c);
    if (value > choice.value) choice = { cell: c, value, target: shot.best };
  }

  if (choice.target) {
    const steps: BattleStep[] = [];
    if (choice.cell !== u.cell) {
      steps.push({ kind: 'move', path: fieldPath(search, choice.cell) ?? [] });
      blocked.add(choice.cell);
      steps.push({ kind: 'shoot', target: choice.target.id });
    } else {
      steps.push(
        { kind: 'shoot', target: choice.target.id },
        { kind: 'shoot', target: choice.target.id },
      );
    }
    return { unitId: u.id, stance: 'hold', steps };
  }

  // Nothing to shoot: advance one AP towards the nearest enemy, preferring cover, and watch.
  const goal = nearest(battle, u.cell, all);
  if (!goal) return { unitId: u.id, stance: 'overwatch', steps: [] };
  let best = u.cell;
  let bestKey = [fieldDistance(field, u.cell, goal.cell), -coverAt(u.cell)];
  for (const c of cells) {
    const key = [fieldDistance(field, c, goal.cell), -coverAt(c)];
    if (
      (key[0] as number) < (bestKey[0] as number) ||
      (key[0] === bestKey[0] && (key[1] as number) < (bestKey[1] as number))
    ) {
      best = c;
      bestKey = key;
    }
  }
  if (best === u.cell) return { unitId: u.id, stance: 'overwatch', steps: [] };
  blocked.add(best);
  return {
    unitId: u.id,
    stance: 'overwatch',
    steps: [{ kind: 'move', path: fieldPath(search, best) ?? [] }],
  };
}

/** Orders for every unit of `owner` on the field, in unit id order. */
export function aiOrders(battle: BattleState, owner: Owner): UnitOrder[] {
  const visibleCells = new Set(battleVisibleCells(battle, owner));
  const all = enemyTargets(battle, owner);
  const visible = all.filter((t) => visibleCells.has(t.cell));
  // Cells other units stand on or were already sent to this round.
  const blocked = new Set<BattleCellId>([
    ...battle.units.map((x) => x.cell),
    ...battle.structures.map((s) => s.cell),
  ]);
  const out: UnitOrder[] = [];
  for (const u of battle.units) {
    if (u.owner !== owner) continue;
    blocked.delete(u.cell);
    if (tacticalOf(u.type).melee) {
      const units = visible.filter((x) => !x.structure);
      const pool = units.length > 0 ? units : visible.length > 0 ? visible : all;
      out.push(meleeOrder(battle, u, pool, blocked));
    } else {
      out.push(rangedOrder(battle, u, visible, all, blocked));
    }
    const last = out[out.length - 1] as UnitOrder;
    if (!last.steps.some((s) => s.kind === 'move')) blocked.add(u.cell);
  }
  return out;
}

/** Ability uses for `owner` this round, in trait order (see the module comment). */
export function aiAbilities(battle: BattleState, owner: Owner): AbilityUse[] {
  const field = battle.field;
  const visibleCells = new Set(battleVisibleCells(battle, owner));
  const enemies = battle.units.filter((u) => u.owner !== owner && visibleCells.has(u.cell));
  const friends = battle.units.filter((u) => u.owner === owner);
  const out: AbilityUse[] = [];
  for (const { trait, def, readyIn } of battleAbilities(battle, owner)) {
    if (readyIn > 0 || !trait.ability) continue;
    if (def.target === 'gates') {
      const near = enemies.some((e) =>
        (trait.gates ?? []).some((g) => fieldDistance(field, e.cell, g) <= SEAL_DISTANCE),
      );
      if (near) out.push({ ability: trait.ability, source: trait.id });
      continue;
    }
    const pool = def.apGain ? friends : enemies;
    if (pool.length === 0) continue;
    const reach = new Set(abilityReach(battle, trait));
    let best: BattleCellId | undefined;
    let bestCount = 0;
    // Candidate centers: the cells of the units it should cover (cell id order).
    for (const c of [...new Set(pool.map((u) => u.cell))].sort((a, b) => a - b)) {
      if (!reach.has(c)) continue;
      const area = new Set(cellsInRadius(field, c, def.radius));
      const count = pool.filter((u) => area.has(u.cell)).length;
      if (count > bestCount) {
        bestCount = count;
        best = c;
      }
    }
    if (best !== undefined) out.push({ ability: trait.ability, source: trait.id, target: best });
  }
  return out;
}
