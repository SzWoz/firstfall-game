import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { DISTRICTS } from './data/districts';
import { UNITS } from './data/units';
import { applyCommand } from './commands';
import type { CellId } from './grid';
import { createNewGame } from './newGame';
import { computeIncome, formatYear } from './queries';
import {
  TEST_PLANET,
  addUnit,
  cityPos,
  distance,
  line,
  makeTestState,
  neighbors,
  setTerrain,
} from './testing';
import { endTurn } from './turn';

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
    expect(next.resources).toEqual({
      food: s.resources.food + BALANCE.cityCenterIncome.food,
      materials: s.resources.materials + BALANCE.cityCenterIncome.materials,
      energy: s.resources.energy + BALANCE.cityCenterIncome.energy,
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
    const income = computeIncome(s);
    expect(income).toEqual({
      food:
        BALANCE.cityCenterIncome.food + (DISTRICTS.farm.income.food ?? 0) - UNITS.marine.upkeepFood,
      materials: BALANCE.cityCenterIncome.materials + (DISTRICTS.mine.income.materials ?? 0),
      energy: BALANCE.cityCenterIncome.energy + (DISTRICTS.habitat.income.energy ?? 0),
    });
    const next = endTurn(s);
    expect(next.resources.food).toBe(s.resources.food + income.food);
    expect(next.resources.materials).toBe(s.resources.materials + income.materials);
    expect(next.resources.energy).toBe(s.resources.energy + income.energy);
  });

  it('clamps food at zero during a shortage', () => {
    const s = makeTestState();
    s.resources.food = 0;
    for (let i = 0; i < 5; i++) addUnit(s, 'marine', nb(s, cityPos(s), i));
    expect(computeIncome(s).food).toBeLessThan(0);
    expect(endTurn(s).resources.food).toBe(0);
  });

  it('refreshes player units', () => {
    const s = makeTestState();
    const u = addUnit(s, 'marine', cityPos(s), { movesLeft: 0, hasAttacked: true });
    const next = endTurn(s);
    expect(next.units[u.id]?.movesLeft).toBe(UNITS.marine.moves);
    expect(next.units[u.id]?.hasAttacked).toBe(false);
  });

  it('spawns fauna from nests on the spawn interval, up to the cap', () => {
    let s = makeTestState();
    const nest = line(s, cityPos(s), 6)[6] as CellId;
    setTerrain(s, nest, 'alienNest');
    s.turn = BALANCE.nestSpawnInterval;
    s = endTurn(s);
    let fauna = Object.values(s.units).filter((u) => u.owner === 'fauna');
    expect(fauna).toHaveLength(1);
    expect(fauna[0]?.homeNest).toBe(nest);
    expect(distance(s, fauna[0]?.pos ?? nest, nest)).toBe(1);
    for (let i = 0; i < BALANCE.nestSpawnInterval * 4; i++) s = endTurn(s);
    fauna = Object.values(s.units).filter((u) => u.owner === 'fauna');
    expect(fauna.length).toBeLessThanOrEqual(BALANCE.maxFaunaPerNest);
  });

  it('fauna attacks an adjacent marine', () => {
    const s = makeTestState();
    const m = addUnit(s, 'marine', line(s, cityPos(s), 2, 2)[2] as CellId);
    addUnit(s, 'crawler', line(s, cityPos(s), 3, 2)[3] as CellId, { hp: 100 });
    const next = endTurn(s);
    expect(next.units[m.id]?.hp ?? 0).toBeLessThan(UNITS.marine.maxHp);
  });

  it('fauna moves toward and raids the city when no units are around', () => {
    let s = makeTestState();
    const c = addUnit(s, 'crawler', line(s, cityPos(s), 3)[3] as CellId);
    const startDist = distance(s, c.pos, cityPos(s));
    s.resources = { food: 30, materials: 30, energy: 30 };
    s = endTurn(s);
    const moved = s.units[c.id];
    expect(moved).toBeDefined();
    expect(distance(s, moved?.pos ?? c.pos, cityPos(s))).toBeLessThan(startDist);
    // Adjacent now: next turn it raids.
    const before = s.resources;
    s = endTurn(s);
    expect(s.resources.food).toBeLessThan(before.food + BALANCE.cityCenterIncome.food);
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
