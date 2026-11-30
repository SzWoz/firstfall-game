/**
 * Geodesic grid on the unit sphere (a Goldberg polyhedron): the vertices of an icosahedron whose
 * faces are subdivided `frequency` times become cell centers. Every cell is a hexagon except
 * exactly 12 pentagons (the original icosahedron corners). Cell count = 10 * frequency^2 + 2.
 *
 * Cells are identified by a dense integer `CellId` (0 .. cellCount - 1). The grid is derived
 * purely from `frequency` with +, -, *, / and sqrt only (all correctly rounded in IEEE 754), so it
 * is bit-identical in every JS engine. It is never stored in GameState: `getGrid(frequency)`
 * builds it once and caches it per module.
 *
 * Orientation: +y is the planet's north pole.
 */

export type CellId = number;

export type Vec3 = readonly [x: number, y: number, z: number];

export interface SphereGrid {
  frequency: number;
  cellCount: number;
  /** Unit-length cell centers, xyz interleaved (length 3 * cellCount). */
  centers: Float64Array;
  /** Triangles of the subdivided icosahedron (cell ids, CCW seen from outside), 3 per triangle. */
  triangles: Int32Array;
  /** Neighbors of each cell in counter-clockwise order (seen from outside). 5 or 6 each. */
  neighbors: readonly (readonly CellId[])[];
  /**
   * For each cell, the triangle indices around it in the same order as `neighbors`:
   * triangle k lies between neighbors[k] and neighbors[k + 1].
   */
  cellTriangles: readonly (readonly number[])[];
}

const PHI = (1 + Math.sqrt(5)) / 2;

/** Icosahedron corner directions (not normalized). */
const ICOSA_VERTICES: readonly Vec3[] = [
  [-1, PHI, 0],
  [1, PHI, 0],
  [-1, -PHI, 0],
  [1, -PHI, 0],
  [0, -1, PHI],
  [0, 1, PHI],
  [0, -1, -PHI],
  [0, 1, -PHI],
  [PHI, 0, -1],
  [PHI, 0, 1],
  [-PHI, 0, -1],
  [-PHI, 0, 1],
];

/** Icosahedron faces, CCW seen from outside. */
const ICOSA_FACES: readonly (readonly [number, number, number])[] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

function normalizeInto(out: Float64Array, i: number, x: number, y: number, z: number): void {
  const len = Math.sqrt(x * x + y * y + z * z);
  out[3 * i] = x / len;
  out[3 * i + 1] = y / len;
  out[3 * i + 2] = z / len;
}

export function cellCountFor(frequency: number): number {
  return 10 * frequency * frequency + 2;
}

/** Only the vertices and triangles of a subdivided icosahedron (no neighbor rings). */
export interface SphereMesh {
  frequency: number;
  vertexCount: number;
  /** Unit-length vertices, xyz interleaved. */
  centers: Float64Array;
  /** CCW (from outside) vertex index triples. */
  triangles: Int32Array;
}

function buildMesh(n: number): SphereMesh {
  if (!Number.isInteger(n) || n < 1) throw new Error(`Invalid grid frequency: ${n}`);
  const cellCount = cellCountFor(n);
  const centers = new Float64Array(3 * cellCount);
  ICOSA_VERTICES.forEach((v, i) => normalizeInto(centers, i, v[0], v[1], v[2]));

  // Edge vertices: indexed from the edge's lower corner id so both faces agree exactly.
  let next = ICOSA_VERTICES.length;
  const edgeBase = new Map<number, number>();
  const edgeKey = (a: number, b: number) => (a < b ? a * 12 + b : b * 12 + a);
  const edgeVertex = (a: number, b: number, kFromA: number): number => {
    const key = edgeKey(a, b);
    let base = edgeBase.get(key);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (base === undefined) {
      base = next;
      next += n - 1;
      edgeBase.set(key, base);
      const A = ICOSA_VERTICES[lo] as Vec3;
      const B = ICOSA_VERTICES[hi] as Vec3;
      for (let k = 1; k < n; k++) {
        const t = k / n;
        normalizeInto(
          centers,
          base + k - 1,
          A[0] + (B[0] - A[0]) * t,
          A[1] + (B[1] - A[1]) * t,
          A[2] + (B[2] - A[2]) * t,
        );
      }
    }
    const k = a === lo ? kFromA : n - kFromA;
    return base + k - 1;
  };

  const triangles = new Int32Array(3 * 20 * n * n);
  let t = 0;
  for (const [a, b, c] of ICOSA_FACES) {
    const A = ICOSA_VERTICES[a] as Vec3;
    const B = ICOSA_VERTICES[b] as Vec3;
    const C = ICOSA_VERTICES[c] as Vec3;
    // Vertex (i, j) = A + (B - A) * i / n + (C - A) * j / n, i + j <= n.
    const ids: number[][] = [];
    for (let i = 0; i <= n; i++) {
      const row: number[] = [];
      for (let j = 0; j <= n - i; j++) {
        let id: number;
        if (i === 0 && j === 0) id = a;
        else if (i === n) id = b;
        else if (j === n) id = c;
        else if (j === 0) id = edgeVertex(a, b, i);
        else if (i === 0) id = edgeVertex(a, c, j);
        else if (i + j === n) id = edgeVertex(b, c, j);
        else {
          id = next++;
          const u = i / n;
          const v = j / n;
          normalizeInto(
            centers,
            id,
            A[0] + (B[0] - A[0]) * u + (C[0] - A[0]) * v,
            A[1] + (B[1] - A[1]) * u + (C[1] - A[1]) * v,
            A[2] + (B[2] - A[2]) * u + (C[2] - A[2]) * v,
          );
        }
        row.push(id);
      }
      ids.push(row);
    }
    const at = (i: number, j: number) => (ids[i] as number[])[j] as number;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        triangles[t++] = at(i, j);
        triangles[t++] = at(i + 1, j);
        triangles[t++] = at(i, j + 1);
        if (i + j < n - 1) {
          triangles[t++] = at(i + 1, j);
          triangles[t++] = at(i + 1, j + 1);
          triangles[t++] = at(i, j + 1);
        }
      }
    }
  }
  if (next !== cellCount) throw new Error('grid: vertex count mismatch');
  return { frequency: n, vertexCount: cellCount, centers, triangles };
}

const meshes = new Map<number, SphereMesh>();

/**
 * The (cached) geodesic sphere mesh of a frequency. The renderer uses a high frequency for the
 * planet surface; its vertices at multiples of the game grid's frequency coincide with cells.
 */
export function getSphereMesh(frequency: number): SphereMesh {
  let m = meshes.get(frequency);
  if (!m) {
    m = buildMesh(frequency);
    meshes.set(frequency, m);
  }
  return m;
}

function buildGrid(n: number): SphereGrid {
  const { centers, triangles, vertexCount: cellCount } = getSphereMesh(n);

  // Ring order around each cell: in triangle (v, x, y) CCW, the next triangle around v is (v, y, z).
  const fan: Map<CellId, number>[] = Array.from({ length: cellCount }, () => new Map());
  const triCount = triangles.length / 3;
  for (let k = 0; k < triCount; k++) {
    const v0 = triangles[3 * k] as number;
    const v1 = triangles[3 * k + 1] as number;
    const v2 = triangles[3 * k + 2] as number;
    (fan[v0] as Map<CellId, number>).set(v1, k);
    (fan[v1] as Map<CellId, number>).set(v2, k);
    (fan[v2] as Map<CellId, number>).set(v0, k);
  }
  const nextAround = (v: CellId, tri: number): CellId => {
    // The vertex after v's CCW successor in triangle `tri`.
    const p = [triangles[3 * tri], triangles[3 * tri + 1], triangles[3 * tri + 2]] as number[];
    const i = p.indexOf(v);
    return p[(i + 2) % 3] as number;
  };
  const neighbors: CellId[][] = [];
  const cellTriangles: number[][] = [];
  for (let v = 0; v < cellCount; v++) {
    const f = fan[v] as Map<CellId, number>;
    let x = Math.min(...f.keys());
    const ring: CellId[] = [];
    const tris: number[] = [];
    for (let guard = 0; guard < 7; guard++) {
      const tri = f.get(x) as number;
      ring.push(x);
      tris.push(tri);
      x = nextAround(v, tri);
      if (x === ring[0]) break;
    }
    neighbors.push(ring);
    cellTriangles.push(tris);
  }

  return { frequency: n, cellCount, centers, triangles, neighbors, cellTriangles };
}

const grids = new Map<number, SphereGrid>();

/** The (cached) grid for a frequency. */
export function getGrid(frequency: number): SphereGrid {
  let g = grids.get(frequency);
  if (!g) {
    g = buildGrid(frequency);
    grids.set(frequency, g);
  }
  return g;
}

export function cellKey(id: CellId): string {
  return String(id);
}

export function isCell(grid: SphereGrid, id: unknown): id is CellId {
  return typeof id === 'number' && Number.isInteger(id) && id >= 0 && id < grid.cellCount;
}

export function cellCenter(grid: SphereGrid, id: CellId): Vec3 {
  const c = grid.centers;
  return [c[3 * id] as number, c[3 * id + 1] as number, c[3 * id + 2] as number];
}

export function cellNeighbors(grid: SphereGrid, id: CellId): readonly CellId[] {
  return grid.neighbors[id] ?? [];
}

export function areNeighbors(grid: SphereGrid, a: CellId, b: CellId): boolean {
  return cellNeighbors(grid, a).includes(b);
}

export function isPentagon(grid: SphereGrid, id: CellId): boolean {
  return cellNeighbors(grid, id).length === 5;
}

/**
 * Cell polygon corners (unit vectors, CCW from outside): the normalized centroid of each triangle
 * around the cell. Corner k lies between neighbors[k] and neighbors[k + 1].
 */
export function cellCorners(grid: SphereGrid, id: CellId): Vec3[] {
  const out: Vec3[] = [];
  for (const tri of grid.cellTriangles[id] ?? []) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 3; k++) {
      const v = grid.triangles[3 * tri + k] as number;
      x += grid.centers[3 * v] as number;
      y += grid.centers[3 * v + 1] as number;
      z += grid.centers[3 * v + 2] as number;
    }
    const len = Math.sqrt(x * x + y * y + z * z);
    out.push([x / len, y / len, z / len]);
  }
  return out;
}

const distanceCache = new WeakMap<SphereGrid, Map<CellId, Uint16Array>>();

/** Steps from `from` to every cell (BFS over the whole sphere), cached per source. */
export function distancesFrom(grid: SphereGrid, from: CellId): Uint16Array {
  let cache = distanceCache.get(grid);
  if (!cache) {
    cache = new Map();
    distanceCache.set(grid, cache);
  }
  let dist = cache.get(from);
  if (dist) return dist;
  dist = new Uint16Array(grid.cellCount).fill(0xffff);
  dist[from] = 0;
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i] as CellId;
    const d = (dist[cur] as number) + 1;
    for (const nb of grid.neighbors[cur] as CellId[]) {
      if ((dist[nb] as number) !== 0xffff) continue;
      dist[nb] = d;
      queue.push(nb);
    }
  }
  cache.set(from, dist);
  return dist;
}

/** Grid distance in steps (cells crossed). */
export function cellDistance(grid: SphereGrid, a: CellId, b: CellId): number {
  if (a === b) return 0;
  return distancesFrom(grid, a)[b] as number;
}

/** All cells within `radius` steps of center (inclusive), ordered by distance, then id. */
export function cellsInRange(grid: SphereGrid, center: CellId, radius: number): CellId[] {
  const out: CellId[] = [center];
  const seen = new Set<CellId>(out);
  let frontier: CellId[] = [center];
  for (let r = 0; r < radius; r++) {
    const ring: CellId[] = [];
    for (const c of frontier) {
      for (const nb of grid.neighbors[c] as CellId[]) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        ring.push(nb);
      }
    }
    ring.sort((a, b) => a - b);
    out.push(...ring);
    frontier = ring;
  }
  return out;
}

function dot(grid: SphereGrid, id: CellId, x: number, y: number, z: number): number {
  const c = grid.centers;
  return (c[3 * id] as number) * x + (c[3 * id + 1] as number) * y + (c[3 * id + 2] as number) * z;
}

/**
 * The cell whose center is closest to direction (x, y, z) (need not be normalized).
 * Greedy walk from `hint` (any cell; a nearby one makes it fast).
 */
export function cellAtDirection(
  grid: SphereGrid,
  x: number,
  y: number,
  z: number,
  hint: CellId = 0,
): CellId {
  let cur = hint;
  let best = dot(grid, cur, x, y, z);
  for (;;) {
    let moved = false;
    for (const nb of grid.neighbors[cur] as CellId[]) {
      const d = dot(grid, nb, x, y, z);
      if (d > best) {
        best = d;
        cur = nb;
        moved = true;
      }
    }
    if (!moved) return cur;
  }
}

/** Latitude-like coordinate: -1 at the south pole, 0 on the equator, 1 at the north pole. */
export function cellLatitude(grid: SphereGrid, id: CellId): number {
  return grid.centers[3 * id + 1] as number;
}
