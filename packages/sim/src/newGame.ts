import { BALANCE } from './data/balance';
import { generatePlanetMap, generateStarSystem, pickFrequency, systemRadiusFor } from './mapgen';
import { seedFrom } from './rng';
import type { City, GameState, Planet, Resources, Tile } from './types';

export const CURRENT_SAVE_VERSION = 4 as const;

export function createNewGame(seed: string): GameState {
  const rng = { rngState: seedFrom(seed) };
  const { system, startPlanetId } = generateStarSystem(rng);
  const { map, start } = generatePlanetMap(rng, pickFrequency(rng, 'planet'));
  const planet = system.planets.find((p) => p.id === startPlanetId) as Planet;
  planet.map = map;
  planet.radius = systemRadiusFor(map.frequency);

  const cityId = 'city-1';
  (map.tiles[start] as Tile).ownerCityId = cityId;

  return {
    version: CURRENT_SAVE_VERSION,
    seed,
    rngState: rng.rngState,
    turn: 1,
    system,
    startPlanetId,
    cities: [
      {
        id: cityId,
        name: 'Landfall',
        planetId: startPlanetId,
        pos: start,
        stock: { ...BALANCE.startingResources },
      },
    ],
    units: {},
    nextId: 1,
    milestones: { firstNestDestroyed: false },
    log: [{ turn: 1, text: `The colony Landfall touches down on ${planet.name}.` }],
  };
}

/**
 * Upgrades a parsed save to the current shape, or returns null if it can't be read. v3 kept one
 * global `resources` pool; v4 keeps a stock per city, so the pool moves to the first city.
 */
export function migrateSave(raw: unknown): GameState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const save = raw as { version?: unknown };
  if (save.version === CURRENT_SAVE_VERSION) return raw as GameState;
  if (save.version !== 3) return null;
  const old = raw as Omit<GameState, 'version' | 'cities'> & {
    resources?: Partial<Resources>;
    cities: Omit<City, 'stock'>[];
  };
  const { resources, ...rest } = old;
  const empty = { food: 0, materials: 0, energy: 0, ore: 0, alloys: 0 };
  return {
    ...rest,
    version: CURRENT_SAVE_VERSION,
    cities: old.cities.map((c, i) => ({
      ...c,
      stock: i === 0 ? { ...empty, ...resources } : { ...empty },
    })),
  };
}
