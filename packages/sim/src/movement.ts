import { TERRAIN } from './data/terrain';
import type { CellId } from './grid';
import { getMap, hasArmyRoom, neighborsOf } from './queries';
import type { GameState, Owner, PlanetMap, Unit } from './types';

export interface PathSearch {
  /** Minimal movement cost to reach each cell. */
  cost: Map<CellId, number>;
  prev: Map<CellId, CellId>;
}

/** Binary min-heap of [cost, cell], ordered by cost then cell id (deterministic). */
class Frontier {
  private items: [number, CellId][] = [];
  get size(): number {
    return this.items.length;
  }
  private less(a: [number, CellId], b: [number, CellId]): boolean {
    return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  }
  push(item: [number, CellId]): void {
    const h = this.items;
    h.push(item);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i] as [number, CellId], h[p] as [number, CellId])) break;
      [h[i], h[p]] = [h[p] as [number, CellId], h[i] as [number, CellId]];
      i = p;
    }
  }
  pop(): [number, CellId] | undefined {
    const h = this.items;
    const top = h[0];
    const last = h.pop();
    if (h.length > 0 && last) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && this.less(h[l] as [number, CellId], h[m] as [number, CellId])) m = l;
        if (r < h.length && this.less(h[r] as [number, CellId], h[m] as [number, CellId])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m] as [number, CellId], h[i] as [number, CellId]];
        i = m;
      }
    }
    return top;
  }
}

/** Dijkstra over passable terrain. Cells in `blocked` cannot be entered. */
export function searchPaths(
  map: PlanetMap,
  from: CellId,
  blocked: ReadonlySet<CellId>,
  maxCost = Infinity,
): PathSearch {
  const cost = new Map<CellId, number>([[from, 0]]);
  const prev = new Map<CellId, CellId>();
  const done = new Set<CellId>();
  const open = new Frontier();
  open.push([0, from]);
  while (open.size > 0) {
    const [curCost, cur] = open.pop() as [number, CellId];
    if (done.has(cur)) continue;
    done.add(cur);
    for (const n of neighborsOf(map, cur)) {
      if (done.has(n) || blocked.has(n)) continue;
      const tile = map.tiles[n];
      const step = tile ? TERRAIN[tile.terrain].moveCost : null;
      if (step === null) continue;
      const c = curCost + step;
      if (c > maxCost) continue;
      const known = cost.get(n);
      if (known === undefined || c < known) {
        cost.set(n, c);
        prev.set(n, cur);
        open.push([c, n]);
      }
    }
  }
  return { cost, prev };
}

/** Path from search origin to `to` (excluding origin), or undefined if unreachable. */
export function reconstructPath(search: PathSearch, to: CellId): CellId[] | undefined {
  if (!search.cost.has(to)) return undefined;
  const path: CellId[] = [];
  let cur: CellId | undefined = to;
  while (cur !== undefined && search.prev.has(cur)) {
    path.unshift(cur);
    cur = search.prev.get(cur);
  }
  return path;
}

/** Cells holding a unit not listed in `except` (fauna pathing: no stacking on the way). */
export function occupiedTiles(
  state: GameState,
  planetId: string,
  except: string | ReadonlySet<string> = new Set(),
): Set<CellId> {
  const skip = typeof except === 'string' ? new Set([except]) : except;
  const out = new Set<CellId>();
  for (const u of Object.values(state.units)) {
    if (u.planetId === planetId && !skip.has(u.id)) out.add(u.pos);
  }
  return out;
}

/** Cells holding units of an owner other than `owner`: an army can't pass through them. */
export function hostileTiles(state: GameState, planetId: string, owner: Owner): Set<CellId> {
  const out = new Set<CellId>();
  for (const u of Object.values(state.units)) {
    if (u.planetId === planetId && u.owner !== owner) out.add(u.pos);
  }
  return out;
}

/**
 * Cells a group of units on one tile (see `unitGroup`) can move to together this turn, with
 * their cost. The group moves as far as its slowest unit; it may pass through friendly armies
 * but only stop where all of it fits (`BALANCE.armySize`). Excludes its own cell.
 */
export function reachableTiles(
  state: GameState,
  group: Unit | readonly Unit[],
): Map<CellId, number> {
  const units = Array.isArray(group) ? (group as readonly Unit[]) : [group as Unit];
  const first = units[0];
  if (!first) return new Map();
  const map = getMap(state, first.planetId);
  if (!map) return new Map();
  const moves = Math.min(...units.map((u) => u.movesLeft));
  const search = searchPaths(
    map,
    first.pos,
    hostileTiles(state, first.planetId, first.owner),
    moves,
  );
  const ids = new Set(units.map((u) => u.id));
  const out = new Map<CellId, number>();
  for (const [cell, cost] of search.cost) {
    if (cell === first.pos) continue;
    if (hasArmyRoom(state, first.planetId, cell, first.owner, units.length, ids))
      out.set(cell, cost);
  }
  return out;
}
