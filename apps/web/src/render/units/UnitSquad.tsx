/**
 * Draws one unit as its animated squad (see `squad.ts`). The squad stands on y = 0 with its front
 * towards +z turned by `facing`; `scale` converts figure meters to the view's units
 * (`MAP_SQUAD_SCALE`, `BATTLE_SQUAD_SCALE`). Visual only: clicks go to an invisible hit target
 * so the parent can handle them.
 */
import type { UnitTypeId } from '@firstfall/sim/types';
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { VIEW_HEIGHT } from '../models/kit';
import { DEFAULT_PALETTE, type ModelPalette } from '../models/palette';
import { SquadInstance, UNIT_TIME, type SquadAnimProps } from './squad';
import { UNIT_MODELS } from './unitModels';

export interface UnitSquadProps extends SquadAnimProps {
  type: UnitTypeId;
  /** Faction colors (ignored by fauna). */
  palette?: ModelPalette;
  /** 0..1 per unit (e.g. hashed from its id): desynchronizes squads of the same type. */
  seed: number;
  /** Figure meters to view units. */
  scale: number;
  /** Adds the invisible click target (default true). */
  hitbox?: boolean;
}

export function UnitSquad({
  type,
  palette = DEFAULT_PALETTE,
  seed,
  scale,
  hitbox = true,
  ...anim
}: UnitSquadProps) {
  const squad = useMemo(() => new SquadInstance(type, palette, seed), [type, palette, seed]);
  useEffect(() => () => squad.dispose(), [squad]);
  useFrame((state) => {
    const now = performance.now() / 1000;
    UNIT_TIME.value = now % 3600;
    VIEW_HEIGHT.value = state.size.height * state.gl.getPixelRatio();
    squad.update(now, anim);
    // Dev builds: the R3F state, to aim the camera at squads from the console.
    if (import.meta.env.DEV) (window as unknown as { __r3f: typeof state }).__r3f = state;
  });
  const def = UNIT_MODELS[type];
  const [r, h] = def.hit;
  return (
    <group scale={scale * def.size}>
      <primitive object={squad.group} />
      {hitbox && (
        <mesh position={[0, h / 2, 0]}>
          <cylinderGeometry args={[r, r, h, 10]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      )}
    </group>
  );
}
