import type { DistrictId, Resources, UpgradeId } from '../types';

/**
 * A district upgrade: fills an upgrade slot (a district gets one per level above 1). Either a
 * structure that changes the tile (walls, turrets) or a boost to the district's numbers (shown
 * as machines and drones working the district).
 */
export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  description: string;
  kind: 'structure' | 'boost';
  /** District types it can be built in. */
  districts: readonly DistrictId[];
  color: string;
  cost: Partial<Resources>;
  /**
   * Percent more of these resources from the district's own production (its yield plus its
   * buildings' output), rounded half up per resource.
   */
  boost: Partial<Resources>;
  /** Defense bonus for a unit standing on the district's tile. */
  defense: number;
  /**
   * End of turn: attack strength of a shot at one fauna unit on or next to the tile (0 = no
   * turret). The weakest target in reach (lowest hp, then id) is hit; turrets don't take damage.
   */
  turretAttack: number;
  /** Extra player unit capacity provided. */
  unitCap: number;
}

const ALL: readonly DistrictId[] = ['habitat', 'farm', 'mine', 'barracks'];

const base = { boost: {}, defense: 0, turretAttack: 0, unitCap: 0 } as const;

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  perimeterWall: {
    ...base,
    id: 'perimeterWall',
    name: 'Perimeter Wall',
    description: 'Armored wall segments and a shield fence around the district.',
    kind: 'structure',
    districts: ALL,
    color: '#94a3b8',
    cost: { materials: 12 },
    defense: 2,
  },
  defenseTurret: {
    ...base,
    id: 'defenseTurret',
    name: 'Defense Turret',
    description: 'An automated gun that fires at fauna on or next to the district each turn.',
    kind: 'structure',
    districts: ALL,
    color: '#f97316',
    cost: { materials: 10, alloys: 4 },
    turretAttack: 6,
  },
  fusionCell: {
    ...base,
    id: 'fusionCell',
    name: 'Fusion Cell',
    description: 'A compact reactor core feeding the habitat grid.',
    kind: 'boost',
    districts: ['habitat'],
    color: '#38bdf8',
    cost: { materials: 12, alloys: 3 },
    boost: { energy: 25 },
  },
  cropDrones: {
    ...base,
    id: 'cropDrones',
    name: 'Crop Drones',
    description: 'A swarm of drones seeding, spraying and harvesting the fields.',
    kind: 'boost',
    districts: ['farm'],
    color: '#a3e635',
    cost: { materials: 12, alloys: 2 },
    boost: { food: 25 },
  },
  autoHaulers: {
    ...base,
    id: 'autoHaulers',
    name: 'Auto Haulers',
    description: 'Self-driving haulers moving rock and ore around the clock.',
    kind: 'boost',
    districts: ['mine'],
    color: '#facc15',
    cost: { materials: 14, alloys: 3 },
    boost: { materials: 25, ore: 25 },
  },
  holoTraining: {
    ...base,
    id: 'holoTraining',
    name: 'Holo Training',
    description: 'Holographic combat drills: room for a larger garrison.',
    kind: 'boost',
    districts: ['barracks'],
    color: '#22d3ee',
    cost: { materials: 10, alloys: 4 },
    unitCap: 1,
  },
};

export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[];

/** Upgrades that can stand in a district of this type, in definition order. */
export function upgradesFor(district: DistrictId): UpgradeDef[] {
  return UPGRADE_IDS.map((id) => UPGRADES[id]).filter((u) => u.districts.includes(district));
}
