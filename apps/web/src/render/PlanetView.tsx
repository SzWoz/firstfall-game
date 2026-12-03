import { PerspectiveCamera as DefaultCamera, Stars } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { Vector3, type DirectionalLight, type PerspectiveCamera } from 'three';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { RESOURCE_IDS } from '@firstfall/sim/data/resources';
import { buildDistrictError } from '@firstfall/sim/commands';
import { cellCenter, getGrid, type CellId } from '@firstfall/sim/grid';
import { reachableTiles } from '@firstfall/sim/movement';
import { getTerritory, neighborsOf, unitsAt, unitsOnPlanet } from '@firstfall/sim/queries';
import { districtYield } from '@firstfall/sim/tileStats';
import type { DistrictId, PlanetMap, Resources } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { AdaptiveResolution } from './AdaptiveResolution';
import { GlobeCameraController } from './planet/cameraController';
import { CellOverlay } from './planet/CellOverlay';
import { cellAnchor } from './planet/geometry';
import { Globe, releaseGlobe } from './planet/Globe';
import { modelScale, structureHeight } from './planet/placement';
import {
  BASE_PLANET_RADIUS,
  createSurface,
  planetRadius,
  WORLD_SCALE,
  type PlanetSurface,
} from './planet/surface';
import { Features } from './Features';
import { Forests } from './Forests';
import { modelWarmupMaterials } from './models/kit';
import { ShaderWarmup } from './ShaderWarmup';
import { Structures } from './Structures';
import { TextSprite } from './TextSprite';
import { battleLabel } from '../store/battle';
import { CLICK_DRAG_TOLERANCE } from './input';
import { isEngaged } from '@firstfall/sim/battle/engage';
import { UnitMesh } from './UnitMesh';
import { DyingUnits } from './units/DyingUnits';

/** Model materials, warmed up with the planet view's lights. */
const MODEL_WARMUP = modelWarmupMaterials();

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
    const dropped = surfaceCache.get(oldest);
    surfaceCache.delete(oldest);
    if (dropped) releaseGlobe(dropped);
  }
  return surface;
}

/** Short "+5 food, +1 energy" label for a district yield preview. */
function yieldLabel(y: Partial<Resources>): string {
  const parts = RESOURCE_IDS.filter((k) => (y[k] ?? 0) !== 0).map(
    (k) => `${(y[k] ?? 0) > 0 ? '+' : ''}${y[k]} ${k}`,
  );
  return parts.length ? parts.join(', ') : 'no income';
}

/**
 * The ring under the pointer; `sinkRef` receives hover changes from the globe. In build mode,
 * hovering a valid target also shows what the district would earn there.
 */
function HoverRing({
  surface,
  sinkRef,
  map,
  buildMode,
  buildTargets,
}: {
  surface: PlanetSurface;
  sinkRef: RefObject<(cell: CellId | null) => void>;
  map: PlanetMap;
  buildMode: DistrictId | null;
  buildTargets: ReadonlySet<CellId>;
}) {
  const [hover, setHover] = useState<CellId | null>(null);
  useLayoutEffect(() => {
    sinkRef.current = setHover;
    return () => {
      sinkRef.current = () => {};
    };
  }, [sinkRef]);
  if (hover === null) return null;
  const preview = buildMode && buildTargets.has(hover) ? buildMode : null;
  const anchor = preview ? cellAnchor(surface, hover) : null;
  const scale = modelScale(surface.cellSpacing);
  return (
    <>
      <CellOverlay surface={surface} cells={[hover]} color="#ffffff" opacity={0.5} ring order={4} />
      {preview && anchor && (
        <group position={anchor.position} quaternion={anchor.quaternion} scale={scale}>
          <TextSprite
            text={yieldLabel(districtYield(map, hover, preview))}
            color="#fde68a"
            height={0.9}
            position={[0, 2.2, 0]}
            bold
          />
        </group>
      )}
    </>
  );
}

/**
 * Sun position in camera space per unit of planet radius: from the upper left at a low angle, so
 * relief casts shading.
 */
/** Camera-to-focus distance in the district view, in cell spacings (the hex fills the view). */
const DISTRICT_ZOOM = 2.6;

/** Bounds of the planet camera's near plane (world units). */
const NEAR_MIN = 0.01 * WORLD_SCALE;
const NEAR_MAX = 0.5 * WORLD_SCALE;

const SUN_OFFSET = new Vector3(-70, 45, 15).divideScalar(BASE_PLANET_RADIUS);

/**
 * Camera rig: a custom controller (see `GlobeCameraController`). Left drag pans the globe under
 * the cursor, right drag turns and tilts around the focus, the wheel zooms. Starts centered on
 * the focus cell (the city), north up.
 */
function CameraRig({ focus, surface }: { focus: CellId | undefined; surface: PlanetSurface }) {
  const cellSpacing = surface.cellSpacing;
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const dom = useThree((s) => s.gl.domElement);
  const controller = useMemo(() => new GlobeCameraController(camera, dom), [camera, dom]);
  useEffect(() => controller.attach(), [controller]);
  useEffect(
    () => controller.setGround((d) => surface.topRadius(d.x, d.y, d.z) - surface.radius),
    [controller, surface],
  );
  const sun = useRef<DirectionalLight>(null);
  const map = useGameStore(
    (s) => s.game?.system.planets.find((p) => p.id === s.activePlanetId)?.map,
  );
  const frequency = map?.frequency;
  const R = map ? planetRadius(map) : BASE_PLANET_RADIUS;

  useEffect(() => {
    if (frequency === undefined) return;
    const [x, y, z] = focus !== undefined ? cellCenter(getGrid(frequency), focus) : [0, 0, 1];
    controller.reset(new Vector3(x, y, z), R, cellSpacing);
  }, [controller, focus, frequency, R, cellSpacing]);

  // Opening a district flies in close to its hex; leaving it zooms back out to where we were.
  const districtAt = useGameStore((s) => s.districtView?.at);
  const savedDistance = useRef<number | null>(null);
  useEffect(() => {
    if (frequency === undefined) return;
    if (districtAt === undefined) {
      if (savedDistance.current !== null) {
        controller.flyTo(controller.focusDirection(), savedDistance.current);
        savedDistance.current = null;
      }
      return;
    }
    savedDistance.current ??= controller.zoomTarget;
    const [x, y, z] = cellCenter(getGrid(frequency), districtAt);
    controller.flyTo(new Vector3(x, y, z), cellSpacing * DISTRICT_ZOOM);
  }, [controller, districtAt, frequency, cellSpacing]);

  useFrame(({ camera }, dt) => {
    controller.update(dt);
    // Near plane by the height above the ground: close-ups of squads don't clip, and depth
    // precision stays good from orbit.
    const pc = camera as PerspectiveCamera;
    const near = Math.min(NEAR_MAX, Math.max(NEAR_MIN, 0.12 * controller.heightAboveGround));
    if (Math.abs(pc.near - near) > 0.05 * near) {
      pc.near = near;
      pc.updateProjectionMatrix();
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

  return <directionalLight ref={sun} intensity={3} color="#fff4e0" />;
}

export function PlanetView() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const selection = useGameStore((s) => s.selection);
  const buildMode = useGameStore((s) => s.buildMode);
  const districtView = useGameStore((s) => s.districtView);
  const clickTile = useGameStore((s) => s.clickTile);
  const openBattle = useGameStore((s) => s.openBattle);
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
  const planetCities = useMemo(
    () => game?.cities.filter((c) => c.planetId === planetId) ?? [],
    [game?.cities, planetId],
  );
  const focusCity = planetCities[0];

  const selectedGroup = useMemo(
    () =>
      selection?.kind === 'army' && game
        ? selection.unitIds.map((id) => game.units[id]).filter((u) => u !== undefined)
        : [],
    [game, selection],
  );
  const selectedIds = useMemo(() => new Set(selectedGroup.map((u) => u.id)), [selectedGroup]);
  const lead = selectedGroup[0];

  const moveTargets = useMemo(() => {
    if (!game || !lead || lead.owner !== 'player') return [];
    return [...reachableTiles(game, selectedGroup).keys()];
  }, [game, lead, selectedGroup]);

  const attackTargets = useMemo(() => {
    if (!game || !map || !lead || lead.owner !== 'player') return [];
    if (selectedGroup.some((u) => u.hasAttacked)) return [];
    return neighborsOf(map, lead.pos).filter((n) => {
      if (map.tiles[n]?.nest) return true;
      return unitsAt(game, lead.planetId, n).some((u) => u.owner !== lead.owner);
    });
  }, [game, map, lead, selectedGroup]);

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

  const buildTargetSet = useMemo(() => new Set(buildTargets), [buildTargets]);

  if (!game || !map || !planetId || !surface) return null;
  const scale = modelScale(surface.cellSpacing);
  const selectedCell = selection?.kind === 'tile' ? selection.at : undefined;

  return (
    <>
      <AdaptiveResolution />
      <ShaderWarmup view="planet" extra={MODEL_WARMUP} />
      <DefaultCamera
        makeDefault
        position={[0, 0, 42 * WORLD_SCALE]}
        fov={45}
        near={0.1 * WORLD_SCALE}
        far={1000 * WORLD_SCALE}
      />
      <color attach="background" args={['#02040a']} />
      <Stars
        radius={400 * WORLD_SCALE}
        depth={80 * WORLD_SCALE}
        count={6000}
        factor={6 * WORLD_SCALE}
        saturation={0.2}
        fade
        speed={0.3}
      />
      <ambientLight intensity={0.08} />
      <hemisphereLight args={['#bcd4ff', '#2a2118', 0.25]} />
      <CameraRig focus={focusCity?.pos} surface={surface} />

      <Suspense fallback={null}>
        <Globe surface={surface} onCellClick={clickTile} onCellHover={onCellHover} />
        {/* Inside the Suspense, so trees and markers appear together with the ground. */}
        <Forests surface={surface} map={map} cities={planetCities} />
        <Features surface={surface} map={map} cities={planetCities} />
      </Suspense>
      <Structures surface={surface} map={map} cities={planetCities} districtView={districtView} />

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
      {lead && (
        <CellOverlay
          surface={surface}
          cells={[lead.pos]}
          color="#facc15"
          opacity={0.95}
          ring
          order={3}
        />
      )}
      <HoverRing
        surface={surface}
        sinkRef={hoverSink}
        map={map}
        buildMode={buildMode}
        buildTargets={buildTargetSet}
      />

      {(game.battles ?? [])
        .filter((b) => b.planetId === planetId)
        .map((b) => {
          const anchor = cellAnchor(surface, b.at);
          return (
            <group
              key={b.id}
              position={anchor.position}
              quaternion={anchor.quaternion}
              scale={scale}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta <= CLICK_DRAG_TOLERANCE) openBattle(b.id);
              }}
            >
              {/* Invisible hit target: the ring and bars alone are too thin to click, and a
                  click through the ring's hole would select the army underneath. */}
              <mesh position={[0, 1.75, 0]}>
                <sphereGeometry args={[0.55, 12, 8]} />
                <meshBasicMaterial visible={false} />
              </mesh>
              <mesh position={[0, 1.5, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.35, 0.07, 8, 24]} />
                <meshBasicMaterial color="#f87171" toneMapped={false} />
              </mesh>
              {[-1, 1].map((sgn) => (
                <mesh key={sgn} position={[0, 1.5, 0]} rotation={[0, 0, (sgn * Math.PI) / 4]}>
                  <boxGeometry args={[0.07, 0.7, 0.07]} />
                  <meshBasicMaterial color="#fde68a" toneMapped={false} />
                </mesh>
              ))}
              <TextSprite
                text={battleLabel(b)}
                color="#fecaca"
                height={0.32}
                position={[0, 2.05, 0]}
                bold
              />
            </group>
          );
        })}
      {unitsOnPlanet(game, planetId).map((u) => {
        // An army stands in a small ring on its tile, one figure per unit.
        const army = unitsAt(game, planetId, u.pos);
        const i = army.findIndex((a) => a.id === u.id);
        const n = army.length;
        const angle = (i / n) * Math.PI * 2;
        const r = n > 1 ? 0.32 : 0;
        return (
          <UnitMesh
            key={u.id}
            unit={u}
            anchor={cellAnchor(surface, u.pos)}
            scale={scale}
            baseY={structureHeight(
              map.tiles[u.pos],
              game.cities.some((c) => c.pos === u.pos),
            )}
            offset={[Math.cos(angle) * r, Math.sin(angle) * r]}
            size={n > 1 ? 0.62 : 1}
            selected={selectedIds.has(u.id)}
            engaged={isEngaged(game, u.id)}
            onClick={() => clickTile(u.pos)}
          />
        );
      })}
      <DyingUnits planetId={planetId} />
    </>
  );
}
