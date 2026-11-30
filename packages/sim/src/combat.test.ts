import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { UNITS } from './data/units';
import { baseDamage, resolveUnitAttack, rollDamage, unitDefense } from './combat';
import type { CellId } from './grid';
import { addUnit, cityPos, makeTestState, neighbors, setTerrain } from './testing';

describe('combat', () => {
  it('base damage grows with attack and shrinks with defense', () => {
    expect(baseDamage(4, 1)).toBeGreaterThan(baseDamage(4, 3));
    expect(baseDamage(6, 3)).toBeGreaterThan(baseDamage(4, 3));
    expect(baseDamage(4, 4)).toBeCloseTo(2 * BALANCE.damageScale);
    expect(baseDamage(0, 3)).toBe(0);
  });

  it('rolled damage stays within base +-1 and is at least 1', () => {
    const rng = { rngState: 9 };
    const base = Math.round(baseDamage(4, 3));
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) {
      const d = rollDamage(rng, 4, 3);
      expect(d).toBeGreaterThanOrEqual(Math.max(1, base - 1));
      expect(d).toBeLessThanOrEqual(base + 1);
      seen.add(d);
    }
    expect(seen.size).toBe(3);
    for (let i = 0; i < 50; i++) expect(rollDamage(rng, 1, 50)).toBeGreaterThanOrEqual(1);
  });

  it('terrain adds defense', () => {
    const s = makeTestState();
    const u = addUnit(s, 'marine', cityPos(s));
    expect(unitDefense(s, u)).toBe(UNITS.marine.defense);
    setTerrain(s, u.pos, 'forest');
    expect(unitDefense(s, u)).toBe(UNITS.marine.defense + 1);
  });

  it('survivor counterattacks; dead units are removed', () => {
    const s = makeTestState();
    const a = addUnit(s, 'marine', cityPos(s));
    const d = addUnit(s, 'crawler', neighbors(s, a.pos)[0] as CellId, { hp: 100 });
    const out = resolveUnitAttack(s, a.id, d.id);
    expect(out.targetDestroyed).toBe(false);
    expect(out.damageTaken).toBeGreaterThan(0);
    expect(s.units[a.id]?.hp).toBe(UNITS.marine.maxHp - out.damageTaken);

    const weak = addUnit(s, 'crawler', neighbors(s, a.pos)[3] as CellId, { hp: 1 });
    const out2 = resolveUnitAttack(s, a.id, weak.id);
    expect(out2.targetDestroyed).toBe(true);
    expect(out2.damageTaken).toBe(0);
    expect(s.units[weak.id]).toBeUndefined();
  });

  it('attacker can die from the counterattack', () => {
    const s = makeTestState();
    const a = addUnit(s, 'marine', cityPos(s), { hp: 1 });
    const d = addUnit(s, 'crawler', neighbors(s, a.pos)[0] as CellId, { hp: 100 });
    const out = resolveUnitAttack(s, a.id, d.id);
    expect(out.attackerDestroyed).toBe(true);
    expect(s.units[a.id]).toBeUndefined();
  });

  it('is deterministic given the RNG state', () => {
    const run = () => {
      const s = makeTestState({ seed: 5 });
      const a = addUnit(s, 'marine', cityPos(s));
      const d = addUnit(s, 'crawler', neighbors(s, a.pos)[0] as CellId, { hp: 100 });
      return [resolveUnitAttack(s, a.id, d.id), s.rngState];
    };
    expect(run()).toEqual(run());
  });
});
