import { useFrame } from '@react-three/fiber';
import { useRef, useState } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  type Material,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SRGBColorSpace,
  SpriteMaterial,
} from 'three';

/** A 1x1 sRGB texture: sprite labels are textured, and the map is part of their program. */
const WHITE = (() => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
})();

/**
 * One material of every kind the views' small objects use (units, structures, overlays, labels):
 * standard and flat-shaded standard, opaque and transparent basic, textured sprite. They are
 * never disposed, so their compiled shader programs stay in the renderer for as long as the
 * canvas lives, and objects that come and go (a unit spawning, a district built, coming back to a
 * view) never wait for a shader compile.
 *
 * A program depends on the scene's lights, and unlit materials (basic, sprite) keep the program
 * they first got even when the lights change, so each view gets its own set.
 */
function warmMaterials(): { meshes: Material[]; sprite: SpriteMaterial } {
  return {
    meshes: [
      new MeshStandardMaterial(),
      new MeshStandardMaterial({ flatShading: true }),
      new MeshBasicMaterial(),
      new MeshBasicMaterial({ transparent: true, depthWrite: false }),
    ],
    sprite: new SpriteMaterial({ map: WHITE, transparent: true, depthWrite: false }),
  };
}
const WARM: Record<string, ReturnType<typeof warmMaterials>> = {};

/** One degenerate triangle: draws nothing, but binds (and so compiles) the program. */
const POINT = (() => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  return g;
})();

/** Frames to keep the warm-up objects in the scene. */
const WARMUP_FRAMES = 2;

/**
 * Draws the warm-up materials (with the current view's lights, which shape the programs) for the
 * first frames after mounting, then removes itself. `view` names the view's lighting setup.
 * Visual only.
 */
export function ShaderWarmup({
  view,
  extra,
}: {
  view: string;
  /** More materials this view uses (meshes, and one points material). */
  extra?: { meshes: Material[]; points?: Material };
}) {
  const [on, setOn] = useState(true);
  const frames = useRef(0);
  useFrame(() => {
    if (on && ++frames.current > WARMUP_FRAMES) setOn(false);
  });
  if (!on) return null;
  const set = (WARM[view] ??= warmMaterials());
  return (
    <group dispose={null}>
      {[...set.meshes, ...(extra?.meshes ?? [])].map((m) => (
        <mesh
          key={m.uuid}
          geometry={POINT}
          material={m}
          frustumCulled={false}
          raycast={() => null}
        />
      ))}
      {extra?.points && (
        <points
          geometry={POINT}
          material={extra.points}
          frustumCulled={false}
          raycast={() => null}
        />
      )}
      <sprite material={set.sprite} scale={0} frustumCulled={false} raycast={() => null} />
    </group>
  );
}
