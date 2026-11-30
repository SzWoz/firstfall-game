/** Test fixtures: small hand-built states so tests don't depend on procedural generation. */
import { hexKey, offsetToAxial, type HexCoord } from './hex';
import type { GameState, TerrainId, Tile, Unit, UnitTypeId } from './types';
import { UNITS } from '../data/units';

export const TEST_PLANET = 'planet-test';
export const TEST_CITY = 'city-1';

export function makeTestState(
  opts: { width?: number; height?: number; seed?: number } = {},
): GameState {
  const width = opts.width ?? 9;
  const height = opts.height ?? 9;
  const tiles: Record<string, Tile> = {};
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const coord = offsetToAxial({ col, row });
      tiles[hexKey(coord)] = { coord, terrain: 'plains' };
    }
  }
  const cityPos = offsetToAxial({ col: Math.floor(width / 2), row: Math.floor(height / 2) });
  (tiles[hexKey(cityPos)] as Tile).ownerCityId = TEST_CITY;
  return {
    version: 1,
    seed: 'test',
    rngState: opts.seed ?? 1234,
    turn: 1,
    resources: { food: 50, materials: 100, energy: 50 },
    system: {
      starName: 'Test',
      starColor: '#fff',
      planets: [
        {
          id: TEST_PLANET,
          name: 'Testworld',
          kind: 'rocky',
          orbitRadius: 5,
          orbitSpeed: 0.1,
          orbitPhase: 0,
          radius: 1,
          color: '#0f0',
          playable: true,
          map: { width, height, tiles },
        },
      ],
    },
    startPlanetId: TEST_PLANET,
    cities: [{ id: TEST_CITY, name: 'Testopolis', planetId: TEST_PLANET, pos: cityPos }],
    units: {},
    nextId: 1,
    milestones: { firstNestDestroyed: false },
    log: [],
  };
}

export function cityPos(state: GameState): HexCoord {
  return (state.cities[0] as { pos: HexCoord }).pos;
}

export function setTerrain(state: GameState, at: HexCoord, terrain: TerrainId): Tile {
  const tile = state.system.planets[0]?.map?.tiles[hexKey(at)];
  if (!tile) throw new Error('setTerrain: no tile');
  tile.terrain = terrain;
  if (terrain === 'alienNest') tile.nest = { hp: 15 };
  return tile;
}

export function addUnit(
  state: GameState,
  type: UnitTypeId,
  pos: HexCoord,
  overrides: Partial<Unit> = {},
): Unit {
  const def = UNITS[type];
  const id = overrides.id ?? `unit-t${Object.keys(state.units).length + 1}`;
  const unit: Unit = {
    id,
    type,
    owner: def.owner,
    planetId: TEST_PLANET,
    pos,
    hp: def.maxHp,
    movesLeft: def.moves,
    hasAttacked: false,
    ...overrides,
  };
  state.units[id] = unit;
  return unit;
}

export function tileAt(state: GameState, at: HexCoord): Tile {
  const t = state.system.planets[0]?.map?.tiles[hexKey(at)];
  if (!t) throw new Error('tileAt: no tile');
  return t;
}
