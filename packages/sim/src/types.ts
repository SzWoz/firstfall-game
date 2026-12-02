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
/** A building standing in one slot of a district (see data/buildings.ts). */
export type BuildingId =
  | 'housingBlock'
  | 'solarArray'
  | 'irrigation'
  | 'hydroponics'
  | 'oreExtractor'
  | 'smelter'
  | 'drillYard';
/** A district upgrade standing in one of its upgrade slots (see data/upgrades.ts). */
export type UpgradeId =
  'perimeterWall' | 'defenseTurret' | 'fusionCell' | 'cropDrones' | 'autoHaulers' | 'holoTraining';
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
  /** City id owning this tile's city center or district. */
  ownerCityId?: string;
  district?: DistrictId;
  /**
   * Buildings in the district's slots, one entry per slot (null = empty). Missing means every
   * slot is empty. Read it through `districtSlots` (queries.ts).
   */
  buildings?: (BuildingId | null)[];
  /** District level, 1 when missing. Read it through `districtLevel` (queries.ts). */
  level?: number;
  /**
   * Upgrades in the district's upgrade slots (one slot per level above 1, null = empty).
   * Missing means every slot is empty. Read it through `districtUpgrades` (queries.ts).
   */
  upgrades?: (UpgradeId | null)[];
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

export interface City {
  id: string;
  name: string;
  planetId: string;
  pos: CellId;
  /** This city's warehouse. Spending and upkeep draw on the whole network (economy.ts). */
  stock: Resources;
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
  version: 4;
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
}
