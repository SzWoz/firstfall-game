/**
 * Building models, one per `BuildingId` (a new building won't compile without one): the city
 * landmarks (`city/landmarks.ts`) and the district buildings (`district/landmarks.ts`). Cities
 * and districts merge them into their own models; this builds one on its own (the battle view's
 * building blocks), at a level: the district level, or the city level's landmark tier.
 */
import type { BuildingId } from '@firstfall/sim/types';
import { BUILDINGS } from '@firstfall/sim/data/buildings';
import { ModelBuilder, type ModelSpec } from './kit';
import { paletteKey, tones, type ModelPalette } from './palette';
import { LANDMARKS, landmarkTier, type Landmark } from '../city/landmarks';
import { DISTRICT_LANDMARKS } from '../district/landmarks';

/** Model per building type; a new building won't compile without one. */
const BUILDING_MODELS: Record<BuildingId, Landmark> = {
  ...DISTRICT_LANDMARKS,
  habStack: LANDMARKS.habStack as Landmark,
  fabricator: LANDMARKS.fabricator as Landmark,
  trainingHall: LANDMARKS.trainingHall as Landmark,
  powerCore: LANDMARKS.powerCore as Landmark,
  medBay: LANDMARKS.medBay as Landmark,
  shieldPylon: LANDMARKS.shieldPylon as Landmark,
};

const cache = new Map<string, ModelSpec>();

/** A building at its site's `level`, in the palette's colors (built once, then cached). */
export function buildingModel(id: BuildingId, level: number, palette: ModelPalette): ModelSpec {
  const key = `${id}:${level}:${paletteKey(palette)}`;
  let spec = cache.get(key);
  if (!spec) {
    const b = new ModelBuilder(101 + id.length * 13);
    const tier = BUILDINGS[id].site === 'city' ? landmarkTier(level) : Math.min(3, level);
    BUILDING_MODELS[id](b, {
      t: tones(palette),
      tier,
      part: (at, anim, build) => b.part(at, anim, build),
      emit: (e) => b.emit(e),
    });
    spec = b.build();
    cache.set(key, spec);
  }
  return spec;
}
