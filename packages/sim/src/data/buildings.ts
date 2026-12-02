import type { BuildingId, DistrictId, Resources } from '../types';

/** A building that stands in one slot of a district. */
export interface BuildingDef {
  id: BuildingId;
  name: string;
  /** The district type it can be built in. */
  district: DistrictId;
  description: string;
  color: string;
  /** One-off cost to build, paid from the owning city's network. */
  cost: Partial<Resources>;
  /**
   * Consumed every turn from the network. A building whose input isn't available that turn is
   * idle and produces nothing. Empty: always works.
   */
  input: Partial<Resources>;
  /** Produced every turn the building works, into its city's stock. */
  output: Partial<Resources>;
  /** Extra player unit capacity provided. */
  unitCap: number;
}

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  housingBlock: {
    id: 'housingBlock',
    name: 'Housing Block',
    district: 'habitat',
    description: 'Prefab quarters for more colonists.',
    color: '#f5efe3',
    cost: { materials: 14 },
    input: {},
    output: {},
    unitCap: 1,
  },
  solarArray: {
    id: 'solarArray',
    name: 'Solar Array',
    district: 'habitat',
    description: 'Panels feeding the habitat grid.',
    color: '#4f7cac',
    cost: { materials: 10 },
    input: {},
    output: { energy: 2 },
    unitCap: 0,
  },
  irrigation: {
    id: 'irrigation',
    name: 'Irrigation',
    district: 'farm',
    description: 'Pumps and channels for the fields.',
    color: '#5aa9a1',
    cost: { materials: 8 },
    input: {},
    output: { food: 2 },
    unitCap: 0,
  },
  hydroponics: {
    id: 'hydroponics',
    name: 'Hydroponics',
    district: 'farm',
    description: 'Lit grow tanks: food for power.',
    color: '#8bc34a',
    cost: { materials: 10, alloys: 3 },
    input: { energy: 1 },
    output: { food: 4 },
    unitCap: 0,
  },
  oreExtractor: {
    id: 'oreExtractor',
    name: 'Ore Extractor',
    district: 'mine',
    description: 'Drills and conveyors digging raw ore.',
    color: '#8d6e63',
    cost: { materials: 10 },
    input: {},
    output: { ore: 2 },
    unitCap: 0,
  },
  smelter: {
    id: 'smelter',
    name: 'Smelter',
    district: 'mine',
    description: 'Smelts ore into alloys, burning energy.',
    color: '#e07a3f',
    cost: { materials: 16 },
    input: { ore: 2, energy: 1 },
    output: { alloys: 1 },
    unitCap: 0,
  },
  drillYard: {
    id: 'drillYard',
    name: 'Drill Yard',
    district: 'barracks',
    description: 'Training grounds for a larger garrison.',
    color: '#a33a2f',
    cost: { materials: 8, alloys: 4 },
    input: {},
    output: {},
    unitCap: 1,
  },
};

export const BUILDING_IDS = Object.keys(BUILDINGS) as BuildingId[];

/** Buildings that can stand in a district of this type, in definition order. */
export function buildingsFor(district: DistrictId): BuildingDef[] {
  return BUILDING_IDS.map((id) => BUILDINGS[id]).filter((b) => b.district === district);
}
