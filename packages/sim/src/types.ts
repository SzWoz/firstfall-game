/**
 * GameState and all types stored in it. Everything here must be plain,
 * JSON-serializable data: no classes, no functions, no Map/Set, no undefined-only semantics.
 */
import type { CellId } from './grid';
import type { RngState } from './rng';

/**
 * Physical goods. Every city keeps its own stock (`City.stock`); cities linked into one logistic
 * network share their stocks (see economy.ts). Ids and names live in data/resources.ts.
 */
export type ResourceType = 'food' | 'materials' | 'energy' | 'ore' | 'alloys';
export type Resources = Record<ResourceType, number>;

export type TerrainId =
  | 'deepWater'
  | 'water'
  | 'sand'
  | 'plains'
  | 'forest'
  | 'hills'
  | 'mountains'
  | 'snow'
  | 'swamp'
  | 'alienNest';
export type DistrictId = 'habitat' | 'farm' | 'mine' | 'barracks';
/**
 * A building of a city or of a district (see data/buildings.ts). Built through the site's
 * production queue; every building stands at most once per site.
 */
export type BuildingId =
  // Districts
  | 'housingBlock'
  | 'solarArray'
  | 'irrigation'
  | 'hydroponics'
  | 'oreExtractor'
  | 'smelter'
  | 'drillYard'
  | 'perimeterWall'
  | 'defenseTurret'
  | 'fusionCell'
  | 'cropDrones'
  | 'autoHaulers'
  | 'holoTraining'
  // Cities
  | 'habStack'
  | 'fabricator'
  | 'powerCore'
  | 'medBay'
  | 'trainingHall'
  | 'shieldPylon';
/**
 * Something sitting on a tile on top of its terrain (an ore vein, a vent...). Generated with the
 * map; adds to the tile's stats (see data/features.ts and tileStats.ts).
 */
export type FeatureId = 'oreDeposit' | 'crystalField' | 'geothermalVent' | 'fertileGrove';
/**
 * Natural qualities of a tile, derived (never stored) from its terrain, river, neighbors,
 * latitude and feature. Districts turn them into extra income (DistrictDef.statYield).
 */
export type TileStatId = 'fertility' | 'sunlight' | 'minerals' | 'geothermal';
export type TileStats = Record<TileStatId, number>;
export type UnitTypeId = 'marine' | 'crawler';
export type Owner = 'player' | 'fauna';

export interface NestState {
  hp: number;
  /** 1..NEST_LEVELS.length; missing = 1 (saves from before nest levels). */
  level?: number;
  /** Turn of the last level-up (or of map generation); missing = 0. */
  leveledAt?: number;
  /** Turns left until the next spawn; missing = no timer (the nest is full or not counted yet). */
  respawnIn?: number;
}

export interface Tile {
  /** Equal to this tile's index in `PlanetMap.tiles`. */
  cell: CellId;
  terrain: TerrainId;
  /**
   * Surface height: 0 is sea level, land is (0, 1], sea floor is [-1, 0). Drives the rendered
   * relief; gameplay reads `terrain`.
   */
  elevation: number;
  /**
   * Present when a river polyline (`PlanetMap.rivers`) crosses this cell. The tile keeps its land
   * terrain; the river has no gameplay effect of its own.
   */
  hasRiver?: true;
  /** A resource feature on this tile (generated with the map). */
  feature?: FeatureId;
  /**
   * City id owning this tile: one of the 7 cells of a city (its center and the center's
   * neighbors, without `district`) or one of its districts.
   */
  ownerCityId?: string;
  district?: DistrictId;
  /** The district's buildings in build order (no slots). Missing = none. */
  buildings?: BuildingId[];
  /** District level, 1 when missing. Read it through `districtLevel` (queries.ts). */
  level?: number;
  /** The district's production queue (see `QueueItem`). Missing = empty. */
  queue?: QueueItem[];
  /** Present only while terrain === 'alienNest'. */
  nest?: NestState;
}

/**
 * A river as a polyline on the unit sphere, independent of the cell grid. It starts at its source
 * and ends either at its mouth (a point inside a sea or lake cell) or exactly on a point of the
 * river it flows into (a confluence).
 */
export interface River {
  /** Unit-sphere points from source to mouth, flattened [x0,y0,z0, x1,y1,z1, ...]; 5 decimals. */
  path: number[];
  /** Relative width per point, (0, 1], non-decreasing downstream. */
  width: number[];
  /**
   * Water surface height per point in `Tile.elevation` units (0 = sea level), non-increasing
   * downstream. The mouth point is at 0.
   */
  elevation: number[];
}

/**
 * A planet surface: a geodesic grid (see grid.ts) plus per-cell data. Everything the globe shows
 * (relief, biomes) is derived from `tiles`, plus the river polylines in `rivers`; editing a tile
 * edits the planet.
 */
export interface PlanetMap {
  /** Grid subdivision frequency; the map has 10 * frequency^2 + 2 cells. */
  frequency: number;
  /** Seed for purely visual surface detail (rock ridges, bumps, color variation). */
  detailSeed: number;
  /** Indexed by CellId. */
  tiles: Tile[];
  /** River polylines, longest first. Cells they cross carry `Tile.hasRiver`. */
  rivers: River[];
}

export type PlanetKind = 'rocky' | 'ice' | 'gas' | 'lava';

export interface Planet {
  id: string;
  name: string;
  kind: PlanetKind;
  orbitRadius: number;
  /** Radians advanced per turn. */
  orbitSpeed: number;
  /** Orbit angle at turn 0, radians. */
  orbitPhase: number;
  radius: number;
  color: string;
  playable: boolean;
  /** Only generated for playable planets. */
  map?: PlanetMap;
}

export interface StarSystem {
  starName: string;
  starColor: string;
  planets: Planet[];
}

/** Something a site (city or district) can produce through its queue. */
export type QueueOrder =
  | { kind: 'building'; building: BuildingId }
  | { kind: 'unit'; unit: UnitTypeId }
  /** City queues only: a new district of the city on `at` (reserved while queued). */
  | { kind: 'district'; district: DistrictId; at: CellId }
  /** District queues only: raises the district one level. */
  | { kind: 'level' };

/**
 * An entry of a production queue. Its cost was paid when it was queued; every turn the site's
 * work rate goes into the first entry until `progress` reaches the order's work (queries.ts
 * `orderWork`).
 */
export type QueueItem = QueueOrder & { progress: number };

/** A place with a production queue: a city, or a district (by its tile). */
export type QueueSite = { cityId: string } | { planetId: string; at: CellId };

export interface City {
  id: string;
  name: string;
  planetId: string;
  /** Center cell; the city covers it and all its neighbors (`cityCells`). */
  pos: CellId;
  /** This city's warehouse. Spending and upkeep draw on the whole network (economy.ts). */
  stock: Resources;
  /** Population; the city level is derived from it (`cityLevel`). */
  pop: number;
  /** Food gathered toward the next pop (`growthThreshold`). */
  growth: number;
  /** City buildings in build order. */
  buildings: BuildingId[];
  /** The city's production queue. */
  queue: QueueItem[];
  /**
   * Cells of the city's border (its territory beyond its 7 cells), in claim order: the ring
   * around the city at founding, then a few cells per city level (`BALANCE.borderClaims`).
   */
  border: CellId[];
  /** Highest city level whose border claims were made. */
  borderLevel: number;
}

export interface Unit {
  id: string;
  type: UnitTypeId;
  owner: Owner;
  planetId: string;
  pos: CellId;
  hp: number;
  movesLeft: number;
  hasAttacked: boolean;
  /** Fauna only: key of the nest tile that spawned it. */
  homeNest?: CellId;
  /** Player units: the city that trained it and pays its upkeep. */
  homeCityId?: string;
}

export interface LogEntry {
  turn: number;
  text: string;
}

export interface Milestones {
  firstNestDestroyed: boolean;
}

export interface GameState {
  version: 5;
  seed: string;
  rngState: RngState;
  turn: number;
  system: StarSystem;
  startPlanetId: string;
  cities: City[];
  units: Record<string, Unit>;
  /** Monotonic counter for generating ids deterministically. */
  nextId: number;
  milestones: Milestones;
  log: LogEntry[];
  /**
   * Tactical battles in progress (sim/battle/), in id order. Missing or empty = none; the key is
   * dropped when the last battle ends, so saves from before battles keep loading.
   */
  battles?: BattleState[];
}

// ---------------------------------------------------------------------------------------------
// Tactical battles (sim/battle/, plan in docs/tactical-combat.md). All plain JSON.

/** Index of a cell in `BattleField.cells` (dense axial box, see battle/hexgrid.ts). */
export type BattleCellId = number;
/** Something standing on a battle cell; impassable, see data/battlefield.ts (`OBSTACLES`). */
export type BattleObstacleId =
  | 'tree'
  | 'boulder'
  | 'rock'
  | 'crystal'
  | 'vent'
  | 'mound'
  /** A district building (one per built slot), around the patch center. */
  | 'building'
  /** A perimeter wall segment near the patch edge. */
  | 'wall';
/** What a unit does with AP it didn't spend and when things change mid-round. */
export type BattleStance = 'overwatch' | 'hold' | 'advance' | 'retreat';

export interface BattleCell {
  /** Axial coordinates on the flat battle grid. */
  q: number;
  r: number;
  /** Patch this cell belongs to: 0 = the defended map tile, 1.. = `BattleField.patches[i]`. */
  patch: number;
  /** Terrain of the map tile the patch comes from (for the look). */
  terrain: TerrainId;
  obstacle?: BattleObstacleId;
  /** Impassable ground without cover (water). */
  blocked?: true;
  /** Costs 2 movement points to enter instead of 1 (swamp, river, snow drifts). */
  slow?: true;
  /** High ground: + aim against lower targets, + sight. */
  high?: true;
  /** Part of the river crossing the patch (for the look; it is also `slow`). */
  river?: true;
}

export interface BattlePatch {
  /** The map tile this patch is built from. */
  mapCell: CellId;
  /** Field cell at the middle of the patch. */
  center: BattleCellId;
}

export interface BattleField {
  /** Radius of one patch in battle cells. */
  patchRadius: number;
  /** Width of the dense axial box: cell id = (r + offset) * span + (q + offset). */
  span: number;
  offset: number;
  /** Indexed by BattleCellId; null = outside the field. */
  cells: (BattleCell | null)[];
  /** patches[0] is the defended tile, then its map neighbors in ring order. */
  patches: BattlePatch[];
  /** Hex traits from district buildings (data/battlefield.ts). Missing = none. */
  traits?: BattleTrait[];
}

/** A side ability a building gives its owner in battle (data/battlefield.ts `BATTLE_ABILITIES`). */
export type BattleAbilityId = 'suppressingFire' | 'sealGates' | 'spotting' | 'supplyDrop';

/**
 * A hex trait: something a district building puts on its patch for the district's owner.
 * `turret`: an enemy of `owner` that moves into a cell of `patch` takes one automatic shot of
 * strength `attack`, at most once per round per turret. `wall`: the wall ring's `gates`.
 * `support`: nothing on the field by itself (boost buildings). Any trait may give its owner a
 * side `ability` (used with the round's orders, see `AbilityUse`).
 */
export interface BattleTrait {
  /** `<kind>-<mapCell>-<building>`; shown as the shooter / source in events. */
  id: string;
  kind: 'turret' | 'wall' | 'support';
  building: BuildingId;
  owner: Owner;
  patch: number;
  /** Where the trait is drawn and its abilities are aimed from (the patch center). */
  cell: BattleCellId;
  /** turret: strength of its reaction shot. */
  attack?: number;
  /** wall: the gate cells of the ring (open ground). */
  gates?: BattleCellId[];
  ability?: BattleAbilityId;
}

export interface BattleUnit {
  /** The map unit's id (`GameState.units`). */
  id: string;
  owner: Owner;
  type: UnitTypeId;
  cell: BattleCellId;
  hp: number;
  /** Action points left this round (refilled at the start of every round). */
  ap: number;
  stance: BattleStance;
}

export interface BattleStructure {
  id: string;
  kind: 'nest';
  owner: Owner;
  cell: BattleCellId;
  hp: number;
  defense: number;
}

export interface ReinforcementEntry {
  /** The map unit's id. */
  unitId: string;
  type: UnitTypeId;
  hp: number;
  /** Patch of the unit's map tile: it enters there. Refreshed from the map before each round. */
  patch: number;
}

export interface BattleResult {
  winner: Owner;
  reason: 'annihilation' | 'retreat' | 'timeout';
}

export interface BattleState {
  id: string;
  planetId: string;
  /** The defended map tile. */
  at: CellId;
  attacker: Owner;
  defender: Owner;
  /** Rounds played so far. */
  round: number;
  /** Rounds played in the current map turn (reset by endTurn). */
  roundsThisTurn: number;
  /** The battle's own RNG, seeded from the game RNG when it opened. */
  rngState: RngState;
  field: BattleField;
  /** Units on the field, sorted by id. Dead units are removed. */
  units: BattleUnit[];
  structures: BattleStructure[];
  /**
   * Units waiting to enter, per side, in order of arrival. They are not engaged yet: their map
   * units can still move away (then they leave the queue).
   */
  queues: Record<Owner, ReinforcementEntry[]>;
  /**
   * Side abilities on cooldown: trait id -> first round (`round` value) it can be used again.
   * Missing = all ready.
   */
  cooldowns?: Record<string, number>;
  /**
   * A battle against a fauna army without a nest: its brood burrows in on the swarm's map tile
   * `at` (its patch), at the level of its home nest `nest`, until `pool` spawns are used up.
   * `spawned` lists the map units it spawned (they rejoin the army after the battle).
   */
  swarm?: { at: CellId; nest?: CellId; pool: number; spawned: string[] };
  /** Set when the battle is over (the battle is then removed from `GameState.battles`). */
  result?: BattleResult;
}

/** One step of a unit's orders for a round, executed in order. */
export type BattleStep =
  /** Walk along `path` (adjacent field cells, starting next to the unit). */
  | { kind: 'move'; path: BattleCellId[] }
  /** Ranged shot at an enemy unit or structure (by id). */
  | { kind: 'shoot'; target: string }
  /** Melee strike at an adjacent enemy unit or structure (by id). */
  | { kind: 'melee'; target: string };

export interface UnitOrder {
  unitId: string;
  stance: BattleStance;
  steps: BattleStep[];
}

/**
 * One use of a side ability with a round's orders: the trait giving it (`source`, a
 * `BattleTrait.id` of the ordering side) and, for area abilities, the target cell.
 */
export interface AbilityUse {
  ability: BattleAbilityId;
  source: string;
  target?: BattleCellId;
}
