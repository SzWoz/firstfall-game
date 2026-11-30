/**
 * Ground texture sets the globe blends between. Each terrain paints one set; a set has a few
 * photo variants that the shader alternates between in large patches, so no biome looks like a
 * repeating tile. Visual only.
 * Textures: Poly Haven (CC0), see apps/web/public/textures/terrain/CREDITS.md.
 */
import type { TerrainId } from '@firstfall/sim/types';

export interface TextureVariant {
  /** Poly Haven asset id; files are `<id>_diff.jpg` and `<id>_nor.jpg`. */
  id: string;
  /**
   * Brightness multiplier that evens out photos shot in different light, so the variants of one
   * set read as the same biome (default 1).
   */
  exposure: number;
}

export interface TextureSet {
  key: string;
  variants: TextureVariant[];
  /** Multiplied into the texture color, so biomes read clearly from orbit. */
  tint: string;
  /** World units covered by one texture repeat. */
  size: number;
  normalScale: number;
}

const v = (id: string, exposure = 1): TextureVariant => ({ id, exposure });

/** At most 8 sets: the per-vertex weights travel in two vec4 attributes. */
export const TEXTURE_SETS: readonly TextureSet[] = [
  {
    key: 'grass',
    variants: [v('leafy_grass'), v('sparse_grass', 2), v('grass_ground', 1.3)],
    tint: '#d8f0b0',
    size: 7,
    normalScale: 0.8,
  },
  {
    key: 'forest',
    variants: [v('forrest_ground_01'), v('forest_leaves_02'), v('forrest_ground_03')],
    tint: '#9fc488',
    size: 6,
    normalScale: 1,
  },
  {
    key: 'sand',
    variants: [v('coast_sand_01'), v('aerial_beach_01'), v('aerial_sand')],
    tint: '#fff2d6',
    size: 8,
    normalScale: 0.7,
  },
  {
    key: 'mud',
    variants: [v('brown_mud_leaves_01'), v('mud_forest', 2)],
    tint: '#a8b890',
    size: 7,
    normalScale: 0.9,
  },
  {
    key: 'hills',
    variants: [v('aerial_grass_rock'), v('rocky_terrain_02', 1.2)],
    tint: '#e6ecd2',
    size: 8,
    normalScale: 1,
  },
  {
    key: 'rock',
    variants: [
      v('rocky_terrain'),
      v('aerial_rocks_01'),
      v('aerial_rocks_02'),
      v('aerial_rocks_04'),
    ],
    tint: '#d6d2cc',
    size: 9,
    normalScale: 1.2,
  },
  {
    key: 'snow',
    variants: [v('snow_02'), v('snow_01'), v('snow_field_aerial')],
    tint: '#f4f8ff',
    size: 9,
    normalScale: 0.8,
  },
  {
    key: 'nest',
    variants: [v('burned_ground_01')],
    tint: '#c58ad8',
    size: 6,
    normalScale: 1,
  },
];

const setIndex = (key: string): number => TEXTURE_SETS.findIndex((s) => s.key === key);

export const ROCK_SET = setIndex('rock');
export const SNOW_SET = setIndex('snow');
export const SAND_SET = setIndex('sand');

/** Which set each terrain paints (water paints nothing: the sea floor keeps its own colors). */
export const TERRAIN_SET: Record<TerrainId, number | null> = {
  deepWater: null,
  water: null,
  sand: SAND_SET,
  plains: setIndex('grass'),
  swamp: setIndex('mud'),
  forest: setIndex('forest'),
  hills: setIndex('hills'),
  mountains: ROCK_SET,
  snow: SNOW_SET,
  alienNest: setIndex('nest'),
};

/** All variants in layer order (the index into the texture arrays). */
export const TEXTURE_LAYERS: readonly TextureVariant[] = TEXTURE_SETS.flatMap((s) => s.variants);

export const textureUrl = (id: string, kind: 'diff' | 'nor') =>
  `/textures/terrain/${id}_${kind}.jpg`;
