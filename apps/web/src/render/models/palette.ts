/**
 * The colors of the player's structures. Every district, building and upgrade model paints its
 * hull, frames, faction paint and glow from a `ModelPalette`, so a faction's colors are four
 * values: change them here (or pass another palette to the models) and every model follows.
 * Function colors that mean something (plants, molten metal, water, warning beacons) stay fixed.
 */
import { Color } from 'three';

export interface ModelPalette {
  /** Main hull panels and walls. */
  primary: string;
  /** Secondary structure: frames, roofs, bases, decks. */
  secondary: string;
  /** Faction paint: stripes, markings, flags, panel accents. */
  accent: string;
  /** Faction glow: trim lights, energy, holograms. */
  glow: string;
}

/** The colony's default colors (until factions pick their own). */
export const DEFAULT_PALETTE: ModelPalette = {
  primary: '#dfe5ea',
  secondary: '#3a4452',
  accent: '#2f6fde',
  glow: '#5ee6ff',
};

/** Every tone a model paints with, derived from a palette. */
export interface Tones {
  hull: Color;
  hullShade: Color;
  frame: Color;
  frameLight: Color;
  metal: Color;
  dark: Color;
  accent: Color;
  accentDark: Color;
  glow: Color;
  /** Warm interior light seen through windows. */
  window: Color;
  // Makeshift (level 1) look: worn prefab parts, rust, tarps, crates and dirt.
  worn: Color;
  wornDark: Color;
  rust: Color;
  tarp: Color;
  crate: Color;
  dirt: Color;
}

const c = (v: string) => new Color(v);

export function tones(p: ModelPalette): Tones {
  const hull = c(p.primary);
  const frame = c(p.secondary);
  const accent = c(p.accent);
  return {
    hull,
    hullShade: hull.clone().multiplyScalar(0.8),
    frame,
    frameLight: frame.clone().lerp(hull, 0.35),
    metal: c('#8d97a3'),
    dark: c('#161b22'),
    accent,
    accentDark: accent.clone().multiplyScalar(0.6),
    glow: c(p.glow),
    window: c('#ffe2b0').lerp(c(p.glow), 0.15),
    worn: hull.clone().lerp(c('#8c8172'), 0.55),
    wornDark: hull.clone().lerp(c('#5c5448'), 0.7),
    rust: c('#8a5536'),
    tarp: accent.clone().lerp(c('#6f6c5c'), 0.65),
    crate: c('#7d6a4f'),
    dirt: c('#6b5a47'),
  };
}

/** Cache key of a palette. */
export function paletteKey(p: ModelPalette): string {
  return `${p.primary}${p.secondary}${p.accent}${p.glow}`;
}

/** What a model function gets: the palette's tones and the district level (1 = makeshift). */
export interface ModelCtx {
  t: Tones;
  tier: number;
}
