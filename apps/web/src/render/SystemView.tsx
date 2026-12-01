import { OrbitControls, PerspectiveCamera, Stars } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, useState } from 'react';
import type { Group } from 'three';
import type { Planet } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { ShaderWarmup } from './ShaderWarmup';
import { TextSprite } from './TextSprite';

/** Visual-only drift so the system feels alive between turns. Positions are anchored to the turn. */
const VISUAL_DRIFT = 0.03;

function PlanetBody({
  planet,
  turn,
  onSelect,
}: {
  planet: Planet;
  turn: number;
  onSelect: () => void;
}) {
  const ref = useRef<Group>(null);
  const [hovered, setHovered] = useState(false);
  useFrame(({ clock }) => {
    const angle = planet.orbitPhase + planet.orbitSpeed * (turn + clock.elapsedTime * VISUAL_DRIFT);
    ref.current?.position.set(
      Math.cos(angle) * planet.orbitRadius,
      0,
      Math.sin(angle) * planet.orbitRadius,
    );
  });
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <ringGeometry args={[planet.orbitRadius - 0.03, planet.orbitRadius + 0.03, 128]} />
        <meshBasicMaterial color={planet.playable ? '#4ade80' : '#334155'} />
      </mesh>
      <group ref={ref}>
        <mesh
          onClick={(e) => {
            e.stopPropagation();
            onSelect();
          }}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            setHovered(false);
            document.body.style.cursor = '';
          }}
          scale={hovered ? 1.15 : 1}
        >
          <sphereGeometry args={[planet.radius, 32, 16]} />
          <meshStandardMaterial color={planet.color} />
        </mesh>
        <TextSprite
          text={planet.playable ? `${planet.name} — colony` : planet.name}
          color={planet.playable ? '#86efac' : '#cbd5e1'}
          bold={planet.playable}
          position={[0, planet.radius + 0.8, 0]}
          height={1}
        />
      </group>
    </>
  );
}

export function SystemView() {
  const game = useGameStore((s) => s.game);
  const openPlanet = useGameStore((s) => s.openPlanet);
  if (!game) return null;
  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 32, 38]} fov={50} />
      <ShaderWarmup view="system" />
      <color attach="background" args={['#02030a']} />
      <Stars radius={150} depth={60} count={3000} factor={4} fade />
      <ambientLight intensity={0.15} />
      <pointLight position={[0, 0, 0]} intensity={3} decay={0} />
      <mesh raycast={() => null}>
        <sphereGeometry args={[2.5, 32, 16]} />
        <meshBasicMaterial color={game.system.starColor} />
      </mesh>
      {game.system.planets.map((p) => (
        <PlanetBody key={p.id} planet={p} turn={game.turn} onSelect={() => openPlanet(p.id)} />
      ))}
      <OrbitControls
        makeDefault
        enablePan={false}
        minDistance={10}
        maxDistance={90}
        maxPolarAngle={Math.PI / 2.1}
      />
    </>
  );
}
