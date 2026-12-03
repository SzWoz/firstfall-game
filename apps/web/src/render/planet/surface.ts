/**
 * The continuous planet surface the globe shows, derived only from the map's per-cell data
 * (terrain, elevation) plus purely visual detail noise seeded by `map.detailSeed`.
 * Editing a tile therefore edits the planet. Nothing here affects gameplay.
 *
 * Height and color at any direction are a smooth kernel-weighted blend of the nearest cell and
 * its two rings of neighbors, so there are no visible cell edges; detail noise adds ridged rock
 * on mountains, soft bumps on hills and fine ground roughness. Rivers (`map.rivers`, see
 * `rivers.ts`) then carve their beds and valleys into that height field.
 */
import { Color } from 'three';
import { PLANETGEN } from '@firstfall/sim/data/planetgen';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import {
  cellAtDirection,
  cellsInRange,
  getGrid,
  type CellId,
  type SphereGrid,
} from '@firstfall/sim/grid';
import { makeFractalNoise, makeRidgedNoise, subSeed, type Noise3 } from '@firstfall/sim/noise';
import type { PlanetMap, TerrainId, Tile } from '@firstfall/sim/types';
import { createRiverCarver, type RiverCourse } from './rivers';
import { ROCK_SET, SAND_SET, SNOW_SET, TERRAIN_SET, TEXTURE_SETS } from '../terrain/looks';

/** Number of ground texture sets (weights per vertex). */
export const SET_COUNT = 8;
if (TEXTURE_SETS.length > SET_COUNT) throw new Error('too many ground texture sets');

/**
 * World units per unit the globe's look was tuned in (a planet of radius 20 at frequency 16).
 * Every world-unit length of the planet view (radius, relief, rivers, water, shader detail,
 * camera) is a tuned value times this, so raising it makes the cells bigger in the world without
 * changing their look; models follow through `modelScale(cellSpacing)`.
 */
export const WORLD_SCALE = 2;

/**
 * Sea-level globe radius of the smallest planet (grid frequency PLANETGEN.baseFrequency), world
 * units (40). Cells keep their world size on every planet, so the radius grows with the frequency.
 */
export const BASE_PLANET_RADIUS = 20 * WORLD_SCALE;
/** Surface mesh subdivision per grid frequency (vertices ~ 10 * (8 f)^2). */
export const SURFACE_MESH_SCALE = 8;

/** Globe radius at sea level of a map, world units. */
export function planetRadius(map: Pick<PlanetMap, 'frequency'>): number {
  return (BASE_PLANET_RADIUS * map.frequency) / PLANETGEN.baseFrequency;
}
/** World height of elevation 1 (highest peaks) and of elevation -1 (deepest sea floor). */
export const LAND_SCALE = 1.05 * WORLD_SCALE;
export const SEA_SCALE = 0.7 * WORLD_SCALE;

export interface SurfaceSample {
  /** Distance from the planet center to the ground. */
  radius: number;
  /** Ground height relative to sea level (negative under water). */
  height: number;
  /** River water surface height here (relative to sea level), or -Infinity outside a river. */
  water: number;
  /** 0..1: how close the ground is to river water (riverbanks and beds look wet). */
  wet: number;
  color: Color;
  /**
   * Weight of each ground texture set (`TEXTURE_SETS` order), summing to 1 on land and 0 where
   * only water cells are near. Shared buffer: copy it before the next call.
   */
  weights: Float32Array;
}

export interface PlanetSurface {
  map: PlanetMap;
  grid: SphereGrid;
  /** Globe radius at sea level (world units), see `planetRadius`. */
  radius: number;
  /** Subdivision of the rendered ground and ocean meshes. */
  meshFrequency: number;
  /** Mean distance between neighboring cell centers (world units at sea level). */
  cellSpacing: number;
  /** Ground sample for a direction (need not be normalized). `hint` speeds up the lookup. */
  sample(x: number, y: number, z: number, hint?: CellId, withColor?: boolean): SurfaceSample;
  /** Rivers resampled along their channels (for the water ribbons). */
  rivers: RiverCourse[];
  /** Radius of the visible top (ground, sea or river surface) in a direction. */
  topRadius(x: number, y: number, z: number, hint?: CellId): number;
  /** Cell under a direction. */
  cellAt(x: number, y: number, z: number, hint?: CellId): CellId;
}

const isWater = (t: TerrainId) => t === 'water' || t === 'deepWater';

const ROCK = new Color('#6b6259');
const DARK_ROCK = new Color('#4d4640');
const BEACH = new Color('#d6c393');
const SEABED_SHALLOW = new Color('#7fb3a2');
const SEABED_DEEP = new Color('#0a1a30');

/** Moves a share `t` of all weight onto one set. */
function blendWeights(weights: Float32Array, set: number, t: number): void {
  for (let i = 0; i < SET_COUNT; i++) weights[i] = (weights[i] as number) * (1 - t);
  weights[set] = (weights[set] as number) + t;
}

export function createSurface(map: PlanetMap): PlanetSurface {
  const grid = getGrid(map.frequency);
  const n = grid.cellCount;
  const seed = map.detailSeed;
  const radius = planetRadius(map);
  // Detail noise is defined on the unit sphere: scale it with the globe so it keeps its world size.
  const k = radius / BASE_PLANET_RADIUS;

  // Mean neighbor spacing (chord on the unit sphere).
  let sum = 0;
  let count = 0;
  for (let c = 0; c < n; c += 7) {
    for (const nb of grid.neighbors[c] as CellId[]) {
      const dx = (grid.centers[3 * c] as number) - (grid.centers[3 * nb] as number);
      const dy = (grid.centers[3 * c + 1] as number) - (grid.centers[3 * nb + 1] as number);
      const dz = (grid.centers[3 * c + 2] as number) - (grid.centers[3 * nb + 2] as number);
      sum += Math.sqrt(dx * dx + dy * dy + dz * dz);
      count++;
    }
  }
  const spacing = sum / count;
  // Kernel radius: wide enough for smooth slopes, small enough that cells outside the 2-ring of
  // the nearest cell never contribute (keeps the field continuous).
  const kernelR2 = (2.0 * spacing) ** 2;
  const colorR2 = (1.25 * spacing) ** 2;

  // Per-cell inputs.
  const heights = new Float32Array(n);
  const mountain = new Float32Array(n);
  const hill = new Float32Array(n);
  const flatness = new Float32Array(n);
  const colors: Color[] = [];
  /** 1 for cells whose color may tint land (water cells only color the sea floor). */
  const paintsLand = new Float32Array(n);
  const tiles = map.tiles;
  const landColor = (t: Tile) => new Color(TERRAIN[t.terrain].color);
  /** Per-cell texture-set weights, SET_COUNT per cell. */
  const setWeights = new Float32Array(n * SET_COUNT);
  const addWeight = (c: CellId, set: number, w: number) => {
    const i = c * SET_COUNT + set;
    setWeights[i] = (setWeights[i] as number) + w;
  };
  const paint = (c: CellId, t: Tile, w: number) => {
    const set = TERRAIN_SET[t.terrain];
    if (set !== null) addWeight(c, set, w);
  };
  for (let c = 0; c < n; c++) {
    const t = tiles[c] as Tile;
    const e = t.elevation;
    heights[c] = e >= 0 ? e * LAND_SCALE : e * SEA_SCALE;
    mountain[c] = t.terrain === 'mountains' || (t.terrain === 'snow' && e >= 0.45) ? 1 : 0;
    hill[c] = t.terrain === 'hills' ? 1 : 0;
    flatness[c] = t.terrain === 'plains' || t.terrain === 'swamp' || t.terrain === 'sand' ? 1 : 0;
    paintsLand[c] = isWater(t.terrain) ? 0 : 1;
    if (t.terrain === 'snow' && e >= 0.45) {
      // Snowy peaks: rock with snow; the shader adds snow by altitude and slope on top.
      colors.push(landColor(t).lerp(ROCK, 0.45));
      addWeight(c, SNOW_SET, 0.55);
      addWeight(c, ROCK_SET, 0.45);
    } else {
      colors.push(landColor(t));
      paint(c, t, 1);
    }
  }
  const rings: CellId[][] = [];
  for (let c = 0; c < n; c++) rings.push(cellsInRange(grid, c, 2));
  /** 1 where a cell's 2-ring holds a cell that paints land (else its texture weights are fixed). */
  const ringPaintsLand = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    ringPaintsLand[c] = (rings[c] as CellId[]).some((r) => (paintsLand[r] as number) > 0) ? 1 : 0;
  }

  // Noise frequencies stay below what the surface mesh can resolve (no aliasing / blockiness).
  const ridged = makeRidgedNoise(subSeed(seed, 1), { frequency: 13 * k, octaves: 3, gain: 0.5 });
  const bumps = makeFractalNoise(subSeed(seed, 2), { frequency: 22 * k, octaves: 2 });
  const ground = makeFractalNoise(subSeed(seed, 3), { frequency: 7 * k, octaves: 3 });
  const fine = makeFractalNoise(subSeed(seed, 4), { frequency: 40 * k, octaves: 1 });
  const warpA = makeFractalNoise(subSeed(seed, 5), { frequency: 12 * k, octaves: 2 });
  const warpB = makeFractalNoise(subSeed(seed, 6), { frequency: 12 * k, octaves: 2 });
  const warpC = makeFractalNoise(subSeed(seed, 7), { frequency: 12 * k, octaves: 2 });
  const tint: Noise3 = makeFractalNoise(subSeed(seed, 8), { frequency: 18 * k, octaves: 3 });

  let lastCell: CellId = 0;
  const tmp = new Color();
  const weights = new Float32Array(SET_COUNT);
  const warpAmp = spacing * 0.45;

  // Ridge, mountain share and fine noise at the last `baseHeight` call (the color pass reuses
  // them). `lastFine` is NaN when that call did not need the fine noise.
  let lastRidge = 0;
  let lastMountain = 0;
  let lastFine = NaN;

  /** Uncarved ground height (world units) at a unit direction whose nearest cell is `near`. */
  function baseHeight(x: number, y: number, z: number, near: CellId): number {
    const ring = rings[near] as CellId[];
    // Height: smooth kernel blend of cell heights and terrain-type weights.
    let wsum = 0;
    let h = 0;
    let m = 0;
    let hl = 0;
    let fl = 0;
    for (const c of ring) {
      const dx = x - (grid.centers[3 * c] as number);
      const dy = y - (grid.centers[3 * c + 1] as number);
      const dz = z - (grid.centers[3 * c + 2] as number);
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= kernelR2) continue;
      const k = 1 - d2 / kernelR2;
      const w = k * k;
      wsum += w;
      h += w * (heights[c] as number);
      m += w * (mountain[c] as number);
      hl += w * (hill[c] as number);
      fl += w * (flatness[c] as number);
    }
    h /= wsum;
    m /= wsum;
    hl /= wsum;
    fl /= wsum;

    // Visual detail: sharp ridges and peaks in ranges, rolling bumps on hills, gentle ground.
    // Noise is only evaluated where its weight is non-zero (the result is the same; this is the
    // hot path of the globe build).
    const ridge = m > 0 ? ridged(x, y, z) : 0;
    const landish = Math.min(1, Math.max(0, h / (0.06 * LAND_SCALE) + 0.5));
    if (m > 0) h += m * LAND_SCALE * (0.75 * ridge - 0.22) * (0.5 + 0.5 * m);
    if (hl > 0) h += hl * LAND_SCALE * 0.07 * bumps(x, y, z);
    const g = ground(x, y, z);
    if (landish > 0) {
      lastFine = fine(x, y, z);
      h += LAND_SCALE * (0.035 * g * (1 - 0.6 * fl) + 0.008 * lastFine) * landish;
    } else lastFine = NaN;
    if (landish < 1) h += (1 - landish) * SEA_SCALE * 0.04 * g;
    lastRidge = ridge;
    lastMountain = m;
    return h;
  }

  let riverHint: CellId = 0;
  const rivers = createRiverCarver(map, grid, radius, spacing * radius, (x, y, z) => {
    riverHint = cellAtDirection(grid, x, y, z, riverHint);
    return baseHeight(x, y, z, riverHint);
  });

  function sample(
    x0: number,
    y0: number,
    z0: number,
    hint: CellId = lastCell,
    withColor = true,
  ): SurfaceSample {
    const len = Math.sqrt(x0 * x0 + y0 * y0 + z0 * z0);
    const x = x0 / len;
    const y = y0 / len;
    const z = z0 / len;
    const near = cellAtDirection(grid, x, y, z, hint);
    lastCell = near;
    const ring = rings[near] as CellId[];
    // Rivers cut their beds and valleys into the ground.
    const h = rivers.carve(x, y, z, near, baseHeight(x, y, z, near));
    const ridge = lastRidge;
    const m = lastMountain;
    const wet = rivers.wet;

    const out: SurfaceSample = {
      radius: radius + h,
      height: h,
      water: rivers.water,
      wet,
      color: tmp,
      weights,
    };
    if (!withColor) return out;
    const fineHere = lastFine;

    const col = new Color(0, 0, 0);
    weights.fill(0);
    if (h >= 0) {
      // Color: narrower kernel over domain-warped coordinates, so biome borders are organic.
      // (Under water the seabed color below replaces it.)
      const wx = x + warpAmp * warpA(x, y, z);
      const wy = y + warpAmp * warpB(x, y, z);
      const wz = z + warpAmp * warpC(x, y, z);
      let csum = 0;
      for (const c of ring) {
        const dx = wx - (grid.centers[3 * c] as number);
        const dy = wy - (grid.centers[3 * c + 1] as number);
        const dz = wz - (grid.centers[3 * c + 2] as number);
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= colorR2) continue;
        const k = 1 - d2 / colorR2;
        const w = k * k * k * (paintsLand[c] as number);
        csum += w;
        col.r += w * (colors[c] as Color).r;
        col.g += w * (colors[c] as Color).g;
        col.b += w * (colors[c] as Color).b;
      }
      if (csum > 1e-9) col.multiplyScalar(1 / csum);
      else col.copy(BEACH);
    }
    // Texture weights: same kernel, but over a stronger warp, so single cells don't show their
    // polygon outline in the ground texture. Out at sea no cell around paints land: every
    // weight is 0 and the fallback (sand) applies, so the warp noise is skipped.
    let tsum = 0;
    if (ringPaintsLand[near]) {
      const tx =
        x + 1.5 * warpAmp * warpA(x * 0.6, y * 0.6, z * 0.6) + 0.5 * warpAmp * warpB(z, x, y);
      const ty =
        y + 1.5 * warpAmp * warpB(x * 0.6, y * 0.6, z * 0.6) + 0.5 * warpAmp * warpC(z, x, y);
      const tz =
        z + 1.5 * warpAmp * warpC(x * 0.6, y * 0.6, z * 0.6) + 0.5 * warpAmp * warpA(z, x, y);
      for (const c of ring) {
        const dx = tx - (grid.centers[3 * c] as number);
        const dy = ty - (grid.centers[3 * c + 1] as number);
        const dz = tz - (grid.centers[3 * c + 2] as number);
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= colorR2) continue;
        const k = 1 - d2 / colorR2;
        const w = k * k * k * (paintsLand[c] as number);
        if (w <= 0) continue;
        tsum += w;
        for (let i = 0; i < SET_COUNT; i++)
          weights[i] = (weights[i] as number) + w * (setWeights[c * SET_COUNT + i] as number);
      }
    }
    if (tsum > 1e-9) for (let i = 0; i < SET_COUNT; i++) weights[i] = (weights[i] as number) / tsum;
    else weights[SAND_SET] = 1;

    if (h < 0) {
      // Sea floor: pale near the coast (shows through the water as turquoise), dark in the deep.
      const depth = Math.min(1, -h / (SEA_SCALE * 0.5));
      col.copy(SEABED_SHALLOW).lerp(SEABED_DEEP, Math.sqrt(depth));
    } else {
      const lat = Math.abs(y);
      const rel = h / LAND_SCALE;
      // Ranges read as rock even where the ground mesh is gentle (the shader adds slope rock and
      // the snow line per pixel).
      const rock = Math.min(1, m * m * (0.35 + 0.5 * ridge));
      col.lerp(ridge > 0.55 ? DARK_ROCK : ROCK, rock);
      blendWeights(weights, ROCK_SET, rock);
      // Beaches right at the waterline on warm coasts.
      if (rel < 0.02 && lat < 0.75) {
        const beach = (1 - rel / 0.02) * 0.6;
        col.lerp(BEACH, beach);
        blendWeights(weights, SAND_SET, beach);
      }
      // Natural variation.
      const v =
        1 + 0.14 * tint(x, y, z) + 0.05 * (Number.isNaN(fineHere) ? fine(x, y, z) : fineHere);
      col.multiplyScalar(v);
    }
    out.color = col;
    return out;
  }

  return {
    map,
    grid,
    radius,
    meshFrequency: SURFACE_MESH_SCALE * map.frequency,
    cellSpacing: spacing * radius,
    sample,
    rivers: rivers.courses,
    topRadius(x, y, z, hint) {
      const s = sample(x, y, z, hint, false);
      return radius + Math.max(0, s.height, s.water);
    },
    cellAt(x, y, z, hint) {
      return cellAtDirection(grid, x, y, z, hint ?? lastCell);
    },
  };
}
