/** Procedural generation of the star system and planet surfaces. Fully seeded. */
import { BALANCE } from './data/balance';
import { PLANETGEN } from './data/planetgen';
import {
  cellAtDirection,
  cellCenter,
  cellDistance,
  cellsInRange,
  getGrid,
  type CellId,
  type SphereGrid,
} from './grid';
import { makeFractalNoise, makeRidgedNoise } from './noise';
import { isPassable } from './queries';
import { random, randomInt, randomPick, shuffled, type RngHolder } from './rng';
import type { Planet, PlanetKind, PlanetMap, StarSystem, TerrainId, Tile } from './types';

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

function percentile(values: readonly number[], p: number): number {
  const sorted = values.slice().sort((a, b) => a - b);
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

const randomIn = (rng: RngHolder, [lo, hi]: readonly [number, number]) =>
  lo + random(rng) * (hi - lo);
const countIn = (rng: RngHolder, c: number | readonly [number, number]) =>
  typeof c === 'number' ? c : randomInt(rng, c[0], c[1]);

/** A spherical cap: center direction and radius as a chord length on the unit sphere. */
interface Cap {
  c: readonly [number, number, number];
  r: number;
}

function makeContinents(rng: RngHolder): Cap[] {
  const caps: Cap[] = [];
  for (const kind of [
    PLANETGEN.continents.main,
    PLANETGEN.continents.secondary,
    PLANETGEN.continents.islands,
  ]) {
    const n = countIn(rng, kind.count);
    for (let i = 0; i < n; i++)
      caps.push({ c: randomDirection(rng), r: randomIn(rng, kind.radius) });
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

interface Cell {
  id: CellId;
  x: number;
  y: number;
  z: number;
  /** Raw generator elevation. */
  elev: number;
  /** Height above sea level normalized to [0, 1] for land; 0 for water. */
  land: number;
  /** Depth below sea level normalized to [0, 1] for water; 0 for land. */
  depth: number;
  mountain: number;
  temp: number;
  moist: number;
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

/**
 * Drainage by priority flood from the sea: every land cell gets a downstream neighbor such that
 * following them always reaches water (pits are filled implicitly). Returns `down` per cell
 * (-1 for water) and land cells from lowest to highest filled level.
 */
function drainage(grid: SphereGrid, cells: Cell[], height: number[]) {
  const down = new Array<number>(cells.length).fill(-1);
  const visited = new Uint8Array(cells.length);
  const order: CellId[] = [];
  // Small binary heap of [level, cell] ordered by level then id.
  const heap: [number, CellId][] = [];
  const less = (a: [number, CellId], b: [number, CellId]) =>
    a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (item: [number, CellId]) => {
    heap.push(item);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (!less(heap[i] as [number, CellId], heap[p] as [number, CellId])) break;
      [heap[i], heap[p]] = [heap[p] as [number, CellId], heap[i] as [number, CellId]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0] as [number, CellId];
    const last = heap.pop() as [number, CellId];
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        let m = i;
        if (l < heap.length && less(heap[l] as [number, CellId], heap[m] as [number, CellId]))
          m = l;
        if (
          l + 1 < heap.length &&
          less(heap[l + 1] as [number, CellId], heap[m] as [number, CellId])
        )
          m = l + 1;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m] as [number, CellId], heap[i] as [number, CellId]];
        i = m;
      }
    }
    return top;
  };
  for (const c of cells) {
    if (!isWaterId(c.terrain)) continue;
    visited[c.id] = 1;
    push([-1, c.id]);
  }
  while (heap.length > 0) {
    const [level, cur] = pop();
    if (!isWaterId((cells[cur] as Cell).terrain)) order.push(cur);
    for (const n of grid.neighbors[cur] as CellId[]) {
      if (visited[n]) continue;
      visited[n] = 1;
      down[n] = cur;
      push([Math.max(level, height[n] as number), n]);
    }
  }
  return { down, order };
}

/**
 * Earth-like terrain on the sphere. A continuous field (continent caps + domain-warped fractal
 * noise for elevation, ridged multifractal noise for mountain ranges, latitude and altitude for
 * temperature, noise and distance to water for moisture) is sampled at every cell center and
 * classified with percentile thresholds. Rivers follow the drainage network down to the sea.
 */
function generateTerrain(rng: RngHolder, frequency: number): PlanetMap {
  const grid = getGrid(frequency);
  const caps = makeContinents(rng);
  const seeds = Array.from({ length: 8 }, () => randomSeed(rng));
  const elevNoise = makeFractalNoise(seeds[0] as number, { frequency: 1.4, octaves: 6 });
  const warpX = makeFractalNoise(seeds[1] as number, { frequency: 1.1, octaves: 3 });
  const warpY = makeFractalNoise(seeds[2] as number, { frequency: 1.1, octaves: 3 });
  const warpZ = makeFractalNoise(seeds[3] as number, { frequency: 1.1, octaves: 3 });
  const ridgeNoise = makeRidgedNoise(seeds[4] as number, {
    frequency: PLANETGEN.ridgeFrequency,
    octaves: PLANETGEN.ridgeOctaves,
  });
  const moistNoise = makeFractalNoise(seeds[5] as number, { frequency: 1.3, octaves: 4 });
  const tempNoise = makeFractalNoise(seeds[6] as number, { frequency: 1.2, octaves: 2 });
  const beachNoise = makeFractalNoise(seeds[7] as number, { frequency: 4, octaves: 1 });
  const detailSeed = randomSeed(rng);

  const cells: Cell[] = [];
  for (let id = 0; id < grid.cellCount; id++) {
    const [x, y, z] = cellCenter(grid, id);
    const w = PLANETGEN.warp;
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
    const ridge = ridgeNoise(wx, wy, wz);
    cells.push({
      id,
      x,
      y,
      z,
      elev,
      land: 0,
      depth: 0,
      mountain: ridge,
      temp: 0,
      moist: 0,
      terrain: 'plains',
    });
  }

  // Sea level.
  const elevs = cells.map((c) => c.elev);
  const seaLevel = percentile(elevs, PLANETGEN.waterShare);
  const maxElev = Math.max(...elevs);
  const minElev = Math.min(...elevs);
  for (const c of cells) {
    if (c.elev < seaLevel) {
      c.terrain = 'deepWater';
      c.depth = (seaLevel - c.elev) / Math.max(1e-6, seaLevel - minElev);
    } else c.land = (c.elev - seaLevel) / Math.max(1e-6, maxElev - seaLevel);
  }
  const land = cells.filter((c) => c.terrain !== 'deepWater');

  // Mountain ranges: ridge crests weighted by altitude; never right at the shore.
  for (const c of land) {
    const rw = PLANETGEN.ridgeWeight;
    c.mountain =
      c.land < 0.06 ? 0 : (1 - rw) * c.land + rw * c.mountain ** PLANETGEN.ridgeSharpness;
  }
  const scores = land.map((c) => c.mountain);
  const mountainLevel = percentile(scores, 1 - PLANETGEN.mountainShare);
  const hillLevel = percentile(scores, 1 - PLANETGEN.mountainShare - PLANETGEN.hillShare);
  const maxScore = Math.max(...scores);
  for (const c of land) if (c.mountain >= mountainLevel) c.terrain = 'mountains';
  for (const c of land) {
    if (c.terrain !== 'plains') continue;
    const nearMountain = (grid.neighbors[c.id] as CellId[]).some(
      (n) => (cells[n] as Cell).terrain === 'mountains',
    );
    // Hills foot the ranges, and also form on their own as rolling uplands.
    if (c.mountain >= hillLevel || (nearMountain && c.mountain >= hillLevel * 0.85))
      c.terrain = 'hills';
  }

  // Temperature: warm equator, cold poles, colder with altitude, a little regional noise.
  for (const c of cells) {
    c.temp = 1 - c.y * c.y - 0.3 * c.land + 0.1 * tempNoise(c.x, c.y, c.z);
  }

  // Moisture: regional noise plus proximity to water.
  const waterDist = distanceFrom(grid, cells, (c) => isWaterId(c.terrain));
  for (const c of land) {
    const d = waterDist[c.id] as number;
    c.moist = 0.65 * (0.5 + 0.5 * moistNoise(c.x, c.y, c.z)) + 0.35 * clamp01(1 - (d - 1) / 6);
  }

  // Lowland biomes by moisture.
  const lowland = land.filter((c) => c.terrain === 'plains');
  const moist = lowland.map((c) => c.moist);
  const forestLevel = percentile(moist, 1 - PLANETGEN.forestShare - PLANETGEN.swampShare);
  const swampLevel = percentile(moist, 1 - PLANETGEN.swampShare);
  const desertLevel = percentile(moist, PLANETGEN.desertShare);
  for (const c of lowland) {
    if (c.moist >= swampLevel && c.land < 0.35 && c.temp > 0.4) c.terrain = 'swamp';
    else if (c.moist >= forestLevel) c.terrain = 'forest';
    else if (c.moist <= desertLevel && c.temp > 0.6) c.terrain = 'sand';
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

  // Cold: polar caps and snowy peaks.
  for (const c of land) {
    if (c.temp < PLANETGEN.polarTemp) c.terrain = 'snow';
    else if (c.terrain === 'mountains' && c.temp < PLANETGEN.snowPeakTemp) c.terrain = 'snow';
  }

  // Small enclosed water bodies are lakes (shallow); the rest are oceans and seas (deep).
  for (const body of components(grid, cells, (c) => isWaterId(c.terrain))) {
    if (body.length > PLANETGEN.maxLakeSize) continue;
    for (const c of body) c.terrain = 'water';
  }

  // Surface height per cell: sea floor below 0, lowland 0..0.2, hills ~0.25..0.4,
  // mountains 0.45..1 by how high they score within the range.
  const height = cells.map((c) => {
    if (isWaterId(c.terrain)) return -Math.max(0.04, c.depth);
    let h = 0.02 + 0.16 * c.land;
    const rel = clamp01((c.mountain - hillLevel) / Math.max(1e-6, maxScore - hillLevel));
    if (c.terrain === 'hills') h = Math.max(h, 0.2 + 0.2 * rel);
    else if (c.terrain === 'mountains' || (c.terrain === 'snow' && c.mountain >= mountainLevel))
      h = Math.max(
        h,
        0.45 +
          0.55 * clamp01((c.mountain - mountainLevel) / Math.max(1e-6, maxScore - mountainLevel)),
      );
    return Math.min(1, h);
  });

  // Rivers: cells draining the largest (rain-weighted) area flow down to the sea.
  const { down, order } = drainage(grid, cells, height);
  const flow = new Array<number>(cells.length).fill(0);
  for (let i = order.length - 1; i >= 0; i--) {
    const c = cells[order[i] as CellId] as Cell;
    flow[c.id] = (flow[c.id] as number) + 0.4 + c.moist;
    const d = down[c.id] as number;
    if (d >= 0) flow[d] = (flow[d] as number) + (flow[c.id] as number);
  }
  const landFlow = order.map((id) => flow[id] as number);
  const riverLevel = percentile(landFlow, 1 - PLANETGEN.riverShare);
  const river = new Map<CellId, CellId>();
  for (const id of order) {
    if ((flow[id] as number) >= riverLevel) river.set(id, down[id] as number);
  }
  for (const [id] of river) (cells[id] as Cell).terrain = 'water';

  const tiles: Tile[] = cells.map((c) => {
    const tile: Tile = {
      cell: c.id,
      terrain: c.terrain,
      elevation: round3(height[c.id] as number),
    };
    const to = river.get(c.id);
    if (to !== undefined) {
      tile.river = to;
      // Rivers cut slightly into the land around them.
      tile.elevation = round3(Math.max(0.01, tile.elevation * 0.8));
    }
    return tile;
  });
  return { frequency, detailSeed, tiles };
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

/**
 * Best plains cell for the city: away from the poles, with passable neighbors, lots of plains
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
    if (!(grid.neighbors[id] as CellId[]).every((n) => isPassable(map.tiles[n]))) continue;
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
          cellDistance(grid, t.cell, start) >= BALANCE.minNestDistanceFromCity,
      ),
  );
  const placed: CellId[] = [];
  for (
    let spacing = BALANCE.minNestSpacing;
    spacing >= 1 && placed.length < BALANCE.nestCount;
    spacing--
  ) {
    for (const t of candidates) {
      if (placed.length >= BALANCE.nestCount) break;
      if (placed.some((p) => cellDistance(grid, p, t.cell) < spacing)) continue;
      placed.push(t.cell);
    }
  }
  for (const p of placed) {
    const tile = map.tiles[p] as Tile;
    tile.terrain = 'alienNest';
    tile.nest = { hp: BALANCE.nestMaxHp };
  }
}

/** Generates a playable planet surface and the city start cell. */
export function generatePlanetMap(rng: RngHolder): { map: PlanetMap; start: CellId } {
  const frequency = PLANETGEN.gridFrequency;
  for (const strict of [true, false]) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const map = generateTerrain(rng, frequency);
      const start = pickStart(map, strict);
      if (start === undefined) continue;
      placeNests(rng, map, start);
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
    delete t.river;
  }
  placeNests(rng, map, start);
  return { map, start };
}
