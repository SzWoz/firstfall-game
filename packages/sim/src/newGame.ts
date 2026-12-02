import { BALANCE } from './data/balance';
import { generatePlanetMap, generateStarSystem, pickFrequency, systemRadiusFor } from './mapgen';
import { seedFrom } from './rng';
import type { GameState, Planet, Tile } from './types';

export const CURRENT_SAVE_VERSION = 3 as const;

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
    resources: { ...BALANCE.startingResources },
    system,
    startPlanetId,
    cities: [{ id: cityId, name: 'Landfall', planetId: startPlanetId, pos: start }],
    units: {},
    nextId: 1,
    milestones: { firstNestDestroyed: false },
    log: [{ turn: 1, text: `The colony Landfall touches down on ${planet.name}.` }],
  };
}
