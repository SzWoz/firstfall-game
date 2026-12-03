import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { DISTRICTS } from './data/districts';
import { UNITS } from './data/units';
import { nestLevelDef } from './data/fauna';
import { applyCommand } from './commands';
import type { CellId } from './grid';
import { createNewGame } from './newGame';
import { computeIncome } from './economy';
import { formatYear } from './queries';
import {
  TEST_PLANET,
  addUnit,
  cityPos,
  distance,
  line,
  makeTestState,
  neighbors,
  setTerrain,
  tileAt,
  setStock,
  stockOf,
} from './testing';
import { districtYield } from './tileStats';
import { endTurn } from './turn';
import type { PlanetMap } from './types';

const nb = (s: Parameters<typeof neighbors>[0], at: CellId, i: number) =>
  neighbors(s, at)[i] as CellId;

describe('endTurn', () => {
  it('advances the turn and does not mutate input', () => {
    const s = makeTestState();
    const before = JSON.stringify(s);
    const next = endTurn(s);
    expect(next.turn).toBe(2);
    expect(JSON.stringify(s)).toBe(before);
    expect(formatYear(next.turn)).toBe('FF+2');
  });

  it('adds city center income', () => {
    const s = makeTestState();
    const next = endTurn(s);
    expect(stockOf(next)).toEqual({
      ...stockOf(s),
      food: stockOf(s).food + BALANCE.cityCenterIncome.food,
      materials: stockOf(s).materials + BALANCE.cityCenterIncome.materials,
      energy: stockOf(s).energy + BALANCE.cityCenterIncome.energy,
    });
  });

  it('adds district income and subtracts unit upkeep', () => {
    let s = makeTestState();
    s = applyCommand(s, {
      type: 'buildDistrict',
      planetId: TEST_PLANET,
      at: nb(s, cityPos(s), 0),
      district: 'farm',
    }).state;
    setTerrain(s, nb(s, cityPos(s), 3), 'hills');
    s = applyCommand(s, {
      type: 'buildDistrict',
      planetId: TEST_PLANET,
      at: nb(s, cityPos(s), 3),
      district: 'mine',
    }).state;
    s = applyCommand(s, {
      type: 'buildDistrict',
      planetId: TEST_PLANET,
      at: nb(s, cityPos(s), 1),
      district: 'habitat',
    }).state;
    addUnit(s, 'marine', nb(s, cityPos(s), 4));
    const map = s.system.planets[0]?.map as PlanetMap;
    // Each district earns its base income plus the bonus from its tile's stats.
    const farm = districtYield(map, nb(s, cityPos(s), 0), 'farm');
    const mine = districtYield(map, nb(s, cityPos(s), 3), 'mine');
    const habitat = districtYield(map, nb(s, cityPos(s), 1), 'habitat');
    // The fixture's tiles have stats, so the bonus is really part of the income.
    expect(farm.food).toBeGreaterThan(DISTRICTS.farm.income.food ?? 0);
    const income = computeIncome(s);
    expect(income).toEqual({
      food: BALANCE.cityCenterIncome.food + (farm.food ?? 0) - UNITS.marine.upkeepFood,
      materials: BALANCE.cityCenterIncome.materials + (mine.materials ?? 0),
      energy: BALANCE.cityCenterIncome.energy + (habitat.energy ?? 0),
      ore: 0,
      alloys: 0,
    });
    const next = endTurn(s);
    expect(stockOf(next).food).toBe(stockOf(s).food + income.food);
    expect(stockOf(next).materials).toBe(stockOf(s).materials + income.materials);
    expect(stockOf(next).energy).toBe(stockOf(s).energy + income.energy);
  });

  it('a farm on a river tile earns more food than one without', () => {
    const build = (river: boolean) => {
      let s = makeTestState();
      const at = nb(s, cityPos(s), 0);
      if (river) tileAt(s, at).hasRiver = true;
      s = applyCommand(s, {
        type: 'buildDistrict',
        planetId: TEST_PLANET,
        at,
        district: 'farm',
      }).state;
      return computeIncome(s).food;
    };
    // River floodplain: +2 fertility, one more food per `per` (2) points.
    expect(build(true)).toBeGreaterThan(build(false));
  });

  it('clamps food at zero during a shortage', () => {
    const s = makeTestState();
    stockOf(s).food = 0;
    for (let i = 0; i < 5; i++) addUnit(s, 'marine', nb(s, cityPos(s), i));
    expect(computeIncome(s).food).toBeLessThan(0);
    expect(stockOf(endTurn(s)).food).toBe(0);
  });

  it('refreshes player units', () => {
    const s = makeTestState();
    const u = addUnit(s, 'marine', cityPos(s), { movesLeft: 0, hasAttacked: true });
    const next = endTurn(s);
    expect(next.units[u.id]?.movesLeft).toBe(UNITS.marine.moves);
    expect(next.units[u.id]?.hasAttacked).toBe(false);
  });

  it('a level 1 nest spawns after its respawn time, up to its capacity', () => {
    let s = makeTestState();
    const nest = line(s, cityPos(s), 6)[6] as CellId;
    setTerrain(s, nest, 'alienNest');
    const def = nestLevelDef(1);
    for (let i = 0; i < def.respawnTurns - 1; i++) s = endTurn(s);
    expect(Object.values(s.units).filter((u) => u.owner === 'fauna')).toHaveLength(0);
    s = endTurn(s);
    let fauna = Object.values(s.units).filter((u) => u.owner === 'fauna');
    expect(fauna).toHaveLength(1);
    expect(fauna[0]?.homeNest).toBe(nest);
    expect(distance(s, fauna[0]?.pos ?? nest, nest)).toBe(1);
    // Stay below the first level-up.
    for (let i = 0; i < def.respawnTurns * 4; i++) s = endTurn(s);
    fauna = Object.values(s.units).filter((u) => u.owner === 'fauna');
    expect(fauna.length).toBeLessThanOrEqual(def.capacity);
  });

  it('fauna attacks an adjacent marine: the battle is fought from the next turn', () => {
    const s = makeTestState();
    const m = addUnit(s, 'marine', line(s, cityPos(s), 2, 2)[2] as CellId);
    addUnit(s, 'crawler', line(s, cityPos(s), 3, 2)[3] as CellId, { hp: 100 });
    const next = endTurn(s);
    expect(next.battles).toHaveLength(1);
    const after = endTurn(next);
    expect(after.units[m.id]?.hp ?? 0).toBeLessThan(UNITS.marine.maxHp);
  });

  it('fauna moves toward and raids the city when no units are around', () => {
    let s = makeTestState();
    const c = addUnit(s, 'crawler', line(s, cityPos(s), 3)[3] as CellId);
    const startDist = distance(s, c.pos, cityPos(s));
    setStock(s, { food: 30, materials: 30, energy: 30 });
    s = endTurn(s);
    const moved = s.units[c.id];
    expect(moved).toBeDefined();
    expect(distance(s, moved?.pos ?? c.pos, cityPos(s))).toBeLessThan(startDist);
    // Adjacent now: next turn it raids.
    const before = stockOf(s);
    s = endTurn(s);
    expect(stockOf(s).food).toBeLessThan(before.food + BALANCE.cityCenterIncome.food);
    expect(s.log.some((l) => l.text.includes('raids'))).toBe(true);
  });

  it('fauna never enters water', () => {
    let s = makeTestState();
    for (const t of s.system.planets[0]?.map?.tiles ?? []) {
      if (distance(s, t.cell, cityPos(s)) === 2) t.terrain = 'water';
    }
    addUnit(s, 'crawler', line(s, cityPos(s), 3)[3] as CellId);
    for (let i = 0; i < 10; i++) {
      s = endTurn(s);
      for (const u of Object.values(s.units)) {
        expect(s.system.planets[0]?.map?.tiles[u.pos]?.terrain).not.toBe('water');
        expect(distance(s, u.pos, cityPos(s))).toBeGreaterThan(2);
      }
    }
  });

  it('a full generated game is deterministic over many turns', () => {
    const run = () => {
      let s = createNewGame('determinism');
      for (let i = 0; i < 30; i++) s = endTurn(s);
      return JSON.stringify(s);
    };
    expect(run()).toBe(run());
  });
});
