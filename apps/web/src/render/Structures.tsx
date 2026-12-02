import { BUILDINGS } from '@firstfall/sim/data/buildings';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { BALANCE } from '@firstfall/sim/data/balance';
import { districtSlots } from '@firstfall/sim/queries';
import { Quaternion, Vector3 } from 'three';
import type { BuildingId, City, PlanetMap, Tile } from '@firstfall/sim/types';
import type { DistrictView } from '../store/gameStore';
import { cellAnchor } from './planet/geometry';
import {
  DISTRICT_PLATE_HEIGHT,
  DISTRICT_PLATE_RADIUS,
  modelScale,
  slotOffset,
} from './planet/placement';
import type { PlanetSurface } from './planet/surface';

const noRaycast = () => null;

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

/** Basic geometry per building (model units); a new building won't compile without a look. */
const BUILDING_LOOK: Record<
  BuildingId,
  { shape: 'box' | 'cylinder' | 'cone'; size: number; height: number }
> = {
  housingBlock: { shape: 'box', size: 0.3, height: 0.5 },
  solarArray: { shape: 'box', size: 0.36, height: 0.06 },
  irrigation: { shape: 'cylinder', size: 0.17, height: 0.14 },
  hydroponics: { shape: 'box', size: 0.32, height: 0.22 },
  oreExtractor: { shape: 'cone', size: 0.18, height: 0.42 },
  smelter: { shape: 'cylinder', size: 0.14, height: 0.55 },
  drillYard: { shape: 'box', size: 0.36, height: 0.12 },
};

function BuildingMesh({ building }: { building: BuildingId }) {
  const look = BUILDING_LOOK[building];
  const color = BUILDINGS[building].color;
  return (
    <mesh position={[0, look.height / 2, 0]} raycast={noRaycast}>
      {look.shape === 'box' && <boxGeometry args={[look.size, look.height, look.size]} />}
      {look.shape === 'cylinder' && (
        <cylinderGeometry args={[look.size, look.size, look.height, 10]} />
      )}
      {look.shape === 'cone' && <coneGeometry args={[look.size, look.height, 6]} />}
      <meshStandardMaterial color={color} flatShading />
    </mesh>
  );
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
  return (
    <group rotation={[0, yaw, 0]}>
      <mesh position={[0, DISTRICT_PLATE_HEIGHT / 2, 0]} raycast={noRaycast}>
        <cylinderGeometry
          args={[DISTRICT_PLATE_RADIUS, DISTRICT_PLATE_RADIUS * 1.05, DISTRICT_PLATE_HEIGHT, 24]}
        />
        <meshStandardMaterial color={DISTRICTS[tile.district].color} flatShading />
      </mesh>
      {slots.map((b, i) => (
        <group key={i} position={slotOffset(i, slots.length)}>
          {b ? (
            <BuildingMesh building={b} />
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
      ))}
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
