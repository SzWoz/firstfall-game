import { Canvas } from '@react-three/fiber';
import { useEffect } from 'react';
import { PlanetView } from './render/PlanetView';
import { SystemView } from './render/SystemView';
import { useGameStore } from './store/gameStore';
import { HUD } from './ui/HUD';
import { MainMenu } from './ui/MainMenu';

export function App() {
  const view = useGameStore((s) => s.view);
  const clearSelection = useGameStore((s) => s.clearSelection);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearSelection]);

  if (view === 'menu') return <MainMenu />;

  return (
    <div className="game">
      {/* Separate Canvas per view so each gets a fresh camera. */}
      <Canvas
        key={view}
        shadows
        camera={
          view === 'planet'
            ? { position: [0, 20, 18], fov: 50 }
            : { position: [0, 32, 38], fov: 50 }
        }
        onPointerMissed={clearSelection}
      >
        {view === 'planet' ? <PlanetView /> : <SystemView />}
      </Canvas>
      <HUD />
    </div>
  );
}
