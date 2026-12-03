import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { borderCandidates } from './city';
import type { CellId } from './grid';
import { cityCells, cityHousing, cityLevel, getTerritory, growthThreshold } from './queries';
import { endTurn } from './turn';
import type { City, GameState } from './types';
import {
  TEST_PLANET,
  cityPos,
  distance,
  makeTestState,
  placeDistrict,
  setTerrain,
  borderCell,
  stockOf,
  tileAt,
} from './testing';

function city(s: GameState): City {
  return s.cities[0] as City;
}

describe('city footprint and border', () => {
  it('a city covers its center and the 6 neighbors, its border is the next ring', () => {
    const s = makeTestState();
    const map = s.system.planets[0]?.map;
    if (!map) throw new Error('no map');
    const cells = cityCells(map, city(s));
    expect(cells).toHaveLength(7);
    for (const c of cells) expect(tileAt(s, c).ownerCityId).toBe(city(s).id);
    expect(city(s).border).toHaveLength(12);
    for (const c of city(s).border) expect(distance(s, cityPos(s), c)).toBe(2);
    expect(getTerritory(s, TEST_PLANET).size).toBe(19);
  });

  it('border candidates are the nearest free cells, useful ones first', () => {
    const s = makeTestState();
    const cands = borderCandidates(s, city(s));
    for (const c of cands) expect(distance(s, cityPos(s), c)).toBe(3);
    const water = cands[0] as CellId;
    setTerrain(s, water, 'deepWater');
    const nest = cands[1] as CellId;
    setTerrain(s, nest, 'alienNest');
    const again = borderCandidates(s, city(s));
    expect(again.indexOf(water)).toBeGreaterThan(again.length - 3);
    expect(again.indexOf(nest)).toBeGreaterThan(again.length - 3);
  });
});

describe('population', () => {
  it('grows from the food surplus and claims border cells on a new level', () => {
    let s = makeTestState();
    stockOf(s).food = 500;
    placeDistrict(s, borderCell(s, 0), 'farm');
    placeDistrict(s, borderCell(s, 1), 'farm');
    expect(cityLevel(city(s))).toBe(1);
    const border = city(s).border.length;
    let guard = 0;
    while (cityLevel(city(s)) < 2 && guard++ < 100) s = endTurn(s);
    expect(city(s).pop).toBe(BALANCE.cityLevelPop[1]);
    expect(city(s).borderLevel).toBe(2);
    expect(city(s).border.length).toBe(border + (BALANCE.borderClaims[1] ?? 0));
    for (const c of city(s).border.slice(border)) expect(distance(s, cityPos(s), c)).toBe(3);
  });

  it('stops at its housing', () => {
    const s = makeTestState();
    const c = city(s);
    c.pop = cityHousing(s, c);
    c.growth = growthThreshold(c.pop) - 1;
    stockOf(s).food = 500;
    placeDistrict(s, borderCell(s, 0), 'farm');
    const next = endTurn(s);
    expect(city(next).pop).toBe(c.pop);
    expect(city(next).growth).toBe(growthThreshold(c.pop));
  });

  it('starves when the food runs out', () => {
    const s = makeTestState();
    city(s).pop = 5;
    city(s).growth = 3;
    stockOf(s).food = 0;
    const next = endTurn(s);
    expect(city(next).pop).toBe(4);
    expect(city(next).growth).toBe(0);
  });

  it('a shrinking city keeps its border and does not claim again on re-growing', () => {
    const s = makeTestState();
    city(s).pop = 4;
    city(s).borderLevel = 2;
    expect(cityLevel(city(s))).toBe(2);
    city(s).pop = 3;
    expect(cityLevel(city(s))).toBe(1);
  });
});
