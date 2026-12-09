import type { Tile } from '@firstfall/sim/types';

/**
 * Models are authored for a cell about 1.7 units across; this scales them to the globe's cells.
 * Purely visual.
 */
export function modelScale(cellSpacing: number): number {
  return cellSpacing / 1.75;
}

/**
 * Height of what a unit stands on, above the ground (model units): the paving of a city's
 * plazas; districts keep their middle clear at ground level.
 */
export function structureHeight(tile: Tile | undefined): number {
  if (!tile || tile.district) return 0;
  // City cells: units stand on the plaza paving (city/cityModel.ts).
  if (tile.ownerCityId !== undefined) return CITY_PLAZA_HEIGHT;
  return 0;
}

/** Top of a city plaza above the ground (model units). */
export const CITY_PLAZA_HEIGHT = 0.013;
