import { useMemo } from 'react';
import { Object3D } from 'three';

/** Shadow-casting sun aimed at the map center; the shadow frustum covers the whole 30x20 map. */
export function SunLight({ target }: { target: readonly [x: number, z: number] }) {
  const [tx, tz] = target;
  const targetObject = useMemo(() => new Object3D(), []);

  return (
    <>
      <primitive object={targetObject} position={[tx, 0, tz]} />
      <directionalLight
        target={targetObject}
        position={[tx + 18, 30, tz + 12]}
        intensity={2.2}
        color="#fff3e0"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.03}
        shadow-camera-left={-40}
        shadow-camera-right={40}
        shadow-camera-top={30}
        shadow-camera-bottom={-30}
        shadow-camera-near={1}
        shadow-camera-far={90}
      />
    </>
  );
}
