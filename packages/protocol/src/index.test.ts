import { applyAction, type GameAction } from '@firstfall/sim/actions';
import { cellNeighbors, getGrid } from '@firstfall/sim/grid';
import { createNewGame } from '@firstfall/sim/newGame';
import { describe, expect, it } from 'vitest';
import { GameActionSchema, PostActionsBodySchema } from './index';

describe('protocol', () => {
  it('accepts every action kind the sim produces', () => {
    const s = createNewGame('proto');
    const city = s.cities[0];
    if (!city) throw new Error('no city');
    const map = s.system.planets.find((p) => p.id === s.startPlanetId)?.map;
    const at = map ? cellNeighbors(getGrid(map.frequency), city.pos)[0] : undefined;
    if (at === undefined) throw new Error('no neighbor');
    const actions: GameAction[] = [
      { type: 'buildDistrict', planetId: s.startPlanetId, at, district: 'barracks' },
      { type: 'trainUnit', cityId: city.id, unit: 'marine' },
      { type: 'moveUnit', unitId: 'unit-1', to: at },
      { type: 'attack', unitId: 'unit-1', target: at },
      { type: 'endTurn' },
    ];
    for (const a of actions) {
      const parsed = GameActionSchema.parse(JSON.parse(JSON.stringify(a)));
      expect(parsed).toEqual(a);
      // Parsed actions are directly usable by the sim.
      expect(() => applyAction(s, parsed)).not.toThrow();
    }
  });

  it('rejects malformed actions', () => {
    const bad = [
      { type: 'nuke' },
      { type: 'buildDistrict', planetId: 'p', at: 0, district: 'casino' },
      { type: 'moveUnit', unitId: 'u', to: 0.5 },
      { type: 'moveUnit', unitId: 'u', to: -1 },
      { type: 'moveUnit', unitId: 'u', to: { q: 0, r: 0 } },
      { type: 'trainUnit', cityId: 'c', unit: 'dragon' },
      { type: 'attack', unitId: '', target: 0 },
    ];
    for (const b of bad) expect(GameActionSchema.safeParse(b).success).toBe(false);
  });

  it('bounds the batch size and seq', () => {
    expect(PostActionsBodySchema.safeParse({ expectedSeq: 0, actions: [] }).success).toBe(false);
    expect(
      PostActionsBodySchema.safeParse({ expectedSeq: -1, actions: [{ type: 'endTurn' }] }).success,
    ).toBe(false);
    expect(
      PostActionsBodySchema.safeParse({
        expectedSeq: 0,
        actions: Array(201).fill({ type: 'endTurn' }),
      }).success,
    ).toBe(false);
    expect(
      PostActionsBodySchema.safeParse({ expectedSeq: 3, actions: [{ type: 'endTurn' }] }).success,
    ).toBe(true);
  });
});
