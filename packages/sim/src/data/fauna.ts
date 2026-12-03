/**
 * Nest levels: what a nest of each level spawns and how much fauna it keeps on the map. A nest's
 * level is rolled at map generation (`PLANETGEN.nestLevelWeights`) and grows with age
 * (`BALANCE.nestLevelUpTurns`). Plan: docs/tactical-combat.md.
 */
export interface NestLevelDef {
  level: number;
  /** Fauna tiers this nest may spawn (`UnitDef.tier`). */
  tiers: readonly number[];
  /** Most units of this nest alive on the map at once. */
  capacity: number;
  /** Turns between spawns while the nest is below capacity. */
  respawnTurns: number;
  /** Battle brood: a battle at this nest spawns fauna at the nest every `broodEvery` rounds. */
  broodEvery: number;
  /** Units per brood, [min, max]. */
  broodCount: readonly [number, number];
}

export const NEST_LEVELS: readonly NestLevelDef[] = [
  { level: 1, tiers: [1], capacity: 2, respawnTurns: 4, broodEvery: 3, broodCount: [1, 2] },
  { level: 2, tiers: [1, 2], capacity: 4, respawnTurns: 3, broodEvery: 3, broodCount: [1, 3] },
  { level: 3, tiers: [1, 2, 3], capacity: 6, respawnTurns: 3, broodEvery: 2, broodCount: [2, 4] },
];

export const MAX_NEST_LEVEL = NEST_LEVELS.length;

export function nestLevelDef(level: number): NestLevelDef {
  const i = Math.min(MAX_NEST_LEVEL, Math.max(1, Math.floor(level))) - 1;
  return NEST_LEVELS[i] as NestLevelDef;
}
