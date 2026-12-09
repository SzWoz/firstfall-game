import { describe, expect, it } from 'vitest';
import { applyAction, replayFromSeed, type GameAction } from '../actions';
import { applyCommand } from '../commands';
import { BALANCE } from '../data/balance';
import { cellDistance, getGrid, type CellId } from '../grid';
import { reachableTiles, searchPaths } from '../movement';
import { createNewGame } from '../newGame';
import { getMap, neighborsOf } from '../queries';
import {
  TEST_PLANET,
  addUnit,
  cityPos,
  line,
  makeTestState,
  neighbors,
  setTerrain,
  tileAt,
} from '../testing';
import { endTurn } from '../turn';
import type { BattleCell, BattleState, GameState, Unit, UnitOrder, UnitTypeId } from '../types';
import { aiOrders } from './ai';
import { getBattle, isEngaged } from './engage';
import { fieldNeighbors, generateBattleField, isOpenCell } from './field';
import { battleHitChance, battleOrdersError, battlePath, battleReachable } from './query';
import { freeCellsInPatch, resolveRound } from './resolve';

// ---------------------------------------------------------------------------------------------
// Hand-built battles on an empty field

function bareBattle(): BattleState {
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

function put(b: BattleState, id: string, type: UnitTypeId, q: number, r: number, hp?: number) {
  const owner = type === 'marine' ? 'player' : 'fauna';
  b.units.push({ id, owner, type, cell: cid(b, q, r), hp: hp ?? 10, ap: 2, stance: 'hold' });
  b.units.sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true }));
}

function moveTo(b: BattleState, id: string, q: number, r: number): UnitOrder {
  const path = battlePath(b, id, cid(b, q, r)) ?? [];
  return { unitId: id, stance: 'hold', steps: [{ kind: 'move', path }] };
}

describe('battle rules', () => {
  it('cover facing the shooter lowers the hit chance', () => {
    const b = bareBattle();
    put(b, 'm', 'marine', 0, 0);
    put(b, 'c', 'crawler', 5, 0);
    const open = battleHitChance(b, 'm', 'c');
    expect(open).toBeGreaterThan(0);
    (b.field.cells[cid(b, 4, 0)] as BattleCell).obstacle = 'boulder';
    expect(battleHitChance(b, 'm', 'c')).toBe(open - BALANCE.battleHalfCover);
    (b.field.cells[cid(b, 4, 0)] as BattleCell).obstacle = 'rock';
    expect(battleHitChance(b, 'm', 'c')).toBe(open - BALANCE.battleFullCover);
    // High ground helps the shooter.
    (b.field.cells[cid(b, 0, 0)] as BattleCell).high = true;
    expect(battleHitChance(b, 'm', 'c')).toBe(
      open - BALANCE.battleFullCover + BALANCE.battleHighGround,
    );
  });

  it('overwatch fires at an enemy moving through its sight', () => {
    const b = bareBattle();
    put(b, 'm', 'marine', 0, 0);
    put(b, 'c', 'crawler', 10, -5, 50);
    const watch: UnitOrder = { unitId: 'm', stance: 'overwatch', steps: [] };
    const { events } = resolveRound(b, [watch], [moveTo(b, 'c', 3, -1)]);
    const reaction = events.find(
      (e) => (e.type === 'hit' || e.type === 'miss') && e.unitId === 'm',
    );
    expect(reaction).toBeDefined();
    expect(reaction && 'mode' in reaction ? reaction.mode : undefined).toBe('overwatch');
    // It fires as soon as the crawler steps into range, long before the end of the round.
    expect(reaction?.tick ?? 99).toBeLessThan(BALANCE.battleRoundTicks / 2);
  });

  it('two units entering one cell: higher initiative takes it', () => {
    const b = bareBattle();
    put(b, 'm', 'marine', -5, 0);
    put(b, 'c', 'crawler', 7, 0);
    const { battle, events } = resolveRound(b, [moveTo(b, 'm', 0, 0)], [moveTo(b, 'c', 0, 0)]);
    const at = cid(b, 0, 0);
    const crawler = battle.units.find((u) => u.id === 'c');
    const marine = battle.units.find((u) => u.id === 'm');
    expect(crawler?.cell).toBe(at);
    expect(marine?.cell).toBe(cid(b, -1, 0));
    const stop = events.find((e) => e.type === 'stop' && e.unitId === 'm');
    const enter = events.find((e) => e.type === 'move' && e.unitId === 'c' && e.to === at);
    expect(stop?.tick).toBe(enter?.tick);
  });

  it('is pure and deterministic', () => {
    const b = bareBattle();
    put(b, 'm1', 'marine', 0, 0);
    put(b, 'm2', 'marine', 1, 0);
    put(b, 'c1', 'crawler', 8, -2);
    put(b, 'c2', 'crawler', 8, 0);
    const before = JSON.stringify(b);
    const run = () => resolveRound(b, aiOrders(b, 'player'), aiOrders(b, 'fauna'));
    const first = run();
    expect(JSON.stringify(b)).toBe(before);
    expect(JSON.stringify(run())).toBe(JSON.stringify(first));
    expect(first.battle.round).toBe(1);
    expect(first.events.length).toBeGreaterThan(0);
  });

  it('a queued unit enters when a unit of its full side dies', () => {
    const b = bareBattle();
    const cells = freeCellsInPatch(b, 1);
    for (let i = 0; i < BALANCE.battleMaxUnits; i++) {
      const cell = cells[i] as number;
      b.units.push({
        id: `m${i}`,
        owner: 'player',
        type: 'marine',
        cell,
        hp: 100,
        ap: 2,
        stance: 'overwatch',
      });
    }
    const victim = b.units[0] as BattleState['units'][number];
    victim.hp = 1;
    const spot = fieldNeighbors(b.field, victim.cell).find(
      (id) => isOpenCell(b.field, id) && !b.units.some((u) => u.cell === id),
    ) as number;
    b.units.push({
      id: 'c',
      owner: 'fauna',
      type: 'crawler',
      cell: spot,
      hp: 1000,
      ap: 2,
      stance: 'hold',
    });
    b.queues.player.push({ unitId: 'm-q', type: 'marine', hp: 10, patch: 1 });
    const strike: UnitOrder = {
      unitId: 'c',
      stance: 'hold',
      steps: [{ kind: 'melee', target: victim.id }],
    };
    const overwatchAll = b.units
      .filter((u) => u.owner === 'player')
      .map((u): UnitOrder => ({ unitId: u.id, stance: 'overwatch', steps: [] }));
    const { battle, events } = resolveRound(b, overwatchAll, [strike]);
    expect(events.some((e) => e.type === 'death' && e.id === victim.id)).toBe(true);
    expect(events.some((e) => e.type === 'enter' && e.unitId === 'm-q')).toBe(true);
    expect(battle.units.filter((u) => u.owner === 'player')).toHaveLength(BALANCE.battleMaxUnits);
    expect(battle.queues.player).toHaveLength(0);
  });

  it('validates orders', () => {
    const b = bareBattle();
    put(b, 'm', 'marine', 0, 0);
    put(b, 'm2', 'marine', 1, 0);
    put(b, 'c', 'crawler', 6, 0);
    const ok = moveTo(b, 'm', -2, 0);
    expect(battleOrdersError(b, 'player', [ok])).toBeUndefined();
    const jump: UnitOrder = {
      unitId: 'm',
      stance: 'hold',
      steps: [{ kind: 'move', path: [cid(b, -3, 0)] }],
    };
    expect(battleOrdersError(b, 'player', [jump])).toBeDefined();
    const friendly: UnitOrder = {
      unitId: 'm',
      stance: 'hold',
      steps: [{ kind: 'shoot', target: 'm2' }],
    };
    expect(battleOrdersError(b, 'player', [friendly])).toBeDefined();
    const tooFar = moveTo(b, 'm', -9, 0);
    expect(battleOrdersError(b, 'player', [tooFar])).toBeDefined();
    expect(
      battleOrdersError(b, 'player', [{ unitId: 'c', stance: 'hold', steps: [] }]),
    ).toBeDefined();
    const reach = battleReachable(b, 'm');
    expect([...reach.values()].every((ap) => ap >= 1 && ap <= 2)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Battles on the map

interface MapFight {
  s: GameState;
  from: CellId;
  target: CellId;
  marines: Unit[];
}

/** Marines on a tile far from the city with a crawler next to them. */
function mapFight(marineHp = 10, crawlerHp = 6, count = 2): MapFight {
  const s = makeTestState();
  const from = line(s, cityPos(s), 6)[6] as CellId;
  const target = line(s, from, 1, 1)[1] as CellId;
  const marines = Array.from({ length: count }, (_, i) =>
    addUnit(s, 'marine', from, { id: `m-${i}`, hp: marineHp }),
  );
  addUnit(s, 'crawler', target, { id: 'c-1', hp: crawlerHp, movesLeft: 0, hasAttacked: true });
  return { s, from, target, marines };
}

const ids = (units: Unit[]) => units.map((u) => u.id);

function attack(f: MapFight): GameState {
  const r = applyCommand(f.s, { type: 'attack', unitIds: ids(f.marines), target: f.target });
  expect(r.ok).toBe(true);
  return r.state;
}

describe('battles on the map', () => {
  it('a map attack opens a battle; engaged units cannot act on the map', () => {
    const f = mapFight();
    const s = attack(f);
    const battle = s.battles?.[0] as BattleState;
    expect(battle.attacker).toBe('player');
    expect(battle.units.map((u) => u.id).sort()).toEqual(['c-1', 'm-0', 'm-1']);
    expect(battle.field.patches[0]?.mapCell).toBe(f.target);
    expect(isEngaged(s, 'm-0')).toBe(true);
    expect(s.units['m-0']?.hasAttacked).toBe(true);
    const away = neighbors(s, f.from).find((n) => n !== f.target) as CellId;
    expect(applyCommand(s, { type: 'moveUnits', unitIds: ['m-0'], to: away }).ok).toBe(false);
    // A second attack on the same tile is refused: armies join as reinforcements instead.
    const other = line(s, f.target, 1, 3)[1] as CellId;
    addUnit(s, 'marine', other, { id: 'm-9' });
    expect(applyCommand(s, { type: 'attack', unitIds: ['m-9'], target: f.target }).ok).toBe(false);
  });

  it('plays at most battleRoundsPerTurn rounds per map turn', () => {
    const f = mapFight(1000, 1000);
    let s = attack(f);
    const id = (s.battles?.[0] as BattleState).id;
    for (let i = 0; i < BALANCE.battleRoundsPerTurn; i++) {
      const r = applyAction(s, { type: 'battleOrders', battleId: id, orders: [] });
      expect(r.ok).toBe(true);
      s = r.state;
    }
    expect(applyAction(s, { type: 'battleOrders', battleId: id, orders: [] }).ok).toBe(false);
    expect(applyAction(s, { type: 'battleAutoResolve', battleId: id }).ok).toBe(false);
    s = endTurn(s);
    expect(getBattle(s, id)?.round).toBe(BALANCE.battleRoundsPerTurn);
    expect(applyAction(s, { type: 'battleOrders', battleId: id, orders: [] }).ok).toBe(true);
  });

  it('battleOrders moves the unit as ordered', () => {
    const f = mapFight(1000, 1000);
    const s = attack(f);
    const battle = s.battles?.[0] as BattleState;
    const reach = battleReachable(battle, 'm-0', 1);
    const to = [...reach.keys()].sort((a, b) => a - b)[0] as number;
    const path = battlePath(battle, 'm-0', to) ?? [];
    const order: UnitOrder = {
      unitId: 'm-0',
      stance: 'overwatch',
      steps: [{ kind: 'move', path }],
    };
    const r = applyAction(s, { type: 'battleOrders', battleId: battle.id, orders: [order] });
    expect(r.ok).toBe(true);
    const after = getBattle(r.state, battle.id)?.units.find((u) => u.id === 'm-0');
    expect(after?.cell).toBe(to);
    expect(after?.stance).toBe('overwatch');
    const bad: UnitOrder = { unitId: 'c-1', stance: 'hold', steps: [] };
    expect(applyAction(s, { type: 'battleOrders', battleId: battle.id, orders: [bad] }).ok).toBe(
      false,
    );
  });

  it('endTurn auto-plays the remaining rounds of every battle', () => {
    const f = mapFight(1000, 1000);
    let s = attack(f);
    const id = (s.battles?.[0] as BattleState).id;
    s = applyAction(s, { type: 'battleOrders', battleId: id, orders: [] }).state;
    s = endTurn(s);
    const b = getBattle(s, id) as BattleState;
    expect(b.round).toBe(BALANCE.battleRoundsPerTurn);
    expect(b.roundsThisTurn).toBe(0);
    // Map hp follows the battle.
    for (const u of b.units) expect(s.units[u.id]?.hp).toBe(u.hp);
  });

  it('a battle ends and writes back: dead units are removed, survivors keep their hp', () => {
    const f = mapFight(10, 1, 3);
    let s = attack(f);
    for (let i = 0; i < 10 && s.battles; i++) s = endTurn(s);
    expect(s.battles).toBeUndefined();
    expect(s.units['c-1']).toBeUndefined();
    const alive = f.marines.filter((m) => s.units[m.id]);
    expect(alive.length).toBeGreaterThan(0);
    for (const m of alive) {
      expect(s.units[m.id]?.pos).toBe(f.from);
      expect(isEngaged(s, m.id)).toBe(false);
    }
    expect(s.log.some((l) => l.text.startsWith('Battle won'))).toBe(true);
  });

  it('retreat ends the battle and frees the units', () => {
    const f = mapFight(1000, 1000);
    const s = attack(f);
    const id = (s.battles?.[0] as BattleState).id;
    const r = applyAction(s, { type: 'battleRetreat', battleId: id });
    expect(r.ok).toBe(true);
    expect(r.state.battles).toBeUndefined();
    expect(r.state.units['m-0']).toBeDefined();
    expect(isEngaged(r.state, 'm-0')).toBe(false);
  });

  it('fauna attacking an army in endTurn opens a battle', () => {
    const s = makeTestState();
    const m = addUnit(s, 'marine', line(s, cityPos(s), 5)[5] as CellId, { id: 'm-1', hp: 1000 });
    addUnit(s, 'crawler', line(s, cityPos(s), 6)[6] as CellId, { id: 'c-1', hp: 1000 });
    const next = endTurn(s);
    const b = next.battles?.[0] as BattleState;
    expect(b).toBeDefined();
    expect(b.attacker).toBe('fauna');
    expect(b.at).toBe(m.pos);
    expect(b.round).toBe(0);
    expect(next.units['m-1']?.hp).toBe(1000);
    expect(endTurn(next).battles?.[0]?.round ?? BALANCE.battleRoundsPerTurn).toBe(
      BALANCE.battleRoundsPerTurn,
    );
  });

  it('armies next to a battle join as reinforcements at the start of the next turn', () => {
    const f = mapFight(1000, 1000);
    const helper = neighbors(f.s, f.target).find(
      (n) => n !== f.from && !neighbors(f.s, f.from).includes(n),
    ) as CellId;
    addUnit(f.s, 'marine', helper, { id: 'm-5' });
    const far = line(f.s, f.from, 4, 4)[4] as CellId;
    addUnit(f.s, 'marine', far, { id: 'm-6' });
    let s = attack(f);
    expect(isEngaged(s, 'm-5')).toBe(false);
    s = endTurn(s);
    expect(isEngaged(s, 'm-5')).toBe(true);
    expect(isEngaged(s, 'm-6')).toBe(false);
  });

  it('a nest is a structure on the field; destroying it sets the milestone', () => {
    const s0 = makeTestState();
    const from = line(s0, cityPos(s0), 6)[6] as CellId;
    const nest = line(s0, from, 1, 1)[1] as CellId;
    setTerrain(s0, nest, 'alienNest');
    const marines = [0, 1, 2].map((i) => addUnit(s0, 'marine', from, { id: `m-${i}`, hp: 100 }));
    const r = applyCommand(s0, { type: 'attack', unitIds: ids(marines), target: nest });
    expect(r.ok).toBe(true);
    let s = r.state;
    expect(s.battles?.[0]?.structures[0]?.hp).toBe(tileAt(s0, nest).nest?.hp);
    for (let i = 0; i < 12 && s.battles; i++) s = endTurn(s);
    const tile = s.system.planets[0]?.map?.tiles[nest];
    expect(tile?.nest).toBeUndefined();
    expect(tile?.terrain).toBe('plains');
    expect(s.milestones.firstNestDestroyed).toBe(true);
  });

  it('the same attack and rounds give the same state', () => {
    const run = () => {
      const f = mapFight(10, 6, 3);
      let s = attack(f);
      const id = (s.battles?.[0] as BattleState).id;
      s = applyAction(s, { type: 'battleAutoResolve', battleId: id }).state;
      return JSON.stringify(endTurn(s));
    };
    expect(run()).toBe(run());
  });
});

// ---------------------------------------------------------------------------------------------
// Replay on a generated map

/** Walks marines to the nearest nest and fights there; records the actions that succeeded. */
function playToNest(seed: string): { actions: GameAction[]; final: GameState } {
  let state = createNewGame(seed);
  const actions: GameAction[] = [];
  const tryAction = (a: GameAction) => {
    const r = applyAction(state, a);
    if (r.ok) {
      state = r.state;
      actions.push(a);
    }
    return r.ok;
  };
  const city = state.cities[0];
  if (!city) throw new Error('no city');
  const planetId = state.startPlanetId;
  const map = getMap(state, planetId);
  if (!map) throw new Error('no map');
  const grid = getGrid(map.frequency);
  const nest = map.tiles
    .filter((t) => t.nest)
    .sort((a, b) => cellDistance(grid, a.cell, city.pos) - cellDistance(grid, b.cell, city.pos))[0];
  if (!nest) throw new Error('no nest');
  const toNest = searchPaths(map, nest.cell, new Set());
  for (const n of city.border) {
    const order = { kind: 'district' as const, district: 'barracks' as const, at: n };
    if (tryAction({ type: 'enqueue', site: { cityId: city.id }, order })) break;
  }
  for (let t = 0; t < 40; t++) {
    for (const tile of getMap(state, planetId)?.tiles ?? [])
      if (tile.district === 'barracks' && tile.ownerCityId === city.id)
        tryAction({
          type: 'enqueue',
          site: { planetId, at: tile.cell },
          order: { kind: 'unit', unit: 'marine' },
        });
    for (const b of state.battles ?? []) {
      tryAction({ type: 'battleOrders', battleId: b.id, orders: aiOrders(b, 'player') });
      tryAction({ type: 'battleAutoResolve', battleId: b.id });
    }
    const marines = Object.values(state.units).filter(
      (u) => u.owner === 'player' && !isEngaged(state, u.id) && u.movesLeft > 0,
    );
    for (const m of marines) {
      if (neighborsOf(map, m.pos).includes(nest.cell)) {
        tryAction({ type: 'attack', unitIds: [m.id], target: nest.cell });
        continue;
      }
      const reach = [...reachableTiles(state, m).keys()]
        .filter((c) => toNest.cost.has(c))
        .sort((a, b) => (toNest.cost.get(a) ?? 0) - (toNest.cost.get(b) ?? 0) || a - b);
      const to = reach[0];
      if (to !== undefined) tryAction({ type: 'moveUnits', unitIds: [m.id], to });
    }
    tryAction({ type: 'endTurn' });
  }
  return { actions, final: state };
}

describe('battle replay', () => {
  it('replaying a log with battles from the seed reproduces the exact state', () => {
    const { actions, final } = playToNest('battle-replay');
    expect(actions.some((a) => a.type === 'attack' || a.type === 'battleOrders')).toBe(true);
    const r = replayFromSeed('battle-replay', JSON.parse(JSON.stringify(actions)) as GameAction[]);
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.state)).toBe(JSON.stringify(final));
  });
});
