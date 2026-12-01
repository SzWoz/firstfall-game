import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  BackSide,
  ShaderMaterial,
  type BufferGeometry,
  type LineBasicMaterial,
  type Mesh,
} from 'three';
import type { CellId } from '@firstfall/sim/grid';
import { CLICK_DRAG_TOLERANCE } from '../input';
import {
  buildGlobeGeometry,
  buildGridLines,
  buildOceanGeometry,
  buildRiverGeometry,
} from './geometry';
import { maxVertexRadius, surfaceRaycast } from './pick';
import { useGroundTextures } from '../terrain/textureArrays';
import { createTerrainMaterial } from './terrainMaterial';
import {
  createOceanMaterial,
  createRiverWaterMaterial,
  setRiverViewport,
  setWaterTime,
} from './waterMaterial';
import { BASE_PLANET_RADIUS, type PlanetSurface } from './surface';

interface GlobeGeometries {
  ground: BufferGeometry;
  ocean: BufferGeometry;
  rivers: BufferGeometry;
  lines: BufferGeometry;
  raycast: Mesh['raycast'];
}

/**
 * The globe's geometries, built once per surface (a second or more on big planets) and kept
 * while the surface lives, so switching views and back doesn't rebuild them.
 */
const geometryCache = new WeakMap<PlanetSurface, GlobeGeometries>();

function globeGeometries(surface: PlanetSurface): GlobeGeometries {
  let g = geometryCache.get(surface);
  if (!g) {
    const ground = buildGlobeGeometry(surface);
    const maxRadius = maxVertexRadius(ground.getAttribute('position').array) + 0.05;
    g = {
      ground,
      // After the ground: reuses its sampled heights.
      ocean: buildOceanGeometry(surface),
      rivers: buildRiverGeometry(surface),
      lines: buildGridLines(surface),
      raycast: surfaceRaycast(surface, maxRadius),
    };
    geometryCache.set(surface, g);
  }
  return g;
}

interface Props {
  surface: PlanetSurface;
  onCellClick: (cell: CellId) => void;
  onCellHover: (cell: CellId | null) => void;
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
 * The planet: textured ground, ocean, rivers, atmosphere and the hex grid overlay. Suspends while
 * the ground textures load.
 */
export function Globe({ surface, onCellClick, onCellHover }: Props) {
  const { ground, rivers, lines, ocean, raycast } = globeGeometries(surface);
  const water = useMemo(() => createOceanMaterial(), []);
  useEffect(() => () => water.dispose(), [water]);
  const riverWater = useMemo(() => createRiverWaterMaterial(), []);
  useEffect(() => () => riverWater.dispose(), [riverWater]);
  const groundTextures = useGroundTextures();
  const R = surface.radius;
  const terrain = useMemo(() => createTerrainMaterial(groundTextures, R), [groundTextures, R]);
  useEffect(() => () => terrain.dispose(), [terrain]);
  const atmosphere = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: ATMOSPHERE_VERTEX,
        fragmentShader: ATMOSPHERE_FRAGMENT,
        side: BackSide,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  // Frees the GPU buffers; the cached geometries upload again if the globe is shown again.
  useEffect(
    () => () => {
      ground.dispose();
      ocean.dispose();
      rivers.dispose();
      lines.dispose();
    },
    [ground, ocean, rivers, lines],
  );

  // The grid is a faint hint from orbit and clearer when zoomed in to play.
  const lineMat = useRef<LineBasicMaterial>(null);
  useFrame(({ camera, clock, gl }) => {
    setWaterTime(water, clock.elapsedTime);
    setWaterTime(riverWater, clock.elapsedTime);
    setRiverViewport(riverWater, gl.domElement.height);
    const m = lineMat.current;
    if (!m) return;
    // By height above the ground in world units: cells look the same size on every planet.
    const height = camera.position.length() - R;
    m.opacity =
      0.1 + 0.22 * (1 - Math.min(1, Math.max(0, (height - 4) / (BASE_PLANET_RADIUS * 1.5))));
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
    <group>
      {/* Picking marches the ray against the surface (pick.ts), which includes the sea. */}
      <mesh geometry={ground} material={terrain} raycast={raycast} {...handlers} />
      {/* Animated water at sea level; the sea floor shows through the shallows. */}
      <mesh geometry={ocean} material={water} raycast={() => null} />
      {/*
        Rivers lie in their shallow valleys. Drawn before the (transparent) ocean, so where a
        river runs out to sea the ocean blends over it; grid lines and overlays draw on top.
      */}
      <mesh geometry={rivers} material={riverWater} renderOrder={-1} raycast={() => null} />
      <lineSegments geometry={lines} raycast={() => null}>
        <lineBasicMaterial
          ref={lineMat}
          color="#f1f5ff"
          transparent
          opacity={0.2}
          depthWrite={false}
        />
      </lineSegments>
      <mesh material={atmosphere} raycast={() => null}>
        <sphereGeometry args={[R * 1.07, 96, 64]} />
      </mesh>
    </group>
  );
}
