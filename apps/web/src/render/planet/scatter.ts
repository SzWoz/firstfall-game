/**
 * Helpers for scattering small decorations (trees, feature markers) over cells, standing on the
 * rendered ground. Visual only: the hash below never feeds the sim.
 */
import {
  BufferAttribute,
  Color,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type InstancedMesh,
} from 'three';
import { cellCenter, cellCorners, type CellId, type Vec3 } from '@firstfall/sim/grid';
import type { City, PlanetMap, Tile } from '@firstfall/sim/types';
import { WORLD_SCALE, type PlanetSurface } from './surface';

/** Deterministic visual-only hash of (cell, index, salt) to [0, 1). */
export function hash01(cell: number, i: number, salt: number): number {
  let h = Math.imul(cell + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (salt * 0x27d4eb2f), 0x165667b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * A direction inside a cell: `t` (0 = center, 1 = the cell's border) towards the border point at
 * `around` (0..1, once around the cell). Unit length.
 */
export function cellPoint(surface: PlanetSurface, cell: CellId, t: number, around: number): Vec3 {
  const c = cellCenter(surface.grid, cell);
  const corners = cellCorners(surface.grid, cell);
  const n = corners.length;
  const f = (((around % 1) + 1) % 1) * n;
  const k = Math.floor(f) % n;
  const s = f - Math.floor(f);
  const a = corners[k] as Vec3;
  const b = corners[(k + 1) % n] as Vec3;
  const x = c[0] + t * (a[0] + (b[0] - a[0]) * s - c[0]);
  const y = c[1] + t * (a[1] + (b[1] - a[1]) * s - c[1]);
  const z = c[2] + t * (a[2] + (b[2] - a[2]) * s - c[2]);
  const len = Math.sqrt(x * x + y * y + z * z);
  return [x / len, y / len, z / len];
}

export interface GroundSpot {
  /** Unit direction. */
  dir: Vec3;
  /** Ground height above sea level (world units). */
  height: number;
  /** True where the spot lies in or right beside a river channel. */
  river: boolean;
}

/** The rendered ground at a direction (same field the globe mesh is built from). */
export function groundSpot(surface: PlanetSurface, dir: Vec3, cell: CellId): GroundSpot {
  const s = surface.sample(dir[0], dir[1], dir[2], cell, false);
  return {
    dir,
    height: s.height,
    river: s.wet > 0.2 || s.water >= s.height - 0.01 * WORLD_SCALE,
  };
}

const UP = new Vector3(0, 1, 0);
const tmpDir = new Vector3();
const tmpQ = new Quaternion();
const tmpYaw = new Quaternion();
const tmpPos = new Vector3();
const tmpScale = new Vector3();

/**
 * Instance matrix for a model standing upright at a ground spot: up = the radial direction,
 * turned by `yaw` around it, scaled by `scale` (xz) and `scaleY`, sunk `sink` world units into
 * the ground (hides the gap where the mesh is coarser than the height field).
 */
export function standMatrix(
  out: Matrix4,
  surface: PlanetSurface,
  spot: Pick<GroundSpot, 'dir' | 'height'>,
  yaw: number,
  scale: number,
  scaleY = scale,
  sink = 0,
): Matrix4 {
  tmpDir.set(spot.dir[0], spot.dir[1], spot.dir[2]);
  tmpQ.setFromUnitVectors(UP, tmpDir);
  tmpYaw.setFromAxisAngle(UP, yaw);
  tmpQ.multiply(tmpYaw);
  tmpPos.copy(tmpDir).multiplyScalar(surface.radius + Math.max(0, spot.height) - sink);
  tmpScale.set(scale, scaleY, scale);
  return out.compose(tmpPos, tmpQ, tmpScale);
}

/** Cells holding a city center. */
export function cityCells(cities: readonly City[]): Set<CellId> {
  return new Set(cities.map((c) => c.pos));
}

/** True if a building (any of a city's 7 cells, or a district) stands on the tile. */
export function hasBuilding(tile: Tile, cities: ReadonlySet<CellId>): boolean {
  return tile.district !== undefined || tile.ownerCityId !== undefined || cities.has(tile.cell);
}

/**
 * Where a tile's feature marker stands: off the center (units stand there), pushed further out
 * when a building stands on the tile, so the marker stays visible beside it.
 */
export function featureSpotDir(surface: PlanetSurface, tile: Tile, built: boolean): Vec3 {
  return cellPoint(surface, tile.cell, built ? 0.8 : 0.42, hash01(tile.cell, 0, 7));
}

/** Signature of the tile data decorations depend on (terrain, feature, district, cities). */
export function decorSignature(map: PlanetMap, cities: readonly City[]): string {
  return `${map.frequency}:${cities.map((c) => c.pos).join(',')}:${map.tiles
    .map((t) => `${t.terrain}${t.feature ?? ''}${t.district ?? ''}`)
    .join('|')}`;
}

/** Adds a constant vertex color attribute (a geometry built from primitives for merging). */
export function paint(geo: BufferGeometry, color: Color | string): BufferGeometry {
  const c = typeof color === 'string' ? new Color(color) : color;
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    arr[3 * i] = c.r;
    arr[3 * i + 1] = c.g;
    arr[3 * i + 2] = c.b;
  }
  geo.setAttribute('color', new BufferAttribute(arr, 3));
  return geo;
}

const noRaycast = () => undefined;

/** Instanced decorations never take clicks: they fall through to the globe. */
export function decorMesh<T extends InstancedMesh>(mesh: T): T {
  mesh.raycast = noRaycast;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}
