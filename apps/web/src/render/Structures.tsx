import { DISTRICTS } from '@firstfall/sim/data/districts';
import { BALANCE } from '@firstfall/sim/data/balance';
import type { City, PlanetMap } from '@firstfall/sim/types';
import { cellAnchor } from './planet/geometry';
import { modelScale, structureHeight } from './planet/placement';
import type { PlanetSurface } from './planet/surface';

const noRaycast = () => null;

/** City centers, districts and alien nests standing on the globe. Clicks fall through. */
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
          const h = structureHeight(t, false);
          body = (
            <mesh position={[0, h / 2, 0]} raycast={noRaycast}>
              <boxGeometry args={[0.9, h, 0.9]} />
              <meshStandardMaterial color={DISTRICTS[t.district].color} flatShading />
            </mesh>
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
