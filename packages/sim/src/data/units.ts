import type { Owner, Resources, UnitTypeId } from '../types';

/** A unit type's stats on the tactical battlefield (sim/battle/). */
export interface TacticalStats {
  /** Action points per round. */
  ap: number;
  /** Battle cells per AP of movement (slow cells count double). */
  speed: number;
  /** Shot range in cells (1 for melee units). */
  range: number;
  /** Base hit chance in percent (melee strikes always hit). */
  aim: number;
  /** Ticks from starting a shot or strike to its impact. */
  aimTicks: number;
  /** Wins cell conflicts and acts first within a tick. */
  initiative: number;
  /** Sight radius in cells (+1 on high ground). */
  sight: number;
  /** Fights by melee strikes on adjacent cells instead of shooting. */
  melee: boolean;
}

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
  /** Player units: work points to train it in a production queue. */
  work: number;
  /** Food consumed per turn while alive (player units). */
  upkeepFood: number;
  /** Fauna: strength tier (1..3); a nest spawns only the tiers its level allows. */
  tier: number;
  tactical: TacticalStats;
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
    work: 10,
    upkeepFood: 1,
    tier: 1,
    tactical: {
      ap: 2,
      speed: 4,
      range: 7,
      aim: 70,
      aimTicks: 8,
      initiative: 5,
      sight: 8,
      melee: false,
    },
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
    work: 0,
    upkeepFood: 0,
    tier: 1,
    tactical: {
      ap: 2,
      speed: 6,
      range: 1,
      aim: 100,
      aimTicks: 4,
      initiative: 7,
      sight: 7,
      melee: true,
    },
  },
};
