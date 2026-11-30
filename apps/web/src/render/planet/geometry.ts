/** Geometry builders for the globe and everything draped over it. Visual only. */
import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Quaternion, Vector3 } from 'three';
import {
  cellCenter,
  cellCorners,
  getSphereMesh,
  type CellId,
  type Vec3,
} from '@firstfall/sim/grid';
import { makeFractalNoise, subSeed } from '@firstfall/sim/noise';
import { PLANET_RADIUS, SET_COUNT, type PlanetSurface } from './surface';

/** Subdivision of the rendered surface mesh (vertices ~ 10 * f^2). */
export const SURFACE_FREQUENCY = 128;

/**
 * The displaced ground mesh (sea floor included; the ocean is a separate sphere), with vertex
 * colors and ground texture-set weights (`splatA` = sets 0-3, `splatB` = sets 4-7).
 */
export function buildGlobeGeometry(surface: PlanetSurface): BufferGeometry {
  const mesh = getSphereMesh(SURFACE_FREQUENCY);
  const count = mesh.vertexCount;
  const positions = new Float32Array(3 * count);
  const colors = new Float32Array(3 * count);
  const splat = [new Float32Array(4 * count), new Float32Array(4 * count)] as const;
  let hint: CellId = 0;
  for (let i = 0; i < count; i++) {
    const x = mesh.centers[3 * i] as number;
    const y = mesh.centers[3 * i + 1] as number;
    const z = mesh.centers[3 * i + 2] as number;
    const s = surface.sample(x, y, z, hint);
    hint = surface.cellAt(x, y, z, hint);
    positions[3 * i] = x * s.radius;
    positions[3 * i + 1] = y * s.radius;
    positions[3 * i + 2] = z * s.radius;
    colors[3 * i] = s.color.r;
    colors[3 * i + 1] = s.color.g;
    colors[3 * i + 2] = s.color.b;
    for (let k = 0; k < SET_COUNT; k++) {
      (splat[k >> 2] as Float32Array)[4 * i + (k & 3)] = s.weights[k] as number;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.setAttribute('splatA', new BufferAttribute(splat[0], 4));
  geo.setAttribute('splatB', new BufferAttribute(splat[1], 4));
  geo.setIndex(new BufferAttribute(new Uint32Array(mesh.triangles), 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Sea-level water sphere with the same tessellation as the ground, so coastlines line up.
 * `seaDepth` (per vertex) is the ground depth below sea level (world units; negative on land),
 * which drives the water's color, opacity and shoreline foam. Triangles well inside land are
 * dropped (they would always be hidden under the ground).
 */
export function buildOceanGeometry(surface: PlanetSurface): BufferGeometry {
  const mesh = getSphereMesh(SURFACE_FREQUENCY);
  const count = mesh.vertexCount;
  const positions = new Float32Array(3 * count);
  const depth = new Float32Array(count);
  let hint: CellId = 0;
  for (let i = 0; i < count; i++) {
    const x = mesh.centers[3 * i] as number;
    const y = mesh.centers[3 * i + 1] as number;
    const z = mesh.centers[3 * i + 2] as number;
    depth[i] = -surface.sample(x, y, z, hint, false).height;
    hint = surface.cellAt(x, y, z, hint);
    positions[3 * i] = x * PLANET_RADIUS;
    positions[3 * i + 1] = y * PLANET_RADIUS;
    positions[3 * i + 2] = z * PLANET_RADIUS;
  }
  const ABOVE = -0.08;
  const tris = mesh.triangles;
  const kept: number[] = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t] as number;
    const b = tris[t + 1] as number;
    const c = tris[t + 2] as number;
    if (Math.max(depth[a] as number, depth[b] as number, depth[c] as number) < ABOVE) continue;
    kept.push(a, b, c);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(mesh.centers), 3));
  geo.setAttribute('seaDepth', new BufferAttribute(depth, 1));
  geo.setIndex(new BufferAttribute(new Uint32Array(kept), 1));
  geo.computeBoundingSphere();
  return geo;
}

const LIFT = 0.06;

function drape(surface: PlanetSurface, d: Vec3, lift = LIFT): Vector3 {
  const v = new Vector3(d[0], d[1], d[2]).normalize();
  return v.multiplyScalar(surface.topRadius(v.x, v.y, v.z) + lift);
}

const lerpDir = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Borders of every cell as line segments draped over the surface. */
export function buildGridLines(surface: PlanetSurface, steps = 4): BufferGeometry {
  const { grid } = surface;
  const pts: number[] = [];
  for (let c = 0; c < grid.cellCount; c++) {
    const nbs = grid.neighbors[c] as CellId[];
    const corners = cellCorners(grid, c);
    for (let k = 0; k < nbs.length; k++) {
      // The edge shared with neighbors[k] runs from corner k-1 to corner k.
      if ((nbs[k] as CellId) < c) continue;
      const a = corners[(k - 1 + corners.length) % corners.length] as Vec3;
      const b = corners[k] as Vec3;
      let prev = drape(surface, a);
      for (let s = 1; s <= steps; s++) {
        const p = drape(surface, lerpDir(a, b, s / steps));
        pts.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
        prev = p;
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  return geo;
}

/**
 * Filled cell polygons (or rings when `ring` is set), draped over the surface, merged into one
 * geometry. A ring keeps the outer `ringWidth` share of the polygon.
 */
export function buildCellsGeometry(
  surface: PlanetSurface,
  cells: readonly CellId[],
  opts: { ring?: boolean; inset?: number; ringWidth?: number; lift?: number } = {},
): BufferGeometry {
  const { grid } = surface;
  const inset = opts.inset ?? 0.94;
  const lift = opts.lift ?? LIFT + 0.01;
  const pos: number[] = [];
  const tri = (a: Vector3, b: Vector3, c: Vector3) =>
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  const STEPS = 3;
  for (const c of cells) {
    const center = cellCenter(grid, c);
    const corners = cellCorners(grid, c).map((k) => lerpDir(center, k, inset));
    for (let k = 0; k < corners.length; k++) {
      const a = corners[k] as Vec3;
      const b = corners[(k + 1) % corners.length] as Vec3;
      if (opts.ring) {
        const inner = 1 - (opts.ringWidth ?? 0.22);
        const ia = lerpDir(center, a, inner);
        const ib = lerpDir(center, b, inner);
        for (let s = 0; s < STEPS; s++) {
          const t0 = s / STEPS;
          const t1 = (s + 1) / STEPS;
          const o0 = drape(surface, lerpDir(a, b, t0), lift);
          const o1 = drape(surface, lerpDir(a, b, t1), lift);
          const i0 = drape(surface, lerpDir(ia, ib, t0), lift);
          const i1 = drape(surface, lerpDir(ia, ib, t1), lift);
          tri(o0, o1, i1);
          tri(o0, i1, i0);
        }
        continue;
      }
      // Fan triangle (center, a, b), subdivided so it hugs the relief.
      const P = (i: number, j: number) =>
        drape(
          surface,
          [
            center[0] + (a[0] - center[0]) * (i / STEPS) + (b[0] - center[0]) * (j / STEPS),
            center[1] + (a[1] - center[1]) * (i / STEPS) + (b[1] - center[1]) * (j / STEPS),
            center[2] + (a[2] - center[2]) * (i / STEPS) + (b[2] - center[2]) * (j / STEPS),
          ],
          lift,
        );
      for (let i = 0; i < STEPS; i++) {
        for (let j = 0; j < STEPS - i; j++) {
          tri(P(i, j), P(i + 1, j), P(i, j + 1));
          if (i + j < STEPS - 1) tri(P(i + 1, j), P(i + 1, j + 1), P(i, j + 1));
        }
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.computeVertexNormals();
  return geo;
}

export interface Anchor {
  position: Vector3;
  quaternion: Quaternion;
}

const UP = new Vector3(0, 1, 0);

/** Where something standing on a cell goes: on the ground (or water) at its center, upright. */
export function cellAnchor(surface: PlanetSurface, cell: CellId): Anchor {
  const [x, y, z] = cellCenter(surface.grid, cell);
  const dir = new Vector3(x, y, z);
  return {
    position: dir.clone().multiplyScalar(surface.topRadius(x, y, z, cell)),
    quaternion: new Quaternion().setFromUnitVectors(UP, dir),
  };
}

/**
 * River ribbons: each river is a smooth curve through the centers of its cells, ending at the
 * shore, slightly meandering, widening downstream.
 */
export function buildRiverGeometry(surface: PlanetSurface): BufferGeometry {
  const { grid, map } = surface;
  const tiles = map.tiles;
  const fed = new Set<CellId>();
  for (const t of tiles) if (t.river !== undefined) fed.add(t.river);
  const drawn = new Set<CellId>();
  const pos: number[] = [];
  const index: number[] = [];
  const spacing = surface.cellSpacing / PLANET_RADIUS;
  const meander = makeFractalNoise(subSeed(map.detailSeed, 20), { frequency: 30, octaves: 2 });

  for (const source of tiles) {
    if (source.river === undefined || fed.has(source.cell)) continue;
    // Walk downstream; stop after joining an already drawn river or reaching open water.
    const path: Vector3[] = [];
    let cur: CellId | undefined = source.cell;
    while (cur !== undefined) {
      const t = tiles[cur];
      const [x, y, z] = cellCenter(grid, cur);
      path.push(new Vector3(x, y, z));
      if (!t || t.river === undefined || drawn.has(cur)) break;
      drawn.add(cur);
      const next: CellId = t.river;
      const nt = tiles[next];
      if (nt && nt.river === undefined) {
        // Into a lake or the sea: end on the shore between the two cells.
        const [nx, ny, nz] = cellCenter(grid, next);
        path.push(new Vector3((x + nx) / 2, (y + ny) / 2, (z + nz) / 2));
        break;
      }
      cur = next;
    }
    if (path.length < 2) continue;
    const curve = new CatmullRomCurve3(path, false, 'centripetal');
    const samples = Math.max(4, (path.length - 1) * 8);
    const pts = curve.getSpacedPoints(samples);
    const base = pos.length / 3;
    for (let i = 0; i <= samples; i++) {
      const p = (pts[i] as Vector3).clone().normalize();
      const tangent = curve.getTangentAt(i / samples);
      const side = new Vector3().crossVectors(tangent, p).normalize();
      // Irregular meanders; none at the ends so rivers still join and reach the shore.
      const along0 = i / samples;
      const fade = Math.min(1, along0 * 6, (1 - along0) * 6);
      p.addScaledVector(side, meander(p.x, p.y, p.z) * 0.35 * spacing * fade).normalize();
      const along = i / samples;
      const width = (0.05 + 0.07 * Math.min(1, (along * path.length + 1) / 6)) * spacing;
      const r = surface.topRadius(p.x, p.y, p.z) + 0.035;
      for (const s of [-1, 1]) {
        const q = p
          .clone()
          .addScaledVector(side, (s * width) / 2)
          .normalize();
        const rr = Math.max(r, surface.topRadius(q.x, q.y, q.z) + 0.035);
        pos.push(q.x * rr, q.y * rr, q.z * rr);
      }
      if (i > 0) {
        const a = base + 2 * (i - 1);
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}
