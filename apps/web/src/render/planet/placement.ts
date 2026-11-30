import type { Tile } from '@firstfall/sim/types';

/**
 * Models are authored for a cell about 1.7 units across; this scales them to the globe's cells.
 * Purely visual.
 */
export function modelScale(cellSpacing: number): number {
  return cellSpacing / 1.75;
}

/** Height of the structure standing on a tile (in model units), so units can stand on top. */
export function structureHeight(tile: Tile | undefined, isCityCenter: boolean): number {
  if (!tile) return 0;
  if (isCityCenter) return 1.35;
  if (tile.district === 'habitat') return 0.6;
  if (tile.district === 'barracks') return 0.45;
  if (tile.district) return 0.3;
  return 0;
}
