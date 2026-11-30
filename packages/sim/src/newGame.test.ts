import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { TERRAIN } from './data/terrain';
import { hexDistance, hexKey, hexNeighbors, hexesInRange } from './hex';
import { reachableArea } from './mapgen';
import { createNewGame } from './newGame';
import type { PlanetMap, TerrainId, Tile } from './types';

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

  describe('earth-like planet generation', () => {
    const SEEDS = Array.from({ length: 40 }, (_, i) => `seed-${i}`);
    const TERRAIN_IDS = new Set(Object.keys(TERRAIN));
    const games = SEEDS.map((seed) => {
      const s = createNewGame(seed);
      const map = s.system.planets.find((p) => p.playable)?.map as PlanetMap;
      return { seed, s, map, start: s.cities[0]?.pos ?? { q: 0, r: 0 } };
    });
    const count = (map: PlanetMap, ...ids: TerrainId[]) =>
      Object.values(map.tiles).filter((t) => ids.includes(t.terrain)).length;

    it('only uses known terrain ids', () => {
      for (const { map } of games) {
        for (const t of Object.values(map.tiles)) expect(TERRAIN_IDS.has(t.terrain)).toBe(true);
      }
    });

    it('produces a mix of ocean, land and relief on every seed', () => {
      const total = BALANCE.mapWidth * BALANCE.mapHeight;
      for (const { map } of games) {
        const water = count(map, 'water', 'deepWater');
        expect(water / total).toBeGreaterThan(0.25);
        expect(water / total).toBeLessThan(0.55);
        expect(count(map, 'deepWater')).toBeGreaterThan(0);
        expect(count(map, 'water')).toBeGreaterThan(0);
        expect(count(map, 'plains')).toBeGreaterThan(30);
        expect(count(map, 'forest')).toBeGreaterThan(10);
        expect(count(map, 'hills')).toBeGreaterThan(5);
        expect(count(map, 'mountains', 'snow')).toBeGreaterThan(5);
        expect(count(map, 'sand')).toBeGreaterThan(0);
      }
    });

    it('produces swamps, mountains and snow on most seeds', () => {
      const has = (id: TerrainId) => games.filter(({ map }) => count(map, id) > 0).length;
      expect(has('swamp')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
      expect(has('mountains')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
      expect(has('snow')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
    });

    it('keeps deep water away from land', () => {
      for (const { map } of games) {
        for (const t of Object.values(map.tiles)) {
          if (t.terrain !== 'deepWater') continue;
          for (const n of hexNeighbors(t.coord)) {
            const nt = map.tiles[hexKey(n)]?.terrain;
            if (nt) expect(['water', 'deepWater']).toContain(nt);
          }
        }
      }
    });

    it('forms coherent regions rather than noise', () => {
      for (const { map } of games) {
        let same = 0;
        let pairs = 0;
        for (const t of Object.values(map.tiles)) {
          for (const n of hexNeighbors(t.coord)) {
            const nt = map.tiles[hexKey(n)];
            if (!nt) continue;
            pairs++;
            if (nt.terrain === t.terrain) same++;
          }
        }
        // A salt-and-pepper map with this terrain mix would score ~0.15.
        expect(same / pairs).toBeGreaterThan(0.4);
      }
    });

    it('starts on hospitable plains with forest and mineable land nearby', () => {
      const total = BALANCE.mapWidth * BALANCE.mapHeight;
      for (const { map, start } of games) {
        expect(map.tiles[hexKey(start)]?.terrain).toBe('plains');
        for (const n of hexNeighbors(start)) {
          expect(TERRAIN[map.tiles[hexKey(n)]?.terrain ?? 'water'].moveCost).not.toBeNull();
        }
        const around = hexesInRange(start, 3).map((h) => map.tiles[hexKey(h)]?.terrain);
        expect(around.some((t) => t === 'hills' || t === 'mountains')).toBe(true);
        expect(reachableArea(map, start).size).toBeGreaterThanOrEqual(total * 0.3);
      }
    });

    it('places every nest far from the city and reachable by land', () => {
      for (const { map, start } of games) {
        const nests = Object.values(map.tiles).filter((t) => t.terrain === 'alienNest');
        expect(nests).toHaveLength(BALANCE.nestCount);
        const reach = reachableArea(map, start);
        for (const n of nests) {
          expect(hexDistance(n.coord, start)).toBeGreaterThanOrEqual(
            BALANCE.minNestDistanceFromCity,
          );
          expect(hexNeighbors(n.coord).some((h) => reach.has(hexKey(h)))).toBe(true);
        }
      }
    });

    it('is deterministic per seed', () => {
      for (const { seed, s } of games.slice(0, 5)) {
        expect(JSON.stringify(createNewGame(seed))).toBe(JSON.stringify(s));
      }
    });
  });
});
