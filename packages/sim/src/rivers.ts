/**
 * River generation on a fine internal lattice (a higher-frequency geodesic grid that is never
 * stored). The lattice samples the continuous surface height, so rivers follow the real downhill
 * terrain rather than the game cells:
 *
 * 1. priority flood from all water nodes gives every land node a downstream neighbor and a filled
 *    level that never rises downstream (pits are filled, flats get a tiny slope);
 * 2. rain-weighted flow accumulates downstream; the highest-flow nodes are river nodes, extended
 *    upstream into their wettest headwaters; tiny or purely lowland systems are dropped;
 * 3. the river tree is split into polylines (the main stem keeps the larger branch at every
 *    confluence), smoothed and given deterministic noise meanders. Tributaries end exactly on a
 *    point of the river they join; main stems end inside a sea or lake cell.
 */
import { PLANETGEN } from './data/planetgen';
import { cellAtDirection, getGrid, type CellId, type SphereGrid } from './grid';
import { makeFractalNoise } from './noise';
import type { River } from './types';

export interface RiverInput {
  /** The game grid. */
  grid: SphereGrid;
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

export function traceRivers(input: RiverInput): RiverResult {
  const P = PLANETGEN.rivers;
  const lat = getGrid(P.latticeFrequency);
  const n = lat.cellCount;
  const C = lat.centers;
  const px = (i: number) => C[3 * i] as number;
  const py = (i: number) => C[3 * i + 1] as number;
  const pz = (i: number) => C[3 * i + 2] as number;

  // Sample the lattice.
  const cellOf = new Int32Array(n);
  const water = new Uint8Array(n);
  const height = new Float64Array(n);
  let hint: CellId = 0;
  for (let i = 0; i < n; i++) {
    hint = cellAtDirection(input.grid, px(i), py(i), pz(i), hint);
    cellOf[i] = hint;
    if (input.isWater(hint)) water[i] = 1;
    else height[i] = input.height(px(i), py(i), pz(i));
  }

  // Drainage and rain-weighted flow (upstream nodes come later in `order`).
  const { down, level, order } = priorityFlood(lat.neighbors, water, height, 1e-5);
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

  // Drop small systems and those that never leave the lowlands.
  const root = new Int32Array(n).fill(-1);
  const size = new Map<number, number>();
  const top = new Map<number, number>();
  for (const i of order) {
    if (!isRiver(i)) continue;
    const d = down[i] as number;
    const r = water[d] ? i : (root[d] as number);
    root[i] = r;
    size.set(r, (size.get(r) ?? 0) + 1);
    top.set(r, Math.max(top.get(r) ?? 0, level[i] as number));
  }
  for (const i of order) {
    if (!isRiver(i)) continue;
    const r = root[i] as number;
    if ((size.get(r) as number) < P.minNodes || (top.get(r) as number) < P.minSourceHeight)
      river[i] = 0;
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
  const sequence = lines.map((_, k) => k).sort((a, b) => depthOf(a) - depthOf(b) || a - b);

  // Lattice spacing (chord between neighbors), for meander amplitude.
  const nb0 = (lat.neighbors[0] as number[])[0] as number;
  const spacing = Math.sqrt(
    (px(0) - px(nb0)) ** 2 + (py(0) - py(nb0)) ** 2 + (pz(0) - pz(nb0)) ** 2,
  );
  const meander = makeFractalNoise(input.seed, { frequency: P.meanderFrequency, octaves: 2 });
  let maxFlow = 0;
  for (const i of order) if (isRiver(i)) maxFlow = Math.max(maxFlow, flow[i] as number);

  /**
   * The mouth: half-way from the first water node to its cell's center, so it lies clearly inside
   * that sea or lake cell (lattice nodes can sit exactly on a cell boundary).
   */
  const mouthPoint = (v: number): [number, number, number] => {
    const c = cellOf[v] as number;
    const g = input.grid.centers;
    const x = (px(v) + (g[3 * c] as number)) / 2;
    const y = (py(v) + (g[3 * c + 1] as number)) / 2;
    const z = (pz(v) + (g[3 * c + 2] as number)) / 2;
    const len = Math.sqrt(x * x + y * y + z * z);
    return [x / len, y / len, z / len];
  };

  /** Final (rounded) position of every polyline node, so tributaries can end exactly on it. */
  const finalPos = new Map<number, [number, number, number]>();
  const out: { river: River; head: number }[] = [];
  for (const k of sequence) {
    const line = lines[k] as Line;
    const pts: [number, number, number][] = line.nodes.map((v) => [px(v), py(v), pz(v)]);
    pts.push(
      line.joins ? (finalPos.get(line.end) as [number, number, number]) : mouthPoint(line.end),
    );
    const m = pts.length;
    for (let pass = 0; pass < P.smoothing; pass++) {
      const prev = pts.map((p) => [...p] as [number, number, number]);
      for (let i = 1; i < m - 1; i++) {
        const a = prev[i - 1] as number[];
        const b = prev[i] as number[];
        const c = prev[i + 1] as number[];
        const x = 0.25 * a[0]! + 0.5 * b[0]! + 0.25 * c[0]!;
        const y = 0.25 * a[1]! + 0.5 * b[1]! + 0.25 * c[1]!;
        const z = 0.25 * a[2]! + 0.5 * b[2]! + 0.25 * c[2]!;
        const len = Math.sqrt(x * x + y * y + z * z);
        pts[i] = [x / len, y / len, z / len];
      }
    }
    // Meanders: sideways noise offsets, fading out at both ends.
    const bent = pts.map((p) => [...p] as [number, number, number]);
    for (let i = 1; i < m - 1; i++) {
      const [x, y, z] = pts[i] as number[] as [number, number, number];
      const a = pts[i - 1] as number[];
      const c = pts[i + 1] as number[];
      const tx = c[0]! - a[0]!;
      const ty = c[1]! - a[1]!;
      const tz = c[2]! - a[2]!;
      // side = tangent x up
      let sx = ty * z - tz * y;
      let sy = tz * x - tx * z;
      let sz = tx * y - ty * x;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (sl < 1e-12) continue;
      sx /= sl;
      sy /= sl;
      sz /= sl;
      const fade = Math.min(1, i / 3, (m - 1 - i) / 3);
      const f = P.meanderFrequency;
      const off = meander(x * f, y * f, z * f) * P.meander * spacing * fade;
      const bx = x + sx * off;
      const by = y + sy * off;
      const bz = z + sz * off;
      const len = Math.sqrt(bx * bx + by * by + bz * bz);
      bent[i] = [bx / len, by / len, bz / len];
    }
    const path: number[] = [];
    const width: number[] = [];
    const elevation: number[] = [];
    let w = 0;
    for (let i = 0; i < m; i++) {
      const p = bent[i] as [number, number, number];
      const q: [number, number, number] =
        i === m - 1 && line.joins ? p : [round(p[0], 5), round(p[1], 5), round(p[2], 5)];
      path.push(q[0], q[1], q[2]);
      const v = line.nodes[i];
      if (v !== undefined) {
        finalPos.set(v, q);
        w = Math.max(w, Math.max(0.001, round(Math.sqrt((flow[v] as number) / maxFlow), 3)));
      }
      width.push(w);
      elevation.push(i === m - 1 && !line.joins ? 0 : round(level[v ?? line.end] as number, 3));
    }
    out.push({ river: { path, width, elevation }, head: line.nodes[0] as number });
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
