import type { TerrainId } from '../sim/types';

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

export const TERRAIN: Record<TerrainId, TerrainDef> = {
  plains: {
    id: 'plains',
    name: 'Plains',
    color: '#9bb55a',
    height: 0.2,
    moveCost: 1,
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
  mountains: {
    id: 'mountains',
    name: 'Mountains',
    color: '#8a7f73',
    height: 0.7,
    moveCost: 3,
    defenseBonus: 2,
  },
  water: {
    id: 'water',
    name: 'Water',
    color: '#2f5f8f',
    height: 0.05,
    moveCost: null,
    defenseBonus: 0,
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
