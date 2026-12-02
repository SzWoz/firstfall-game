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
  for (const n of cellNeighbors(grid, city.pos)) {
    if (tryAction({ type: 'buildDistrict', planetId, at: n, district: 'barracks' })) break;
  }
  tryAction({ type: 'trainUnit', cityId: city.id, unit: 'marine' });
  for (let t = 0; t < 12; t++) {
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
      { type: 'buildDistrict', planetId: s.startPlanetId, at: city.pos, district: 'farm' },
      { type: 'endTurn' },
    ]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.failedAt).toBe(1);
    expect(r.state.turn).toBe(s.turn + 1);
    expect(r.error).toMatch(/developed/);
  });
});
