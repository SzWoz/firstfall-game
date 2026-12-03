import { Billboard } from '@react-three/drei';

/**
 * Flat health bar that always faces the camera and draws over the scene. Both planes are
 * transparent so renderOrder (not the opaque/transparent pass split) puts the fill on top.
 */
export function HpBar({
  frac,
  y,
  width,
  height,
}: {
  frac: number;
  y: number;
  width: number;
  height: number;
}) {
  const f = Math.max(0, Math.min(1, frac));
  const pad = height * 0.25;
  const color = f > 0.5 ? '#22c55e' : f > 0.25 ? '#eab308' : '#ef4444';
  return (
    <Billboard position={[0, y, 0]}>
      <mesh renderOrder={10}>
        <planeGeometry args={[width + pad * 2, height + pad * 2]} />
        <meshBasicMaterial
          color="#0b1220"
          transparent
          opacity={0.85}
          depthTest={false}
          toneMapped={false}
        />
      </mesh>
      <mesh
        position={[(-width + width * f) / 2, 0, 0]}
        scale={[Math.max(f, 1e-4), 1, 1]}
        renderOrder={11}
      >
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial color={color} transparent depthTest={false} toneMapped={false} />
      </mesh>
    </Billboard>
  );
}
