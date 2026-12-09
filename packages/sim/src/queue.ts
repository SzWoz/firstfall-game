/**
 * Production queues (docs/city-rework.md). Every city and every district has a queue of orders:
 * buildings, units, new districts (cities) and level-ups (districts). An order's cost is paid
 * from the site city's network when it is queued and refunded in full when it is cancelled.
 * Every turn (`runQueues`) the site's work rate goes into the first order; a finished order
 * takes effect and the rest of the work carries to the next one. An order that can't take
 * effect yet (a unit with no room) waits at full progress and holds the queue.
 */
import { BALANCE } from './data/balance';
import { BUILDINGS, buildingFits } from './data/buildings';
import { DISTRICTS, maxDistrictLevel } from './data/districts';
import { UNITS } from './data/units';
import { canAffordFrom, payFrom } from './economy';
import { allocId, pushLog } from './draft';
import { isCell, type CellId } from './grid';
import {
  addResources,
  cityCells,
  cityLevel,
  districtBuildings,
  districtLevel,
  getCity,
  getMap,
  gridOf,
  hasArmyRoom,
  isPassable,
  neighborsOf,
  playerUnitCap,
  playerUnitCount,
  unitsAt,
} from './queries';
import type {
  City,
  DistrictId,
  GameState,
  PlanetMap,
  QueueItem,
  QueueOrder,
  QueueSite,
  Resources,
  Tile,
  UnitTypeId,
} from './types';

/** A site looked up in the state: a city, or one of a city's districts. */
export type ResolvedSite =
  | { kind: 'city'; city: City; map: PlanetMap; queue: QueueItem[] }
  | { kind: 'district'; city: City; map: PlanetMap; tile: Tile; queue: QueueItem[] };

/** The site, or an error message. The returned queue is the live array (or a fresh empty one). */
export function resolveSite(state: GameState, site: QueueSite): ResolvedSite | string {
  if ('cityId' in site) {
    const city = getCity(state, site.cityId);
    if (!city) return 'City not found.';
    const map = getMap(state, city.planetId);
    if (!map) return 'The city has no surface map.';
    return { kind: 'city', city, map, queue: city.queue };
  }
  const map = getMap(state, site.planetId);
  if (!map) return 'This planet has no surface map.';
  const tile = isCell(gridOf(map), site.at) ? map.tiles[site.at] : undefined;
  if (!tile) return 'Tile is off the map.';
  if (!tile.district || !tile.ownerCityId) return 'This needs one of your districts.';
  const city = getCity(state, tile.ownerCityId);
  if (!city) return 'City not found.';
  return { kind: 'district', city, map, tile, queue: tile.queue ?? [] };
}

/** The site's current level (city level, or district level). */
export function siteLevel(site: ResolvedSite): number {
  return site.kind === 'city' ? cityLevel(site.city) : districtLevel(site.tile);
}

/** Work points the site adds to its queue every turn. */
export function siteWorkRate(site: ResolvedSite): number {
  if (site.kind === 'city') return BALANCE.cityBaseWork + BALANCE.workPerPop * site.city.pop;
  const rates = BALANCE.districtWork;
  return rates[Math.min(rates.length, districtLevel(site.tile)) - 1] ?? 0;
}

/** Unit types the site's queue may train. */
export function siteUnits(site: ResolvedSite): UnitTypeId[] {
  const out = new Set<UnitTypeId>();
  const buildings = site.kind === 'city' ? site.city.buildings : districtBuildings(site.tile);
  for (const b of buildings) for (const u of BUILDINGS[b].enablesUnits) out.add(u);
  if (site.kind === 'district')
    for (const u of DISTRICTS[site.tile.district as DistrictId].enablesUnits) out.add(u);
  return [...out].filter((u) => UNITS[u].owner === 'player');
}

/** The level a level-up at `index` of the queue raises the district to. */
function levelTarget(site: ResolvedSite, index: number): number {
  let target = siteLevel(site);
  for (let i = 0; i <= index && i < site.queue.length; i++)
    if (site.queue[i]?.kind === 'level') target += 1;
  return target;
}

function levelCount(queue: readonly QueueOrder[]): number {
  return queue.filter((o) => o.kind === 'level').length;
}

/**
 * Cost of an order. A level-up costs what its target level costs: `target` (the level it
 * raises to) defaults to the next one after every level-up already queued.
 */
export function orderCost(
  site: ResolvedSite,
  order: QueueOrder,
  target?: number,
): Partial<Resources> {
  switch (order.kind) {
    case 'building':
      return BUILDINGS[order.building].cost;
    case 'unit':
      return UNITS[order.unit].cost;
    case 'district':
      return { materials: DISTRICTS[order.district].cost };
    case 'level': {
      if (site.kind !== 'district') return {};
      const to = target ?? siteLevel(site) + levelCount(site.queue) + 1;
      return DISTRICTS[site.tile.district as DistrictId].levelCosts[to - 2] ?? {};
    }
  }
}

/** Work points an order needs; for a level-up, `index` is its position in the queue. */
export function orderWork(site: ResolvedSite, order: QueueOrder, index?: number): number {
  switch (order.kind) {
    case 'building':
      return BUILDINGS[order.building].work;
    case 'unit':
      return UNITS[order.unit].work;
    case 'district':
      return DISTRICTS[order.district].work;
    case 'level': {
      if (site.kind !== 'district') return 0;
      const to =
        index === undefined
          ? siteLevel(site) + levelCount(site.queue) + 1
          : levelTarget(site, index);
      return DISTRICTS[site.tile.district as DistrictId].levelWork[to - 2] ?? 0;
    }
  }
}

/** Turns until the order at `index` is done at the site's current work rate (Infinity: never). */
export function turnsUntil(site: ResolvedSite, index: number): number {
  const rate = siteWorkRate(site);
  if (rate <= 0) return Infinity;
  let left = 0;
  for (let i = 0; i <= index && i < site.queue.length; i++) {
    const item = site.queue[i] as QueueItem;
    left += Math.max(0, orderWork(site, item, i) - item.progress);
  }
  return Math.max(1, Math.ceil(left / rate));
}

/** Display name of an order. */
export function orderName(order: QueueOrder): string {
  switch (order.kind) {
    case 'building':
      return BUILDINGS[order.building].name;
    case 'unit':
      return UNITS[order.unit].name;
    case 'district':
      return DISTRICTS[order.district].name;
    case 'level':
      return 'Level up';
  }
}

/** Cells reserved by queued district orders on a planet. */
export function reservedCells(state: GameState, planetId: string): Set<CellId> {
  const out = new Set<CellId>();
  for (const c of state.cities)
    if (c.planetId === planetId) for (const o of c.queue) if (o.kind === 'district') out.add(o.at);
  return out;
}

/** Units waiting in every queue (they count toward the unit cap when queued). */
function queuedUnits(state: GameState): number {
  let n = 0;
  for (const c of state.cities) {
    n += c.queue.filter((o) => o.kind === 'unit').length;
    const map = getMap(state, c.planetId);
    if (!map) continue;
    for (const t of map.tiles)
      if (t.ownerCityId === c.id && t.queue) n += t.queue.filter((o) => o.kind === 'unit').length;
  }
  return n;
}

/**
 * Read-only check of a new district for `city` on `at`: inside the city's border (not on its 7
 * cells), allowed terrain, free and not reserved by another queued district, no hostiles.
 */
export function districtSiteError(
  state: GameState,
  city: City,
  district: DistrictId,
  at: CellId,
): string | undefined {
  const def = DISTRICTS[district];
  if (!def) return 'Unknown district type.';
  const map = getMap(state, city.planetId);
  if (!map) return 'This planet has no surface map.';
  const tile = isCell(gridOf(map), at) ? map.tiles[at] : undefined;
  if (!tile) return 'Tile is off the map.';
  if (tile.ownerCityId) return 'Tile is already developed.';
  if (!city.border.includes(at)) return "Districts must stand inside the city's border.";
  if (!def.allowedTerrain.includes(tile.terrain))
    return `${def.name} cannot be built on this terrain.`;
  if (reservedCells(state, city.planetId).has(at)) return 'A district is already queued there.';
  if (unitsAt(state, city.planetId, at).some((u) => u.owner !== 'player'))
    return 'Hostile creatures occupy this tile.';
  return undefined;
}

/** Read-only validation of queueing an order at a site; returns an error message or undefined. */
export function enqueueError(
  state: GameState,
  site: QueueSite,
  order: QueueOrder,
): string | undefined {
  const s = resolveSite(state, site);
  if (typeof s === 'string') return s;
  if (s.queue.length >= BALANCE.queueMax) return 'The queue is full.';
  switch (order.kind) {
    case 'building': {
      const def = BUILDINGS[order.building];
      if (!def) return 'Unknown building.';
      const here = s.kind === 'city' ? 'city' : (s.tile.district as DistrictId);
      if (!buildingFits(def, here))
        return s.kind === 'city'
          ? `${def.name} is not a city building.`
          : `${def.name} cannot be built in a ${DISTRICTS[here as DistrictId].name} district.`;
      const built = s.kind === 'city' ? s.city.buildings : districtBuildings(s.tile);
      if (built.includes(order.building)) return `${def.name} is already built here.`;
      if (s.queue.some((o) => o.kind === 'building' && o.building === order.building))
        return `${def.name} is already queued here.`;
      if (siteLevel(s) < def.minLevel) return `${def.name} needs level ${def.minLevel}.`;
      break;
    }
    case 'unit': {
      const def = UNITS[order.unit];
      if (!def || def.owner !== 'player') return 'Unit cannot be trained.';
      if (!siteUnits(s).includes(order.unit)) return `${def.name}s can't be trained here.`;
      if (playerUnitCount(state) + queuedUnits(state) >= playerUnitCap(state))
        return 'Unit limit reached.';
      break;
    }
    case 'district': {
      if (s.kind !== 'city') return 'Districts are built from the city.';
      const error = districtSiteError(state, s.city, order.district, order.at);
      if (error) return error;
      break;
    }
    case 'level': {
      if (s.kind !== 'district') return 'Cities grow with their population.';
      const def = DISTRICTS[s.tile.district as DistrictId];
      if (siteLevel(s) + levelCount(s.queue) >= maxDistrictLevel(def))
        return 'The district is at its highest level.';
      break;
    }
    default:
      return 'Unknown order.';
  }
  if (!canAffordFrom(state, s.city.id, orderCost(s, order))) return 'Not enough resources.';
  return undefined;
}

/** Draft only: pays and queues the order (validated by `enqueueError`). */
export function enqueue(draft: GameState, site: QueueSite, order: QueueOrder): string | undefined {
  const error = enqueueError(draft, site, order);
  if (error) return error;
  const s = resolveSite(draft, site) as ResolvedSite;
  payFrom(draft, s.city.id, orderCost(s, order));
  const item = { ...order, progress: 0 } as QueueItem;
  if (s.kind === 'city') s.city.queue.push(item);
  else s.tile.queue = [...s.queue, item];
  return undefined;
}

/** Read-only validation of cancelling the order at `index`. */
export function dequeueError(state: GameState, site: QueueSite, index: number): string | undefined {
  const s = resolveSite(state, site);
  if (typeof s === 'string') return s;
  if (!Number.isInteger(index) || index < 0 || index >= s.queue.length) return 'No such order.';
  return undefined;
}

function setQueue(s: ResolvedSite, queue: QueueItem[]): void {
  if (s.kind === 'city') s.city.queue = queue;
  else if (queue.length > 0) s.tile.queue = queue;
  else delete s.tile.queue;
}

/** Draft only: cancels the order at `index` and refunds its cost into the site city's stock. */
export function dequeue(draft: GameState, site: QueueSite, index: number): string | undefined {
  const error = dequeueError(draft, site, index);
  if (error) return error;
  const s = resolveSite(draft, site) as ResolvedSite;
  const item = s.queue[index] as QueueItem;
  // Level-ups are paid by target level: the last one queued is the most expensive and is the
  // one that goes away (the rest shift down a level).
  const refund =
    item.kind === 'level'
      ? orderCost(s, item, siteLevel(s) + levelCount(s.queue))
      : orderCost(s, item);
  s.city.stock = addResources(s.city.stock, refund);
  setQueue(
    s,
    s.queue.filter((_, i) => i !== index),
  );
  return undefined;
}

/** Read-only validation of moving the order at `from` to position `to`. */
export function moveQueueItemError(
  state: GameState,
  site: QueueSite,
  from: number,
  to: number,
): string | undefined {
  const s = resolveSite(state, site);
  if (typeof s === 'string') return s;
  const ok = (i: number) => Number.isInteger(i) && i >= 0 && i < s.queue.length;
  if (!ok(from) || !ok(to)) return 'No such order.';
  return undefined;
}

/** Draft only: moves an order within its queue (progress stays with the order). */
export function moveQueueItem(
  draft: GameState,
  site: QueueSite,
  from: number,
  to: number,
): string | undefined {
  const error = moveQueueItemError(draft, site, from, to);
  if (error) return error;
  const s = resolveSite(draft, site) as ResolvedSite;
  const queue = [...s.queue];
  const [item] = queue.splice(from, 1);
  queue.splice(to, 0, item as QueueItem);
  setQueue(s, queue);
  return undefined;
}

/** A free tile for a new unit of the site: the site's own cells first, then their neighbors. */
function spawnTile(draft: GameState, s: ResolvedSite): Tile | undefined {
  const own = s.kind === 'city' ? cityCells(s.map, s.city) : [s.tile.cell];
  const cells = [...own];
  for (const c of own) for (const n of neighborsOf(s.map, c)) cells.push(n);
  if (s.kind === 'district') cells.push(...cityCells(s.map, s.city));
  return cells
    .map((c) => s.map.tiles[c])
    .find(
      (t): t is Tile =>
        t !== undefined &&
        isPassable(t) &&
        hasArmyRoom(draft, s.city.planetId, t.cell, 'player', 1) &&
        !unitsAt(draft, s.city.planetId, t.cell).some((u) => u.owner !== 'player'),
    );
}

type Outcome = 'done' | 'blocked' | 'dropped';

/** Draft only: the finished order takes effect. */
function complete(draft: GameState, s: ResolvedSite, item: QueueItem): Outcome {
  const where =
    s.kind === 'city'
      ? s.city.name
      : `${s.city.name}'s ${DISTRICTS[s.tile.district as DistrictId].name}`;
  switch (item.kind) {
    case 'building':
      if (s.kind === 'city') s.city.buildings.push(item.building);
      else s.tile.buildings = [...districtBuildings(s.tile), item.building];
      pushLog(draft, `${BUILDINGS[item.building].name} completed in ${where}.`);
      return 'done';
    case 'unit': {
      if (playerUnitCount(draft) >= playerUnitCap(draft)) return 'blocked';
      const spawn = spawnTile(draft, s);
      if (!spawn) return 'blocked';
      const def = UNITS[item.unit];
      const id = allocId(draft, 'unit');
      draft.units[id] = {
        id,
        type: def.id,
        owner: 'player',
        planetId: s.city.planetId,
        pos: spawn.cell,
        hp: def.maxHp,
        movesLeft: 0,
        hasAttacked: true,
        homeCityId: s.city.id,
      };
      pushLog(draft, `${def.name} trained in ${where}.`);
      return 'done';
    }
    case 'district': {
      const tile = s.map.tiles[item.at];
      if (!tile || tile.ownerCityId || tile.district) {
        s.city.stock = addResources(s.city.stock, orderCost(s, item));
        pushLog(draft, `${DISTRICTS[item.district].name} cancelled: the site is taken.`);
        return 'dropped';
      }
      if (unitsAt(draft, s.city.planetId, item.at).some((u) => u.owner !== 'player'))
        return 'blocked';
      tile.district = item.district;
      tile.ownerCityId = s.city.id;
      pushLog(draft, `${DISTRICTS[item.district].name} district completed in ${s.city.name}.`);
      return 'done';
    }
    case 'level': {
      if (s.kind !== 'district') return 'dropped';
      s.tile.level = districtLevel(s.tile) + 1;
      pushLog(draft, `${where} raised to level ${s.tile.level}.`);
      return 'done';
    }
  }
}

/** Draft only: one turn of work on one site's queue. */
function workSite(draft: GameState, site: QueueSite): void {
  const first = resolveSite(draft, site);
  if (typeof first === 'string') return;
  // The rate is fixed at the start of the turn (a level-up finished now counts from next turn).
  let budget = siteWorkRate(first);
  while (budget > 0) {
    const s = resolveSite(draft, site);
    if (typeof s === 'string') return;
    const item = s.queue[0];
    if (!item) return;
    const need = orderWork(s, item, 0) - item.progress;
    if (need > budget) {
      item.progress += budget;
      return;
    }
    budget -= Math.max(0, need);
    item.progress = orderWork(s, item, 0);
    if (complete(draft, s, item) === 'blocked') return;
    setQueue(s, s.queue.slice(1));
  }
}

/**
 * Draft only: every queue works one turn: cities in id order, then the districts of each
 * planet in cell order.
 */
export function runQueues(draft: GameState): void {
  const cities = [...draft.cities].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const c of cities) workSite(draft, { cityId: c.id });
  for (const planet of draft.system.planets) {
    const map = planet.map;
    if (!map) continue;
    for (const t of map.tiles)
      if (t.district && t.ownerCityId && t.queue?.length)
        workSite(draft, { planetId: planet.id, at: t.cell });
  }
}

/** Convenience for UI and tests: the queue of a site (empty when the site is unknown). */
export function siteQueue(state: GameState, site: QueueSite): QueueItem[] {
  const s = resolveSite(state, site);
  return typeof s === 'string' ? [] : s.queue;
}
