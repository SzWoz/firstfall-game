/** Placement helpers for squads standing on the planet map. Visual only. */
import { Quaternion, Vector3 } from 'three';
import type { Anchor } from '../planet/geometry';

/** Where a unit's squad stands on the globe (as `UnitMesh` places it). */
export interface MapUnitPlacement {
  anchor: Anchor;
  /** Model scale of the tile (`modelScale`). */
  scale: number;
  /** Height of the structure under it (model units). */
  baseY: number;
  /** Place within the tile and size, for units standing in an army. */
  offset: [number, number];
  size: number;
}

/**
 * Seconds a squad takes to walk `cells` map cells (a cell is several squad lengths, so this is
 * a run; the walk clips take their stride from the ground covered).
 */
export function walkSeconds(cells: number): number {
  return Math.min(2.8, 0.45 + 0.75 * cells);
}

const tmpQ = new Quaternion();

/** Yaw of the direction from `from` to `to`, in the tangent frame of `to` (front = +z). */
export function tangentYaw(from: Anchor, to: Anchor): number | undefined {
  const d = new Vector3().subVectors(to.position, from.position);
  if (d.lengthSq() < 1e-10) return undefined;
  d.applyQuaternion(tmpQ.copy(to.quaternion).invert());
  return Math.atan2(d.x, d.z);
}

const tmpA = new Vector3();

/** The anchor `k` (0..1) of the way from `a` to `b`, following the globe's curve. */
export function lerpAnchor(a: Anchor, b: Anchor, k: number, out: Anchor): Anchor {
  const ra = a.position.length();
  const rb = b.position.length();
  tmpA.copy(a.position).lerp(b.position, k);
  out.position.copy(tmpA).setLength(ra + (rb - ra) * k);
  out.quaternion.copy(a.quaternion).slerp(b.quaternion, k);
  return out;
}
