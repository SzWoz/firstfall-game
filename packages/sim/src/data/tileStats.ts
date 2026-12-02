import type { TerrainId, TileStatId, TileStats } from '../types';
import type { StatContext } from '../tileStats';

export interface TileStatDef {
  id: TileStatId;
  name: string;
  /** Icon-ish short label for compact UI. */
  short: string;
  color: string;
  description: string;
}

export const TILE_STATS: Record<TileStatId, TileStatDef> = {
  fertility: {
    id: 'fertility',
    name: 'Fertility',
    short: 'FER',
    color: '#84cc16',
    description: 'Soil and water for crops. Boosts farms.',
  },
  sunlight: {
    id: 'sunlight',
    name: 'Sunlight',
    short: 'SUN',
    color: '#facc15',
    description: 'Clear, strong sun for solar panels. Boosts habitats.',
  },
  minerals: {
    id: 'minerals',
    name: 'Minerals',
    short: 'MIN',
    color: '#d97706',
    description: 'Ore and stone near the surface. Boosts mines.',
  },
  geothermal: {
    id: 'geothermal',
    name: 'Geothermal',
    short: 'GEO',
    color: '#f97316',
    description: 'Heat from below for power plants. Boosts habitats.',
  },
};

export const TILE_STAT_IDS = Object.keys(TILE_STATS) as TileStatId[];

/** Base stats of every terrain, before rules and features. */
export const TERRAIN_STATS: Record<TerrainId, Partial<TileStats>> = {
  deepWater: {},
  water: {},
  alienNest: {},
  sand: { sunlight: 3 },
  plains: { fertility: 2, sunlight: 2 },
  forest: { fertility: 1, sunlight: 1 },
  swamp: { fertility: 3, geothermal: 1 },
  hills: { fertility: 1, sunlight: 2, minerals: 2 },
  mountains: { sunlight: 2, minerals: 3, geothermal: 1 },
  snow: { sunlight: 1, minerals: 1 },
};

/**
 * A situational modifier: when `applies` holds for a tile, `add` is added to its stats and the
 * rule shows up (by `label`) in the tile's stat breakdown. Rules only apply to land tiles.
 * To add a rule, append it here; nothing else needs to change.
 */
export interface StatRule {
  id: string;
  label: string;
  applies: (ctx: StatContext) => boolean;
  add: Partial<TileStats>;
}

const isWater = (t: TerrainId) => t === 'water' || t === 'deepWater';

export const STAT_RULES: StatRule[] = [
  {
    id: 'river',
    label: 'River floodplain',
    applies: (c) => c.tile.hasRiver === true,
    add: { fertility: 2 },
  },
  {
    id: 'oasis',
    label: 'Desert oasis',
    applies: (c) => c.tile.hasRiver === true && c.tile.terrain === 'sand',
    add: { fertility: 2 },
  },
  {
    id: 'coast',
    label: 'Moist coastal air',
    applies: (c) => c.neighbors.some((n) => isWater(n.terrain)),
    add: { fertility: 1 },
  },
  {
    id: 'forestEdge',
    label: 'Sheltered by forest',
    applies: (c) =>
      c.tile.terrain === 'plains' && c.neighbors.filter((n) => n.terrain === 'forest').length >= 2,
    add: { fertility: 1 },
  },
  {
    id: 'equator',
    label: 'Equatorial sun',
    applies: (c) => Math.abs(c.latitude) < 0.25,
    add: { sunlight: 1 },
  },
  {
    id: 'polar',
    label: 'Low polar sun',
    applies: (c) => Math.abs(c.latitude) > 0.65,
    add: { sunlight: -1, fertility: -1 },
  },
  {
    id: 'highAltitude',
    label: 'Thin air, high altitude',
    applies: (c) => c.tile.elevation > 0.6,
    add: { sunlight: 1 },
  },
  {
    id: 'foothills',
    label: 'Mountain foothills',
    applies: (c) =>
      c.tile.terrain !== 'mountains' && c.neighbors.some((n) => n.terrain === 'mountains'),
    add: { minerals: 1 },
  },
];
