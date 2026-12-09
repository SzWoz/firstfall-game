/**
 * What a map hex brings onto its patch of the tactical battlefield (sim/battle/field.ts), as
 * data: per terrain, river and feature, which obstacles, slow cells and high ground it scatters;
 * per district and upgrade, which structures and hex traits it places. Plan:
 * docs/tactical-combat.md, section 3.
 */
import type { BattleAbilityId, BattleObstacleId, BuildingId, FeatureId, TerrainId } from '../types';

export interface ObstacleDef {
  name: string;
  /** Cover it gives a unit standing next to it against shots crossing it: 1 half, 2 full. */
  cover: 1 | 2;
  /**
   * Line of sight through the cell: `clear` (low things), `thick` (a line crossing two or more
   * thick cells is blocked, like trees) or `block`.
   */
  sight: 'clear' | 'thick' | 'block';
}

/** Every obstacle is impassable. */
export const OBSTACLES: Record<BattleObstacleId, ObstacleDef> = {
  tree: { name: 'Trees', cover: 1, sight: 'thick' },
  boulder: { name: 'Boulder', cover: 1, sight: 'clear' },
  rock: { name: 'Rock', cover: 2, sight: 'block' },
  crystal: { name: 'Crystal spire', cover: 1, sight: 'clear' },
  vent: { name: 'Vent stack', cover: 2, sight: 'block' },
  mound: { name: 'Brood mound', cover: 1, sight: 'clear' },
  building: { name: 'Building', cover: 2, sight: 'block' },
  wall: { name: 'Wall', cover: 2, sight: 'block' },
};

/** `clusters` seed cells, each grown to about `size` connected cells. */
export interface Scatter {
  clusters: number;
  size: number;
}

export interface PatchRule {
  /** The whole patch is impassable open ground (water). */
  blocked?: boolean;
  obstacles?: readonly (Scatter & { obstacle: BattleObstacleId })[];
  slow?: Scatter;
  high?: Scatter;
}

/**
 * Cells within this distance of a patch's center stay free of obstacles, so units can deploy
 * and reinforcements enter there.
 */
export const PATCH_CLEAR_RADIUS = 1;

/** What a district building puts on its district's patch (for the district's owner). */
export interface BuildingPatchRule {
  /**
   * A ring of `wall` cells `ring` cells from the patch center with `gates` gaps of `gateWidth`
   * cells, evenly spaced (river cells stay open).
   */
  wall?: { ring: number; gates: number; gateWidth: number };
  /** Hex trait "turret coverage" over the patch (strength `BuildingDef.turretAttack`). */
  turret?: true;
  /** Side ability the building gives the district's owner in a battle over its patch. */
  ability?: BattleAbilityId;
}

/**
 * A side ability: used with a round's orders by the side owning the trait that gives it, then
 * on cooldown. It acts at the start of the round (tick 0), on the units standing in its cells
 * then: area abilities hit the cells within `radius` of a target cell, `gates` the source
 * wall's gate cells.
 */
export interface BattleAbilityDef {
  id: BattleAbilityId;
  name: string;
  description: string;
  /** Rounds until it can be used again: used in round r, ready again in round r + cooldown. */
  cooldown: number;
  target: 'area' | 'gates';
  /** area: cells within this distance of the target cell. */
  radius: number;
  /** area: the target cell must lie within `range` of the source (its patch center)... */
  range: number;
  /**
   * ...and in line of sight from there (the district's own buildings and walls don't block:
   * the turret fires over them).
   */
  sight: boolean;
  /** Enemies in the cells: minus this aim for the round. */
  aimPenalty?: number;
  /** Enemies in the cells: this many AP fewer next round. */
  apLoss?: number;
  /** Enemies in the cells: shots of the ability's side at them get this much more aim. */
  spotBonus?: number;
  /** Own units in the cells: this many AP more next round. */
  apGain?: number;
  /** The cells (gates) are impassable for the round. */
  seal?: true;
}

export const BATTLE_ABILITIES: Record<BattleAbilityId, BattleAbilityDef> = {
  suppressingFire: {
    id: 'suppressingFire',
    name: 'Suppressing fire',
    description: 'The turret sweeps an area: enemies there aim worse and lose 1 AP next round.',
    cooldown: 2,
    target: 'area',
    radius: 1,
    range: 9,
    sight: true,
    aimPenalty: 25,
    apLoss: 1,
  },
  sealGates: {
    id: 'sealGates',
    name: 'Seal gates',
    description: 'Shield doors close the wall gates: nobody passes them this round.',
    cooldown: 3,
    target: 'gates',
    radius: 0,
    range: 0,
    sight: false,
    seal: true,
  },
  spotting: {
    id: 'spotting',
    name: 'Spotting',
    description: 'Crop drones mark an area: your shots at enemies there aim better this round.',
    cooldown: 2,
    target: 'area',
    radius: 2,
    range: 12,
    sight: false,
    spotBonus: 15,
  },
  supplyDrop: {
    id: 'supplyDrop',
    name: 'Supply drop',
    description:
      'Auto haulers bring ammo and power cells: your units there get 1 AP more next round.',
    cooldown: 3,
    target: 'area',
    radius: 1,
    range: 12,
    sight: false,
    apGain: 1,
  },
};

export const BATTLE_ABILITY_IDS = Object.keys(BATTLE_ABILITIES) as BattleAbilityId[];

export const PATCH_RULES: {
  terrain: Record<TerrainId, PatchRule>;
  /**
   * A river crosses the patch through its center as a band of slow cells `width` cells wide,
   * joining the river of neighboring river patches.
   */
  river: { width: number };
  feature: Record<FeatureId, PatchRule>;
  /**
   * A district's buildings stand as `building` blocks this many cells from the patch center,
   * at most `maxBlocks` of them (one per direction).
   */
  district: { buildingRing: number; maxBlocks: number };
  /** Battle roles of district buildings; buildings not listed have none. */
  building: Partial<Record<BuildingId, BuildingPatchRule>>;
} = {
  terrain: {
    deepWater: { blocked: true },
    water: { blocked: true },
    sand: { obstacles: [{ obstacle: 'boulder', clusters: 2, size: 1 }] },
    plains: { obstacles: [{ obstacle: 'boulder', clusters: 3, size: 1 }] },
    // A real forest: stands of trees over much of the patch (cut-off pockets get paths, see connectOpenGround),
    // undergrowth slowing the open ground between them.
    forest: {
      obstacles: [{ obstacle: 'tree', clusters: 6, size: 4 }],
      slow: { clusters: 3, size: 5 },
    },
    // The whole patch is a hill: high ground over most of it, rock outcrops.
    hills: {
      obstacles: [{ obstacle: 'boulder', clusters: 4, size: 2 }],
      high: { clusters: 2, size: 18 },
    },
    mountains: {
      obstacles: [{ obstacle: 'rock', clusters: 5, size: 4 }],
      high: { clusters: 2, size: 20 },
    },
    snow: {
      obstacles: [{ obstacle: 'boulder', clusters: 2, size: 2 }],
      slow: { clusters: 3, size: 5 },
    },
    swamp: {
      // Wet ground everywhere: pools and reed beds (slow) over most cells, a few trees.
      obstacles: [{ obstacle: 'tree', clusters: 3, size: 2 }],
      slow: { clusters: 6, size: 8 },
    },
    alienNest: {
      obstacles: [{ obstacle: 'mound', clusters: 4, size: 2 }],
      slow: { clusters: 2, size: 4 },
    },
  },
  river: { width: 1 },
  feature: {
    oreDeposit: { obstacles: [{ obstacle: 'rock', clusters: 1, size: 3 }] },
    crystalField: { obstacles: [{ obstacle: 'crystal', clusters: 3, size: 1 }] },
    geothermalVent: { obstacles: [{ obstacle: 'vent', clusters: 2, size: 1 }] },
    fertileGrove: { obstacles: [{ obstacle: 'tree', clusters: 2, size: 2 }] },
  },
  district: { buildingRing: 2, maxBlocks: 6 },
  building: {
    perimeterWall: { wall: { ring: 3, gates: 3, gateWidth: 2 }, ability: 'sealGates' },
    defenseTurret: { turret: true, ability: 'suppressingFire' },
    cropDrones: { ability: 'spotting' },
    autoHaulers: { ability: 'supplyDrop' },
  },
};
