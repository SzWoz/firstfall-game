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
      {
        type: 'enqueue',
        site: { cityId: city.id },
        order: { kind: 'district', district: 'barracks', at },
      },
      { type: 'enqueue', site: { cityId: city.id }, order: { kind: 'unit', unit: 'marine' } },
      {
        type: 'enqueue',
        site: { planetId: s.startPlanetId, at },
        order: { kind: 'building', building: 'smelter' },
      },
      { type: 'enqueue', site: { planetId: s.startPlanetId, at }, order: { kind: 'level' } },
      { type: 'dequeue', site: { cityId: city.id }, index: 0 },
      { type: 'moveQueueItem', site: { cityId: city.id }, from: 0, to: 1 },
      { type: 'moveUnits', unitIds: ['unit-1'], to: at },
      { type: 'attack', unitIds: ['unit-1'], target: at },
      {
        type: 'battleOrders',
        battleId: 'battle-1',
        orders: [
          {
            unitId: 'unit-1',
            stance: 'overwatch',
            steps: [
              { kind: 'move', path: [10, 11] },
              { kind: 'shoot', target: 'unit-2' },
            ],
          },
          { unitId: 'unit-2', stance: 'hold', steps: [{ kind: 'melee', target: 'nest-4' }] },
        ],
      },
      {
        type: 'battleOrders',
        battleId: 'battle-1',
        orders: [],
        abilities: [
          { ability: 'suppressingFire', source: 'turret-12-1', target: 40 },
          { ability: 'sealGates', source: 'wall-12-0' },
        ],
      },
      { type: 'battleAutoResolve', battleId: 'battle-1' },
      { type: 'battleRetreat', battleId: 'battle-1' },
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
      {
        type: 'enqueue',
        site: { cityId: 'c' },
        order: { kind: 'district', district: 'casino', at: 0 },
      },
      { type: 'enqueue', site: {}, order: { kind: 'level' } },
      { type: 'dequeue', site: { cityId: 'c' }, index: -1 },
      { type: 'moveUnits', unitIds: ['u'], to: 0.5 },
      { type: 'moveUnits', unitIds: ['u'], to: -1 },
      { type: 'moveUnits', unitIds: ['u'], to: { q: 0, r: 0 } },
      { type: 'enqueue', site: { cityId: 'c' }, order: { kind: 'unit', unit: 'dragon' } },
      { type: 'attack', unitIds: [''], target: 0 },
      {
        type: 'battleOrders',
        battleId: 'b',
        orders: [{ unitId: 'u', stance: 'charge', steps: [] }],
      },
      {
        type: 'battleOrders',
        battleId: 'b',
        orders: [{ unitId: 'u', stance: 'hold', steps: [{ kind: 'move', path: [] }] }],
      },
      {
        type: 'battleOrders',
        battleId: 'b',
        orders: [
          { unitId: 'u', stance: 'hold', steps: [] },
          { unitId: 'u', stance: 'hold', steps: [] },
        ],
      },
      {
        type: 'battleOrders',
        battleId: 'b',
        orders: [],
        abilities: [{ ability: 'airStrike', source: 't' }],
      },
      {
        type: 'battleOrders',
        battleId: 'b',
        orders: [],
        abilities: [
          { ability: 'spotting', source: 't', target: 1 },
          { ability: 'spotting', source: 't', target: 2 },
        ],
      },
      { type: 'battleAutoResolve' },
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
