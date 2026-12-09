import { describe, expect, it } from 'vitest';
import { UNITS } from './data/units';
import { endTurn } from './turn';
import { applyCommand } from './commands';
import type { CellId } from './grid';
import type { DistrictId, GameState } from './types';
import {
  TEST_CITY,
  addUnit,
  cityPos,
  line,
  makeTestState,
  neighbors,
  borderCell,
  setTerrain,
  tileAt,
} from './testing';

function build(state: GameState, at: CellId, district: DistrictId) {
  return applyCommand(state, {
    type: 'enqueue',
    site: { cityId: TEST_CITY },
    order: { kind: 'district', district, at },
  });
}

describe('applyCommand', () => {
  it('does not mutate the input state', () => {
    const s = makeTestState();
    const before = JSON.stringify(s);
    const r = build(s, borderCell(s), 'farm');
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
