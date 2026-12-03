import { Canvas } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { canvasDpr } from './render/AdaptiveResolution';
import { BattleView } from './render/battle/BattleView';
import { PlanetView } from './render/PlanetView';
import { SystemView } from './render/SystemView';
import { useGameStore } from './store/gameStore';
import { HUD } from './ui/HUD';
import { Intro } from './ui/Intro';
import { shouldPlayIntro } from './ui/introState';
import { MainMenu } from './ui/MainMenu';

export function App() {
  const view = useGameStore((s) => s.view);
  const clearSelection = useGameStore((s) => s.clearSelection);
  const [intro, setIntro] = useState(shouldPlayIntro);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearSelection]);

  if (view === 'menu')
    return (
      <>
        <MainMenu />
        {intro && <Intro onDone={() => setIntro(false)} />}
      </>
    );

  return (
    <div className="game">
      {/*
        One canvas (one WebGL context) for both views: switching views keeps the compiled
        shaders, textures and uploaded globe meshes. Each view brings its own camera.
      */}
      <Canvas dpr={canvasDpr()} onPointerMissed={clearSelection}>
        {view === 'planet' ? <PlanetView /> : view === 'battle' ? <BattleView /> : <SystemView />}
      </Canvas>
      <HUD />
    </div>
  );
}
