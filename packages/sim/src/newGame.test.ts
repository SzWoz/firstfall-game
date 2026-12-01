import { describe, expect, it } from 'vitest';
import { replayFromSeed } from './actions';
import { BALANCE } from './data/balance';
import { FEATURES, FEATURE_IDS } from './data/features';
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
import {
  featureBoostsDistrictOn,
  generatePlanetMap,
  nestCountFor,
  pickFrequency,
  reachableArea,
  sizeScale,
  systemRadiusFor,
} from './mapgen';
import { createNewGame } from './newGame';
import { seedFrom } from './rng';
import type { CellId } from './grid';
import type { FeatureId, PlanetMap, River, TerrainId, Tile } from './types';

const SIZES = PLANETGEN.sizes.planet.frequencies;
const gridOf = (map: PlanetMap) => getGrid(map.frequency);
const hexDistance = (map: PlanetMap, a: CellId, b: CellId) => cellDistance(gridOf(map), a, b);
const hexNeighbors = (map: PlanetMap, a: CellId) => cellNeighbors(gridOf(map), a);
/** Cell count, and area relative to the smallest planet (feature counts scale with it). */
const totalOf = (map: PlanetMap) => cellCountFor(map.frequency);
const areaOf = (map: PlanetMap) => sizeScale(map.frequency) ** 2;

describe('planet size', () => {
  it('starts at the base frequency and picks every listed size, and only those', () => {
    expect(Math.min(...SIZES)).toBe(PLANETGEN.baseFrequency);
    const rng = { rngState: seedFrom('sizes') };
    const seen = new Map<number, number>();
    for (let i = 0; i < 400; i++) {
      const f = pickFrequency(rng, 'planet');
      seen.set(f, (seen.get(f) ?? 0) + 1);
    }
    expect([...seen.keys()].sort((a, b) => a - b)).toEqual([...SIZES]);
    for (const n of seen.values()) expect(n).toBeGreaterThan(40);
  });

  it('gives bigger planets more nests and a bigger system-view radius', () => {
    expect(nestCountFor(PLANETGEN.baseFrequency)).toBe(BALANCE.nestCount);
    for (let i = 1; i < SIZES.length; i++) {
      const [a, b] = [SIZES[i - 1] as number, SIZES[i] as number];
      expect(nestCountFor(b)).toBeGreaterThanOrEqual(nestCountFor(a));
      expect(systemRadiusFor(b)).toBeGreaterThan(systemRadiusFor(a));
    }
  });
});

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
      expect(SIZES).toContain(map.frequency);
      expect(playable[0]?.radius).toBe(systemRadiusFor(map.frequency));
      expect(map.tiles).toHaveLength(totalOf(map));
      map.tiles.forEach((t, i) => expect(t.cell).toBe(i));
      const city = s.cities[0];
      expect(city).toBeDefined();
      if (!city) return;
      expect(map.tiles[city.pos]?.ownerCityId).toBe(city.id);
      const nests = map.tiles.filter((t: Tile) => t.terrain === 'alienNest');
      expect(nests.length).toBe(nestCountFor(map.frequency));
      const reach = reachableArea(map, city.pos);
      for (const n of nests) {
        expect(hexDistance(map, n.cell, city.pos)).toBeGreaterThanOrEqual(
          BALANCE.minNestDistanceFromCity,
        );
        // Some land neighbor of each nest is reachable from the city.
        expect(hexNeighbors(map, n.cell).some((c) => reach.has(c))).toBe(true);
      }
      expect(JSON.parse(JSON.stringify(s))).toEqual(s);
    },
  );

  describe('earth-like planet generation', () => {
    // Every size, generated directly at that size; more seeds of the smallest (fastest) one.
    const SEEDS = SIZES.flatMap((f, k) =>
      Array.from({ length: k === 0 ? 10 : 6 }, (_, i) => ({ f, seed: `seed-${f}-${i}` })),
    );
    const generate = (f: number, seed: string) =>
      generatePlanetMap({ rngState: seedFrom(seed) }, f);
    const TERRAIN_IDS = new Set(Object.keys(TERRAIN));
    const games = SEEDS.map(({ f, seed }) => ({ f, seed, ...generate(f, seed) }));
    const count = (map: PlanetMap, ...ids: TerrainId[]) =>
      map.tiles.filter((t) => ids.includes(t.terrain)).length;

    it('only uses known terrain ids', () => {
      for (const { map } of games) {
        for (const t of map.tiles) expect(TERRAIN_IDS.has(t.terrain)).toBe(true);
      }
    });

    it('produces a mix of ocean, land and relief on every seed', () => {
      for (const { map } of games) {
        const total = totalOf(map);
        const a = areaOf(map);
        const water = count(map, 'water', 'deepWater');
        expect(water / total).toBeGreaterThan(0.45);
        expect(water / total).toBeLessThan(0.7);
        expect(count(map, 'deepWater')).toBeGreaterThan(total * 0.4);
        expect(count(map, 'plains')).toBeGreaterThan(100 * a);
        expect(count(map, 'forest')).toBeGreaterThan(50 * a);
        expect(count(map, 'hills')).toBeGreaterThan(30 * a);
        expect(count(map, 'mountains', 'snow')).toBeGreaterThan(30 * a);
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
        const linked = high.filter((t) =>
          hexNeighbors(map, t.cell).some((n) => isHigh(map.tiles[n])),
        );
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
        map.tiles[cellAtDirection(gridOf(map), p[0] as number, p[1] as number, p[2] as number)];

      it('are well-formed polylines on the sphere, widening and descending downstream', () => {
        for (const { map } of games) {
          expect(map.rivers.length).toBeGreaterThanOrEqual(3 * areaOf(map));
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
        // Only the big river of a wet plain may rise in the lowlands.
        let high = 0;
        for (const { map } of games) {
          const sources = map.rivers.map((r) => r.elevation[0] as number);
          expect(Math.max(...sources)).toBeGreaterThan(0.08);
          if (Math.max(...sources) >= PLANETGEN.rivers.minSourceHeight) high++;
        }
        expect(high / games.length).toBeGreaterThan(0.8);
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
          expect(marked.length).toBeGreaterThan(30 * areaOf(map));
          // River density per land cell stays similar on every size.
          const land = totalOf(map) - count(map, 'water', 'deepWater');
          expect(marked.length / land).toBeGreaterThan(0.03);
          expect(marked.length / land).toBeLessThan(0.15);
          for (const t of marked) {
            expect(crossed.has(t.cell)).toBe(true);
            expect(isWater(t)).toBe(false);
          }
        }
      });

      it('stay compact', () => {
        for (const { map } of games) {
          const a = areaOf(map);
          const points = map.rivers.reduce((sum, r) => sum + r.width.length, 0);
          expect(points).toBeLessThan(600 * a);
          expect(JSON.stringify(map.rivers).length).toBeLessThan(25_000 * a);
        }
      });

      const lengthOf = (r: River) => {
        let len = 0;
        for (let i = 0; i + 1 < r.width.length; i++) len += dist(point(r, i), point(r, i + 1));
        return len;
      };
      const dist = (a: readonly number[], b: readonly number[]) =>
        Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

      it('are a few major systems with some tributaries, not a dense web', () => {
        let tributaries = 0;
        for (const { map } of games) {
          // Unit-sphere lengths shrink with 1 / s for the same length in cells.
          const s = sizeScale(map.frequency);
          const a = areaOf(map);
          expect(map.rivers.length).toBeLessThanOrEqual(16 * a);
          // Total length in smallest-planet units, per smallest-planet area.
          const total = (map.rivers.reduce((sum, r) => sum + lengthOf(r), 0) * s) / a;
          expect(total).toBeGreaterThan(2);
          expect(total).toBeLessThan(8);
          // No stubs: every river is at least a couple of cells long.
          for (const r of map.rivers) expect(lengthOf(r) * s).toBeGreaterThan(0.05);
          const points = new Set<string>();
          for (const r of map.rivers)
            for (let i = 0; i + 1 < r.width.length; i++) points.add(point(r, i).join(','));
          tributaries += map.rivers.filter((r) =>
            points.has(point(r, r.width.length - 1).join(',')),
          ).length;
        }
        expect(tributaries / games.length).toBeGreaterThan(1);
      });

      it('wander: long rivers are clearly longer than the straight line between their ends', () => {
        let sum = 0;
        let count = 0;
        for (const { map } of games) {
          for (const r of map.rivers) {
            const len = lengthOf(r);
            if (len * sizeScale(map.frequency) < 0.15) continue;
            sum += len / dist(point(r, 0), point(r, r.width.length - 1));
            count++;
          }
        }
        expect(count).toBeGreaterThan(games.length * 3);
        expect(sum / count).toBeGreaterThan(1.2);
      });

      it('never cross each other or themselves', () => {
        // Segments are short, so test intersections in the tangent plane at the first point.
        const flat = (p: readonly number[], c: readonly number[], e1: number[], e2: number[]) => {
          const d = p[0]! * c[0]! + p[1]! * c[1]! + p[2]! * c[2]!;
          const q = [p[0]! / d, p[1]! / d, p[2]! / d];
          return [
            q[0]! * e1[0]! + q[1]! * e1[1]! + q[2]! * e1[2]!,
            q[0]! * e2[0]! + q[1]! * e2[1]! + q[2]! * e2[2]!,
          ];
        };
        const side = (a: number[], b: number[], c: number[]) =>
          Math.sign((b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!));
        for (const { map } of [...games.slice(0, 4), ...games.slice(-4)]) {
          const segs: { a: number[]; b: number[]; r: number; i: number }[] = [];
          map.rivers.forEach((r, ri) => {
            for (let i = 0; i + 1 < r.width.length; i++)
              segs.push({ a: point(r, i), b: point(r, i + 1), r: ri, i });
          });
          let crossings = 0;
          for (let u = 0; u < segs.length; u++) {
            for (let v = u + 1; v < segs.length; v++) {
              const S = segs[u]!;
              const T = segs[v]!;
              if (S.r === T.r && Math.abs(S.i - T.i) < 2) continue;
              if (dist(S.a, T.a) > 0.1) continue;
              const shared = [S.a, S.b].some((p) => [T.a, T.b].some((q) => dist(p, q) === 0));
              if (shared) continue;
              const c = S.a;
              const t = Math.abs(c[1]!) < 0.9 ? [0, 1, 0] : [1, 0, 0];
              const x = [
                t[1]! * c[2]! - t[2]! * c[1]!,
                t[2]! * c[0]! - t[0]! * c[2]!,
                t[0]! * c[1]! - t[1]! * c[0]!,
              ];
              const l = Math.hypot(x[0]!, x[1]!, x[2]!);
              const e1 = x.map((k) => k / l);
              const e2 = [
                c[1]! * e1[2]! - c[2]! * e1[1]!,
                c[2]! * e1[0]! - c[0]! * e1[2]!,
                c[0]! * e1[1]! - c[1]! * e1[0]!,
              ];
              const [p1, p2, p3, p4] = [S.a, S.b, T.a, T.b].map((p) => flat(p, c, e1, e2)) as [
                number[],
                number[],
                number[],
                number[],
              ];
              if (
                side(p1, p2, p3) * side(p1, p2, p4) < 0 &&
                side(p3, p4, p1) * side(p3, p4, p2) < 0
              )
                crossings++;
            }
          }
          expect(crossings).toBe(0);
        }
      });
    });

    it('keeps the merged terrain mix in sane ranges', () => {
      const land = (map: PlanetMap) => totalOf(map) - count(map, 'water', 'deepWater');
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
          for (const n of hexNeighbors(map, t.cell)) {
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
        for (const n of hexNeighbors(map, start)) {
          expect(TERRAIN[map.tiles[n]?.terrain ?? 'water'].moveCost).not.toBeNull();
        }
        const around = cellsInRange(gridOf(map), start, 3).map((h) => map.tiles[h]?.terrain);
        expect(around.some((t) => t === 'hills' || t === 'mountains')).toBe(true);
        expect(reachableArea(map, start).size).toBeGreaterThanOrEqual(
          totalOf(map) * PLANETGEN.minStartReach,
        );
      }
    });

    it('places every nest far from the city and reachable by land', () => {
      for (const { map, start } of games) {
        const nests = map.tiles.filter((t) => t.terrain === 'alienNest');
        expect(nests).toHaveLength(nestCountFor(map.frequency));
        const reach = reachableArea(map, start);
        for (const n of nests) {
          expect(hexDistance(map, n.cell, start)).toBeGreaterThanOrEqual(
            BALANCE.minNestDistanceFromCity,
          );
          expect(hexNeighbors(map, n.cell).some((h) => reach.has(h))).toBe(true);
        }
      }
    });

    describe('resource features', () => {
      const withFeature = (map: PlanetMap, id?: FeatureId) =>
        map.tiles.filter((t) => (id ? t.feature === id : t.feature !== undefined));

      it('lists every feature in the placement order exactly once', () => {
        expect([...PLANETGEN.features.order].sort()).toEqual([...FEATURE_IDS].sort());
      });

      it('appear on every planet, and every feature appears on every planet', () => {
        for (const { map } of games) {
          for (const id of FEATURE_IDS) expect(withFeature(map, id).length).toBeGreaterThan(0);
        }
      });

      it('only sit on their allowed land terrain, never on nests, water or the start', () => {
        for (const { map, start } of games) {
          expect(map.tiles[start]?.feature).toBeUndefined();
          for (const t of withFeature(map)) {
            const def = FEATURES[t.feature as FeatureId];
            expect(def.terrain).toContain(t.terrain);
            expect(t.terrain).not.toBe('alienNest');
            expect(t.nest).toBeUndefined();
            expect(['water', 'deepWater']).not.toContain(t.terrain);
          }
        }
      });

      it('cover roughly their density share of eligible cells', () => {
        for (const { map, start } of games) {
          for (const id of FEATURE_IDS) {
            const def = FEATURES[id];
            const eligible = map.tiles.filter(
              (t) => t.cell !== start && def.terrain.includes(t.terrain),
            ).length;
            const share = withFeature(map, id).length / eligible;
            // Earlier features may take contested cells; the start guarantee may add one.
            expect(share).toBeGreaterThan(def.density * 0.6);
            expect(share).toBeLessThan(def.density * 1.3);
          }
        }
      });

      it('form clusters: most features touch another feature of the same kind', () => {
        for (const { map } of games) {
          const all = withFeature(map);
          const linked = all.filter((t) =>
            hexNeighbors(map, t.cell).some((n) => map.tiles[n]?.feature === t.feature),
          );
          // Scattered independently at these densities, only ~20% would.
          expect(linked.length / all.length).toBeGreaterThan(0.4);
        }
      });

      it('lean towards their typical terrain (ore in the ranges, crystals in deserts)', () => {
        for (const { map } of games) {
          const ore = withFeature(map, 'oreDeposit');
          const upland = ore.filter((t) => t.terrain === 'hills' || t.terrain === 'mountains');
          expect(upland.length / ore.length).toBeGreaterThan(0.6);
          const crystals = withFeature(map, 'crystalField');
          const desert = crystals.filter((t) => t.terrain === 'sand');
          expect(desert.length / crystals.length).toBeGreaterThan(0.5);
        }
      });

      it('put a feature that boosts a buildable district near the start', () => {
        for (const { map, start } of games) {
          const near = cellsInRange(gridOf(map), start, PLANETGEN.features.startRadius)
            .map((c) => map.tiles[c] as Tile)
            .filter((t) => t.feature && featureBoostsDistrictOn(t.feature, t.terrain));
          expect(near.length).toBeGreaterThan(0);
        }
      });

      it('survive into a new game and replay from the seed', () => {
        const s = createNewGame('features');
        const map = s.system.planets.find((p) => p.playable)?.map as PlanetMap;
        expect(withFeature(map).length).toBeGreaterThan(0);
        const ends = Array.from({ length: 3 }, () => ({ type: 'endTurn' as const }));
        const a = replayFromSeed('features', ends);
        expect(a.ok).toBe(true);
        expect(JSON.stringify(replayFromSeed('features', ends).state)).toBe(
          JSON.stringify(a.state),
        );
        const replayed = a.state.system.planets.find((p) => p.playable)?.map as PlanetMap;
        expect(replayed.tiles.map((t) => t.feature)).toEqual(map.tiles.map((t) => t.feature));
      });
    });

    it('is deterministic per seed and size', () => {
      for (const f of SIZES) {
        const g = games.find((x) => x.f === f) as (typeof games)[number];
        expect(g.map.frequency).toBe(f);
        expect(g.map.tiles).toHaveLength(cellCountFor(f));
        expect(JSON.stringify(generate(f, g.seed))).toBe(
          JSON.stringify({ map: g.map, start: g.start }),
        );
      }
    });
  });
});
