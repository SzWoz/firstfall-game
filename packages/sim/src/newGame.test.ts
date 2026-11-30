import { describe, expect, it } from 'vitest';
import { BALANCE } from './data/balance';
import { TERRAIN } from './data/terrain';
import { PLANETGEN } from './data/planetgen';
import {
  cellAtDirection,
  cellCountFor,
  cellDistance,
  cellNeighbors,
  cellsInRange,
  getGrid,
} from './grid';
import { reachableArea } from './mapgen';
import { createNewGame } from './newGame';
import type { PlanetMap, River, TerrainId, Tile } from './types';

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

    describe('rivers', () => {
      const isWater = (t?: Tile) => t?.terrain === 'water' || t?.terrain === 'deepWater';
      const point = (r: River, i: number): [number, number, number] => [
        r.path[3 * i] as number,
        r.path[3 * i + 1] as number,
        r.path[3 * i + 2] as number,
      ];
      const tileAt = (map: PlanetMap, p: readonly number[]) =>
        map.tiles[cellAtDirection(grid, p[0] as number, p[1] as number, p[2] as number)];

      it('are well-formed polylines on the sphere, widening and descending downstream', () => {
        for (const { map } of games) {
          expect(map.rivers.length).toBeGreaterThan(5);
          for (const r of map.rivers) {
            const n = r.width.length;
            expect(n).toBeGreaterThanOrEqual(2);
            expect(r.path).toHaveLength(3 * n);
            expect(r.elevation).toHaveLength(n);
            for (let i = 0; i < n; i++) {
              const [x, y, z] = point(r, i);
              expect(Math.abs(Math.sqrt(x * x + y * y + z * z) - 1)).toBeLessThan(1e-4);
              expect(r.width[i]).toBeGreaterThan(0);
              expect(r.width[i]).toBeLessThanOrEqual(1);
              expect(r.elevation[i]).toBeGreaterThanOrEqual(0);
              if (i === 0) continue;
              expect(r.width[i] as number).toBeGreaterThanOrEqual(r.width[i - 1] as number);
              expect(r.elevation[i] as number).toBeLessThanOrEqual(
                (r.elevation[i - 1] as number) + 1e-9,
              );
            }
          }
        }
      });

      it('end in the sea, a lake, or exactly on the river they join', () => {
        for (const { map } of games) {
          // Every point except each river's own last one.
          const points = new Set<string>();
          for (const r of map.rivers) {
            for (let i = 0; i + 1 < r.width.length; i++) points.add(point(r, i).join(','));
          }
          let mouths = 0;
          for (const r of map.rivers) {
            const last = point(r, r.width.length - 1);
            if (points.has(last.join(','))) continue;
            expect(isWater(tileAt(map, last))).toBe(true);
            expect(r.elevation[r.width.length - 1]).toBe(0);
            mouths++;
          }
          expect(mouths).toBeGreaterThan(0);
        }
      });

      it('start in the highlands', () => {
        for (const { map } of games) {
          const sources = map.rivers.map((r) => r.elevation[0] as number);
          expect(Math.max(...sources)).toBeGreaterThanOrEqual(PLANETGEN.rivers.minSourceHeight);
        }
      });

      it('mark exactly the land cells they cross, which stay land', () => {
        for (const { map } of games) {
          const crossed = new Set<number>();
          for (const r of map.rivers) {
            for (let i = 0; i + 1 < r.width.length; i++) {
              const a = point(r, i);
              const b = point(r, i + 1);
              for (let k = 0; k <= 8; k++) {
                const t = k / 8;
                const p = [0, 1, 2].map(
                  (d) => (a[d] as number) + ((b[d] as number) - (a[d] as number)) * t,
                );
                const tile = tileAt(map, p);
                if (tile && !isWater(tile)) crossed.add(tile.cell);
              }
            }
          }
          const marked = map.tiles.filter((t) => t.hasRiver);
          expect(marked.length).toBeGreaterThan(30);
          for (const t of marked) {
            expect(crossed.has(t.cell)).toBe(true);
            expect(isWater(t)).toBe(false);
          }
        }
      });

      it('stay compact', () => {
        for (const { map } of games) {
          const points = map.rivers.reduce((a, r) => a + r.width.length, 0);
          expect(points).toBeLessThan(1500);
          expect(JSON.stringify(map.rivers).length).toBeLessThan(60_000);
        }
      });
    });

    it('keeps the merged terrain mix in sane ranges', () => {
      const land = (map: PlanetMap) => TOTAL - count(map, 'water', 'deepWater');
      for (const { map } of games) {
        const share = (...ids: TerrainId[]) => count(map, ...ids) / land(map);
        expect(share('mountains', 'snow')).toBeGreaterThan(0.03);
        expect(share('mountains')).toBeLessThan(0.15);
        expect(share('hills')).toBeGreaterThan(0.08);
        expect(share('hills')).toBeLessThan(0.3);
        expect(share('plains', 'forest', 'swamp', 'sand')).toBeGreaterThan(0.45);
      }
    });

    it('produces swamps, mountains, snow and lakes on most seeds', () => {
      const has = (id: TerrainId) => games.filter(({ map }) => count(map, id) > 0).length;
      expect(has('water')).toBeGreaterThanOrEqual(SEEDS.length * 0.5);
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
