import { TERRAIN } from '../data/terrain';
import { hexKey, hexNeighbors, parseHexKey, type HexCoord, type HexKey } from './hex';
import { getMap } from './queries';
import type { GameState, PlanetMap, Unit } from './types';

export interface PathSearch {
  /** Minimal movement cost to reach each tile. */
  cost: Record<HexKey, number>;
  prev: Record<HexKey, HexKey>;
}

/**
 * Dijkstra over passable terrain. Tiles in `blocked` cannot be entered.
 * Small maps (~600 tiles) make the simple O(n^2) frontier scan perfectly fine.
 */
export function searchPaths(
  map: PlanetMap,
  from: HexCoord,
  blocked: ReadonlySet<HexKey>,
  maxCost = Infinity,
): PathSearch {
  const start = hexKey(from);
  const cost: Record<HexKey, number> = { [start]: 0 };
  const prev: Record<HexKey, HexKey> = {};
  const open = new Set<HexKey>([start]);
  const done = new Set<HexKey>();
  while (open.size > 0) {
    let cur: HexKey | undefined;
    for (const k of open) if (cur === undefined || (cost[k] ?? 0) < (cost[cur] ?? 0)) cur = k;
    if (cur === undefined) break;
    open.delete(cur);
    done.add(cur);
    const curCost = cost[cur] ?? 0;
    for (const n of hexNeighbors(parseHexKey(cur))) {
      const k = hexKey(n);
      if (done.has(k) || blocked.has(k)) continue;
      const tile = map.tiles[k];
      const step = tile ? TERRAIN[tile.terrain].moveCost : null;
      if (step === null) continue;
      const c = curCost + step;
      if (c > maxCost) continue;
      if (cost[k] === undefined || c < (cost[k] ?? 0)) {
        cost[k] = c;
        prev[k] = cur;
        open.add(k);
      }
    }
  }
  return { cost, prev };
}

/** Path from search origin to `to` (excluding origin), or undefined if unreachable. */
export function reconstructPath(search: PathSearch, to: HexKey): HexKey[] | undefined {
  if (search.cost[to] === undefined) return undefined;
  const path: HexKey[] = [];
  let cur: HexKey | undefined = to;
  while (cur !== undefined && search.prev[cur] !== undefined) {
    path.unshift(cur);
    cur = search.prev[cur];
  }
  return path;
}

export function occupiedTiles(state: GameState, planetId: string, except?: string): Set<HexKey> {
  const out = new Set<HexKey>();
  for (const u of Object.values(state.units)) {
    if (u.planetId === planetId && u.id !== except) out.add(hexKey(u.pos));
  }
  return out;
}

/** Tiles the unit can move to this turn, with their cost. Excludes its own tile. */
export function reachableTiles(state: GameState, unit: Unit): Record<HexKey, number> {
  const map = getMap(state, unit.planetId);
  if (!map) return {};
  const search = searchPaths(
    map,
    unit.pos,
    occupiedTiles(state, unit.planetId, unit.id),
    unit.movesLeft,
  );
  const out = { ...search.cost };
  delete out[hexKey(unit.pos)];
  return out;
}
