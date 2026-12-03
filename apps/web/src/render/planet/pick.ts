/**
 * Pointer picking on the globe without testing the (hundreds of thousands of) mesh triangles:
 * the ray is marched against the continuous surface (`PlanetSurface.topRadius`), between a
 * sphere that encloses the highest peak and the sea-level sphere, which the visible top never
 * dips below. Visual only.
 */
import { Matrix4, Ray, Vector3, type Intersection, type Object3D, type Raycaster } from 'three';
import type { CellId } from '@firstfall/sim/grid';
import { WORLD_SCALE, type PlanetSurface } from './surface';

/** Smallest march step (world units); bisection refines the crossing afterwards. */
const MIN_STEP = 0.01 * WORLD_SCALE;
const BISECT = 12;

/**
 * Distance along `ray` (object space, unit direction) to the first point where it meets the
 * visible top (ground, sea or river), or null if it misses the planet. `maxRadius` bounds the
 * ground from above.
 */
export function intersectSurface(
  surface: PlanetSurface,
  ray: Ray,
  maxRadius: number,
): number | null {
  const o = ray.origin;
  const d = ray.direction;
  const b = o.dot(d);
  const oo = o.lengthSq();
  const outer = b * b - (oo - maxRadius * maxRadius);
  if (outer < 0) return null;
  const sq = Math.sqrt(outer);
  const tExit = -b + sq;
  if (tExit < 0) return null;
  let tEnd = tExit;
  // Sea-level sphere: the top is at or above it, so the crossing is found before this point.
  const inner = b * b - (oo - surface.radius * surface.radius);
  let hitsSea = false;
  if (inner >= 0) {
    const ti = -b - Math.sqrt(inner);
    if (ti >= 0 && ti < tEnd) {
      tEnd = ti;
      hitsSea = true;
    }
  }
  let hint: CellId | undefined;
  const above = (t: number) => {
    const x = o.x + d.x * t;
    const y = o.y + d.y * t;
    const z = o.z + d.z * t;
    const top = surface.topRadius(x, y, z, hint);
    hint = surface.cellAt(x, y, z, hint);
    return Math.sqrt(x * x + y * y + z * z) - top;
  };
  let t0 = Math.max(0, -b - sq);
  let h0 = above(t0);
  if (h0 <= 0) return t0;
  while (t0 < tEnd) {
    const t1 = Math.min(tEnd, t0 + Math.max(MIN_STEP, 0.5 * h0));
    const h1 = above(t1);
    if (h1 <= 0) {
      // Bisect the crossing between t0 (above) and t1 (below).
      let lo = t0;
      let hi = t1;
      for (let i = 0; i < BISECT; i++) {
        const mid = 0.5 * (lo + hi);
        if (above(mid) > 0) lo = mid;
        else hi = mid;
      }
      return hi;
    }
    t0 = t1;
    h0 = h1;
  }
  return hitsSea ? tEnd : null;
}

/** Largest distance of any vertex from the center (a bound for `intersectSurface`). */
export function maxVertexRadius(positions: ArrayLike<number>): number {
  let max2 = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] as number;
    const y = positions[i + 1] as number;
    const z = positions[i + 2] as number;
    const r2 = x * x + y * y + z * z;
    if (r2 > max2) max2 = r2;
  }
  return Math.sqrt(max2);
}

/**
 * A `raycast` method for the globe mesh: reports one hit where the ray meets the surface, so
 * pointer events never test the mesh triangles.
 */
export function surfaceRaycast(
  surface: PlanetSurface,
  maxRadius: number,
): (this: Object3D, raycaster: Raycaster, intersects: Intersection[]) => void {
  const inverse = new Matrix4();
  const ray = new Ray();
  return function (this: Object3D, raycaster: Raycaster, intersects: Intersection[]) {
    inverse.copy(this.matrixWorld).invert();
    ray.copy(raycaster.ray).applyMatrix4(inverse);
    ray.direction.normalize();
    const t = intersectSurface(surface, ray, maxRadius);
    if (t === null) return;
    const point = ray.at(t, new Vector3()).applyMatrix4(this.matrixWorld);
    const distance = raycaster.ray.origin.distanceTo(point);
    if (distance < raycaster.near || distance > raycaster.far) return;
    intersects.push({ distance, point, object: this });
  };
}
