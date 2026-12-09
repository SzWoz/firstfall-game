/** Procedural generation of the star system and planet surfaces. Fully seeded. */
import { BALANCE } from './data/balance';
import { DISTRICTS } from './data/districts';
import { FEATURES } from './data/features';
import { PLANETGEN } from './data/planetgen';
import {
  cellAtDirection,
  cellCenter,
  cellCorners,
  cellDistance,
  cellsInRange,
  getGrid,
  type CellId,
  type SphereGrid,
  type Vec3,
} from './grid';
import { makeFractalNoise, makeRidgedNoise } from './noise';
import { isPassable } from './queries';
import { traceRivers } from './rivers';
import { random, randomInt, randomPick, shuffled, type RngHolder } from './rng';
import type {
  FeatureId,
  Planet,
  PlanetKind,
  PlanetMap,
  StarSystem,
  TerrainId,
  Tile,
} from './types';

const SYLLABLES = [
  'ka',
  'ri',
  'on',
  'te',
  'va',
  'lus',
  'mar',
  'is',
  'do',
  'xen',
  'or',
  'phi',
  'tur',
  'nae',
  'sol',
];

function makeName(rng: RngHolder): string {
  const n = randomInt(rng, 2, 3);
  let s = '';
  for (let i = 0; i < n; i++) s += randomPick(rng, SYLLABLES);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const KIND_COLORS: Record<PlanetKind, string[]> = {
  lava: ['#c2410c', '#b91c1c'],
  rocky: ['#a16207', '#78716c', '#9a3412'],
  gas: ['#d97706', '#0891b2', '#a78bfa'],
  ice: ['#bae6fd', '#e0f2fe'],
};

export function generateStarSystem(rng: RngHolder): { system: StarSystem; startPlanetId: string } {
  const count = randomInt(rng, 4, 6);
  const startIndex = randomInt(rng, 1, 2);
  const planets: Planet[] = [];
  for (let i = 0; i < count; i++) {
    const kind: PlanetKind =
      i === startIndex
        ? 'rocky'
        : i === 0
          ? 'lava'
          : i < count - 2
            ? randomPick(rng, ['rocky', 'lava'] as const)
            : randomPick(rng, ['gas', 'ice'] as const);
    const orbitRadius = 6 + i * 4 + random(rng) * 1.5;
    planets.push({
      id: `planet-${i}`,
      name: makeName(rng),
      kind,
      orbitRadius,
      orbitSpeed: 0.6 / Math.sqrt(orbitRadius),
      orbitPhase: random(rng) * Math.PI * 2,
      radius: kind === 'gas' ? 1.2 + random(rng) * 0.4 : 0.5 + random(rng) * 0.3,
      color: i === startIndex ? '#6b8f47' : randomPick(rng, KIND_COLORS[kind]),
      playable: i === startIndex,
    });
  }
  const start = planets[startIndex] as Planet;
  return {
    system: { starName: makeName(rng), starColor: '#ffd27a', planets },
    startPlanetId: start.id,
  };
}

function percentile(values: ArrayLike<number>, p: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const isWaterId = (t: TerrainId) => t === 'water' || t === 'deepWater';
const FLAT_BIOMES: readonly TerrainId[] = ['plains', 'forest', 'swamp', 'sand'];
/** Stored numbers are rounded so the state stays compact. */
const round3 = (v: number) => Math.round(v * 1000) / 1000;

function randomSeed(rng: RngHolder): number {
  return Math.floor(random(rng) * 4294967296) >>> 0;
}

function randomDirection(rng: RngHolder): [number, number, number] {
  for (;;) {
    const x = random(rng) * 2 - 1;
    const y = random(rng) * 2 - 1;
    const z = random(rng) * 2 - 1;
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len > 0.1 && len <= 1) return [x / len, y / len, z / len];
  }
}

/** Kinds of bodies with a surface map; each has its own size range in `PLANETGEN.sizes`. */
export type BodySizeKind = keyof typeof PLANETGEN.sizes;

/** Picks a body's grid frequency (its size) from the weighted sizes of its kind. */
export function pickFrequency(rng: RngHolder, kind: BodySizeKind = 'planet'): number {
  const { frequencies, weights } = PLANETGEN.sizes[kind];
  const total = weights.reduce((a, w) => a + w, 0);
  let r = random(rng) * total;
  for (let i = 0; i < frequencies.length; i++) {
    r -= weights[i] as number;
    if (r < 0) return frequencies[i] as number;
  }
  return frequencies[frequencies.length - 1] as number;
}

/** Linear size of a map relative to the smallest planet: frequency / PLANETGEN.baseFrequency. */
export const sizeScale = (frequency: number) => frequency / PLANETGEN.baseFrequency;

/** Nests on a map of this frequency: more on bigger planets. */
export const nestCountFor = (frequency: number) =>
  Math.max(1, Math.round(BALANCE.nestCount * sizeScale(frequency)));

/** Radius of a playable planet in the system view. */
export const systemRadiusFor = (frequency: number) => PLANETGEN.systemRadius * sizeScale(frequency);

const randomIn = (rng: RngHolder, [lo, hi]: readonly [number, number]) =>
  lo + random(rng) * (hi - lo);
const countIn = (rng: RngHolder, c: number | readonly [number, number]) =>
  typeof c === 'number' ? c : randomInt(rng, c[0], c[1]);

/** A spherical cap: center direction and radius as a chord length on the unit sphere. */
interface Cap {
  c: readonly [number, number, number];
  r: number;
}

/** Continent caps; `scale` is the map's linear size (sizeScale). */
function makeContinents(rng: RngHolder, scale: number): Cap[] {
  const caps: Cap[] = [];
  for (const kind of [
    PLANETGEN.continents.main,
    PLANETGEN.continents.secondary,
    PLANETGEN.continents.islands,
  ]) {
    const k = scale ** kind.countScale;
    const count: readonly [number, number] =
      typeof kind.count === 'number' ? [kind.count, kind.count] : kind.count;
    const n = countIn(rng, [Math.round(count[0] * k), Math.round(count[1] * k)]);
    const shrink = scale ** -kind.radiusScale;
    for (let i = 0; i < n; i++)
      caps.push({ c: randomDirection(rng), r: randomIn(rng, kind.radius) * shrink });
  }
  return caps;
}

function continentMask(caps: readonly Cap[], x: number, y: number, z: number): number {
  let m = 0;
  for (const { c, r } of caps) {
    const dx = x - c[0];
    const dy = y - c[1];
    const dz = z - c[2];
    m = Math.max(m, 1 - Math.sqrt(dx * dx + dy * dy + dz * dz) / r);
  }
  return clamp01(m);
}

type Relief = 'low' | 'hill' | 'mountain';

interface Cell {
  id: CellId;
  x: number;
  y: number;
  z: number;
  /** This cell's samples are [s0, s1) in the sample arrays. */
  s0: number;
  s1: number;
  /** Share of the cell's samples below sea level. */
  waterFrac: number;
  /** Means over the cell's land samples: height above sea in [0, 1], temperature, moisture. */
  land: number;
  temp: number;
  moist: number;
  /** Mean depth below sea in [0, 1] over all samples (land samples count as 0). */
  depth: number;
  /** Merged relief class, and the mean relative height within it in [0, 1]. */
  relief: Relief;
  rel: number;
  terrain: TerrainId;
}

/** Multi-source BFS distance (in cells) from every cell matching `isSource`. */
function distanceFrom(grid: SphereGrid, cells: Cell[], isSource: (c: Cell) => boolean): number[] {
  const dist = new Array<number>(cells.length).fill(-1);
  const queue: CellId[] = [];
  for (const c of cells) {
    if (!isSource(c)) continue;
    dist[c.id] = 0;
    queue.push(c.id);
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i] as CellId;
    for (const n of grid.neighbors[cur] as CellId[]) {
      if ((dist[n] as number) >= 0) continue;
      dist[n] = (dist[cur] as number) + 1;
      queue.push(n);
    }
  }
  return dist.map((d) => (d < 0 ? 99 : d));
}

/** Connected groups of cells matching `inGroup`, in order of their lowest id. */
function components(grid: SphereGrid, cells: Cell[], inGroup: (c: Cell) => boolean): Cell[][] {
  const seen = new Set<CellId>();
  const out: Cell[][] = [];
  for (const start of cells) {
    if (!inGroup(start) || seen.has(start.id)) continue;
    const group = [start];
    seen.add(start.id);
    for (let i = 0; i < group.length; i++) {
      for (const n of grid.neighbors[(group[i] as Cell).id] as CellId[]) {
        const nc = cells[n] as Cell;
        if (seen.has(n) || !inGroup(nc)) continue;
        seen.add(n);
        group.push(nc);
      }
    }
    out.push(group);
  }
  return out;
}

const smooth01 = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};

/** Point `reach` of the way from `a` towards `b`, back on the unit sphere. */
function towards(a: Vec3, b: Vec3, reach: number): Vec3 {
  const x = a[0] + (b[0] - a[0]) * reach;
  const y = a[1] + (b[1] - a[1]) * reach;
  const z = a[2] + (b[2] - a[2]) * reach;
  const len = Math.sqrt(x * x + y * y + z * z);
  return [x / len, y / len, z / len];
}

/**
 * Earth-like terrain on the sphere. A continuous field (continent caps + domain-warped fractal
 * noise for elevation, ridged multifractal noise for mountain ranges, latitude and altitude for
 * temperature, noise and distance to water for moisture) is sampled at several points inside
 * every cell. Each sample is classified with percentile thresholds (water/land, mountain/hill/
 * lowland, biome) and the samples are merged into the cell's single terrain by area-share rules
 * (`PLANETGEN.subcell`). Rivers are polylines traced over the continuous field (rivers.ts).
 */
function generateTerrain(rng: RngHolder, frequency: number): PlanetMap {
  const grid = getGrid(frequency);
  // Bigger planets: features keep their size in cells (see PLANETGEN.baseFrequency).
  const s = sizeScale(frequency);
  const sc = s ** PLANETGEN.continentScale;
  const caps = makeContinents(rng, s);
  const seeds = Array.from({ length: 9 }, () => randomSeed(rng));
  const elevNoise = makeFractalNoise(seeds[0] as number, { frequency: 1.4 * sc, octaves: 6 });
  const warpX = makeFractalNoise(seeds[1] as number, { frequency: 1.1 * s, octaves: 3 });
  const warpY = makeFractalNoise(seeds[2] as number, { frequency: 1.1 * s, octaves: 3 });
  const warpZ = makeFractalNoise(seeds[3] as number, { frequency: 1.1 * s, octaves: 3 });
  const ridgeNoise = makeRidgedNoise(seeds[4] as number, {
    frequency: PLANETGEN.ridgeFrequency * s,
    octaves: PLANETGEN.ridgeOctaves,
  });
  const moistNoise = makeFractalNoise(seeds[5] as number, { frequency: 1.3 * s, octaves: 4 });
  const tempNoise = makeFractalNoise(seeds[6] as number, { frequency: 1.2 * s, octaves: 2 });
  const beachNoise = makeFractalNoise(seeds[7] as number, { frequency: 4 * s, octaves: 1 });
  const riverSeed = seeds[8] as number;
  const detailSeed = randomSeed(rng);

  /** Raw elevation and ridge value of the continuous field at a unit-sphere point. */
  const fieldAt = (x: number, y: number, z: number): [elev: number, ridge: number] => {
    const w = PLANETGEN.warp / s;
    let wx = x + w * warpX(x, y, z);
    let wy = y + w * warpY(x, y, z);
    let wz = z + w * warpZ(x, y, z);
    const len = Math.sqrt(wx * wx + wy * wy + wz * wz);
    wx /= len;
    wy /= len;
    wz /= len;
    const cw = PLANETGEN.continentWeight;
    const elev = cw * continentMask(caps, wx, wy, wz) + (1 - cw) * (0.5 + 0.5 * elevNoise(x, y, z));
    // Ranges follow the warped ridge lines, so they bend with the coastlines.
    return [elev, ridgeNoise(wx, wy, wz)];
  };

  // Samples: the center plus points part-way towards every corner and every edge midpoint.
  const S = PLANETGEN.subcell;
  const sx: number[] = [];
  const sy: number[] = [];
  const sz: number[] = [];
  const cells: Cell[] = [];
  const addSample = (p: Vec3) => {
    sx.push(p[0]);
    sy.push(p[1]);
    sz.push(p[2]);
  };
  for (let id = 0; id < grid.cellCount; id++) {
    const center = cellCenter(grid, id);
    const corners = cellCorners(grid, id);
    const s0 = sx.length;
    addSample(center);
    for (const k of corners) addSample(towards(center, k, S.reach));
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % corners.length] as Vec3;
      const mid: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      addSample(towards(center, mid, S.reach));
    });
    cells.push({
      id,
      x: center[0],
      y: center[1],
      z: center[2],
      s0,
      s1: sx.length,
      waterFrac: 0,
      land: 0,
      temp: 0,
      moist: 0,
      depth: 0,
      relief: 'low',
      rel: 0,
      terrain: 'plains',
    });
  }
  const count = sx.length;
  const elev = new Float64Array(count);
  const ridge = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const [e, r] = fieldAt(sx[i] as number, sy[i] as number, sz[i] as number);
    elev[i] = e;
    ridge[i] = r;
  }

  // Sea level by sample area; a cell is water when enough of it is below sea level.
  const seaLevel = percentile(elev, PLANETGEN.waterShare);
  let maxElev = -Infinity;
  let minElev = Infinity;
  for (const e of elev) {
    maxElev = Math.max(maxElev, e);
    minElev = Math.min(minElev, e);
  }
  const landOf = (e: number) => Math.max(0, (e - seaLevel) / Math.max(1e-6, maxElev - seaLevel));
  const depthOf = (e: number) => Math.max(0, (seaLevel - e) / Math.max(1e-6, seaLevel - minElev));
  const wet = (i: number) => (elev[i] as number) < seaLevel;
  const sampleLand = new Float64Array(count);
  for (let i = 0; i < count; i++) sampleLand[i] = landOf(elev[i] as number);
  for (const c of cells) {
    let w = 0;
    let depth = 0;
    for (let i = c.s0; i < c.s1; i++) {
      if (!wet(i)) continue;
      w++;
      depth += depthOf(elev[i] as number);
    }
    c.waterFrac = w / (c.s1 - c.s0);
    c.depth = depth / (c.s1 - c.s0);
    if (c.waterFrac >= S.waterCover) c.terrain = 'deepWater';
  }
  const land = cells.filter((c) => c.terrain !== 'deepWater');
  /** The land samples of a land cell (all of them if, unusually, none is above sea level). */
  const landSamples = (c: Cell): number[] => {
    const out: number[] = [];
    for (let i = c.s0; i < c.s1; i++) if (!wet(i)) out.push(i);
    if (out.length === 0) for (let i = c.s0; i < c.s1; i++) out.push(i);
    return out;
  };
  const cellSamples = new Map<CellId, number[]>();
  for (const c of land) cellSamples.set(c.id, landSamples(c));
  const samplesOf = (c: Cell) => cellSamples.get(c.id) as number[];
  const mean = (ids: readonly number[], f: (i: number) => number) =>
    ids.reduce((a, i) => a + f(i), 0) / Math.max(1, ids.length);
  for (const c of land) c.land = mean(samplesOf(c), (i) => sampleLand[i] as number);

  // Mountain ranges: ridge crests weighted by altitude; never right at the shore.
  const rw = PLANETGEN.ridgeWeight;
  const scoreOf = (landH: number, r: number) =>
    landH < 0.06 ? 0 : (1 - rw) * landH + rw * r ** PLANETGEN.ridgeSharpness;
  const score = new Float64Array(count);
  for (let i = 0; i < count; i++) score[i] = scoreOf(sampleLand[i] as number, ridge[i] as number);
  const scores = land.flatMap((c) => samplesOf(c).map((i) => score[i] as number));
  const mountainLevel = percentile(scores, 1 - PLANETGEN.mountainShare);
  const hillLevel = percentile(scores, 1 - PLANETGEN.mountainShare - PLANETGEN.hillShare);
  const footLevel = hillLevel * 0.85;
  const maxScore = scores.reduce((a, b) => Math.max(a, b), 0);
  const relTo = (s: number, lo: number) => clamp01((s - lo) / Math.max(1e-6, maxScore - lo));
  const footShare = new Map<CellId, number>();
  for (const c of land) {
    const ids = samplesOf(c);
    const mountainIds = ids.filter((i) => (score[i] as number) >= mountainLevel);
    const uplandIds = ids.filter((i) => (score[i] as number) >= hillLevel);
    const m = mountainIds.length / ids.length;
    const u = uplandIds.length / ids.length;
    footShare.set(c.id, ids.filter((i) => (score[i] as number) >= footLevel).length / ids.length);
    if (m >= S.mountainCover) {
      c.relief = 'mountain';
      c.terrain = 'mountains';
      c.rel = mean(mountainIds, (i) => relTo(score[i] as number, mountainLevel));
    } else if (u >= S.hillCover || m >= S.mixedMountainCover) {
      c.relief = 'hill';
      c.terrain = 'hills';
      c.rel = mean(uplandIds, (i) => relTo(score[i] as number, hillLevel));
    }
  }
  // Foothills: low ground rising towards a range.
  for (const c of land) {
    if (c.relief !== 'low' || (footShare.get(c.id) as number) < S.foothillCover) continue;
    const nearMountain = (grid.neighbors[c.id] as CellId[]).some(
      (n) => (cells[n] as Cell).relief === 'mountain',
    );
    if (!nearMountain) continue;
    c.relief = 'hill';
    c.terrain = 'hills';
  }

  // Temperature: warm equator, cold poles, colder with altitude, a little regional noise.
  const temp = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const x = sx[i] as number;
    const y = sy[i] as number;
    const z = sz[i] as number;
    temp[i] = 1 - y * y - 0.3 * (sampleLand[i] as number) + 0.1 * tempNoise(x, y, z);
  }
  for (const c of land) c.temp = mean(samplesOf(c), (i) => temp[i] as number);

  // Moisture: regional noise plus proximity to water (water slivers in a cell count a little).
  const waterDist = distanceFrom(grid, cells, (c) => isWaterId(c.terrain));
  const moistAt = new Float64Array(count);
  for (const c of land) {
    const d = (waterDist[c.id] as number) - c.waterFrac;
    for (const i of samplesOf(c)) {
      const n = moistNoise(sx[i] as number, sy[i] as number, sz[i] as number);
      moistAt[i] = 0.65 * (0.5 + 0.5 * n) + 0.35 * clamp01(1 - (d - 1) / 6);
    }
    c.moist = mean(samplesOf(c), (i) => moistAt[i] as number);
  }

  // Lowland biomes: classify every lowland sample by moisture, then the cell takes the biome
  // covering most of it.
  const lowland = land.filter((c) => c.terrain === 'plains');
  const lowSamples = lowland.flatMap((c) => samplesOf(c));
  const moist = lowSamples.map((i) => moistAt[i] as number);
  const forestLevel = percentile(moist, 1 - PLANETGEN.forestShare - PLANETGEN.swampShare);
  const swampLevel = percentile(moist, 1 - PLANETGEN.swampShare);
  const desertLevel = percentile(moist, PLANETGEN.desertShare);
  const biomeOf = (i: number): TerrainId => {
    const m = moistAt[i] as number;
    if (m >= swampLevel && (sampleLand[i] as number) < 0.35 && (temp[i] as number) > 0.4)
      return 'swamp';
    if (m >= forestLevel) return 'forest';
    if (m <= desertLevel && (temp[i] as number) > 0.6) return 'sand';
    return 'plains';
  };
  for (const c of lowland) {
    const votes = new Map<TerrainId, number>();
    for (const i of samplesOf(c)) {
      const b = biomeOf(i);
      votes.set(b, (votes.get(b) ?? 0) + 1);
    }
    let best: TerrainId = 'plains';
    for (const t of FLAT_BIOMES) if ((votes.get(t) ?? 0) > (votes.get(best) ?? 0)) best = t;
    c.terrain = best;
  }

  // Smooth lowland biomes: a cell surrounded mostly by another flat biome joins it.
  for (let pass = 0; pass < 2; pass++) {
    const next = new Map<CellId, TerrainId>();
    for (const c of lowland) {
      const counts = new Map<TerrainId, number>();
      for (const n of grid.neighbors[c.id] as CellId[]) {
        const t = (cells[n] as Cell).terrain;
        if (FLAT_BIOMES.includes(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
      const own = counts.get(c.terrain) ?? 0;
      for (const t of FLAT_BIOMES) {
        if (t !== c.terrain && (counts.get(t) ?? 0) >= 4 && own <= 1) next.set(c.id, t);
      }
    }
    for (const [id, t] of next) (cells[id] as Cell).terrain = t;
  }

  // Beaches: stretches of low, warm coast.
  for (const c of land) {
    if (c.terrain !== 'plains' && c.terrain !== 'forest') continue;
    if (waterDist[c.id] !== 1 || c.land > 0.15 || c.temp < 0.35) continue;
    if (beachNoise(c.x, c.y, c.z) > 0.1) c.terrain = 'sand';
  }

  // Cold: polar caps (most of the cell is polar) and snowy peaks.
  for (const c of land) {
    const ids = samplesOf(c);
    const polar = ids.filter((i) => (temp[i] as number) < PLANETGEN.polarTemp).length;
    if (polar / ids.length >= 0.5) c.terrain = 'snow';
    else if (c.terrain === 'mountains' && c.temp < PLANETGEN.snowPeakTemp) c.terrain = 'snow';
  }

  // Small enclosed water bodies are lakes (shallow); the rest are oceans and seas (deep).
  for (const body of components(grid, cells, (c) => isWaterId(c.terrain))) {
    if (body.length > PLANETGEN.maxLakeSize) continue;
    for (const c of body) c.terrain = 'water';
  }

  // Surface height per cell from its samples: sea floor below 0 (by mean depth), lowland
  // 0.01..0.19 (by mean height, water slivers pull coasts down), hills 0.2..0.4 and mountains
  // 0.45..1 by how high their upland / mountain samples score within the range.
  const height = cells.map((c) => {
    if (isWaterId(c.terrain)) return -Math.max(0.04, c.depth);
    let base = 0;
    for (let i = c.s0; i < c.s1; i++) if (!wet(i)) base += 0.02 + 0.16 * (sampleLand[i] as number);
    const h = Math.min(0.19, Math.max(0.01, base / (c.s1 - c.s0)));
    if (c.relief === 'hill') return Math.max(h, 0.2 + 0.2 * c.rel);
    if (c.relief === 'mountain') return Math.min(1, 0.45 + 0.55 * c.rel);
    return h;
  });

  // Rivers over the continuous surface: the same height bands as the cells, but smooth.
  const { rivers, cells: riverCells } = traceRivers({
    grid,
    scale: s,
    seed: riverSeed,
    isWater: (id) => isWaterId((cells[id] as Cell).terrain),
    rain: (id) => 0.4 + (cells[id] as Cell).moist,
    height: (x, y, z) => {
      const [e, r] = fieldAt(x, y, z);
      const l = landOf(e);
      const s = scoreOf(l, r);
      return (
        0.02 +
        0.16 * l +
        0.25 * smooth01((s - footLevel) / Math.max(1e-6, mountainLevel - footLevel)) +
        0.55 * smooth01((s - mountainLevel) / Math.max(1e-6, maxScore - mountainLevel))
      );
    },
  });
  const hasRiver = new Set(riverCells);

  const tiles: Tile[] = cells.map((c) => {
    const tile: Tile = {
      cell: c.id,
      terrain: c.terrain,
      elevation: round3(height[c.id] as number),
    };
    if (hasRiver.has(c.id)) tile.hasRiver = true;
    return tile;
  });
  return { frequency, detailSeed, tiles, rivers };
}

/** Cells reachable from `from` over passable terrain. */
export function reachableArea(map: PlanetMap, from: CellId): Set<CellId> {
  const grid = getGrid(map.frequency);
  const seen = new Set<CellId>([from]);
  const queue: CellId[] = [from];
  for (let i = 0; i < queue.length; i++) {
    for (const n of grid.neighbors[queue[i] as CellId] as CellId[]) {
      if (seen.has(n) || !isPassable(map.tiles[n])) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return seen;
}

/** Terrain the 7 cells of a city may stand on (all of the start's neighbors must be one). */
const CITY_GROUND = new Set(['plains', 'forest', 'sand', 'hills']);

/**
 * Best plains cell for the city: away from the poles, with buildable land on every neighbor
 * (the city covers them), lots of plains
 * around, and forest plus hills/mountains nearby (for farms and mines).
 * With `strict`, a mineable cell within 3 is required.
 */
function pickStart(map: PlanetMap, strict: boolean): CellId | undefined {
  const grid = getGrid(map.frequency);
  const total = map.tiles.length;
  const terrainAt = (id: CellId) => map.tiles[id]?.terrain;
  let best: { cell: CellId; score: number } | undefined;
  for (const tile of map.tiles) {
    const id = tile.cell;
    if (tile.terrain !== 'plains') continue;
    if (Math.abs(grid.centers[3 * id + 1] as number) > PLANETGEN.maxStartLatitude) continue;
    const ring = grid.neighbors[id] as CellId[];
    if (!ring.every((n) => CITY_GROUND.has(map.tiles[n]?.terrain ?? ''))) continue;
    const near = cellsInRange(grid, id, 2).map(terrainAt);
    const around = cellsInRange(grid, id, 3).map(terrainAt);
    const plains = near.filter((t) => t === 'plains').length;
    const forest = Math.min(3, around.filter((t) => t === 'forest').length);
    const mineable = Math.min(3, around.filter((t) => t === 'hills' || t === 'mountains').length);
    if (strict && mineable === 0) continue;
    const hostile = around.filter((t) => t === 'snow' || t === 'swamp').length;
    const score = plains + forest * 1.5 + mineable * 2 - hostile;
    if (best && score <= best.score) continue;
    if (reachableArea(map, id).size < total * PLANETGEN.minStartReach) continue;
    best = { cell: id, score };
  }
  return best?.cell;
}

function placeNests(rng: RngHolder, map: PlanetMap, start: CellId): void {
  const grid = getGrid(map.frequency);
  const reachable = [...reachableArea(map, start)].sort((a, b) => a - b);
  const candidates = shuffled(
    rng,
    reachable
      .map((id) => map.tiles[id] as Tile)
      .filter(
        (t) =>
          (t.terrain === 'plains' || t.terrain === 'forest' || t.terrain === 'swamp') &&
          // From the start: one cached BFS instead of one per candidate.
          cellDistance(grid, start, t.cell) >= BALANCE.minNestDistanceFromCity,
      ),
  );
  const nestCount = nestCountFor(map.frequency);
  const placed: CellId[] = [];
  for (let spacing = BALANCE.minNestSpacing; spacing >= 1 && placed.length < nestCount; spacing--) {
    for (const t of candidates) {
      if (placed.length >= nestCount) break;
      if (placed.some((p) => cellDistance(grid, p, t.cell) < spacing)) continue;
      placed.push(t.cell);
    }
  }
  const closest = [...placed].sort(
    (a, b) => cellDistance(grid, start, a) - cellDistance(grid, start, b) || a - b,
  )[0];
  const weights = PLANETGEN.nestLevelWeights;
  const total = weights.reduce((a, b) => a + b, 0);
  for (const p of placed) {
    const tile = map.tiles[p] as Tile;
    let level = 1;
    let r = random(rng) * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i] as number;
      if (r < 0) {
        level = i + 1;
        break;
      }
    }
    tile.terrain = 'alienNest';
    tile.nest = { hp: BALANCE.nestMaxHp, level: p === closest ? 1 : level, leveledAt: 0 };
  }
}

/** True when `feature` adds to a stat that some district buildable on `terrain` turns into income. */
export function featureBoostsDistrictOn(feature: FeatureId, terrain: TerrainId): boolean {
  const stats = FEATURES[feature].stats;
  return Object.values(DISTRICTS).some(
    (d) => d.allowedTerrain.includes(terrain) && d.statYield.some((y) => (stats[y.stat] ?? 0) > 0),
  );
}

/**
 * Places resource features (data/features.ts) on land, clustered by noise; see
 * `PLANETGEN.features`. Never on water, nests or the start cell; at most one per tile. Then makes
 * sure the start area holds a feature that boosts a district buildable on its tile.
 */
function placeFeatures(rng: RngHolder, map: PlanetMap, start: CellId): void {
  const grid = getGrid(map.frequency);
  const cfg = PLANETGEN.features;
  const s = sizeScale(map.frequency);
  const isLand = (t: Tile | undefined) => isPassable(t) && t?.terrain !== 'alienNest';
  const isWaterTile = (t: Tile | undefined) => t?.terrain === 'water' || t?.terrain === 'deepWater';
  // Never on the city's own 7 cells (districts can't stand there).
  const city = new Set(cellsInRange(grid, start, 1));
  const free = (t: Tile) => isLand(t) && !city.has(t.cell) && t.feature === undefined;

  for (const id of cfg.order) {
    const def = FEATURES[id];
    const bias = cfg.bias[id];
    const terrainBias = bias.terrain as Partial<Record<TerrainId, number>>;
    const noise = makeFractalNoise(randomSeed(rng), {
      frequency: cfg.noiseFrequency * s,
      octaves: cfg.noiseOctaves,
    });
    const eligible = map.tiles.filter(
      (t) => isLand(t) && !city.has(t.cell) && def.terrain.includes(t.terrain),
    );
    const quota = Math.round(def.density * eligible.length);
    const scored = eligible
      .filter((t) => t.feature === undefined)
      .map((t) => {
        const [x, y, z] = cellCenter(grid, t.cell);
        const nbs = grid.neighbors[t.cell] as CellId[];
        let score = noise(x, y, z) + (terrainBias[t.terrain] ?? 0);
        if (t.hasRiver) score += bias.river;
        if (nbs.some((n) => map.tiles[n]?.terrain === 'mountains')) score += bias.nearMountains;
        if (nbs.some((n) => isWaterTile(map.tiles[n]))) score += bias.nearWater;
        return { tile: t, score };
      })
      .sort((a, b) => b.score - a.score || a.tile.cell - b.tile.cell);
    for (const { tile } of scored.slice(0, quota)) tile.feature = id;
  }

  // Start guarantee: the player should see the mechanic right away.
  const area = cellsInRange(grid, start, cfg.startRadius)
    .map((c) => map.tiles[c] as Tile)
    .filter((t) => !city.has(t.cell) && isLand(t));
  const helps = (t: Tile) =>
    t.feature !== undefined && featureBoostsDistrictOn(t.feature, t.terrain);
  if (area.some(helps)) return;
  const byDistance = area
    .filter(free)
    .sort(
      (a, b) =>
        cellDistance(grid, start, a.cell) - cellDistance(grid, start, b.cell) || a.cell - b.cell,
    );
  for (const id of cfg.startFeatures) {
    const spot = byDistance.find(
      (t) => FEATURES[id].terrain.includes(t.terrain) && featureBoostsDistrictOn(id, t.terrain),
    );
    if (spot) {
      spot.feature = id;
      return;
    }
  }
}

/** Generates a playable planet surface of the given grid frequency and the city start cell. */
export function generatePlanetMap(
  rng: RngHolder,
  frequency: number,
): { map: PlanetMap; start: CellId } {
  for (const strict of [true, false]) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const map = generateTerrain(rng, frequency);
      const start = pickStart(map, strict);
      if (start === undefined) continue;
      placeNests(rng, map, start);
      placeFeatures(rng, map, start);
      return { map, start };
    }
  }
  // Fallback: carve a guaranteed landing zone on the equator.
  const map = generateTerrain(rng, frequency);
  const grid = getGrid(frequency);
  const start = cellAtDirection(grid, 1, 0, 0);
  for (const c of cellsInRange(grid, start, 2)) {
    const t = map.tiles[c] as Tile;
    t.terrain = 'plains';
    t.elevation = 0.05;
  }
  placeNests(rng, map, start);
  placeFeatures(rng, map, start);
  return { map, start };
}
