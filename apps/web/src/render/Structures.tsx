import { BALANCE } from '@firstfall/sim/data/balance';
import { districtBuildings, districtLevel } from '@firstfall/sim/queries';
import { Quaternion, Vector3 } from 'three';
import type { City, PlanetMap, Tile } from '@firstfall/sim/types';
import { cellAnchor } from './planet/geometry';
import { modelScale, slotOffset } from './planet/placement';
import { hash01 } from './planet/scatter';
import { buildingModel } from './models/buildings';
import { districtModel } from './models/districts';
import { gapAngles } from './models/kit';
import { DEFAULT_PALETTE, type ModelPalette } from './models/palette';
import { isUpgradeModel, upgradeModel } from './models/upgrades';
import { Model, ModelClock } from './models/Model';
import { cityModel } from './city/cityModel';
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

/** Cities, districts and alien nests standing on the globe. Clicks fall through. */
interface Props {
  surface: PlanetSurface;
  /** Current map (districts and nests change during play; the surface only on terrain edits). */
  map: PlanetMap;
  cities: City[];
}

export function Structures({ surface, map, cities }: Props) {
  const scale = modelScale(surface.cellSpacing);
  return (
    <group>
      <ModelClock />
      {cities.map((c) => {
        // One merged model over the city's 7 cells, in its center cell's frame.
        const { position, quaternion } = cellAnchor(surface, c.pos);
        return (
          <group key={c.id} position={position} quaternion={quaternion} scale={scale}>
            <Model spec={cityModel(surface, map, c, PALETTE)} seed={hash01(c.pos, 0, 53)} />
          </group>
        );
      })}
      {map.tiles.map((t) => {
        if (!t.district && !t.nest) return null;
        const { position, quaternion } = cellAnchor(surface, t.cell);
        let body: React.ReactNode = null;
        if (t.district) {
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
