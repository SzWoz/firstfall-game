/**
 * How each terrain type looks. Keyed by TerrainId as a plain string so the renderer tolerates
 * terrain ids it doesn't know yet (they fall back to the flat TERRAIN color).
 * Textures: Poly Haven (CC0), see apps/web/public/textures/terrain/CREDITS.md.
 */

export interface TextureVariant {
  /** Poly Haven asset id; files are `<id>_diff.jpg` and `<id>_nor.jpg`. */
  id: string;
  /** World units covered by one texture repeat. */
  size: number;
  /**
   * Brightness multiplier that evens out photos shot in different light, so the variants of one
   * terrain read as the same biome (default 1).
   */
  exposure?: number;
}

export interface TerrainLook {
  variants: TextureVariant[];
  /** Multiplied into the texture color (per-terrain grading so biomes read clearly from above). */
  tint: string;
  roughness: number;
  normalScale: number;
}

export interface WaterLook {
  kind: 'water';
  shallow: string;
  deep: string;
}

export const WATER_TERRAINS: Record<string, WaterLook> = {
  water: { kind: 'water', shallow: '#3f8fa8', deep: '#2a6f8c' },
  deepWater: { kind: 'water', shallow: '#1f4f78', deep: '#173c63' },
};

const v = (id: string, size = 3.5, exposure = 1): TextureVariant => ({ id, size, exposure });

export const TERRAIN_LOOKS: Record<string, TerrainLook> = {
  plains: {
    variants: [v('leafy_grass', 3), v('sparse_grass', 3, 2), v('grass_ground', 3, 1.3)],
    tint: '#d8f0b0',
    roughness: 0.95,
    normalScale: 0.8,
  },
  forest: {
    variants: [v('forrest_ground_01'), v('forest_leaves_02'), v('forrest_ground_03')],
    tint: '#a8c890',
    roughness: 0.95,
    normalScale: 1,
  },
  sand: {
    variants: [v('coast_sand_01', 4), v('aerial_beach_01', 5), v('aerial_sand', 4)],
    tint: '#fff2d6',
    roughness: 0.9,
    normalScale: 0.7,
  },
  hills: {
    variants: [v('rocky_terrain_02', 5), v('aerial_grass_rock', 5), v('rocky_terrain', 5)],
    tint: '#e6ecd2',
    roughness: 0.95,
    normalScale: 1.1,
  },
  mountains: {
    variants: [v('aerial_rocks_02', 5), v('aerial_rocks_01', 5), v('aerial_rocks_04', 5)],
    tint: '#d6d2cc',
    roughness: 0.9,
    normalScale: 1.3,
  },
  snow: {
    variants: [v('snow_02', 4), v('snow_01', 4), v('snow_field_aerial', 6)],
    tint: '#f4f8ff',
    roughness: 0.7,
    normalScale: 0.8,
  },
  swamp: {
    variants: [v('brown_mud_leaves_01'), v('mud_forest', 3.5, 2)],
    tint: '#9fb08a',
    roughness: 0.55,
    normalScale: 0.9,
  },
  alienNest: {
    variants: [v('burned_ground_01', 3)],
    tint: '#c58ad8',
    roughness: 0.8,
    normalScale: 1,
  },
};

export const ALL_TEXTURE_IDS: string[] = [
  ...new Set(Object.values(TERRAIN_LOOKS).flatMap((l) => l.variants.map((x) => x.id))),
];

export function textureUrl(id: string, kind: 'diff' | 'nor'): string {
  return `/textures/terrain/${id}_${kind}.jpg`;
}
