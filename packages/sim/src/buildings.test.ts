import { describe, expect, it } from 'vitest';
import { BUILDINGS, buildingsFor } from './data/buildings';
import { DISTRICT_IDS, DISTRICTS } from './data/districts';
import { RESOURCE_IDS } from './data/resources';
import { applyCommand } from './commands';
import { computeIncome, logisticNetworks, networkForecast, networkStock } from './economy';
import type { CellId } from './grid';
import { migrateSave } from './newGame';
import { districtSlots, playerUnitCap } from './queries';
import { endTurn } from './turn';
import type { BuildingId, DistrictId, GameState } from './types';
import {
  TEST_CITY,
  TEST_PLANET,
  cityPos,
  line,
  makeTestState,
  neighbors,
  setTerrain,
  stockOf,
  tileAt,
} from './testing';

function withDistrict(district: DistrictId, s = makeTestState()) {
  const at = neighbors(s, cityPos(s))[0] as CellId;
  if (district === 'mine') setTerrain(s, at, 'hills');
  const r = applyCommand(s, { type: 'buildDistrict', planetId: TEST_PLANET, at, district });
  if (!r.ok) throw new Error(r.error);
  return { s: r.state, at };
}

function buildIn(s: GameState, at: CellId, slot: number, building: BuildingId) {
  return applyCommand(s, { type: 'buildBuilding', planetId: TEST_PLANET, at, slot, building });
}

function mustBuild(s: GameState, at: CellId, slot: number, building: BuildingId): GameState {
  const r = buildIn(s, at, slot, building);
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

/** A second city with its own stock, owning the tile `at`. */
function addCity(s: GameState, at: CellId, id = 'city-2') {
  s.cities.push({
    id,
    name: 'Outpost',
    planetId: TEST_PLANET,
    pos: at,
    stock: { food: 0, materials: 0, energy: 0, ore: 0, alloys: 0 },
  });
  tileAt(s, at).ownerCityId = id;
}

describe('building data', () => {
  it('every district has slots and every building a district and known resources', () => {
    for (const id of DISTRICT_IDS) expect(DISTRICTS[id].slots).toBeGreaterThan(0);
    for (const b of Object.values(BUILDINGS)) {
      expect(DISTRICTS[b.district]).toBeDefined();
      for (const k of [...Object.keys(b.input), ...Object.keys(b.output), ...Object.keys(b.cost)])
        expect(RESOURCE_IDS).toContain(k);
    }
    expect(buildingsFor('mine').map((b) => b.id)).toEqual(['oreExtractor', 'smelter']);
  });
});

describe('buildBuilding', () => {
  it('a new district starts with empty slots', () => {
    const { s, at } = withDistrict('mine');
    expect(districtSlots(tileAt(s, at))).toEqual([null, null, null]);
  });

  it('builds into a slot, charges the cost and adds its output', () => {
    const { s, at } = withDistrict('mine');
    const r = buildIn(s, at, 1, 'oreExtractor');
    expect(r.ok).toBe(true);
    expect(tileAt(r.state, at).buildings).toEqual([null, 'oreExtractor', null]);
    expect(stockOf(r.state).materials).toBe(
      stockOf(s).materials - (BUILDINGS.oreExtractor.cost.materials ?? 0),
    );
    expect(computeIncome(r.state).ore).toBe(BUILDINGS.oreExtractor.output.ore);
    const next = endTurn(r.state);
    expect(stockOf(next).ore).toBe(BUILDINGS.oreExtractor.output.ore);
  });

  it('adds unit capacity', () => {
    const { s, at } = withDistrict('habitat');
    const cap = playerUnitCap(s);
    const r = buildIn(s, at, 0, 'housingBlock');
    expect(r.ok).toBe(true);
    expect(playerUnitCap(r.state)).toBe(cap + BUILDINGS.housingBlock.unitCap);
  });

  it('rejects an occupied slot, a missing slot and the wrong district', () => {
    const { s, at } = withDistrict('mine');
    const built = mustBuild(s, at, 0, 'oreExtractor');
    expect(buildIn(built, at, 0, 'smelter')).toMatchObject({ ok: false, error: /already built/ });
    expect(buildIn(built, at, 3, 'smelter')).toMatchObject({ ok: false, error: /No such/ });
    expect(buildIn(built, at, -1, 'smelter')).toMatchObject({ ok: false, error: /No such/ });
    expect(buildIn(built, at, 1, 'irrigation')).toMatchObject({ ok: false, error: /belongs/ });
  });

  it('rejects tiles without one of your districts, including the city center', () => {
    const s = makeTestState();
    expect(buildIn(s, cityPos(s), 0, 'irrigation')).toMatchObject({ ok: false });
    const empty = neighbors(s, cityPos(s))[1] as CellId;
    expect(buildIn(s, empty, 0, 'irrigation')).toMatchObject({ ok: false });
  });

  it('rejects when the network cannot afford it (alloys too)', () => {
    const { s, at } = withDistrict('farm');
    expect(buildIn(s, at, 0, 'hydroponics')).toMatchObject({ ok: false, error: /Not enough/ });
    stockOf(s).alloys = BUILDINGS.hydroponics.cost.alloys ?? 0;
    const r = buildIn(s, at, 0, 'hydroponics');
    expect(r.ok).toBe(true);
    expect(stockOf(r.state).alloys).toBe(0);
    stockOf(s).materials = 0;
    expect(buildIn(s, at, 1, 'irrigation')).toMatchObject({ ok: false, error: /Not enough/ });
  });

  it('treats a district without a buildings array (old saves) as empty', () => {
    const { s, at } = withDistrict('farm');
    delete tileAt(s, at).buildings;
    const r = buildIn(s, at, 2, 'irrigation');
    expect(r.ok).toBe(true);
    expect(tileAt(r.state, at).buildings).toEqual([null, null, 'irrigation']);
  });
});

describe('production chains', () => {
  it('a smelter refines ore mined in the same turn into alloys', () => {
    const { s: s0, at } = withDistrict('mine');
    let s = mustBuild(s0, at, 0, 'oreExtractor');
    s = mustBuild(s, at, 1, 'smelter');
    const forecast = networkForecast(s, TEST_CITY);
    expect(forecast.idle).toEqual([]);
    expect(forecast.net.ore).toBe(
      (BUILDINGS.oreExtractor.output.ore ?? 0) - (BUILDINGS.smelter.input.ore ?? 0),
    );
    expect(forecast.net.alloys).toBe(BUILDINGS.smelter.output.alloys);
    const next = endTurn(s);
    expect(stockOf(next).alloys).toBe(stockOf(s).alloys + forecast.net.alloys);
    expect(stockOf(next).ore).toBe(stockOf(s).ore + forecast.net.ore);
    expect(stockOf(next).energy).toBe(stockOf(s).energy + forecast.net.energy);
  });

  it('a smelter without ore is idle and produces nothing', () => {
    const { s: s0, at } = withDistrict('mine');
    const s = mustBuild(s0, at, 2, 'smelter');
    const forecast = networkForecast(s, TEST_CITY);
    expect(forecast.idle).toEqual([
      {
        cityId: TEST_CITY,
        cell: at,
        slot: 2,
        building: 'smelter',
        missing: { ore: BUILDINGS.smelter.input.ore },
      },
    ]);
    expect(forecast.net.alloys).toBe(0);
    const next = endTurn(s);
    expect(stockOf(next).alloys).toBe(0);
    // with ore in stock it works
    stockOf(s).ore = 5;
    expect(stockOf(endTurn(s)).alloys).toBe(BUILDINGS.smelter.output.alloys);
  });

  it('processing buildings run in slot order while the inputs last', () => {
    const { s: s0, at } = withDistrict('farm');
    stockOf(s0).alloys = 10;
    let s = mustBuild(s0, at, 0, 'hydroponics');
    s = mustBuild(s, at, 1, 'hydroponics');
    // No energy in stock: only this turn's city center energy (1) is there, enough for one.
    stockOf(s).energy = 0;
    const forecast = networkForecast(s, TEST_CITY);
    expect(forecast.idle.map((b) => b.slot)).toEqual([1]);
    expect(forecast.idle[0]?.missing).toEqual({ energy: 1 });
    const next = endTurn(s);
    expect(stockOf(next).energy).toBe(0);
    expect(stockOf(next).food).toBe(stockOf(s).food + forecast.net.food);
  });
});

describe('city stocks and networks', () => {
  it('every city is its own network until cities can be linked', () => {
    const s = makeTestState();
    addCity(s, line(s, cityPos(s), 4)[4] as CellId);
    expect(logisticNetworks(s)).toEqual([[TEST_CITY], ['city-2']]);
  });

  it('a city spends only its own network stock', () => {
    const s = makeTestState();
    const outpostPos = line(s, cityPos(s), 4)[4] as CellId;
    addCity(s, outpostPos);
    const { s: built, at } = withDistrict('farm', s);
    expect(tileAt(built, at).ownerCityId).toBe(TEST_CITY);
    // A farm owned by the outpost (no stock) can't be built on, though the capital is rich.
    const farmAt = neighbors(s, outpostPos)[0] as CellId;
    tileAt(built, farmAt).ownerCityId = 'city-2';
    tileAt(built, farmAt).district = 'farm';
    expect(networkStock(built, 'city-2').materials).toBe(0);
    expect(buildIn(built, farmAt, 0, 'irrigation')).toMatchObject({
      ok: false,
      error: /Not enough/,
    });
    stockOf(built, 'city-2').materials = 20;
    const r = buildIn(built, farmAt, 0, 'irrigation');
    expect(r.ok).toBe(true);
    expect(stockOf(r.state, TEST_CITY).materials).toBe(stockOf(built).materials);
    // Each city collects its own output.
    const next = endTurn(r.state);
    expect(stockOf(next, 'city-2').food).toBeGreaterThan(0);
  });

  it('trained units are homed in their city', () => {
    const { s, at } = withDistrict('barracks');
    expect(at).toBeDefined();
    const r = applyCommand(s, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' });
    expect(r.ok).toBe(true);
    expect(Object.values(r.state.units)[0]?.homeCityId).toBe(TEST_CITY);
  });
});

describe('migrateSave', () => {
  it('moves the v3 global pool into the first city', () => {
    const s = makeTestState();
    const { stock, ...city } = s.cities[0] as GameState['cities'][number];
    const v3 = {
      ...s,
      version: 3,
      resources: { food: 7, materials: 8, energy: 9 },
      cities: [city],
    };
    expect(stock).toBeDefined();
    const migrated = migrateSave(JSON.parse(JSON.stringify(v3)));
    expect(migrated?.version).toBe(4);
    expect(migrated && 'resources' in migrated).toBe(false);
    expect(migrated?.cities[0]?.stock).toEqual({
      food: 7,
      materials: 8,
      energy: 9,
      ore: 0,
      alloys: 0,
    });
  });

  it('rejects unknown versions', () => {
    expect(migrateSave({ version: 1 })).toBeNull();
    expect(migrateSave('nope')).toBeNull();
  });
});
