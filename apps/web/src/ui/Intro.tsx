import { useEffect, useState } from 'react';
import { markIntroSeen } from './introState';
import { Logo } from './Logo';
import { Starfield } from './Starfield';

/** How long the intro plays before it fades into the menu by itself (ms). */
const INTRO_MS = 4600;
const FADE_MS = 700;
/**
 * The opening: stars, the emblem assembling (frame, planet rising, the lander streaking down
 * and flaring on the horizon), then the wordmark. Any key or click skips it.
 */
export function Intro({ onDone }: { onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    markIntroSeen();
    const leave = () => setLeaving(true);
    const timer = window.setTimeout(leave, INTRO_MS);
    window.addEventListener('keydown', leave);
    window.addEventListener('pointerdown', leave);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', leave);
      window.removeEventListener('pointerdown', leave);
    };
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(onDone, FADE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving, onDone]);

  return (
    <div className={`intro ${leaving ? 'leaving' : ''}`}>
      <Starfield density={1.3} />
      <div className="intro-glow" />
      <div className="intro-flash" />
      <div className="intro-center">
        <Logo size={170} animated tagline="A lone colony on a hostile world" />
      </div>
      <div className="intro-skip">Press any key</div>
    </div>
  );
}
