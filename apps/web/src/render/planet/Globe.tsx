import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AdditiveBlending,
  BackSide,
  LineBasicMaterial,
  ShaderMaterial,
  type BufferGeometry,
  type Group,
  type Material,
  type Mesh,
} from 'three';
import { ChunkCuller, chunkGeometry, type ChunkLayout } from './chunks';
import type { CellId } from '@firstfall/sim/grid';
import { CLICK_DRAG_TOLERANCE } from '../input';
import {
  buildGlobeGeometry,
  buildGridLines,
  buildOceanGeometry,
  buildRiverGeometry,
  groundHeights,
} from './geometry';
import { buildLodLayout } from './lod';
import { maxVertexRadius, surfaceRaycast } from './pick';
import { useGroundTextures, type GroundTextures } from '../terrain/textureArrays';
import { createTerrainMaterial } from './terrainMaterial';
import {
  createOceanMaterial,
  createRiverWaterMaterial,
  setRiverViewport,
  OCEAN_WAVE_RANGE,
  setWaterTime,
  type WaterMaterial,
} from './waterMaterial';
import { BASE_PLANET_RADIUS, SEA_SCALE, WORLD_SCALE, type PlanetSurface } from './surface';

interface GlobeGeometries {
  ground: BufferGeometry;
  ocean: BufferGeometry;
  rivers: BufferGeometry;
  lines: BufferGeometry;
  /** Patch layouts (see chunks.ts) of the ground, ocean, rivers and grid lines. */
  layouts: [ChunkLayout, ChunkLayout, ChunkLayout, ChunkLayout];
  raycast: Mesh['raycast'];
}

/**
 * Sea floor deeper than this (world units below sea level) is not drawn: the water above it is
 * near-opaque there (`createOceanMaterial` absorbs over 99.8% of the floor's light at this
 * depth). The ocean is then drawn before the other transparent things, so its depth hides them
 * as the floor did.
 */
const HIDDEN_SEA_FLOOR = 0.35 * WORLD_SCALE;
/** Ground higher than this above sea level gets no water surface under it. */
const DRY_LAND = 0.08 * WORLD_SCALE;

/**
 * The globe's geometries, built once per surface (a second or more on big planets) and kept
 * while the surface lives, so switching views and back doesn't rebuild them.
 */
const geometryCache = new WeakMap<PlanetSurface, GlobeGeometries>();

function globeGeometries(surface: PlanetSurface): GlobeGeometries {
  let g = geometryCache.get(surface);
  if (!g) {
    const ground = buildGlobeGeometry(surface);
    const maxRadius = maxVertexRadius(ground.getAttribute('position').array) + 0.05 * WORLD_SCALE;
    const heights = groundHeights(surface) as Float32Array;
    // After the ground: reuses its sampled heights.
    const ocean = buildOceanGeometry(surface);
    const rivers = buildRiverGeometry(surface);
    const lines = buildGridLines(surface);
    g = {
      ground,
      ocean,
      rivers,
      lines,
      layouts: [
        // The deep sea floor is hidden under near-opaque water: not drawn at all.
        buildLodLayout(ground, surface.meshFrequency, {
          hidden: (v) => (heights[v] as number) < -HIDDEN_SEA_FLOOR,
          skirts: true,
        }),
        // Water well inside land would always be under the ground.
        buildLodLayout(ocean, surface.meshFrequency, {
          hidden: (v) => (heights[v] as number) > DRY_LAND,
        }),
        chunkGeometry(rivers, 3),
        chunkGeometry(lines, 2),
      ],
      raycast: surfaceRaycast(surface, maxRadius),
    };
    geometryCache.set(surface, g);
  }
  return g;
}

const ATMOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;
const ATMOSPHERE_FRAGMENT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    // Back faces of a slightly larger sphere: glow strongest just outside the planet's limb.
    float rim = 1.0 - abs(dot(vNormal, vView));
    float a = pow(clamp(rim, 0.0, 1.0), 5.0) * 1.6;
    gl_FragColor = vec4(vec3(0.38, 0.62, 1.0) * a, a);
  }
`;

/**
 * Frees a surface's globe geometries on the GPU (call when the surface is dropped for good). While
 * the surface lives they stay uploaded, so leaving the planet view and coming back is instant.
 */
export function releaseGlobe(surface: PlanetSurface): void {
  const g = geometryCache.get(surface);
  if (!g) return;
  for (const geo of [g.ground, g.ocean, g.rivers, g.lines]) geo.dispose();
  geometryCache.delete(surface);
}

interface GlobeMaterials {
  terrain: Material;
  water: WaterMaterial;
  riverWater: WaterMaterial;
  lineMat: LineBasicMaterial;
  atmosphere: ShaderMaterial;
  /** One-element arrays: three.js then draws only the geometry's groups (visible patches). */
  ground: Material[];
  ocean: Material[];
  rivers: Material[];
  lines: Material[];
}

/**
 * Globe materials per ground texture set and planet radius. Never disposed: their compiled
 * shader programs stay cached in the renderer, so showing the globe again compiles nothing.
 */
const materialCache = new WeakMap<GroundTextures, Map<number, GlobeMaterials>>();

function globeMaterials(textures: GroundTextures, radius: number): GlobeMaterials {
  let byRadius = materialCache.get(textures);
  if (!byRadius) {
    byRadius = new Map();
    materialCache.set(textures, byRadius);
  }
  let m = byRadius.get(radius);
  if (!m) {
    const terrain = createTerrainMaterial(textures, radius, { unit: WORLD_SCALE });
    const water = createOceanMaterial();
    const riverWater = createRiverWaterMaterial();
    const lineMat = new LineBasicMaterial({
      color: '#f1f5ff',
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    m = {
      terrain,
      water,
      riverWater,
      lineMat,
      atmosphere: new ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        side: BackSide,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
      ground: [terrain],
      ocean: [water],
      rivers: [riverWater],
      lines: [lineMat],
    };
    byRadius.set(radius, m);
  }
  return m;
}

/** Grid line opacity by the camera's height above the ground (world units). */
function setGridOpacity(material: LineBasicMaterial, height: number): void {
  material.opacity =
    0.1 +
    0.22 * (1 - Math.min(1, Math.max(0, (height - 4 * WORLD_SCALE) / (BASE_PLANET_RADIUS * 1.5))));
}

interface Props {
  surface: PlanetSurface;
  onCellClick: (cell: CellId) => void;
  onCellHover: (cell: CellId | null) => void;
}

/**
 * The planet: textured ground, ocean, rivers, atmosphere and the hex grid overlay. Suspends while
 * the ground textures load.
 */
export function Globe({ surface, onCellClick, onCellHover }: Props) {
  const { ground, rivers, lines, ocean, layouts, raycast } = globeGeometries(surface);
  const R = surface.radius;
  // Everything lies outside the deepest sea floor: the horizon test's occluder.
  const cullers = useMemo(() => {
    const occluder = R - SEA_SCALE - 0.05 * WORLD_SCALE;
    return [
      new ChunkCuller(ground, layouts[0], occluder),
      // Near the camera the water's vertices move with the waves (see createOceanMaterial):
      // full detail there, so the levels' borders never open.
      new ChunkCuller(ocean, layouts[1], occluder, { fullDetailWithin: OCEAN_WAVE_RANGE }),
      new ChunkCuller(rivers, layouts[2], occluder),
      new ChunkCuller(lines, layouts[3], occluder),
    ];
  }, [ground, ocean, rivers, lines, layouts, R]);
  const groundTextures = useGroundTextures();
  const materials = globeMaterials(groundTextures, R);
  const { water, riverWater, lineMat, atmosphere } = materials;

  // Shaders compile (in parallel, off the main thread where supported) and the ground textures
  // upload while the globe is still hidden, so the first frames that show it don't stall.
  const group = useRef<Group>(null);
  const [ready, setReady] = useState(false);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  useLayoutEffect(() => {
    const g = group.current;
    if (!g) return;
    let live = true;
    gl.initTexture(groundTextures.color);
    gl.initTexture(groundTextures.normal);
    void gl.compileAsync(g, camera, scene).then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [gl, scene, camera, materials, groundTextures]);

  useFrame(({ camera, clock, gl }) => {
    setWaterTime(water, clock.elapsedTime);
    setWaterTime(riverWater, clock.elapsedTime);
    setRiverViewport(riverWater, gl.domElement.height);
    for (const c of cullers) c.update(camera, gl.domElement.height);
    // The grid is a faint hint from orbit and clearer when zoomed in to play. By height above
    // the ground in world units: cells look the same size on every planet.
    setGridOpacity(lineMat, camera.position.length() - R);
  });

  const cellFromEvent = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    surface.cellAt(e.point.x, e.point.y, e.point.z);

  const handlers = {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      if (e.delta > CLICK_DRAG_TOLERANCE) return;
      onCellClick(cellFromEvent(e));
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation();
      onCellHover(cellFromEvent(e));
    },
    onPointerOut: () => onCellHover(null),
  };

  return (
    <group ref={group} visible={ready}>
      {/* Picking marches the ray against the surface (pick.ts), which includes the sea. */}
      <mesh geometry={ground} material={materials.ground} raycast={raycast} {...handlers} />
      {/*
        Animated water at sea level; the sea floor shows through the shallows. The deep floor
        isn't drawn, so the water goes before the other transparent things (stars, atmosphere,
        grid lines): its depth then hides them as the floor did.
      */}
      <mesh geometry={ocean} material={materials.ocean} renderOrder={-1} raycast={() => null} />
      {/*
        Rivers lie in their shallow valleys. Drawn before the (transparent) ocean, so where a
        river runs out to sea the ocean blends over it; grid lines and overlays draw on top.
      */}
      <mesh geometry={rivers} material={materials.rivers} renderOrder={-2} raycast={() => null} />
      <lineSegments geometry={lines} material={materials.lines} raycast={() => null} />
      <mesh material={atmosphere} raycast={() => null}>
        <sphereGeometry args={[R * 1.07, 96, 64]} />
      </mesh>
    </group>
  );
}
