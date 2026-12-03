import { Canvas } from '@react-three/fiber';
import { useCallback, useEffect, useState } from 'react';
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
  // The opening plays on every page load: 'playing' (menu hidden underneath), 'leaving' (the
  // menu makes its entrance while the emblem flies into place), then 'done'.
  const [intro, setIntro] = useState<'playing' | 'leaving' | 'done'>(() =>
    shouldPlayIntro() ? 'playing' : 'done',
  );
  const onIntroLeave = useCallback(() => setIntro('leaving'), []);
  const onIntroDone = useCallback(() => setIntro('done'), []);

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
        <MainMenu revealed={intro !== 'playing'} handoff={intro !== 'done'} />
        {intro !== 'done' && <Intro onLeave={onIntroLeave} onDone={onIntroDone} />}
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
