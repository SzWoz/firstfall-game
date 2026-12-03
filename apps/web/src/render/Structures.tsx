import { BALANCE } from '@firstfall/sim/data/balance';
import { cityCells, cityLevel, districtBuildings, districtLevel } from '@firstfall/sim/queries';
import { Quaternion, Vector3 } from 'three';
import type { BuildingId, City, PlanetMap, Tile } from '@firstfall/sim/types';
import { cellAnchor } from './planet/geometry';
import { modelScale, slotOffset } from './planet/placement';
import { hash01 } from './planet/scatter';
import { buildingModel } from './models/buildings';
import { districtModel } from './models/districts';
import { gapAngles } from './models/kit';
import { DEFAULT_PALETTE, type ModelPalette } from './models/palette';
import { isUpgradeModel, upgradeModel } from './models/upgrades';
import { Model, ModelClock } from './models/Model';
import type { PlanetSurface } from './planet/surface';

const noRaycast = () => null;

/** The colors the player's structures are painted in (one place; later from the faction). */
const PALETTE: ModelPalette = DEFAULT_PALETTE;

const tmpNorth = new Vector3();
const tmpInv = new Quaternion();

/**
 * Rotation about the anchor's local up that turns local -z towards the planet's north, so the
 * slots on the plate are laid out like the slot map in the district panel (north up).
 */
function northYaw(position: Vector3, quaternion: Quaternion): number {
  const up = position.clone().normalize();
  tmpNorth.set(0, 1, 0).addScaledVector(up, -up.y);
  if (tmpNorth.lengthSq() < 1e-8) return 0;
  tmpNorth.normalize().applyQuaternion(tmpInv.copy(quaternion).invert());
  return Math.atan2(-tmpNorth.x, -tmpNorth.z);
}

/** Spots for buildings on the interim plate (the lot-based layout replaces it). */
const SPOTS = 3;

/**
 * A district plate with its buildings: production buildings on the plate's spots in build
 * order, walls, turrets and boosts around the plate (upgrades.ts). Interim look until the
 * district model rework (docs/city-rework.md).
 */
function DistrictBody({ tile, yaw }: { tile: Tile; yaw: number }) {
  if (!tile.district) return null;
  const level = districtLevel(tile);
  const buildings = districtBuildings(tile);
  const onSpots = buildings.filter((b) => !isUpgradeModel(b)).slice(0, SPOTS);
  const around = buildings.filter(isUpgradeModel);
  const gaps = gapAngles(SPOTS);
  return (
    <group rotation={[0, yaw, 0]}>
      <Model
        spec={districtModel(tile.district, SPOTS, level, PALETTE)}
        seed={hash01(tile.cell, 0, 71)}
      />
      {around.map((u, i) => (
        <Model
          key={u}
          spec={upgradeModel(u, gaps[i % gaps.length]!, PALETTE)}
          seed={hash01(tile.cell, i + 20, 71)}
        />
      ))}
      {onSpots.map((b, i) => {
        const at = slotOffset(i, SPOTS);
        return (
          <group key={b} position={at}>
            {/* Buildings face the district's center (their model front is +z). */}
            <group rotation={[0, Math.atan2(-at[0], -at[2]), 0]}>
              <Model spec={buildingModel(b, level, PALETTE)} seed={hash01(tile.cell, i + 1, 71)} />
            </group>
          </group>
        );
      })}
    </group>
  );
}

/** City centers, districts and alien nests standing on the globe. Clicks fall through. */
interface Props {
  surface: PlanetSurface;
  /** Current map (districts and nests change during play; the surface only on terrain edits). */
  map: PlanetMap;
  cities: City[];
}

/**
 * Interim city look until the lot-based city model (docs/city-rework.md): the center keeps its
 * marker; each city building stands on one of the 6 surrounding city cells, in build order.
 */
function cityBuildingsAt(
  map: PlanetMap,
  cities: City[],
): Map<number, { b: BuildingId; tier: number }> {
  const out = new Map<number, { b: BuildingId; tier: number }>();
  for (const c of cities) {
    const ring = cityCells(map, c).slice(1);
    const tier = Math.min(3, cityLevel(c));
    c.buildings.forEach((b, i) => {
      const cell = ring[i % ring.length];
      if (cell !== undefined && !out.has(cell)) out.set(cell, { b, tier });
    });
  }
  return out;
}

export function Structures({ surface, map, cities }: Props) {
  const scale = modelScale(surface.cellSpacing);
  const cityBuildings = cityBuildingsAt(map, cities);
  return (
    <group>
      <ModelClock />
      {map.tiles.map((t) => {
        const isCity = cities.some((c) => c.pos === t.cell);
        const cityBuilding = cityBuildings.get(t.cell);
        if (!isCity && !t.district && !t.nest && !cityBuilding) return null;
        const { position, quaternion } = cellAnchor(surface, t.cell);
        let body: React.ReactNode = null;
        if (cityBuilding) {
          body = (
            <group scale={2.2}>
              <Model
                spec={buildingModel(cityBuilding.b, cityBuilding.tier, PALETTE)}
                seed={hash01(t.cell, 3, 71)}
              />
            </group>
          );
        } else if (isCity) {
          body = (
            <>
              <mesh position={[0, 0.5, 0]} raycast={noRaycast}>
                <cylinderGeometry args={[0.5, 0.65, 1, 6]} />
                <meshStandardMaterial color="#f1f5f9" flatShading />
              </mesh>
              <mesh position={[0, 1.15, 0]} raycast={noRaycast}>
                <coneGeometry args={[0.3, 0.4, 6]} />
                <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={0.6} />
              </mesh>
            </>
          );
        } else if (t.district) {
          body = <DistrictBody tile={t} yaw={northYaw(position, quaternion)} />;
        } else if (t.nest) {
          const s = 0.35 + 0.35 * (t.nest.hp / BALANCE.nestMaxHp);
          body = (
            <mesh position={[0, s * 0.6, 0]} scale={s} raycast={noRaycast}>
              <dodecahedronGeometry args={[1, 0]} />
              <meshStandardMaterial
                color="#9d174d"
                emissive="#701a75"
                emissiveIntensity={0.7}
                flatShading
              />
            </mesh>
          );
        }
        return (
          <group key={t.cell} position={position} quaternion={quaternion} scale={scale}>
            {body}
          </group>
        );
      })}
    </group>
  );
}
