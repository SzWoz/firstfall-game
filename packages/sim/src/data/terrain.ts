import type { TerrainId } from '../types';

export interface TerrainDef {
  id: TerrainId;
  name: string;
  color: string;
  /** Visual tile height in render units. */
  height: number;
  /** Movement point cost to enter; null = impassable for all units. */
  moveCost: number | null;
  /** Added to a defender's defense when standing on this terrain. */
  defenseBonus: number;
}

/**
 * Heights keep the visual order water < sand < plains/swamp < forest < hills < mountains/snow.
 * Both water types are impassable.
 */
export const TERRAIN: Record<TerrainId, TerrainDef> = {
  deepWater: {
    id: 'deepWater',
    name: 'Deep Water',
    color: '#1e3f66',
    height: 0.02,
    moveCost: null,
    defenseBonus: 0,
  },
  water: {
    id: 'water',
    name: 'Shallow Water',
    color: '#3a72a8',
    height: 0.05,
    moveCost: null,
    defenseBonus: 0,
  },
  sand: {
    id: 'sand',
    name: 'Sand',
    color: '#d9c58b',
    height: 0.12,
    moveCost: 1,
    defenseBonus: 0,
  },
  plains: {
    id: 'plains',
    name: 'Plains',
    color: '#9bb55a',
    height: 0.2,
    moveCost: 1,
    defenseBonus: 0,
  },
  swamp: {
    id: 'swamp',
    name: 'Swamp',
    color: '#5b6b3a',
    height: 0.18,
    moveCost: 2,
    defenseBonus: 0,
  },
  forest: {
    id: 'forest',
    name: 'Forest',
    color: '#3f7a3a',
    height: 0.3,
    moveCost: 2,
    defenseBonus: 1,
  },
  hills: {
    id: 'hills',
    name: 'Hills',
    color: '#8f9a5e',
    height: 0.45,
    moveCost: 2,
    defenseBonus: 1,
  },
  mountains: {
    id: 'mountains',
    name: 'Mountains',
    color: '#8a7f73',
    height: 0.7,
    moveCost: 3,
    defenseBonus: 2,
  },
  snow: {
    id: 'snow',
    name: 'Snow',
    color: '#e8eef2',
    height: 0.6,
    moveCost: 3,
    defenseBonus: 1,
  },
  alienNest: {
    id: 'alienNest',
    name: 'Alien Nest',
    color: '#7a2f6f',
    height: 0.35,
    moveCost: null,
    defenseBonus: 0,
  },
};
