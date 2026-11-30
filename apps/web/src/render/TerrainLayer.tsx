import type { ThreeEvent } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { Color, Object3D, type InstancedMesh } from 'three';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { hexKey, type HexCoord, type HexKey } from '@firstfall/sim/hex';
import type { PlanetMap } from '@firstfall/sim/types';
import { CLICK_DRAG_TOLERANCE, HEX_SIZE, hexToWorld } from './layout';

interface Props {
  map: PlanetMap;
  territory: ReadonlySet<HexKey>;
  onTileClick: (at: HexCoord) => void;
  onTileHover: (at: HexCoord | null) => void;
}

const dummy = new Object3D();
const color = new Color();
const TERRITORY_TINT = new Color('#ffffff');

/** All terrain tiles drawn as one instanced mesh of hexagonal prisms. */
export function TerrainLayer({ map, territory, onTileClick, onTileHover }: Props) {
  const ref = useRef<InstancedMesh>(null);
  const tiles = useMemo(() => Object.values(map.tiles), [map]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    tiles.forEach((t, i) => {
      const h = TERRAIN[t.terrain].height;
      const [x, z] = hexToWorld(t.coord);
      dummy.position.set(x, h / 2, z);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      color.set(TERRAIN[t.terrain].color);
      if (territory.has(hexKey(t.coord))) color.lerp(TERRITORY_TINT, 0.22);
      mesh.setColorAt(i, color);
    });
    mesh.count = tiles.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [tiles, territory]);

  const tileFromEvent = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    e.instanceId === undefined ? undefined : tiles[e.instanceId];

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, tiles.length]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta > CLICK_DRAG_TOLERANCE) return;
        const t = tileFromEvent(e);
        if (t) onTileClick(t.coord);
      }}
      onPointerMove={(e) => {
        e.stopPropagation();
        onTileHover(tileFromEvent(e)?.coord ?? null);
      }}
      onPointerOut={() => onTileHover(null)}
    >
      <cylinderGeometry args={[HEX_SIZE * 0.96, HEX_SIZE * 0.96, 1, 6]} />
      <meshStandardMaterial flatShading />
    </instancedMesh>
  );
}
