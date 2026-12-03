import { describe, expect, it } from 'vitest';
import { applyCommand } from '../commands';
import { BATTLE_ABILITIES } from '../data/battlefield';
import { BALANCE } from '../data/balance';
import { UNITS } from '../data/units';
import type { CellId } from '../grid';
import {
  TEST_CITY,
  TEST_PLANET,
  addUnit,
  cityPos,
  makeTestState,
  neighbors,
  tileAt,
} from '../testing';
import type { AbilityUse, BattleState, BattleTrait, UnitOrder, UpgradeId } from '../types';
import { aiAbilities } from './ai';
import { generateBattleField } from './field';
import { hexDistance, hexLine } from './hexgrid';
import {
  abilityCells,
  abilityReach,
  battleAbilities,
  battleAbilitiesError,
  battleTrait,
  hitChanceFrom,
} from './query';
import { resolveRound } from './resolve';

/** A habitat next to the city with the given upgrades (level 3: two upgrade slots). */
function district(upgrades: UpgradeId[], kind: 'habitat' | 'farm' | 'mine' = 'habitat') {
  const s = makeTestState();
  const at = neighbors(s, cityPos(s))[0] as CellId;
  const t = tileAt(s, at);
  t.district = kind;
  t.ownerCityId = TEST_CITY;
  t.level = 3;
  t.upgrades = upgrades;
  return { s, at };
}

/** A battle over the district tile on an emptied field (traits kept), no units yet. */
function districtBattle(upgrades: UpgradeId[], kind?: 'habitat' | 'farm' | 'mine'): BattleState {
  const { s, at } = district(upgrades, kind);
  const field = generateBattleField(s, TEST_PLANET, at, 3);
  for (const c of field.cells) {
    if (!c) continue;
    if (c.obstacle !== 'wall') delete c.obstacle;
    delete c.slow;
    delete c.high;
    delete c.river;
  }
  return {
    id: 'battle-1',
    planetId: TEST_PLANET,
    at,
    attacker: 'fauna',
    defender: 'player',
    round: 0,
    roundsThisTurn: 0,
    rngState: 7,
    field,
    units: [],
    structures: [],
    queues: { player: [], fauna: [] },
  };
}

const cid = (b: BattleState, q: number, r: number) =>
  (r + b.field.offset) * b.field.span + (q + b.field.offset);

function put(b: BattleState, id: string, type: 'marine' | 'crawler', cell: number, hp = 50) {
  b.units.push({
    id,
    owner: UNITS[type].owner,
    type,
    cell,
    hp,
    ap: UNITS[type].tactical.ap,
    stance: 'hold',
  });
  b.units.sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }));
}

const traitOf = (b: BattleState, kind: BattleTrait['kind']) =>
  b.field.traits?.find((t) => t.kind === kind) as BattleTrait;

describe('ability traits on the field', () => {
  it('walls, turrets and boost upgrades give their owner abilities; others give none', () => {
    const b = districtBattle(['perimeterWall', 'defenseTurret']);
    const wall = traitOf(b, 'wall');
    expect(wall.ability).toBe('sealGates');
    expect(wall.gates?.length).toBeGreaterThan(0);
    for (const g of wall.gates ?? []) {
      expect(b.field.cells[g]?.obstacle).toBeUndefined();
      expect(hexDistance(b.field.cells[g] as { q: number; r: number }, { q: 0, r: 0 })).toBe(3);
    }
    expect(traitOf(b, 'turret').ability).toBe('suppressingFire');
    expect(battleAbilities(b, 'player').map((a) => a.def.id)).toEqual([
      'sealGates',
      'suppressingFire',
    ]);
    expect(battleAbilities(b, 'fauna')).toEqual([]);
    expect(traitOf(districtBattle(['cropDrones'], 'farm'), 'support').ability).toBe('spotting');
    expect(traitOf(districtBattle(['autoHaulers'], 'mine'), 'support').ability).toBe('supplyDrop');
    expect(districtBattle(['fusionCell']).field.traits).toBeUndefined();
  });
});

describe('ability validation', () => {
  it('rejects unknown sources, wrong abilities, duplicates, bad targets and cooldowns', () => {
    const b = districtBattle(['perimeterWall', 'defenseTurret']);
    const turret = traitOf(b, 'turret');
    const wall = traitOf(b, 'wall');
    const near = cid(b, 2, 0);
    const fire: AbilityUse = { ability: 'suppressingFire', source: turret.id, target: near };
    expect(battleAbilitiesError(b, 'player', [fire])).toBeUndefined();
    expect(battleAbilitiesError(b, 'fauna', [fire])).toBeDefined();
    expect(battleAbilitiesError(b, 'player', [{ ...fire, source: 'nope' }])).toBeDefined();
    expect(battleAbilitiesError(b, 'player', [{ ...fire, ability: 'spotting' }])).toBeDefined();
    expect(battleAbilitiesError(b, 'player', [fire, fire])).toBeDefined();
    expect(
      battleAbilitiesError(b, 'player', [{ ability: 'suppressingFire', source: turret.id }]),
    ).toBeDefined();
    const cells = b.field.cells.flatMap((c, id) => (c ? [{ c, id }] : []));
    const far = cells.find(
      ({ c }) => hexDistance(c, { q: 0, r: 0 }) > BATTLE_ABILITIES.suppressingFire.range,
    )?.id as number;
    expect(battleAbilitiesError(b, 'player', [{ ...fire, target: far }])).toBe('Out of range.');
    // A rock blocks the turret's sight; its own walls (ring 3) don't.
    const behind = cells.find(
      ({ c }) => hexDistance(c, { q: 0, r: 0 }) === 7 && !c.obstacle,
    ) as (typeof cells)[number];
    expect(battleAbilitiesError(b, 'player', [{ ...fire, target: behind.id }])).toBeUndefined();
    const line = hexLine({ q: 0, r: 0 }, behind.c);
    const rock = line[5] as { q: number; r: number };
    (b.field.cells[cid(b, rock.q, rock.r)] as { obstacle?: string }).obstacle = 'rock';
    expect(battleAbilitiesError(b, 'player', [{ ...fire, target: behind.id }])).toBe(
      'No line of sight.',
    );
    expect(abilityReach(b, turret)).not.toContain(behind.id);
    // Seal gates takes no target.
    const seal: AbilityUse = { ability: 'sealGates', source: wall.id };
    expect(battleAbilitiesError(b, 'player', [seal])).toBeUndefined();
    expect(battleAbilitiesError(b, 'player', [{ ...seal, target: near }])).toBeDefined();
    // Cooldown: used in round 0, ready again in round `cooldown`.
    put(b, 'm', 'marine', cid(b, 0, 1), 1000);
    put(b, 'c', 'crawler', far, 1000);
    const after = resolveRound(b, [], [], [fire, seal]).battle;
    expect(after.cooldowns?.[turret.id]).toBe(BATTLE_ABILITIES.suppressingFire.cooldown);
    expect(battleAbilitiesError(after, 'player', [fire])).toMatch(/not ready/);
    after.round = BATTLE_ABILITIES.suppressingFire.cooldown;
    expect(battleAbilitiesError(after, 'player', [fire])).toBeUndefined();
    expect(battleAbilitiesError(after, 'player', [seal])).toMatch(/not ready/);
  });
});

describe('ability effects', () => {
  it('suppressing fire: enemies in the area strike worse this round and lose 1 AP next round', () => {
    const b = districtBattle(['defenseTurret']);
    const turret = traitOf(b, 'turret');
    put(b, 'm', 'marine', cid(b, 2, 0), 1000);
    put(b, 'c1', 'crawler', cid(b, 3, 0), 1000);
    put(b, 'c2', 'crawler', cid(b, -2, -2), 1000);
    put(b, 'm2', 'marine', cid(b, -3, -2), 1000);
    const strike = (id: string, target: string): UnitOrder => ({
      unitId: id,
      stance: 'hold',
      steps: [{ kind: 'melee', target }],
    });
    const fauna = [strike('c1', 'm'), strike('c2', 'm2')];
    const use: AbilityUse = { ability: 'suppressingFire', source: turret.id, target: cid(b, 3, 0) };
    const r = resolveRound(b, [], fauna, [use]);
    const ev = r.events.find((e) => e.type === 'ability');
    expect(ev).toMatchObject({ tick: 0, ability: 'suppressingFire', units: ['c1'] });
    expect(ev?.type === 'ability' && ev.cells).toEqual(abilityCells(b, use));
    const chanceOf = (id: string) =>
      r.events.find((e) => (e.type === 'hit' || e.type === 'miss') && e.unitId === id);
    expect(chanceOf('c1')).toMatchObject({
      chance: 100 - (BATTLE_ABILITIES.suppressingFire.aimPenalty as number),
    });
    expect(chanceOf('c2')).toMatchObject({ type: 'hit', chance: 100 });
    const ap = (id: string) => r.battle.units.find((u) => u.id === id)?.ap;
    expect(ap('c1')).toBe(UNITS.crawler.tactical.ap - 1);
    expect(ap('c2')).toBe(UNITS.crawler.tactical.ap);
    expect(ap('m')).toBe(UNITS.marine.tactical.ap);
    expect(JSON.stringify(resolveRound(b, [], fauna, [use]))).toBe(JSON.stringify(r));
  });

  it('seal gates: nobody passes a gate for the round', () => {
    const b = districtBattle(['perimeterWall']);
    const wall = traitOf(b, 'wall');
    const gate = wall.gates?.[0] as number;
    const g = b.field.cells[gate] as { q: number; r: number };
    // A crawler just outside the gate walks in through it.
    const out = cid(b, Math.round((g.q * 4) / 3), Math.round((g.r * 4) / 3));
    const inside = cid(b, Math.round((g.q * 2) / 3), Math.round((g.r * 2) / 3));
    expect(hexDistance(b.field.cells[out] as { q: number; r: number }, g)).toBe(1);
    expect(hexDistance(b.field.cells[inside] as { q: number; r: number }, g)).toBe(1);
    put(b, 'c', 'crawler', out);
    put(b, 'm', 'marine', cid(b, -8, 4));
    const orders: UnitOrder[] = [
      { unitId: 'c', stance: 'hold', steps: [{ kind: 'move', path: [gate, inside] }] },
    ];
    const open = resolveRound(b, [], orders);
    expect(open.battle.units.find((u) => u.id === 'c')?.cell).toBe(inside);
    const seal: AbilityUse = { ability: 'sealGates', source: wall.id };
    const shut = resolveRound(b, [], orders, [seal]);
    expect(shut.battle.units.find((u) => u.id === 'c')?.cell).toBe(out);
    expect(shut.events.some((e) => e.type === 'stop' && e.unitId === 'c')).toBe(true);
    expect(shut.events.find((e) => e.type === 'ability')).toMatchObject({
      ability: 'sealGates',
      cells: wall.gates,
    });
    // Only for that round.
    expect(resolveRound(shut.battle, [], orders).battle.units.find((u) => u.id === 'c')?.cell).toBe(
      inside,
    );
  });

  it('spotting: own shots at enemies in the area aim better this round', () => {
    const b = districtBattle(['cropDrones'], 'farm');
    const drones = traitOf(b, 'support');
    put(b, 'm', 'marine', cid(b, 0, 0), 1000);
    put(b, 'c', 'crawler', cid(b, 6, 0), 1000);
    const shoot: UnitOrder[] = [
      { unitId: 'm', stance: 'hold', steps: [{ kind: 'shoot', target: 'c' }] },
    ];
    const base = hitChanceFrom(b.field, 'marine', cid(b, 0, 0), cid(b, 6, 0));
    const use: AbilityUse = { ability: 'spotting', source: drones.id, target: cid(b, 6, 1) };
    const r = resolveRound(b, shoot, [], [use]);
    const shot = r.events.find((e) => (e.type === 'hit' || e.type === 'miss') && e.unitId === 'm');
    expect(shot).toMatchObject({
      chance: Math.min(
        BALANCE.battleMaxHit,
        base + (BATTLE_ABILITIES.spotting.spotBonus as number),
      ),
    });
    const plain = resolveRound(b, shoot, []);
    expect(
      plain.events.find((e) => (e.type === 'hit' || e.type === 'miss') && e.unitId === 'm'),
    ).toMatchObject({ chance: base });
  });

  it('supply drop: own units in the area get 1 AP more next round', () => {
    const b = districtBattle(['autoHaulers'], 'mine');
    const haulers = traitOf(b, 'support');
    put(b, 'm1', 'marine', cid(b, 1, 0));
    put(b, 'm2', 'marine', cid(b, -3, 0));
    put(b, 'c', 'crawler', cid(b, 1, 1));
    const use: AbilityUse = { ability: 'supplyDrop', source: haulers.id, target: cid(b, 1, 0) };
    const r = resolveRound(b, [], [], [use]);
    const ap = (id: string) => r.battle.units.find((u) => u.id === id)?.ap;
    expect(ap('m1')).toBe(UNITS.marine.tactical.ap + 1);
    expect(ap('m2')).toBe(UNITS.marine.tactical.ap);
    expect(ap('c')).toBe(UNITS.crawler.tactical.ap);
    expect(r.events.find((e) => e.type === 'ability')).toMatchObject({ units: ['m1'] });
  });
});

describe('ability AI', () => {
  it('uses ready abilities where they cover the most units, and only those it has', () => {
    const b = districtBattle(['perimeterWall', 'defenseTurret']);
    put(b, 'm', 'marine', cid(b, 0, 1));
    put(b, 'c1', 'crawler', cid(b, 5, 0));
    put(b, 'c2', 'crawler', cid(b, 5, 1));
    put(b, 'c3', 'crawler', cid(b, -6, 0));
    const uses = aiAbilities(b, 'player');
    const fire = uses.find((u) => u.ability === 'suppressingFire');
    expect(fire).toBeDefined();
    const area = new Set(abilityCells(b, fire as AbilityUse));
    expect(area.has(cid(b, 5, 0)) && area.has(cid(b, 5, 1))).toBe(true);
    expect(uses.some((u) => u.ability === 'sealGates')).toBe(true);
    expect(battleAbilitiesError(b, 'player', uses)).toBeUndefined();
    expect(aiAbilities(b, 'fauna')).toEqual([]);
    const cooled = resolveRound(b, [], [], uses).battle;
    expect(aiAbilities(cooled, 'player')).toEqual([]);
  });
});

describe('battleOrders with abilities', () => {
  it('validates and applies ability uses deterministically', () => {
    const { s, at } = district(['defenseTurret']);
    const city = cityPos(s);
    const target = neighbors(s, at).find((n) => n !== city) as CellId;
    addUnit(s, 'crawler', target, { id: 'c-1', hp: 1000, movesLeft: 0, hasAttacked: true });
    addUnit(s, 'marine', at, { id: 'm-1', hp: 1000 });
    const opened = applyCommand(s, { type: 'attack', unitIds: ['m-1'], target });
    if (!opened.ok) throw new Error(opened.error);
    const battle = opened.state.battles?.[0] as BattleState;
    const turret = traitOf(battle, 'turret');
    expect(battleTrait(battle, turret.id)).toBe(turret);
    const cell = battle.units.find((u) => u.id === 'c-1')?.cell as number;
    const target2 = abilityReach(battle, turret).includes(cell)
      ? cell
      : (abilityReach(battle, turret)[0] as number);
    const cmd = {
      type: 'battleOrders' as const,
      battleId: battle.id,
      orders: [],
      abilities: [{ ability: 'suppressingFire' as const, source: turret.id, target: target2 }],
    };
    const a = applyCommand(opened.state, cmd);
    expect(a.ok).toBe(true);
    expect(JSON.stringify(applyCommand(opened.state, cmd).state)).toBe(JSON.stringify(a.state));
    expect(a.state.battles?.[0]?.cooldowns?.[turret.id]).toBe(
      BATTLE_ABILITIES.suppressingFire.cooldown,
    );
    const again = applyCommand(a.state, cmd);
    expect(again.ok).toBe(false);
    const bad = applyCommand(opened.state, {
      ...cmd,
      abilities: [{ ability: 'sealGates', source: turret.id }],
    });
    expect(bad.ok).toBe(false);
  });
});
