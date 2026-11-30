/** Procedural generation of the star system and planet hex maps. Fully seeded. */
import { BALANCE } from '../data/balance';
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

function generateTerrain(rng: RngHolder, width: number, height: number): PlanetMap {
  const elevNoise = makeFractalNoise(rng, width, height, 6, 3);
  const moistNoise = makeFractalNoise(rng, width, height, 5, 2);
  const cells: { coord: HexCoord; elev: number; moist: number }[] = [];
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      cells.push({
        coord: offsetToAxial({ col, row }),
        elev: elevNoise(col, row),
        moist: moistNoise(col, row),
      });
    }
  }
  const waterLevel = percentile(
    cells.map((c) => c.elev),
    0.2,
  );
  const mountainLevel = percentile(
    cells.map((c) => c.elev),
    0.88,
  );
  const forestLevel = percentile(
    cells.map((c) => c.moist),
    0.65,
  );
  const tiles: Record<string, Tile> = {};
  for (const c of cells) {
    let terrain: TerrainId = 'plains';
    if (c.elev < waterLevel) terrain = 'water';
    else if (c.elev >= mountainLevel) terrain = 'mountains';
    else if (c.moist >= forestLevel) terrain = 'forest';
    tiles[hexKey(c.coord)] = { coord: c.coord, terrain };
  }
  return { width, height, tiles };
}

function pickStart(map: PlanetMap): HexCoord | undefined {
  const total = Object.keys(map.tiles).length;
  let best: { coord: HexCoord; score: number } | undefined;
  const center = offsetToAxial({ col: Math.floor(map.width / 2), row: Math.floor(map.height / 2) });
  for (let row = 3; row < map.height - 3; row++) {
    for (let col = 3; col < map.width - 3; col++) {
      const coord = offsetToAxial({ col, row });
      if (map.tiles[hexKey(coord)]?.terrain !== 'plains') continue;
      if (!hexNeighbors(coord).every((n) => isPassable(map.tiles[hexKey(n)]))) continue;
      const near = hexesInRange(coord, 2).filter(
        (h) => map.tiles[hexKey(h)]?.terrain === 'plains',
      ).length;
      const score = near - hexDistance(coord, center) * 0.5;
      if (best && score <= best.score) continue;
      if (reachableArea(map, coord).size < total * 0.4) continue;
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
          (t.terrain === 'plains' || t.terrain === 'forest') &&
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
  for (let attempt = 0; attempt < 10; attempt++) {
    const map = generateTerrain(rng, w, h);
    const start = pickStart(map);
    if (!start) continue;
    placeNests(rng, map, start);
    return { map, start };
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
