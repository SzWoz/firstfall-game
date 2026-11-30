import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { TERRAIN } from './data/terrain';
import { PLANETGEN } from './data/planetgen';
import { cellCountFor, cellDistance, cellNeighbors, cellsInRange, getGrid } from './grid';
import { reachableArea } from './mapgen';
import { createNewGame } from './newGame';
import type { PlanetMap, TerrainId, Tile } from './types';

const grid = getGrid(PLANETGEN.gridFrequency);
const hexDistance = (a: number, b: number) => cellDistance(grid, a, b);
const hexNeighbors = (a: number) => cellNeighbors(grid, a);
const TOTAL = cellCountFor(PLANETGEN.gridFrequency);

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
      expect(map.tiles).toHaveLength(TOTAL);
      map.tiles.forEach((t, i) => expect(t.cell).toBe(i));
      const city = s.cities[0];
      expect(city).toBeDefined();
      if (!city) return;
      expect(map.tiles[city.pos]?.ownerCityId).toBe(city.id);
      const nests = map.tiles.filter((t: Tile) => t.terrain === 'alienNest');
      expect(nests.length).toBe(BALANCE.nestCount);
      const reach = reachableArea(map, city.pos);
      for (const n of nests) {
        expect(hexDistance(n.cell, city.pos)).toBeGreaterThanOrEqual(
          BALANCE.minNestDistanceFromCity,
        );
        // Some land neighbor of each nest is reachable from the city.
        expect(hexNeighbors(n.cell).some((c) => reach.has(c))).toBe(true);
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
      return { seed, s, map, start: s.cities[0]?.pos ?? 0 };
    });
    const count = (map: PlanetMap, ...ids: TerrainId[]) =>
      map.tiles.filter((t) => ids.includes(t.terrain)).length;

    it('only uses known terrain ids', () => {
      for (const { map } of games) {
        for (const t of map.tiles) expect(TERRAIN_IDS.has(t.terrain)).toBe(true);
      }
    });

    it('produces a mix of ocean, land and relief on every seed', () => {
      for (const { map } of games) {
        const water = count(map, 'water', 'deepWater');
        expect(water / TOTAL).toBeGreaterThan(0.45);
        expect(water / TOTAL).toBeLessThan(0.7);
        expect(count(map, 'deepWater')).toBeGreaterThan(TOTAL * 0.4);
        expect(count(map, 'water')).toBeGreaterThan(0);
        expect(count(map, 'plains')).toBeGreaterThan(100);
        expect(count(map, 'forest')).toBeGreaterThan(50);
        expect(count(map, 'hills')).toBeGreaterThan(30);
        expect(count(map, 'mountains', 'snow')).toBeGreaterThan(30);
        expect(count(map, 'sand')).toBeGreaterThan(0);
      }
    });

    it('has a surface height consistent with the terrain', () => {
      for (const { map } of games) {
        for (const t of map.tiles) {
          expect(t.elevation).toBeGreaterThanOrEqual(-1);
          expect(t.elevation).toBeLessThanOrEqual(1);
          if (t.terrain === 'deepWater') expect(t.elevation).toBeLessThan(0);
          else if (t.terrain !== 'water') expect(t.elevation).toBeGreaterThan(0);
        }
        const avg = (id: TerrainId) => {
          const ts = map.tiles.filter((t) => t.terrain === id);
          return ts.reduce((a, t) => a + t.elevation, 0) / Math.max(1, ts.length);
        };
        expect(avg('mountains')).toBeGreaterThan(avg('hills'));
        expect(avg('hills')).toBeGreaterThan(avg('plains'));
      }
    });

    it('forms mountain ranges: most mountains touch another mountain', () => {
      for (const { map } of games) {
        const isHigh = (t?: Tile) =>
          t !== undefined &&
          (t.terrain === 'mountains' || (t.terrain === 'snow' && t.elevation >= 0.45));
        const high = map.tiles.filter((t) => isHigh(t));
        const linked = high.filter((t) => hexNeighbors(t.cell).some((n) => isHigh(map.tiles[n])));
        expect(linked.length / high.length).toBeGreaterThan(0.75);
      }
    });

    it('rivers flow downstream into the sea', () => {
      let riverCells = 0;
      for (const { map } of games) {
        for (const t of map.tiles) {
          if (t.river === undefined) continue;
          riverCells++;
          expect(t.terrain).toBe('water');
          expect(hexNeighbors(t.cell)).toContain(t.river);
          // Following the river always ends in a lake or the ocean.
          let cur: Tile | undefined = t;
          for (let i = 0; i < TOTAL && cur?.river !== undefined; i++) cur = map.tiles[cur.river];
          expect(cur?.river).toBeUndefined();
          expect(['water', 'deepWater']).toContain(cur?.terrain);
        }
      }
      expect(riverCells).toBeGreaterThan(games.length * 10);
    });

    it('produces swamps, mountains and snow on most seeds', () => {
      const has = (id: TerrainId) => games.filter(({ map }) => count(map, id) > 0).length;
      expect(has('swamp')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
      expect(has('mountains')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
      expect(has('snow')).toBeGreaterThanOrEqual(SEEDS.length * 0.8);
    });

    it('forms coherent regions rather than noise', () => {
      for (const { map } of games) {
        let same = 0;
        let pairs = 0;
        for (const t of map.tiles) {
          for (const n of hexNeighbors(t.cell)) {
            const nt = map.tiles[n];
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
      for (const { map, start } of games) {
        expect(map.tiles[start]?.terrain).toBe('plains');
        for (const n of hexNeighbors(start)) {
          expect(TERRAIN[map.tiles[n]?.terrain ?? 'water'].moveCost).not.toBeNull();
        }
        const around = cellsInRange(grid, start, 3).map((h) => map.tiles[h]?.terrain);
        expect(around.some((t) => t === 'hills' || t === 'mountains')).toBe(true);
        expect(reachableArea(map, start).size).toBeGreaterThanOrEqual(
          TOTAL * PLANETGEN.minStartReach,
        );
      }
    });

    it('places every nest far from the city and reachable by land', () => {
      for (const { map, start } of games) {
        const nests = map.tiles.filter((t) => t.terrain === 'alienNest');
        expect(nests).toHaveLength(BALANCE.nestCount);
        const reach = reachableArea(map, start);
        for (const n of nests) {
          expect(hexDistance(n.cell, start)).toBeGreaterThanOrEqual(
            BALANCE.minNestDistanceFromCity,
          );
          expect(hexNeighbors(n.cell).some((h) => reach.has(h))).toBe(true);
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
