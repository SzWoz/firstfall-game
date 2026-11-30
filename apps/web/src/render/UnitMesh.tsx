import { UNITS } from '@firstfall/sim/data/units';
import type { Unit } from '@firstfall/sim/types';
import { CLICK_DRAG_TOLERANCE, hexToWorld } from './layout';

interface Props {
  unit: Unit;
  baseY: number;
  selected: boolean;
  onClick: () => void;
}

export function UnitMesh({ unit, baseY, selected, onClick }: Props) {
  const def = UNITS[unit.type];
  const [x, z] = hexToWorld(unit.pos);
  const hpFrac = Math.max(0, unit.hp / def.maxHp);
  const exhausted = unit.owner === 'player' && unit.movesLeft === 0 && unit.hasAttacked;
  return (
    <group
      position={[x, baseY, z]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta <= CLICK_DRAG_TOLERANCE) onClick();
      }}
    >
      {unit.owner === 'player' ? (
        <mesh position={[0, 0.45, 0]} castShadow>
          <capsuleGeometry args={[0.22, 0.4, 4, 8]} />
          <meshStandardMaterial
            color={exhausted ? '#64748b' : def.color}
            emissive={selected ? '#1d4ed8' : '#000'}
          />
        </mesh>
      ) : (
        <mesh position={[0, 0.3, 0]} rotation={[Math.PI, 0, 0]} castShadow>
          <coneGeometry args={[0.32, 0.6, 5]} />
          <meshStandardMaterial
            color={def.color}
            emissive={selected ? '#701a75' : '#000'}
            flatShading
          />
        </mesh>
      )}
      {/* HP bar */}
      <group position={[0, 1.05, 0]}>
        <mesh>
          <boxGeometry args={[0.7, 0.08, 0.08]} />
          <meshBasicMaterial color="#1f2937" />
        </mesh>
        <mesh position={[-0.35 + 0.35 * hpFrac, 0, 0.01]} scale={[hpFrac, 1, 1]}>
          <boxGeometry args={[0.7, 0.09, 0.09]} />
          <meshBasicMaterial
            color={hpFrac > 0.5 ? '#22c55e' : hpFrac > 0.25 ? '#eab308' : '#ef4444'}
          />
        </mesh>
      </group>
    </group>
  );
}
