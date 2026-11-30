/**
 * GameState and all types stored in it. Everything here must be plain,
 * JSON-serializable data: no classes, no functions, no Map/Set, no undefined-only semantics.
 */
import type { HexCoord, HexKey } from './hex';
import type { RngState } from './rng';

export type ResourceType = 'food' | 'materials' | 'energy';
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
export type UnitTypeId = 'marine' | 'crawler';
export type Owner = 'player' | 'fauna';

export interface NestState {
  hp: number;
}

export interface Tile {
  coord: HexCoord;
  terrain: TerrainId;
  /** City id owning this tile's city center or district. */
  ownerCityId?: string;
  district?: DistrictId;
  /** Present only while terrain === 'alienNest'. */
  nest?: NestState;
}

export interface PlanetMap {
  width: number;
  height: number;
  tiles: Record<HexKey, Tile>;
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
  pos: HexCoord;
}

export interface Unit {
  id: string;
  type: UnitTypeId;
  owner: Owner;
  planetId: string;
  pos: HexCoord;
  hp: number;
  movesLeft: number;
  hasAttacked: boolean;
  /** Fauna only: key of the nest tile that spawned it. */
  homeNest?: HexKey;
}

export interface LogEntry {
  turn: number;
  text: string;
}

export interface Milestones {
  firstNestDestroyed: boolean;
}

export interface GameState {
  version: 1;
  seed: string;
  rngState: RngState;
  turn: number;
  resources: Resources;
  system: StarSystem;
  startPlanetId: string;
  cities: City[];
  units: Record<string, Unit>;
  /** Monotonic counter for generating ids deterministically. */
  nextId: number;
  milestones: Milestones;
  log: LogEntry[];
}
