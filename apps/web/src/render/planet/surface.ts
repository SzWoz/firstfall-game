/**
 * The continuous planet surface the globe shows, derived only from the map's per-cell data
 * (terrain, elevation, river) plus purely visual detail noise seeded by `map.detailSeed`.
 * Editing a tile therefore edits the planet. Nothing here affects gameplay.
 *
 * Height and color at any direction are a smooth kernel-weighted blend of the nearest cell and
 * its two rings of neighbors, so there are no visible cell edges; detail noise adds ridged rock
 * on mountains, soft bumps on hills and fine ground roughness.
 */
import { Color } from 'three';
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

/** Globe radius at sea level, world units. */
export const PLANET_RADIUS = 20;
/** World height of elevation 1 (highest peaks) and of elevation -1 (deepest sea floor). */
export const LAND_SCALE = 1.05;
export const SEA_SCALE = 0.7;

export interface SurfaceSample {
  /** Distance from the planet center to the ground. */
  radius: number;
  /** Ground height relative to sea level (negative under water). */
  height: number;
  color: Color;
}

export interface PlanetSurface {
  map: PlanetMap;
  grid: SphereGrid;
  /** Mean distance between neighboring cell centers (world units at sea level). */
  cellSpacing: number;
  /** Ground sample for a direction (need not be normalized). `hint` speeds up the lookup. */
  sample(x: number, y: number, z: number, hint?: CellId, withColor?: boolean): SurfaceSample;
  /** Radius of the visible top (ground or water surface) in a direction. */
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

export function createSurface(map: PlanetMap): PlanetSurface {
  const grid = getGrid(map.frequency);
  const n = grid.cellCount;
  const seed = map.detailSeed;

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
  for (let c = 0; c < n; c++) {
    const t = tiles[c] as Tile;
    const e = t.elevation;
    heights[c] = e >= 0 ? e * LAND_SCALE : e * SEA_SCALE;
    mountain[c] = t.terrain === 'mountains' || (t.terrain === 'snow' && e >= 0.45) ? 1 : 0;
    hill[c] = t.terrain === 'hills' ? 1 : 0;
    flatness[c] = t.terrain === 'plains' || t.terrain === 'swamp' || t.terrain === 'sand' ? 1 : 0;
    paintsLand[c] = isWater(t.terrain) && t.river === undefined ? 0 : 1;
    if (t.river !== undefined) {
      // A river runs through land: show the land around it (the river itself is a ribbon).
      const around = (grid.neighbors[c] as CellId[])
        .map((nb) => tiles[nb] as Tile)
        .filter((nt) => !isWater(nt.terrain));
      const col = new Color(0, 0, 0);
      for (const nt of around) col.add(landColor(nt));
      colors.push(around.length > 0 ? col.multiplyScalar(1 / around.length) : landColor(t));
    } else if (t.terrain === 'snow' && e >= 0.45) {
      // Snowy peaks: rock with snow; the shader adds snow by altitude and slope on top.
      colors.push(landColor(t).lerp(ROCK, 0.45));
    } else colors.push(landColor(t));
  }
  const rings: CellId[][] = [];
  for (let c = 0; c < n; c++) rings.push(cellsInRange(grid, c, 2));

  // Noise frequencies stay below what the surface mesh can resolve (no aliasing / blockiness).
  const ridged = makeRidgedNoise(subSeed(seed, 1), { frequency: 13, octaves: 3, gain: 0.5 });
  const bumps = makeFractalNoise(subSeed(seed, 2), { frequency: 22, octaves: 2 });
  const ground = makeFractalNoise(subSeed(seed, 3), { frequency: 7, octaves: 3 });
  const fine = makeFractalNoise(subSeed(seed, 4), { frequency: 40, octaves: 1 });
  const warpA = makeFractalNoise(subSeed(seed, 5), { frequency: 12, octaves: 2 });
  const warpB = makeFractalNoise(subSeed(seed, 6), { frequency: 12, octaves: 2 });
  const warpC = makeFractalNoise(subSeed(seed, 7), { frequency: 12, octaves: 2 });
  const tint: Noise3 = makeFractalNoise(subSeed(seed, 8), { frequency: 18, octaves: 3 });

  let lastCell: CellId = 0;
  const tmp = new Color();
  const warpAmp = spacing * 0.45;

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
    const ridge = ridged(x, y, z);
    const landish = Math.min(1, Math.max(0, h / (0.06 * LAND_SCALE) + 0.5));
    h += m * LAND_SCALE * (0.75 * ridge - 0.22) * (0.5 + 0.5 * m);
    h += hl * LAND_SCALE * 0.07 * bumps(x, y, z);
    h += LAND_SCALE * (0.035 * ground(x, y, z) * (1 - 0.6 * fl) + 0.008 * fine(x, y, z)) * landish;
    h += (1 - landish) * SEA_SCALE * 0.04 * ground(x, y, z);

    const out: SurfaceSample = { radius: PLANET_RADIUS + h, height: h, color: tmp };
    if (!withColor) return out;

    // Color: narrower kernel over domain-warped coordinates, so biome borders are organic.
    const wx = x + warpAmp * warpA(x, y, z);
    const wy = y + warpAmp * warpB(x, y, z);
    const wz = z + warpAmp * warpC(x, y, z);
    const col = new Color(0, 0, 0);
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

    if (h < 0) {
      // Sea floor: pale near the coast (shows through the water as turquoise), dark in the deep.
      const depth = Math.min(1, -h / (SEA_SCALE * 0.5));
      col.copy(SEABED_SHALLOW).lerp(SEABED_DEEP, Math.sqrt(depth));
    } else {
      const lat = Math.abs(y);
      const rel = h / LAND_SCALE;
      // Ranges read as rock even where the ground mesh is gentle (the shader adds slope rock and
      // the snow line per pixel).
      col.lerp(ridge > 0.55 ? DARK_ROCK : ROCK, Math.min(1, m * m * (0.35 + 0.5 * ridge)));
      // Beaches right at the waterline on warm coasts.
      if (rel < 0.02 && lat < 0.75) col.lerp(BEACH, (1 - rel / 0.02) * 0.6);
      // Natural variation.
      const v = 1 + 0.14 * tint(x, y, z) + 0.05 * fine(x, y, z);
      col.multiplyScalar(v);
    }
    out.color = col;
    return out;
  }

  return {
    map,
    grid,
    cellSpacing: spacing * PLANET_RADIUS,
    sample,
    topRadius(x, y, z, hint) {
      return Math.max(PLANET_RADIUS, sample(x, y, z, hint, false).radius);
    },
    cellAt(x, y, z, hint) {
      return cellAtDirection(grid, x, y, z, hint ?? lastCell);
    },
  };
}
