import { describe, expect, it } from 'vitest';
import { BALANCE } from '../data/balance';
import { hexDistance, hexKey } from './hex';
import { reachableArea } from './mapgen';
import { createNewGame } from './newGame';
import type { Tile } from './types';

describe('createNewGame', () => {
  it('is deterministic for a seed', () => {
    expect(JSON.stringify(createNewGame('alpha'))).toBe(JSON.stringify(createNewGame('alpha')));
    expect(JSON.stringify(createNewGame('alpha'))).not.toBe(JSON.stringify(createNewGame('beta')));
  });

  it.each(['alpha', 'beta', 'gamma', '1', '2', '3', '42', 'zzz'])(
    'produces a valid start for seed %s',
    (seed) => {
      const s = createNewGame(seed);
      expect(s.system.planets.length).toBeGreaterThanOrEqual(4);
      expect(s.system.planets.length).toBeLessThanOrEqual(6);
      const playable = s.system.planets.filter((p) => p.playable);
      expect(playable).toHaveLength(1);
      const map = playable[0]?.map;
      expect(map).toBeDefined();
      if (!map) return;
      expect(Object.keys(map.tiles)).toHaveLength(BALANCE.mapWidth * BALANCE.mapHeight);
      const city = s.cities[0];
      expect(city).toBeDefined();
      if (!city) return;
      expect(map.tiles[hexKey(city.pos)]?.ownerCityId).toBe(city.id);
      const nests = Object.values(map.tiles).filter((t: Tile) => t.terrain === 'alienNest');
      expect(nests.length).toBe(BALANCE.nestCount);
      const reach = reachableArea(map, city.pos);
      for (const n of nests) {
        expect(hexDistance(n.coord, city.pos)).toBeGreaterThanOrEqual(
          BALANCE.minNestDistanceFromCity,
        );
        // Some land neighbor of each nest is reachable from the city.
        expect(
          Object.values(map.tiles).some(
            (t) => hexDistance(t.coord, n.coord) === 1 && reach.has(hexKey(t.coord)),
          ),
        ).toBe(true);
      }
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    },
  );
});
