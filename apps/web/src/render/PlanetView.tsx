import { OrbitControls, Stars } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type RefObject,
} from 'react';
import { PerspectiveCamera, Vector3, type DirectionalLight } from 'three';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { buildDistrictError } from '@firstfall/sim/commands';
import { cellCenter, getGrid, type CellId } from '@firstfall/sim/grid';
import { reachableTiles } from '@firstfall/sim/movement';
import { getTerritory, neighborsOf, unitAt, unitsOnPlanet } from '@firstfall/sim/queries';
import type { PlanetMap } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { AdaptiveResolution } from './AdaptiveResolution';
import { CellOverlay } from './planet/CellOverlay';
import { cellAnchor } from './planet/geometry';
import { Globe } from './planet/Globe';
import { modelScale, structureHeight } from './planet/placement';
import {
  BASE_PLANET_RADIUS,
  createSurface,
  planetRadius,
  type PlanetSurface,
} from './planet/surface';
import { Structures } from './Structures';
import { UnitMesh } from './UnitMesh';

/** Cheap hash of the river polylines (paths, widths and water levels). */
function riversHash(map: PlanetMap): string {
  let h = 2166136261;
  const mix = (v: number) => {
    h = Math.imul(h ^ Math.round(v * 1e5), 16777619);
  };
  for (const r of map.rivers) {
    mix(r.width.length);
    for (const v of r.path) mix(v);
    for (const v of r.width) mix(v);
    for (const v of r.elevation) mix(v);
  }
  return `${map.rivers.length}.${(h >>> 0).toString(36)}`;
}

/** Everything the globe's look depends on; districts and units don't change the ground. */
function surfaceSignature(map: PlanetMap): string {
  return `${map.frequency}:${map.detailSeed}:${riversHash(map)}:${map.tiles
    .map((t) => `${t.terrain}${t.elevation}`)
    .join('|')}`;
}

/** Closest zoom: this high above sea level (world units, same on every planet). */
/**
 * Surfaces of the last few planets shown, by signature: coming back from the system view (a new
 * Canvas) reuses the surface, and with it the globe geometries cached per surface in Globe.
 */
const surfaceCache = new Map<string, PlanetSurface>();
const SURFACE_CACHE_SIZE = 3;

function cachedSurface(map: PlanetMap, signature: string): PlanetSurface {
  let surface = surfaceCache.get(signature);
  if (surface) surfaceCache.delete(signature);
  else surface = createSurface(map);
  surfaceCache.set(signature, surface);
  while (surfaceCache.size > SURFACE_CACHE_SIZE) {
    const oldest = surfaceCache.keys().next().value;
    if (oldest === undefined) break;
    surfaceCache.delete(oldest);
  }
  return surface;
}

/** The ring under the pointer; `sinkRef` receives hover changes from the globe. */
function HoverRing({
  surface,
  sinkRef,
}: {
  surface: PlanetSurface;
  sinkRef: RefObject<(cell: CellId | null) => void>;
}) {
  const [hover, setHover] = useState<CellId | null>(null);
  useLayoutEffect(() => {
    sinkRef.current = setHover;
    return () => {
      sinkRef.current = () => {};
    };
  }, [sinkRef]);
  if (hover === null) return null;
  return (
    <CellOverlay surface={surface} cells={[hover]} color="#ffffff" opacity={0.5} ring order={4} />
  );
}

const MIN_HEIGHT = 3;
/** Initial height above sea level (world units). */
const START_HEIGHT = BASE_PLANET_RADIUS * 1.1;
/** Farthest zoom, in planet radii from the center. */
const MAX_DISTANCE = 4;
/** The view starts tilting towards the horizon below this height above MIN_HEIGHT. */
const TILT_RANGE = BASE_PLANET_RADIUS * 0.9;
/**
 * Sun position in camera space per unit of planet radius: from the upper left at a low angle, so
 * relief casts shading.
 */
const SUN_OFFSET = new Vector3(-70, 45, 15).divideScalar(BASE_PLANET_RADIUS);
/** How far the view tilts towards the horizon at the closest zoom (radians). */
const MAX_TILT = 1.05;

/**
 * Camera rig: orbit the globe, zoom in to play; rotation slows down near the surface.
 *
 * OrbitControls steer a hidden "orbit" camera that always looks at the planet center. Each frame
 * the rendered camera copies that pose and, close to the ground, tilts towards the horizon. The
 * tilt never touches the orbit camera, so the controls (which also update inside pointer and
 * wheel handlers) can't pick it up and accumulate it.
 */
function CameraRig({ focus }: { focus: CellId | undefined }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const orbitCamera = useMemo(() => new PerspectiveCamera(), []);
  const sun = useRef<DirectionalLight>(null);
  const map = useGameStore(
    (s) => s.game?.system.planets.find((p) => p.id === s.activePlanetId)?.map,
  );
  const frequency = map?.frequency;
  const R = map ? planetRadius(map) : BASE_PLANET_RADIUS;

  useEffect(() => {
    if (frequency === undefined) return;
    const [x, y, z] = focus !== undefined ? cellCenter(getGrid(frequency), focus) : [0, 0, 1];
    // Look at the focus from above and slightly south (the same ground distance on every
    // planet), so north stays up.
    const dir = new Vector3(x, y - (0.25 * BASE_PLANET_RADIUS) / R, z).normalize();
    // Start at the same height above the ground on every planet, so cells look the same size.
    orbitCamera.position.copy(dir.multiplyScalar(R + START_HEIGHT));
    orbitCamera.lookAt(0, 0, 0);
    controls.current?.update();
  }, [orbitCamera, focus, frequency, R]);

  // Runs after drei updates the controls (priority -1).
  useFrame(({ camera }) => {
    const c = controls.current;
    if (c) {
      const height = orbitCamera.position.length() - R;
      // Ground speed per dragged pixel ~ rotateSpeed * R: proportional to the height everywhere.
      c.rotateSpeed = Math.min(1, Math.max(0.05, height / (R * 1.6)));
      camera.position.copy(orbitCamera.position);
      camera.quaternion.copy(orbitCamera.quaternion);
      // Close to the ground, swing the camera around the ground point it looks at, towards the
      // horizon, so relief is visible and the focus stays in the middle of the screen.
      const close = 1 - Math.min(1, (height - MIN_HEIGHT) / TILT_RANGE);
      const tilt = MAX_TILT * close ** 1.5;
      if (tilt > 1e-3) {
        const pivot = camera.position.clone().setLength(R);
        const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        camera.position.sub(pivot).applyAxisAngle(right, tilt).add(pivot);
        camera.lookAt(pivot);
      }
    }
    // The sun follows the camera from above-left so the visible side is always lit.
    const s = sun.current;
    if (s)
      s.position
        .copy(SUN_OFFSET)
        .multiplyScalar(R)
        .applyQuaternion(camera.quaternion)
        .add(camera.position);
  });

  return (
    <>
      <OrbitControls
        ref={controls}
        camera={orbitCamera}
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        minDistance={R + MIN_HEIGHT}
        maxDistance={R * MAX_DISTANCE}
        zoomSpeed={0.8}
      />
      <directionalLight ref={sun} intensity={3} color="#fff4e0" />
    </>
  );
}

export function PlanetView() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const selection = useGameStore((s) => s.selection);
  const buildMode = useGameStore((s) => s.buildMode);
  const clickTile = useGameStore((s) => s.clickTile);
  // Hover lives in HoverRing, so moving the pointer re-renders only that ring.
  const hoverSink = useRef<(cell: CellId | null) => void>(() => {});
  const onCellHover = useCallback((cell: CellId | null) => hoverSink.current(cell), []);

  const map = game?.system.planets.find((p) => p.id === planetId)?.map;
  const signature = useMemo(() => (map ? surfaceSignature(map) : ''), [map]);
  const surface = useMemo(
    () => (map ? cachedSurface(map, signature) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild only when the ground changes
    [signature],
  );

  const territory = useMemo(
    () => (game && planetId ? [...getTerritory(game, planetId)] : []),
    [game, planetId],
  );
  const focusCity = game?.cities.find((c) => c.planetId === planetId);

  const selectedUnit = selection?.kind === 'unit' ? game?.units[selection.unitId] : undefined;

  const moveTargets = useMemo(() => {
    if (!game || !selectedUnit || selectedUnit.owner !== 'player') return [];
    return [...reachableTiles(game, selectedUnit).keys()];
  }, [game, selectedUnit]);

  const attackTargets = useMemo(() => {
    if (!game || !map || !selectedUnit || selectedUnit.owner !== 'player') return [];
    if (selectedUnit.hasAttacked) return [];
    return neighborsOf(map, selectedUnit.pos).filter((n) => {
      if (map.tiles[n]?.nest) return true;
      const occupant = unitAt(game, selectedUnit.planetId, n);
      return occupant !== undefined && occupant.owner !== selectedUnit.owner;
    });
  }, [game, map, selectedUnit]);

  const buildTargets = useMemo(() => {
    if (!game || !planetId || !buildMode || !map) return [];
    const candidates = new Set<CellId>();
    for (const k of territory) {
      candidates.add(k);
      for (const n of neighborsOf(map, k)) candidates.add(n);
    }
    return [...candidates]
      .sort((a, b) => a - b)
      .filter((at) => !buildDistrictError(game, { planetId, at, district: buildMode }));
  }, [game, planetId, buildMode, map, territory]);

  if (!game || !map || !planetId || !surface) return null;
  const scale = modelScale(surface.cellSpacing);
  const selectedCell = selection?.kind === 'tile' ? selection.at : undefined;

  return (
    <>
      <AdaptiveResolution />
      <color attach="background" args={['#02040a']} />
      <Stars radius={400} depth={80} count={6000} factor={6} saturation={0.2} fade speed={0.3} />
      <ambientLight intensity={0.08} />
      <hemisphereLight args={['#bcd4ff', '#2a2118', 0.25]} />
      <CameraRig focus={focusCity?.pos} />

      <Suspense fallback={null}>
        <Globe surface={surface} onCellClick={clickTile} onCellHover={onCellHover} />
      </Suspense>
      <Structures
        surface={surface}
        map={map}
        cities={game.cities.filter((c) => c.planetId === planetId)}
      />

      <CellOverlay surface={surface} cells={territory} color="#f8fafc" opacity={0.13} />
      <CellOverlay surface={surface} cells={moveTargets} color="#3b82f6" opacity={0.45} order={1} />
      <CellOverlay
        surface={surface}
        cells={attackTargets}
        color="#ef4444"
        opacity={0.5}
        order={2}
      />
      <CellOverlay
        surface={surface}
        cells={buildTargets}
        color={buildMode ? DISTRICTS[buildMode].color : '#fff'}
        opacity={0.4}
        order={1}
      />
      {selectedCell !== undefined && (
        <CellOverlay
          surface={surface}
          cells={[selectedCell]}
          color="#ffffff"
          opacity={0.9}
          ring
          order={3}
        />
      )}
      {selectedUnit && (
        <CellOverlay
          surface={surface}
          cells={[selectedUnit.pos]}
          color="#facc15"
          opacity={0.95}
          ring
          order={3}
        />
      )}
      <HoverRing surface={surface} sinkRef={hoverSink} />

      {unitsOnPlanet(game, planetId).map((u) => (
        <UnitMesh
          key={u.id}
          unit={u}
          anchor={cellAnchor(surface, u.pos)}
          scale={scale}
          baseY={structureHeight(
            map.tiles[u.pos],
            game.cities.some((c) => c.pos === u.pos),
          )}
          selected={selectedUnit?.id === u.id}
          onClick={() => clickTile(u.pos)}
        />
      ))}
    </>
  );
}
