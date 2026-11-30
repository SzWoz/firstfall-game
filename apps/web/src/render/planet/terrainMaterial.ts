/**
 * Ground material: MeshStandardMaterial with per-pixel detail added in the shader, so the globe
 * stays crisp when zoomed in. Vertex colors carry the biome blend; the shader adds ground grain,
 * exposed rock on steep slopes and high ground, a snow line that drops towards the poles, and
 * bump-mapped micro relief. Visual only.
 */
import { MeshStandardMaterial } from 'three';
import { LAND_SCALE, PLANET_RADIUS } from './surface';

const NOISE_GLSL = /* glsl */ `
  varying vec3 vObjPos;
  varying vec3 vObjNormal;
  uniform float uRadius;
  uniform float uLandScale;

  float ffHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float ffNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(ffHash(i), ffHash(i + vec3(1, 0, 0)), f.x),
          mix(ffHash(i + vec3(0, 1, 0)), ffHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(ffHash(i + vec3(0, 0, 1)), ffHash(i + vec3(1, 0, 1)), f.x),
          mix(ffHash(i + vec3(0, 1, 1)), ffHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float ffFbm(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * ffNoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return s / 0.9375;
  }
  float ffRidged(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      float r = 1.0 - abs(2.0 * ffNoise(p) - 1.0);
      s += a * r * r;
      p = p * 2.1 + vec3(4.1, 1.3, 7.7);
      a *= 0.5;
    }
    return s / 0.875;
  }
  vec3 ffPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy) {
    vec3 sx = dFdx(surfPos);
    vec3 sy = dFdy(surfPos);
    vec3 r1 = cross(sy, surfNorm);
    vec3 r2 = cross(surfNorm, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
    return normalize(abs(det) * surfNorm - grad);
  }
`;

export function createTerrainMaterial(): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRadius = { value: PLANET_RADIUS };
    shader.uniforms.uLandScale = { value: LAND_SCALE };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vObjPos;\nvarying vec3 vObjNormal;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvObjPos = position;\nvObjNormal = normal;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float ffR = length(vObjPos);
        vec3 ffDir = vObjPos / ffR;
        float ffH = ffR - uRadius;
        float ffRel = ffH / uLandScale;
        float ffLat = abs(ffDir.y);
        float ffSlope = 1.0 - dot(normalize(vObjNormal), ffDir);
        float ffN1 = ffFbm(vObjPos * 1.3);
        float ffN2 = ffFbm(vObjPos * 6.0);
        float ffN3 = ffNoise(vObjPos * 28.0);
        vec3 ffCol = diffuseColor.rgb;
        if (ffH > 0.0) {
          // Ground grain at two scales.
          ffCol *= 0.84 + 0.24 * ffN2 + 0.1 * ffN3;
          // Rock: steep slopes and high ground.
          float rockMask = smoothstep(0.12, 0.3, ffSlope + 0.12 * (ffN1 - 0.5));
          rockMask = max(rockMask, 0.75 * smoothstep(0.32, 0.55, ffRel + 0.12 * (ffN1 - 0.5)));
          vec3 rock = mix(vec3(0.075, 0.064, 0.055), vec3(0.2, 0.18, 0.16), ffN2 * 0.8 + ffN3 * 0.2);
          ffCol = mix(ffCol, rock, rockMask);
          // Snow line: lower towards the poles; snow does not stick to cliffs.
          float snowLine = 0.9 - 0.75 * ffLat * ffLat + 0.12 * (ffN1 - 0.5);
          float snowMask = smoothstep(snowLine, snowLine + 0.04, ffRel)
            * (1.0 - smoothstep(0.32, 0.55, ffSlope + 0.1 * (ffN2 - 0.5)));
          ffCol = mix(ffCol, vec3(0.86, 0.89, 0.93) * (0.92 + 0.08 * ffN3), snowMask);
        }
        diffuseColor.rgb = ffCol;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // Micro relief: rugged on high ground, gentle on lowlands, none under the sea.
          float relief = ffH > 0.0
            ? mix(0.006, 0.3, smoothstep(0.18, 0.6, ffRel)) * ffRidged(vObjPos * 3.2)
              + 0.012 * ffFbm(vObjPos * 9.0)
            : 0.0;
          vec2 dHdxy = vec2(dFdx(relief), dFdy(relief));
          normal = ffPerturb(-vViewPosition, normal, dHdxy);
        }`,
      );
  };
  return mat;
}
