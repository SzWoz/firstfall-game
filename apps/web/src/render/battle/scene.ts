/**
 * Battlefield water and sky. The water is a standard material with depth-based opacity and
 * animated ripple normals (rivers, swamp pools and the sea on water patches); the sky is a
 * gradient dome whose horizon matches the fog, so the terrain margin fades into haze. Colors
 * follow the planet view's ocean and sky tones. Visual only.
 */
import { BackSide, Color, MeshStandardMaterial, ShaderMaterial, type IUniform } from 'three';
import { valueNoiseGlsl } from '../planet/noiseGlsl';

export const SKY_ZENITH = '#2f5c9e';
export const SKY_HORIZON = '#a9bfd6';
/** Fog of the battle view (field units; BattleView scales it to world units): the margin hills
 * fade out towards the mesh edge. */
export const FOG = { color: '#a3b6c9', near: 55, far: 130 };

export type BattleWaterMaterial = MeshStandardMaterial & {
  userData: { time: IUniform<number> };
};

/** Advances the water's ripple clock (seconds). */
export function setBattleWaterTime(material: BattleWaterMaterial, seconds: number): void {
  material.userData.time.value = seconds % 1000;
}

export function createBattleWaterMaterial(): BattleWaterMaterial {
  const mat = new MeshStandardMaterial({
    color: '#1d5a6c',
    roughness: 0.08,
    metalness: 0.05,
    transparent: true,
    depthWrite: false,
  }) as BattleWaterMaterial;
  const time: IUniform<number> = { value: 0 };
  mat.userData.time = time;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute float depth;
        varying float vDepth;
        varying vec3 vWPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vDepth = depth;
        vWPos = position;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uTime;
        varying float vDepth;
        varying vec3 vWPos;
        ${valueNoiseGlsl('bw')}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float bwShallow = smoothstep(0.0, 0.55, vDepth);
        diffuseColor.rgb = mix(vec3(0.06, 0.1, 0.08), diffuseColor.rgb, bwShallow);
        diffuseColor.a = mix(0.4, 0.88, bwShallow);
        // Foam where the water meets the ground.
        float bwFoam = (1.0 - smoothstep(0.0, 0.06, vDepth))
          * (0.5 + 0.5 * bwNoise(vec3(vWPos.xz * 3.0, uTime * 0.6)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.9, 0.9), 0.5 * bwFoam);
        diffuseColor.a = max(diffuseColor.a, 0.6 * bwFoam);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 p = vec3(vWPos.xz * 1.7, uTime * 0.35);
          float e = 0.08;
          float n0 = bwNoise(p) + 0.5 * bwNoise(p * 2.3 + 4.0);
          float nx = bwNoise(p + vec3(e, 0.0, 0.0)) + 0.5 * bwNoise((p + vec3(e, 0.0, 0.0)) * 2.3 + 4.0);
          float nz = bwNoise(p + vec3(0.0, e, 0.0)) + 0.5 * bwNoise((p + vec3(0.0, e, 0.0)) * 2.3 + 4.0);
          vec3 objN = normalize(vec3(-(nx - n0) * 0.9, 1.0, -(nz - n0) * 0.9));
          normal = normalize((viewMatrix * vec4(objN, 0.0)).xyz);
        }`,
      );
  };
  return mat;
}

export function createSkyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: new Color(SKY_ZENITH) },
      uHorizon: { value: new Color(SKY_HORIZON) },
      uFog: { value: new Color(FOG.color) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uFog;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -1.0, 1.0);
        vec3 c = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
        c = mix(c, uFog, 1.0 - smoothstep(-0.02, 0.12, h));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
