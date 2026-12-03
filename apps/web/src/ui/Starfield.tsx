import { useEffect, useRef } from 'react';

interface Star {
  x: number;
  y: number;
  z: number; // depth 0..1: size, brightness and drift speed
  phase: number;
  hue: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

/**
 * A full-screen canvas of slowly drifting, twinkling stars with the odd meteor: the backdrop of
 * the intro and the main menu. Purely decorative (UI randomness, never fed to the sim).
 */
export function Starfield({ density = 1 }: { density?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let w = 0;
    let h = 0;
    let stars: Star[] = [];
    const meteors: Meteor[] = [];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(((w * h) / 2600) * density);
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        z: Math.random() ** 2.2,
        phase: Math.random() * Math.PI * 2,
        hue: Math.random() < 0.15 ? 35 : Math.random() < 0.3 ? 200 : 220,
      }));
    };
    resize();
    window.addEventListener('resize', resize);

    let raf = 0;
    let last = performance.now();
    let nextMeteor = 2500;
    const frame = (now: number) => {
      const dt = Math.min(now - last, 50);
      last = now;
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        s.x -= dt * 0.004 * (0.2 + s.z);
        if (s.x < -2) s.x = w + 2;
        const tw = 0.65 + 0.35 * Math.sin(now * 0.0015 * (0.4 + s.z) + s.phase);
        const r = 0.35 + s.z * 1.3;
        ctx.globalAlpha = (0.25 + 0.75 * s.z) * tw;
        ctx.fillStyle = `hsl(${s.hue} 80% ${s.hue === 35 ? 80 : 88}%)`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      nextMeteor -= dt;
      if (nextMeteor <= 0) {
        nextMeteor = 4000 + Math.random() * 7000;
        meteors.push({
          x: w * (0.3 + Math.random() * 0.7),
          y: -10,
          vx: -(0.25 + Math.random() * 0.2),
          vy: 0.3 + Math.random() * 0.2,
          life: 1,
        });
      }
      for (let i = meteors.length - 1; i >= 0; i--) {
        const m = meteors[i] as Meteor;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.life -= dt / 1600;
        if (m.life <= 0) {
          meteors.splice(i, 1);
          continue;
        }
        const tail = 90;
        const len = Math.hypot(m.vx, m.vy);
        const g = ctx.createLinearGradient(
          m.x,
          m.y,
          m.x - (m.vx / len) * tail,
          m.y - (m.vy / len) * tail,
        );
        g.addColorStop(0, 'rgba(255,240,200,0.9)');
        g.addColorStop(1, 'rgba(255,200,120,0)');
        ctx.globalAlpha = m.life;
        ctx.strokeStyle = g;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(m.x - (m.vx / len) * tail, m.y - (m.vy / len) * tail);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [density]);

  return <canvas ref={ref} className="starfield" />;
}
