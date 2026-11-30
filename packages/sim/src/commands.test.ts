import { describe, expect, it } from 'vitest';
import { DISTRICTS } from './data/districts';
import { UNITS } from './data/units';
import { applyCommand } from './commands';
import { hex, hexAdd, hexKey, type HexCoord } from './hex';
import type { DistrictId, GameState } from './types';
import { getTerritory } from './queries';
import {
  TEST_CITY,
  TEST_PLANET,
  addUnit,
  cityPos,
  makeTestState,
  setTerrain,
  tileAt,
} from './testing';

const E = hex(1, 0);

function build(state: GameState, at: HexCoord, district: DistrictId) {
  return applyCommand(state, { type: 'buildDistrict', planetId: TEST_PLANET, at, district });
}

describe('applyCommand', () => {
  it('does not mutate the input state', () => {
    const s = makeTestState();
    const before = JSON.stringify(s);
    const r = build(s, hexAdd(cityPos(s), E), 'farm');
    expect(r.ok).toBe(true);
    expect(JSON.stringify(s)).toBe(before);
    expect(r.state).not.toBe(s);
  });

  it('returns the same state object and an error on failure', () => {
    const s = makeTestState();
    const r = build(s, cityPos(s), 'farm');
    expect(r.ok).toBe(false);
    expect(r.state).toBe(s);
    if (!r.ok) expect(r.error).toMatch(/already developed/);
  });

  describe('buildDistrict', () => {
    it('builds next to territory, charges materials and grows territory', () => {
      const s = makeTestState();
      const at = hexAdd(hexAdd(cityPos(s), E), E); // distance 2: adjacent to territory
      const before = getTerritory(s, TEST_PLANET);
      expect(before.has(hexKey(at))).toBe(false);
      setTerrain(s, at, 'hills');
      const r = build(s, at, 'mine');
      expect(r.ok).toBe(true);
      expect(r.state.resources.materials).toBe(100 - DISTRICTS.mine.cost);
      expect(tileAt(r.state, at).district).toBe('mine');
      expect(tileAt(r.state, at).ownerCityId).toBe(TEST_CITY);
      const after = getTerritory(r.state, TEST_PLANET);
      expect(after.size).toBeGreaterThan(before.size);
      expect(after.has(hexKey(hexAdd(at, E)))).toBe(true);
    });

    it('rejects tiles too far from territory', () => {
      const s = makeTestState();
      const far = hexAdd(hexAdd(hexAdd(cityPos(s), E), E), E);
      expect(build(s, far, 'farm').ok).toBe(false);
    });

    it('rejects disallowed terrain', () => {
      const s = makeTestState();
      const at = hexAdd(cityPos(s), E);
      setTerrain(s, at, 'water');
      expect(build(s, at, 'farm').ok).toBe(false);
      setTerrain(s, at, 'mountains');
      expect(build(s, at, 'farm').ok).toBe(false);
      expect(build(s, at, 'mine').ok).toBe(true);
    });

    it('rejects when materials are insufficient', () => {
      const s = makeTestState();
      s.resources.materials = DISTRICTS.barracks.cost - 1;
      expect(build(s, hexAdd(cityPos(s), E), 'barracks').ok).toBe(false);
    });
  });

  describe('trainUnit', () => {
    it('requires barracks', () => {
      const s = makeTestState();
      const r = applyCommand(s, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' });
      expect(r.ok).toBe(false);
    });

    it('trains a marine on the barracks tile, not ready until next turn', () => {
      const s0 = makeTestState();
      const at = hexAdd(cityPos(s0), E);
      const s1 = build(s0, at, 'barracks').state;
      const r = applyCommand(s1, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' });
      expect(r.ok).toBe(true);
      const units = Object.values(r.state.units);
      expect(units).toHaveLength(1);
      expect(units[0]?.pos).toEqual(at);
      expect(units[0]?.movesLeft).toBe(0);
      expect(r.state.resources.materials).toBe(
        s1.resources.materials - (UNITS.marine.cost.materials ?? 0),
      );
      expect(r.state.resources.energy).toBe(s1.resources.energy - (UNITS.marine.cost.energy ?? 0));
    });

    it('respects the unit cap', () => {
      let s = makeTestState();
      s.resources = { food: 999, materials: 999, energy: 999 };
      s = build(s, hexAdd(cityPos(s), E), 'barracks').state;
      for (let i = 0; i < 2; i++) {
        const r = applyCommand(s, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' });
        expect(r.ok).toBe(true);
        s = r.state;
      }
      expect(applyCommand(s, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' }).ok).toBe(
        false,
      );
    });

    it('rejects fauna types', () => {
      const s = makeTestState();
      expect(applyCommand(s, { type: 'trainUnit', cityId: TEST_CITY, unit: 'crawler' }).ok).toBe(
        false,
      );
    });
  });

  describe('moveUnit', () => {
    it('moves within movement points and deducts the cost', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const to = hexAdd(hexAdd(u.pos, E), E);
      const r = applyCommand(s, { type: 'moveUnit', unitId: u.id, to });
      expect(r.ok).toBe(true);
      expect(r.state.units[u.id]?.pos).toEqual(to);
      expect(r.state.units[u.id]?.movesLeft).toBe(UNITS.marine.moves - 2);
    });

    it('cannot move beyond movement points', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      let to = u.pos;
      for (let i = 0; i < UNITS.marine.moves + 1; i++) to = hexAdd(to, E);
      expect(applyCommand(s, { type: 'moveUnit', unitId: u.id, to }).ok).toBe(false);
    });

    it('is blocked by water and charges terrain cost', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const w = hexAdd(u.pos, E);
      setTerrain(s, w, 'water');
      expect(applyCommand(s, { type: 'moveUnit', unitId: u.id, to: w }).ok).toBe(false);
      const f = hexAdd(u.pos, hex(-1, 0));
      setTerrain(s, f, 'forest');
      const r = applyCommand(s, { type: 'moveUnit', unitId: u.id, to: f });
      expect(r.ok).toBe(true);
      expect(r.state.units[u.id]?.movesLeft).toBe(UNITS.marine.moves - 2);
    });

    it('cannot enter occupied tiles or move fauna', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', hexAdd(u.pos, E));
      expect(applyCommand(s, { type: 'moveUnit', unitId: u.id, to: c.pos }).ok).toBe(false);
      expect(applyCommand(s, { type: 'moveUnit', unitId: c.id, to: hexAdd(c.pos, E) }).ok).toBe(
        false,
      );
    });
  });

  describe('attack', () => {
    it('damages an adjacent enemy and spends the action', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', hexAdd(u.pos, E), { hp: 100 });
      const r = applyCommand(s, { type: 'attack', unitId: u.id, target: c.pos });
      expect(r.ok).toBe(true);
      expect(r.state.units[c.id]?.hp).toBeLessThan(100);
      expect(r.state.units[u.id]?.hasAttacked).toBe(true);
      expect(r.state.units[u.id]?.movesLeft).toBe(0);
      expect(applyCommand(r.state, { type: 'attack', unitId: u.id, target: c.pos }).ok).toBe(false);
    });

    it('rejects non-adjacent and empty targets', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const far = addUnit(s, 'crawler', hexAdd(hexAdd(u.pos, E), E));
      expect(applyCommand(s, { type: 'attack', unitId: u.id, target: far.pos }).ok).toBe(false);
      expect(
        applyCommand(s, { type: 'attack', unitId: u.id, target: hexAdd(u.pos, hex(-1, 0)) }).ok,
      ).toBe(false);
    });

    it('destroying a nest sets the milestone', () => {
      let s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const n = hexAdd(u.pos, E);
      setTerrain(s, n, 'alienNest');
      for (let i = 0; i < 20 && tileAt(s, n).nest; i++) {
        const r = applyCommand(s, { type: 'attack', unitId: u.id, target: n });
        expect(r.ok).toBe(true);
        s = r.state;
        const unit = s.units[u.id];
        if (unit) unit.hasAttacked = false;
      }
      expect(tileAt(s, n).nest).toBeUndefined();
      expect(tileAt(s, n).terrain).toBe('plains');
      expect(s.milestones.firstNestDestroyed).toBe(true);
    });
  });

  it('is deterministic: same commands on same state give the same result', () => {
    const run = () => {
      const s = makeTestState({ seed: 77 });
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', hexAdd(u.pos, E), { hp: 100 });
      return applyCommand(s, { type: 'attack', unitId: u.id, target: c.pos }).state;
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });
});
