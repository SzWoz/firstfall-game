import { useTexture } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { hexKey, hexNeighbors, type HexCoord, type HexKey } from '@firstfall/sim/hex';
import type { PlanetMap, Tile } from '@firstfall/sim/types';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  Color,
  MeshStandardMaterial,
  Object3D,
  RepeatWrapping,
  SRGBColorSpace,
  Vector2,
  type InstancedMesh,
  type Material,
  type Texture,
} from 'three';
import { CLICK_DRAG_TOLERANCE, HEX_SIZE, hexToWorld } from './layout';
import {
  ALL_TEXTURE_IDS,
  TERRAIN_LOOKS,
  WATER_TERRAINS,
  textureUrl,
  type TerrainLook,
} from './terrain/looks';
import { brightnessJitter, variantIndex } from './terrain/variation';
import { createWaterNormalTexture } from './terrain/waterNormals';
import { createWorldUvMaterial } from './terrain/worldUvMaterial';

interface Props {
  map: PlanetMap;
  territory: ReadonlySet<HexKey>;
  onTileClick: (at: HexCoord) => void;
  onTileHover: (at: HexCoord | null) => void;
}

type Batch =
  | { key: string; kind: 'textured'; look: TerrainLook; variant: number; tiles: Tile[] }
  | { key: string; kind: 'water'; tiles: Tile[] }
  | { key: string; kind: 'flat'; tiles: Tile[] };

const TERRITORY_BOOST = 1.22;
const dummy = new Object3D();
const tmpColor = new Color();

/** Splits tiles into draw batches: one instanced mesh per (terrain, texture variant). */
function batchTiles(map: PlanetMap): Batch[] {
  const batches = new Map<string, Batch>();
  for (const tile of Object.values(map.tiles)) {
    const look = TERRAIN_LOOKS[tile.terrain];
    let batch: Batch;
    if (WATER_TERRAINS[tile.terrain]) {
      batch = batches.get('water') ?? { key: 'water', kind: 'water', tiles: [] };
    } else if (look) {
      const variant = variantIndex(tile.coord, look.variants.length);
      const key = `${tile.terrain}:${variant}`;
      batch = batches.get(key) ?? { key, kind: 'textured', look, variant, tiles: [] };
    } else {
      batch = batches.get('flat') ?? { key: 'flat', kind: 'flat', tiles: [] };
    }
    batch.tiles.push(tile);
    batches.set(batch.key, batch);
  }
  return [...batches.values()];
}

/** Scrolls the water normal map; shared by the (single) water material. */
const WATER_UV_OFFSET = new Vector2();

function configureTexture(t: Texture): void {
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  // Color maps are sRGB; normal maps stay linear.
  if (t.image instanceof HTMLImageElement && t.image.src.includes('_diff.')) {
    t.colorSpace = SRGBColorSpace;
  }
  t.needsUpdate = true;
}

function useTerrainTextures(): Record<string, { diff: Texture; nor: Texture }> {
  const urls = useMemo(
    () => ALL_TEXTURE_IDS.flatMap((id) => [textureUrl(id, 'diff'), textureUrl(id, 'nor')]),
    [],
  );
  const loaded = useTexture(urls, (textures) =>
    (Array.isArray(textures) ? textures : [textures]).forEach(configureTexture),
  ) as Texture[];
  return useMemo(() => {
    const out: Record<string, { diff: Texture; nor: Texture }> = {};
    ALL_TEXTURE_IDS.forEach((id, i) => {
      out[id] = { diff: loaded[i * 2] as Texture, nor: loaded[i * 2 + 1] as Texture };
    });
    return out;
  }, [loaded]);
}

function isCoastal(map: PlanetMap, tile: Tile): boolean {
  return hexNeighbors(tile.coord).some((n) => {
    const t = map.tiles[hexKey(n)];
    return t !== undefined && !WATER_TERRAINS[t.terrain];
  });
}

interface BatchMeshProps {
  batch: Batch;
  material: Material;
  map: PlanetMap;
  territory: ReadonlySet<HexKey>;
  onTileClick: (at: HexCoord) => void;
  onTileHover: (at: HexCoord | null) => void;
}

function BatchMesh({ batch, material, map, territory, onTileClick, onTileHover }: BatchMeshProps) {
  const ref = useRef<InstancedMesh>(null);
  const { tiles } = batch;

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    tiles.forEach((t, i) => {
      const h = TERRAIN[t.terrain]?.height ?? 0.2;
      const [x, z] = hexToWorld(t.coord);
      dummy.position.set(x, h / 2, z);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      if (batch.kind === 'water') {
        const look = WATER_TERRAINS[t.terrain];
        tmpColor.set(isCoastal(map, t) ? (look?.shallow ?? '#3f8fa8') : (look?.deep ?? '#2a6f8c'));
      } else if (batch.kind === 'textured') {
        tmpColor.set(batch.look.tint).multiplyScalar(brightnessJitter(t.coord));
      } else {
        tmpColor.set(TERRAIN[t.terrain]?.color ?? '#ff00ff');
      }
      if (territory.has(hexKey(t.coord))) tmpColor.multiplyScalar(TERRITORY_BOOST);
      mesh.setColorAt(i, tmpColor);
    });
    mesh.count = tiles.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [tiles, territory, map, batch]);

  const tileFromEvent = (e: ThreeEvent<PointerEvent | MouseEvent>) =>
    e.instanceId === undefined ? undefined : tiles[e.instanceId];

  return (
    <instancedMesh
      ref={ref}
      args={[undefined, material, tiles.length]}
      castShadow={batch.kind !== 'water'}
      receiveShadow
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
      <cylinderGeometry args={[HEX_SIZE * 0.985, HEX_SIZE * 0.985, 1, 6]} />
    </instancedMesh>
  );
}

/** All terrain tiles: textured hex prisms batched per terrain variant, plus animated water. */
export function TerrainLayer({ map, territory, onTileClick, onTileHover }: Props) {
  const textures = useTerrainTextures();
  const batches = useMemo(() => batchTiles(map), [map]);

  const materials = useMemo(() => {
    const out: Record<string, Material> = {};
    for (const [terrain, look] of Object.entries(TERRAIN_LOOKS)) {
      look.variants.forEach((variant, i) => {
        const tex = textures[variant.id];
        if (!tex) return;
        out[`${terrain}:${i}`] = createWorldUvMaterial({
          map: tex.diff,
          color: new Color().setScalar(variant.exposure ?? 1),
          normalMap: tex.nor,
          normalScale: new Vector2(look.normalScale, look.normalScale),
          roughness: look.roughness,
          worldScale: 1 / variant.size,
        });
      });
    }
    out.water = createWorldUvMaterial({
      normalMap: createWaterNormalTexture(),
      normalScale: new Vector2(0.6, 0.6),
      roughness: 0.12,
      metalness: 0.05,
      worldScale: 1 / 7,
      sideShade: 0.8,
      uvOffset: WATER_UV_OFFSET,
    });
    out.flat = new MeshStandardMaterial({ flatShading: true });
    return out;
  }, [textures]);

  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    WATER_UV_OFFSET.set(t * 0.012, t * 0.007);
  });

  return (
    <group>
      {batches.map((batch) => {
        const material = materials[batch.key] ?? materials.flat;
        if (!material) return null;
        return (
          <BatchMesh
            key={batch.key}
            batch={batch}
            material={material}
            map={map}
            territory={territory}
            onTileClick={onTileClick}
            onTileHover={onTileHover}
          />
        );
      })}
    </group>
  );
}
