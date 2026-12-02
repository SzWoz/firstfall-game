/**
 * Patch culling and level of detail for the globe's big meshes (ground, ocean, grid lines,
 * rivers). Visual only.
 *
 * A geometry's index is laid out in patches (regions of the sphere), level by level: all
 * patches of level 0 (full detail), then all of level 1, and so on, each level in the same patch
 * order along a space-filling curve. Every frame `ChunkCuller.update` drops the patches behind
 * the planet's horizon or outside the view frustum, picks a level for the rest from its on-screen
 * triangle size, and writes the result, merged into contiguous runs, as the geometry's draw
 * groups (the mesh must use a one-element material array, so three.js draws by groups). Neighbor
 * patches in view mostly share a level, so a frame needs a few dozen runs at most. The vertex
 * buffers are not touched.
 *
 * `chunkGeometry` lays out any triangle or line geometry in one level (patches = cells of a
 * coarse geodesic grid); `lod.ts` builds the multi-level layout of the ground and ocean meshes.
 */
import {
  BufferAttribute,
  Frustum,
  Matrix4,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type PerspectiveCamera,
} from 'three';
import { cellAtDirection, getGrid, type CellId } from '@firstfall/sim/grid';

/** Coarse grid frequency of `chunkGeometry`'s patches: 10 f^2 + 2 patches (f = 8: 642). */
const PATCH_FREQUENCY = 8;

export interface ChunkLayout {
  /** Patch count. */
  count: number;
  /** Detail levels (1 = no LOD); level l has triangles 2^l times the size of level 0. */
  levels: number;
  /** First index element and element count of patch p at level l: entry `l * count + p`. */
  starts: Uint32Array;
  counts: Uint32Array;
  /** Unit direction at the patch center, xyz. */
  dirs: Float32Array;
  /** Cosine of the patch's angular radius about `dirs` (all its vertices). */
  cosRadius: Float32Array;
  /** Largest vertex distance from the planet center in the patch. */
  maxRadius: Float32Array;
  /** Bounding sphere of each patch: center xyz, radius. */
  spheres: Float32Array;
  /** Typical triangle edge at level 0, world units (for the level choice). */
  edge: number;
}

/** Morton code of a direction quantized on a 1024^3 lattice (spatially coherent order). */
export function mortonCode(x: number, y: number, z: number): number {
  const q = (v: number) => Math.min(1023, Math.max(0, Math.floor((v * 0.5 + 0.5) * 1024)));
  const spread = (v: number) => {
    let r = 0;
    for (let b = 0; b < 10; b++) r += ((v >> b) & 1) * 2 ** (3 * b);
    return r;
  };
  return spread(q(x)) + 2 * spread(q(y)) + 4 * spread(q(z));
}

/**
 * Bounds of every patch from the vertices its index ranges use (all levels): the cone around
 * its mean direction, the largest radius and a bounding sphere.
 */
export function patchBounds(
  positions: ArrayLike<number>,
  index: ArrayLike<number>,
  count: number,
  levels: number,
  starts: Uint32Array,
  counts: Uint32Array,
): Pick<ChunkLayout, 'dirs' | 'cosRadius' | 'maxRadius' | 'spheres'> {
  const dirs = new Float32Array(3 * count);
  const cosRadius = new Float32Array(count).fill(1);
  const maxRadius = new Float32Array(count);
  const spheres = new Float32Array(4 * count);
  const each = (p: number, f: (v: number) => void) => {
    for (let l = 0; l < levels; l++) {
      const s0 = starts[l * count + p] as number;
      const s1 = s0 + (counts[l * count + p] as number);
      for (let k = s0; k < s1; k++) f(index[k] as number);
    }
  };
  for (let p = 0; p < count; p++) {
    let n = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    each(p, (v) => {
      const x = positions[3 * v] as number;
      const y = positions[3 * v + 1] as number;
      const z = positions[3 * v + 2] as number;
      const r = Math.sqrt(x * x + y * y + z * z) || 1;
      mx += x;
      my += y;
      mz += z;
      dx += x / r;
      dy += y / r;
      dz += z / r;
      n++;
    });
    if (n === 0) continue;
    const dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= dl;
    dy /= dl;
    dz /= dl;
    mx /= n;
    my /= n;
    mz /= n;
    let minCos = 1;
    let maxR = 0;
    let sr = 0;
    each(p, (v) => {
      const x = positions[3 * v] as number;
      const y = positions[3 * v + 1] as number;
      const z = positions[3 * v + 2] as number;
      const r = Math.sqrt(x * x + y * y + z * z);
      if (r > maxR) maxR = r;
      if (r > 0) minCos = Math.min(minCos, (x * dx + y * dy + z * dz) / r);
      sr = Math.max(sr, (x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2);
    });
    dirs[3 * p] = dx;
    dirs[3 * p + 1] = dy;
    dirs[3 * p + 2] = dz;
    cosRadius[p] = minCos;
    maxRadius[p] = maxR;
    spheres[4 * p] = mx;
    spheres[4 * p + 1] = my;
    spheres[4 * p + 2] = mz;
    spheres[4 * p + 3] = Math.sqrt(sr);
  }
  return { dirs, cosRadius, maxRadius, spheres };
}

/**
 * Reorders `geometry`'s index into patches (a new index attribute; same primitives) and returns
 * the one-level layout. `perPrimitive` is 3 for triangles, 2 for line segments. A non-indexed
 * geometry gets an index first.
 */
export function chunkGeometry(geometry: BufferGeometry, perPrimitive: 2 | 3): ChunkLayout {
  const pos = geometry.getAttribute('position').array as Float32Array;
  let index = geometry.getIndex()?.array as Uint32Array | Uint16Array | undefined;
  if (!index) {
    const n = pos.length / 3;
    const seq = new Uint32Array(n);
    for (let i = 0; i < n; i++) seq[i] = i;
    index = seq;
  }
  const grid = getGrid(PATCH_FREQUENCY);
  const count = grid.cellCount;
  const prims = Math.floor(index.length / perPrimitive);
  const patchOf = new Uint32Array(prims);
  const perPatch = new Uint32Array(count);
  let hint: CellId = 0;
  for (let p = 0; p < prims; p++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < perPrimitive; k++) {
      const v = index[p * perPrimitive + k] as number;
      x += pos[3 * v] as number;
      y += pos[3 * v + 1] as number;
      z += pos[3 * v + 2] as number;
    }
    hint = cellAtDirection(grid, x, y, z, hint);
    patchOf[p] = hint;
    perPatch[hint] = (perPatch[hint] as number) + 1;
  }

  // Patch order along a Morton curve over the patch centers.
  const order = Array.from({ length: count }, (_, i) => i);
  const codes = order.map((c) =>
    mortonCode(
      grid.centers[3 * c] as number,
      grid.centers[3 * c + 1] as number,
      grid.centers[3 * c + 2] as number,
    ),
  );
  order.sort((a, b) => (codes[a] as number) - (codes[b] as number));
  const slot = new Uint32Array(count);
  order.forEach((c, i) => (slot[c] = i));

  const starts = new Uint32Array(count);
  const counts = new Uint32Array(count);
  let at = 0;
  for (let i = 0; i < count; i++) {
    starts[i] = at;
    counts[i] = (perPatch[order[i] as number] as number) * perPrimitive;
    at += counts[i] as number;
  }
  const fill = starts.slice();
  const out = new Uint32Array(prims * perPrimitive);
  for (let p = 0; p < prims; p++) {
    const s = slot[patchOf[p] as number] as number;
    const o = fill[s] as number;
    for (let k = 0; k < perPrimitive; k++) out[o + k] = index[p * perPrimitive + k] as number;
    fill[s] = o + perPrimitive;
  }
  geometry.setIndex(new BufferAttribute(out, 1));
  return {
    count,
    levels: 1,
    starts,
    counts,
    ...patchBounds(pos, out, count, 1, starts, counts),
    edge: 0,
  };
}

interface Group {
  start: number;
  count: number;
  materialIndex: number;
}

export interface CullOptions {
  /** Smallest triangle edge on screen, drawing-buffer pixels (see `ChunkCuller`). Default 5. */
  minEdgePx?: number;
  /** Patches nearer than this (world units) always draw at level 0. */
  fullDetailWithin?: number;
}

const projScreen = new Matrix4();
const frustum = new Frustum();
const sphere = new Sphere();
const camPos = new Vector3();

/** Relative margin before a patch switches back to a finer level (no flicker at the edge). */
const HYSTERESIS = 1.15;

/**
 * Per-frame visibility and detail of one chunked geometry (in planet space: the mesh must sit
 * at the origin, unrotated, as the globe does). `occluderRadius`: a sphere that every patch's
 * surface lies outside of (the deepest sea floor), used for the horizon test.
 *
 * Level choice: a patch draws at the finest level whose triangle edges, at the patch's nearest
 * point, are at least `minEdgePx` drawing-buffer pixels long (level 0 when even those are), so
 * on-screen triangles stay a few pixels wide however far the camera is. Small triangles are
 * what makes far views expensive: the shading of 2x2 pixel quads and multisampled edges.
 */
export class ChunkCuller {
  /** Visible patches in the last update. */
  visible = 0;
  /** Draw groups handed to the geometry, and the pool they come from (no per-frame garbage). */
  private readonly groups: Group[] = [];
  private readonly pool: Group[] = [];
  /** Level of each patch in the last frame (for hysteresis). */
  private readonly level: Uint8Array;
  /** Visible patches of the current frame, by level (scratch). */
  private readonly byLevel: Uint32Array[];
  private readonly byLevelCount: Uint32Array;
  private readonly minEdgePx: number;
  private readonly fullDetailWithin: number;

  constructor(
    private readonly geometry: BufferGeometry,
    private readonly layout: ChunkLayout,
    private readonly occluderRadius: number,
    options: CullOptions = {},
  ) {
    geometry.clearGroups();
    this.level = new Uint8Array(layout.count);
    this.byLevel = Array.from({ length: layout.levels }, () => new Uint32Array(layout.count));
    this.byLevelCount = new Uint32Array(layout.levels);
    this.minEdgePx = options.minEdgePx ?? 5;
    this.fullDetailWithin = options.fullDetailWithin ?? 0;
  }

  /** `bufferHeight`: drawing-buffer height in pixels (for the level choice). */
  update(camera: Camera, bufferHeight: number): void {
    const L = this.layout;
    camPos.setFromMatrixPosition(camera.matrixWorld);
    const d = camPos.length();
    const ux = camPos.x / d;
    const uy = camPos.y / d;
    const uz = camPos.z / d;
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    const R = this.occluderRadius;
    // Horizon: the occluder hides a point at radius r once its angle from the camera direction
    // exceeds acos(R / d) + acos(R / r).
    const camA = d > R ? Math.acos(R / d) : Math.PI;
    // World size of one drawing-buffer pixel per unit of distance.
    const fov = (camera as PerspectiveCamera).fov ?? 45;
    const pxPerDistance = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, bufferHeight);
    const levels = L.levels;
    const lastLevel = levels - 1;
    this.byLevelCount.fill(0);
    let visible = 0;
    for (let i = 0; i < L.count; i++) {
      const r = L.maxRadius[i] as number;
      if (r === 0) continue;
      // Angle between the patch center and the camera direction, minus the patch radius.
      const cosC =
        (L.dirs[3 * i] as number) * ux +
        (L.dirs[3 * i + 1] as number) * uy +
        (L.dirs[3 * i + 2] as number) * uz;
      const limit = camA + (r > R ? Math.acos(R / r) : 0) + Math.acos(L.cosRadius[i] as number);
      if (limit < Math.PI && cosC < Math.cos(limit)) continue;
      const cx = L.spheres[4 * i] as number;
      const cy = L.spheres[4 * i + 1] as number;
      const cz = L.spheres[4 * i + 2] as number;
      const sr = L.spheres[4 * i + 3] as number;
      sphere.center.set(cx, cy, cz);
      sphere.radius = sr;
      if (!frustum.intersectsSphere(sphere)) continue;
      visible++;
      let level = 0;
      if (lastLevel > 0) {
        const near = Math.max(1e-3, Math.hypot(cx - camPos.x, cy - camPos.y, cz - camPos.z) - sr);
        if (near >= this.fullDetailWithin) {
          // Edge of a level-0 triangle in pixels at the patch's nearest point.
          const px = L.edge / (near * pxPerDistance);
          const prev = this.level[i] as number;
          while (level < lastLevel) {
            // Finer than before needs a little extra margin (no flicker at the threshold).
            const bound = level < prev ? this.minEdgePx * HYSTERESIS : this.minEdgePx;
            if (px * 2 ** level >= bound) break;
            level++;
          }
        }
      }
      this.level[i] = level;
      const list = this.byLevel[level] as Uint32Array;
      list[this.byLevelCount[level] as number] = i;
      this.byLevelCount[level] = (this.byLevelCount[level] as number) + 1;
    }
    // Runs: visible patches are listed in layout order per level, so neighbors merge.
    let n = 0;
    for (let l = 0; l < levels; l++) {
      const list = this.byLevel[l] as Uint32Array;
      const m = this.byLevelCount[l] as number;
      let runStart = -1;
      let runEnd = -1;
      for (let k = 0; k < m; k++) {
        const e = l * L.count + (list[k] as number);
        const start = L.starts[e] as number;
        const count = L.counts[e] as number;
        if (count === 0) continue;
        if (start === runEnd) runEnd += count;
        else {
          if (runStart >= 0) n = this.push(n, runStart, runEnd);
          runStart = start;
          runEnd = start + count;
        }
      }
      if (runStart >= 0) n = this.push(n, runStart, runEnd);
    }
    this.groups.length = n;
    this.geometry.groups = this.groups;
    this.visible = visible;
  }

  private push(n: number, start: number, end: number): number {
    let g = this.pool[n];
    if (!g) {
      g = { start: 0, count: 0, materialIndex: 0 };
      this.pool[n] = g;
    }
    g.start = start;
    g.count = end - start;
    this.groups[n] = g;
    return n + 1;
  }
}
