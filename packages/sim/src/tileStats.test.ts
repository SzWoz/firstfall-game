import { describe, expect, it } from 'vitest';
import { DISTRICTS } from './data/districts';
import { FEATURES } from './data/features';
import { TERRAIN_STATS } from './data/tileStats';
import { cellAtDirection, cellLatitude, type CellId } from './grid';
import { cityPos, makeTestState, neighbors, setTerrain, testGrid, tileAt } from './testing';
import {
  districtStatBonus,
  districtYield,
  emptyStats,
  tileStatSources,
  tileStats,
} from './tileStats';
import type { GameState, PlanetMap, TileStatId, TileStats } from './types';

const mapOf = (s: GameState) => s.system.planets[0]?.map as PlanetMap;
const nb = (s: GameState, at: CellId, i: number) => neighbors(s, at)[i] as CellId;
const stats = (partial: Partial<TileStats>): TileStats => ({ ...emptyStats(), ...partial });
const ruleIds = (s: GameState, at: CellId) => tileStatSources(mapOf(s), at).map((x) => x.id);

/**
 * The fixture is an all-plains sphere at elevation 0.1. A cell at mid latitude (between the
 * equatorial and polar bands) with only plains around has no situational rule at all, so its
 * stats are exactly its terrain's base stats.
 */
function setup() {
  const s = makeTestState();
  const grid = testGrid(s);
  const mid = cellAtDirection(grid, 0, 0.5, 1);
  const pole = cellAtDirection(grid, 0, 1, 0);
  return { s, map: mapOf(s), mid, pole, equator: cityPos(s) };
}

describe('tile stats', () => {
  it('uses the fixture cells the tests rely on', () => {
    const { s, mid, pole, equator } = setup();
    const grid = testGrid(s);
    expect(Math.abs(cellLatitude(grid, mid))).toBeGreaterThan(0.25);
    expect(Math.abs(cellLatitude(grid, mid))).toBeLessThan(0.65);
    expect(Math.abs(cellLatitude(grid, equator))).toBeLessThan(0.25);
    expect(Math.abs(cellLatitude(grid, pole))).toBeGreaterThan(0.65);
  });

  it('starts from the terrain base stats', () => {
    const { s, map, mid } = setup();
    expect(tileStats(map, mid)).toEqual(stats(TERRAIN_STATS.plains));
    expect(ruleIds(s, mid)).toEqual(['terrain']);
    setTerrain(s, mid, 'hills');
    expect(tileStats(map, mid)).toEqual(stats(TERRAIN_STATS.hills));
    setTerrain(s, mid, 'swamp');
    expect(tileStats(map, mid)).toEqual(stats(TERRAIN_STATS.swamp));
  });

  it('gives no stats (and no sources) to water and nests', () => {
    const { s, map, mid } = setup();
    for (const terrain of ['water', 'deepWater', 'alienNest'] as const) {
      setTerrain(s, mid, terrain);
      tileAt(s, mid).hasRiver = true;
      expect(tileStatSources(map, mid)).toEqual([]);
      expect(tileStats(map, mid)).toEqual(emptyStats());
    }
  });

  it('a river floodplain adds fertility', () => {
    const { s, map, mid } = setup();
    tileAt(s, mid).hasRiver = true;
    expect(tileStats(map, mid)).toEqual(stats({ fertility: 2 + 2, sunlight: 2 }));
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:river']);
  });

  it('a river through sand is an oasis: floodplain plus oasis fertility', () => {
    const { s, map, mid } = setup();
    setTerrain(s, mid, 'sand');
    expect(tileStats(map, mid)).toEqual(stats({ sunlight: 3 }));
    tileAt(s, mid).hasRiver = true;
    expect(tileStats(map, mid)).toEqual(stats({ fertility: 2 + 2, sunlight: 3 }));
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:river', 'rule:oasis']);
  });

  it('a water neighbor (lake or sea) adds coastal fertility, once', () => {
    const { s, map, mid } = setup();
    setTerrain(s, nb(s, mid, 0), 'water');
    expect(tileStats(map, mid).fertility).toBe(2 + 1);
    setTerrain(s, nb(s, mid, 3), 'deepWater');
    expect(tileStats(map, mid).fertility).toBe(2 + 1);
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:coast']);
  });

  it('plains sheltered by two forest neighbors get extra fertility', () => {
    const { s, map, mid } = setup();
    setTerrain(s, nb(s, mid, 0), 'forest');
    expect(tileStats(map, mid).fertility).toBe(2);
    setTerrain(s, nb(s, mid, 2), 'forest');
    expect(tileStats(map, mid).fertility).toBe(2 + 1);
    // Only plains benefit.
    setTerrain(s, mid, 'hills');
    expect(tileStats(map, mid)).toEqual(stats(TERRAIN_STATS.hills));
  });

  it('a mountain neighbor makes foothills (more minerals), but not for mountains', () => {
    const { s, map, mid } = setup();
    setTerrain(s, nb(s, mid, 1), 'mountains');
    expect(tileStats(map, mid)).toEqual(stats({ ...TERRAIN_STATS.plains, minerals: 1 }));
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:foothills']);
    setTerrain(s, mid, 'mountains');
    expect(tileStats(map, mid)).toEqual(stats(TERRAIN_STATS.mountains));
  });

  it('the equator adds sunlight, high altitude adds sunlight', () => {
    const { s, map, mid, equator } = setup();
    expect(tileStats(map, equator)).toEqual(stats({ fertility: 2, sunlight: 2 + 1 }));
    tileAt(s, mid).elevation = 0.7;
    expect(tileStats(map, mid)).toEqual(stats({ fertility: 2, sunlight: 2 + 1 }));
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:highAltitude']);
  });

  it('polar tiles lose sunlight and fertility, clamped at zero', () => {
    const { s, map, pole } = setup();
    expect(tileStats(map, pole)).toEqual(stats({ fertility: 2 - 1, sunlight: 2 - 1 }));
    // Snow has 1 sunlight, 0 fertility: 1 - 1 = 0 and 0 - 1 clamps to 0.
    setTerrain(s, pole, 'snow');
    expect(tileStats(map, pole)).toEqual(stats({ sunlight: 0, minerals: 1 }));
  });

  it('adds the feature stats on top, listed last', () => {
    const { s, map, mid } = setup();
    tileAt(s, mid).feature = 'oreDeposit';
    expect(tileStats(map, mid)).toEqual(
      stats({ ...TERRAIN_STATS.plains, minerals: FEATURES.oreDeposit.stats.minerals }),
    );
    tileAt(s, mid).feature = 'crystalField';
    tileAt(s, mid).hasRiver = true;
    expect(tileStats(map, mid)).toEqual(stats({ fertility: 4, sunlight: 2 + 2, minerals: 1 }));
    expect(ruleIds(s, mid)).toEqual(['terrain', 'rule:river', 'feature:crystalField']);
  });
});

describe('district stat yield', () => {
  /** Points of `stat` per extra resource for district `d` (its first stat yield by default). */
  const per = (d: keyof typeof DISTRICTS, stat?: TileStatId) =>
    (DISTRICTS[d].statYield.find((y) => !stat || y.stat === stat) as { per: number }).per;

  it('turns every `per` stat points into one resource, rounded down', () => {
    const { s, map, mid } = setup();
    const farmPer = per('farm');
    // Plains: fertility 2.
    expect(districtStatBonus(map, mid, 'farm')).toEqual({ food: Math.floor(2 / farmPer) });
    // Coast: fertility 3.
    setTerrain(s, nb(s, mid, 0), 'water');
    expect(districtStatBonus(map, mid, 'farm')).toEqual({ food: Math.floor(3 / farmPer) });
    // Coast and river: fertility 5.
    tileAt(s, mid).hasRiver = true;
    expect(districtStatBonus(map, mid, 'farm')).toEqual({ food: Math.floor(5 / farmPer) });
  });

  it('leaves out resources whose bonus rounds to zero', () => {
    const { s, map, mid } = setup();
    // Snow has 1 mineral point, less than `per`.
    setTerrain(s, mid, 'snow');
    expect(districtStatBonus(map, mid, 'mine')).toEqual({});
  });

  it('sums several stats feeding the same resource (habitat: sunlight + geothermal)', () => {
    const { s, map, mid } = setup();
    tileAt(s, mid).feature = 'geothermalVent';
    const sun = Math.floor(2 / per('habitat', 'sunlight'));
    const geo = Math.floor(
      (FEATURES.geothermalVent.stats.geothermal ?? 0) / per('habitat', 'geothermal'),
    );
    expect(districtStatBonus(map, mid, 'habitat')).toEqual({ energy: sun + geo });
    expect(districtYield(map, mid, 'habitat')).toEqual({
      energy: (DISTRICTS.habitat.income.energy ?? 0) + sun + geo,
    });
  });

  it('a mine on an ore deposit in the hills earns base income plus the mineral bonus', () => {
    const { s, map, mid } = setup();
    setTerrain(s, mid, 'hills');
    tileAt(s, mid).feature = 'oreDeposit';
    const minerals =
      (TERRAIN_STATS.hills.minerals ?? 0) + (FEATURES.oreDeposit.stats.minerals ?? 0);
    expect(districtYield(map, mid, 'mine')).toEqual({
      materials: (DISTRICTS.mine.income.materials ?? 0) + Math.floor(minerals / per('mine')),
    });
  });

  it('barracks get nothing from stats', () => {
    const { s, map, mid } = setup();
    tileAt(s, mid).hasRiver = true;
    tileAt(s, mid).feature = 'oreDeposit';
    expect(districtStatBonus(map, mid, 'barracks')).toEqual({});
    expect(districtYield(map, mid, 'barracks')).toEqual(DISTRICTS.barracks.income);
  });
});
