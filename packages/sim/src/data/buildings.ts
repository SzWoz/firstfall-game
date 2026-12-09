import type { BuildingId, DistrictId, Resources, UnitTypeId } from '../types';

/**
 * A building of a city or of a district. It is built through the site's production queue (cost
 * paid when queued, then `work` points of the site's work rate), stands at most once per site
 * and needs the site at `minLevel` (city level for city buildings, district level otherwise).
 * Effects are optional: production (`input` / `output`), `boost` on the district's own output,
 * `defense` and `turretAttack` for the tile, `unitCap`, `housing`, `growth`, `enablesUnits`.
 */
export interface BuildingDef {
  id: BuildingId;
  name: string;
  /** Where it can stand: only in a city, or in these district types (and `'city'`: cities too). */
  site: 'city' | readonly (DistrictId | 'city')[];
  description: string;
  color: string;
  /** Lowest level of the site (city or district) it can be queued at. */
  minLevel: number;
  /** One-off cost, paid from the site city's network when queued (refunded if cancelled). */
  cost: Partial<Resources>;
  /** Work points to finish it (the site adds its work rate every turn). */
  work: number;
  /**
   * Consumed every turn from the network. A building whose input isn't available that turn is
   * idle and produces nothing. Empty: always works.
   */
  input: Partial<Resources>;
  /** Produced every turn the building works, into its city's stock. */
  output: Partial<Resources>;
  /**
   * District buildings: percent more of these resources from the district's own production (its
   * yield plus its buildings' output), rounded half up per resource.
   */
  boost: Partial<Resources>;
  /** Defense bonus for a unit on the tile (a district's tile, or every cell of a city). */
  defense: number;
  /**
   * District buildings, end of turn: attack strength of a shot at one fauna unit on or next to
   * the tile (0 = no turret). The weakest target in reach (lowest hp, then id) is hit.
   */
  turretAttack: number;
  /** Extra player unit capacity provided. */
  unitCap: number;
  /** Extra population room for the city (its own or its district's city). */
  housing: number;
  /** Extra food toward the city's growth every turn. */
  growth: number;
  /** Unit types the site's queue may train. */
  enablesUnits: readonly UnitTypeId[];
}

const ALL: readonly DistrictId[] = ['habitat', 'farm', 'mine', 'barracks'];

const base = {
  minLevel: 1,
  input: {},
  output: {},
  boost: {},
  defense: 0,
  turretAttack: 0,
  unitCap: 0,
  housing: 0,
  growth: 0,
  enablesUnits: [],
} as const;

export const BUILDINGS: Record<BuildingId, BuildingDef> = {
  // --- Districts --------------------------------------------------------------------------
  housingBlock: {
    ...base,
    id: 'housingBlock',
    name: 'Housing Block',
    site: ['habitat'],
    description: 'Prefab quarters for more colonists.',
    color: '#f5efe3',
    cost: { materials: 14 },
    work: 10,
    unitCap: 1,
    housing: 2,
  },
  solarArray: {
    ...base,
    id: 'solarArray',
    name: 'Solar Array',
    site: ['habitat'],
    description: 'Panels feeding the habitat grid.',
    color: '#4f7cac',
    cost: { materials: 10 },
    work: 8,
    output: { energy: 2 },
  },
  irrigation: {
    ...base,
    id: 'irrigation',
    name: 'Irrigation',
    site: ['farm'],
    description: 'Pumps and channels for the fields.',
    color: '#5aa9a1',
    cost: { materials: 8 },
    work: 8,
    output: { food: 2 },
  },
  hydroponics: {
    ...base,
    id: 'hydroponics',
    name: 'Hydroponics',
    site: ['farm'],
    description: 'Lit grow tanks: food for power.',
    color: '#8bc34a',
    minLevel: 2,
    cost: { materials: 10, alloys: 3 },
    work: 12,
    input: { energy: 1 },
    output: { food: 4 },
  },
  oreExtractor: {
    ...base,
    id: 'oreExtractor',
    name: 'Ore Extractor',
    site: ['mine'],
    description: 'Drills and conveyors digging raw ore.',
    color: '#8d6e63',
    cost: { materials: 10 },
    work: 8,
    output: { ore: 2 },
  },
  smelter: {
    ...base,
    id: 'smelter',
    name: 'Smelter',
    site: ['mine'],
    description: 'Smelts ore into alloys, burning energy.',
    color: '#e07a3f',
    cost: { materials: 16 },
    work: 12,
    input: { ore: 2, energy: 1 },
    output: { alloys: 1 },
  },
  drillYard: {
    ...base,
    id: 'drillYard',
    name: 'Drill Yard',
    site: ['barracks'],
    description: 'Training grounds for a larger garrison.',
    color: '#a33a2f',
    cost: { materials: 8, alloys: 4 },
    work: 10,
    unitCap: 1,
  },
  perimeterWall: {
    ...base,
    id: 'perimeterWall',
    name: 'Perimeter Wall',
    site: [...ALL, 'city'],
    description:
      'Armored wall segments and a shield fence around the site; walls of neighboring sites join.',
    color: '#94a3b8',
    minLevel: 2,
    cost: { materials: 12 },
    work: 10,
    defense: 2,
  },
  defenseTurret: {
    ...base,
    id: 'defenseTurret',
    name: 'Defense Turret',
    site: ALL,
    description: 'An automated gun that fires at fauna on or next to the district each turn.',
    color: '#f97316',
    minLevel: 2,
    cost: { materials: 10, alloys: 4 },
    work: 12,
    turretAttack: 6,
  },
  fusionCell: {
    ...base,
    id: 'fusionCell',
    name: 'Fusion Cell',
    site: ['habitat'],
    description: 'A compact reactor core feeding the habitat grid.',
    color: '#38bdf8',
    minLevel: 2,
    cost: { materials: 12, alloys: 3 },
    work: 12,
    boost: { energy: 25 },
  },
  cropDrones: {
    ...base,
    id: 'cropDrones',
    name: 'Crop Drones',
    site: ['farm'],
    description: 'A swarm of drones seeding, spraying and harvesting the fields.',
    color: '#a3e635',
    minLevel: 2,
    cost: { materials: 12, alloys: 2 },
    work: 12,
    boost: { food: 25 },
  },
  autoHaulers: {
    ...base,
    id: 'autoHaulers',
    name: 'Auto Haulers',
    site: ['mine'],
    description: 'Self-driving haulers moving rock and ore around the clock.',
    color: '#facc15',
    minLevel: 2,
    cost: { materials: 14, alloys: 3 },
    work: 12,
    boost: { materials: 25, ore: 25 },
  },
  holoTraining: {
    ...base,
    id: 'holoTraining',
    name: 'Holo Training',
    site: ['barracks'],
    description: 'Holographic combat drills: room for a larger garrison.',
    color: '#22d3ee',
    minLevel: 2,
    cost: { materials: 10, alloys: 4 },
    work: 12,
    unitCap: 1,
  },

  // --- Cities -----------------------------------------------------------------------------
  habStack: {
    ...base,
    id: 'habStack',
    name: 'Hab Stack',
    site: 'city',
    description: 'Stacked pressurized living modules: room for more colonists.',
    color: '#e2e8f0',
    cost: { materials: 18 },
    work: 12,
    housing: 4,
  },
  fabricator: {
    ...base,
    id: 'fabricator',
    name: 'Fabricator',
    site: 'city',
    description: 'Automated print halls turning regolith into building stock.',
    color: '#f59e0b',
    cost: { materials: 20 },
    work: 14,
    output: { materials: 2 },
  },
  trainingHall: {
    ...base,
    id: 'trainingHall',
    name: 'Training Hall',
    site: 'city',
    description: 'Drill halls and armories: the city can train marines.',
    color: '#ef4444',
    cost: { materials: 22 },
    work: 14,
    unitCap: 1,
    enablesUnits: ['marine'],
  },
  powerCore: {
    ...base,
    id: 'powerCore',
    name: 'Power Core',
    site: 'city',
    description: 'A shielded fusion core under the city.',
    color: '#38bdf8',
    minLevel: 2,
    cost: { materials: 20, alloys: 2 },
    work: 16,
    output: { energy: 3 },
  },
  medBay: {
    ...base,
    id: 'medBay',
    name: 'Med Bay',
    site: 'city',
    description: 'Clinics and gene labs: the colony grows faster.',
    color: '#f43f5e',
    minLevel: 2,
    cost: { materials: 18 },
    work: 14,
    growth: 2,
  },
  shieldPylon: {
    ...base,
    id: 'shieldPylon',
    name: 'Shield Pylon',
    site: 'city',
    description: 'Projected shield domes over the streets of the city.',
    color: '#818cf8',
    minLevel: 3,
    cost: { materials: 16, alloys: 4 },
    work: 16,
    defense: 2,
  },
};

export const BUILDING_IDS = Object.keys(BUILDINGS) as BuildingId[];

/** Can this building stand in a district of this type (`'city'`: in a city)? */
export function buildingFits(def: BuildingDef, site: DistrictId | 'city'): boolean {
  return def.site === 'city' ? site === 'city' : def.site.includes(site);
}

/** Buildings that can stand in a city or a district of this type, in definition order. */
export function buildingsFor(site: DistrictId | 'city'): BuildingDef[] {
  return BUILDING_IDS.map((id) => BUILDINGS[id]).filter((b) => buildingFits(b, site));
}
