import { UNITS } from '@firstfall/sim/data/units';
import type { Unit } from '@firstfall/sim/types';
import { CLICK_DRAG_TOLERANCE } from './input';
import type { Anchor } from './planet/geometry';

interface Props {
  unit: Unit;
  /** Standing point on the globe (upright along the surface normal). */
  anchor: Anchor;
  scale: number;
  /** Height of the structure the unit stands on, in model units. */
  baseY: number;
  selected: boolean;
  onClick: () => void;
  /** Place within the tile (model units) and size, for units standing in an army. */
  offset?: [number, number];
  size?: number;
  /** Fighting in a tactical battle (drawn with a red ring). */
  engaged?: boolean;
}

export function UnitMesh({
  unit,
  anchor,
  scale,
  baseY,
  selected,
  onClick,
  offset = [0, 0],
  size = 1,
  engaged = false,
}: Props) {
  const def = UNITS[unit.type];
  const hpFrac = Math.max(0, unit.hp / def.maxHp);
  const exhausted = unit.owner === 'player' && unit.movesLeft === 0 && unit.hasAttacked;
  return (
    <group position={anchor.position} quaternion={anchor.quaternion} scale={scale}>
      <group
        position={[offset[0], baseY, offset[1]]}
        scale={size}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta <= CLICK_DRAG_TOLERANCE) onClick();
        }}
      >
        {unit.owner === 'player' ? (
          <mesh position={[0, 0.45, 0]}>
            <capsuleGeometry args={[0.22, 0.4, 4, 8]} />
            <meshStandardMaterial
              color={exhausted ? '#64748b' : def.color}
              emissive={selected ? '#1d4ed8' : '#000'}
            />
          </mesh>
        ) : (
          <mesh position={[0, 0.3, 0]} rotation={[Math.PI, 0, 0]}>
            <coneGeometry args={[0.32, 0.6, 5]} />
            <meshStandardMaterial
              color={def.color}
              emissive={selected ? '#701a75' : '#000'}
              flatShading
            />
          </mesh>
        )}
        {engaged && (
          <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.3, 0.4, 16]} />
            <meshBasicMaterial color="#ef4444" />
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
    </group>
  );
}
