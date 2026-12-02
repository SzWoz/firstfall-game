/**
 * What a unit type provides to be drawn: a rigged squad model, its full clip set and its
 * particle effects. See CLAUDE.md, "Unit models and animations".
 */
import type { EmitterSpec } from '../models/kit';
import type { Tones } from '../models/palette';
import type { ClipSet, Pose } from './animations';
import type { UnitRig } from './rig';

/** Particle bursts of a squad, shown while the matching clip plays. */
export interface UnitFx {
  /** Sparks, blood or ichor when hit (`hurt`). */
  hurt: EmitterSpec;
  /** Muzzle smoke or kicked-up dirt while attacking. */
  attack: EmitterSpec;
  /** Dust when figures fall (`death`). */
  death: EmitterSpec;
  /** Optional dust while walking. */
  walk?: EmitterSpec;
}

export interface UnitModelDef<R extends string = string> {
  /** Every figure has these bones (pose order). */
  roles: readonly R[];
  /** Builds the squad (cached per type and palette by `unitRig`). */
  build(t: Tones): UnitRig<R>;
  /** Applied before every clip (e.g. hides the muzzle flash). */
  base(p: Pose<R>): void;
  clips: ClipSet<R>;
  fx: UnitFx;
  /** `faction`: painted from the owner's palette; `fauna`: fixed creature colors. */
  colors: 'faction' | 'fauna';
  /** Size of the squad relative to the authored meters (so every type fits its tile). */
  size: number;
  /** Radius and height of the squad's click target (meters). */
  hit: [number, number];
}

/** Keeps a type's own role names while storing it in the common record. */
export function defineUnitModel<R extends string>(def: UnitModelDef<R>): UnitModelDef<string> {
  return def as unknown as UnitModelDef<string>;
}
