import { describe, expect, it } from 'vitest';
import { DISTRICT_IDS, DISTRICTS, maxDistrictLevel } from './data/districts';
import { RESOURCE_IDS } from './data/resources';
import { UPGRADE_IDS, UPGRADES, upgradesFor } from './data/upgrades';
import { applyCommand } from './commands';
import { runTurrets, unitDefense } from './combat';
import { cloneState } from './draft';
import { applyBoost, networkForecast } from './economy';
import type { CellId } from './grid';
import { districtLevel, districtUpgrades, playerUnitCap } from './queries';
import { endTurn } from './turn';
import type { DistrictId, GameState, UpgradeId } from './types';
import {
  TEST_CITY,
  TEST_PLANET,
  addUnit,
  cityPos,
  line,
  neighbors,
  makeTestState,
  setStock,
  setTerrain,
  stockOf,
  tileAt,
} from './testing';

const RICH = { food: 500, materials: 500, energy: 500, ore: 500, alloys: 500 };

function withDistrict(district: DistrictId) {
  const s = makeTestState();
  const at = neighbors(s, cityPos(s))[0] as CellId;
  if (district === 'mine') setTerrain(s, at, 'hills');
  const r = applyCommand(s, { type: 'buildDistrict', planetId: TEST_PLANET, at, district });
  if (!r.ok) throw new Error(r.error);
  setStock(r.state, RICH);
  return { s: r.state, at };
}

function must(s: GameState, r: ReturnType<typeof applyCommand>): GameState {
  if (!r.ok) throw new Error(r.error);
  expect(r.state).not.toBe(s);
  return r.state;
}

function levelUp(s: GameState, at: CellId): GameState {
  return must(s, applyCommand(s, { type: 'upgradeDistrict', planetId: TEST_PLANET, at }));
}

function addUpgrade(s: GameState, at: CellId, slot: number, upgrade: UpgradeId) {
  return applyCommand(s, { type: 'buildUpgrade', planetId: TEST_PLANET, at, slot, upgrade });
}

describe('upgrade data', () => {
  it('every district can level up and has upgrades; every upgrade has known resources', () => {
    for (const id of DISTRICT_IDS) {
      expect(maxDistrictLevel(DISTRICTS[id])).toBeGreaterThan(1);
      expect(upgradesFor(id).length).toBeGreaterThan(1);
    }
    for (const id of UPGRADE_IDS) {
      const u = UPGRADES[id];
      for (const k of [...Object.keys(u.cost), ...Object.keys(u.boost)])
        expect(RESOURCE_IDS).toContain(k);
      for (const d of u.districts) expect(DISTRICTS[d]).toBeDefined();
    }
  });
});

describe('district levels', () => {
  it('a new district is level 1 without upgrade slots', () => {
    const { s, at } = withDistrict('farm');
    expect(districtLevel(tileAt(s, at))).toBe(1);
    expect(districtUpgrades(tileAt(s, at))).toEqual([]);
  });

  it('each level-up charges its cost and adds an empty upgrade slot, up to the max', () => {
    const { s, at } = withDistrict('farm');
    const def = DISTRICTS.farm;
    let st = levelUp(s, at);
    expect(stockOf(st).materials).toBe(RICH.materials - (def.levelCosts[0]?.materials ?? 0));
    expect(districtLevel(tileAt(st, at))).toBe(2);
    expect(districtUpgrades(tileAt(st, at))).toEqual([null]);
    for (let l = 2; l < maxDistrictLevel(def); l++) st = levelUp(st, at);
    expect(districtUpgrades(tileAt(st, at))).toHaveLength(maxDistrictLevel(def) - 1);
    const r = applyCommand(st, { type: 'upgradeDistrict', planetId: TEST_PLANET, at });
    expect(r.ok).toBe(false);
  });

  it('rejects tiles without one of your districts and missing resources', () => {
    const { s, at } = withDistrict('farm');
    const center = applyCommand(s, {
      type: 'upgradeDistrict',
      planetId: TEST_PLANET,
      at: cityPos(s),
    });
    expect(center.ok).toBe(false);
    setStock(s, {});
    const poor = applyCommand(s, { type: 'upgradeDistrict', planetId: TEST_PLANET, at });
    expect(poor.ok).toBe(false);
  });
});

describe('district upgrades', () => {
  it('needs a free upgrade slot of the right district type, once per district', () => {
    const { s, at } = withDistrict('farm');
    expect(addUpgrade(s, at, 0, 'cropDrones').ok).toBe(false);
    let st = levelUp(levelUp(s, at), at);
    expect(addUpgrade(st, at, 0, 'autoHaulers').ok).toBe(false);
    st = must(st, addUpgrade(st, at, 0, 'cropDrones'));
    expect(districtUpgrades(tileAt(st, at))).toEqual(['cropDrones', null]);
    expect(addUpgrade(st, at, 0, 'perimeterWall').ok).toBe(false);
    expect(addUpgrade(st, at, 1, 'cropDrones').ok).toBe(false);
    expect(addUpgrade(st, at, 2, 'perimeterWall').ok).toBe(false);
    expect(addUpgrade(st, at, 1, 'perimeterWall').ok).toBe(true);
  });

  it('a boost raises the district output by its percentage', () => {
    const { s, at } = withDistrict('farm');
    const st = levelUp(s, at);
    const before = networkForecast(st, TEST_CITY).net.food;
    const boosted = must(st, addUpgrade(st, at, 0, 'cropDrones'));
    const after = networkForecast(boosted, TEST_CITY).net.food;
    expect(after).toBeGreaterThan(before);
    const t = endTurn(boosted);
    expect(stockOf(t).food - stockOf(boosted).food).toBe(after);
  });

  it('applyBoost rounds half up and leaves other resources alone', () => {
    expect(applyBoost({ food: 2, energy: 3 }, { food: 25 })).toEqual({ food: 3, energy: 3 });
    expect(applyBoost({ food: 4 }, { food: 25 })).toEqual({ food: 5 });
    expect(applyBoost({ food: 1 }, { food: 25 })).toEqual({ food: 1 });
  });

  it('a wall raises the defense of a unit standing in the district', () => {
    const { s, at } = withDistrict('habitat');
    const st = levelUp(s, at);
    const unit = addUnit(st, 'marine', at);
    const before = unitDefense(st, unit);
    const walled = must(st, addUpgrade(st, at, 0, 'perimeterWall'));
    expect(unitDefense(walled, walled.units[unit.id]!)).toBe(
      before + UPGRADES.perimeterWall.defense,
    );
  });

  it('holo training adds unit capacity', () => {
    const { s, at } = withDistrict('barracks');
    const st = levelUp(s, at);
    const cap = playerUnitCap(st);
    expect(playerUnitCap(must(st, addUpgrade(st, at, 0, 'holoTraining')))).toBe(cap + 1);
  });

  it('a turret shoots the weakest fauna on or next to the district, deterministically', () => {
    const { s, at } = withDistrict('habitat');
    let st = levelUp(s, at);
    st = must(st, addUpgrade(st, at, 0, 'defenseTurret'));
    const [n0, n1] = neighbors(st, at).filter((n) => n !== cityPos(st));
    const far = line(st, at, 3)[3] as CellId;
    const strong = addUnit(st, 'crawler', n0 as CellId, { hp: 50 });
    const weak = addUnit(st, 'crawler', n1 as CellId, { hp: 40 });
    const away = addUnit(st, 'crawler', far, { hp: 30 });
    const a = cloneState(st);
    const b = cloneState(st);
    runTurrets(a);
    runTurrets(b);
    expect(a).toEqual(b);
    expect(a.units[strong.id]?.hp).toBe(50);
    expect(a.units[away.id]?.hp).toBe(30);
    expect(a.units[weak.id]?.hp).toBeLessThan(40);
  });

  it('districts saved without level or upgrades read as level 1', () => {
    const { s, at } = withDistrict('mine');
    const t = tileAt(s, at);
    delete t.level;
    delete t.upgrades;
    expect(districtLevel(t)).toBe(1);
    expect(districtUpgrades(t)).toEqual([]);
  });
});
