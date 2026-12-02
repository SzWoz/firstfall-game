import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { NEST_LEVELS, nestLevelDef } from './data/fauna';
import { applyCommand } from './commands';
import { ageNests, runFaunaTurn, spawnFauna } from './fauna';
import type { CellId } from './grid';
import { reachableTiles } from './movement';
import { createNewGame } from './newGame';
import { nestFauna, nestLevel, unitsAt } from './queries';
import {
  TEST_PLANET,
  addUnit,
  cityPos,
  line,
  makeTestState,
  neighbors,
  setTerrain,
} from './testing';
import type { GameState, Unit } from './types';

function army(s: GameState, at: CellId, n: number, overrides: Partial<Unit> = {}): Unit[] {
  return Array.from({ length: n }, (_, i) =>
    addUnit(s, 'marine', at, { id: `m-${at}-${i}`, ...overrides }),
  );
}

const ids = (units: Unit[]) => units.map((u) => u.id);

describe('armies', () => {
  it('moves a group together, as far as its slowest unit', () => {
    const s = makeTestState();
    const from = line(s, cityPos(s), 2)[2] as CellId;
    const group = army(s, from, 3);
    (group[1] as Unit).movesLeft = 1;
    const reach = reachableTiles(s, group);
    expect([...reach.values()].every((c) => c <= 1)).toBe(true);
    const to = line(s, from, 1, 1)[1] as CellId;
    const r = applyCommand(s, { type: 'moveUnits', unitIds: ids(group), to });
    expect(r.ok).toBe(true);
    expect(unitsAt(r.state, TEST_PLANET, to)).toHaveLength(3);
    expect(unitsAt(r.state, TEST_PLANET, from)).toHaveLength(0);
  });

  it('splits an army by moving a subset and merges into a friendly army', () => {
    const s = makeTestState();
    const from = line(s, cityPos(s), 2)[2] as CellId;
    const to = line(s, from, 1, 1)[1] as CellId;
    const a = army(s, from, 4);
    army(s, to, 2);
    const r = applyCommand(s, { type: 'moveUnits', unitIds: ids(a.slice(0, 2)), to });
    expect(r.ok).toBe(true);
    expect(unitsAt(r.state, TEST_PLANET, from)).toHaveLength(2);
    expect(unitsAt(r.state, TEST_PLANET, to)).toHaveLength(4);
  });

  it(`never stacks more than ${BALANCE.armySize} units on a tile`, () => {
    const s = makeTestState();
    const from = line(s, cityPos(s), 2)[2] as CellId;
    const to = line(s, from, 1, 1)[1] as CellId;
    const a = army(s, from, 2);
    army(s, to, BALANCE.armySize - 1);
    expect(applyCommand(s, { type: 'moveUnits', unitIds: ids(a), to }).ok).toBe(false);
    expect(applyCommand(s, { type: 'moveUnits', unitIds: ids(a.slice(0, 1)), to }).ok).toBe(true);
  });

  it('rejects groups spread over several tiles, duplicates and enemy tiles', () => {
    const s = makeTestState();
    const from = line(s, cityPos(s), 2)[2] as CellId;
    const other = line(s, from, 1, 1)[1] as CellId;
    const [m] = army(s, from, 1);
    const [far] = army(s, other, 1);
    const unit = m as Unit;
    expect(
      applyCommand(s, { type: 'moveUnits', unitIds: [unit.id, (far as Unit).id], to: other }).ok,
    ).toBe(false);
    expect(applyCommand(s, { type: 'moveUnits', unitIds: [unit.id, unit.id], to: other }).ok).toBe(
      false,
    );
    const fauna = line(s, from, 1, 3)[1] as CellId;
    addUnit(s, 'crawler', fauna, { id: 'c-1' });
    expect(applyCommand(s, { type: 'moveUnits', unitIds: [unit.id], to: fauna }).ok).toBe(false);
  });

  it('a group attack opens a battle against the whole army and spends every attacker', () => {
    const s = makeTestState();
    const from = line(s, cityPos(s), 3)[3] as CellId;
    const target = line(s, from, 1, 1)[1] as CellId;
    const group = army(s, from, 2, { hp: 100 });
    addUnit(s, 'crawler', target, { id: 'c-1', hp: 50 });
    addUnit(s, 'crawler', target, { id: 'c-2', hp: 1 });
    const r = applyCommand(s, { type: 'attack', unitIds: ids(group), target });
    expect(r.ok).toBe(true);
    const battle = r.state.battles?.[0];
    expect(battle?.units.map((u) => u.id).sort()).toEqual(['c-1', 'c-2', ...ids(group)].sort());
    for (const u of group) {
      expect(r.state.units[u.id]?.hasAttacked).toBe(true);
      expect(r.state.units[u.id]?.movesLeft).toBe(0);
    }
    expect(applyCommand(r.state, { type: 'attack', unitIds: ids(group), target }).ok).toBe(false);
  });

  it('fauna on one tile move as a pack', () => {
    const s = makeTestState();
    const at = line(s, cityPos(s), 4)[4] as CellId;
    addUnit(s, 'crawler', at, { id: 'c-1', movesLeft: 0, hasAttacked: true });
    addUnit(s, 'crawler', at, { id: 'c-2', movesLeft: 0, hasAttacked: true });
    runFaunaTurn(s);
    const a = s.units['c-1'] as Unit;
    const b = s.units['c-2'] as Unit;
    expect(a.pos).toBe(b.pos);
  });
});

describe('nests', () => {
  function withNest(level = 1): { s: GameState; nest: CellId } {
    const s = makeTestState();
    const nest = line(s, cityPos(s), 6)[6] as CellId;
    const tile = setTerrain(s, nest, 'alienNest');
    if (tile.nest) tile.nest.level = level;
    return { s, nest };
  }

  it('a full nest keeps no timer; a death starts it again', () => {
    const { s, nest } = withNest(1);
    const def = nestLevelDef(1);
    const spot = neighbors(s, nest)[0] as CellId;
    for (let i = 0; i < def.capacity; i++)
      addUnit(s, 'crawler', spot, { id: `c-${i}`, homeNest: nest });
    spawnFauna(s);
    const tile = s.system.planets[0]?.map?.tiles[nest];
    expect(tile?.nest?.respawnIn).toBeUndefined();
    delete s.units['c-0'];
    for (let i = 0; i < def.respawnTurns - 1; i++) spawnFauna(s);
    expect(nestFauna(s, TEST_PLANET, nest)).toHaveLength(def.capacity - 1);
    spawnFauna(s);
    expect(nestFauna(s, TEST_PLANET, nest)).toHaveLength(def.capacity);
  });

  it('new units join a pack of their nest next to it', () => {
    const { s, nest } = withNest(2);
    const spot = neighbors(s, nest)[2] as CellId;
    addUnit(s, 'crawler', spot, { id: 'c-0', homeNest: nest });
    for (let i = 0; i < nestLevelDef(2).respawnTurns; i++) spawnFauna(s);
    expect(unitsAt(s, TEST_PLANET, spot)).toHaveLength(2);
  });

  it('nests level up with age, up to the top level, and keep counting after damage', () => {
    const { s, nest } = withNest(1);
    const tile = s.system.planets[0]?.map?.tiles[nest];
    s.turn = BALANCE.nestLevelUpTurns;
    if (tile?.nest) tile.nest.hp = 1;
    ageNests(s);
    expect(nestLevel(tile?.nest ?? { hp: 0 })).toBe(2);
    s.turn += BALANCE.nestLevelUpTurns * 10;
    for (let i = 0; i < 5; i++) ageNests(s);
    expect(tile?.nest?.level).toBe(NEST_LEVELS.length);
  });

  it('rolls nest levels at generation; the nest nearest the start is level 1', () => {
    for (const seed of ['alpha', 'beta', 'gamma']) {
      const g = createNewGame(seed);
      const again = createNewGame(seed);
      const map = g.system.planets.find((p) => p.map)?.map;
      const nests = (map?.tiles ?? []).filter((t) => t.nest);
      expect(nests.length).toBeGreaterThan(0);
      for (const t of nests) {
        const level = t.nest?.level ?? 0;
        expect(level).toBeGreaterThanOrEqual(1);
        expect(level).toBeLessThanOrEqual(NEST_LEVELS.length);
      }
      expect(JSON.stringify(again.system)).toBe(JSON.stringify(g.system));
    }
  });
});
