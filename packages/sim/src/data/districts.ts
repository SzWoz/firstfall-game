import type { DistrictId, Resources, TerrainId, UnitTypeId } from '../types';

export interface DistrictDef {
  id: DistrictId;
  name: string;
  color: string;
  /** Materials cost to build. */
  cost: number;
  /** Per-turn income added by this district. */
  income: Partial<Resources>;
  allowedTerrain: TerrainId[];
  /** Extra player unit capacity provided. */
  unitCap: number;
  /** Unit types this district allows the city to train. */
  enablesUnits: UnitTypeId[];
}

export const DISTRICTS: Record<DistrictId, DistrictDef> = {
  habitat: {
    id: 'habitat',
    name: 'Habitat',
    color: '#e0d7c6',
    cost: 15,
    income: { energy: 2 },
    allowedTerrain: ['plains', 'forest', 'sand', 'hills'],
    unitCap: 2,
    enablesUnits: [],
  },
  farm: {
    id: 'farm',
    name: 'Farm',
    color: '#e3c24a',
    cost: 10,
    income: { food: 3 },
    allowedTerrain: ['plains', 'forest'],
    unitCap: 0,
    enablesUnits: [],
  },
  mine: {
    id: 'mine',
    name: 'Mine',
    color: '#b5651d',
    cost: 10,
    income: { materials: 3 },
    allowedTerrain: ['hills', 'mountains'],
    unitCap: 0,
    enablesUnits: [],
  },
  barracks: {
    id: 'barracks',
    name: 'Barracks',
    color: '#c0392b',
    cost: 25,
    income: {},
    allowedTerrain: ['plains', 'sand'],
    unitCap: 0,
    enablesUnits: ['marine'],
  },
};

export const DISTRICT_IDS = Object.keys(DISTRICTS) as DistrictId[];
