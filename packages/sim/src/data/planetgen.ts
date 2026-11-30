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

  /**
   * Sub-cell sampling: the continuous field is sampled at the cell center plus one point part-way
   * towards every corner and every edge midpoint (13 samples per hexagon, 11 per pentagon), all
   * equally weighted. Each sample is classified on its own and the results are merged per cell.
   */
  subcell: {
    /** How far towards a corner / edge midpoint the outer samples sit (0 = center, 1 = on it). */
    reach: 0.6,
    /** A cell is water when at least this share of its samples is below sea level. */
    waterCover: 0.5,
    /** Mountains when at least this share of the cell's land is mountain. */
    mountainCover: 0.5,
    /** Hills when at least this share of the land is upland (hill or mountain)... */
    hillCover: 0.5,
    /** ...or at least this share is mountain (a range flank: mountain mixed with lowland). */
    mixedMountainCover: 0.2,
    /** Foothills: a lowland cell next to mountains with this share of near-hill ground. */
    foothillCover: 0.5,
  },

  /**
   * Rivers are traced on a finer internal geodesic lattice (never stored): priority-flood
   * drainage over the continuous surface height, rain-weighted flow accumulation, then the
   * highest-flow nodes become river polylines that are smoothed and given gentle meanders.
   */
  rivers: {
    /** Frequency of the internal lattice; a multiple of gridFrequency keeps it aligned. */
    latticeFrequency: 48,
    /** Share of land lattice nodes that carry a river (picked by accumulated flow). */
    share: 0.05,
    /** Headwaters: rivers extend upstream while the flow stays above this share of the cut-off. */
    headwaterFlow: 0.35,
    /** Max lattice steps a river extends upstream as headwater. */
    headwaterSteps: 6,
    /** River systems with fewer lattice nodes, or a source lower than this height, are dropped. */
    minNodes: 8,
    minSourceHeight: 0.12,
    /** Rain grows with height (orographic rain): rain *= 1 + orographic * height. */
    orographic: 2,
    /** Smoothing passes of a [1/4, 1/2, 1/4] filter over the polyline. */
    smoothing: 2,
    /** Meander amplitude in lattice spacings, and meander noise frequency. */
    meander: 0.35,
    meanderFrequency: 9,
  },
  /** Water bodies of at most this many cells are lakes (shallow water), larger ones are seas. */
  maxLakeSize: 6,

  /** Fraction of all cells that must be reachable over land from the start. */
  minStartReach: 0.15,
  /** The start stays away from the poles: |latitude| below this (unit-sphere y). */
  maxStartLatitude: 0.6,
} as const;
