import { DISTRICTS } from '@firstfall/sim/data/districts';
import { BALANCE } from '@firstfall/sim/data/balance';
import { hexEquals } from '@firstfall/sim/hex';
import type { City, PlanetMap } from '@firstfall/sim/types';
import { HEX_SIZE, hexToWorld, structureHeight, tileTop } from './layout';

/** City centers, districts and alien nests. Purely visual; clicks fall through to tiles. */
export function Structures({ map, cities }: { map: PlanetMap; cities: City[] }) {
  const noRaycast = () => null;
  return (
    <group>
      {Object.values(map.tiles).map((t) => {
        const [x, z] = hexToWorld(t.coord);
        const y = tileTop(t);
        const key = `${t.coord.q},${t.coord.r}`;
        if (cities.some((c) => hexEquals(c.pos, t.coord))) {
          return (
            <group key={key} position={[x, y, z]}>
              <mesh position={[0, 0.5, 0]} raycast={noRaycast} castShadow>
                <cylinderGeometry args={[HEX_SIZE * 0.5, HEX_SIZE * 0.65, 1, 6]} />
                <meshStandardMaterial color="#f1f5f9" flatShading />
              </mesh>
              <mesh position={[0, 1.15, 0]} raycast={noRaycast} castShadow>
                <coneGeometry args={[0.3, 0.4, 6]} />
                <meshStandardMaterial color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={0.6} />
              </mesh>
            </group>
          );
        }
        if (t.district) {
          const def = DISTRICTS[t.district];
          const h = structureHeight(t, false);
          return (
            <mesh key={key} position={[x, y + h / 2, z]} raycast={noRaycast} castShadow>
              <boxGeometry args={[HEX_SIZE * 0.9, h, HEX_SIZE * 0.9]} />
              <meshStandardMaterial color={def.color} flatShading />
            </mesh>
          );
        }
        if (t.nest) {
          const s = 0.35 + 0.35 * (t.nest.hp / BALANCE.nestMaxHp);
          return (
            <mesh key={key} position={[x, y + s * 0.6, z]} scale={s} raycast={noRaycast} castShadow>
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
        return null;
      })}
    </group>
  );
}
