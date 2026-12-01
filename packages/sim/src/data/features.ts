import type { FeatureId, TerrainId, TileStats } from '../types';

export interface FeatureDef {
  id: FeatureId;
  name: string;
  /** Short flavor line for the UI. */
  description: string;
  /** Marker color on the globe and swatch in the UI. */
  color: string;
  /** Added to the tile's stats (see tileStats.ts). */
  stats: Partial<TileStats>;
  /** Terrains the generator may place it on. */
  terrain: TerrainId[];
  /**
   * Share of eligible cells that get this feature (before spacing). Placement is clustered by
   * noise, see mapgen.ts `placeFeatures`.
   */
  density: number;
}

/**
 * Resource features. To add one: add its id to `FeatureId` (types.ts), add an entry here, give it
 * a look in apps/web/src/render/Features.tsx. Stats, placement, UI and income pick it up.
 */
export const FEATURES: Record<FeatureId, FeatureDef> = {
  oreDeposit: {
    id: 'oreDeposit',
    name: 'Ore Deposit',
    description: 'A rich metal vein close to the surface.',
    color: '#c2703d',
    stats: { minerals: 3 },
    terrain: ['hills', 'mountains', 'plains', 'sand', 'snow'],
    density: 0.06,
  },
  crystalField: {
    id: 'crystalField',
    name: 'Crystal Field',
    description: 'Alien crystals that focus sunlight and hold trace metals.',
    color: '#7dd3fc',
    stats: { sunlight: 2, minerals: 1 },
    terrain: ['sand', 'hills', 'snow', 'plains'],
    density: 0.03,
  },
  geothermalVent: {
    id: 'geothermalVent',
    name: 'Geothermal Vent',
    description: 'Hot springs and steam vents over shallow magma.',
    color: '#f97316',
    stats: { geothermal: 4 },
    terrain: ['hills', 'mountains', 'swamp', 'plains', 'snow'],
    density: 0.025,
  },
  fertileGrove: {
    id: 'fertileGrove',
    name: 'Fertile Grove',
    description: 'Fruit-bearing native flora on deep, dark soil.',
    color: '#a3e635',
    stats: { fertility: 3 },
    terrain: ['forest', 'swamp', 'plains'],
    density: 0.04,
  },
};

export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];
