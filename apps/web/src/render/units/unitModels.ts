/**
 * One squad model per unit type (a new `UnitTypeId` won't compile without one), each with the
 * full clip set of `animations.ts`. Rigs are built once per type and palette and shared by every
 * squad on screen. See CLAUDE.md, "Unit models and animations".
 */
import type { UnitTypeId } from '@firstfall/sim/types';
import { DEFAULT_PALETTE, paletteKey, tones, type ModelPalette } from '../models/palette';
import { CRAWLER_MODEL } from './crawler';
import { MARINE_MODEL } from './marine';
import type { UnitRig } from './rig';
import type { UnitModelDef } from './types';

export const UNIT_MODELS: Record<UnitTypeId, UnitModelDef> = {
  marine: MARINE_MODEL,
  crawler: CRAWLER_MODEL,
};

/** Meters of a figure to the model units of a map tile (a cell is about 1.75 across). */
export const MAP_SQUAD_SCALE = 0.28;
/** Meters of a figure to battle field units (a battle cell has circumradius 1). */
export const BATTLE_SQUAD_SCALE = 0.6;

const rigs = new Map<string, UnitRig>();

/** The squad's rig for this type (painted with `palette` if the type uses faction colors). */
export function unitRig(type: UnitTypeId, palette: ModelPalette = DEFAULT_PALETTE): UnitRig {
  const def = UNIT_MODELS[type];
  const key = def.colors === 'faction' ? `${type}|${paletteKey(palette)}` : type;
  let rig = rigs.get(key);
  if (!rig) {
    rig = def.build(tones(palette));
    rigs.set(key, rig);
  }
  return rig;
}
