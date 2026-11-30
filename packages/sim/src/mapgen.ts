/** Procedural generation of the star system and planet hex maps. Fully seeded. */
import { BALANCE } from './data/balance';
import {
  hexDistance,
  hexKey,
  hexNeighbors,
  hexesInRange,
  offsetToAxial,
  type HexCoord,
} from './hex';
import { makeFractalNoise } from './noise';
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

function percentile(values: number[], p: number): number {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

/** Tiles reachable from `from` over passable terrain. */
export function reachableArea(map: PlanetMap, from: HexCoord): Set<string> {
  const seen = new Set<string>([hexKey(from)]);
  const queue: HexCoord[] = [from];
  while (queue.length > 0) {
    const cur = queue.shift() as HexCoord;
    for (const n of hexNeighbors(cur)) {
      const k = hexKey(n);
      if (seen.has(k) || !isPassable(map.tiles[k])) continue;
      seen.add(k);
      queue.push(n);
    }
  }
  return seen;
}

/** Share of the map below sea level (both water types). */
const WATER_SHARE = 0.4;
/** Shares of land tiles that become mountains (incl. snowy peaks) and hills. */
const MOUNTAIN_SHARE = 0.08;
const HILL_SHARE = 0.14;
/** Shares of lowland that become forest, swamp and desert sand. */
const FOREST_SHARE = 0.36;
const SWAMP_SHARE = 0.1;
const DESERT_SHARE = 0.06;
/** Temperature below which land is a polar snow cap, and below which mountain peaks are snowy. */
const POLAR_TEMP = 0.13;
const SNOW_PEAK_TEMP = 0.55;
/** A water body this small that doesn't touch the map edge is a (shallow) lake. */
const MAX_LAKE_SIZE = 15;
/** Fraction of all map tiles that must be reachable over land from the start. */
const MIN_START_REACH = 0.3;

const SQRT3_2 = Math.sqrt(3) / 2;

interface Cell {
  coord: HexCoord;
  key: string;
  col: number;
  row: number;
  /** Hex center in "column" units (odd rows shifted right by half a column). */
  x: number;
  y: number;
  elev: number;
  /** Height above sea level normalized to [0, 1] for land; 0 for water. */
  land: number;
  temp: number;
  moist: number;
  terrain: TerrainId;
}

interface Blob {
  x: number;
  y: number;
  rx: number;
  ry: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Continent shapes: one large main landmass near the middle, a couple of secondary continents
 * and a few small islands. Each blob is an ellipse; the mask is the max falloff over all blobs.
 */
function makeContinents(rng: RngHolder, w: number, h: number): Blob[] {
  const blobs: Blob[] = [
    {
      x: w * (0.35 + random(rng) * 0.3),
      y: h * (0.4 + random(rng) * 0.2),
      rx: w * (0.24 + random(rng) * 0.08),
      ry: h * (0.3 + random(rng) * 0.1),
    },
  ];
  const secondary = randomInt(rng, 1, 2);
  for (let i = 0; i < secondary; i++) {
    blobs.push({
      x: random(rng) * w,
      y: h * (0.2 + random(rng) * 0.6),
      rx: w * (0.1 + random(rng) * 0.08),
      ry: h * (0.15 + random(rng) * 0.12),
    });
  }
  const islands = randomInt(rng, 2, 4);
  for (let i = 0; i < islands; i++) {
    const r = 1.3 + random(rng) * 1.2;
    blobs.push({ x: random(rng) * w, y: random(rng) * h, rx: r, ry: r * 0.9 });
  }
  return blobs;
}

function continentMask(blobs: Blob[], x: number, y: number): number {
  let m = 0;
  for (const b of blobs) {
    const dx = (x - b.x) / b.rx;
    const dy = (y - b.y) / b.ry;
    m = Math.max(m, 1 - Math.sqrt(dx * dx + dy * dy));
  }
  return clamp01(m);
}

/** Multi-source BFS distance (in hex steps) from every cell matching `isSource`. */
function distanceFrom(
  cells: Cell[],
  byKey: Map<string, Cell>,
  isSource: (c: Cell) => boolean,
): Map<string, number> {
  const dist = new Map<string, number>();
  const queue: Cell[] = [];
  for (const c of cells) {
    if (!isSource(c)) continue;
    dist.set(c.key, 0);
    queue.push(c);
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i] as Cell;
    const d = dist.get(cur.key) as number;
    for (const n of hexNeighbors(cur.coord)) {
      const nc = byKey.get(hexKey(n));
      if (!nc || dist.has(nc.key)) continue;
      dist.set(nc.key, d + 1);
      queue.push(nc);
    }
  }
  return dist;
}

function neighborCells(c: Cell, byKey: Map<string, Cell>): Cell[] {
  const out: Cell[] = [];
  for (const n of hexNeighbors(c.coord)) {
    const nc = byKey.get(hexKey(n));
    if (nc) out.push(nc);
  }
  return out;
}

const isWaterId = (t: TerrainId) => t === 'water' || t === 'deepWater';
const FLAT_BIOMES: readonly TerrainId[] = ['plains', 'forest', 'swamp', 'sand'];

/**
 * Earth-like terrain: continents from shaped fractal noise, deep ocean with shallow coastal
 * shelves and lakes, ridged mountain ranges ringed by hills, latitude-based temperature (polar
 * caps, snowy peaks), and moisture-driven forest / plains / swamp / desert regions, smoothed so
 * biomes form coherent areas.
 */
function generateTerrain(rng: RngHolder, width: number, height: number): PlanetMap {
  const pw = width + 0.5;
  const ph = (height - 1) * SQRT3_2 + 1;
  const blobs = makeContinents(rng, pw, ph);
  const elevNoise = makeFractalNoise(rng, pw, ph, 6, 4);
  const warpX = makeFractalNoise(rng, pw, ph, 7, 2);
  const warpY = makeFractalNoise(rng, pw, ph, 7, 2);
  const ridgeNoise = makeFractalNoise(rng, pw, ph, 6, 2);
  const moistNoise = makeFractalNoise(rng, pw, ph, 7, 3);
  const tempNoise = makeFractalNoise(rng, pw, ph, 8, 2);
  const beachNoise = makeFractalNoise(rng, pw, ph, 3, 1);

  const cells: Cell[] = [];
  const byKey = new Map<string, Cell>();
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const coord = offsetToAxial({ col, row });
      const x = col + (row & 1) * 0.5;
      const y = row * SQRT3_2;
      // Domain warp makes coastlines ragged instead of elliptical.
      const wx = Math.max(0, Math.min(pw, x + (warpX(x, y) - 0.5) * 6));
      const wy = Math.max(0, Math.min(ph, y + (warpY(x, y) - 0.5) * 6));
      // Push the left/right edges towards ocean so continents don't look cut off.
      const edge = Math.min(x, pw - 1 - x);
      const edgeFall = edge < 2 ? (2 - edge) * 0.08 : 0;
      const elev = 0.55 * continentMask(blobs, wx, wy) + 0.45 * elevNoise(x, y) - edgeFall;
      const cell: Cell = {
        coord,
        key: hexKey(coord),
        col,
        row,
        x,
        y,
        elev,
        land: 0,
        temp: 0,
        moist: 0,
        terrain: 'plains',
      };
      cells.push(cell);
      byKey.set(cell.key, cell);
    }
  }

  // Sea level.
  const seaLevel = percentile(
    cells.map((c) => c.elev),
    WATER_SHARE,
  );
  const maxElev = Math.max(...cells.map((c) => c.elev));
  const land = cells.filter((c) => c.elev >= seaLevel);
  for (const c of cells) {
    if (c.elev < seaLevel) c.terrain = 'deepWater';
    else c.land = (c.elev - seaLevel) / Math.max(1e-6, maxElev - seaLevel);
  }

  // Temperature: warm equator, cold poles, colder with altitude, a little regional noise.
  const mid = (height - 1) / 2;
  for (const c of cells) {
    const lat = Math.abs(c.row - mid) / mid;
    c.temp = 1 - lat * lat - 0.25 * c.land + (tempNoise(c.x, c.y) - 0.5) * 0.2;
  }

  // Mountain ranges: ridged noise (high along noise "creases") weighted by altitude.
  const mountainScore = new Map<string, number>();
  for (const c of land) {
    const ridge = 1 - Math.abs(2 * ridgeNoise(c.x, c.y) - 1);
    mountainScore.set(c.key, c.land < 0.12 ? 0 : 0.45 * c.land + 0.55 * ridge * ridge);
  }
  const scores = land.map((c) => mountainScore.get(c.key) ?? 0);
  const mountainLevel = percentile(scores, 1 - MOUNTAIN_SHARE);
  const hillLevel = percentile(scores, 1 - MOUNTAIN_SHARE - HILL_SHARE);
  for (const c of land) {
    const s = mountainScore.get(c.key) ?? 0;
    if (s >= mountainLevel) c.terrain = 'mountains';
  }
  for (const c of land) {
    if (c.terrain !== 'plains') continue;
    const s = mountainScore.get(c.key) ?? 0;
    const nearMountain = neighborCells(c, byKey).some((n) => n.terrain === 'mountains');
    // Hills foot the ranges, and also form on their own as rolling uplands.
    if (s >= hillLevel || (nearMountain && s >= hillLevel * 0.8)) c.terrain = 'hills';
  }

  // Moisture: regional noise plus proximity to water.
  const waterDist = distanceFrom(cells, byKey, (c) => isWaterId(c.terrain));
  for (const c of land) {
    const d = waterDist.get(c.key) ?? 99;
    c.moist = 0.7 * moistNoise(c.x, c.y) + 0.3 * clamp01(1 - (d - 1) / 5);
  }

  // Lowland biomes by moisture (thresholds are percentiles, so every map gets a similar mix).
  const lowland = land.filter((c) => c.terrain === 'plains');
  const moist = lowland.map((c) => c.moist);
  const forestLevel = percentile(moist, 1 - FOREST_SHARE - SWAMP_SHARE);
  const swampLevel = percentile(moist, 1 - SWAMP_SHARE);
  const desertLevel = percentile(moist, DESERT_SHARE);
  for (const c of lowland) {
    if (c.moist >= swampLevel && c.land < 0.35 && c.temp > 0.4) c.terrain = 'swamp';
    else if (c.moist >= forestLevel) c.terrain = 'forest';
    else if (c.moist <= desertLevel && c.temp > 0.6) c.terrain = 'sand';
  }

  // Smooth lowland biomes: a tile surrounded mostly by another flat biome joins it.
  for (let pass = 0; pass < 2; pass++) {
    const next = new Map<string, TerrainId>();
    for (const c of lowland) {
      const counts = new Map<TerrainId, number>();
      for (const n of neighborCells(c, byKey)) {
        if (FLAT_BIOMES.includes(n.terrain))
          counts.set(n.terrain, (counts.get(n.terrain) ?? 0) + 1);
      }
      const own = counts.get(c.terrain) ?? 0;
      for (const t of FLAT_BIOMES) {
        if (t !== c.terrain && (counts.get(t) ?? 0) >= 4 && own <= 1) next.set(c.key, t);
      }
    }
    for (const [k, t] of next) (byKey.get(k) as Cell).terrain = t;
  }

  // Beaches: stretches of low, warm coast.
  for (const c of land) {
    if (c.terrain !== 'plains' && c.terrain !== 'forest') continue;
    if (waterDist.get(c.key) !== 1 || c.land > 0.2 || c.temp < 0.35) continue;
    if (beachNoise(c.x, c.y) > 0.5) c.terrain = 'sand';
  }

  // Cold: polar caps and snowy peaks.
  for (const c of land) {
    if (c.temp < POLAR_TEMP) c.terrain = 'snow';
    else if (c.terrain === 'mountains' && c.temp < SNOW_PEAK_TEMP) c.terrain = 'snow';
  }

  // Water depth: shallow shelves along coasts and in lakes, deep open ocean elsewhere.
  const landDist = distanceFrom(cells, byKey, (c) => !isWaterId(c.terrain));
  const seen = new Set<string>();
  for (const start of cells) {
    if (!isWaterId(start.terrain) || seen.has(start.key)) continue;
    const body: Cell[] = [start];
    seen.add(start.key);
    for (let i = 0; i < body.length; i++) {
      for (const n of neighborCells(body[i] as Cell, byKey)) {
        if (!isWaterId(n.terrain) || seen.has(n.key)) continue;
        seen.add(n.key);
        body.push(n);
      }
    }
    const touchesEdge = body.some(
      (c) => c.col === 0 || c.row === 0 || c.col === width - 1 || c.row === height - 1,
    );
    const isLake = !touchesEdge && body.length <= MAX_LAKE_SIZE;
    for (const c of body) {
      const d = landDist.get(c.key) ?? 99;
      const shallow = isLake || d <= 1 || (d === 2 && c.elev > seaLevel - 0.015);
      c.terrain = shallow ? 'water' : 'deepWater';
    }
  }

  const tiles: Record<string, Tile> = {};
  for (const c of cells) tiles[c.key] = { coord: c.coord, terrain: c.terrain };
  return { width, height, tiles };
}

const terrainAt = (map: PlanetMap, h: HexCoord) => map.tiles[hexKey(h)]?.terrain;

/**
 * Best plains tile for the city: away from the edges and poles, with passable neighbors, lots of
 * plains around, and forest plus hills/mountains nearby (for farms and mines).
 * With `strict`, a mineable tile within 3 is required.
 */
function pickStart(map: PlanetMap, strict: boolean): HexCoord | undefined {
  const total = Object.keys(map.tiles).length;
  let best: { coord: HexCoord; score: number } | undefined;
  const center = offsetToAxial({ col: Math.floor(map.width / 2), row: Math.floor(map.height / 2) });
  for (let row = 3; row < map.height - 3; row++) {
    for (let col = 3; col < map.width - 3; col++) {
      const coord = offsetToAxial({ col, row });
      if (terrainAt(map, coord) !== 'plains') continue;
      if (!hexNeighbors(coord).every((n) => isPassable(map.tiles[hexKey(n)]))) continue;
      const near = hexesInRange(coord, 2).map((h) => terrainAt(map, h));
      const around = hexesInRange(coord, 3).map((h) => terrainAt(map, h));
      const plains = near.filter((t) => t === 'plains').length;
      const forest = Math.min(3, around.filter((t) => t === 'forest').length);
      const mineable = Math.min(3, around.filter((t) => t === 'hills' || t === 'mountains').length);
      if (strict && mineable === 0) continue;
      const hostile = around.filter((t) => t === 'snow' || t === 'swamp').length;
      const score =
        plains + forest * 1.5 + mineable * 2 - hostile - hexDistance(coord, center) * 0.5;
      if (best && score <= best.score) continue;
      if (reachableArea(map, coord).size < total * MIN_START_REACH) continue;
      best = { coord, score };
    }
  }
  return best?.coord;
}

function placeNests(rng: RngHolder, map: PlanetMap, start: HexCoord): void {
  const reachable = reachableArea(map, start);
  const candidates = shuffled(
    rng,
    [...reachable]
      .map((k) => map.tiles[k] as Tile)
      .filter(
        (t) =>
          (t.terrain === 'plains' || t.terrain === 'forest' || t.terrain === 'swamp') &&
          hexDistance(t.coord, start) >= BALANCE.minNestDistanceFromCity,
      ),
  );
  const placed: HexCoord[] = [];
  for (
    let spacing = BALANCE.minNestSpacing;
    spacing >= 1 && placed.length < BALANCE.nestCount;
    spacing--
  ) {
    for (const t of candidates) {
      if (placed.length >= BALANCE.nestCount) break;
      if (placed.some((p) => hexDistance(p, t.coord) < spacing)) continue;
      placed.push(t.coord);
    }
  }
  for (const p of placed) {
    const tile = map.tiles[hexKey(p)] as Tile;
    tile.terrain = 'alienNest';
    tile.nest = { hp: BALANCE.nestMaxHp };
  }
}

/** Generates a playable planet map and the city start position. */
export function generatePlanetMap(rng: RngHolder): { map: PlanetMap; start: HexCoord } {
  const { mapWidth: w, mapHeight: h } = BALANCE;
  for (const strict of [true, false]) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const map = generateTerrain(rng, w, h);
      const start = pickStart(map, strict);
      if (!start) continue;
      placeNests(rng, map, start);
      return { map, start };
    }
  }
  // Fallback: carve a guaranteed landing zone at the center.
  const map = generateTerrain(rng, w, h);
  const start = offsetToAxial({ col: Math.floor(w / 2), row: Math.floor(h / 2) });
  for (const c of hexesInRange(start, 2)) {
    const t = map.tiles[hexKey(c)];
    if (t) t.terrain = 'plains';
  }
  placeNests(rng, map, start);
  return { map, start };
}
