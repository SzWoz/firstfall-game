/**
 * Multi-level patch layout (see chunks.ts) for meshes on the renderer's geodesic sphere mesh
 * (`getSphereMesh(frequency)`: the ground and the ocean). Visual only.
 *
 * Patches are sub-triangles of the 20 icosahedron faces, in the faces' (i, j) vertex lattice.
 * Level l uses every 2^l-th lattice vertex of the same mesh, so all levels share one vertex
 * buffer and only the index differs. Patch borders run along lattice lines that every level
 * has, so a patch covers exactly the same region at every level; where neighbors are drawn at
 * different levels, the finer border has extra vertices that the coarser one skips (T-junctions).
 * The ground hides the tiny cracks there with skirts: strips hanging down from each patch's
 * border, as deep as the largest height difference such a vertex can make.
 */
import { BufferAttribute, type BufferGeometry } from 'three';
import { getSphereMesh } from '@firstfall/sim/grid';
import { mortonCode, patchBounds, type ChunkLayout } from './chunks';
import { WORLD_SCALE } from './surface';

/** Detail levels: triangles 1x, 2x and 4x the mesh's size. */
const LEVELS = 3;
const STEP = 2 ** (LEVELS - 1);
/** Patch side in mesh lattice steps: about this many patches along a face edge. */
const PATCHES_PER_EDGE = 8;

export interface LodOptions {
  /**
   * A level triangle is left out when every mesh vertex inside it (all levels' vertices in
   * its region) is hidden, e.g. sea floor under opaque water.
   */
  hidden?: (vertex: number) => boolean;
  /** Add skirts along the patch borders (for displaced surfaces). */
  skirts?: boolean;
}

/** Vertex id of lattice point (i, j) of every face, rebuilt from the mesh's triangle order. */
function faceLattice(frequency: number): Int32Array[] {
  const mesh = getSphereMesh(frequency);
  const n = frequency;
  const tris = mesh.triangles;
  const faces: Int32Array[] = [];
  const row = n + 1;
  let t = 0;
  for (let f = 0; f < 20; f++) {
    const ids = new Int32Array(row * row).fill(-1);
    // Same loop as the mesh builder: (i, j), (i + 1, j), (i, j + 1), then the upper triangle.
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        ids[i * row + j] = tris[t] as number;
        ids[(i + 1) * row + j] = tris[t + 1] as number;
        ids[i * row + j + 1] = tris[t + 2] as number;
        t += 3;
        if (i + j < n - 1) t += 3;
      }
    }
    faces.push(ids);
  }
  return faces;
}

/**
 * Lays out `geometry` (built on `getSphereMesh(frequency)`'s vertices, `frequency` a multiple of
 * 4) in LOD patches: a new index (and, with skirts, extra vertices appended to every
 * attribute). Returns the layout for `ChunkCuller`.
 */
export function buildLodLayout(
  geometry: BufferGeometry,
  frequency: number,
  options: LodOptions = {},
): ChunkLayout {
  const n = frequency;
  if (n % STEP !== 0) throw new Error(`LOD mesh frequency must be a multiple of ${STEP}`);
  const row = n + 1;
  const lattice = faceLattice(n);
  const pos = geometry.getAttribute('position').array as Float32Array;
  const hidden = options.hidden;

  // Patch grid per face: side S lattice steps, a multiple of the coarsest step.
  const S = STEP * Math.max(1, Math.round(n / (STEP * PATCHES_PER_EDGE)));
  const P = Math.ceil(n / S);
  const perFace = P * P * 2;
  const patchOf = (ci: number, cj: number) => {
    // (ci, cj): a triangle's centroid in lattice units.
    const pa = Math.floor(ci / S);
    const pb = Math.floor(cj / S);
    const up = ci - pa * S + (cj - pb * S) > S ? 1 : 0;
    return (pa * P + pb) * 2 + up;
  };

  // Triangles per (level, patch), as flat vertex triples.
  const total = 20 * perFace;
  const lists: number[][][] = Array.from({ length: LEVELS }, () =>
    Array.from({ length: total }, () => []),
  );
  for (let f = 0; f < 20; f++) {
    const ids = lattice[f] as Int32Array;
    const at = (i: number, j: number) => ids[i * row + j] as number;
    for (let l = 0; l < LEVELS; l++) {
      const s = 2 ** l;
      const m = n / s;
      const out = lists[l] as number[][];
      // Hidden when every lattice vertex in the triangle's region is.
      const regionHidden = (i0: number, j0: number, upper: boolean) => {
        if (!hidden) return false;
        for (let di = 0; di <= s; di++) {
          for (let dj = 0; dj <= s; dj++) {
            if (di + dj > s) continue;
            const i = upper ? i0 + s - di : i0 + di;
            const j = upper ? j0 + s - dj : j0 + dj;
            if (!hidden(at(i, j))) return false;
          }
        }
        return true;
      };
      for (let I = 0; I < m; I++) {
        for (let J = 0; J < m - I; J++) {
          const i = I * s;
          const j = J * s;
          const lower = f * perFace + patchOf(i + s / 3, j + s / 3);
          if (!regionHidden(i, j, false)) {
            (out[lower] as number[]).push(at(i, j), at(i + s, j), at(i, j + s));
          }
          if (I + J < m - 1) {
            const upper = f * perFace + patchOf(i + (2 * s) / 3, j + (2 * s) / 3);
            if (!regionHidden(i, j, true)) {
              (out[upper] as number[]).push(at(i + s, j), at(i + s, j + s), at(i, j + s));
            }
          }
        }
      }
    }
  }

  // Patch order along a Morton curve over the patch centers (shared by all levels).
  const centerOf = (p: number): [number, number, number] => {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let l = 0; l < LEVELS; l++) {
      for (const v of lists[l]?.[p] ?? []) {
        x += pos[3 * v] as number;
        y += pos[3 * v + 1] as number;
        z += pos[3 * v + 2] as number;
      }
    }
    return [x, y, z];
  };
  const patches: number[] = [];
  const codes = new Map<number, number>();
  for (let p = 0; p < total; p++) {
    if (!lists.some((lv) => (lv[p] as number[]).length > 0)) continue;
    const [x, y, z] = centerOf(p);
    const len = Math.sqrt(x * x + y * y + z * z) || 1;
    patches.push(p);
    codes.set(p, mortonCode(x / len, y / len, z / len));
  }
  patches.sort((a, b) => (codes.get(a) as number) - (codes.get(b) as number));
  const count = patches.length;

  // Skirts: for every border edge of a patch at a level, a strip hanging below it. Border edges
  // are the edges used by one triangle of that patch and level (both directions counted).
  const extraFrom: number[] = [];
  let skirtDepth = 0;
  const skirtLists: number[][][] = Array.from({ length: LEVELS }, () =>
    Array.from({ length: total }, () => []),
  );
  if (options.skirts) {
    const vertexCount = pos.length / 3;
    const radius = (v: number) => Math.hypot(pos[3 * v]!, pos[3 * v + 1]!, pos[3 * v + 2]!);
    // Depth: the largest radial gap between a coarse edge and the finer vertices along it.
    const lat = (f: number, i: number, j: number) => (lattice[f] as Int32Array)[i * row + j]!;
    for (let f = 0; f < 20; f++) {
      for (let i = 0; i + STEP <= n; i += 1) {
        for (let j = 0; j + STEP <= n - i; j += STEP) {
          // Along j (edges of every direction look alike; one direction bounds the error).
          const a = radius(lat(f, i, j));
          const b = radius(lat(f, i, j + STEP));
          for (let k = 1; k < STEP; k++) {
            const r = radius(lat(f, i, j + k));
            skirtDepth = Math.max(skirtDepth, Math.abs(r - (a + (b - a) * (k / STEP))));
          }
        }
      }
    }
    skirtDepth = Math.min(WORLD_SCALE, skirtDepth * 1.5 + 0.01 * WORLD_SCALE);
    for (let l = 0; l < LEVELS; l++) {
      for (const p of patches) {
        const tris = (lists[l] as number[][])[p] as number[];
        const uses = new Map<number, number>();
        const key = (a: number, b: number) => (a < b ? a * vertexCount + b : b * vertexCount + a);
        for (let t = 0; t < tris.length; t += 3) {
          for (let e = 0; e < 3; e++) {
            const k = key(tris[t + e] as number, tris[t + ((e + 1) % 3)] as number);
            uses.set(k, (uses.get(k) ?? 0) + 1);
          }
        }
        const skirt = (skirtLists[l] as number[][])[p] as number[];
        const lowered = new Map<number, number>();
        const low = (v: number) => {
          let w = lowered.get(v);
          if (w === undefined) {
            w = vertexCount + extraFrom.length;
            extraFrom.push(v);
            lowered.set(v, w);
          }
          return w;
        };
        for (let t = 0; t < tris.length; t += 3) {
          for (let e = 0; e < 3; e++) {
            const a = tris[t + e] as number;
            const b = tris[t + ((e + 1) % 3)] as number;
            if (uses.get(key(a, b)) !== 1) continue;
            const la = low(a);
            const lb = low(b);
            // Both windings: the strip is seen from either side.
            skirt.push(a, la, b, b, la, lb, a, b, la, b, lb, la);
          }
        }
      }
    }
    if (extraFrom.length > 0) appendSkirtVertices(geometry, extraFrom, skirtDepth);
  }

  // Index: level by level, patches in Morton order.
  let size = 0;
  for (let l = 0; l < LEVELS; l++) {
    for (const p of patches) {
      size += (lists[l] as number[][])[p]!.length + (skirtLists[l] as number[][])[p]!.length;
    }
  }
  const index = new Uint32Array(size);
  const starts = new Uint32Array(LEVELS * count);
  const counts = new Uint32Array(LEVELS * count);
  let at = 0;
  for (let l = 0; l < LEVELS; l++) {
    patches.forEach((p, slot) => {
      starts[l * count + slot] = at;
      for (const list of [(lists[l] as number[][])[p]!, (skirtLists[l] as number[][])[p]!]) {
        index.set(list, at);
        at += list.length;
      }
      counts[l * count + slot] = at - (starts[l * count + slot] as number);
    });
  }
  geometry.setIndex(new BufferAttribute(index, 1));
  const positions = geometry.getAttribute('position').array as Float32Array;

  // Typical level-0 edge: the mean over a sample of triangles.
  let edgeSum = 0;
  let edgeN = 0;
  const first = (lists[0] as number[][]).find((t) => t.length > 0) ?? [];
  for (let t = 0; t + 2 < first.length && edgeN < 300; t += 3) {
    const a = first[t] as number;
    const b = first[t + 1] as number;
    edgeSum += Math.hypot(
      positions[3 * a]! - positions[3 * b]!,
      positions[3 * a + 1]! - positions[3 * b + 1]!,
      positions[3 * a + 2]! - positions[3 * b + 2]!,
    );
    edgeN++;
  }
  return {
    count,
    levels: LEVELS,
    starts,
    counts,
    ...patchBounds(positions, index, count, LEVELS, starts, counts),
    edge: edgeN > 0 ? edgeSum / edgeN : 0,
  };
}

/** Appends copies of vertices `from` to every attribute, positions lowered by `depth`. */
function appendSkirtVertices(geometry: BufferGeometry, from: number[], depth: number): void {
  for (const [name, attr] of Object.entries(geometry.attributes)) {
    const size = attr.itemSize;
    const src = attr.array as Float32Array;
    const base = src.length / size;
    const dst = new Float32Array(src.length + from.length * size);
    dst.set(src);
    from.forEach((v, k) => {
      for (let c = 0; c < size; c++) dst[(base + k) * size + c] = src[v * size + c] as number;
      if (name === 'position') {
        const o = (base + k) * 3;
        const x = dst[o] as number;
        const y = dst[o + 1] as number;
        const z = dst[o + 2] as number;
        const r = Math.sqrt(x * x + y * y + z * z);
        const s = (r - depth) / r;
        dst[o] = x * s;
        dst[o + 1] = y * s;
        dst[o + 2] = z * s;
      }
    });
    geometry.setAttribute(name, new BufferAttribute(dst, size, attr.normalized));
  }
}
