/**
 * Ground material: MeshStandardMaterial with per-pixel detail added in the shader, so the globe
 * stays crisp when zoomed in. Per-vertex weights pick the ground texture sets (see
 * `terrain/looks.ts`), which are sampled triplanar from two texture arrays, with variants
 * alternating in large patches. The shader also exposes rock on steep slopes and high ground,
 * adds a snow line that drops towards the poles, and bump-mapped micro relief; the `wet`
 * attribute darkens riverbanks and beds. Vertex colors
 * only show on the sea floor. Visual only.
 */
import { Color, MeshStandardMaterial } from 'three';
import { valueNoiseGlsl } from './noiseGlsl';
import { ROCK_SET, SNOW_SET, TEXTURE_LAYERS, TEXTURE_SETS } from '../terrain/looks';
import type { GroundTextures } from '../terrain/textureArrays';
import { LAND_SCALE, SET_COUNT } from './surface';

const LAYER_COUNT = TEXTURE_LAYERS.length;

const NOISE_GLSL = /* glsl */ `
  varying vec3 vObjPos;
  varying vec3 vObjNormal;
  varying vec4 vSplatA;
  varying vec4 vSplatB;
  varying float vWet;
  varying vec3 vObjToView0;
  varying vec3 vObjToView1;
  varying vec3 vObjToView2;
  uniform float uRadius;
  uniform float uLandScale;
  uniform sampler2DArray uGroundColor;
  uniform sampler2DArray uGroundNormal;
  uniform float uSetBase[${SET_COUNT}];
  uniform float uSetCount[${SET_COUNT}];
  uniform float uSetScale[${SET_COUNT}];
  uniform float uSetNormal[${SET_COUNT}];
  uniform vec3 uSetTint[${SET_COUNT}];
  uniform float uLayerExposure[${LAYER_COUNT}];
  uniform float uDetail;
  uniform float uTexScale;
  uniform float uRelief;
  uniform float uUnit;
  uniform float uLatitude;

  ${valueNoiseGlsl('ff')}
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
  // Triplanar sample of one texture-array layer; the normal uses the "whiteout" blend and is
  // returned in object space.
  void ffTriplanar(float layer, vec3 p, vec3 n, vec3 w, out vec3 col, out vec3 nrm) {
    vec2 ux = p.zy;
    vec2 uy = p.xz;
    vec2 uz = p.xy;
    col = texture(uGroundColor, vec3(ux, layer)).rgb * w.x
      + texture(uGroundColor, vec3(uy, layer)).rgb * w.y
      + texture(uGroundColor, vec3(uz, layer)).rgb * w.z;
    vec3 tx = texture(uGroundNormal, vec3(ux, layer)).xyz * 2.0 - 1.0;
    vec3 ty = texture(uGroundNormal, vec3(uy, layer)).xyz * 2.0 - 1.0;
    vec3 tz = texture(uGroundNormal, vec3(uz, layer)).xyz * 2.0 - 1.0;
    tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
    ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
    tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
    nrm = normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
  }
  // One texture set: two neighboring variants cross-fade in large low-frequency patches.
  void ffSampleSet(int s, vec3 n, vec3 w, out vec3 col, out vec3 nrm) {
    float count = uSetCount[s];
    vec3 p = vObjPos * uSetScale[s] * uTexScale;
    float t = clamp((ffFbm(vObjPos * uDetail * 0.22 + float(s) * 5.3) - 0.28) / 0.44, 0.0, 0.999) * count;
    float l0 = floor(t);
    float f = l0 < count - 1.0 ? smoothstep(0.38, 0.62, fract(t)) : 0.0;
    float layer = uSetBase[s] + l0;
    ffTriplanar(layer, p, n, w, col, nrm);
    col *= uLayerExposure[int(layer)];
    if (f > 0.0) {
      vec3 c1;
      vec3 n1;
      ffTriplanar(layer + 1.0, p, n, w, c1, n1);
      col = mix(col, c1 * uLayerExposure[int(layer) + 1], f);
      nrm = normalize(mix(nrm, n1, f));
    }
    col *= uSetTint[s];
  }
`;

export interface TerrainMaterialOptions {
  /**
   * Flat ground (the battlefield) instead of the globe: up is +y, height above sea level is the
   * object y, and the snow line uses this fixed |latitude| (0 equator .. 1 pole).
   */
  flat?: { latitude: number };
  /** Multiplies the frequency of the shader's detail noise (default 1). */
  detail?: number;
  /** Multiplies the texture repeat frequency (default 1). */
  textureScale?: number;
  /** Multiplies the micro relief strength (default 1). */
  relief?: number;
  /** World height of elevation 1 (rock and snow lines; default LAND_SCALE). */
  landScale?: number;
  /**
   * World units per unit the detail, texture and relief settings were tuned in (default 1):
   * noise and texture frequencies are divided by it, relief and height thresholds multiplied,
   * so a ground built at a bigger scale looks the same.
   */
  unit?: number;
}

/**
 * `radius`: the globe's sea-level radius (PlanetSurface.radius). The battlefield passes
 * `opts.flat` and its own detail scales; the globe uses the defaults.
 */
export function createTerrainMaterial(
  textures: GroundTextures,
  radius: number,
  opts: TerrainMaterialOptions = {},
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 });
  if (opts.flat) mat.defines = { FF_FLAT: '' };
  const pad = (xs: number[]) => [...xs, ...Array<number>(SET_COUNT - xs.length).fill(0)];
  let base = 0;
  const bases = TEXTURE_SETS.map((set) => (base += set.variants.length) - set.variants.length);
  const tints = TEXTURE_SETS.map((set) => new Color(set.tint));
  while (tints.length < SET_COUNT) tints.push(new Color(1, 1, 1));
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRadius = { value: radius };
    shader.uniforms.uLandScale = { value: opts.landScale ?? LAND_SCALE };
    shader.uniforms.uGroundColor = { value: textures.color };
    shader.uniforms.uGroundNormal = { value: textures.normal };
    shader.uniforms.uSetBase = { value: pad(bases) };
    shader.uniforms.uSetCount = { value: pad(TEXTURE_SETS.map((set) => set.variants.length)) };
    shader.uniforms.uSetScale = { value: pad(TEXTURE_SETS.map((set) => 1 / set.size)) };
    shader.uniforms.uSetNormal = { value: pad(TEXTURE_SETS.map((set) => set.normalScale)) };
    shader.uniforms.uSetTint = { value: tints };
    shader.uniforms.uLayerExposure = { value: TEXTURE_LAYERS.map((l) => l.exposure) };
    const unit = opts.unit ?? 1;
    shader.uniforms.uDetail = { value: (opts.detail ?? 1) / unit };
    shader.uniforms.uTexScale = { value: (opts.textureScale ?? 1) / unit };
    shader.uniforms.uRelief = { value: (opts.relief ?? 1) * unit };
    shader.uniforms.uUnit = { value: unit };
    shader.uniforms.uLatitude = { value: opts.flat?.latitude ?? 0 };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec4 splatA;
        attribute vec4 splatB;
        attribute float wet;
        varying float vWet;
        varying vec3 vObjPos;
        varying vec3 vObjNormal;
        varying vec4 vSplatA;
        varying vec4 vSplatB;
        varying vec3 vObjToView0;
        varying vec3 vObjToView1;
        varying vec3 vObjToView2;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vObjPos = position;
        vObjNormal = normal;
        vSplatA = splatA;
        vSplatB = splatB;
        vWet = wet;
        vObjToView0 = normalMatrix[0];
        vObjToView1 = normalMatrix[1];
        vObjToView2 = normalMatrix[2];`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        #ifdef FF_FLAT
        vec3 ffDir = vec3(0.0, 1.0, 0.0);
        float ffH = vObjPos.y;
        float ffLat = uLatitude;
        #else
        float ffR = length(vObjPos);
        vec3 ffDir = vObjPos / ffR;
        float ffH = ffR - uRadius;
        float ffLat = abs(ffDir.y);
        #endif
        vec3 ffQ = vObjPos * uDetail;
        float ffRel = ffH / uLandScale;
        float ffSlope = 1.0 - dot(normalize(vObjNormal), ffDir);
        vec3 ffCol = diffuseColor.rgb;
        vec3 ffObjN = normalize(vObjNormal);
        // The sea floor below this keeps its vertex color: no textures or noise there.
        if (ffH > -0.05 * uUnit) {
          float ffN1 = ffFbm(ffQ * 1.3);
          float ffN2 = ffFbm(ffQ * 6.0);
          float ffW[${SET_COUNT}] = float[${SET_COUNT}](
            vSplatA.x, vSplatA.y, vSplatA.z, vSplatA.w, vSplatB.x, vSplatB.y, vSplatB.z, vSplatB.w);
          float ffLand = step(0.0, ffH);
          // Rock: steep slopes and high ground.
          float rockMask = smoothstep(0.12, 0.3, ffSlope + 0.12 * (ffN1 - 0.5));
          rockMask = ffLand
            * max(rockMask, 0.75 * smoothstep(0.32, 0.55, ffRel + 0.12 * (ffN1 - 0.5)));
          // Carved river banks stay earthy rather than turning into cliffs.
          rockMask *= 1.0 - 0.6 * vWet;
          // Snow line: lower towards the poles; snow does not stick to cliffs.
          float snowLine = 0.9 - 0.75 * ffLat * ffLat + 0.12 * (ffN1 - 0.5);
          float snowMask = ffLand * smoothstep(snowLine, snowLine + 0.04, ffRel)
            * (1.0 - smoothstep(0.32, 0.55, ffSlope + 0.1 * (ffN2 - 0.5)));
          // Noisy, sharpened weights: organic biome borders instead of soft gradients.
          float total = 0.0;
          for (int i = 0; i < ${SET_COUNT}; i++) {
            float w = ffW[i] * (1.0 - rockMask);
            if (i == ${ROCK_SET}) w += rockMask;
            w *= 1.0 - snowMask;
            if (i == ${SNOW_SET}) w += snowMask;
            // Most pixels see one or two sets: skip the noise for the rest (their weight is 0).
            if (w > 0.0) {
              vec3 q = ffQ + float(i) * 11.3;
              w *= 0.35 + 0.9 * ffFbm(q * 0.9) + 0.25 * ffNoise(q * 4.0);
              w = w * w;
            }
            ffW[i] = w;
            total += w;
          }
          if (total > 1e-5) {
            vec3 triW = pow(abs(ffObjN), vec3(4.0));
            triW /= triW.x + triW.y + triW.z;
            vec3 albedo = vec3(0.0);
            vec3 bend = vec3(0.0);
            for (int i = 0; i < ${SET_COUNT}; i++) {
              float w = ffW[i] / total;
              if (w < 0.02) continue;
              vec3 c;
              vec3 n;
              ffSampleSet(i, ffObjN, triW, c, n);
              albedo += w * c;
              bend += w * uSetNormal[i] * (n - ffObjN);
            }
            float texMix = smoothstep(-0.05 * uUnit, 0.01 * uUnit, ffH);
            // Large-scale brightness variation hides texture repeats from orbit.
            albedo *= 0.85 + 0.3 * ffN1;
            // Damp riverbanks: a narrow, slightly darker and greener band.
            float ffWet = vWet * (0.7 + 0.3 * ffN2);
            albedo = mix(albedo, albedo * vec3(0.84, 0.9, 0.78), ffWet);
            ffCol = mix(ffCol, albedo, texMix);
            ffObjN = normalize(ffObjN + bend * texMix);
          }
        }
        diffuseColor.rgb = ffCol;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor *= 1.0 - 0.15 * vWet;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        normal = normalize(mat3(vObjToView0, vObjToView1, vObjToView2) * ffObjN);
        {
          // Micro relief: rugged on high ground, gentle on lowlands, none under the sea.
          float relief = ffH > 0.0
            ? uRelief * (mix(0.006, 0.3, smoothstep(0.18, 0.6, ffRel)) * ffRidged(ffQ * 3.2)
              + 0.012 * ffFbm(ffQ * 9.0))
            : 0.0;
          vec2 dHdxy = vec2(dFdx(relief), dFdy(relief));
          normal = ffPerturb(-vViewPosition, normal, dHdxy);
        }`,
      );
  };
  return mat;
}
