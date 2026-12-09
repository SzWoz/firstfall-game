import { BALANCE } from './data/balance';
import { generatePlanetMap, generateStarSystem, pickFrequency, systemRadiusFor } from './mapgen';
import { seedFrom } from './rng';
import { markCityCells, newCity } from './city';
import type { GameState, Planet } from './types';

export const CURRENT_SAVE_VERSION = 5 as const;

export function createNewGame(seed: string): GameState {
  const rng = { rngState: seedFrom(seed) };
  const { system, startPlanetId } = generateStarSystem(rng);
  const { map, start } = generatePlanetMap(rng, pickFrequency(rng, 'planet'));
  const planet = system.planets.find((p) => p.id === startPlanetId) as Planet;
  planet.map = map;
  planet.radius = systemRadiusFor(map.frequency);

  const city = newCity(map, 'city-1', 'Landfall', startPlanetId, start, {
    ...BALANCE.startingResources,
  });
  markCityCells(map, city);

  return {
    version: CURRENT_SAVE_VERSION,
    seed,
    rngState: rng.rngState,
    turn: 1,
    system,
    startPlanetId,
    cities: [city],
    units: {},
    nextId: 1,
    milestones: { firstNestDestroyed: false },
    log: [{ turn: 1, text: `The colony Landfall touches down on ${planet.name}.` }],
  };
}

/**
 * Upgrades a parsed save to the current shape, or returns null if it can't be read. v5 (7-hex
 * cities, production queues, buildings without slots) changed too much to migrate older saves.
 */
export function migrateSave(raw: unknown): GameState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const save = raw as { version?: unknown };
  if (save.version === CURRENT_SAVE_VERSION) return raw as GameState;
  return null;
}
