import type { TerrainId } from '../types';

export interface TerrainDef {
  id: TerrainId;
  name: string;
  color: string;
  /** Movement point cost to enter; null = impassable for all units. */
  moveCost: number | null;
  /** Added to a defender's defense when standing on this terrain. */
  defenseBonus: number;
}

/**
 * Deep water is oceans and seas, shallow water is lakes. Both are
 * impassable. Rivers are not terrain: they are polylines in `PlanetMap.rivers`.
 * `color` is the biome's ground color as seen from orbit (the globe blends these).
 */
export const TERRAIN: Record<TerrainId, TerrainDef> = {
  deepWater: {
    id: 'deepWater',
    name: 'Deep Water',
    color: '#123a5c',
    moveCost: null,
    defenseBonus: 0,
  },
  water: {
    id: 'water',
    name: 'Shallow Water',
    color: '#2f6f99',
    moveCost: null,
    defenseBonus: 0,
  },
  sand: {
    id: 'sand',
    name: 'Sand',
    color: '#d4b47c',
    moveCost: 1,
    defenseBonus: 0,
  },
  plains: {
    id: 'plains',
    name: 'Plains',
    color: '#6f8c3c',
    moveCost: 1,
    defenseBonus: 0,
  },
  swamp: {
    id: 'swamp',
    name: 'Swamp',
    color: '#45533a',
    moveCost: 2,
    defenseBonus: 0,
  },
  forest: {
    id: 'forest',
    name: 'Forest',
    color: '#1f4220',
    moveCost: 2,
    defenseBonus: 1,
  },
  hills: {
    id: 'hills',
    name: 'Hills',
    color: '#7a7448',
    moveCost: 2,
    defenseBonus: 1,
  },
  mountains: {
    id: 'mountains',
    name: 'Mountains',
    color: '#6e655b',
    moveCost: 3,
    defenseBonus: 2,
  },
  snow: {
    id: 'snow',
    name: 'Snow',
    color: '#eef2f5',
    moveCost: 3,
    defenseBonus: 1,
  },
  alienNest: {
    id: 'alienNest',
    name: 'Alien Nest',
    color: '#6b2a5e',
    moveCost: null,
    defenseBonus: 0,
  },
};
