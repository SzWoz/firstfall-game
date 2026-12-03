import { describe, expect, it } from 'vitest';
import { DISTRICTS } from './data/districts';
import { UNITS } from './data/units';
import { endTurn } from './turn';
import { applyCommand } from './commands';
import type { CellId } from './grid';
import type { DistrictId, GameState } from './types';
import { getTerritory } from './queries';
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
  setStock,
  stockOf,
} from './testing';

function build(state: GameState, at: CellId, district: DistrictId) {
  return applyCommand(state, { type: 'buildDistrict', planetId: TEST_PLANET, at, district });
}

describe('applyCommand', () => {
  it('does not mutate the input state', () => {
    const s = makeTestState();
    const before = JSON.stringify(s);
    const r = build(s, neighbors(s, cityPos(s))[0] as CellId, 'farm');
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
      const at = line(s, cityPos(s), 2)[2] as CellId; // distance 2: adjacent to territory
      const before = getTerritory(s, TEST_PLANET);
      expect(before.has(at)).toBe(false);
      setTerrain(s, at, 'hills');
      const r = build(s, at, 'mine');
      expect(r.ok).toBe(true);
      expect(stockOf(r.state).materials).toBe(100 - DISTRICTS.mine.cost);
      expect(tileAt(r.state, at).district).toBe('mine');
      expect(tileAt(r.state, at).ownerCityId).toBe(TEST_CITY);
      const after = getTerritory(r.state, TEST_PLANET);
      expect(after.size).toBeGreaterThan(before.size);
      expect(after.has(line(s, cityPos(s), 3)[3] as CellId)).toBe(true);
    });

    it('rejects tiles too far from territory', () => {
      const s = makeTestState();
      const far = line(s, cityPos(s), 3)[3] as CellId;
      expect(build(s, far, 'farm').ok).toBe(false);
    });

    it('rejects disallowed terrain', () => {
      const s = makeTestState();
      const at = neighbors(s, cityPos(s))[0] as CellId;
      setTerrain(s, at, 'water');
      expect(build(s, at, 'farm').ok).toBe(false);
      setTerrain(s, at, 'mountains');
      expect(build(s, at, 'farm').ok).toBe(false);
      expect(build(s, at, 'mine').ok).toBe(true);
    });

    it('rejects when materials are insufficient', () => {
      const s = makeTestState();
      stockOf(s).materials = DISTRICTS.barracks.cost - 1;
      expect(build(s, neighbors(s, cityPos(s))[0] as CellId, 'barracks').ok).toBe(false);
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
      const at = neighbors(s0, cityPos(s0))[0] as CellId;
      const s1 = build(s0, at, 'barracks').state;
      const r = applyCommand(s1, { type: 'trainUnit', cityId: TEST_CITY, unit: 'marine' });
      expect(r.ok).toBe(true);
      const units = Object.values(r.state.units);
      expect(units).toHaveLength(1);
      expect(units[0]?.pos).toEqual(at);
      expect(units[0]?.movesLeft).toBe(0);
      expect(stockOf(r.state).materials).toBe(
        stockOf(s1).materials - (UNITS.marine.cost.materials ?? 0),
      );
      expect(stockOf(r.state).energy).toBe(stockOf(s1).energy - (UNITS.marine.cost.energy ?? 0));
    });

    it('respects the unit cap', () => {
      let s = makeTestState();
      setStock(s, { food: 999, materials: 999, energy: 999 });
      s = build(s, neighbors(s, cityPos(s))[0] as CellId, 'barracks').state;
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
      const to = line(s, u.pos, 2)[2] as CellId;
      const r = applyCommand(s, { type: 'moveUnits', unitIds: [u.id], to });
      expect(r.ok).toBe(true);
      expect(r.state.units[u.id]?.pos).toEqual(to);
      expect(r.state.units[u.id]?.movesLeft).toBe(UNITS.marine.moves - 2);
    });

    it('cannot move beyond movement points', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const to = line(s, u.pos, UNITS.marine.moves + 1)[UNITS.marine.moves + 1] as CellId;
      expect(applyCommand(s, { type: 'moveUnits', unitIds: [u.id], to }).ok).toBe(false);
    });

    it('is blocked by water and charges terrain cost', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const w = neighbors(s, u.pos)[0] as CellId;
      setTerrain(s, w, 'water');
      expect(applyCommand(s, { type: 'moveUnits', unitIds: [u.id], to: w }).ok).toBe(false);
      const f = neighbors(s, u.pos)[3] as CellId;
      setTerrain(s, f, 'forest');
      const r = applyCommand(s, { type: 'moveUnits', unitIds: [u.id], to: f });
      expect(r.ok).toBe(true);
      expect(r.state.units[u.id]?.movesLeft).toBe(UNITS.marine.moves - 2);
    });

    it('cannot enter occupied tiles or move fauna', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', neighbors(s, u.pos)[0] as CellId);
      expect(applyCommand(s, { type: 'moveUnits', unitIds: [u.id], to: c.pos }).ok).toBe(false);
      expect(
        applyCommand(s, { type: 'moveUnits', unitIds: [c.id], to: line(s, u.pos, 2)[2] as CellId })
          .ok,
      ).toBe(false);
    });
  });

  describe('attack', () => {
    it('opens a battle against an adjacent enemy and spends the action', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', neighbors(s, u.pos)[0] as CellId, { hp: 100 });
      const r = applyCommand(s, { type: 'attack', unitIds: [u.id], target: c.pos });
      expect(r.ok).toBe(true);
      expect(r.state.battles).toHaveLength(1);
      expect(r.state.units[u.id]?.hasAttacked).toBe(true);
      expect(r.state.units[u.id]?.movesLeft).toBe(0);
      expect(applyCommand(r.state, { type: 'attack', unitIds: [u.id], target: c.pos }).ok).toBe(
        false,
      );
      // Fighting the battle out damages the enemy.
      const id = r.state.battles?.[0]?.id as string;
      const fought = applyCommand(r.state, { type: 'battleAutoResolve', battleId: id }).state;
      expect(fought.units[c.id]?.hp ?? 0).toBeLessThan(100);
    });

    it('rejects non-adjacent and empty targets', () => {
      const s = makeTestState();
      const u = addUnit(s, 'marine', cityPos(s));
      const far = addUnit(s, 'crawler', line(s, u.pos, 2)[2] as CellId);
      expect(applyCommand(s, { type: 'attack', unitIds: [u.id], target: far.pos }).ok).toBe(false);
      expect(
        applyCommand(s, {
          type: 'attack',
          unitIds: [u.id],
          target: neighbors(s, u.pos)[3] as CellId,
        }).ok,
      ).toBe(false);
    });

    it('destroying a nest sets the milestone', () => {
      let s = makeTestState();
      const n = line(s, cityPos(s), 6)[6] as CellId;
      const from = neighbors(s, n)[0] as CellId;
      const u = addUnit(s, 'marine', from, { hp: 100 });
      setTerrain(s, n, 'alienNest');
      const r = applyCommand(s, { type: 'attack', unitIds: [u.id], target: n });
      expect(r.ok).toBe(true);
      s = r.state;
      for (let i = 0; i < 20 && tileAt(s, n).nest; i++) s = endTurn(s);
      expect(tileAt(s, n).nest).toBeUndefined();
      expect(tileAt(s, n).terrain).toBe('plains');
      expect(s.milestones.firstNestDestroyed).toBe(true);
    });
  });

  it('is deterministic: same commands on same state give the same result', () => {
    const run = () => {
      const s = makeTestState({ seed: 77 });
      const u = addUnit(s, 'marine', cityPos(s));
      const c = addUnit(s, 'crawler', neighbors(s, u.pos)[0] as CellId, { hp: 100 });
      return applyCommand(s, { type: 'attack', unitIds: [u.id], target: c.pos }).state;
    };
    expect(JSON.stringify(run())).toBe(JSON.stringify(run()));
  });
});
