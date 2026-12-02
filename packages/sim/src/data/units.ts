import type { Owner, Resources, UnitTypeId } from '../types';

export interface UnitDef {
  id: UnitTypeId;
  name: string;
  owner: Owner;
  color: string;
  maxHp: number;
  attack: number;
  defense: number;
  moves: number;
  /** Fauna: detection radius for choosing targets. */
  sight: number;
  cost: Partial<Resources>;
  /** Food consumed per turn while alive (player units). */
  upkeepFood: number;
  /** Fauna: strength tier (1..3); a nest spawns only the tiers its level allows. */
  tier: number;
}

export const UNITS: Record<UnitTypeId, UnitDef> = {
  marine: {
    id: 'marine',
    name: 'Marine',
    owner: 'player',
    color: '#3b82f6',
    maxHp: 10,
    attack: 4,
    defense: 3,
    moves: 3,
    sight: 0,
    cost: { materials: 10, energy: 5 },
    upkeepFood: 1,
    tier: 1,
  },
  crawler: {
    id: 'crawler',
    name: 'Crawler',
    owner: 'fauna',
    color: '#a21caf',
    maxHp: 6,
    attack: 4,
    defense: 1,
    moves: 3,
    sight: 5,
    cost: {},
    upkeepFood: 0,
    tier: 1,
  },
};
