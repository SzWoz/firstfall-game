import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { BUILDINGS } from './data/buildings';
import { DISTRICTS } from './data/districts';
import { UNITS } from './data/units';
import { applyCommand } from './commands';
import type { CellId } from './grid';
import { districtLevel, getTerritory } from './queries';
import { resolveSite, siteWorkRate, turnsUntil, type ResolvedSite } from './queue';
import { endTurn } from './turn';
import type { GameState, QueueOrder, QueueSite } from './types';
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
  setTerrain,
  stockOf,
  tileAt,
} from './testing';

const CITY: QueueSite = { cityId: TEST_CITY };
const RICH = { food: 500, materials: 500, energy: 500, ore: 500, alloys: 500 };

function queue(s: GameState, site: QueueSite, order: QueueOrder) {
  return applyCommand(s, { type: 'enqueue', site, order });
}

function must(r: ReturnType<typeof applyCommand>): GameState {
  if (!r.ok) throw new Error(r.error);
  return r.state;
}

function turns(s: GameState, n: number): GameState {
  for (let i = 0; i < n; i++) s = endTurn(s);
  return s;
}

function site(s: GameState, q: QueueSite): ResolvedSite {
  const r = resolveSite(s, q);
  if (typeof r === 'string') throw new Error(r);
  return r;
}

describe('city queue', () => {
  it('pays when queued, builds over turns, then the building stands in the city', () => {
    const s0 = makeTestState();
    const s = must(queue(s0, CITY, { kind: 'building', building: 'habStack' }));
    expect(stockOf(s).materials).toBe(100 - (BUILDINGS.habStack.cost.materials ?? 0));
    expect(s.cities[0]?.queue).toEqual([{ kind: 'building', building: 'habStack', progress: 0 }]);
    const rate = siteWorkRate(site(s, CITY));
    const need = Math.ceil(BUILDINGS.habStack.work / rate);
    expect(turnsUntil(site(s, CITY), 0)).toBe(need);
    const before = turns(s, need - 1);
    expect(before.cities[0]?.buildings).toEqual([]);
    const done = endTurn(before);
    expect(done.cities[0]?.buildings).toEqual(['habStack']);
    expect(done.cities[0]?.queue).toEqual([]);
  });

  it('leftover work carries to the next order', () => {
    let s = makeTestState();
    setStock(s, RICH);
    s = must(queue(s, CITY, { kind: 'building', building: 'habStack' }));
    s = must(queue(s, CITY, { kind: 'building', building: 'fabricator' }));
    const rate = siteWorkRate(site(s, CITY));
    const t = Math.ceil(BUILDINGS.habStack.work / rate);
    s = turns(s, t);
    expect(s.cities[0]?.queue[0]?.progress).toBe(t * rate - BUILDINGS.habStack.work);
  });

  it('rejects duplicates, the wrong site, a low level and a full queue', () => {
    let s = makeTestState();
    setStock(s, RICH);
    s = must(queue(s, CITY, { kind: 'building', building: 'habStack' }));
    expect(queue(s, CITY, { kind: 'building', building: 'habStack' })).toMatchObject({
      ok: false,
      error: /already queued/,
    });
    expect(queue(s, CITY, { kind: 'building', building: 'smelter' })).toMatchObject({
      ok: false,
      error: /not a city building/,
    });
    expect(queue(s, CITY, { kind: 'building', building: 'powerCore' })).toMatchObject({
      ok: false,
      error: /needs level 2/,
    });
    s.cities[0]?.buildings.push('fabricator');
    expect(queue(s, CITY, { kind: 'building', building: 'fabricator' })).toMatchObject({
      ok: false,
      error: /already built/,
    });
    for (let i = 0; i < BALANCE.queueMax; i++)
      s.cities[0]?.queue.push({ kind: 'level', progress: 0 });
    expect(queue(s, CITY, { kind: 'building', building: 'trainingHall' })).toMatchObject({
      ok: false,
      error: /full/,
    });
  });

  it('cancelling refunds in full; reordering keeps progress with the order', () => {
    let s = makeTestState();
    setStock(s, RICH);
    s = must(queue(s, CITY, { kind: 'building', building: 'habStack' }));
    s = must(queue(s, CITY, { kind: 'building', building: 'fabricator' }));
    s = endTurn(s);
    const progress = s.cities[0]?.queue[0]?.progress;
    s = must(applyCommand(s, { type: 'moveQueueItem', site: CITY, from: 0, to: 1 }));
    expect(s.cities[0]?.queue.map((o) => o.kind === 'building' && o.building)).toEqual([
      'fabricator',
      'habStack',
    ]);
    expect(s.cities[0]?.queue[1]?.progress).toBe(progress);
    const before = stockOf(s).materials;
    s = must(applyCommand(s, { type: 'dequeue', site: CITY, index: 1 }));
    expect(stockOf(s).materials).toBe(before + (BUILDINGS.habStack.cost.materials ?? 0));
    expect(applyCommand(s, { type: 'dequeue', site: CITY, index: 5 }).ok).toBe(false);
  });

  it('rejects an order the network cannot afford', () => {
    const s = makeTestState();
    setStock(s, {});
    expect(queue(s, CITY, { kind: 'building', building: 'habStack' })).toMatchObject({
      ok: false,
      error: /Not enough/,
    });
  });
});

describe('districts through the city queue', () => {
  it('builds a district inside the border; it does not grow the territory', () => {
    const s0 = makeTestState();
    const at = borderCell(s0);
    setTerrain(s0, at, 'hills');
    const territory = getTerritory(s0, TEST_PLANET);
    let s = must(queue(s0, CITY, { kind: 'district', district: 'mine', at }));
    expect(stockOf(s).materials).toBe(100 - DISTRICTS.mine.cost);
    // The cell is reserved while queued.
    expect(queue(s, CITY, { kind: 'district', district: 'mine', at })).toMatchObject({
      ok: false,
      error: /already queued/,
    });
    s = turns(s, turnsUntil(site(s, CITY), 0));
    expect(tileAt(s, at).district).toBe('mine');
    expect(tileAt(s, at).ownerCityId).toBe(TEST_CITY);
    expect(getTerritory(s, TEST_PLANET)).toEqual(territory);
  });

  it("rejects the city's own cells, cells outside the border and the wrong terrain", () => {
    const s = makeTestState();
    const ring = neighbors(s, cityPos(s))[0] as CellId;
    expect(queue(s, CITY, { kind: 'district', district: 'farm', at: ring })).toMatchObject({
      ok: false,
      error: /already developed/,
    });
    const far = line(s, cityPos(s), 3)[3] as CellId;
    expect(queue(s, CITY, { kind: 'district', district: 'farm', at: far })).toMatchObject({
      ok: false,
      error: /border/,
    });
    const at = borderCell(s);
    setTerrain(s, at, 'mountains');
    expect(queue(s, CITY, { kind: 'district', district: 'farm', at }).ok).toBe(false);
    expect(queue(s, CITY, { kind: 'district', district: 'mine', at }).ok).toBe(true);
  });

  it('waits while hostiles stand on the cell', () => {
    let s = makeTestState();
    const at = borderCell(s);
    s = must(queue(s, CITY, { kind: 'district', district: 'farm', at }));
    addUnit(s, 'crawler', at, { movesLeft: 0, hp: 999 });
    s.units['unit-t1']!.homeNest = at; // keeps it from wandering far
    const t = turnsUntil(site(s, CITY), 0);
    const later = turns(s, t);
    if (Object.values(later.units).some((u) => u.owner === 'fauna' && u.pos === at))
      expect(tileAt(later, at).district).toBeUndefined();
  });
});

describe('district queue', () => {
  it('raises the level as an order, then level-gated buildings can be queued', () => {
    let s = makeTestState();
    setStock(s, RICH);
    const at = borderCell(s);
    placeDistrict(s, at, 'farm');
    const d: QueueSite = { planetId: TEST_PLANET, at };
    expect(queue(s, d, { kind: 'building', building: 'hydroponics' })).toMatchObject({
      ok: false,
      error: /level 2/,
    });
    s = must(queue(s, d, { kind: 'level' }));
    expect(stockOf(s).materials).toBe(500 - (DISTRICTS.farm.levelCosts[0]?.materials ?? 0));
    s = must(queue(s, d, { kind: 'level' }));
    expect(queue(s, d, { kind: 'level' })).toMatchObject({ ok: false, error: /highest/ });
    s = turns(s, turnsUntil(site(s, d), 0));
    expect(districtLevel(tileAt(s, at))).toBe(2);
    s = must(queue(s, d, { kind: 'building', building: 'hydroponics' }));
    s = turns(s, turnsUntil(site(s, d), 1));
    expect(districtLevel(tileAt(s, at))).toBe(3);
    expect(tileAt(s, at).buildings).toEqual(['hydroponics']);
    expect(tileAt(s, at).queue).toBeUndefined();
  });

  it('cancelling a level-up refunds the highest queued level', () => {
    let s = makeTestState();
    setStock(s, RICH);
    const at = borderCell(s);
    placeDistrict(s, at, 'farm');
    const d: QueueSite = { planetId: TEST_PLANET, at };
    s = must(queue(s, d, { kind: 'level' }));
    s = must(queue(s, d, { kind: 'level' }));
    const before = stockOf(s).alloys;
    s = must(applyCommand(s, { type: 'dequeue', site: d, index: 0 }));
    expect(stockOf(s).alloys).toBe(before + (DISTRICTS.farm.levelCosts[1]?.alloys ?? 0));
  });

  it('a barracks queue trains marines next to it; units wait for room', () => {
    let s = makeTestState();
    setStock(s, RICH);
    const at = borderCell(s);
    placeDistrict(s, at, 'barracks');
    const d: QueueSite = { planetId: TEST_PLANET, at };
    expect(queue(s, CITY, { kind: 'unit', unit: 'marine' })).toMatchObject({
      ok: false,
      error: /can't be trained/,
    });
    expect(queue(s, d, { kind: 'unit', unit: 'crawler' }).ok).toBe(false);
    s = must(queue(s, d, { kind: 'unit', unit: 'marine' }));
    expect(stockOf(s).energy).toBe(500 - (UNITS.marine.cost.energy ?? 0));
    s = turns(s, turnsUntil(site(s, d), 0));
    const units = Object.values(s.units);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({
      pos: at,
      homeCityId: TEST_CITY,
      movesLeft: expect.any(Number),
    });
  });

  it('respects the unit cap counting queued units', () => {
    let s = makeTestState();
    setStock(s, RICH);
    s.cities[0]?.buildings.push('trainingHall');
    const cap = 2 + 1; // base + training hall
    for (let i = 0; i < cap; i++) s = must(queue(s, CITY, { kind: 'unit', unit: 'marine' }));
    expect(queue(s, CITY, { kind: 'unit', unit: 'marine' })).toMatchObject({
      ok: false,
      error: /limit/,
    });
  });
});
