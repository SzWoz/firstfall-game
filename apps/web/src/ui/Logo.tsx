import { useId } from 'react';

const HEX_OUTER = hex(60, 60, 54);
const HEX_INNER = hex(60, 60, 46);

/** Pointy-top hexagon of radius r around (cx, cy), as an SVG points list. */
function hex(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 3) * k - Math.PI / 2;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

/**
 * The Firstfall emblem: a hex frame (the map grid) around a planet's horizon with the first
 * lander streaking down onto it. With `animated` every part plays its entrance (the intro and
 * the main menu); the classes are animated in menu.css.
 */
export function Emblem({ size = 120, animated = false }: { size?: number; animated?: boolean }) {
  const uid = useId().replace(/:/g, '');
  const id = (n: string) => `${uid}-${n}`;
  return (
    <svg
      className={`emblem ${animated ? 'animated' : ''}`}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      aria-hidden
    >
      <defs>
        <linearGradient id={id('frame')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6d58e" />
          <stop offset="0.5" stopColor="#c99a4a" />
          <stop offset="1" stopColor="#7a5a26" />
        </linearGradient>
        <radialGradient id={id('planet')} cx="0.5" cy="0.15" r="0.75">
          <stop offset="0" stopColor="#3aa7c7" />
          <stop offset="0.35" stopColor="#14506b" />
          <stop offset="1" stopColor="#061826" />
        </radialGradient>
        <linearGradient id={id('streak')} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3c4" stopOpacity="0" />
          <stop offset="0.7" stopColor="#ffd27a" stopOpacity="0.8" />
          <stop offset="1" stopColor="#ffffff" />
        </linearGradient>
        <radialGradient id={id('flare')}>
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.25" stopColor="#ffe3a1" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ff9d3c" stopOpacity="0" />
        </radialGradient>
        <clipPath id={id('clip')}>
          <polygon points={HEX_INNER} />
        </clipPath>
        <filter id={id('glow')} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <polygon className="emblem-bg" points={HEX_INNER} fill="#050b16" />
      <g clipPath={`url(#${id('clip')})`}>
        <g className="emblem-stars" fill="#cfe8ff">
          <circle cx="38" cy="30" r="0.8" />
          <circle cx="50" cy="44" r="0.6" />
          <circle cx="78" cy="38" r="0.7" />
          <circle cx="30" cy="52" r="0.6" />
          <circle cx="86" cy="56" r="0.5" />
          <circle cx="62" cy="24" r="0.5" />
        </g>
        <ellipse
          className="emblem-orbit"
          cx="60"
          cy="74"
          rx="52"
          ry="13"
          fill="none"
          stroke="#5ad1e6"
          strokeOpacity="0.35"
          strokeWidth="0.8"
          transform="rotate(-14 60 74)"
        />
        <g className="emblem-planet">
          <circle cx="60" cy="152" r="80" fill={`url(#${id('planet')})`} />
          <circle
            cx="60"
            cy="152"
            r="80"
            fill="none"
            stroke="#7ee8ff"
            strokeWidth="3"
            filter={`url(#${id('glow')})`}
          />
          <circle cx="60" cy="152" r="80" fill="none" stroke="#c8f6ff" strokeWidth="0.9" />
        </g>
        <g className="emblem-streak">
          <line
            x1="98"
            y1="8"
            x2="63"
            y2="70"
            stroke={`url(#${id('streak')})`}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          <circle className="emblem-flare" cx="63" cy="70" r="9" fill={`url(#${id('flare')})`} />
        </g>
      </g>
      <polygon
        className="emblem-frame"
        points={HEX_OUTER}
        fill="none"
        stroke={`url(#${id('frame')})`}
        strokeWidth="3.2"
        pathLength={100}
      />
      <polygon
        className="emblem-frame-inner"
        points={HEX_INNER}
        fill="none"
        stroke="#c99a4a"
        strokeOpacity="0.55"
        strokeWidth="1"
        pathLength={100}
      />
    </svg>
  );
}

const WORD = 'FIRSTFALL';

/** The emblem above the letter-spaced wordmark; `animated` reveals the letters one by one. */
export function Logo({
  size = 120,
  animated = false,
  tagline,
  row = false,
  letterStart = 1.25,
}: {
  size?: number;
  animated?: boolean;
  tagline?: string;
  /** Emblem beside the wordmark instead of above it. */
  row?: boolean;
  /** When the first letter drops in (s), where an animation plays them. */
  letterStart?: number;
}) {
  const text = (
    <>
      <div className="wordmark" aria-label="Firstfall">
        {WORD.split('').map((ch, i) => (
          <span key={i} style={{ animationDelay: `${letterStart + i * 0.06}s` }}>
            {ch}
          </span>
        ))}
      </div>
      {tagline && <div className="logo-tagline">{tagline}</div>}
    </>
  );
  return (
    <div className={`logo ${animated ? 'animated' : ''} ${row ? 'logo-row' : ''}`}>
      <Emblem size={size} animated={animated} />
      {row ? <div className="logo-text">{text}</div> : text}
    </div>
  );
}
