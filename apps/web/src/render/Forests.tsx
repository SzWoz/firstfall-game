/**
 * Low-poly trees on forest tiles (denser and brighter in fertile groves, sparse and dark in
 * swamps), drawn as two instanced meshes for the whole planet. Visual only.
 */
import { useEffect, useMemo } from 'react';
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { City, PlanetMap, Tile } from '@firstfall/sim/types';
import { modelScale } from './planet/placement';
import {
  cellPoint,
  cityCells,
  decorMesh,
  decorSignature,
  featureSpotDir,
  groundSpot,
  hasBuilding,
  hash01,
  paint,
  standMatrix,
} from './planet/scatter';
import { WORLD_SCALE, type PlanetSurface } from './planet/surface';

const TRUNK = '#5a4330';

/** Conifer: a short trunk and two stacked cones (model units, base at y = 0). */
function coniferGeometry(): BufferGeometry {
  const trunk = new CylinderGeometry(0.022, 0.03, 0.12, 4, 1, true).translate(0, 0.06, 0);
  const low = new ConeGeometry(0.13, 0.26, 6, 1, true).translate(0, 0.21, 0);
  const high = new ConeGeometry(0.09, 0.2, 6, 1, true).translate(0, 0.34, 0);
  return merged([paint(trunk, TRUNK), paint(low, '#ffffff'), paint(high, '#ffffff')]);
}

/** Broadleaf: a trunk and a faceted round crown. */
function broadleafGeometry(): BufferGeometry {
  const trunk = new CylinderGeometry(0.022, 0.03, 0.18, 4, 1, true).translate(0, 0.09, 0);
  const crown = new IcosahedronGeometry(0.13, 0).scale(1, 0.85, 1).translate(0, 0.26, 0);
  return merged([paint(trunk, TRUNK), paint(crown, '#ffffff')]);
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  for (const p of parts) p.dispose();
  if (!geo) throw new Error('tree geometry merge failed');
  return geo;
}

interface Look {
  /** Tree attempts per cell (some land in rivers or near markers and are skipped). */
  count: number;
  /** Share of conifers. */
  conifer: number;
  /** Size multiplier. */
  size: number;
  /** HSL ranges of the crown color. */
  hue: [number, number];
  sat: number;
  light: [number, number];
}

const FOREST: Look = {
  count: 16,
  conifer: 0.55,
  size: 1.15,
  hue: [0.25, 0.36],
  sat: 0.45,
  light: [0.1, 0.18],
};
const GROVE: Look = {
  count: 18,
  conifer: 0.15,
  size: 1.15,
  hue: [0.2, 0.28],
  sat: 0.6,
  light: [0.24, 0.34],
};
const SWAMP: Look = {
  count: 4,
  conifer: 0.2,
  size: 0.85,
  hue: [0.17, 0.25],
  sat: 0.35,
  light: [0.15, 0.21],
};

function lookOf(tile: Tile): Look | null {
  if (tile.feature === 'fertileGrove') return GROVE;
  if (tile.terrain === 'forest') return FOREST;
  if (tile.terrain === 'swamp') return SWAMP;
  return null;
}

interface Tree {
  matrix: Matrix4;
  color: Color;
  conifer: boolean;
}

function buildTrees(surface: PlanetSurface, map: PlanetMap, cities: readonly City[]): Tree[] {
  const built = cityCells(cities);
  const scale = modelScale(surface.cellSpacing);
  // Trees keep this far (unit sphere) from a feature marker.
  const clear = (0.32 * surface.cellSpacing) / surface.radius;
  const trees: Tree[] = [];
  for (const tile of map.tiles) {
    const look = lookOf(tile);
    if (!look || hasBuilding(tile, built) || tile.nest) continue;
    const marker =
      tile.feature && tile.feature !== 'fertileGrove'
        ? featureSpotDir(surface, tile, false)
        : undefined;
    for (let i = 0; i < look.count; i++) {
      const h = (salt: number) => hash01(tile.cell, i, salt);
      const dir = cellPoint(surface, tile.cell, 0.12 + 0.82 * Math.sqrt(h(1)), h(2));
      if (marker) {
        const dx = dir[0] - marker[0];
        const dy = dir[1] - marker[1];
        const dz = dir[2] - marker[2];
        if (dx * dx + dy * dy + dz * dz < clear * clear) continue;
      }
      const spot = groundSpot(surface, dir, tile.cell);
      if (spot.river || spot.height < 0.01 * WORLD_SCALE) continue;
      const size = scale * look.size * (0.75 + 0.55 * h(3));
      const color = new Color().setHSL(
        look.hue[0] + (look.hue[1] - look.hue[0]) * h(4),
        look.sat,
        look.light[0] + (look.light[1] - look.light[0]) * h(5),
      );
      trees.push({
        matrix: standMatrix(
          new Matrix4(),
          surface,
          spot,
          h(6) * Math.PI * 2,
          size,
          size * (0.85 + 0.35 * h(7)),
          0.02 * scale,
        ),
        color,
        conifer: h(8) < look.conifer,
      });
    }
  }
  return trees;
}

function toMesh(trees: Tree[], geometry: BufferGeometry, material: MeshStandardMaterial) {
  const mesh = new InstancedMesh(geometry, material, Math.max(1, trees.length));
  mesh.count = trees.length;
  trees.forEach((t, i) => {
    mesh.setMatrixAt(i, t.matrix);
    mesh.setColorAt(i, t.color);
  });
  return decorMesh(mesh);
}

interface Props {
  surface: PlanetSurface;
  map: PlanetMap;
  cities: City[];
}

export function Forests({ surface, map, cities }: Props) {
  const geometries = useMemo(
    () => ({ conifer: coniferGeometry(), broad: broadleafGeometry() }),
    [],
  );
  const material = useMemo(
    () => new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 }),
    [],
  );
  useEffect(
    () => () => {
      geometries.conifer.dispose();
      geometries.broad.dispose();
      material.dispose();
    },
    [geometries, material],
  );

  const signature = useMemo(() => decorSignature(map, cities), [map, cities]);
  const meshes = useMemo(
    () => {
      const trees = buildTrees(surface, map, cities);
      return [
        toMesh(
          trees.filter((t) => t.conifer),
          geometries.conifer,
          material,
        ),
        toMesh(
          trees.filter((t) => !t.conifer),
          geometries.broad,
          material,
        ),
      ];
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild only when the tiles change
    [surface, signature, geometries, material],
  );
  useEffect(() => () => meshes.forEach((m) => m.dispose()), [meshes]);

  return (
    <group>
      {meshes.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </group>
  );
}
