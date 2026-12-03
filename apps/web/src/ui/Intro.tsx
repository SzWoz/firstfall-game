import { useEffect, useRef, useState } from 'react';
import { markIntroSeen } from './introState';
import { Logo } from './Logo';
import { Starfield } from './Starfield';

/** How long the intro plays before it hands over to the menu by itself (ms). */
const INTRO_MS = 4600;
/** The handover: the emblem flies to its place in the menu while the backdrop fades (ms). */
const HANDOFF_MS = 1100;
/** How long the emblem's flight takes (ms), a little less than the handover. */
const FLIGHT_MS = 1000;

/**
 * The opening: stars, the emblem assembling (frame, planet rising, the lander streaking down
 * and flaring on the horizon), then the wordmark. Any key or click skips ahead to the handover:
 * `onLeave` lets the menu start its entrance underneath, the emblem flies onto the menu's emblem
 * (`[data-intro-target]`), and `onDone` unmounts the intro once it has landed.
 */
export function Intro({ onLeave, onDone }: { onLeave: () => void; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const emblem = useRef<HTMLDivElement>(null);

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
    onLeave();
    // Fly the emblem onto its counterpart, re-reading the target every frame so the menu's
    // entrance can't shift it out from under the landing.
    const el = emblem.current;
    const from = el?.querySelector('.emblem')?.getBoundingClientRect();
    if (el && from) {
      // Scale around the emblem's center, not the whole logo block's.
      const box = el.getBoundingClientRect();
      el.style.transformOrigin = `${from.left + from.width / 2 - box.left}px ${from.top + from.height / 2 - box.top}px`;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const to = document.querySelector('[data-intro-target] .emblem')?.getBoundingClientRect();
      if (el && from && to) {
        const t = Math.min((now - start) / FLIGHT_MS, 1);
        const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        const dx = to.left + to.width / 2 - (from.left + from.width / 2);
        const dy = to.top + to.height / 2 - (from.top + from.height / 2);
        const sc = 1 + (to.width / from.width - 1) * k;
        el.style.transform = `translate(${dx * k}px, ${dy * k}px) scale(${sc})`;
      }
      if (now - start < FLIGHT_MS) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const timer = window.setTimeout(onDone, HANDOFF_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [leaving, onLeave, onDone]);

  return (
    <div className={`intro ${leaving ? 'leaving' : ''}`}>
      <div className="intro-bg">
        <Starfield density={1.3} />
        <div className="intro-glow" />
        <div className="intro-flash" />
      </div>
      <div className="intro-center">
        <div className="intro-emblem" ref={emblem}>
          <Logo size={170} animated tagline="A lone colony on a hostile world" />
        </div>
      </div>
      <div className="intro-skip">Press any key</div>
    </div>
  );
}
