/**
 * River generation on a fine internal lattice (a higher-frequency geodesic grid that is never
 * stored). The lattice samples the continuous surface height, so rivers follow the real downhill
 * terrain rather than the game cells:
 *
 * 1. priority flood from all water nodes over the height plus a low-frequency bias gives every
 *    land node a downstream neighbor (pits are filled, flats get a tiny slope); the bias makes
 *    flow paths curve across gentle slopes;
 * 2. rain-weighted flow accumulates downstream; the highest-flow nodes are river nodes, extended
 *    upstream into their wettest headwaters; small systems and those draining only lowlands
 *    (unless they carry a wet plain's large discharge) are dropped;
 * 3. the river tree is split into polylines (the main stem keeps the larger branch at every
 *    confluence); short or minor tributaries and deeply nested ones are pruned;
 * 4. each polyline is warped by one smooth field shared by all rivers (large-scale wandering),
 *    smoothed, splined, resampled by arclength and given meanders whose wavelength and amplitude
 *    grow with width. Meanders fade out at sources, confluences and mouths and are limited by
 *    the course's bends and the distance to other rivers, so courses never cross. Tributaries end
 *    exactly on a point of the river they join; main stems end at their first point in the sea or
 *    a lake. The water level is the ground height, never rising downstream.
 */
import { PLANETGEN } from './data/planetgen';
import { cellAtDirection, getGrid, type CellId, type SphereGrid } from './grid';
import { makeFractalNoise, subSeed } from './noise';
import type { River } from './types';

export interface RiverInput {
  /** The game grid. */
  grid: SphereGrid;
  /** Linear size of the map relative to the base frequency; noise frequencies are scaled by it. */
  scale: number;
  /** Whether a game cell is standing water (sea or lake). */
  isWater: (cell: CellId) => boolean;
  /** Continuous surface height (Tile.elevation units, >= 0) of a land point on the unit sphere. */
  height: (x: number, y: number, z: number) => number;
  /** Rain over a game cell (its moisture). */
  rain: (cell: CellId) => number;
  seed: number;
}

export interface RiverResult {
  rivers: River[];
  /** Land cells crossed by a river, ascending. */
  cells: CellId[];
}

function percentile(values: ArrayLike<number>, p: number): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  // `+ 0` turns -0 into 0, so the JSON round trip is exact.
  return Math.round(v * f) / f + 0;
};

/**
 * Priority flood from every water node. Returns each land node's downstream neighbor (-1 for
 * water), its filled level (strictly higher than its downstream neighbor's, >= its own height)
 * and the land nodes from lowest to highest level.
 */
export function priorityFlood(
  neighbors: readonly (readonly number[])[],
  water: Uint8Array,
  height: Float64Array,
  epsilon: number,
): { down: Int32Array; level: Float64Array; order: number[] } {
  const n = water.length;
  const down = new Int32Array(n).fill(-1);
  const level = new Float64Array(n);
  const visited = new Uint8Array(n);
  const order: number[] = [];
  // Binary min-heap of node ids ordered by (level, id).
  const heap: number[] = [];
  const less = (a: number, b: number) =>
    (level[a] as number) < (level[b] as number) ||
    ((level[a] as number) === (level[b] as number) && a < b);
  const push = (id: number) => {
    heap.push(id);
    for (let i = heap.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (!less(heap[i] as number, heap[p] as number)) break;
      [heap[i], heap[p]] = [heap[p] as number, heap[i] as number];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0] as number;
    const last = heap.pop() as number;
    if (heap.length > 0) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        let m = i;
        if (l < heap.length && less(heap[l] as number, heap[m] as number)) m = l;
        if (l + 1 < heap.length && less(heap[l + 1] as number, heap[m] as number)) m = l + 1;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m] as number, heap[i] as number];
        i = m;
      }
    }
    return top;
  };
  for (let i = 0; i < n; i++) {
    if (!water[i]) continue;
    visited[i] = 1;
    level[i] = 0;
    push(i);
  }
  while (heap.length > 0) {
    const cur = pop();
    if (!water[cur]) order.push(cur);
    for (const nb of neighbors[cur] as number[]) {
      if (visited[nb]) continue;
      visited[nb] = 1;
      down[nb] = cur;
      level[nb] = Math.max((level[cur] as number) + epsilon, height[nb] as number);
      push(nb);
    }
  }
  return { down, level, order };
}

/** The upstream neighbor with the most flow among those accepted by `ok` (ties: lower id). */
function mainUpstream(ups: readonly number[], flow: Float64Array, ok: (i: number) => boolean) {
  let best = -1;
  for (const u of ups) {
    if (!ok(u)) continue;
    if (best < 0 || (flow[u] as number) > (flow[best] as number)) best = u;
  }
  return best;
}

type Vec = [number, number, number];

const unit = (x: number, y: number, z: number): Vec => {
  const l = Math.sqrt(x * x + y * y + z * z);
  return [x / l, y / l, z / l];
};
const dist = (a: Vec, b: Vec) =>
  Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
const smoothstep = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** A smooth sine-like wave in [-1, 1] with period 1 (two parabola arcs, no trigonometry). */
function wave(t: number): number {
  const u = t - Math.floor(t);
  const x = u < 0.5 ? u : u - 0.5;
  const v = 16 * x * (0.5 - x);
  return u < 0.5 ? v : -v;
}

/** Uniform Catmull-Rom between b and c (a, d the outer neighbors), projected onto the sphere. */
function catmullRom(a: Vec, b: Vec, c: Vec, d: Vec, t: number): Vec {
  const t2 = t * t;
  const t3 = t2 * t;
  const k = (i: 0 | 1 | 2) =>
    0.5 *
    (2 * b[i] +
      (c[i] - a[i]) * t +
      (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t2 +
      (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t3);
  return unit(k(0), k(1), k(2));
}

export function traceRivers(input: RiverInput): RiverResult {
  const P = PLANETGEN.rivers;
  const lat = getGrid(input.grid.frequency * P.latticeScale);
  const s = input.scale;
  const n = lat.cellCount;
  const C = lat.centers;
  const px = (i: number) => C[3 * i] as number;
  const py = (i: number) => C[3 * i + 1] as number;
  const pz = (i: number) => C[3 * i + 2] as number;
  const posOf = (i: number): Vec => [px(i), py(i), pz(i)];

  // Sample the lattice. Drainage runs over the height plus a low-frequency bias, so flow paths
  // curve across gentle slopes instead of running straight down the lattice.
  const drainBias = makeFractalNoise(subSeed(input.seed, 1), {
    frequency: P.drainNoiseFrequency * s,
    octaves: 2,
  });
  const cellOf = new Int32Array(n);
  const water = new Uint8Array(n);
  const height = new Float64Array(n);
  const drain = new Float64Array(n);
  let hint: CellId = 0;
  for (let i = 0; i < n; i++) {
    hint = cellAtDirection(input.grid, px(i), py(i), pz(i), hint);
    cellOf[i] = hint;
    if (input.isWater(hint)) {
      water[i] = 1;
      continue;
    }
    height[i] = input.height(px(i), py(i), pz(i));
    drain[i] = Math.max(0, height[i]! + P.drainNoise * drainBias(px(i), py(i), pz(i)));
  }

  // Drainage and rain-weighted flow (upstream nodes come later in `order`).
  const { down, order } = priorityFlood(lat.neighbors, water, drain, 1e-5);
  const flow = new Float64Array(n);
  const ups: number[][] = Array.from({ length: n }, () => []);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k] as number;
    flow[i] =
      (flow[i] as number) + input.rain(cellOf[i] as number) * (1 + P.orographic * height[i]!);
    const d = down[i] as number;
    if (!water[d]) flow[d] = (flow[d] as number) + (flow[i] as number);
  }
  for (const i of order) (ups[down[i] as number] as number[]).push(i);

  // River nodes: the highest flow. Flow never drops downstream, so the set is downstream-closed.
  const cut = percentile(
    order.map((i) => flow[i] as number),
    1 - P.share,
  );
  const river = new Uint8Array(n);
  for (const i of order) if ((flow[i] as number) >= cut) river[i] = 1;
  const isRiver = (i: number) => river[i] === 1;

  // Headwaters: from each source, climb into the wettest upstream branch.
  const sources0 = order.filter((i) => isRiver(i) && mainUpstream(ups[i]!, flow, isRiver) < 0);
  sources0.sort((a, b) => a - b);
  for (const s of sources0) {
    let cur = s;
    for (let step = 0; step < P.headwaterSteps; step++) {
      const up = mainUpstream(ups[cur]!, flow, () => true);
      if (up < 0 || (flow[up] as number) < cut * P.headwaterFlow) break;
      river[up] = 1;
      cur = up;
    }
  }

  // Highest ground each node drains (its whole catchment, not only the river nodes).
  const catchTop = Float64Array.from(height);
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k] as number;
    const d = down[i] as number;
    if (!water[d]) catchTop[d] = Math.max(catchTop[d] as number, catchTop[i] as number);
  }

  // Drop small systems, and those whose catchment never leaves the lowlands unless they drain a
  // large wet plain (`r` is the system's last land node, so flow[r] is its discharge).
  const root = new Int32Array(n).fill(-1);
  const size = new Map<number, number>();
  const top = new Map<number, number>();
  for (const i of order) {
    if (!isRiver(i)) continue;
    const d = down[i] as number;
    const r = water[d] ? i : (root[d] as number);
    root[i] = r;
    size.set(r, (size.get(r) ?? 0) + 1);
    top.set(r, Math.max(top.get(r) ?? 0, catchTop[i] as number));
  }
  for (const i of order) {
    if (!isRiver(i)) continue;
    const r = root[i] as number;
    const lowland =
      (top.get(r) as number) < P.minSourceHeight && (flow[r] as number) < P.lowlandFlow * cut;
    if ((size.get(r) as number) < P.minNodes || lowland) river[i] = 0;
  }

  // Split the trees into polylines: a line runs down while it is its next node's main branch.
  interface Line {
    nodes: number[];
    /** The node after the last one: a water node (mouth) or a node of another line (join). */
    end: number;
    joins: boolean;
  }
  const mainUp = new Int32Array(n).fill(-1);
  for (const i of order) if (isRiver(i)) mainUp[i] = mainUpstream(ups[i]!, flow, isRiver);
  const lines: Line[] = [];
  const lineOf = new Int32Array(n).fill(-1);
  const heads = order.filter((i) => isRiver(i) && mainUp[i] === -1).sort((a, b) => a - b);
  for (const s of heads) {
    const nodes = [s];
    let cur = s;
    let end: number;
    let joins = false;
    for (;;) {
      const d = down[cur] as number;
      if (water[d]) {
        end = d;
        break;
      }
      if (mainUp[d] !== cur) {
        end = d;
        joins = true;
        break;
      }
      nodes.push(d);
      cur = d;
    }
    for (const v of nodes) lineOf[v] = lines.length;
    lines.push({ nodes, end, joins });
  }

  // Lines that flow into the sea first, then their tributaries, and so on.
  const depth = new Int32Array(lines.length).fill(-1);
  const depthOf = (k: number): number => {
    if ((depth[k] as number) >= 0) return depth[k] as number;
    const line = lines[k] as Line;
    const d = line.joins ? depthOf(lineOf[line.end] as number) + 1 : 0;
    depth[k] = d;
    return d;
  };
  const sequence0 = lines.map((_, k) => k).sort((a, b) => depthOf(a) - depthOf(b) || a - b);

  // Hierarchy: keep a tributary only if its parent stays, it is long enough, carries a real share
  // of the water at the confluence and is not nested too deep. Dropped lines take their own
  // tributaries with them.
  const keep = new Uint8Array(lines.length);
  for (const k of sequence0) {
    const line = lines[k] as Line;
    if (!line.joins) {
      keep[k] = 1;
      continue;
    }
    const last = line.nodes[line.nodes.length - 1] as number;
    keep[k] =
      keep[lineOf[line.end] as number] &&
      depthOf(k) <= P.maxTributaryDepth &&
      line.nodes.length >= P.minTributaryNodes &&
      (flow[last] as number) >= P.tributaryFlow * (flow[line.end] as number)
        ? 1
        : 0;
  }
  const sequence = sequence0.filter((k) => keep[k]);
  for (const k of sequence0) if (!keep[k]) for (const v of (lines[k] as Line).nodes) river[v] = 0;

  // Water level: the ground height, never rising downstream (upstream nodes first).
  const surface = new Float64Array(n);
  for (const i of order) if (isRiver(i)) surface[i] = height[i] as number;
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k] as number;
    const d = down[i] as number;
    if (isRiver(i) && isRiver(d)) surface[d] = Math.min(surface[d] as number, surface[i] as number);
  }

  // Confluences: nodes where a kept tributary joins.
  const junction = new Set<number>();
  for (const k of sequence) if ((lines[k] as Line).joins) junction.add((lines[k] as Line).end);

  // Lattice spacing (chord between neighbors): the length unit of the shape knobs.
  const nb0 = (lat.neighbors[0] as number[])[0] as number;
  const spacing = dist(posOf(0), posOf(nb0));
  let maxFlow = 0;
  for (const i of order) if (isRiver(i)) maxFlow = Math.max(maxFlow, flow[i] as number);

  // Large-scale wandering: one smooth tangential displacement field for every river node, so
  // neighboring rivers bend together and never fold over each other.
  const warpX = makeFractalNoise(subSeed(input.seed, 2), {
    frequency: P.warpFrequency * s,
    octaves: 2,
  });
  const warpY = makeFractalNoise(subSeed(input.seed, 3), {
    frequency: P.warpFrequency * s,
    octaves: 2,
  });
  const warpZ = makeFractalNoise(subSeed(input.seed, 4), {
    frequency: P.warpFrequency * s,
    octaves: 2,
  });
  const warped = new Map<number, Vec>();
  for (const i of order) {
    if (!isRiver(i)) continue;
    const [x, y, z] = posOf(i);
    let dx = warpX(x, y, z);
    let dy = warpY(x, y, z);
    let dz = warpZ(x, y, z);
    const dot = dx * x + dy * y + dz * z;
    dx -= dot * x;
    dy -= dot * y;
    dz -= dot * z;
    const a = P.warp * spacing;
    const q = unit(x + a * dx, y + a * dy, z + a * dz);
    // Keep the node on land: the warp only bends a course, it never pushes it into the water.
    const c = cellAtDirection(input.grid, q[0], q[1], q[2], cellOf[i] as number);
    warped.set(i, input.isWater(c) ? posOf(i) : q);
  }

  // Clearance between rivers: warped nodes bucketed by game cell.
  const bucket = new Map<CellId, number[]>();
  for (const [i, q] of warped) {
    const c = cellAtDirection(input.grid, q[0], q[1], q[2], cellOf[i] as number);
    const list = bucket.get(c);
    if (list) list.push(i);
    else bucket.set(c, [i]);
  }
  const clearance = (q: Vec, line: number, near: CellId): number => {
    let best = Infinity;
    for (const c of [near, ...(input.grid.neighbors[near] as number[])]) {
      for (const v of bucket.get(c) ?? []) {
        if (lineOf[v] === line) continue;
        best = Math.min(best, dist(q, warped.get(v) as Vec));
      }
    }
    return best;
  };

  const phaseNoise = makeFractalNoise(subSeed(input.seed, 5), {
    frequency: P.meanderNoiseFrequency * s,
    octaves: 2,
  });
  // Amplitude varies more slowly, so calm reaches alternate with strongly meandering ones.
  const ampNoise = makeFractalNoise(subSeed(input.seed, 6), {
    frequency: (P.meanderNoiseFrequency * s) / 2,
    octaves: 2,
  });
  const [lambda0, lambda1] = P.meanderWavelength;
  const wavelength = (w: number) => (lambda0 + (lambda1 - lambda0) * w) * spacing;

  /**
   * The mouth: half-way from the first water node to its cell's center, so it lies clearly inside
   * that sea or lake cell (lattice nodes can sit exactly on a cell boundary).
   */
  const mouthPoint = (v: number): Vec => {
    const c = cellOf[v] as number;
    const g = input.grid.centers;
    return unit(
      (px(v) + (g[3 * c] as number)) / 2,
      (py(v) + (g[3 * c + 1] as number)) / 2,
      (pz(v) + (g[3 * c + 2] as number)) / 2,
    );
  };

  /** Final (rounded) position of every confluence node, so tributaries end exactly on it. */
  const finalPos = new Map<number, Vec>();
  const out: { river: River; head: number }[] = [];
  for (const k of sequence) {
    const line = lines[k] as Line;
    const { nodes } = line;
    const m = nodes.length + 1;
    const pts: Vec[] = nodes.map((v) => warped.get(v) as Vec);
    pts.push(line.joins ? (finalPos.get(line.end) as Vec) : mouthPoint(line.end));
    // Width and water level per polyline point (the last is the confluence or mouth).
    const nodeW: number[] = [];
    let wmax = 0;
    for (const v of nodes) {
      wmax = Math.max(wmax, Math.max(0.001, round(Math.sqrt((flow[v] as number) / maxFlow), 3)));
      nodeW.push(wmax);
    }
    nodeW.push(wmax);
    const nodeE = nodes.map((v) => surface[v] as number);
    nodeE.push(line.joins ? (surface[line.end] as number) : 0);

    for (let pass = 0; pass < P.smoothing; pass++) {
      const prev = pts.map((p) => [...p] as Vec);
      for (let i = 1; i < m - 1; i++) {
        const a = prev[i - 1] as Vec;
        const b = prev[i] as Vec;
        const c = prev[i + 1] as Vec;
        pts[i] = unit(
          0.25 * a[0] + 0.5 * b[0] + 0.25 * c[0],
          0.25 * a[1] + 0.5 * b[1] + 0.25 * c[1],
          0.25 * a[2] + 0.5 * b[2] + 0.25 * c[2],
        );
      }
    }

    // A dense spline through the points, with arclength and the polyline parameter u.
    const DENSE = 8;
    const dense: Vec[] = [];
    const du: number[] = [];
    for (let i = 0; i < m - 1; i++) {
      const a = pts[Math.max(0, i - 1)] as Vec;
      const b = pts[i] as Vec;
      const c = pts[i + 1] as Vec;
      const d = pts[Math.min(m - 1, i + 2)] as Vec;
      for (let j = 0; j < DENSE; j++) {
        dense.push(j === 0 ? b : catmullRom(a, b, c, d, j / DENSE));
        du.push(i + j / DENSE);
      }
    }
    dense.push(pts[m - 1] as Vec);
    du.push(m - 1);
    const S = [0];
    for (let j = 1; j < dense.length; j++)
      S.push((S[j - 1] as number) + dist(dense[j - 1] as Vec, dense[j] as Vec));
    const at = <T>(arr: readonly T[], u: number, f: (a: T, b: T, t: number) => number) => {
      const i = Math.min(m - 2, Math.floor(u));
      return f(arr[i] as T, arr[i + 1] as T, u - i);
    };
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    // Anchors: the source, every confluence and the end stay exactly where they are.
    const anchors: number[] = [0];
    for (let i = 1; i < m - 1; i++) if (junction.has(nodes[i] as number)) anchors.push(i * DENSE);
    anchors.push(dense.length - 1);

    // Resample by arclength: spacing follows the local meander wavelength.
    const base: Vec[] = [];
    const bu: number[] = [];
    const bs: number[] = [];
    const isAnchor: boolean[] = [];
    let j = 0;
    for (let a = 0; a + 1 < anchors.length; a++) {
      const ja = anchors[a] as number;
      const jb = anchors[a + 1] as number;
      const sa = S[ja] as number;
      const sb = S[jb] as number;
      const wm = at(nodeW, (du[ja]! + du[jb]!) / 2, lerp);
      const count = Math.max(1, Math.round((sb - sa) / (wavelength(wm) / P.pointsPerWave)));
      for (let c = 0; c < count; c++) {
        const s = sa + ((sb - sa) * c) / count;
        while (j + 1 < dense.length && (S[j + 1] as number) <= s) j++;
        if (c === 0) {
          j = ja;
          base.push(dense[ja] as Vec);
          bu.push(du[ja] as number);
          isAnchor.push(true);
        } else {
          const t =
            (s - (S[j] as number)) / Math.max(1e-12, (S[j + 1] as number) - (S[j] as number));
          const p = dense[j] as Vec;
          const q = dense[j + 1] as Vec;
          base.push(unit(lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)));
          bu.push(lerp(du[j] as number, du[j + 1] as number, t));
          isAnchor.push(false);
        }
        bs.push(s);
      }
    }
    base.push(dense[dense.length - 1] as Vec);
    bu.push(m - 1);
    bs.push(S[S.length - 1] as number);
    isAnchor.push(true);
    const nb = base.length;

    // Meanders: a sideways wave along the arclength. Wavelength and amplitude grow with width
    // (lazy loops downstream, tight wiggles upstream); phase speed and amplitude vary with noise.
    // The wave fades out at anchors, and is limited by the course's own bends and by the distance
    // to other rivers, so it never loops over itself or into a neighbor.
    const anchorS = bs.filter((_, i) => isAnchor[i]);
    const tangent = (i: number): Vec => {
      const a = base[Math.max(0, i - 1)] as Vec;
      const c = base[Math.min(nb - 1, i + 1)] as Vec;
      return [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    };
    const bend: number[] = base.map((_, i) => {
      if (i === 0 || i === nb - 1) return 0;
      const t0 = unit(...tangentOf(base[i - 1] as Vec, base[i] as Vec));
      const t1 = unit(...tangentOf(base[i] as Vec, base[i + 1] as Vec));
      return dist(t0, t1) / Math.max(1e-12, dist(base[i - 1] as Vec, base[i + 1] as Vec) / 2);
    });
    const head0 = base[0] as Vec;
    let phase = 0.5 + 0.5 * phaseNoise(head0[1] + 7.1, head0[2] - 3.3, head0[0] + 1.7);
    const path: number[] = [];
    const width: number[] = [];
    const elevation: number[] = [];
    let cellHint = cellOf[nodes[0] as number] as number;
    for (let i = 0; i < nb; i++) {
      const q = base[i] as Vec;
      const w = at(nodeW, bu[i] as number, lerp);
      const lam = wavelength(w);
      if (i > 0) {
        const jitter = 1 + P.meanderJitter * phaseNoise(q[0], q[1], q[2]);
        phase += (dist(q, base[i - 1] as Vec) / lam) * Math.max(0.2, jitter);
      }
      let p = q;
      if (!isAnchor[i]) {
        const s = bs[i] as number;
        let gap = Infinity;
        for (const a of anchorS) gap = Math.min(gap, Math.abs(a - s));
        let bendMax = 0;
        for (let b = Math.max(0, i - 2); b <= Math.min(nb - 1, i + 2); b++)
          bendMax = Math.max(bendMax, bend[b] as number);
        const near = cellAtDirection(input.grid, q[0], q[1], q[2], cellHint);
        cellHint = near;
        const amp = Math.min(
          P.meanderAmplitude *
            lam *
            Math.min(1.6, Math.max(0.1, 0.9 + P.meanderVariation * ampNoise(q[0], q[1], q[2]))),
          P.maxBend / Math.max(1e-9, bendMax),
          P.clearance * clearance(q, k, near),
        );
        const off = amp * smoothstep(gap / (0.5 * lam)) * wave(phase);
        const t = tangent(i);
        const side = unit(
          t[1] * q[2] - t[2] * q[1],
          t[2] * q[0] - t[0] * q[2],
          t[0] * q[1] - t[1] * q[0],
        );
        for (const f of [1, 0.5, 0.25]) {
          const r = unit(
            q[0] + side[0] * off * f,
            q[1] + side[1] * off * f,
            q[2] + side[2] * off * f,
          );
          if (!input.isWater(cellAtDirection(input.grid, r[0], r[1], r[2], near))) {
            p = r;
            break;
          }
        }
      }
      const last = i === nb - 1;
      const fixed: Vec = last && line.joins ? p : [round(p[0], 5), round(p[1], 5), round(p[2], 5)];
      path.push(fixed[0], fixed[1], fixed[2]);
      width.push(round(w, 3));
      elevation.push(last && !line.joins ? 0 : round(at(nodeE, bu[i] as number, lerp), 3));
      if (isAnchor[i] && !last) {
        const node = nodes[Math.round(bu[i] as number)];
        if (node !== undefined && junction.has(node)) finalPos.set(node, fixed);
      }
    }
    // A mouth's spline can reach the coast a little early: the river ends at its first point in
    // the water (after the last confluence, so every tributary still finds its point).
    if (!line.joins) {
      let lastJoin = 0;
      for (let i = 0; i < nb; i++)
        if (isAnchor[i] && junction.has(nodes[Math.round(bu[i]!)]!)) lastJoin = i;
      for (let i = lastJoin + 1; i < nb - 1; i++) {
        const c = cellAtDirection(
          input.grid,
          path[3 * i]!,
          path[3 * i + 1]!,
          path[3 * i + 2]!,
          cellHint,
        );
        if (!input.isWater(c)) continue;
        path.length = 3 * (i + 1);
        width.length = i + 1;
        elevation.length = i + 1;
        elevation[i] = 0;
        break;
      }
    }
    out.push({ river: { path, width, elevation }, head: nodes[0] as number });
  }
  out.sort((a, b) => b.river.width.length - a.river.width.length || a.head - b.head);
  const rivers = out.map((o) => o.river);

  // Land cells crossed by a river: sample every segment.
  const cells = new Set<CellId>();
  let h: CellId = 0;
  for (const r of rivers) {
    const p = r.path;
    for (let i = 0; i + 3 < p.length; i += 3) {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const x = p[i]! + (p[i + 3]! - p[i]!) * t;
        const y = p[i + 1]! + (p[i + 4]! - p[i + 1]!) * t;
        const z = p[i + 2]! + (p[i + 5]! - p[i + 2]!) * t;
        h = cellAtDirection(input.grid, x, y, z, h);
        if (!input.isWater(h)) cells.add(h);
      }
    }
  }
  return { rivers, cells: [...cells].sort((a, b) => a - b) };
}

/** Direction from a to b. */
function tangentOf(a: Vec, b: Vec): Vec {
  return [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
}
