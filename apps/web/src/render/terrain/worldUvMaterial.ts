import {
  MeshStandardMaterial,
  ShaderChunk,
  Vector2,
  type MeshStandardMaterialParameters,
} from 'three';

export interface WorldUvMaterial extends MeshStandardMaterial {
  /** Added to the world-space UVs; animate it to scroll the textures (used for water). */
  uvOffset: { value: Vector2 };
}

/**
 * MeshStandardMaterial whose map/normalMap are sampled in world space instead of mesh UVs:
 * top faces use world XZ, side faces use (x + z, y). Textures therefore flow continuously across
 * neighbouring hex tiles and don't repeat per tile. Side faces are darkened to read as tile edges.
 */
export function createWorldUvMaterial(
  params: MeshStandardMaterialParameters & {
    worldScale: number;
    sideShade?: number;
    /** Shared offset added to world UVs; mutate it (e.g. per frame) to scroll the textures. */
    uvOffset?: Vector2;
  },
): WorldUvMaterial {
  const { worldScale, sideShade = 0.6, uvOffset, ...rest } = params;
  const material = new MeshStandardMaterial(rest) as WorldUvMaterial;
  material.uvOffset = { value: uvOffset ?? new Vector2(0, 0) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWorldScale = { value: worldScale };
    shader.uniforms.uSideShade = { value: sideShade };
    shader.uniforms.uUvOffset = material.uvOffset;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vFFWorld;\nvarying float vFFUp;',
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 ffWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          ffWorld = instanceMatrix * ffWorld;
        #endif
        ffWorld = modelMatrix * ffWorld;
        vFFWorld = ffWorld.xyz;
        vFFUp = normal.y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vFFWorld;\nvarying float vFFUp;\nuniform float uWorldScale;\nuniform float uSideShade;\nuniform vec2 uUvOffset;',
      )
      .replace(
        'void main() {',
        `void main() {
        bool ffTop = abs(vFFUp) > 0.5;
        vec2 ffUv = (ffTop ? vFFWorld.xz : vec2(vFFWorld.x + vFFWorld.z, vFFWorld.y * 2.0)) * uWorldScale + uUvOffset;`,
      )
      .replace(
        '#include <map_fragment>',
        `${ShaderChunk.map_fragment.replace(/vMapUv/g, 'ffUv')}
        if (!ffTop) diffuseColor.rgb *= uSideShade;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        ShaderChunk.normal_fragment_maps.replace(/vNormalMapUv/g, 'ffUv'),
      );
  };
  // Distinct cache key per scale so three doesn't share one compiled program with stale uniforms.
  material.customProgramCacheKey = () => `world-uv-${worldScale}-${sideShade}`;
  return material;
}
