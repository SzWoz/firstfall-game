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
} as const;
