/**
 * What a map hex brings onto its patch of the tactical battlefield (sim/battle/field.ts), as
 * data: per terrain, river and feature, which obstacles, slow cells and high ground it scatters;
 * per district and upgrade, which structures and hex traits it places. Plan:
 * docs/tactical-combat.md, section 3.
 */
import type { BattleObstacleId, FeatureId, TerrainId, UpgradeId } from '../types';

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

/** What a district upgrade puts on its district's patch (for the district's owner). */
export interface UpgradePatchRule {
  /**
   * A ring of `wall` cells `ring` cells from the patch center with `gates` gaps of `gateWidth`
   * cells, evenly spaced (river cells stay open).
   */
  wall?: { ring: number; gates: number; gateWidth: number };
  /** Hex trait "turret coverage" over the patch (strength `UpgradeDef.turretAttack`). */
  turret?: true;
}

export const PATCH_RULES: {
  terrain: Record<TerrainId, PatchRule>;
  /** A river crosses the patch through its center as a band of slow cells. */
  river: { width: number };
  feature: Record<FeatureId, PatchRule>;
  /** A district's buildings stand as `building` blocks this many cells from the patch center. */
  district: { buildingRing: number };
  upgrade: Record<UpgradeId, UpgradePatchRule>;
} = {
  terrain: {
    deepWater: { blocked: true },
    water: { blocked: true },
    sand: { obstacles: [{ obstacle: 'boulder', clusters: 2, size: 1 }] },
    plains: { obstacles: [{ obstacle: 'boulder', clusters: 3, size: 1 }] },
    forest: { obstacles: [{ obstacle: 'tree', clusters: 6, size: 3 }] },
    hills: {
      obstacles: [{ obstacle: 'boulder', clusters: 3, size: 2 }],
      high: { clusters: 3, size: 6 },
    },
    mountains: {
      obstacles: [{ obstacle: 'rock', clusters: 4, size: 4 }],
      high: { clusters: 3, size: 8 },
    },
    snow: {
      obstacles: [{ obstacle: 'boulder', clusters: 2, size: 2 }],
      slow: { clusters: 3, size: 5 },
    },
    swamp: {
      obstacles: [{ obstacle: 'tree', clusters: 2, size: 2 }],
      slow: { clusters: 5, size: 7 },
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
  district: { buildingRing: 2 },
  upgrade: {
    perimeterWall: { wall: { ring: 3, gates: 3, gateWidth: 2 } },
    defenseTurret: { turret: true },
    fusionCell: {},
    cropDrones: {},
    autoHaulers: {},
    holoTraining: {},
  },
};
