/**
 * Tuning knobs of the planet generator (sim/mapgen.ts). Shares are fractions of cells; the
 * generator turns them into percentile thresholds, so every seed gets a similar mix.
 * Changing anything here changes generated maps: bump SIM_VERSION.
 */
export const PLANETGEN = {
  /**
   * Body sizes as geodesic grid frequencies (10 * f^2 + 2 cells: 16 -> 2562, 28 -> 7842), picked
   * with the given weights. Cells keep their size, so a bigger body has more cells, not bigger
   * ones. Keyed by body kind so other kinds (moons) can get their own range.
   */
  sizes: {
    planet: { frequencies: [16, 20, 24, 28], weights: [3, 3, 2, 2] },
  },
  /**
   * The frequency the knobs below are tuned for (the smallest planet). On a body of frequency f
   * every noise frequency on the unit sphere is multiplied by s = f / baseFrequency (or by
   * s^continentScale for the continental-scale ones), so mountain ranges, biome patches, coasts
   * and river wiggles keep their size in cells.
   */
  baseFrequency: 16,
  /** Exponent of s for continental-scale features: continents grow a little with the planet. */
  continentScale: 0.5,
  /** Radius of a playable planet in the system view at the base frequency; grows with s. */
  systemRadius: 0.6,

  /** Share of cells below sea level. */
  waterShare: 0.55,
  /**
   * Continents: one large main landmass, a few secondary ones and small islands. Counts and
   * radii (chords on the unit sphere) are for the base frequency; on a bigger planet counts are
   * multiplied by s^countScale and radii by s^-radiusScale. Islands keep their size in cells and
   * grow in number with the area; secondary continents grow in number and (in cells) in size.
   */
  continents: {
    main: { count: 1, radius: [0.75, 0.95], countScale: 0, radiusScale: 0.5 },
    secondary: { count: [1, 3], radius: [0.35, 0.6], countScale: 1, radiusScale: 0.5 },
    islands: { count: [3, 6], radius: [0.1, 0.2], countScale: 2, radiusScale: 1 },
  },
  /** How much the continent mask vs. free noise shapes elevation. */
  continentWeight: 0.6,
  /** Domain warp strength (at the base frequency, divided by s), makes coastlines ragged. */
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
    /** Frequency of the internal lattice as a multiple of the grid frequency (keeps it aligned). */
    latticeScale: 3,
    /**
     * Drainage runs over the height plus low-frequency noise of this amplitude (height units) and
     * frequency, so flow paths curve across gentle slopes instead of running straight.
     */
    drainNoise: 0.04,
    drainNoiseFrequency: 4,
    /** Share of land lattice nodes that carry a river (picked by accumulated flow). */
    share: 0.017,
    /** Headwaters: rivers extend upstream while the flow stays above this share of the cut-off. */
    headwaterFlow: 0.25,
    /** Max lattice steps a river extends upstream as headwater. */
    headwaterSteps: 6,
    /**
     * River systems with fewer lattice nodes are dropped, and so are those whose sources all lie
     * below `minSourceHeight`, unless their discharge is at least `lowlandFlow` times the river
     * cut-off flow (the big river of a wet plain).
     */
    minNodes: 18,
    minSourceHeight: 0.12,
    lowlandFlow: 4,
    /**
     * Tributaries are kept only with at least this many lattice nodes, at least this share of the
     * flow at their confluence, and at most this many levels below a main stem (1 = only
     * tributaries of main stems).
     */
    minTributaryNodes: 5,
    tributaryFlow: 0.1,
    maxTributaryDepth: 2,
    /** Rain grows with height (orographic rain): rain *= 1 + orographic * height. */
    orographic: 2,
    /** Smoothing passes of a [1/4, 1/2, 1/4] filter over the polyline. */
    smoothing: 2,
    /** Large-scale wandering: a smooth warp of the course, amplitude in lattice spacings. */
    warp: 1.6,
    warpFrequency: 6,
    /**
     * Meanders: wavelength in lattice spacings from the smallest to the widest river, amplitude as
     * a share of the wavelength, its variation along the course (noise), phase-speed jitter and
     * the frequency of the phase noise (amplitude noise runs at half of it).
     */
    meanderWavelength: [4.5, 10],
    meanderAmplitude: 0.16,
    meanderVariation: 0.9,
    meanderJitter: 0.5,
    meanderNoiseFrequency: 6,
    /** Polyline points per meander wavelength. */
    pointsPerWave: 7,
    /** Meander amplitude limits: times the bend radius, and times the distance to other rivers. */
    maxBend: 0.45,
    clearance: 0.35,
  },
  /** Water bodies of at most this many cells are lakes (shallow water), larger ones are seas. */
  maxLakeSize: 6,

  /**
   * Weights of nest levels 1, 2, 3 at map generation (data/fauna.ts). The nest closest to the
   * start city is always level 1.
   */
  nestLevelWeights: [80, 15, 5],

  /**
   * Resource features (data/features.ts), placed after the nests (mapgen.ts `placeFeatures`).
   * Every eligible cell (land on one of the feature's terrains, no nest, not the city start) gets
   * a score: a per-feature fractal noise sampled at the cell center plus the biases below. The
   * best-scoring `FeatureDef.density` share of the eligible cells gets the feature, so deposits
   * form small clusters where the noise peaks and lean towards the biased spots. Features are
   * placed in `order`; a cell holds at most one.
   */
  features: {
    /** Placement order: earlier features win contested cells. */
    order: ['oreDeposit', 'geothermalVent', 'crystalField', 'fertileGrove'],
    /**
     * Cluster noise frequency (at the base frequency, multiplied by s) and octaves. About 6 gives
     * blobs of a few cells; higher = smaller, more scattered clusters.
     */
    noiseFrequency: 6,
    noiseOctaves: 2,
    /**
     * Score biases (noise units, the noise is roughly [-1, 1]): per terrain, on a river, next to
     * mountains, next to water. Ore follows the ranges, vents sit around them, crystals prefer
     * deserts, groves wet forests and river banks.
     */
    bias: {
      oreDeposit: {
        terrain: { mountains: 0.3, hills: 0.2 },
        river: 0,
        nearMountains: 0.15,
        nearWater: 0,
      },
      geothermalVent: {
        terrain: { hills: 0.15, mountains: 0.1, swamp: 0.1 },
        river: 0,
        nearMountains: 0.2,
        nearWater: 0,
      },
      crystalField: {
        terrain: { sand: 0.35, snow: 0.1 },
        river: -0.15,
        nearMountains: 0,
        nearWater: -0.05,
      },
      fertileGrove: {
        terrain: { forest: 0.2, swamp: 0.1 },
        river: 0.25,
        nearMountains: 0,
        nearWater: 0.05,
      },
    },
    /**
     * The start area (cells within `startRadius` steps of the city center, outside the city's
     * own 7 cells: its first border ring) always holds at least one feature that boosts a
     * district buildable on its tile. If none landed there, the first of `startFeatures` that
     * fits is added on the nearest suitable free cell.
     */
    startRadius: 2,
    startFeatures: ['oreDeposit', 'fertileGrove'],
  },

  /** Fraction of all cells that must be reachable over land from the start. */
  minStartReach: 0.15,
  /** The start stays away from the poles: |latitude| below this (unit-sphere y). */
  maxStartLatitude: 0.6,
} as const;
