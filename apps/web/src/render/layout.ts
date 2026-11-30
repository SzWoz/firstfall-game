import { TERRAIN } from '@firstfall/sim/data/terrain';
import { axialToPixel, type HexCoord } from '@firstfall/sim/hex';
import type { PlanetMap, Tile } from '@firstfall/sim/types';

/** Hex circumradius in world units. Pointy-top hexes; sim's 2D y maps to world z. */
export const HEX_SIZE = 1;

export function hexToWorld(h: HexCoord): [x: number, z: number] {
  const p = axialToPixel(h, HEX_SIZE);
  return [p.x, p.y];
}

export function tileTop(tile: Tile | undefined): number {
  return tile ? TERRAIN[tile.terrain].height : 0;
}

export function mapCenter(map: PlanetMap): [x: number, z: number] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const t of Object.values(map.tiles)) {
    const [x, z] = hexToWorld(t.coord);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return [(minX + maxX) / 2, (minZ + maxZ) / 2];
}

/** R3F reports pointer travel in px; treat drags (camera pans) as non-clicks. */
export const CLICK_DRAG_TOLERANCE = 5;

/** Height of the structure standing on a tile (districts, cities), so units can stand on top. */
export function structureHeight(tile: Tile | undefined, isCityCenter: boolean): number {
  if (!tile) return 0;
  if (isCityCenter) return 1.35;
  if (tile.district === 'habitat') return 0.6;
  if (tile.district === 'barracks') return 0.45;
  if (tile.district) return 0.3;
  return 0;
}
