/** Squads of units just removed from the map, playing their death clip where they stood. */
import { useGameStore } from '../../store/gameStore';
import { MapPlacement } from '../UnitMesh';
import { useDyingUnits } from './dying';
import { unitSeed } from './squad';
import { MAP_SQUAD_SCALE } from './unitModels';
import { UnitSquad } from './UnitSquad';

export function DyingUnits({ planetId }: { planetId: string }) {
  const dying = useDyingUnits();
  const seed = useGameStore((s) => s.game?.seed);
  return (
    <>
      {dying
        .filter((d) => d.gameSeed === seed && d.unit.planetId === planetId)
        .map(({ unit, placement: p, facing }) => (
          <MapPlacement key={unit.id} anchor={p.anchor} scale={p.scale}>
            <group position={[p.offset[0], p.baseY, p.offset[1]]} scale={p.size}>
              <UnitSquad
                type={unit.type}
                seed={unitSeed(unit.id)}
                scale={MAP_SQUAD_SCALE}
                state="death"
                hpFrac={0}
                facing={facing}
                hitbox={false}
              />
            </group>
          </MapPlacement>
        ))}
    </>
  );
}
