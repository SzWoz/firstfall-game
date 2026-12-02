import type {
  DistrictId,
  ResourceType,
  Resources,
  TerrainId,
  TileStatId,
  UnitTypeId,
} from '../types';

/** +1 `resource` per turn for every `per` points of the tile's `stat` (see sim/tileStats.ts). */
export interface StatYield {
  stat: TileStatId;
  resource: ResourceType;
  per: number;
}

export interface DistrictDef {
  id: DistrictId;
  name: string;
  color: string;
  /** Materials cost to build. */
  cost: number;
  /** Per-turn income added by this district. */
  income: Partial<Resources>;
  allowedTerrain: TerrainId[];
  /** Bonus income from the stats of the tile it stands on. */
  statYield: StatYield[];
  /** Extra player unit capacity provided. */
  unitCap: number;
  /** Unit types this district allows the city to train. */
  enablesUnits: UnitTypeId[];
  /** Building slots inside the district (see data/buildings.ts). */
  slots: number;
  /**
   * Cost of each level-up: entry 0 takes the district from level 1 to 2, and so on. The max
   * level is `levelCosts.length + 1`; every level above 1 adds an upgrade slot.
   */
  levelCosts: Partial<Resources>[];
}

/** Highest level a district of this type can reach. */
export function maxDistrictLevel(def: DistrictDef): number {
  return def.levelCosts.length + 1;
}

export const DISTRICTS: Record<DistrictId, DistrictDef> = {
  habitat: {
    id: 'habitat',
    name: 'Habitat',
    color: '#e0d7c6',
    cost: 15,
    income: { energy: 2 },
    statYield: [
      { stat: 'sunlight', resource: 'energy', per: 2 },
      { stat: 'geothermal', resource: 'energy', per: 2 },
    ],
    allowedTerrain: ['plains', 'forest', 'sand', 'hills'],
    unitCap: 2,
    enablesUnits: [],
    slots: 3,
    levelCosts: [{ materials: 20 }, { materials: 30, alloys: 6 }],
  },
  farm: {
    id: 'farm',
    name: 'Farm',
    color: '#e3c24a',
    cost: 10,
    income: { food: 3 },
    statYield: [{ stat: 'fertility', resource: 'food', per: 2 }],
    allowedTerrain: ['plains', 'forest'],
    unitCap: 0,
    enablesUnits: [],
    slots: 3,
    levelCosts: [{ materials: 20 }, { materials: 30, alloys: 6 }],
  },
  mine: {
    id: 'mine',
    name: 'Mine',
    color: '#b5651d',
    cost: 10,
    income: { materials: 3 },
    statYield: [{ stat: 'minerals', resource: 'materials', per: 2 }],
    allowedTerrain: ['hills', 'mountains'],
    unitCap: 0,
    enablesUnits: [],
    slots: 3,
    levelCosts: [{ materials: 20 }, { materials: 30, alloys: 6 }],
  },
  barracks: {
    id: 'barracks',
    name: 'Barracks',
    color: '#c0392b',
    cost: 25,
    income: {},
    statYield: [],
    allowedTerrain: ['plains', 'sand'],
    unitCap: 0,
    enablesUnits: ['marine'],
    slots: 3,
    levelCosts: [{ materials: 20 }, { materials: 30, alloys: 6 }],
  },
};

export const DISTRICT_IDS = Object.keys(DISTRICTS) as DistrictId[];
