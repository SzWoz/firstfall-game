/**
 * Tuning knobs of the planet generator (sim/mapgen.ts). Shares are fractions of cells; the
 * generator turns them into percentile thresholds, so every seed gets a similar mix.
 * Changing anything here changes generated maps: bump SIM_VERSION.
 */
export const PLANETGEN = {
  /** Geodesic grid subdivision: 10 * f^2 + 2 cells (16 -> 2562). */
  gridFrequency: 16,

  /** Share of cells below sea level. */
  waterShare: 0.55,
  /** Continents: one large main landmass, a few secondary ones and small islands. */
  continents: {
    main: { count: 1, radius: [0.75, 0.95] },
    secondary: { count: [1, 3], radius: [0.35, 0.6] },
    islands: { count: [3, 6], radius: [0.1, 0.2] },
  },
  /** How much the continent mask vs. free noise shapes elevation. */
  continentWeight: 0.6,
  /** Domain warp strength, makes coastlines ragged. */
  warp: 0.3,

  /** Shares of land cells that become mountains and hills. */
  mountainShare: 0.08,
  hillShare: 0.15,
  /** Ridged-noise frequency: lower = longer mountain ranges. */
  ridgeFrequency: 1.6,
  ridgeOctaves: 2,
  /** How much ridge crests (vs. plain altitude) decide where mountains go; higher = thinner ranges. */
  ridgeWeight: 0.85,
  /** Exponent on the ridge value; higher = narrower crests. */
  ridgeSharpness: 1,

  /** Shares of lowland that become forest, swamp and desert. */
  forestShare: 0.36,
  swampShare: 0.08,
  desertShare: 0.08,

  /** Temperature below which land is polar snow; below which mountain peaks are snowy. */
  polarTemp: 0.12,
  snowPeakTemp: 0.45,

  /** Share of land cells that carry rivers (picked by drainage area). */
  riverShare: 0.035,
  /** Water bodies of at most this many cells are lakes (shallow water), larger ones are seas. */
  maxLakeSize: 6,

  /** Fraction of all cells that must be reachable over land from the start. */
  minStartReach: 0.15,
  /** The start stays away from the poles: |latitude| below this (unit-sphere y). */
  maxStartLatitude: 0.6,
} as const;
