/**
 * Economy: city stocks, logistic networks and per-turn production.
 *
 * Every city keeps its own stock (`City.stock`). Cities linked into one logistic network share
 * them: spending, building inputs and upkeep draw on the whole network (the paying city first,
 * then the others in network order), while output goes into the producing city's stock. Networks
 * are derived, never stored, so linking or cutting cities needs no stock bookkeeping.
 */
import { BALANCE } from './data/balance';
import { BUILDINGS } from './data/buildings';
import { RESOURCE_IDS, emptyResources } from './data/resources';
import { UNITS } from './data/units';
import { addResources, canAfford, districtBuildings, getMap, ownedTiles } from './queries';
import { districtYield } from './tileStats';
import type { BuildingId, City, GameState, Resources, Tile, Unit } from './types';
import type { CellId } from './grid';

/**
 * Groups of city ids that share their stocks, each in a fixed order, ordered by their first id.
 * There are no roads or trade routes yet, so every city is a network of its own.
 */
export function logisticNetworks(state: GameState): string[][] {
  return state.cities
    .map((c) => c.id)
    .sort()
    .map((id) => [id]);
}

/** The network a city belongs to (empty for an unknown city). */
export function networkOf(state: GameState, cityId: string): string[] {
  return logisticNetworks(state).find((n) => n.includes(cityId)) ?? [];
}

function networkCities(state: GameState, network: readonly string[]): City[] {
  return network
    .map((id) => state.cities.find((c) => c.id === id))
    .filter((c): c is City => c !== undefined);
}

function sumStocks(cities: readonly City[]): Resources {
  let out = emptyResources();
  for (const c of cities) out = addResources(out, c.stock);
  return out;
}

/** Everything a city can spend: the summed stock of its network. */
export function networkStock(state: GameState, cityId: string): Resources {
  return sumStocks(networkCities(state, networkOf(state, cityId)));
}

export function canAffordFrom(state: GameState, cityId: string, cost: Partial<Resources>): boolean {
  return canAfford(networkStock(state, cityId), cost);
}

/**
 * Takes `amount` from `payer` first, then from the other cities of `cities` in order (draft
 * objects, mutated). Returns what could not be taken.
 */
function withdraw(cities: readonly City[], payer: City, amount: Partial<Resources>): Resources {
  const order = [payer, ...cities.filter((c) => c !== payer)];
  const missing = emptyResources();
  for (const k of RESOURCE_IDS) {
    let need = amount[k] ?? 0;
    for (const c of order) {
      if (need <= 0) break;
      const take = Math.min(c.stock[k], need);
      c.stock[k] -= take;
      need -= take;
    }
    missing[k] = Math.max(0, need);
  }
  return missing;
}

/** Draft only: pays `cost` from the network of `cityId` (check `canAffordFrom` first). */
export function payFrom(draft: GameState, cityId: string, cost: Partial<Resources>): void {
  const cities = networkCities(draft, networkOf(draft, cityId));
  const payer = cities.find((c) => c.id === cityId);
  if (payer) withdraw(cities, payer, cost);
}

/** The city paying a player unit's upkeep. */
export function unitHomeCity(state: GameState, unit: Unit): City | undefined {
  const home = unit.homeCityId ? state.cities.find((c) => c.id === unit.homeCityId) : undefined;
  if (home) return home;
  const ids = state.cities.map((c) => c.id).sort();
  const onPlanet = ids.find(
    (id) => state.cities.find((c) => c.id === id)?.planetId === unit.planetId,
  );
  return state.cities.find((c) => c.id === (onPlanet ?? ids[0]));
}

export interface IdleBuilding {
  cityId: string;
  /** The district's cell, or the city center for a city building. */
  cell: CellId;
  /** True for a city building. */
  city: boolean;
  building: BuildingId;
  /** Inputs the network lacked when the building's turn came. */
  missing: Partial<Resources>;
}

export interface NetworkTurn {
  /** Net change per turn, with upkeep counted in full (negative food = not enough food). */
  net: Resources;
  /** Upkeep the network could not pay. */
  shortfall: Resources;
  /** Buildings that could not work for lack of inputs. */
  idle: IdleBuilding[];
}

function isEmpty(r: Partial<Resources>): boolean {
  return RESOURCE_IDS.every((k) => !r[k]);
}

/** Summed boost percentages of a district's buildings, per resource. */
export function districtBoost(tile: Tile): Partial<Resources> {
  const out: Partial<Resources> = {};
  for (const b of districtBuildings(tile)) {
    for (const k of RESOURCE_IDS) {
      const pct = BUILDINGS[b].boost[k] ?? 0;
      if (pct) out[k] = (out[k] ?? 0) + pct;
    }
  }
  return out;
}

/** `amount` raised by `boost` percent per resource (positive amounts only, rounded half up). */
export function applyBoost(
  amount: Partial<Resources>,
  boost: Partial<Resources>,
): Partial<Resources> {
  const out: Partial<Resources> = {};
  for (const k of RESOURCE_IDS) {
    const v = amount[k] ?? 0;
    if (!v) continue;
    const pct = boost[k] ?? 0;
    out[k] = v > 0 && pct ? Math.floor((v * (100 + pct) + 50) / 100) : v;
  }
  return out;
}

/**
 * One turn of production for a network, on `cities` (mutated: pass draft cities or copies):
 * 1. city centers, city buildings and districts and their buildings without inputs produce (a
 *    district's yield and those buildings' output summed, then raised by its buildings' boost);
 * 2. processing buildings run in order (city: its own buildings, then districts by cell, each
 *    in build order) if the network has their inputs, so a smelter can use ore mined this turn
 *    (output raised by the district's boost);
 * 3. player units homed in the network eat;
 * 4. every city's population eats (`BALANCE.popFood` per pop).
 */
function produce(state: GameState, cities: readonly City[]): NetworkTurn {
  const net = emptyResources();
  const shortfall = emptyResources();
  const idle: IdleBuilding[] = [];
  const deposit = (city: City, r: Partial<Resources>) => {
    city.stock = addResources(city.stock, r);
    for (const k of RESOURCE_IDS) net[k] += r[k] ?? 0;
  };
  const processors: {
    city: City;
    cell: CellId;
    isCity: boolean;
    building: BuildingId;
    boost: Partial<Resources>;
  }[] = [];

  for (const city of cities) {
    let center = addResources(emptyResources(), BALANCE.cityCenterIncome);
    for (const b of city.buildings) {
      const def = BUILDINGS[b];
      if (isEmpty(def.input)) center = addResources(center, def.output);
      else processors.push({ city, cell: city.pos, isCity: true, building: b, boost: {} });
    }
    deposit(city, center);
    const map = getMap(state, city.planetId);
    if (!map) continue;
    for (const t of ownedTiles(map, city.id)) {
      if (!t.district) continue;
      const boost = districtBoost(t);
      let own = addResources(emptyResources(), districtYield(map, t.cell, t.district));
      for (const b of districtBuildings(t)) {
        const def = BUILDINGS[b];
        if (isEmpty(def.input)) own = addResources(own, def.output);
        else processors.push({ city, cell: t.cell, isCity: false, building: b, boost });
      }
      deposit(city, applyBoost(own, boost));
    }
  }

  for (const job of processors) {
    const def = BUILDINGS[job.building];
    const have = sumStocks(cities);
    if (canAfford(have, def.input)) {
      withdraw(cities, job.city, def.input);
      for (const k of RESOURCE_IDS) net[k] -= def.input[k] ?? 0;
      deposit(job.city, applyBoost(def.output, job.boost));
    } else {
      const missing: Partial<Resources> = {};
      for (const k of RESOURCE_IDS) {
        const lack = (def.input[k] ?? 0) - have[k];
        if (lack > 0) missing[k] = lack;
      }
      idle.push({
        cityId: job.city.id,
        cell: job.cell,
        city: job.isCity,
        building: job.building,
        missing,
      });
    }
  }

  const ids = new Set(cities.map((c) => c.id));
  const units = Object.values(state.units)
    .filter((u) => u.owner === 'player')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const u of units) {
    const home = unitHomeCity(state, u);
    if (!home || !ids.has(home.id)) continue;
    const payer = cities.find((c) => c.id === home.id) as City;
    const upkeep = { food: UNITS[u.type].upkeepFood };
    const missing = withdraw(cities, payer, upkeep);
    net.food -= upkeep.food;
    shortfall.food += missing.food;
  }

  for (const city of cities) {
    const eat = { food: city.pop * BALANCE.popFood };
    const missing = withdraw(cities, city, eat);
    net.food -= eat.food;
    shortfall.food += missing.food;
  }

  return { net, shortfall, idle };
}

/** Draft only: runs production for every network; returns each network's report. */
export function runProduction(draft: GameState): { network: string[]; turn: NetworkTurn }[] {
  return logisticNetworks(draft).map((network) => ({
    network,
    turn: produce(draft, networkCities(draft, network)),
  }));
}

/** Read-only forecast of the next turn's production for the network of `cityId`. */
export function networkForecast(state: GameState, cityId: string): NetworkTurn {
  const copies = networkCities(state, networkOf(state, cityId)).map((c) => ({
    ...c,
    stock: { ...c.stock },
  }));
  return produce(state, copies);
}

/** Net per-turn change summed over every network (forecast). */
export function computeIncome(state: GameState): Resources {
  let out = emptyResources();
  for (const network of logisticNetworks(state)) {
    const first = network[0];
    if (first) out = addResources(out, networkForecast(state, first).net);
  }
  return out;
}
