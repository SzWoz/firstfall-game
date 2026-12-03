/** Geometry builders for the globe and everything draped over it. Visual only. */
import { BufferAttribute, BufferGeometry, Quaternion, Vector3 } from 'three';
import {
  cellCenter,
  cellCorners,
  getSphereMesh,
  type CellId,
  type Vec3,
} from '@firstfall/sim/grid';
import { SET_COUNT, WORLD_SCALE, type PlanetSurface } from './surface';

/**
 * Ground height (relative to sea level) at every surface-mesh vertex, recorded by
 * `buildGlobeGeometry` so `buildOceanGeometry` doesn't sample the surface a second time.
 */
const meshHeights = new WeakMap<PlanetSurface, Float32Array>();

/** Ground heights per surface-mesh vertex (see `buildGlobeGeometry`), if built. */
export function groundHeights(surface: PlanetSurface): Float32Array | undefined {
  return meshHeights.get(surface);
}

/**
 * The displaced ground mesh (sea floor included; the ocean is a separate sphere), with vertex
 * colors, ground texture-set weights (`splatA` = sets 0-3, `splatB` = sets 4-7) and river
 * wetness (`wet`, 0..1, darkens banks and beds).
 */
export function buildGlobeGeometry(surface: PlanetSurface): BufferGeometry {
  const mesh = getSphereMesh(surface.meshFrequency);
  const count = mesh.vertexCount;
  const positions = new Float32Array(3 * count);
  const colors = new Float32Array(3 * count);
  const splat = [new Float32Array(4 * count), new Float32Array(4 * count)] as const;
  const wet = new Float32Array(count);
  const heights = new Float32Array(count);
  let hint: CellId = 0;
  for (let i = 0; i < count; i++) {
    const x = mesh.centers[3 * i] as number;
    const y = mesh.centers[3 * i + 1] as number;
    const z = mesh.centers[3 * i + 2] as number;
    const s = surface.sample(x, y, z, hint);
    hint = surface.cellAt(x, y, z, hint);
    heights[i] = s.height;
    positions[3 * i] = x * s.radius;
    positions[3 * i + 1] = y * s.radius;
    positions[3 * i + 2] = z * s.radius;
    colors[3 * i] = s.color.r;
    colors[3 * i + 1] = s.color.g;
    colors[3 * i + 2] = s.color.b;
    wet[i] = s.wet;
    for (let k = 0; k < SET_COUNT; k++) {
      (splat[k >> 2] as Float32Array)[4 * i + (k & 3)] = s.weights[k] as number;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.setAttribute('splatA', new BufferAttribute(splat[0], 4));
  geo.setAttribute('splatB', new BufferAttribute(splat[1], 4));
  geo.setAttribute('wet', new BufferAttribute(wet, 1));
  geo.setIndex(new BufferAttribute(new Uint32Array(mesh.triangles), 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  meshHeights.set(surface, heights);
  return geo;
}

/**
 * Sea-level water sphere with the same tessellation as the ground, so coastlines line up.
 * `seaDepth` (per vertex) is the ground depth below sea level (world units; negative on land),
 * which drives the water's color, opacity and shoreline foam. The index covers the whole
 * sphere; `buildLodLayout` (lod.ts) drops the parts well inside land.
 */
export function buildOceanGeometry(surface: PlanetSurface): BufferGeometry {
  const mesh = getSphereMesh(surface.meshFrequency);
  const count = mesh.vertexCount;
  const positions = new Float32Array(3 * count);
  const depth = new Float32Array(count);
  const R = surface.radius;
  const heights = meshHeights.get(surface);
  let hint: CellId = 0;
  for (let i = 0; i < count; i++) {
    const x = mesh.centers[3 * i] as number;
    const y = mesh.centers[3 * i + 1] as number;
    const z = mesh.centers[3 * i + 2] as number;
    if (heights) depth[i] = -(heights[i] as number);
    else {
      depth[i] = -surface.sample(x, y, z, hint, false).height;
      hint = surface.cellAt(x, y, z, hint);
    }
    positions[3 * i] = x * R;
    positions[3 * i + 1] = y * R;
    positions[3 * i + 2] = z * R;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(mesh.centers), 3));
  geo.setAttribute('seaDepth', new BufferAttribute(depth, 1));
  geo.setIndex(new BufferAttribute(new Uint32Array(mesh.triangles), 1));
  geo.computeBoundingSphere();
  return geo;
}

/** Lift of draped lines and overlays above the ground (world units). */
const LIFT = 0.06 * WORLD_SCALE;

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
  const lift = opts.lift ?? LIFT + 0.01 * WORLD_SCALE;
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

/** River ribbon tuning (world units). */
const RIBBON = {
  /**
   * Ribbon half-width relative to the water's half-width; the shader fades the water out at
   * the banks (ragged, soft edges), so the ribbon is a little wider than the water.
   */
  overhang: 1.35,
  /** Vertices across the ribbon (minus one). */
  across: 4,
  /** The ribbon narrows to a point over this length at the source. */
  taper: 0.7 * WORLD_SCALE,
  /** Lift above the ground where the ribbon drapes over the banks. */
  lift: 0.004 * WORLD_SCALE,
  /** Once a river is out at sea, its ribbon fades out over this length (under the ocean). */
  seaFade: 0.5 * WORLD_SCALE,
};

/**
 * River water ribbons along the courses (`surface.rivers`), in the geometry contract of
 * `createRiverWaterMaterial`: at the river's water level, or draped just above the ground where
 * that is higher, tapering to a point at the source. A tributary fades out inside its parent; a
 * river fades out under the sea past the coast (`riverFade` attribute, 0 = visible).
 */
export function buildRiverGeometry(surface: PlanetSurface): BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const fade: number[] = [];
  const center: number[] = [];
  const halfW: number[] = [];
  const index: number[] = [];
  const cols = RIBBON.across + 1;
  const R = surface.radius;
  const p = new Vector3();
  const next = new Vector3();
  const prev = new Vector3();
  const side = new Vector3();
  const q = new Vector3();
  const mid = new Vector3();
  let hint: CellId = 0;
  for (const course of surface.rivers) {
    const { points, water, half, along } = course;
    const n = half.length;
    const total = along[n - 1] as number;
    const endHalf = half[n - 1] as number;
    // A tributary stops just inside its parent, fading out over the parent's water.
    const end = course.joinHalf === null ? Infinity : total - 0.35 * course.joinHalf;
    const fadeStart =
      course.joinHalf === null ? Infinity : total - (1.2 * course.joinHalf + endHalf);
    let seaFrom = Infinity;
    let rows = 0;
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      const a = along[i] as number;
      if (a > end) break;
      p.set(points[3 * i] as number, points[3 * i + 1] as number, points[3 * i + 2] as number);
      const j0 = Math.max(0, i - 1);
      const j1 = Math.min(n - 1, i + 1);
      prev.set(
        points[3 * j0] as number,
        points[3 * j0 + 1] as number,
        points[3 * j0 + 2] as number,
      );
      next.set(
        points[3 * j1] as number,
        points[3 * j1 + 1] as number,
        points[3 * j1 + 2] as number,
      );
      side.crossVectors(next.sub(prev), p).normalize();
      const w = water[i] as number;
      const e = half[i] as number;
      const rh = e * RIBBON.overhang * Math.min(1, a / RIBBON.taper) ** 0.6;
      // Fade-outs: into the parent, and under the sea once the ground drops below sea level.
      const sc = surface.sample(p.x, p.y, p.z, hint, false);
      if (seaFrom === Infinity && sc.height < -0.005 * WORLD_SCALE) seaFrom = a;
      const joinFade =
        course.joinHalf === null ? 0 : (a - fadeStart) / Math.max(1e-6, end - fadeStart);
      const f = Math.min(1, Math.max(0, joinFade, (a - seaFrom) / RIBBON.seaFade));
      const rc = R + Math.max(w, sc.height + RIBBON.lift);
      mid.copy(p).multiplyScalar(rc);
      for (let c = 0; c < cols; c++) {
        const u = c / RIBBON.across;
        const off = (2 * u - 1) * rh;
        q.copy(p)
          .addScaledVector(side, off / R)
          .normalize();
        const s = surface.sample(q.x, q.y, q.z, hint, false);
        hint = surface.cellAt(q.x, q.y, q.z, hint);
        // At the water level, or draped over ground that rises above it.
        const r = R + Math.max(w, s.height + RIBBON.lift);
        pos.push(q.x * r, q.y * r, q.z * r);
        nrm.push(q.x, q.y, q.z);
        uv.push(u, a);
        fade.push(f);
        center.push(mid.x, mid.y, mid.z);
        halfW.push(rh);
      }
      if (rows > 0) {
        const r0 = base + (rows - 1) * cols;
        const r1 = r0 + cols;
        for (let c = 0; c < RIBBON.across; c++) {
          index.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
        }
      }
      rows++;
      if (f >= 1) break;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setAttribute('riverFade', new BufferAttribute(new Float32Array(fade), 1));
  geo.setAttribute('riverCenter', new BufferAttribute(new Float32Array(center), 3));
  geo.setAttribute('riverHalf', new BufferAttribute(new Float32Array(halfW), 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}
