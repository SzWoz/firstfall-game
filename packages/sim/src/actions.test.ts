import { describe, expect, it } from 'vitest';
import { applyAction, replay, replayFromSeed, type GameAction } from './actions';
import { cellNeighbors, getGrid } from './grid';
import { createNewGame } from './newGame';
import type { GameState } from './types';

/** Plays a scripted opening on a generated map and records the actions that succeeded. */
function playOpening(seed: string): { actions: GameAction[]; final: GameState } {
  let state = createNewGame(seed);
  const actions: GameAction[] = [];
  const tryAction = (a: GameAction) => {
    const r = applyAction(state, a);
    if (r.ok) {
      state = r.state;
      actions.push(a);
    }
    return r.ok;
  };
  const city = state.cities[0];
  if (!city) throw new Error('no city');
  const planetId = state.startPlanetId;
  const freq = state.system.planets.find((p) => p.id === planetId)?.map?.frequency ?? 1;
  const grid = getGrid(freq);
  tryAction({
    type: 'enqueue',
    site: { cityId: city.id },
    order: { kind: 'building', building: 'trainingHall' },
  });
  for (const n of city.border) {
    const order = { kind: 'district' as const, district: 'farm' as const, at: n };
    if (tryAction({ type: 'enqueue', site: { cityId: city.id }, order })) break;
  }
  for (let t = 0; t < 16; t++) {
    tryAction({
      type: 'enqueue',
      site: { cityId: city.id },
      order: { kind: 'unit', unit: 'marine' },
    });
    tryAction({ type: 'endTurn' });
    const marine = Object.values(state.units).find((u) => u.owner === 'player');
    if (marine) {
      for (const n of cellNeighbors(grid, marine.pos)) {
        if (tryAction({ type: 'moveUnits', unitIds: [marine.id], to: n })) break;
      }
    }
  }
  return { actions, final: state };
}

describe('actions', () => {
  it('endTurn is an action that always succeeds', () => {
    const s = createNewGame('x');
    const r = applyAction(s, { type: 'endTurn' });
    expect(r.ok).toBe(true);
    expect(r.state.turn).toBe(s.turn + 1);
  });

  it('replaying the action log from the seed reproduces the exact state', () => {
    for (const seed of ['alpha', 'beta', 'gamma']) {
      const { actions, final } = playOpening(seed);
      expect(actions.length).toBeGreaterThan(10);
      const r = replayFromSeed(seed, actions);
      expect(r.ok).toBe(true);
      expect(JSON.stringify(r.state)).toBe(JSON.stringify(final));
    }
  });

  it('replay survives a JSON round-trip of the log (as stored in the database)', () => {
    const { actions, final } = playOpening('json');
    const stored = JSON.parse(JSON.stringify(actions)) as GameAction[];
    expect(JSON.stringify(replayFromSeed('json', stored).state)).toBe(JSON.stringify(final));
  });

  it('stops at the first invalid action and reports its index', () => {
    const s = createNewGame('stop');
    const city = s.cities[0];
    if (!city) throw new Error('no city');
    const r = replay(s, [
      { type: 'endTurn' },
      {
        type: 'enqueue',
        site: { cityId: city.id },
        order: { kind: 'district', district: 'farm', at: city.pos },
      },
      { type: 'endTurn' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failedAt).toBe(1);
    expect(r.state.turn).toBe(s.turn + 1);
    expect(r.error).toMatch(/developed/);
  });
});
