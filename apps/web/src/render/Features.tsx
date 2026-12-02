/**
 * Resource feature markers (ore deposits, crystal fields, geothermal vents, fertile groves),
 * simple geometry in each feature's color. Every feature kind is a few instanced meshes for the
 * whole planet. A marker stands off the cell center (units stand there) and moves further out
 * when a building stands on the tile, so the player sees why the district earns its bonus.
 * Visual only; markers never take clicks.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import {
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FEATURES } from '@firstfall/sim/data/features';
import type { City, FeatureId, PlanetMap } from '@firstfall/sim/types';
import { modelScale } from './planet/placement';
import {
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
import type { PlanetSurface } from './planet/surface';

function merged(parts: BufferGeometry[]): BufferGeometry {
  const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  for (const p of parts) p.dispose();
  if (!geo) throw new Error('feature geometry merge failed');
  return geo;
}

const color = (id: FeatureId) => new Color(FEATURES[id].color);

/** A cluster of angular rocks, some of them ore-tinted (model units, base at y = 0). */
function oreGeometry(): BufferGeometry {
  const ore = color('oreDeposit');
  const rock = new Color('#6f655c');
  const veined = rock.clone().lerp(ore, 0.55);
  const rocks: [number, number, number, number, number, Color][] = [
    // radius, x, z, height squash, yaw, color
    [0.12, 0, 0, 0.8, 0.3, ore],
    [0.09, 0.15, 0.05, 0.7, 1.1, veined],
    [0.08, -0.11, 0.1, 0.9, 2.0, ore],
    [0.07, 0.03, -0.14, 0.75, 0.7, rock],
    [0.06, -0.13, -0.08, 0.8, 2.6, veined],
  ];
  return merged(
    rocks.map(([r, x, z, sq, yaw, c]) =>
      paint(
        new DodecahedronGeometry(r, 0)
          .rotateY(yaw)
          .rotateX(yaw * 0.7)
          .scale(1, sq, 1)
          .translate(x, r * sq * 0.55, z),
        c,
      ),
    ),
  );
}

/** A few tall, tilted crystal spikes. */
function crystalGeometry(): BufferGeometry {
  const spikes: [number, number, number, number, number][] = [
    // height, x, z, tilt x, tilt z
    [0.36, 0, 0, 0, 0],
    [0.26, 0.09, 0.04, 0.15, -0.45],
    [0.22, -0.08, 0.06, 0.4, 0.35],
    [0.18, 0.02, -0.1, -0.5, 0.1],
    [0.14, -0.1, -0.06, -0.2, 0.6],
  ];
  return merged(
    spikes.map(([h, x, z, tx, tz]) =>
      new OctahedronGeometry(1, 0)
        .scale(0.055 * (0.6 + h), h * 0.5, 0.055 * (0.6 + h))
        .translate(0, h * 0.4, 0)
        .rotateX(tx)
        .rotateZ(tz)
        .translate(x, 0, z),
    ),
  );
}

/** Vent: a low dark cone with an open crater. */
function ventGeometry(): BufferGeometry {
  return merged([
    paint(new CylinderGeometry(0.07, 0.24, 0.16, 8, 1, true).translate(0, 0.08, 0), '#2f2925'),
    paint(new CylinderGeometry(0.1, 0.32, 0.05, 8, 1, true).translate(0, 0.025, 0), '#3b332d'),
  ]);
}
/** The glowing crater top. */
function ventGlowGeometry(): BufferGeometry {
  return new IcosahedronGeometry(0.065, 0).scale(1, 0.45, 1).translate(0, 0.155, 0);
}
/** A soft steam plume above the crater. */
function steamGeometry(): BufferGeometry {
  return merged([
    new IcosahedronGeometry(0.07, 1).scale(1, 1.5, 1).translate(0, 0.28, 0),
    new IcosahedronGeometry(0.06, 1).scale(1, 1.4, 1).translate(0.03, 0.42, 0.01),
  ]);
}

/** Round bright bushes with fruit dots. */
function groveGeometry(): BufferGeometry {
  const leaf = color('fertileGrove');
  const deep = leaf.clone().multiplyScalar(0.7);
  const fruitA = new Color('#f43f5e');
  const fruitB = new Color('#fbbf24');
  const bushes: [number, number, number, Color][] = [
    [0.1, 0, 0, leaf],
    [0.08, 0.15, 0.06, deep],
    [0.075, -0.12, 0.09, leaf],
    [0.07, 0.04, -0.14, deep],
  ];
  const parts: BufferGeometry[] = [];
  bushes.forEach(([r, x, z, c], b) => {
    parts.push(paint(new IcosahedronGeometry(r, 1).translate(x, r * 0.85, z), c));
    for (let k = 0; k < 3; k++) {
      const a = b * 2.1 + k * 2.4;
      const up = 0.35 + 0.3 * ((k + b) % 3);
      parts.push(
        paint(
          new OctahedronGeometry(0.022, 0).translate(
            x + Math.cos(a) * r * 0.85,
            r * 0.85 + up * r,
            z + Math.sin(a) * r * 0.85,
          ),
          (k + b) % 2 ? fruitA : fruitB,
        ),
      );
    }
  });
  return merged(parts);
}

interface Part {
  geometry: BufferGeometry;
  material: Material;
}

interface Kit {
  parts: Record<FeatureId, Part[]>;
  glow: MeshStandardMaterial;
  steam: MeshBasicMaterial;
  dispose(): void;
}

function createKit(): Kit {
  const solid = new MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8 });
  const crystalColor = color('crystalField');
  const crystal = new MeshStandardMaterial({
    color: crystalColor,
    emissive: crystalColor,
    emissiveIntensity: 0.7,
    roughness: 0.15,
    metalness: 0.2,
    flatShading: true,
  });
  const glow = new MeshStandardMaterial({
    color: color('geothermalVent'),
    emissive: color('geothermalVent'),
    emissiveIntensity: 1.5,
    flatShading: true,
  });
  const steam = new MeshBasicMaterial({
    color: '#e5e7eb',
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  const parts: Record<FeatureId, Part[]> = {
    oreDeposit: [{ geometry: oreGeometry(), material: solid }],
    crystalField: [{ geometry: crystalGeometry(), material: crystal }],
    geothermalVent: [
      { geometry: ventGeometry(), material: solid },
      { geometry: ventGlowGeometry(), material: glow },
      { geometry: steamGeometry(), material: steam },
    ],
    fertileGrove: [{ geometry: groveGeometry(), material: solid }],
  };
  return {
    parts,
    glow,
    steam,
    dispose() {
      for (const list of Object.values(parts)) for (const p of list) p.geometry.dispose();
      for (const m of [solid, crystal, glow, steam]) m.dispose();
    },
  };
}

/** Vents glow and their steam breathes (time in seconds). */
function pulseVents(kit: Kit, t: number): void {
  kit.glow.emissiveIntensity = 1.3 + 0.5 * Math.sin(t * 2.3);
  kit.steam.opacity = 0.18 + 0.1 * Math.sin(t * 1.1 + 1);
}

/** Marker matrices per feature kind. */
function buildMarkers(
  surface: PlanetSurface,
  map: PlanetMap,
  cities: readonly City[],
): Map<FeatureId, Matrix4[]> {
  const built = cityCells(cities);
  const scale = modelScale(surface.cellSpacing);
  const out = new Map<FeatureId, Matrix4[]>();
  for (const tile of map.tiles) {
    if (!tile.feature) continue;
    const onBuilding = hasBuilding(tile, built);
    const dir = featureSpotDir(surface, tile, onBuilding);
    const spot = groundSpot(surface, dir, tile.cell);
    const top = surface.topRadius(dir[0], dir[1], dir[2], tile.cell) - surface.radius;
    const size = scale * (onBuilding ? 0.8 : 1) * (0.9 + 0.25 * hash01(tile.cell, 1, 7));
    const m = standMatrix(
      new Matrix4(),
      surface,
      { dir, height: Math.max(spot.height, top) },
      hash01(tile.cell, 2, 7) * Math.PI * 2,
      size,
      size,
      0.02 * scale,
    );
    const list = out.get(tile.feature);
    if (list) list.push(m);
    else out.set(tile.feature, [m]);
  }
  return out;
}

interface Props {
  surface: PlanetSurface;
  map: PlanetMap;
  cities: City[];
}

export function Features({ surface, map, cities }: Props) {
  const kit = useMemo(() => createKit(), []);
  useEffect(() => () => kit.dispose(), [kit]);

  const signature = useMemo(() => decorSignature(map, cities), [map, cities]);
  const meshes = useMemo(
    () => {
      const markers = buildMarkers(surface, map, cities);
      const list: InstancedMesh[] = [];
      for (const [id, matrices] of markers) {
        for (const part of kit.parts[id]) {
          const mesh = new InstancedMesh(part.geometry, part.material, matrices.length);
          matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
          list.push(decorMesh(mesh));
        }
      }
      return list;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild only when the tiles change
    [surface, signature, kit],
  );
  useEffect(() => () => meshes.forEach((m) => m.dispose()), [meshes]);

  // Cheap shared pulse: vents glow and steam breathes (two material uniforms per frame).
  useFrame(({ clock }) => {
    pulseVents(kit, clock.elapsedTime);
  });

  return (
    <group>
      {meshes.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </group>
  );
}
