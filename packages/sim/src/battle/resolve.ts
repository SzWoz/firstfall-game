/**
 * The round resolver: plays one round of a battle (simultaneous orders, fixed ticks) and
 * returns the new battle state plus the timeline of what happened. Pure and deterministic: it
 * never mutates its input, all rolls come from `BattleState.rngState`, units act in a fixed
 * order (initiative, then id).
 *
 * A round:
 * - every tick, idle units start their next order step (a move spends its AP when it starts, a
 *   shot or strike spends 1 AP and lands `aimTicks` later);
 * - movers gain progress (thousandths of a cell per tick) and enter their next cell when it is
 *   paid (slow cells cost double). Two movers entering one cell: higher initiative, then lower
 *   id, takes it, the others stop. A cell still occupied at the start of the tick makes the mover
 *   wait (giving up after `battleWaitTicks`); two units swapping cells both stop;
 * - after each entry, an enemy turret trait covering the cell fires once (once per round per
 *   turret), then idle enemies on overwatch with AP left fire a reaction shot at the mover,
 *   and an advancing mover with spare AP fires one snap shot;
 * - shots land: a shot whose target died or left range / line of sight is not spent (AP back);
 * - idle units with AP left and no steps: `hold`, `advance` and `retreat` attack the best enemy
 *   in reach, `overwatch` waits for movers;
 * - a unit on `retreat` that is hit drops its orders and moves (1 AP) to the best covered cell
 *   away from the shooter.
 * Before the first tick, side abilities act (aim and AP marks on the units in their area, sealed
 * gates block movers for the round). After the ticks: AP refill (with ability AP changes), round counters advance, queued reinforcements enter while their
 * side has room, and the end conditions are checked.
 */
import { BALANCE } from '../data/balance';
import { BATTLE_ABILITIES } from '../data/battlefield';
import { UNITS } from '../data/units';
import { rollDamage } from '../combat';
import { randomInt } from '../rng';
import type {
  AbilityUse,
  BattleAbilityId,
  BattleCellId,
  BattleResult,
  BattleState,
  BattleStep,
  BattleUnit,
  Owner,
  UnitOrder,
} from '../types';
import {
  coverAgainst,
  enterCost,
  fieldCell,
  fieldDistance,
  fieldNeighbors,
  isOpenCell,
  patchCells,
} from './field';
import {
  abilityCells,
  battleTrait,
  enemyTargets,
  expectedDamage,
  hitChanceFrom,
  moveApCost,
  searchField,
  fieldPath,
  stepApCost,
  tacticalOf,
  targetOf,
  type ShotMode,
} from './query';

/** One thing that happened during a round, at a tick (0 = before the first tick). */
export type BattleEvent =
  | { tick: number; type: 'move'; unitId: string; from: BattleCellId; to: BattleCellId }
  /** A move was given up (cell taken by a faster unit, a swap, or waited too long). */
  | { tick: number; type: 'stop'; unitId: string; at: BattleCellId }
  /** A shot or strike started; it lands `aimTicks` later (reactions land at once). */
  | { tick: number; type: 'aim'; unitId: string; target: string; mode: ShotMode | 'melee' }
  /** A started shot lost its target (dead, out of range or sight): its AP is refunded. */
  | { tick: number; type: 'cancel'; unitId: string; target: string }
  | {
      tick: number;
      type: 'hit';
      unitId: string;
      target: string;
      damage: number;
      chance: number;
      /** `turret`: a turret trait's automatic shot (`unitId` is the trait id; it always hits). */
      mode: ShotMode | 'melee' | 'turret';
    }
  | {
      tick: number;
      type: 'miss';
      unitId: string;
      target: string;
      chance: number;
      /** `melee`: a suppressed striker missed. */
      mode: ShotMode | 'melee';
    }
  /** A unit or structure (by id) was destroyed. */
  | { tick: number; type: 'death'; id: string; by: string }
  /** A queued reinforcement entered the field. */
  | { tick: number; type: 'enter'; unitId: string; owner: Owner; cell: BattleCellId }
  /**
   * A side ability acted (tick 0): `source` is the trait, `cells` the cells it covers (area or
   * gates), `units` the units it affected.
   */
  | {
      tick: number;
      type: 'ability';
      owner: Owner;
      ability: BattleAbilityId;
      source: string;
      target?: BattleCellId;
      cells: BattleCellId[];
      units: string[];
    }
  | { tick: number; type: 'end'; result: BattleResult };

export interface RoundResult {
  battle: BattleState;
  events: BattleEvent[];
}

type Action =
  | { kind: 'move'; path: BattleCellId[]; idx: number; progress: number; waited: number }
  | { kind: 'aim'; target: string; timer: number; melee: boolean };

interface Actor {
  u: BattleUnit;
  steps: BattleStep[];
  action?: Action;
  alive: boolean;
  snapped: boolean;
  retreated: boolean;
}

/** Movement progress per tick, in thousandths of a cell: `speed` cells per AP-share of a round. */
export function moveRate(type: BattleUnit['type']): number {
  return Math.floor((tacticalOf(type).speed * 1000 * BALANCE.battleAp) / BALANCE.battleRoundTicks);
}

function byInitiative(a: Actor, b: Actor): number {
  const d = tacticalOf(b.u.type).initiative - tacticalOf(a.u.type).initiative;
  return d !== 0 ? d : a.u.id.localeCompare(b.u.id, 'en', { numeric: true });
}

/** Free open cells of a patch nearest its center first (deployment and reinforcement entry). */
export function freeCellsInPatch(battle: BattleState, patch: number): BattleCellId[] {
  const center = battle.field.patches[patch]?.center;
  if (center === undefined) return [];
  const taken = new Set<BattleCellId>([
    ...battle.units.map((u) => u.cell),
    ...battle.structures.map((s) => s.cell),
  ]);
  return patchCells(battle.field, patch)
    .filter((c) => isOpenCell(battle.field, c) && !taken.has(c))
    .sort(
      (a, b) =>
        fieldDistance(battle.field, a, center) - fieldDistance(battle.field, b, center) || a - b,
    );
}

/**
 * Mutates `battle` (a private copy): queued units enter while their side has fewer than
 * `battleMaxUnits` on the field, at the free cell nearest their patch's center. Returns the
 * `enter` events.
 */
export function enterReinforcements(battle: BattleState, tick: number): BattleEvent[] {
  const events: BattleEvent[] = [];
  for (const owner of [battle.attacker, battle.defender]) {
    const queue = battle.queues[owner];
    while (queue.length > 0) {
      if (battle.units.filter((u) => u.owner === owner).length >= BALANCE.battleMaxUnits) break;
      const entry = queue[0];
      if (!entry) break;
      const cell = freeCellsInPatch(battle, entry.patch)[0];
      if (cell === undefined) break;
      queue.shift();
      battle.units.push({
        id: entry.unitId,
        owner,
        type: entry.type,
        cell,
        hp: entry.hp,
        ap: tacticalOf(entry.type).ap,
        stance: 'hold',
      });
      events.push({ tick, type: 'enter', unitId: entry.unitId, owner, cell });
    }
  }
  battle.units.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  return events;
}

/** The result if the battle is over now, else undefined. */
export function battleOutcome(battle: BattleState): BattleResult | undefined {
  const standing = (owner: Owner) =>
    battle.units.some((u) => u.owner === owner) ||
    battle.structures.some((s) => s.owner === owner) ||
    battle.queues[owner].length > 0;
  const attacker = standing(battle.attacker);
  const defender = standing(battle.defender);
  // Both sides gone at once: the attack failed.
  if (!attacker) return { winner: battle.defender, reason: 'annihilation' };
  if (!defender) return { winner: battle.attacker, reason: 'annihilation' };
  if (battle.round >= BALANCE.battleMaxRounds)
    return { winner: battle.defender, reason: 'timeout' };
  return undefined;
}

/**
 * Resolves one round. `playerOrders` and `aiOrders` are both sides' orders and `abilities` both
 * sides' ability uses (validated by the caller, see `battleOrdersError` and
 * `battleAbilitiesError`); units without orders keep their stance and have no steps.
 */
export function resolveRound(
  input: BattleState,
  playerOrders: readonly UnitOrder[],
  aiOrders: readonly UnitOrder[],
  abilities: readonly AbilityUse[] = [],
): RoundResult {
  const battle: BattleState = structuredClone(input);
  const field = battle.field;
  const events: BattleEvent[] = [];

  // Side abilities act first (tick 0), on the units standing in their cells now, in trait id
  // order. Their effects last for this round (aim, sealed gates) or apply at the AP refill.
  /** Aim change of a unit's own shots this round. */
  const aimMod = new Map<string, number>();
  /** Aim bonus of shots at a unit, for shooters not of the unit's side. */
  const spotMod = new Map<string, number>();
  /** AP change at the refill after this round. */
  const apMod = new Map<string, number>();
  const sealed = new Set<BattleCellId>();
  const add = (m: Map<string, number>, id: string, v: number) => m.set(id, (m.get(id) ?? 0) + v);
  for (const use of [...abilities].sort((a, b) => a.source.localeCompare(b.source))) {
    const trait = battleTrait(battle, use.source);
    if (!trait) continue;
    const def = BATTLE_ABILITIES[use.ability];
    const cells = abilityCells(battle, use);
    const inArea = new Set(cells);
    const hit: string[] = [];
    for (const u of battle.units) {
      if (!inArea.has(u.cell)) continue;
      const enemy = u.owner !== trait.owner;
      if (enemy && def.aimPenalty) add(aimMod, u.id, -def.aimPenalty);
      if (enemy && def.apLoss) add(apMod, u.id, -def.apLoss);
      if (enemy && def.spotBonus) add(spotMod, u.id, def.spotBonus);
      if (!enemy && def.apGain) add(apMod, u.id, def.apGain);
      const affects = enemy
        ? Boolean(def.aimPenalty || def.apLoss || def.spotBonus)
        : Boolean(def.apGain);
      if (affects) hit.push(u.id);
    }
    if (def.seal) for (const c of cells) sealed.add(c);
    if (!battle.cooldowns) battle.cooldowns = {};
    battle.cooldowns[trait.id] = battle.round + def.cooldown;
    events.push({
      tick: 0,
      type: 'ability',
      owner: trait.owner,
      ability: use.ability,
      source: trait.id,
      ...(use.target !== undefined ? { target: use.target } : {}),
      cells,
      units: hit,
    });
  }
  const orders = new Map<string, UnitOrder>();
  for (const o of [...playerOrders, ...aiOrders]) orders.set(o.unitId, o);

  const actors: Actor[] = battle.units.map((u) => {
    const o = orders.get(u.id);
    if (o) u.stance = o.stance;
    return {
      u,
      steps: o ? structuredClone(o.steps) : [],
      alive: true,
      snapped: false,
      retreated: false,
    };
  });
  actors.sort(byInitiative);
  const actorOf = new Map(actors.map((a) => [a.u.id, a]));
  const living = () => actors.filter((a) => a.alive);

  /** A target's current cell and defense, or undefined if it is gone. */
  const target = (id: string) => {
    const a = actorOf.get(id);
    if (a && !a.alive) return undefined;
    const s = battle.structures.find((x) => x.id === id);
    if (s && s.hp <= 0) return undefined;
    return targetOf(battle, id);
  };

  const chanceOf = (a: Actor, targetId: string, mode: ShotMode): number => {
    const t = target(targetId);
    if (!t || t.owner === a.u.owner) return 0;
    const base = hitChanceFrom(field, a.u.type, a.u.cell, t.cell, mode);
    if (base <= 0) return base;
    // Melee always hits, unless the striker is suppressed (then its strike rolls too).
    if (tacticalOf(a.u.type).melee) {
      const pen = Math.min(0, aimMod.get(a.u.id) ?? 0);
      return pen === 0 ? base : Math.max(BALANCE.battleMinHit, base + pen);
    }
    const mod = (aimMod.get(a.u.id) ?? 0) + (spotMod.get(targetId) ?? 0);
    if (mod === 0) return base;
    return Math.min(BALANCE.battleMaxHit, Math.max(BALANCE.battleMinHit, base + mod));
  };

  /** The best enemy to attack from where `a` stands: hit chance × damage, then id. */
  const bestTarget = (a: Actor, mode: ShotMode): string | undefined => {
    let best: string | undefined;
    let bestScore = 0;
    for (const t of enemyTargets(battle, a.u.owner)) {
      if (!target(t.id)) continue;
      const score = chanceOf(a, t.id, mode) * expectedDamage(a.u.type, t.defense);
      if (score > bestScore) {
        bestScore = score;
        best = t.id;
      }
    }
    return best;
  };

  const kill = (id: string, by: string, tick: number) => {
    const a = actorOf.get(id);
    if (a) {
      a.alive = false;
      a.action = undefined;
      a.steps = [];
    }
    battle.structures = battle.structures.filter((s) => s.id !== id);
    events.push({ tick, type: 'death', id, by });
  };

  const retreat = (a: Actor, from: BattleCellId) => {
    a.retreated = true;
    if (a.action?.kind === 'aim') a.u.ap += 1;
    a.action = undefined;
    a.steps = [];
    if (a.u.ap < 1) return;
    const blocked = new Set<BattleCellId>();
    for (const o of living()) if (o !== a) blocked.add(o.u.cell);
    for (const s of battle.structures) blocked.add(s.cell);
    for (const c of sealed) blocked.add(c);
    const search = searchField(field, a.u.cell, blocked, tacticalOf(a.u.type).speed);
    const here = a.u.cell;
    const score = (c: BattleCellId) =>
      coverAgainst(field, c, from) * 100 + fieldDistance(field, c, from);
    let best = here;
    for (const c of [...search.cost.keys()].sort((x, y) => x - y))
      if (score(c) > score(best)) best = c;
    const path = best === here ? undefined : fieldPath(search, best);
    if (!path || path.length === 0) return;
    a.u.ap -= moveApCost(field, a.u.type, path);
    a.action = { kind: 'move', path, idx: 0, progress: 0, waited: 0 };
  };

  /** Lands a shot or strike of `a` at `targetId` (AP already spent). */
  const land = (a: Actor, targetId: string, mode: ShotMode | 'melee', tick: number) => {
    const t = target(targetId);
    const melee = mode === 'melee';
    const chance = t ? chanceOf(a, targetId, melee ? 'aimed' : mode) : 0;
    if (!t || chance <= 0) {
      a.u.ap += 1;
      events.push({ tick, type: 'cancel', unitId: a.u.id, target: targetId });
      return;
    }
    // A strike ends the attacker's movement for the round, hit or miss.
    if (melee) a.steps = a.steps.filter((s) => s.kind !== 'move');
    if ((!melee || chance < 100) && randomInt(battle, 0, 99) >= chance) {
      events.push({ tick, type: 'miss', unitId: a.u.id, target: targetId, chance, mode });
      return;
    }
    const damage = rollDamage(battle, UNITS[a.u.type].attack, t.defense);
    events.push({ tick, type: 'hit', unitId: a.u.id, target: targetId, damage, chance, mode });
    const victim = actorOf.get(targetId);
    if (victim) {
      victim.u.hp -= damage;
      if (victim.u.hp <= 0) kill(targetId, a.u.id, tick);
      else if (victim.u.stance === 'retreat' && !victim.retreated) retreat(victim, a.u.cell);
    } else {
      const s = battle.structures.find((x) => x.id === targetId);
      if (s) {
        s.hp -= damage;
        if (s.hp <= 0) kill(targetId, a.u.id, tick);
      }
    }
  };

  /** Fires at once (reaction shots), spending 1 AP. */
  const fireNow = (a: Actor, targetId: string, mode: ShotMode, tick: number) => {
    a.u.ap -= 1;
    const t = tacticalOf(a.u.type);
    const m = t.melee ? 'melee' : mode;
    events.push({ tick, type: 'aim', unitId: a.u.id, target: targetId, mode: m });
    land(a, targetId, m, tick);
  };

  const startAttack = (a: Actor, targetId: string, tick: number) => {
    const melee = tacticalOf(a.u.type).melee;
    a.u.ap -= 1;
    a.action = { kind: 'aim', target: targetId, timer: tacticalOf(a.u.type).aimTicks, melee };
    events.push({
      tick,
      type: 'aim',
      unitId: a.u.id,
      target: targetId,
      mode: melee ? 'melee' : 'aimed',
    });
  };

  const startNext = (a: Actor, tick: number) => {
    while (a.steps.length > 0) {
      const step = a.steps.shift() as BattleStep;
      if (step.kind === 'move') {
        const first = step.path[0];
        if (first === undefined || !fieldNeighbors(field, a.u.cell).includes(first)) continue;
        const cost = stepApCost(field, a.u.type, step);
        if (cost > a.u.ap) continue;
        a.u.ap -= cost;
        a.action = { kind: 'move', path: step.path.slice(), idx: 0, progress: 0, waited: 0 };
        return;
      }
      if (a.u.ap < 1 || chanceOf(a, step.target, 'aimed') <= 0) continue;
      startAttack(a, step.target, tick);
      return;
    }
  };

  /** AP still needed by the unit's remaining steps (so a snap shot doesn't eat them). */
  const reserved = (a: Actor) =>
    a.steps.reduce((sum, s) => sum + stepApCost(field, a.u.type, s), 0);

  /** Turret traits that already fired this round. */
  const turretsFired = new Set<string>();
  /** A mover entering a cell covered by an enemy turret takes its shot (once per round each). */
  const turretFire = (mover: Actor, tick: number) => {
    const patch = fieldCell(field, mover.u.cell)?.patch;
    for (const t of field.traits ?? []) {
      if (!mover.alive) return;
      if (t.kind !== 'turret' || t.owner === mover.u.owner || t.patch !== patch) continue;
      if (turretsFired.has(t.id)) continue;
      const victim = target(mover.u.id);
      if (!victim) return;
      turretsFired.add(t.id);
      const damage = rollDamage(battle, t.attack ?? 0, victim.defense);
      events.push({
        tick,
        type: 'hit',
        unitId: t.id,
        target: mover.u.id,
        damage,
        chance: 100,
        mode: 'turret',
      });
      mover.u.hp -= damage;
      if (mover.u.hp <= 0) kill(mover.u.id, t.id, tick);
    }
  };

  const react = (mover: Actor, tick: number) => {
    turretFire(mover, tick);
    for (const w of living()) {
      if (!mover.alive) return;
      if (w.u.owner === mover.u.owner || w.u.stance !== 'overwatch') continue;
      if (w.action || w.steps.length > 0 || w.u.ap < 1) continue;
      if (chanceOf(w, mover.u.id, 'overwatch') <= 0) continue;
      fireNow(w, mover.u.id, 'overwatch', tick);
    }
    if (!mover.alive || mover.u.stance !== 'advance' || mover.snapped) return;
    if (mover.u.ap - reserved(mover) < 1) return;
    const t = bestTarget(mover, 'advance');
    if (!t) return;
    mover.snapped = true;
    fireNow(mover, t, 'advance', tick);
  };

  const stop = (a: Actor, tick: number) => {
    a.action = undefined;
    events.push({ tick, type: 'stop', unitId: a.u.id, at: a.u.cell });
  };

  const moveTick = (tick: number) => {
    const intents: { a: Actor; to: BattleCellId; need: number }[] = [];
    for (const a of living()) {
      const act = a.action;
      if (act?.kind !== 'move') continue;
      const to = act.path[act.idx] as BattleCellId;
      const need = enterCost(field, to) * 1000;
      act.progress = Math.min(need, act.progress + moveRate(a.u.type));
      if (act.progress >= need) intents.push({ a, to, need });
    }
    const occupant = new Map<BattleCellId, Actor | 'structure'>();
    for (const a of living()) occupant.set(a.u.cell, a);
    for (const s of battle.structures) occupant.set(s.cell, 'structure');
    // Sealed gates stop movers like a structure (a unit standing in one may leave it).
    for (const c of sealed) if (!occupant.has(c)) occupant.set(c, 'structure');
    const intentOf = new Map(intents.map((i) => [i.a, i]));
    const movers: Actor[] = [];
    const done = new Set<BattleCellId>();
    for (const intent of intents) {
      if (done.has(intent.to)) continue;
      done.add(intent.to);
      const contenders = intents.filter((i) => i.to === intent.to);
      const occ = occupant.get(intent.to);
      if (occ !== undefined) {
        for (const c of contenders) {
          const act = c.a.action as Extract<Action, { kind: 'move' }>;
          const swap = occ !== 'structure' && intentOf.get(occ)?.to === c.a.u.cell;
          act.waited += 1;
          if (swap || occ === 'structure' || act.waited > BALANCE.battleWaitTicks) stop(c.a, tick);
        }
        continue;
      }
      const [winner, ...losers] = contenders;
      for (const l of losers) stop(l.a, tick);
      if (!winner) continue;
      const act = winner.a.action as Extract<Action, { kind: 'move' }>;
      const from = winner.a.u.cell;
      winner.a.u.cell = intent.to;
      act.progress = 0;
      act.waited = 0;
      act.idx += 1;
      if (act.idx >= act.path.length) winner.a.action = undefined;
      events.push({ tick, type: 'move', unitId: winner.a.u.id, from, to: intent.to });
      movers.push(winner.a);
    }
    for (const m of movers) react(m, tick);
  };

  const sideStanding = (owner: Owner) =>
    living().some((a) => a.u.owner === owner) || battle.structures.some((s) => s.owner === owner);

  for (let tick = 1; tick <= BALANCE.battleRoundTicks; tick++) {
    for (const a of living()) if (!a.action) startNext(a, tick);
    moveTick(tick);
    for (const a of living()) {
      const act = a.action;
      if (act?.kind !== 'aim') continue;
      act.timer -= 1;
      if (act.timer > 0) continue;
      a.action = undefined;
      land(a, act.target, act.melee ? 'melee' : 'aimed', tick);
    }
    for (const a of living()) {
      if (a.action || a.steps.length > 0 || a.u.ap < 1 || a.u.stance === 'overwatch') continue;
      const t = bestTarget(a, 'aimed');
      if (t) startAttack(a, t, tick);
    }
    if (!sideStanding(battle.attacker) || !sideStanding(battle.defender)) break;
  }

  battle.units = living()
    .map((a) => a.u)
    .sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }));
  for (const u of battle.units) u.ap = Math.max(0, tacticalOf(u.type).ap + (apMod.get(u.id) ?? 0));
  battle.round += 1;
  battle.roundsThisTurn += 1;
  events.push(...enterReinforcements(battle, BALANCE.battleRoundTicks));
  const result = battleOutcome(battle);
  if (result) {
    battle.result = result;
    events.push({ tick: BALANCE.battleRoundTicks, type: 'end', result });
  }
  return { battle, events };
}
