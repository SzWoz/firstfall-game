import type { ResourceType } from '@firstfall/sim/types';
import type { ReactNode } from 'react';

/** Small line icons for the HUD, drawn in a 24x24 box with `currentColor`. */
function Svg({ children, size = 18 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const RESOURCE_PATHS: Record<ResourceType, ReactNode> = {
  // A sprout in a hydroponic pod.
  food: (
    <>
      <path d="M12 21v-8" />
      <path d="M12 13c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5Z" fill="currentColor" fillOpacity={0.25} />
      <path
        d="M12 15c0-3.2-2.4-5.2-5.6-5.2 0 3.2 2.4 5.2 5.6 5.2Z"
        fill="currentColor"
        fillOpacity={0.25}
      />
      <path d="M7 21h10" />
    </>
  ),
  // A stack of prefab plates.
  materials: (
    <>
      <path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" fill="currentColor" fillOpacity={0.25} />
      <path d="m4 12 8 4.5 8-4.5" />
      <path d="m4 16.5 8 4.5 8-4.5" />
    </>
  ),
  // A charge bolt.
  energy: (
    <path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6l1.5-8Z" fill="currentColor" fillOpacity={0.25} />
  ),
  // A raw crystal lump.
  ore: (
    <>
      <path d="m4 15 3.5-8L13 4l6 4 1 7-6 5.5L7 20l-3-5Z" fill="currentColor" fillOpacity={0.2} />
      <path d="M7.5 7 11 12l2-8M11 12l3 8.5M11 12l9 3M11 12l-7 3" strokeWidth={1.2} />
    </>
  ),
  // Refined ingots.
  alloys: (
    <>
      <path d="M3 18.5 5.5 14h7L15 18.5H3Z" fill="currentColor" fillOpacity={0.25} />
      <path d="M9 18.5 11.5 14h7l2.5 4.5H9Z" fill="currentColor" fillOpacity={0.25} />
      <path d="M6 13 8.5 8.5h7L18 13H6Z" fill="currentColor" fillOpacity={0.25} />
    </>
  ),
};

export function ResourceIcon({ id, size }: { id: ResourceType; size?: number }) {
  return <Svg size={size}>{RESOURCE_PATHS[id]}</Svg>;
}

const ICONS = {
  planet: (
    <>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M3.2 15.5C1.6 17.6 2 19 4.4 19.1c3.3.2 9.5-2.1 13.4-5.4 3.9-3.3 4.6-6 1.6-6.6" />
    </>
  ),
  system: (
    <>
      <circle cx="12" cy="12" r="2.5" fill="currentColor" fillOpacity={0.4} />
      <ellipse cx="12" cy="12" rx="9.5" ry="4.5" />
      <circle cx="20.6" cy="10" r="1.4" fill="currentColor" />
    </>
  ),
  menu: (
    <>
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </>
  ),
  save: (
    <>
      <path d="M5 4h11l3 3v13H5V4Z" />
      <path d="M8 4v5h7V4M8 20v-6h8v6" />
    </>
  ),
  load: (
    <>
      <path d="M4 7h6l2 2h8v10H4V7Z" />
      <path d="M12 17v-5m-2.5 2.5L12 12l2.5 2.5" />
    </>
  ),
  cloud: <path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6.2 9.2 4.5 4.5 0 0 0 7 18Z" />,
  next: (
    <>
      <path d="m6 5 7 7-7 7" />
      <path d="m12 5 7 7-7 7" />
    </>
  ),
  swords: (
    <>
      <path d="M4 4l9.5 9.5M4 4h3.5L17 13.5M4 4v3.5L13.5 17" />
      <path d="m14 18 4-4m-2 2 4 4m0-4-4 4" />
    </>
  ),
  shield: <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8 7.5 9.5 4.3-1.5 7.5-4.9 7.5-9.5V6L12 3Z" />,
  back: (
    <>
      <path d="M10 6 4 12l6 6" />
      <path d="M4 12h16" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6 6 18" />,
  dice: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <circle cx="9" cy="9" r="1" fill="currentColor" />
      <circle cx="15" cy="15" r="1" fill="currentColor" />
      <circle cx="15" cy="9" r="1" fill="currentColor" />
      <circle cx="9" cy="15" r="1" fill="currentColor" />
    </>
  ),
  build: (
    <>
      <path d="M3 21h18M5 21V10l7-5 7 5v11" />
      <path d="M10 21v-6h4v6" />
    </>
  ),
  unit: (
    <>
      <path d="M8 9a4 4 0 0 1 8 0v2H8V9Z" />
      <path d="M8 11h8M6 21c0-4 2.7-7 6-7s6 3 6 7" />
    </>
  ),
  nest: (
    <>
      <path d="M12 3c4 3 7 6 7 10a7 7 0 0 1-14 0c0-4 3-7 7-10Z" />
      <circle cx="12" cy="13" r="2.5" fill="currentColor" fillOpacity={0.5} />
    </>
  ),
  log: (
    <>
      <path d="M6 4h12v16H6z" />
      <path d="M9 8h6M9 12h6M9 16h4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </>
  ),
  play: <path d="M7 4.5v15l12-7.5-12-7.5Z" fill="currentColor" fillOpacity={0.25} />,
  plus: <path d="M12 5v14M5 12h14" />,
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
    </>
  ),
} as const;

export type IconId = keyof typeof ICONS;

export function Icon({ id, size }: { id: IconId; size?: number }) {
  return <Svg size={size}>{ICONS[id]}</Svg>;
}
