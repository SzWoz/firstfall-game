import { BALANCE } from '@firstfall/sim/data/balance';
import type { City, PlanetMap } from '@firstfall/sim/types';
import { cellAnchor } from './planet/geometry';
import { modelScale } from './planet/placement';
import { hash01 } from './planet/scatter';
import { DEFAULT_PALETTE, type ModelPalette } from './models/palette';
import { Model, ModelClock } from './models/Model';
import { cityModel } from './city/cityModel';
import { districtModel } from './district/districtModel';
import { wallRings } from './walls';
import type { PlanetSurface } from './planet/surface';

const noRaycast = () => null;

/** The colors the player's structures are painted in (one place; later from the faction). */
const PALETTE: ModelPalette = DEFAULT_PALETTE;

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
      {wallRings(surface, map, cities, PALETTE).map((w) => {
        // One wall around every group of neighboring walled cells (walls.ts).
        const { position, quaternion } = cellAnchor(surface, w.anchor);
        return (
          <group key={`wall${w.anchor}`} position={position} quaternion={quaternion} scale={scale}>
            <Model spec={w.spec} seed={hash01(w.anchor, 1, 29)} />
          </group>
        );
      })}
      {map.tiles.map((t) => {
        if (!t.district && !t.nest) return null;
        const { position, quaternion } = cellAnchor(surface, t.cell);
        let body: React.ReactNode = null;
        if (t.district) {
          const city = cities.find((c) => c.id === t.ownerCityId);
          body = (
            <Model
              spec={districtModel(surface, map, t, city?.pos ?? t.cell, PALETTE)}
              seed={hash01(t.cell, 0, 71)}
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
