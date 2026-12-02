import { describe, expect, it } from 'vitest';
import { applyCommand } from '../commands';
import { runTurrets } from '../combat';
import { BALANCE } from '../data/balance';
import { NEST_LEVELS } from '../data/fauna';
import { PATCH_RULES } from '../data/battlefield';
import { UPGRADES } from '../data/upgrades';
import { cloneState } from '../draft';
import type { CellId } from '../grid';
import { nestFauna } from '../queries';
import {
  TEST_CITY,
  TEST_PLANET,
  addUnit,
  cityPos,
  line,
  makeTestState,
  neighbors,
  setTerrain,
  tileAt,
} from '../testing';
import type { BattleCell, BattleState, GameState, Unit } from '../types';
import { getBattle, openBattle, playRound, retreatFromBattle } from './engage';
import { fieldDistance, generateBattleField, patchOfMapCell } from './field';
import { hexDistance } from './hexgrid';
import { resolveRound } from './resolve';

/** A habitat next to the city with buildings in slots 0 and 2 and the given upgrades. */
function withDistrict(upgrades: ('perimeterWall' | 'defenseTurret')[]) {
  const s = makeTestState();
  const at = neighbors(s, cityPos(s))[0] as CellId;
  const t = tileAt(s, at);
  t.district = 'habitat';
  t.ownerCityId = TEST_CITY;
  t.buildings = ['housingBlock', null, 'solarArray'];
  t.level = 3;
  t.upgrades = upgrades;
  return { s, at };
}

const cellsOf = (b: { cells: (BattleCell | null)[] }, patch: number, obstacle: string) =>
  b.cells.filter((c) => c?.patch === patch && c.obstacle === obstacle);

describe('districts on the battlefield', () => {
  it('buildings stand as full-cover blocks around the patch center, one per built slot', () => {
    const { s, at } = withDistrict([]);
    const f = generateBattleField(s, TEST_PLANET, at, 5);
    const blocks = cellsOf(f, 0, 'building');
    expect(blocks).toHaveLength(2);
    for (const c of blocks)
      expect(hexDistance(c as BattleCell, { q: 0, r: 0 })).toBe(PATCH_RULES.district.buildingRing);
    expect(f.traits).toBeUndefined();
    expect(JSON.stringify(generateBattleField(s, TEST_PLANET, at, 5))).toBe(JSON.stringify(f));
  });

  it('a perimeter wall rings the patch with gates; it works whichever side attacks', () => {
    const { s, at } = withDistrict(['perimeterWall']);
    const rule = PATCH_RULES.upgrade.perimeterWall.wall;
    if (!rule) throw new Error('no wall rule');
    const ringSize = 6 * rule.ring;
    const f = generateBattleField(s, TEST_PLANET, at, 5);
    const walls = cellsOf(f, 0, 'wall');
    expect(walls).toHaveLength(ringSize - rule.gates * rule.gateWidth);
    for (const c of walls) expect(hexDistance(c as BattleCell, { q: 0, r: 0 })).toBe(rule.ring);
    // A battle next to the district: the district's patch still gets its walls and buildings.
    const next = neighbors(s, at).find((n) => n !== cityPos(s)) as CellId;
    const g = generateBattleField(s, TEST_PLANET, next, 5);
    const patch = patchOfMapCell(g, at) as number;
    expect(cellsOf(g, patch, 'wall')).toHaveLength(walls.length);
    expect(cellsOf(g, patch, 'building')).toHaveLength(2);
  });

  it('a defense turret gives its patch a turret trait for the player', () => {
    const { s, at } = withDistrict(['perimeterWall', 'defenseTurret']);
    const f = generateBattleField(s, TEST_PLANET, at, 5);
    expect(f.traits?.find((t) => t.kind === 'turret')).toEqual({
      id: `turret-${at}-1`,
      kind: 'turret',
      upgrade: 'defenseTurret',
      owner: 'player',
      patch: 0,
      cell: f.patches[0]?.center,
      attack: UPGRADES.defenseTurret.turretAttack,
      ability: 'suppressingFire',
    });
  });
});

/** An empty field (no obstacles) around a plain tile, with a turret over patch 0. */
function turretBattle(): BattleState {
  const s = makeTestState();
  const at = line(s, cityPos(s), 3)[3] as CellId;
  const field = generateBattleField(s, TEST_PLANET, at, 1);
  for (const c of field.cells) {
    if (!c) continue;
    delete c.obstacle;
    delete c.slow;
    delete c.high;
    delete c.river;
  }
  const center = field.patches[0]?.center as number;
  field.traits = [
    {
      id: 'turret-x-0',
      kind: 'turret',
      upgrade: 'defenseTurret',
      owner: 'player',
      patch: 0,
      cell: center,
      attack: 6,
    },
  ];
  return {
    id: 'battle-1',
    planetId: TEST_PLANET,
    at,
    attacker: 'player',
    defender: 'fauna',
    round: 0,
    roundsThisTurn: 0,
    rngState: 99,
    field,
    units: [],
    structures: [],
    queues: { player: [], fauna: [] },
  };
}

const cid = (b: BattleState, q: number, r: number) =>
  (r + b.field.offset) * b.field.span + (q + b.field.offset);

describe('turret coverage', () => {
  it('an enemy moving into covered cells takes one shot per round per turret', () => {
    const b = turretBattle();
    b.units.push(
      {
        id: 'c',
        owner: 'fauna',
        type: 'crawler',
        cell: cid(b, 6, 0),
        hp: 50,
        ap: 2,
        stance: 'hold',
      },
      {
        id: 'm',
        owner: 'player',
        type: 'marine',
        cell: cid(b, -8, 0),
        hp: 50,
        ap: 2,
        stance: 'hold',
      },
    );
    expect(b.field.cells[cid(b, 6, 0)]?.patch).not.toBe(0);
    const path = [cid(b, 5, 0), cid(b, 4, 0), cid(b, 3, 0), cid(b, 2, 0)];
    const orders = [
      { unitId: 'c', stance: 'hold' as const, steps: [{ kind: 'move' as const, path }] },
    ];
    const r = resolveRound(b, [], orders);
    const shots = r.events.filter((e) => e.type === 'hit' && e.mode === 'turret');
    expect(shots).toHaveLength(1);
    const shot = shots[0];
    if (shot?.type !== 'hit') throw new Error('no shot');
    expect(shot.unitId).toBe('turret-x-0');
    expect(r.battle.units.find((u) => u.id === 'c')?.hp).toBe(50 - shot.damage);
    expect(JSON.stringify(resolveRound(b, [], orders))).toBe(JSON.stringify(r));
    // The owner's own units walk through freely.
    const own = turretBattle();
    own.units.push(
      {
        id: 'm',
        owner: 'player',
        type: 'marine',
        cell: cid(own, 6, 0),
        hp: 50,
        ap: 2,
        stance: 'hold',
      },
      {
        id: 'c',
        owner: 'fauna',
        type: 'crawler',
        cell: cid(own, -8, 0),
        hp: 50,
        ap: 2,
        stance: 'hold',
      },
    );
    const mine = [
      {
        unitId: 'm',
        stance: 'hold' as const,
        steps: [{ kind: 'move' as const, path: path.slice(0, 3) }],
      },
    ];
    expect(resolveRound(own, mine, []).events.some((e) => e.type === 'hit')).toBe(false);
  });

  it("a district's map turret stays silent while its patch is part of a battle", () => {
    const { s, at } = withDistrict(['defenseTurret']);
    const city = cityPos(s);
    const target = neighbors(s, at).find((n) => n !== city) as CellId;
    const from = neighbors(s, target).find(
      (n) => n !== at && n !== city && !neighbors(s, at).includes(n),
    ) as CellId;
    const prey = neighbors(s, at).find((n) => n !== city && n !== target && n !== from) as CellId;
    addUnit(s, 'crawler', target, { id: 'c-1', hp: 1000, movesLeft: 0, hasAttacked: true });
    const m = addUnit(s, 'marine', from, { id: 'm-1', hp: 1000 });
    const r = applyCommand(s, { type: 'attack', unitIds: [m.id], target });
    expect(r.ok).toBe(true);
    const fought = r.state;
    expect(patchOfMapCell((fought.battles?.[0] as BattleState).field, at)).toBeDefined();
    addUnit(fought, 'crawler', prey, { id: 'c-2', hp: 40 });
    const a = cloneState(fought);
    runTurrets(a);
    expect(a.units['c-2']?.hp).toBe(40);
    const b = cloneState(fought);
    delete b.battles;
    runTurrets(b);
    expect(b.units['c-2']?.hp).toBeLessThan(40);
  });
});

/** Marines (huge hp) next to a nest with huge hp, battle opened. */
function nestFight(level: number, extra?: (s: GameState, nest: CellId) => void) {
  const s0 = makeTestState();
  const from = line(s0, cityPos(s0), 6)[6] as CellId;
  const nest = line(s0, from, 1, 1)[1] as CellId;
  setTerrain(s0, nest, 'alienNest');
  const t = tileAt(s0, nest);
  if (!t.nest) throw new Error('no nest');
  t.nest.hp = 1_000_000;
  t.nest.level = level;
  extra?.(s0, nest);
  const marines = [0, 1, 2].map((i) =>
    addUnit(s0, 'marine', from, { id: `m-${i}`, hp: 1_000_000 }),
  );
  const r = applyCommand(s0, {
    type: 'attack',
    unitIds: marines.map((u: Unit) => u.id),
    target: nest,
  });
  if (!r.ok) throw new Error(r.error);
  const s = r.state;
  return { s, nest, id: (s.battles?.[0] as BattleState).id };
}

const broods = (s: GameState) => s.log.filter((l) => l.text.startsWith('The nest broods')).length;

describe('nest brood', () => {
  it('spawns real fauna at the nest every broodEvery rounds, within the level range', () => {
    for (const def of NEST_LEVELS) {
      const { s, nest, id } = nestFight(def.level);
      const d = cloneState(s);
      for (let round = 1; round <= 2 * def.broodEvery; round++) {
        const before = nestFauna(d, TEST_PLANET, nest).length;
        const born = d.nextId;
        playRound(d, id, []);
        expect(broods(d)).toBe(Math.floor(round / def.broodEvery));
        if (round % def.broodEvery !== 0) continue;
        const b = getBattle(d, id) as BattleState;
        const fresh = Object.values(d.units).filter(
          (u) => u.homeNest === nest && Number(u.id.split('-')[1]) >= born,
        );
        expect(fresh.length).toBeGreaterThanOrEqual(def.broodCount[0]);
        expect(fresh.length).toBeLessThanOrEqual(def.broodCount[1]);
        expect(nestFauna(d, TEST_PLANET, nest).length).toBeGreaterThan(before - 1);
        for (const u of fresh) {
          expect(u.pos).toBe(nest);
          const onField = b.units.find((x) => x.id === u.id);
          expect(onField).toBeDefined();
          expect(
            fieldDistance(b.field, onField?.cell as number, b.field.patches[0]?.center as number),
          ).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('brood beyond the 12 per side waits in the fauna queue', () => {
    const { s, id } = nestFight(3, (s0, nest) => {
      for (let i = 0; i < BALANCE.battleMaxUnits; i++)
        addUnit(s0, 'crawler', nest, { id: `c-${i}`, hp: 1_000_000, movesLeft: 0 });
    });
    const d = cloneState(s);
    expect((getBattle(d, id) as BattleState).units.filter((u) => u.owner === 'fauna')).toHaveLength(
      BALANCE.battleMaxUnits,
    );
    playRound(d, id, []);
    playRound(d, id, []);
    const b = getBattle(d, id) as BattleState;
    expect(broods(d)).toBe(1);
    expect(b.units.filter((u) => u.owner === 'fauna')).toHaveLength(BALANCE.battleMaxUnits);
    expect(b.queues.fauna.length).toBeGreaterThanOrEqual(2);
    for (const e of b.queues.fauna) expect(d.units[e.unitId]).toBeDefined();
  });

  it("after the battle the nest's fauna above its map capacity burrow back", () => {
    const run = () => {
      const { s, nest, id } = nestFight(1, (s0, n) => {
        const far = line(s0, n, 4, 3);
        addUnit(s0, 'crawler', far[4] as CellId, { id: 'c-weak', hp: 1, homeNest: n });
        addUnit(s0, 'crawler', far[3] as CellId, { id: 'c-mid', hp: 2, homeNest: n });
      });
      const d = cloneState(s);
      for (let i = 0; i < 3; i++) playRound(d, id, []);
      expect(broods(d)).toBe(1);
      expect(nestFauna(d, TEST_PLANET, nest).length).toBeGreaterThan(2);
      retreatFromBattle(d, id);
      return { d, nest };
    };
    const { d, nest } = run();
    const left = nestFauna(d, TEST_PLANET, nest);
    expect(left).toHaveLength(NEST_LEVELS[0]?.capacity as number);
    expect(d.units['c-weak']).toBeUndefined();
    expect(JSON.stringify(run().d)).toBe(JSON.stringify(d));
  });

  it('the brood stops once the nest is gone', () => {
    const { s, id } = nestFight(3);
    const d = cloneState(s);
    const b = getBattle(d, id) as BattleState;
    b.structures = [];
    playRound(d, id, []);
    playRound(d, id, []);
    expect(broods(d)).toBe(0);
  });
});

/**
 * Marines (huge hp) attack a fauna army of `size` crawlers (huge hp) standing away from its
 * nest; the nest (level `level`) is far off. `home: false` leaves the crawlers without a nest.
 */
function swarmFight(level: number, size: number, home = true) {
  const s0 = makeTestState();
  const from = line(s0, cityPos(s0), 6)[6] as CellId;
  const swarmAt = line(s0, from, 1, 1)[1] as CellId;
  const nest = line(s0, swarmAt, 4, 1)[4] as CellId;
  setTerrain(s0, nest, 'alienNest');
  const t = tileAt(s0, nest);
  if (!t.nest) throw new Error('no nest');
  t.nest.level = level;
  for (let i = 0; i < size; i++)
    addUnit(s0, 'crawler', swarmAt, {
      id: `c-${i}`,
      hp: 1_000_000,
      movesLeft: 0,
      ...(home ? { homeNest: nest } : {}),
    });
  const marines = [0, 1, 2].map((i) =>
    addUnit(s0, 'marine', from, { id: `m-${i}`, hp: 1_000_000 }),
  );
  const r = applyCommand(s0, {
    type: 'attack',
    unitIds: marines.map((u) => u.id),
    target: swarmAt,
  });
  if (!r.ok) throw new Error(r.error);
  return { s: r.state, swarmAt, nest, id: (r.state.battles?.[0] as BattleState).id };
}

const swarmBroods = (s: GameState) =>
  s.log.filter((l) => l.text.startsWith('The swarm calls its brood')).length;

describe('swarm brood', () => {
  it('a fauna army without a nest gets a brood budget of its starting size', () => {
    const { s, swarmAt, nest, id } = swarmFight(3, 2);
    expect(getBattle(s, id)?.swarm).toEqual({ at: swarmAt, nest, pool: 2, spawned: [] });
    const d = cloneState(s);
    const def = NEST_LEVELS[2] as (typeof NEST_LEVELS)[number];
    const enters: number[] = [];
    for (let round = 1; round <= 3 * def.broodEvery; round++)
      for (const e of playRound(d, id, [])) if (e.type === 'enter') enters.push(e.cell);
    const b = getBattle(d, id) as BattleState;
    // Level 3 broods 2–4 at once, but the pool holds only 2: one brood, then none.
    expect(swarmBroods(d)).toBe(1);
    expect(b.swarm?.pool).toBe(0);
    expect(b.swarm?.spawned).toHaveLength(2);
    const patch = patchOfMapCell(b.field, swarmAt) as number;
    for (const uid of b.swarm?.spawned ?? []) {
      const u = d.units[uid] as Unit;
      expect(u.pos).toBe(swarmAt);
      expect(u.homeNest).toBe(nest);
    }
    // They burrowed in on the swarm's own patch.
    expect(enters).toHaveLength(2);
    for (const c of enters) expect(b.field.cells[c]?.patch).toBe(patch);
    const again = cloneState(s);
    for (let round = 1; round <= 3 * def.broodEvery; round++) playRound(again, id, []);
    expect(JSON.stringify(again)).toBe(JSON.stringify(d));
  });

  it('a swarm without a living nest broods at level 1', () => {
    const { s, id } = swarmFight(3, 3, false);
    expect(getBattle(s, id)?.swarm?.nest).toBeUndefined();
    const d = cloneState(s);
    const def = NEST_LEVELS[0] as (typeof NEST_LEVELS)[number];
    for (let round = 1; round < def.broodEvery; round++) playRound(d, id, []);
    expect(swarmBroods(d)).toBe(0);
    playRound(d, id, []);
    expect(swarmBroods(d)).toBe(1);
    const spawned = getBattle(d, id)?.swarm?.spawned ?? [];
    expect(spawned.length).toBeGreaterThanOrEqual(def.broodCount[0]);
    expect(spawned.length).toBeLessThanOrEqual(def.broodCount[1]);
    for (const uid of spawned) expect(d.units[uid]?.homeNest).toBeUndefined();
  });

  it('a fauna attack away from a nest opens a swarm battle on the attackers’ tile', () => {
    const s = makeTestState();
    const at = line(s, cityPos(s), 3)[3] as CellId;
    const from = line(s, at, 1, 1)[1] as CellId;
    addUnit(s, 'marine', at, { id: 'm-1' });
    const pack = [0, 1, 2].map((i) => addUnit(s, 'crawler', from, { id: `c-${i}` }));
    const d = cloneState(s);
    const b = openBattle(d, TEST_PLANET, at, pack);
    expect(b.swarm).toEqual({ at: from, pool: 3, spawned: [] });
  });

  it('after the battle spawned survivors join the army up to its size, the rest go home', () => {
    const { s, swarmAt, nest, id } = swarmFight(3, 5, false);
    const d = cloneState(s);
    const b = getBattle(d, id) as BattleState;
    // Three brood units of the swarm's nest (level 3, capacity 6) on the swarm's tile.
    const spawned = [0, 1, 2].map(
      (i) => addUnit(d, 'crawler', swarmAt, { id: `b-${i}`, hp: 5 - i, homeNest: nest }).id,
    );
    b.swarm = { at: swarmAt, nest, pool: 0, spawned };
    retreatFromBattle(d, id);
    const army = Object.values(d.units).filter((u) => u.pos === swarmAt);
    expect(army).toHaveLength(BALANCE.armySize);
    // The strongest brood unit stays, the others return to the nest (it has room).
    expect(d.units['b-0']?.pos).toBe(swarmAt);
    expect(d.units['b-1']?.pos).toBe(nest);
    expect(d.units['b-2']?.pos).toBe(nest);

    // A nest without room (or none at all): the overflow burrows away.
    const e = cloneState(s);
    const eb = getBattle(e, id) as BattleState;
    const spawnedE = [0, 1, 2].map(
      (i) => addUnit(e, 'crawler', swarmAt, { id: `b-${i}`, hp: 5 - i, homeNest: nest }).id,
    );
    for (let i = 0; i < 6; i++) addUnit(e, 'crawler', nest, { id: `h-${i}`, homeNest: nest });
    eb.swarm = { at: swarmAt, nest, pool: 0, spawned: spawnedE };
    retreatFromBattle(e, id);
    expect(e.units['b-0']?.pos).toBe(swarmAt);
    expect(e.units['b-1']).toBeUndefined();
    expect(e.units['b-2']).toBeUndefined();
  });
});
