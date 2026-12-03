/**
 * Water materials: the ocean (and lakes) on the sea-level sphere, and a flowing-river variant
 * for ribbon meshes. Both extend MeshStandardMaterial through `onBeforeCompile`, so the scene's
 * sun, hemisphere and ambient lights shade them exactly like the ground (the sun glint is the
 * GGX highlight of the scene's directional light). On top of that the shaders add animated wave
 * normals, depth-aware color and transparency, shoreline foam, a Fresnel sky reflection and a
 * subsurface tint. Everything is single pass; no render targets. Visual only: nothing here feeds
 * back into the simulation.
 *
 * Waves: a sum of `WAVE_COUNT` directional sharp-crested sine waves (`exp(sin x - 1)`), each a
 * plane wave along a fixed 3D direction evaluated at the object-space position on the sphere.
 * Its gradient is projected onto the local tangent plane (normal = up - tangential gradient), so
 * there are no seams or pole singularities. Wavelengths shrink geometrically and speeds follow
 * deep-water dispersion (w = sqrt(g k)). Each wave fades out once its wavelength drops to a few
 * pixels (pixel footprint from `fwidth`), and the lost slope variance is folded into roughness,
 * so from orbit the sea shows a broad sun glint instead of shimmering. A scrolling procedural
 * noise bump adds fine ripples close up.
 *
 * Output is premultiplied alpha (blend ONE, ONE_MINUS_SRC_ALPHA): body color is scaled by
 * opacity, while specular, sky reflection and foam are added on top, so the glint stays bright
 * over transparent shallows.
 */
import { Color, Matrix3, MeshStandardMaterial, Vector3, Vector4, type IUniform } from 'three';
import { valueNoiseGlsl } from './noiseGlsl';
import { WORLD_SCALE } from './surface';

/** Uniforms shared by a water material's shader; animate `uTime` (seconds) every frame. */
export interface WaterUniforms {
  uTime: IUniform<number>;
  [name: string]: IUniform;
}

/** A water material with its live uniforms in `userData.uniforms`. */
export type WaterMaterial = MeshStandardMaterial & { userData: { uniforms: WaterUniforms } };

/** Advances a water material's animation clock. */
export function setWaterTime(material: WaterMaterial, seconds: number): void {
  material.userData.uniforms.uTime.value = seconds;
}

// Tuning knobs (initial uniform values). Tuned units (world units / WORLD_SCALE): planet radius
// 20, sea floor down to -0.7. The shaders convert world positions and depths to tuned units.
const OCEAN = {
  /** Longest wavelength, world units; the others shrink by WAVE_SHRINK each. */
  waveLength: 3.4,
  /** Max slope of the longest wave (later waves get slightly less). */
  waveSlope: 0.28,
  /** Animation speed multiplier. */
  waveSpeed: 1.0,
  /** Vertex displacement share of the summed wave height (0 = flat surface). */
  displace: 0.1,
  /** Fine ripple bump strength. */
  ripple: 0.012,
  /** Absorption per world unit of depth: higher = water turns opaque sooner. */
  absorb: 18.0,
  /** Opacity right at the shore and in the deep. */
  shallowAlpha: 0.22,
  deepAlpha: 0.97,
  /** Depth (world units) of the shoreline foam band. */
  foamDepth: 0.016,
  shallowColor: '#1f9fa2',
  deepColor: '#052443',
  scatterColor: '#1a8f86',
  skyZenith: '#2f5c9e',
  skyHorizon: '#7ea3d2',
  foamColor: '#eef6f7',
};

const WAVE_COUNT = 10;
/**
 * The waves move the water's vertices only within this distance of the camera (world units):
 * farther out the movement is below a pixel. Fades out over the last third.
 */
export const OCEAN_WAVE_RANGE = 45 * WORLD_SCALE;
const WAVE_SHRINK = 0.72;

const WATER_COMMON_GLSL = /* glsl */ `
  uniform float uTime;
  // World units per tuned unit (WORLD_SCALE).
  const float wwUnit = ${WORLD_SCALE.toFixed(4)};
  ${valueNoiseGlsl('ww')}
  float wwFbm(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      s += a * wwNoise(p);
      p = p * 2.07 + vec3(3.1, 7.4, 1.9);
      a *= 0.5;
    }
    return s / 0.875;
  }
`;

const WATER_FRAGMENT_GLSL = /* glsl */ `
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uScatterColor;
  // Screen-space bump: tilts a view-space normal by the screen derivatives of a height field.
  vec3 wwPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy) {
    vec3 sx = dFdx(surfPos);
    vec3 sy = dFdy(surfPos);
    vec3 r1 = cross(sy, surfNorm);
    vec3 r2 = cross(surfNorm, sx);
    float det = dot(sx, r1);
    vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
    return normalize(abs(det) * surfNorm - grad);
  }
  // Direction towards the sun in view space (straight up if the scene has no directional light).
  vec3 wwSunDir(vec3 upView) {
    #if NUM_DIR_LIGHTS > 0
      return directionalLights[0].direction;
    #else
      return upView;
    #endif
  }
  vec3 wwSunColor() {
    #if NUM_DIR_LIGHTS > 0
      return directionalLights[0].color;
    #else
      return vec3(0.0);
    #endif
  }
  // Fresnel sky reflection and subsurface glow; also returns the Fresnel term.
  vec3 wwSkyAndScatter(vec3 n, vec3 v, vec3 upView, float crest, float thickness, out float fres) {
    float ndv = clamp(dot(n, v), 0.0, 1.0);
    fres = 0.035 + 0.965 * pow(1.0 - ndv, 5.0);
    vec3 l = wwSunDir(upView);
    float day = smoothstep(-0.2, 0.35, dot(upView, l));
    vec3 r = reflect(-v, n);
    float elev = clamp(dot(r, upView), 0.0, 1.0);
    vec3 sky = mix(uSkyHorizon, uSkyZenith, sqrt(elev)) * (0.04 + 0.96 * day);
    // Light shining through wave crests towards the viewer (back-lit), and a little everywhere.
    float back = pow(clamp(dot(v, -l) * 0.5 + 0.5, 0.0, 1.0), 4.0);
    float sss = (0.25 * back + 0.6 * back * crest + 0.06) * day * thickness;
    // Broad sun sheen around the sharp GGX glint, so wave shapes read away from the hotspot.
    float sheen = pow(clamp(dot(r, l), 0.0, 1.0), 12.0) * 0.04 * day;
    return sky * fres + uScatterColor * sss + wwSunColor() * sheen;
  }
`;

/**
 * Per-wave constants of the wave sum, computed once here instead of per pixel and vertex. Waves
 * come mostly from one prevailing direction, each spread around it by a rotating offset (a fixed
 * rotation applied once per wave); wavelengths shrink by WAVE_SHRINK and slopes by 0.93 per wave;
 * speeds follow deep-water dispersion (w = sqrt(g k), g = 0.45). Returns `dir` (unit direction,
 * vec3 each), `kwa` (k, angular speed, amplitude, wavelength) and `slope` per wave, plus the
 * summed slope.
 */
function waveConstants(
  waveLength: number,
  waveSlope: number,
  waveSpeed: number,
): { dir: Vector3[]; kwa: Vector4[]; slope: number[]; total: number } {
  const d0 = new Vector3(0.62, 0.21, 0.75).normalize();
  const r = new Vector3(0, 0.8, -0.6);
  // GLSL mat3(...) is column-major: these are the columns.
  const rot = new Matrix3().set(0.36, -0.8, 0.48, 0.48, 0.6, 0.64, -0.8, 0.0, 0.6);
  const dir: Vector3[] = [];
  const kwa: Vector4[] = [];
  const slope: number[] = [];
  let len = waveLength;
  let sl = waveSlope;
  let total = 0;
  for (let i = 0; i < WAVE_COUNT; i++) {
    const k = (2 * Math.PI) / len;
    dir.push(d0.clone().addScaledVector(r, 0.85).normalize());
    kwa.push(new Vector4(k, Math.sqrt(0.45 * k) * waveSpeed, sl / k, len));
    slope.push(sl);
    total += sl;
    r.applyMatrix3(rot);
    len *= WAVE_SHRINK;
    sl *= 0.93;
  }
  return { dir, kwa, slope, total };
}

const OCEAN_WAVES_GLSL = /* glsl */ `
  uniform vec3 uWaveDir[${WAVE_COUNT}];
  uniform vec4 uWaveKwa[${WAVE_COUNT}];
  uniform float uWaveSlopes[${WAVE_COUNT}];
  uniform float uWaveTotal;
  // Low-frequency "wind" field: rougher and calmer patches of sea drifting slowly.
  float wwWind(vec3 up) {
    return 0.65 + 0.7 * wwFbm(up * 3.0 + vec3(0.0, uTime * 0.004, uTime * 0.003));
  }
  // Summed waves at object-space point p. footprint = world size of one pixel (fades short
  // waves). Returns height; grad is the 3D gradient (project onto the tangent plane); lod is the
  // share of total slope faded out (0 close up .. 1 far away); crest in 0..1.
  float wwWaves(vec3 p, float footprint, out vec3 grad, out float lod, out float crest) {
    float h = 0.0;
    grad = vec3(0.0);
    float kept = 0.0;
    float maxH = 0.0;
    for (int i = 0; i < ${WAVE_COUNT}; i++) {
      vec4 kwa = uWaveKwa[i];
      float len = kwa.w;
      float fade = 1.0 - smoothstep(0.08, 0.3, footprint / len);
      // Waves shorter than a few pixels are faded out completely: skip their work.
      if (fade > 0.0) {
        float k = kwa.x;
        float a = kwa.z;
        // Each wave train comes and goes in patches a few wavelengths wide: breaks up the
        // lattice that a plain sum of sines shows in the sun glint.
        fade *= 0.25 + 1.2 * wwNoise(p * (0.45 / len) + float(i) * 7.31);
        vec3 d = uWaveDir[i];
        float x = k * dot(d, p) - kwa.y * uTime + float(i) * 1.93;
        float e = exp(sin(x) - 1.0);
        h += a * fade * e;
        grad += (a * fade * e * cos(x) * k) * d;
        maxH += a * fade;
        kept += uWaveSlopes[i] * fade;
      }
    }
    lod = 1.0 - kept / uWaveTotal;
    crest = maxH > 1e-5 ? h / maxH : 0.0;
    return h;
  }
`;

function color(hex: string): IUniform<Color> {
  return { value: new Color(hex) };
}

/**
 * Ocean and lake surface. Needs a geometry with `position`, `normal` (radial) and a float
 * attribute `seaDepth`: ground depth below the water surface at that vertex (world units,
 * positive under water, negative on land); see `buildOceanGeometry`.
 */
export function createOceanMaterial(): WaterMaterial {
  const mat = new MeshStandardMaterial({
    color: OCEAN.deepColor,
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
  }) as WaterMaterial;
  const waves = waveConstants(OCEAN.waveLength, OCEAN.waveSlope, OCEAN.waveSpeed);
  const uniforms: WaterUniforms = {
    uTime: { value: 0 },
    uWaveDir: { value: waves.dir },
    uWaveKwa: { value: waves.kwa },
    uWaveSlopes: { value: waves.slope },
    uWaveTotal: { value: waves.total },
    uDisplace: { value: OCEAN.displace },
    uRipple: { value: OCEAN.ripple },
    uAbsorb: { value: OCEAN.absorb },
    uShallowAlpha: { value: OCEAN.shallowAlpha },
    uDeepAlpha: { value: OCEAN.deepAlpha },
    uFoamDepth: { value: OCEAN.foamDepth },
    uShallowColor: color(OCEAN.shallowColor),
    uDeepColor: color(OCEAN.deepColor),
    uScatterColor: color(OCEAN.scatterColor),
    uSkyZenith: color(OCEAN.skyZenith),
    uSkyHorizon: color(OCEAN.skyHorizon),
    uFoamColor: color(OCEAN.foamColor),
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${WATER_COMMON_GLSL}
        ${OCEAN_WAVES_GLSL}
        uniform float uDisplace;
        attribute float seaDepth;
        varying vec3 vObjPos;
        varying float vSeaDepth;
        varying vec3 vObjToView0;
        varying vec3 vObjToView1;
        varying vec3 vObjToView2;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vObjPos = position;
        vSeaDepth = seaDepth;
        vObjToView0 = normalMatrix[0];
        vObjToView1 = normalMatrix[1];
        vObjToView2 = normalMatrix[2];
        {
          // Long waves only (a coarse footprint from camera distance), none at the shore so the
          // waterline stays put, and none far away, where the few hundredths of a unit they
          // move the surface are below a pixel (most of the globe from orbit skips the work).
          vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
          float dist = distance(wp, cameraPosition);
          float keep = smoothstep(0.02, 0.15, seaDepth / wwUnit)
            * (1.0 - smoothstep(${OCEAN_WAVE_RANGE * 0.65}, ${OCEAN_WAVE_RANGE.toFixed(1)}, dist));
          if (keep > 0.0) {
            vec3 g;
            float lod;
            float crest;
            float hv = wwWaves(position / wwUnit, 0.004 * dist / wwUnit, g, lod, crest);
            transformed += normalize(position) * (hv * uDisplace * keep * wwUnit);
          }
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${WATER_COMMON_GLSL}
        ${OCEAN_WAVES_GLSL}
        uniform float uRipple;
        uniform float uAbsorb;
        uniform float uShallowAlpha;
        uniform float uDeepAlpha;
        uniform float uFoamDepth;
        uniform vec3 uShallowColor;
        uniform vec3 uDeepColor;
        uniform vec3 uFoamColor;
        varying vec3 vObjPos;
        varying float vSeaDepth;
        varying vec3 vObjToView0;
        varying vec3 vObjToView1;
        varying vec3 vObjToView2;`,
      )
      .replace(
        '#include <lights_pars_begin>',
        `#include <lights_pars_begin>\n${WATER_FRAGMENT_GLSL}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        mat3 wObjToView = mat3(vObjToView0, vObjToView1, vObjToView2);
        vec3 wUp = normalize(vObjPos);
        vec3 wUpView = normalize(wObjToView * wUp);
        // Position and depth in tuned units.
        vec3 wP = vObjPos / wwUnit;
        float wFoot = length(fwidth(wP));
        float wDepth = max(vSeaDepth / wwUnit, 0.0);
        float wWindy = wwWind(wUp);

        // Wave normal from the tangential part of the summed gradient. Waves calm down in the
        // last bit of very shallow water (they break into foam there instead).
        vec3 wGrad;
        float wLod;
        float wCrest;
        float wH = wwWaves(wP, wFoot, wGrad, wLod, wCrest);
        float wCalm = wWindy * (0.35 + 0.65 * smoothstep(0.0, 0.05, wDepth));
        vec3 wGradT = wGrad - wUp * dot(wGrad, wUp);
        normal = normalize(wObjToView * normalize(wUp - wGradT * wCalm));

        // Fine ripples: two noise layers scrolling in different directions, faded with distance.
        float wRipFade = 1.0 - smoothstep(0.015, 0.05, wFoot);
        float wRip = 0.0;
        if (wRipFade > 0.0) {
          vec3 q = wP * 9.0;
          wRip = wwFbm(q + vec3(uTime * 0.55, 0.0, uTime * 0.32))
            + 0.6 * wwFbm(q * 2.3 - vec3(0.0, uTime * 0.7, uTime * 0.41));
          wRip *= uRipple * wRipFade * wCalm * wwUnit;
          normal = wwPerturb(-vViewPosition, normal, vec2(dFdx(wRip), dFdy(wRip)));
        }

        // Depth-aware body color and opacity (Beer-Lambert style absorption).
        float wThick = 1.0 - exp(-wDepth * uAbsorb);
        vec3 wBody = mix(uShallowColor, uDeepColor, smoothstep(0.0, 1.0, wThick));
        // Crests catch more scattered light than troughs (fades with the waves themselves).
        wBody *= mix(1.0, 0.8 + 0.45 * wCrest, (1.0 - wLod) * wCalm);
        float wAlpha = mix(uShallowAlpha, uDeepAlpha, wThick);

        // Shoreline foam: a ragged band at the waterline plus surf lines rolling in. Both end
        // two foam depths out (wShore needs wRel < 1.1, wSurf wRel < 2), so open water and
        // land skip the foam noise.
        float wRel = wDepth / uFoamDepth;
        float wFoam = 0.0;
        if (wRel < 2.0 && vSeaDepth >= 0.0) {
          float wFoamN = wwFbm(wP * 2.6 + vec3(0.0, uTime * 0.05, uTime * 0.04));
          float wFineMix = 1.0 - smoothstep(0.02, 0.08, wFoot);
          float wFoamFine = wFineMix > 0.0
            ? mix(0.5, wwFbm(wP * 11.0 - vec3(uTime * 0.12, 0.0, uTime * 0.08)), wFineMix)
            : 0.5;
          float wShore = 1.0 - smoothstep(0.0, 0.7, wRel + 0.8 * (wFoamN - 0.5));
          float wSurf = smoothstep(0.75, 0.98, sin(wRel * 2.0 - uTime * 1.1 + wFoamN * 5.0))
            * smoothstep(0.3, 0.9, wRel) * (1.0 - smoothstep(0.9, 2.0, wRel));
          wFoam = clamp(wShore + 0.3 * wSurf, 0.0, 1.0);
          wFoam *= smoothstep(0.35, 0.7, wFoamFine + 0.12 * wShore);
        }
        // Faint whitecaps on the crests of rough seas.
        wFoam = max(wFoam, 0.35 * smoothstep(0.82, 1.0, wCrest) * smoothstep(0.95, 1.25, wWindy)
          * (1.0 - wLod));
        wFoam *= step(0.0, vSeaDepth);

        diffuseColor.rgb = mix(wBody, uFoamColor, wFoam);
        wAlpha = mix(wAlpha, 0.85, wFoam);
        // Wave detail too small to resolve becomes a broader, dimmer glint; foam is matte.
        roughnessFactor = mix(mix(0.05, 0.3, wLod), 0.8, wFoam);`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 wV = normalize(vViewPosition);
          float wFres;
          vec3 wExtra = wwSkyAndScatter(normal, wV, wUpView, wCrest, wThick, wFres);
          wFres *= 1.0 - wFoam;
          // Premultiplied: the sea floor shows through (1 - a); reflections add on top.
          float wA = mix(wAlpha, 1.0, wFres);
          vec3 wCol = totalDiffuse * wAlpha * (1.0 - wFres) + totalSpecular * (1.0 - wFoam)
            + wExtra * (1.0 - wFoam) + totalEmissiveRadiance;
          gl_FragColor = vec4(wCol, wA);
        }`,
      )
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  return mat;
}

// River knobs.
const RIVER = {
  /** Flow speed along the river, world units per second. */
  flowSpeed: 0.1,
  /** Ripple pattern density, features per world unit (isotropic in world space). */
  scale: 7.0,
  /** Bump strength of the flowing ripples (subtle). */
  ripple: 0.002,
  /** Opacity of the water body. */
  alpha: 0.9,
  /** Water edge at this |2 uv.x - 1| (the ribbon overhangs the water a little). */
  edge: 0.72,
  /** Minimum edge softness (|2 uv.x - 1| units); at least ~1 pixel wide anyway. */
  edgeSoft: 0.035,
  /** Edge raggedness (noise amplitude in |2 uv.x - 1| units). */
  edgeNoise: 0.14,
  /** Below this many pixels of half-width a ribbon is widened and faded instead (no aliasing). */
  minHalfPx: 0.8,
  /** Depth bias towards the camera: base + perDistance * distance (world units). */
  biasBase: 0.02,
  biasPerDistance: 0.0015,
  /** Mid-stream water (dark, slightly green-blue) and the silty, lighter water near banks. */
  deepColor: '#142d2b',
  bankColor: '#3b4a3a',
  /** Sky reflection strength (rivers reflect less sky than the open sea: banks, trees). */
  sky: 0.5,
  /** Sun glint strength (a full-strength glint turns whole reaches white). */
  glint: 0.1,
};

/**
 * River water for ribbon meshes: a dark, slightly green-blue reflective surface (Fresnel sky
 * reflection and the scene sun's glint), lighter and silty towards the banks, with very subtle
 * ripples drifting downstream. The banks are soft, slightly ragged alpha edges, so the ribbon
 * itself defines the river's outline.
 *
 * Geometry contract (a ribbon mesh, any triangulation):
 * - `position`: vertices on or just above the ground (world/object units).
 * - `normal`: the surface up direction (e.g. radial on the globe); used for the sky reflection
 *   and lighting.
 * - `uv`: `uv.x` runs 0..1 across the river (0 = one bank, 1 = the other; 0.5 = mid-stream);
 *   `uv.y` is the distance along the river in world units, increasing downstream (continuous
 *   along a river; it may restart at 0 for each river).
 * - `riverCenter`: the centerline point of the vertex's cross-section (object units), and
 *   `riverHalf`: the ribbon's half-width there (world units). A ribbon thinner than
 *   `minHalfPx` pixels is widened around its centerline to that size and faded by the same
 *   factor, so far-away and small rivers stay faint, continuous lines instead of aliasing.
 * - optional `riverFade`: 0 = fully visible (the default when the attribute is missing) to
 *   1 = invisible, e.g. where a tributary merges into its parent or a river runs out to sea.
 *
 * Render it after the ground (it is transparent and writes no depth). It is pulled slightly
 * towards the camera, so the coarse ground mesh never cuts through the water. Call
 * `setRiverViewport` with the drawing-buffer height whenever it changes.
 */
export function createRiverWaterMaterial(): WaterMaterial {
  const mat = new MeshStandardMaterial({
    color: RIVER.deepColor,
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  }) as WaterMaterial;
  const uniforms: WaterUniforms = {
    uTime: { value: 0 },
    uViewportHeight: { value: 1000 },
    uFlowSpeed: { value: RIVER.flowSpeed * WORLD_SCALE },
    uFlowScale: { value: RIVER.scale / WORLD_SCALE },
    uRipple: { value: RIVER.ripple * WORLD_SCALE * WORLD_SCALE },
    uRiverAlpha: { value: RIVER.alpha },
    uEdge: { value: RIVER.edge },
    uEdgeSoft: { value: RIVER.edgeSoft },
    uEdgeNoise: { value: RIVER.edgeNoise },
    uMinHalfPx: { value: RIVER.minHalfPx },
    uBiasBase: { value: RIVER.biasBase * WORLD_SCALE },
    uBiasPerDistance: { value: RIVER.biasPerDistance },
    uSky: { value: RIVER.sky },
    uGlint: { value: RIVER.glint },
    uDeepColor: color(RIVER.deepColor),
    uBankColor: color(RIVER.bankColor),
    uScatterColor: color(OCEAN.scatterColor),
    uSkyZenith: color(OCEAN.skyZenith),
    uSkyHorizon: color(OCEAN.skyHorizon),
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute float riverFade;
        attribute vec3 riverCenter;
        attribute float riverHalf;
        uniform float uViewportHeight;
        uniform float uMinHalfPx;
        uniform float uBiasBase;
        uniform float uBiasPerDistance;
        varying vec2 vRiverUv;
        varying vec3 vRiverUp;
        varying float vRiverFade;
        varying float vRiverCover;
        varying float vRiverHalf;
        varying vec3 vRiverObj;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          // Keep at least uMinHalfPx pixels of half-width; fade by the widening factor.
          vec4 mvC = modelViewMatrix * vec4(riverCenter, 1.0);
          float pxPerUnit = 0.5 * uViewportHeight * projectionMatrix[1][1] / max(-mvC.z, 1e-3);
          float px = riverHalf * pxPerUnit;
          float widen = px > 1e-6 ? max(1.0, uMinHalfPx / px) : 1.0;
          transformed = riverCenter + (transformed - riverCenter) * widen;
          vRiverCover = 1.0 / widen;
          vRiverHalf = riverHalf;
        }
        vRiverObj = position;
        vRiverFade = riverFade;
        vRiverUv = uv;
        vRiverUp = normalize(normalMatrix * normal);`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        {
          float dist = length(mvPosition.xyz);
          float bias = uBiasBase + uBiasPerDistance * dist;
          mvPosition.xyz *= max(0.0, 1.0 - bias / max(dist, 1e-3));
          gl_Position = projectionMatrix * mvPosition;
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${WATER_COMMON_GLSL}
        uniform float uFlowSpeed;
        uniform float uFlowScale;
        uniform float uRipple;
        uniform float uRiverAlpha;
        uniform float uEdge;
        uniform float uEdgeSoft;
        uniform float uEdgeNoise;
        uniform float uSky;
        uniform float uGlint;
        uniform vec3 uDeepColor;
        uniform vec3 uBankColor;
        varying vec2 vRiverUv;
        varying vec3 vRiverUp;
        varying float vRiverFade;
        varying float vRiverCover;
        varying float vRiverHalf;
        varying vec3 vRiverObj;
        // Ripples at (across world units, along world units) drifting downstream at speed v;
        // two cross-faded phases, so the pattern never smears.
        float wwRipples(vec2 p, float v) {
          const float period = 3.0;
          float f = 0.0;
          for (int i = 0; i < 2; i++) {
            float ph = fract(uTime / period + 0.5 * float(i));
            float wgt = 1.0 - abs(2.0 * ph - 1.0);
            vec3 q = vec3(p.x, p.y - v * ph * period, float(i) * 17.3) * uFlowScale;
            f += wgt * wwFbm(q);
          }
          return f;
        }`,
      )
      .replace(
        '#include <lights_pars_begin>',
        `#include <lights_pars_begin>\n${WATER_FRAGMENT_GLSL}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        float wAcross = clamp(vRiverUv.x, 0.0, 1.0);
        float wSide = abs(2.0 * wAcross - 1.0);
        vec3 wUpView = normalize(vRiverUp);
        // Ragged banks: world-space noise shifts the water's edge in and out.
        vec3 wObj = vRiverObj / wwUnit;
        float wEdgeN = wwFbm(wObj * 6.0) - 0.5 + 0.6 * (wwNoise(wObj * 23.0) - 0.5);
        float wS = wSide + uEdgeNoise * wEdgeN;
        float wAa = max(uEdgeSoft, 1.2 * fwidth(wSide));
        float wBody = 1.0 - smoothstep(uEdge - wAa, uEdge + wAa, wS);
        // Ripples only where they are larger than a pixel (none from orbit).
        vec2 wP = vec2((wAcross - 0.5) * 2.0 * vRiverHalf, vRiverUv.y);
        float wFoot = fwidth(vRiverUv.y);
        float wDetail = 1.0 - smoothstep(0.15, 0.6, wFoot * uFlowScale);
        float wSpeed = uFlowSpeed * (0.4 + 0.6 * (1.0 - wSide * wSide));
        float wF = wDetail > 0.0 ? wwRipples(wP, wSpeed) : 0.5;
        normal = wwPerturb(-vViewPosition, normal,
          vec2(dFdx(wF), dFdy(wF)) * uRipple * uFlowScale * wDetail);
        // Dark mid-stream water, lighter silty water near the banks.
        float wSilt = smoothstep(0.2, uEdge, wS);
        diffuseColor.rgb = mix(uDeepColor, uBankColor, wSilt * 0.8);
        float wAlpha = uRiverAlpha * wBody * mix(1.0, 0.88, wSilt);
        float wThick = 1.0 - wSilt;
        float wCrest = 0.0;
        roughnessFactor = mix(0.3, 0.4, 1.0 - wDetail);`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          vec3 wV = normalize(vViewPosition);
          float wFres;
          vec3 wExtra = wwSkyAndScatter(normal, wV, wUpView, wCrest, wThick * 0.3, wFres) * uSky;
          wFres *= uSky;
          float wA = mix(wAlpha, wBody, wFres);
          vec3 wCol = totalDiffuse * wAlpha * (1.0 - wFres)
            + (totalSpecular * uGlint + wExtra) * wBody + totalEmissiveRadiance;
          float wKeep = (1.0 - clamp(vRiverFade, 0.0, 1.0)) * vRiverCover;
          gl_FragColor = vec4(wCol, wA) * wKeep;
        }`,
      )
      .replace('#include <premultiplied_alpha_fragment>', '');
  };
  return mat;
}

/** Tells a river material the drawing-buffer height in pixels (for its minimum line width). */
export function setRiverViewport(material: WaterMaterial, heightPx: number): void {
  const u = material.userData.uniforms.uViewportHeight;
  if (u) u.value = heightPx;
}
