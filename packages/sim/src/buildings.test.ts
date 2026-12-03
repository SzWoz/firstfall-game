import { describe, expect, it } from 'vitest';
import { BUILDING_IDS, BUILDINGS, buildingsFor } from './data/buildings';
import { DISTRICT_IDS, DISTRICTS, maxDistrictLevel } from './data/districts';
import { RESOURCE_IDS } from './data/resources';
import { markCityCells, newCity } from './city';
import { runTurrets, unitDefense } from './combat';
import { cloneState } from './draft';
import { applyBoost, computeIncome, logisticNetworks, networkForecast } from './economy';
import type { CellId } from './grid';
import { migrateSave } from './newGame';
import { districtLevel, playerUnitCap } from './queries';
import { endTurn } from './turn';
import type { GameState } from './types';
import {
  TEST_CITY,
  TEST_PLANET,
  addUnit,
  borderCell,
  cityPos,
  line,
  makeTestState,
  neighbors,
  placeDistrict,
  setStock,
  stockOf,
  tileAt,
} from './testing';

/** A second city with an empty stock on `at`. */
function addCity(s: GameState, at: CellId, id = 'city-2') {
  const map = s.system.planets[0]?.map;
  if (!map) throw new Error('no map');
  const city = newCity(map, id, 'Outpost', TEST_PLANET, at, {
    food: 0,
    materials: 0,
    energy: 0,
    ore: 0,
    alloys: 0,
  });
  s.cities.push(city);
  markCityCells(map, city);
  return city;
}

describe('building data', () => {
  it('every building has a site, a level, work and known resources', () => {
    for (const id of BUILDING_IDS) {
      const b = BUILDINGS[id];
      if (b.site !== 'city')
        for (const d of b.site) if (d !== 'city') expect(DISTRICTS[d]).toBeDefined();
      expect(b.minLevel).toBeGreaterThanOrEqual(1);
      expect(b.work).toBeGreaterThan(0);
      for (const k of [
        ...Object.keys(b.input),
        ...Object.keys(b.output),
        ...Object.keys(b.cost),
        ...Object.keys(b.boost),
      ])
        expect(RESOURCE_IDS).toContain(k);
    }
    for (const id of DISTRICT_IDS) {
      expect(maxDistrictLevel(DISTRICTS[id])).toBeGreaterThan(1);
      expect(DISTRICTS[id].levelWork).toHaveLength(DISTRICTS[id].levelCosts.length);
      expect(buildingsFor(id).length).toBeGreaterThan(1);
    }
    expect(buildingsFor('city').length).toBeGreaterThan(1);
    expect(buildingsFor('mine').map((b) => b.id)).toEqual([
      'oreExtractor',
      'smelter',
      'perimeterWall',
      'defenseTurret',
      'autoHaulers',
    ]);
  });
});

describe('production', () => {
  it("a district building adds its output to the city's stock", () => {
    const s = makeTestState();
    const at = borderCell(s);
    placeDistrict(s, at, 'mine', { buildings: ['oreExtractor'] });
    expect(computeIncome(s).ore).toBe(BUILDINGS.oreExtractor.output.ore);
    expect(stockOf(endTurn(s)).ore).toBe(BUILDINGS.oreExtractor.output.ore);
  });

  it('city buildings produce into the city stock', () => {
    const s = makeTestState();
    const before = networkForecast(s, TEST_CITY).net.materials;
    s.cities[0]?.buildings.push('fabricator');
    expect(networkForecast(s, TEST_CITY).net.materials).toBe(
      before + (BUILDINGS.fabricator.output.materials ?? 0),
    );
  });

  it('a smelter refines ore mined in the same turn into alloys', () => {
    const s = makeTestState();
    placeDistrict(s, borderCell(s), 'mine', { buildings: ['oreExtractor', 'smelter'] });
    const forecast = networkForecast(s, TEST_CITY);
    expect(forecast.idle).toEqual([]);
    expect(forecast.net.alloys).toBe(BUILDINGS.smelter.output.alloys);
    const next = endTurn(s);
    expect(stockOf(next).alloys).toBe(stockOf(s).alloys + forecast.net.alloys);
    expect(stockOf(next).ore).toBe(stockOf(s).ore + forecast.net.ore);
  });

  it('a smelter without ore is idle and produces nothing', () => {
    const s = makeTestState();
    const at = borderCell(s);
    placeDistrict(s, at, 'mine', { buildings: ['smelter'] });
    expect(networkForecast(s, TEST_CITY).idle).toEqual([
      {
        cityId: TEST_CITY,
        cell: at,
        city: false,
        building: 'smelter',
        missing: { ore: BUILDINGS.smelter.input.ore },
      },
    ]);
    expect(stockOf(endTurn(s)).alloys).toBe(0);
    stockOf(s).ore = 5;
    expect(stockOf(endTurn(s)).alloys).toBe(BUILDINGS.smelter.output.alloys);
  });

  it('processing buildings run in district order while the inputs last', () => {
    const s = makeTestState();
    const [a, b] = [borderCell(s, 0), borderCell(s, 1)].sort((x, y) => x - y) as [CellId, CellId];
    placeDistrict(s, a, 'farm', { buildings: ['hydroponics'] });
    placeDistrict(s, b, 'farm', { buildings: ['hydroponics'] });
    stockOf(s).energy = 0;
    // Only this turn's city center energy (1) is there: enough for one.
    const forecast = networkForecast(s, TEST_CITY);
    expect(forecast.idle.map((x) => x.cell)).toEqual([b]);
    expect(forecast.idle[0]?.missing).toEqual({ energy: 1 });
  });

  it('population eats food every turn', () => {
    const s = makeTestState();
    const one = networkForecast(s, TEST_CITY).net.food;
    (s.cities[0] as GameState['cities'][number]).pop = 4;
    expect(networkForecast(s, TEST_CITY).net.food).toBe(one - 3);
  });
});

describe('building effects', () => {
  it('a boost raises the district output by its percentage', () => {
    const s = makeTestState();
    const at = borderCell(s);
    placeDistrict(s, at, 'farm', { buildings: ['irrigation'], level: 2 });
    const before = networkForecast(s, TEST_CITY).net.food;
    tileAt(s, at).buildings?.push('cropDrones');
    expect(networkForecast(s, TEST_CITY).net.food).toBeGreaterThan(before);
  });

  it('applyBoost rounds half up and leaves other resources alone', () => {
    expect(applyBoost({ food: 2, energy: 3 }, { food: 25 })).toEqual({ food: 3, energy: 3 });
    expect(applyBoost({ food: 4 }, { food: 25 })).toEqual({ food: 5 });
    expect(applyBoost({ food: 1 }, { food: 25 })).toEqual({ food: 1 });
  });

  it('a wall raises the defense in its district, a shield pylon on every city cell', () => {
    const s = makeTestState();
    const at = borderCell(s);
    placeDistrict(s, at, 'habitat');
    const inDistrict = addUnit(s, 'marine', at);
    const inCity = addUnit(s, 'marine', neighbors(s, cityPos(s))[2] as CellId);
    const d0 = unitDefense(s, inDistrict);
    const c0 = unitDefense(s, inCity);
    tileAt(s, at).buildings = ['perimeterWall'];
    s.cities[0]?.buildings.push('shieldPylon');
    expect(unitDefense(s, inDistrict)).toBe(d0 + BUILDINGS.perimeterWall.defense);
    expect(unitDefense(s, inCity)).toBe(c0 + BUILDINGS.shieldPylon.defense);
  });

  it('a city can build a perimeter wall: it guards every city cell', () => {
    const s = makeTestState();
    const unit = addUnit(s, 'marine', neighbors(s, cityPos(s))[1] as CellId);
    const before = unitDefense(s, unit);
    s.cities[0]?.buildings.push('perimeterWall');
    expect(unitDefense(s, unit)).toBe(before + BUILDINGS.perimeterWall.defense);
    expect(buildingsFor('city').map((b) => b.id)).toContain('perimeterWall');
    expect(buildingsFor('farm').map((b) => b.id)).toContain('perimeterWall');
  });

  it('unit capacity comes from districts, district and city buildings', () => {
    const s = makeTestState();
    const cap = playerUnitCap(s);
    placeDistrict(s, borderCell(s), 'barracks', { buildings: ['holoTraining'] });
    s.cities[0]?.buildings.push('trainingHall');
    expect(playerUnitCap(s)).toBe(cap + 1 + 1);
  });

  it('a turret shoots the weakest fauna on or next to the district, deterministically', () => {
    const s = makeTestState();
    const at = borderCell(s);
    placeDistrict(s, at, 'habitat', { buildings: ['defenseTurret'], level: 2 });
    const [n0, n1] = neighbors(s, at);
    const far = line(s, at, 4)[4] as CellId;
    const strong = addUnit(s, 'crawler', n0 as CellId, { hp: 50 });
    const weak = addUnit(s, 'crawler', n1 as CellId, { hp: 40 });
    const away = addUnit(s, 'crawler', far, { hp: 30 });
    const a = cloneState(s);
    const b = cloneState(s);
    runTurrets(a);
    runTurrets(b);
    expect(a).toEqual(b);
    expect(a.units[strong.id]?.hp).toBe(50);
    expect(a.units[away.id]?.hp).toBe(30);
    expect(a.units[weak.id]?.hp).toBeLessThan(40);
  });

  it('a district saved without a level reads as level 1', () => {
    const s = makeTestState();
    const t = placeDistrict(s, borderCell(s), 'mine');
    delete t.level;
    expect(districtLevel(t)).toBe(1);
  });
});

describe('city stocks and networks', () => {
  it('every city is its own network and collects its own output', () => {
    const s = makeTestState();
    const far = line(s, cityPos(s), 8)[8] as CellId;
    addCity(s, far);
    expect(logisticNetworks(s)).toEqual([[TEST_CITY], ['city-2']]);
    placeDistrict(s, s.cities[1]?.border[0] as CellId, 'farm', { cityId: 'city-2' });
    setStock(s, {}, 'city-2');
    expect(stockOf(endTurn(s), 'city-2').food).toBeGreaterThan(0);
  });
});

describe('migrateSave', () => {
  it('keeps current saves and rejects older or unknown versions', () => {
    const s = makeTestState();
    expect(migrateSave(JSON.parse(JSON.stringify(s)))?.version).toBe(5);
    expect(migrateSave({ ...s, version: 4 })).toBeNull();
    expect(migrateSave({ version: 1 })).toBeNull();
    expect(migrateSave('nope')).toBeNull();
  });
});
