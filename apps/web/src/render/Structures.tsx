import { BALANCE } from '@firstfall/sim/data/balance';
import { districtLevel, districtSlots, districtUpgrades } from '@firstfall/sim/queries';
import { Quaternion, Vector3 } from 'three';
import type { City, PlanetMap, Tile } from '@firstfall/sim/types';
import type { DistrictView } from '../store/gameStore';
import { cellAnchor } from './planet/geometry';
import { modelScale, slotOffset } from './planet/placement';
import { hash01 } from './planet/scatter';
import { buildingModel } from './models/buildings';
import { districtModel } from './models/districts';
import { gapAngles } from './models/kit';
import { DEFAULT_PALETTE, type ModelPalette } from './models/palette';
import { upgradeModel } from './models/upgrades';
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

/** A district plate with its buildings; empty slots show as pads while the district is open. */
function DistrictBody({
  tile,
  open,
  slot,
  yaw,
}: {
  tile: Tile;
  open: boolean;
  slot: number | null;
  yaw: number;
}) {
  if (!tile.district) return null;
  const slots = districtSlots(tile);
  const level = districtLevel(tile);
  const gaps = gapAngles(slots.length);
  return (
    <group rotation={[0, yaw, 0]}>
      <Model
        spec={districtModel(tile.district, slots.length, level, PALETTE)}
        seed={hash01(tile.cell, 0, 71)}
      />
      {districtUpgrades(tile).map(
        (u, i) =>
          u && (
            <Model
              key={`u${i}`}
              spec={upgradeModel(u, gaps[i % gaps.length]!, PALETTE)}
              seed={hash01(tile.cell, i + 20, 71)}
            />
          ),
      )}
      {slots.map((b, i) => {
        const at = slotOffset(i, slots.length);
        return (
          <group key={i} position={at}>
            {b ? (
              // Buildings face the district's center (their model front is +z).
              <group rotation={[0, Math.atan2(-at[0], -at[2]), 0]}>
                <Model
                  spec={buildingModel(b, level, PALETTE)}
                  seed={hash01(tile.cell, i + 1, 71)}
                />
              </group>
            ) : (
              open && (
                <mesh position={[0, 0.01, 0]} raycast={noRaycast}>
                  <cylinderGeometry args={[0.2, 0.2, 0.02, 6]} />
                  <meshBasicMaterial
                    color={slot === i ? '#facc15' : '#ffffff'}
                    transparent
                    opacity={slot === i ? 0.9 : 0.45}
                  />
                </mesh>
              )
            )}
            {open && b && slot === i && (
              <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast}>
                <ringGeometry args={[0.2, 0.25, 24]} />
                <meshBasicMaterial color="#facc15" />
              </mesh>
            )}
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
  districtView: DistrictView;
}

export function Structures({ surface, map, cities, districtView }: Props) {
  const scale = modelScale(surface.cellSpacing);
  return (
    <group>
      <ModelClock />
      {map.tiles.map((t) => {
        const isCity = cities.some((c) => c.pos === t.cell);
        if (!isCity && !t.district && !t.nest) return null;
        const { position, quaternion } = cellAnchor(surface, t.cell);
        let body: React.ReactNode = null;
        if (isCity) {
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
          const open = districtView?.at === t.cell;
          body = (
            <DistrictBody
              tile={t}
              open={open}
              slot={open ? districtView.slot : null}
              yaw={northYaw(position, quaternion)}
            />
          );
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
