import { HEX_SIZE, hexToWorld } from './layout';
import type { HexCoord } from '@firstfall/sim/hex';

interface Props {
  at: HexCoord;
  y: number;
  color: string;
  opacity?: number;
  /** Ring outline instead of a filled hex. */
  ring?: boolean;
}

/** Flat hex marker drawn just above a tile's top surface. Pointer events pass through. */
export function HexHighlight({ at, y, color, opacity = 0.45, ring = false }: Props) {
  const [x, z] = hexToWorld(at);
  return (
    <mesh
      position={[x, y + 0.02, z]}
      rotation={[-Math.PI / 2, 0, Math.PI / 6]}
      raycast={() => null}
    >
      {ring ? (
        <ringGeometry args={[HEX_SIZE * 0.78, HEX_SIZE * 0.94, 6]} />
      ) : (
        <circleGeometry args={[HEX_SIZE * 0.9, 6]} />
      )}
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
    </mesh>
  );
}
