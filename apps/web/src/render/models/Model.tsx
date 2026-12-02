/**
 * Draws a `ModelSpec`: one mesh per material layer, moving parts (animated by transform) and
 * particle emitters (animated in the shader). Visual only; never takes clicks.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { Group, ShaderMaterial } from 'three';
import {
  BEAM_MATERIAL,
  BODY_MATERIAL,
  emitterGeometry,
  emitterMaterial,
  GLASS_MATERIAL,
  lightsMaterial,
  METAL_MATERIAL,
  MODEL_TIME,
  VIEW_HEIGHT,
  type EmitterSpec,
  type Layers,
  type ModelSpec,
  type PartSpec,
} from './kit';

const noRaycast = () => null;

/** Advances the shared model clock; mount once per view that shows models. */
export function ModelClock() {
  useFrame((state, dt) => {
    // Wrapped so float precision in the shaders never degrades in long sessions.
    MODEL_TIME.value = (MODEL_TIME.value + Math.min(dt, 0.1)) % 3600;
    VIEW_HEIGHT.value = state.size.height * state.gl.getPixelRatio();
  });
  return null;
}

function LayerMeshes({ layers, lights }: { layers: Layers; lights: ShaderMaterial }) {
  return (
    <>
      {layers.body && <mesh geometry={layers.body} material={BODY_MATERIAL} raycast={noRaycast} />}
      {layers.metal && (
        <mesh geometry={layers.metal} material={METAL_MATERIAL} raycast={noRaycast} />
      )}
      {layers.lights && <mesh geometry={layers.lights} material={lights} raycast={noRaycast} />}
      {layers.glass && (
        <mesh geometry={layers.glass} material={GLASS_MATERIAL} raycast={noRaycast} />
      )}
      {layers.beams && (
        <mesh geometry={layers.beams} material={BEAM_MATERIAL} raycast={noRaycast} />
      )}
    </>
  );
}

function Emitter({ spec, seed }: { spec: EmitterSpec; seed: number }) {
  const material = useMemo(() => emitterMaterial(spec, seed), [spec, seed]);
  useEffect(() => () => material.dispose(), [material]);
  return <points geometry={emitterGeometry(spec)} material={material} raycast={noRaycast} />;
}

/** A moving part: the outer group places the pivot, the inner one is animated. */
function Part({ part, seed, lights }: { part: PartSpec; seed: number; lights: ShaderMaterial }) {
  const ref = useRef<Group>(null);
  const phase = useMemo(() => seed * 97.13 + part.at[0] * 31 + part.at[2] * 17, [seed, part]);
  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const t = MODEL_TIME.value;
    const a = part.anim;
    if (a.kind === 'spin') g.rotation[a.axis] = t * a.speed + phase;
    else if (a.kind === 'swing') g.rotation[a.axis] = Math.sin(t * a.speed + phase) * a.amp;
    else g.position[a.axis] = Math.sin(t * a.speed + phase) * a.amp;
  });
  return (
    <group position={part.at} rotation={part.rot ?? [0, 0, 0]}>
      <group ref={ref}>
        <ModelBody spec={part.model} seed={seed} lights={lights} />
      </group>
    </group>
  );
}

function ModelBody({
  spec,
  seed,
  lights,
}: {
  spec: ModelSpec;
  seed: number;
  lights: ShaderMaterial;
}) {
  return (
    <>
      <LayerMeshes layers={spec.layers} lights={lights} />
      {spec.parts.map((p, i) => (
        <Part key={i} part={p} seed={seed} lights={lights} />
      ))}
      {spec.emitters.map((e, i) => (
        <Emitter key={i} spec={e} seed={seed} />
      ))}
    </>
  );
}

/** One model instance. `seed` (0..1) desynchronizes its lights, particles and parts. */
export function Model({ spec, seed }: { spec: ModelSpec; seed: number }) {
  const lights = useMemo(() => lightsMaterial(seed), [seed]);
  useEffect(() => () => lights.dispose(), [lights]);
  return <ModelBody spec={spec} seed={seed} lights={lights} />;
}
