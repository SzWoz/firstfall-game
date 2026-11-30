import { MapControls } from '@react-three/drei';
import { Suspense, useMemo, useState } from 'react';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { buildDistrictError } from '@firstfall/sim/commands';
import { hexKey, hexNeighbors, parseHexKey, type HexCoord } from '@firstfall/sim/hex';
import { reachableTiles } from '@firstfall/sim/movement';
import { getTerritory, unitAt, unitsOnPlanet } from '@firstfall/sim/queries';
import { useGameStore } from '../store/gameStore';
import { HexHighlight } from './HexHighlight';
import { hexToWorld, mapCenter, structureHeight, tileTop } from './layout';
import { Structures } from './Structures';
import { SunLight } from './SunLight';
import { TerrainLayer } from './TerrainLayer';
import { UnitMesh } from './UnitMesh';

const SKY = '#0d1626';

export function PlanetView() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const selection = useGameStore((s) => s.selection);
  const buildMode = useGameStore((s) => s.buildMode);
  const clickTile = useGameStore((s) => s.clickTile);
  const [hover, setHover] = useState<HexCoord | null>(null);

  const map = game?.system.planets.find((p) => p.id === planetId)?.map;
  const territory = useMemo(
    () => (game && planetId ? getTerritory(game, planetId) : new Set<string>()),
    [game, planetId],
  );
  // Center the view on the planet's first city (or the map center if there is none).
  const focusCity = game?.cities.find((c) => c.planetId === planetId);
  const focusKey = focusCity ? hexKey(focusCity.pos) : undefined;
  const center = useMemo(
    () => (focusKey ? hexToWorld(parseHexKey(focusKey)) : map ? mapCenter(map) : ([0, 0] as const)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recentre only when the focus changes, not on every state update
    [focusKey, planetId],
  );

  const selectedUnit = selection?.kind === 'unit' ? game?.units[selection.unitId] : undefined;

  const moveTargets = useMemo(() => {
    if (!game || !selectedUnit || selectedUnit.owner !== 'player') return [];
    return Object.keys(reachableTiles(game, selectedUnit)).map(parseHexKey);
  }, [game, selectedUnit]);

  const attackTargets = useMemo(() => {
    if (
      !game ||
      !map ||
      !selectedUnit ||
      selectedUnit.owner !== 'player' ||
      selectedUnit.hasAttacked
    )
      return [];
    return hexNeighbors(selectedUnit.pos).filter((n) => {
      if (map.tiles[hexKey(n)]?.nest) return true;
      const occupant = unitAt(game, selectedUnit.planetId, n);
      return occupant !== undefined && occupant.owner !== selectedUnit.owner;
    });
  }, [game, map, selectedUnit]);

  const buildTargets = useMemo(() => {
    if (!game || !planetId || !buildMode || !map) return [];
    const candidates = new Set<string>();
    for (const k of territory) {
      candidates.add(k);
      for (const n of hexNeighbors(parseHexKey(k))) candidates.add(hexKey(n));
    }
    return [...candidates]
      .map(parseHexKey)
      .filter(
        (at) =>
          map.tiles[hexKey(at)] && !buildDistrictError(game, { planetId, at, district: buildMode }),
      );
  }, [game, planetId, buildMode, map, territory]);

  if (!game || !map || !planetId) return null;
  const top = (at: HexCoord) => tileTop(map.tiles[hexKey(at)]);

  return (
    <>
      <color attach="background" args={[SKY]} />
      <fog attach="fog" args={[SKY, 38, 85]} />
      <hemisphereLight args={['#dbeaff', '#4a3f2c', 0.7]} />
      <group position={[-center[0], 0, -center[1]]}>
        <SunLight target={mapCenter(map)} />
        <Suspense fallback={null}>
          <TerrainLayer
            map={map}
            territory={territory}
            onTileClick={clickTile}
            onTileHover={setHover}
          />
        </Suspense>
        <Structures map={map} cities={game.cities.filter((c) => c.planetId === planetId)} />

        {moveTargets.map((at) => (
          <HexHighlight key={`m${hexKey(at)}`} at={at} y={top(at)} color="#3b82f6" opacity={0.55} />
        ))}
        {attackTargets.map((at) => (
          <HexHighlight key={`a${hexKey(at)}`} at={at} y={top(at)} color="#ef4444" opacity={0.55} />
        ))}
        {buildTargets.map((at) => (
          <HexHighlight
            key={`b${hexKey(at)}`}
            at={at}
            y={top(at)}
            color={buildMode ? DISTRICTS[buildMode].color : '#fff'}
            opacity={0.4}
          />
        ))}
        {selection?.kind === 'tile' && (
          <HexHighlight
            at={selection.at}
            y={top(selection.at)}
            color="#ffffff"
            opacity={0.9}
            ring
          />
        )}
        {selectedUnit && (
          <HexHighlight
            at={selectedUnit.pos}
            y={top(selectedUnit.pos)}
            color="#facc15"
            opacity={0.95}
            ring
          />
        )}
        {hover && <HexHighlight at={hover} y={top(hover)} color="#ffffff" opacity={0.5} ring />}

        {unitsOnPlanet(game, planetId).map((u) => (
          <UnitMesh
            key={u.id}
            unit={u}
            baseY={
              top(u.pos) +
              structureHeight(
                map.tiles[hexKey(u.pos)],
                game.cities.some((c) => hexKey(c.pos) === hexKey(u.pos)),
              )
            }
            selected={selectedUnit?.id === u.id}
            onClick={() => clickTile(u.pos)}
          />
        ))}
      </group>
      <MapControls
        makeDefault
        enableDamping
        minDistance={6}
        maxDistance={45}
        maxPolarAngle={Math.PI / 2.4}
        screenSpacePanning={false}
      />
    </>
  );
}
