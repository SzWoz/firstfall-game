import type { Resources } from '../types';

/** Global tuning constants. Keep gameplay numbers here or in the other data files, not in sim code. */
export const BALANCE = {
  /**
   * Nests on the smallest planet. A bigger planet gets round(nestCount * s) nests, s being its
   * linear size (frequency / PLANETGEN.baseFrequency); distances below are in cells.
   */
  nestCount: 3,
  minNestDistanceFromCity: 7,
  minNestSpacing: 5,
  /** Stock of the first city. */
  startingResources: { food: 20, materials: 40, energy: 10, ore: 0, alloys: 0 } satisfies Resources,
  cityCenterIncome: { food: 2, materials: 2, energy: 1 } satisfies Partial<Resources>,
  baseUnitCap: 2,

  // Cities (docs/city-rework.md).
  /** Population of a new city. */
  startPop: 1,
  /** Food eaten per pop per turn (from the city's network). */
  popFood: 1,
  /** Population room of every city before housing buildings and districts. */
  baseHousing: 4,
  /** Food needed for the next pop: growthBase + growthPerPop * pop. */
  growthBase: 6,
  growthPerPop: 3,
  /** Pop needed for each city level (entry 0 = level 1). */
  cityLevelPop: [1, 4, 8, 13, 20],
  /** Border cells a city claims on reaching each level (entry 0 = level 1: none). */
  borderClaims: [0, 5, 5, 6, 6],
  /** Work rate of a city: cityBaseWork + workPerPop * pop. */
  cityBaseWork: 3,
  workPerPop: 1,
  /** Work rate of a district by level (entry 0 = level 1). */
  districtWork: [3, 4, 5],
  /** Most entries in one production queue. */
  queueMax: 8,
  nestMaxHp: 15,
  nestDefense: 4,
  /** A nest gains a level every this many turns since its last level-up (see NEST_LEVELS). */
  nestLevelUpTurns: 25,
  /**
   * Most units of one owner on a tile. The units of one owner on a tile form an army: they move
   * and attack together, and armies merge or split by moving units between tiles.
   */
  armySize: 6,
  /** Fauna wandering is leashed to this distance from their nest when idle. */
  faunaLeash: 5,
  /** Damage formula scale; see sim/combat.ts. */
  damageScale: 1.5,
  /** Resources stolen from the raided city's own stock when fauna raids its center. */
  raidLoss: { food: 4, materials: 4, ore: 2, alloys: 2 } satisfies Partial<Resources>,
  logLimit: 40,

  // Tactical battles (sim/battle/, docs/tactical-combat.md).
  /** Fixed ticks per battle round (10 ticks = 1 s of playback). */
  battleRoundTicks: 50,
  /** Action points per unit per round (also `UnitDef.tactical.ap`). */
  battleAp: 2,
  /** Rounds a battle may play per map turn. */
  battleRoundsPerTurn: 3,
  /** Most units of one side on the battlefield; the rest wait in the reinforcement queue. */
  battleMaxUnits: 12,
  /** After this many rounds the attacker withdraws. */
  battleMaxRounds: 12,
  /** Radius of the patch of battle cells one map hex becomes. */
  battlePatchRadius: 4,
  /** Aim penalty of half / full cover facing the shooter. */
  battleHalfCover: 20,
  battleFullCover: 40,
  /** Aim lost per cell beyond half the weapon's range. */
  battleRangePenalty: 5,
  /** Aim gained shooting from high ground at a lower target. */
  battleHighGround: 15,
  /** Aim penalty of an overwatch reaction shot and of an advancing snap shot. */
  battleOverwatchPenalty: 15,
  battleAdvancePenalty: 25,
  /** Hit chance is clamped to this range (percent). */
  battleMinHit: 5,
  battleMaxHit: 95,
  /** Ticks a mover waits for an occupied cell to clear before it gives up the move. */
  battleWaitTicks: 3,
} as const;
