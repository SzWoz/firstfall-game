/**
 * The battlefield ground, built on the same principle as the globe: first a continuous height
 * and texture field, then the hex grid draped over it. Visual only; gameplay reads the cells.
 *
 * Every field cell (and every "virtual" cell of a margin around the field, which copies the
 * nearest field cell's patch) gets target values from its data: the source map tile's elevation
 * and terrain (hills and mountains domed over their whole patch, water deep), `high` cells
 * raised, river cells carved into a channel, swamp `slow` cells sunk into pools. The base height
 * is blurred on the cell lattice so patches meet in soft slopes; at every mesh vertex the cell
 * values are blended with smooth kernels (domain-warped for texture weights and the river) and
 * seeded detail noise adds ridges, bumps and fine roughness. The margin rises into hills that
 * fade into the fog. Built once per field and cached by its fingerprint.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Matrix4,
  Ray,
  Vector3,
  type Intersection,
  type Mesh,
  type Raycaster,
} from 'three';
import { cellIdOf } from '@firstfall/sim/battle/field';
import { hexDistance, type Axial } from '@firstfall/sim/battle/hexgrid';
import { cellLatitude, getGrid } from '@firstfall/sim/grid';
import { makeFractalNoise, makeRidgedNoise, subSeed } from '@firstfall/sim/noise';
import type { BattleCell, BattleCellId, BattleField, PlanetMap, Tile } from '@firstfall/sim/types';
import { SET_COUNT } from '../planet/surface';
import { ROCK_SET, SAND_SET, SNOW_SET, TERRAIN_SET, TEXTURE_SETS } from '../terrain/looks';

const SQRT3 = Math.sqrt(3);
/**
 * World units per field unit. Everything on the battlefield (ground, water, grid, decor,
 * structures, squads, overlays) is built in field units, where a hex has circumradius 1, and
 * drawn in one group scaled by this (`BattleView`), so a hex is 2 world units from center to
 * corner; the camera, fog and sky are in world units.
 */
export const BATTLE_HEX_SIZE = 2;
/** World height of map elevation 1 (also the shader's land scale: rock and snow lines). */
export const BATTLE_ELEV_SCALE = 4;
/** Half the side of the ground mesh (world units; the field reaches about 24 from its center). */
export const BATTLE_GROUND_HALF = 64;
/** Distance between ground mesh vertices. */
const STEP = 0.4;
/** Virtual cells around the field (axial box half-size). */
const BOX = 64;

const setIndex = (key: string) => TEXTURE_SETS.findIndex((s) => s.key === key);
const MUD_SET = setIndex('mud');
const HILLS_SET = setIndex('hills');
const GRASS_SET = setIndex('grass');

/** World x, z of an axial hex center (pointy-top hexes of circumradius 1). */
export function axialToWorld(q: number, r: number): [number, number] {
  return [SQRT3 * (q + r / 2), 1.5 * r];
}

/** Nearest axial hex to a world point. */
export function worldToAxial(x: number, z: number): Axial {
  const fr = z / 1.5;
  const fq = x / SQRT3 - fr / 2;
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { q: q + 0, r: r + 0 };
}

/** Visual-only per-cell inputs of the field (map tile data the field doesn't carry). */
export interface TerrainSource {
  /** The map tile of each patch. */
  tiles: (Tile | undefined)[];
  /** |latitude| of the defended tile (0 equator, 1 pole): snow line. */
  latitude: number;
  seed: number;
}

export function terrainSource(field: BattleField, map: PlanetMap | undefined): TerrainSource {
  if (!map) return { tiles: field.patches.map(() => undefined), latitude: 0.3, seed: 1 };
  const at = field.patches[0]?.mapCell ?? 0;
  return {
    tiles: field.patches.map((p) => map.tiles[p.mapCell]),
    latitude: Math.abs(cellLatitude(getGrid(map.frequency), at)),
    seed: (map.detailSeed ^ Math.imul(at + 1, 0x9e3779b1)) >>> 0,
  };
}

/** What the margin and the decorations need to know about a (virtual) cell. */
export interface VirtualCell {
  q: number;
  r: number;
  /** The field cell, or for margin cells the nearest field cell's data. */
  cell: BattleCell;
  /** Field cell id; undefined in the margin. */
  id: BattleCellId | undefined;
  /** Hex steps from the field (0 inside). */
  dist: number;
  tile: Tile | undefined;
}

export interface BattleTerrain {
  field: BattleField;
  latitude: number;
  seed: number;
  /** Vertices per side of the ground grid. */
  n: number;
  ground: BufferGeometry;
  /** River, pool and sea surfaces (only where water covers the ground). */
  water: BufferGeometry;
  /** Hex grid outlines draped on the ground. */
  lines: BufferGeometry;
  /** Ground height (bilinear over the mesh grid). */
  height(x: number, z: number): number;
  /** Water surface height, or -Infinity where there is none. */
  waterAt(x: number, z: number): number;
  /** Visible top: ground or water. */
  top(x: number, z: number): number;
  /** Ground height at a field cell's center. */
  cellTop(id: BattleCellId): number;
  /** Every field and margin cell (margin cells up to `maxDist` steps out), for decorations. */
  cells: VirtualCell[];
  /** River cells where the river is shallow enough to wade (a stony ford, one per patch). */
  fords: Set<BattleCellId>;
  /** Draped hex patches for overlays (cells' hexes slightly inset, lifted above the ground). */
  drape(cells: readonly BattleCellId[], inset?: number, lift?: number): BufferGeometry;
}

/** Cubic falloff kernel weight (0 beyond r2). */
const kern = (d2: number, r2: number) => {
  if (d2 >= r2) return 0;
  const k = 1 - d2 / r2;
  return k * k;
};

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** In-patch lift by terrain (`d`: distance from the patch center / patch radius). */
function terrainLift(cell: BattleCell, d: number): number {
  switch (cell.terrain) {
    case 'hills':
      return 1.1 * (1 - 0.55 * d * d);
    case 'mountains':
      return 2.0 * (1 - 0.45 * d * d);
    case 'snow':
      return 0.3;
    case 'forest':
      return 0.15;
    case 'swamp':
      return -0.1;
    default:
      return 0;
  }
}

function buildTerrain(field: BattleField, src: TerrainSource): BattleTerrain {
  const W = 2 * BOX + 1;
  const vi = (q: number, r: number) => (r + BOX) * W + (q + BOX);
  const count = W * W;
  const R = field.patchRadius;

  // 1. Nearest field cell of every virtual cell (BFS over the axial box).
  const near = new Int32Array(count).fill(-1);
  const dist = new Int32Array(count).fill(-1);
  const queue: number[] = [];
  for (let r = -BOX; r <= BOX; r++)
    for (let q = -BOX; q <= BOX; q++) {
      const id = cellIdOf(field, { q, r });
      if (id === undefined) continue;
      near[vi(q, r)] = id;
      dist[vi(q, r)] = 0;
      queue.push(vi(q, r));
    }
  const DQ = [1, 0, -1, -1, 0, 1];
  const DR = [0, 1, 1, 0, -1, -1];
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head] as number;
    const q = (v % W) - BOX;
    const r = Math.floor(v / W) - BOX;
    for (let k = 0; k < 6; k++) {
      const nq = q + (DQ[k] as number);
      const nr = r + (DR[k] as number);
      if (nq < -BOX || nq > BOX || nr < -BOX || nr > BOX) continue;
      const nv = vi(nq, nr);
      if (dist[nv] !== -1) continue;
      dist[nv] = (dist[v] as number) + 1;
      near[nv] = near[v] as number;
      queue.push(nv);
    }
  }

  const centers = field.patches.map((p) => ({
    q: (p.center % field.span) - field.offset,
    r: Math.floor(p.center / field.span) - field.offset,
  }));

  // 2. Per virtual cell targets.
  const base = new Float32Array(count);
  const high = new Float32Array(count);
  const mount = new Float32Array(count);
  const hill = new Float32Array(count);
  const flat = new Float32Array(count);
  const blocked = new Float32Array(count);
  const river = new Float32Array(count);
  const pool = new Float32Array(count);
  const ford = new Float32Array(count);
  const outer = new Float32Array(count);
  const splat = new Float32Array(count * SET_COUNT);
  const cells: VirtualCell[] = [];
  const fords = new Set<BattleCellId>();
  // Fords: the river cell nearest to each patch center.
  field.patches.forEach((p, i) => {
    let best: BattleCellId | undefined;
    let bestD = Infinity;
    field.cells.forEach((c, id) => {
      if (!c || c.patch !== i || !c.river) return;
      const a = { q: c.q, r: c.r };
      const d = hexDistance(a, centers[i] as Axial) * 100 + id / 1e4;
      if (d < bestD) {
        bestD = d;
        best = id;
      }
    });
    if (best !== undefined && p) fords.add(best);
  });

  for (let r = -BOX; r <= BOX; r++)
    for (let q = -BOX; q <= BOX; q++) {
      const v = vi(q, r);
      const fid = near[v] as number;
      const c = field.cells[fid] as BattleCell;
      const d = dist[v] as number;
      const real = d === 0;
      const tile = src.tiles[c.patch];
      if (d <= 14) cells.push({ q, r, cell: c, id: real ? fid : undefined, dist: d, tile });
      const center = centers[c.patch] as Axial;
      const dp = Math.min(1.4, hexDistance({ q, r }, center) / R);
      let e = (tile?.elevation ?? (c.blocked ? -0.2 : 0.1)) * BATTLE_ELEV_SCALE;
      if (c.blocked) {
        e = Math.min(e, -0.9) - 0.04 * d;
        blocked[v] = 1;
      } else {
        e = Math.max(e, 0.35) + terrainLift(c, dp);
      }
      base[v] = e;
      if (real && c.high) high[v] = 1;
      if (real && c.river) river[v] = 1;
      if (real && fords.has(fid)) ford[v] = 1;
      if (real && c.slow && !c.river && c.terrain === 'swamp') pool[v] = 1;
      const isMountain =
        c.terrain === 'mountains' || (c.terrain === 'snow' && (tile?.elevation ?? 0) >= 0.45);
      mount[v] = isMountain ? 1 : 0;
      hill[v] = c.terrain === 'hills' ? 1 : 0;
      flat[v] =
        c.terrain === 'plains' || c.terrain === 'sand' || c.terrain === 'swamp' || tile?.district
          ? 1
          : 0;
      outer[v] = smooth(1, 16, d);
      // Texture weights.
      const w = (set: number, k: number) => {
        splat[v * SET_COUNT + set] = (splat[v * SET_COUNT + set] as number) + k;
      };
      const set = TERRAIN_SET[c.terrain];
      const two = (a: number, ka: number, b: number) => {
        w(a, ka);
        w(b, 1 - ka);
      };
      if (c.blocked) w(SAND_SET, 1);
      else if (isMountain && c.terrain === 'snow') two(SNOW_SET, 0.6, ROCK_SET);
      else if (set !== null) {
        if (real && c.river) two(MUD_SET, 0.55, set);
        else if (real && c.slow && c.terrain !== 'snow') two(MUD_SET, 0.6, set);
        else if (real && c.high && c.terrain === 'plains') two(HILLS_SET, 0.5, set);
        // Nest ground spreads from the nest outwards and thins into mud towards the edge.
        else if (c.terrain === 'alienNest')
          two(set, Math.min(1, Math.max(0.1, 1.25 - dp)), MUD_SET);
        else w(set, 1);
      } else w(GRASS_SET, 1);
    }

  // Rivers that reach the field's edge flow on into the margin.
  field.cells.forEach((c) => {
    if (!c?.river) return;
    for (let k = 0; k < 6; k++) {
      const back =
        field.cells[
          cellIdOf(field, { q: c.q + (DQ[k] as number), r: c.r + (DR[k] as number) }) ?? -1
        ];
      const o = (k + 3) % 6;
      if (
        !back?.river ||
        cellIdOf(field, { q: c.q + (DQ[o] as number), r: c.r + (DR[o] as number) }) !== undefined
      )
        continue;
      for (let step = 1; step <= 16; step++) {
        const q = c.q + (DQ[o] as number) * step;
        const r = c.r + (DR[o] as number) * step;
        if (q < -BOX || q > BOX || r < -BOX || r > BOX) break;
        if (!blocked[vi(q, r)]) river[vi(q, r)] = 1;
      }
    }
  });

  // 3. Blur the base height on the lattice (soft slopes between patches).
  let cur = base;
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float32Array(count);
    for (let r = -BOX; r <= BOX; r++)
      for (let q = -BOX; q <= BOX; q++) {
        let s = 0;
        let n = 0;
        const v = vi(q, r);
        for (let k = 0; k < 6; k++) {
          const nq = q + (DQ[k] as number);
          const nr = r + (DR[k] as number);
          if (nq < -BOX || nq > BOX || nr < -BOX || nr > BOX) continue;
          // Land blurs with land and sea with sea: the coast is shaped per vertex.
          const nv = vi(nq, nr);
          if (blocked[nv] !== blocked[v]) continue;
          s += cur[nv] as number;
          n++;
        }
        if (n === 0) {
          next[v] = cur[v] as number;
          continue;
        }
        next[v] = 0.4 * (cur[v] as number) + (0.6 * s) / n;
      }
    cur = next;
  }
  const baseBlur = cur;
  for (let v = 0; v < count; v++)
    if (!blocked[v] && (dist[v] as number) === 0)
      baseBlur[v] = Math.max(0.3, baseBlur[v] as number);

  // 4. Detail noise (visual only), in world units.
  const seed = src.seed;
  const ridged = makeRidgedNoise(subSeed(seed, 11), { frequency: 0.16, octaves: 4, gain: 0.5 });
  const bumps = makeFractalNoise(subSeed(seed, 12), { frequency: 0.22, octaves: 3 });
  const ground = makeFractalNoise(subSeed(seed, 13), { frequency: 0.12, octaves: 3 });
  const fine = makeFractalNoise(subSeed(seed, 14), { frequency: 0.9, octaves: 2 });
  const hillsFar = makeFractalNoise(subSeed(seed, 15), { frequency: 0.05, octaves: 3 });
  const warpA = makeFractalNoise(subSeed(seed, 16), { frequency: 0.18, octaves: 2 });
  const warpB = makeFractalNoise(subSeed(seed, 17), { frequency: 0.18, octaves: 2 });
  const poolNoise = makeFractalNoise(subSeed(seed, 18), { frequency: 0.6, octaves: 2 });

  const n = Math.round((2 * BATTLE_GROUND_HALF) / STEP) + 1;
  const nv = n * n;
  const pos = new Float32Array(3 * nv);
  const heights = new Float32Array(nv);
  const waters = new Float32Array(nv);
  const colors = new Float32Array(3 * nv);
  const splatA = new Float32Array(4 * nv);
  const splatB = new Float32Array(4 * nv);
  const wetAttr = new Float32Array(nv);
  const weights = new Float32Array(SET_COUNT);
  const col = new Color();
  const SEA_SHALLOW = new Color('#6f9c8c');
  const SEA_DEEP = new Color('#0b2235');
  const RING: [number, number][] = [];
  for (let dr = -2; dr <= 2; dr++)
    for (let dq = -2; dq <= 2; dq++)
      if (hexDistance({ q: 0, r: 0 }, { q: dq, r: dr }) <= 2) RING.push([dq, dr]);
  const WIDE = 2.7 ** 2;
  // Unnormalized kernels for cell flags (a normalized narrow kernel snaps to hex outlines).
  const MID = 2.6 ** 2;
  const NARROW = 2.0 ** 2;
  const TEX = 3.0 ** 2;

  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const x = -BATTLE_GROUND_HALF + i * STEP;
      const z = -BATTLE_GROUND_HALF + j * STEP;
      const a = worldToAxial(x, z);
      const wx = x + 0.9 * warpA(x, 0, z);
      const wz = z + 0.9 * warpB(x, 0, z);
      const rx = x + 0.45 * warpA(z, 3.1, x);
      const rz = z + 0.45 * warpB(z, 3.1, x);
      let ws = 0;
      let m = 0;
      let hl = 0;
      let fl = 0;
      let bl = 0;
      let blw = 0;
      let wsw = 0;
      let bLand = 0;
      let wLand = 0;
      let bSea = 0;
      let wSea = 0;
      let ou = 0;
      let hi = 0;
      let po = 0;
      let rv = 0;
      let fo = 0;
      let ts = 0;
      weights.fill(0);
      for (const [dq, dr] of RING) {
        const q = a.q + dq;
        const r = a.r + dr;
        if (q < -BOX || q > BOX || r < -BOX || r > BOX) continue;
        const v = vi(q, r);
        const [cx, cz] = axialToWorld(q, r);
        const d2 = (x - cx) ** 2 + (z - cz) ** 2;
        const w = kern(d2, WIDE);
        if (w > 0) {
          ws += w;
          const isSea = blocked[v] as number;
          if (isSea) {
            bSea += w * (baseBlur[v] as number);
            wSea += w;
          } else {
            bLand += w * (baseBlur[v] as number);
            wLand += w;
          }
          m += w * (mount[v] as number);
          hl += w * (hill[v] as number);
          fl += w * (flat[v] as number);
          bl += w * (blocked[v] as number);
          ou += w * (outer[v] as number);
        }
        const wm = kern(d2, MID);
        if (wm > 0) {
          hi += wm * (high[v] as number);
        }
        const ww = kern((wx - cx) ** 2 + (wz - cz) ** 2, WIDE);
        if (ww > 0) {
          wsw += ww;
          blw += ww * (blocked[v] as number);
        }
        const wp = kern((wx - cx) ** 2 + (wz - cz) ** 2, MID);
        if (wp > 0) {
          po += wp * (pool[v] as number);
        }
        const wr = kern((rx - cx) ** 2 + (rz - cz) ** 2, NARROW);
        if (wr > 0) {
          rv += wr * (river[v] as number);
          fo += wr * (ford[v] as number);
        }
      }
      // Texture weights: a wide kernel around a strongly warped point (organic biome borders,
      // not patch outlines).
      const tx = x + 1.7 * warpA(x * 0.5, 7.7, z * 0.5) + 0.5 * warpB(z, 1.3, x);
      const tz = z + 1.7 * warpB(x * 0.5, 7.7, z * 0.5) + 0.5 * warpA(z, 1.3, x);
      const at = worldToAxial(tx, tz);
      for (const [dq, dr] of RING) {
        const q = at.q + dq;
        const r = at.r + dr;
        if (q < -BOX || q > BOX || r < -BOX || r > BOX) continue;
        const v = vi(q, r);
        const [cx, cz] = axialToWorld(q, r);
        const wt = kern((tx - cx) ** 2 + (tz - cz) ** 2, TEX);
        if (wt > 0) {
          const c3 = wt * wt;
          ts += c3;
          for (let s = 0; s < SET_COUNT; s++)
            weights[s] = (weights[s] as number) + c3 * (splat[v * SET_COUNT + s] as number);
        }
      }
      if (ws > 0) {
        m /= ws;
        hl /= ws;
        fl /= ws;
        bl /= ws;
        ou /= ws;
      }
      // Coastline: land keeps its own height up to a warped shore, then drops to the sea floor.
      if (wsw > 0) blw /= wsw;
      const landB = wLand > 0 ? bLand / wLand : -0.9;
      const seaB = wSea > 0 ? bSea / wSea : landB - 1.2;
      const land = wLand > 0 ? (wSea > 0 ? smooth(0.32, 0.6, 1 - blw) : 1) : 0;
      let b = seaB + (landB - seaB) * land;
      const bp = bumps(x, 0, z);
      const rg = m > 0.01 ? ridged(x, 0, z) : 0;
      const g = ground(x, 0, z);
      const fn = fine(x, 0, z);
      let h = b;
      h += 0.65 * smooth(0.3, 1.9, hi) * (0.85 + 0.3 * bp);
      h += m * (2.6 * rg - 0.7);
      h += hl * 0.35 * bp;
      h += land * (0.22 * g * (1 - 0.6 * fl) + 0.035 * fn);
      // The margin rises into hills that close the view (rivers keep their valley).
      const rise =
        ou * land * (1.0 + 3.4 * (0.5 + 0.5 * hillsFar(x, 0, z))) +
        ou * (1 - land) * 0.6 * hillsFar(z, 0, x);
      h += rise * (1 - 0.85 * smooth(0.05, 0.9, rv));
      b += rise * (1 - 0.85 * smooth(0.05, 0.9, rv));
      const channel = smooth(0.35, 0.9, rv);
      const fordK = smooth(0.3, 0.8, fo);
      const poolK = smooth(0.95, 1.3, 0.5 * po + 0.8 * poolNoise(x, 0, z));
      // Water stands a little below the dry ground around it (before carving).
      const localWater = b + land * 0.22 * g * (1 - 0.6 * fl) - 0.16;
      h -= channel * (0.62 - 0.44 * fordK) + poolK * 0.4;
      let water = -Infinity;
      if (channel > 0.01 || poolK > 0.01) water = localWater - (poolK > channel ? 0.04 : 0);
      if (land < 0.98 || h < 0) water = Math.max(water, 0);
      heights[k] = h;
      waters[k] = water;
      pos[3 * k] = x;
      pos[3 * k + 1] = h;
      pos[3 * k + 2] = z;
      // Texture weights: rock in ranges, sand on shores, mud along the water.
      if (ts > 1e-9) for (let s = 0; s < SET_COUNT; s++) weights[s] = (weights[s] as number) / ts;
      else weights[GRASS_SET] = 1;
      const blend = (set: number, t: number) => {
        if (t <= 0) return;
        for (let s = 0; s < SET_COUNT; s++) weights[s] = (weights[s] as number) * (1 - t);
        weights[set] = (weights[set] as number) + t;
      };
      blend(ROCK_SET, Math.min(1, m * m * (0.3 + 0.6 * rg)));
      if (water > -Infinity && bl > 0.02) blend(SAND_SET, smooth(0.7, 0.05, h) * 0.8);
      const wet = Math.max(smooth(0.1, 0.7, rv), smooth(0.3, 0.8, po));
      blend(MUD_SET, 0.5 * wet);
      wetAttr[k] = wet;
      splatA.set([weights[0] ?? 0, weights[1] ?? 0, weights[2] ?? 0, weights[3] ?? 0], 4 * k);
      splatB.set([weights[4] ?? 0, weights[5] ?? 0, weights[6] ?? 0, weights[7] ?? 0], 4 * k);
      const depth = Math.min(1, Math.max(0, -h / 2.5));
      col.copy(SEA_SHALLOW).lerp(SEA_DEEP, Math.sqrt(depth));
      colors.set([col.r, col.g, col.b], 3 * k);
    }

  const index = new Uint32Array((n - 1) * (n - 1) * 6);
  let t = 0;
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a0 = j * n + i;
      const a1 = a0 + 1;
      const b0 = a0 + n;
      const b1 = b0 + 1;
      index.set([a0, b0, a1, a1, b0, b1], t);
      t += 6;
    }
  const groundGeo = new BufferGeometry();
  groundGeo.setAttribute('position', new BufferAttribute(pos, 3));
  groundGeo.setAttribute('color', new BufferAttribute(colors, 3));
  groundGeo.setAttribute('splatA', new BufferAttribute(splatA, 4));
  groundGeo.setAttribute('splatB', new BufferAttribute(splatB, 4));
  groundGeo.setAttribute('wet', new BufferAttribute(wetAttr, 1));
  groundGeo.setIndex(new BufferAttribute(index, 1));
  groundGeo.computeVertexNormals();
  groundGeo.computeBoundingSphere();
  groundGeo.computeBoundingBox();

  // Water: the grid at the water level, only quads where water covers some ground.
  const wpos = new Float32Array(3 * nv);
  const wdepth = new Float32Array(nv);
  for (let k = 0; k < nv; k++) {
    const wl = waters[k] as number;
    const h = heights[k] as number;
    const y = wl === -Infinity ? h - 0.3 : wl;
    wpos[3 * k] = pos[3 * k] as number;
    wpos[3 * k + 1] = y;
    wpos[3 * k + 2] = pos[3 * k + 2] as number;
    wdepth[k] = y - h;
  }
  const windex: number[] = [];
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a0 = j * n + i;
      const q = [a0, a0 + 1, a0 + n, a0 + n + 1];
      if (q.some((v) => (wdepth[v] as number) > 0))
        windex.push(a0, a0 + n, a0 + 1, a0 + 1, a0 + n, a0 + n + 1);
    }
  const waterGeo = new BufferGeometry();
  waterGeo.setAttribute('position', new BufferAttribute(wpos, 3));
  waterGeo.setAttribute('depth', new BufferAttribute(wdepth, 1));
  const wn = new Float32Array(3 * nv);
  for (let k = 0; k < nv; k++) wn[3 * k + 1] = 1;
  waterGeo.setAttribute('normal', new BufferAttribute(wn, 3));
  waterGeo.setIndex(windex);
  waterGeo.computeBoundingSphere();

  const sampleGrid = (arr: Float32Array, x: number, z: number) => {
    const fx = Math.min(n - 1.001, Math.max(0, (x + BATTLE_GROUND_HALF) / STEP));
    const fz = Math.min(n - 1.001, Math.max(0, (z + BATTLE_GROUND_HALF) / STEP));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const w = fz - j;
    const k = j * n + i;
    const h00 = arr[k] as number;
    const h10 = arr[k + 1] as number;
    const h01 = arr[k + n] as number;
    const h11 = arr[k + n + 1] as number;
    // Same split as the mesh triangles (a0, b0, a1) / (a1, b0, b1).
    if (u + w <= 1) return h00 + (h10 - h00) * u + (h01 - h00) * w;
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - w);
  };
  const height = (x: number, z: number) => sampleGrid(heights, x, z);
  // Water level with -9 standing in for "none" (so it interpolates).
  const finiteWater = waters.map((w) => (w === -Infinity ? -9 : w));
  const waterAtFast = (x: number, z: number) => {
    const wl = sampleGrid(finiteWater, x, z);
    return wl < -8 ? -Infinity : wl;
  };
  const top = (x: number, z: number) => Math.max(height(x, z), waterAtFast(x, z));
  const cellXZ = (id: BattleCellId): [number, number] => {
    const q = (id % field.span) - field.offset;
    const r = Math.floor(id / field.span) - field.offset;
    return axialToWorld(q, r);
  };
  const cellTop = (id: BattleCellId) => {
    const [x, z] = cellXZ(id);
    return top(x, z);
  };

  // Grid lines: each shared edge once, subdivided so it follows the relief.
  const SUB = 5;
  const lp: number[] = [];
  const corner = (cx: number, cz: number, k: number, s = 1): [number, number] => {
    const ang = (Math.PI / 180) * (30 + 60 * k);
    return [cx + s * Math.cos(ang), cz + s * Math.sin(ang)];
  };
  field.cells.forEach((c, id) => {
    if (!c) return;
    const [cx, cz] = axialToWorld(c.q, c.r);
    for (let dir = 0; dir < 6; dir++) {
      const nq = c.q + (DQ[dir] as number);
      const nr = c.r + (DR[dir] as number);
      const nb = cellIdOf(field, { q: nq, r: nr });
      if (nb !== undefined && nb < id) continue;
      const [ax, az] = corner(cx, cz, dir - 1);
      const [bx, bz] = corner(cx, cz, dir);
      for (let s = 0; s < SUB; s++) {
        const t0 = s / SUB;
        const t1 = (s + 1) / SUB;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;
        lp.push(x0, top(x0, z0) + 0.05, z0, x1, top(x1, z1) + 0.05, z1);
      }
    }
  });
  const lines = new BufferGeometry();
  lines.setAttribute('position', new BufferAttribute(new Float32Array(lp), 3));
  lines.computeBoundingSphere();

  const drape = (ids: readonly BattleCellId[], inset = 0.93, lift = 0.07) => {
    const p: number[] = [];
    const idx: number[] = [];
    const RINGS = 3;
    for (const id of ids) {
      const [cx, cz] = cellXZ(id);
      const b0 = p.length / 3;
      p.push(cx, top(cx, cz) + lift, cz);
      for (let ring = 1; ring <= RINGS; ring++) {
        const s = (inset * ring) / RINGS;
        for (let k = 0; k < 12; k++) {
          // Corners and edge midpoints, alternating.
          const ka = Math.floor(k / 2);
          let x: number;
          let z: number;
          if (k % 2 === 0) [x, z] = corner(cx, cz, ka, s);
          else {
            const [x0, z0] = corner(cx, cz, ka, s);
            const [x1, z1] = corner(cx, cz, ka + 1, s);
            x = (x0 + x1) / 2;
            z = (z0 + z1) / 2;
          }
          p.push(x, top(x, z) + lift, z);
        }
      }
      const at = (ring: number, k: number) =>
        ring === 0 ? b0 : b0 + 1 + (ring - 1) * 12 + (k % 12);
      for (let k = 0; k < 12; k++) idx.push(b0, at(1, k + 1), at(1, k));
      for (let ring = 1; ring < RINGS; ring++)
        for (let k = 0; k < 12; k++)
          idx.push(
            at(ring, k),
            at(ring, k + 1),
            at(ring + 1, k),
            at(ring, k + 1),
            at(ring + 1, k + 1),
            at(ring + 1, k),
          );
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  };

  return {
    field,
    latitude: src.latitude,
    seed,
    n,
    ground: groundGeo,
    water: waterGeo,
    lines,
    height,
    waterAt: waterAtFast,
    top,
    cellTop,
    cells,
    fords,
    drape,
  };
}

// ---------------------------------------------------------------------------------------------
// Cache: a field is cloned with every round's battle state, so terrains are keyed by content.

const keys = new WeakMap<BattleField, string>();
const cache = new Map<string, BattleTerrain>();
const CACHE_SIZE = 3;

/** Fingerprint of a field's layout (cells and patches; it never changes during a battle). */
export function fieldKey(field: BattleField): string {
  let k = keys.get(field);
  if (k === undefined) {
    let h = 2166136261;
    for (const c of field.cells) {
      const v = c
        ? 1 +
          (c.patch << 1) +
          (c.high ? 64 : 0) +
          (c.river ? 128 : 0) +
          (c.blocked ? 256 : 0) +
          (c.slow ? 512 : 0)
        : 0;
      h = Math.imul(h ^ v, 16777619);
    }
    k = `${field.patches.map((p) => p.mapCell).join(',')}:${field.span}:${h >>> 0}`;
    keys.set(field, k);
  }
  return k;
}

/** The terrain of a field, built (and cached) on first use. */
export function battleTerrain(field: BattleField, map: PlanetMap | undefined): BattleTerrain {
  const key = fieldKey(field);
  let t = cache.get(key);
  if (!t) {
    t = buildTerrain(field, terrainSource(field, map));
    cache.set(key, t);
    while (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value as string;
      const old = cache.get(oldest);
      cache.delete(oldest);
      old?.ground.dispose();
      old?.water.dispose();
      old?.lines.dispose();
    }
  }
  return t;
}

/** The terrain already built for a field, if any (no build). */
export function knownTerrain(field: BattleField): BattleTerrain | undefined {
  return cache.get(fieldKey(field));
}

const tmpPoint = new Vector3();
const tmpRay = new Ray();
const tmpInverse = new Matrix4();

/**
 * Raycast for the ground mesh: marches the ray over the height field (ground or water top) and
 * refines the crossing, instead of testing the mesh's 200k triangles on every pointer event.
 */
export function terrainRaycast(t: BattleTerrain): Mesh['raycast'] {
  return function (this: Mesh, raycaster: Raycaster, intersects: Intersection[]) {
    // March in field units (the mesh's object space, see BATTLE_HEX_SIZE).
    const scale = this.matrixWorld.getMaxScaleOnAxis();
    const ray = tmpRay.copy(raycaster.ray).applyMatrix4(tmpInverse.copy(this.matrixWorld).invert());
    const above = (d: number) => {
      ray.at(d, tmpPoint);
      return tmpPoint.y - t.top(tmpPoint.x, tmpPoint.z);
    };
    const far = Math.min(raycaster.far / scale, 600);
    let d0 = Math.max(raycaster.near / scale, 0);
    if (above(d0) < 0) return;
    const step = 0.3;
    for (let d = d0 + step; d <= far; d += step) {
      if (above(d) >= 0) {
        d0 = d;
        continue;
      }
      let lo = d0;
      let hi = d;
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        if (above(mid) >= 0) lo = mid;
        else hi = mid;
      }
      const point = ray.at(hi, new Vector3());
      if (Math.abs(point.x) > BATTLE_GROUND_HALF || Math.abs(point.z) > BATTLE_GROUND_HALF) return;
      point.applyMatrix4(this.matrixWorld);
      intersects.push({ distance: raycaster.ray.origin.distanceTo(point), point, object: this });
      return;
    }
  };
}
