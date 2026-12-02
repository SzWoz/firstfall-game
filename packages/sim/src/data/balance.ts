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
  startingResources: { food: 20, materials: 40, energy: 10 } satisfies Resources,
  cityCenterIncome: { food: 2, materials: 2, energy: 1 } satisfies Resources,
  baseUnitCap: 2,
  nestMaxHp: 15,
  nestDefense: 4,
  /** Nests spawn when turn % interval === 0. */
  nestSpawnInterval: 3,
  maxFaunaPerNest: 2,
  /** Fauna wandering is leashed to this distance from their nest when idle. */
  faunaLeash: 5,
  /** Damage formula scale; see sim/combat.ts. */
  damageScale: 1.5,
  /** Resources stolen when fauna raids a city center. */
  raidLoss: { food: 4, materials: 4, energy: 0 } satisfies Resources,
  logLimit: 40,
} as const;
