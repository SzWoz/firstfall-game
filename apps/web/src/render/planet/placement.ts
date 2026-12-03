import type { Tile } from '@firstfall/sim/types';

/**
 * Models are authored for a cell about 1.7 units across; this scales them to the globe's cells.
 * Purely visual.
 */
export function modelScale(cellSpacing: number): number {
  return cellSpacing / 1.75;
}

/** Height of the structure standing on a tile (in model units), so units can stand on top. */
export function structureHeight(tile: Tile | undefined): number {
  if (!tile) return 0;
  if (tile.district) return DISTRICT_PLATE_HEIGHT;
  // City cells: units stand on the plaza paving (city/cityModel.ts).
  if (tile.ownerCityId !== undefined) return CITY_PLAZA_HEIGHT;
  return 0;
}

/** Top of a city plaza above the ground (model units). */
export const CITY_PLAZA_HEIGHT = 0.013;

/** A district is a base plate; its buildings stand on it at the slot positions. */
export const DISTRICT_PLATE_HEIGHT = 0.08;
export const DISTRICT_PLATE_RADIUS = 0.72;

/**
 * Where slot `i` of `n` sits on the district plate (model units, x/z in the tile's tangent
 * plane): evenly spaced on a ring, the first one "north" of the center.
 */
export function slotOffset(i: number, n: number): [number, number, number] {
  if (n <= 1) return [0, DISTRICT_PLATE_HEIGHT, 0];
  const r = 0.4;
  const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
  return [r * Math.cos(a), DISTRICT_PLATE_HEIGHT, -r * Math.sin(a)];
}
