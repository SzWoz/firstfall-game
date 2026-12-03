/**
 * The tactical battlefield: generation from the defended map tile and its neighbors (one hex
 * patch per map hex, rules in data/battlefield.ts) and the field geometry every other battle
 * module uses (cell ids, neighbors, movement cost, line of sight, cover).
 */
import { BALANCE } from '../data/balance';
import { OBSTACLES, PATCH_CLEAR_RADIUS, PATCH_RULES, type PatchRule } from '../data/battlefield';
import type { CellId } from '../grid';
import { BUILDINGS } from '../data/buildings';
import { districtBuildings, getMap, neighborsOf } from '../queries';
import { randomInt, type RngHolder, type RngState } from '../rng';
import type {
  BattleCell,
  BattleCellId,
  BattleField,
  BattlePatch,
  BattleTrait,
  GameState,
  Tile,
} from '../types';
import {
  HEX_DIRS,
  hexAdd,
  hexDistance,
  hexLine,
  hexNeighbors,
  hexRing,
  hexRotate,
  hexScale,
  hexesInRange,
  type Axial,
} from './hexgrid';

// ---------------------------------------------------------------------------------------------
// Geometry

export function cellIdOf(field: BattleField, a: Axial): BattleCellId | undefined {
  const x = a.q + field.offset;
  const y = a.r + field.offset;
  if (x < 0 || y < 0 || x >= field.span || y >= field.span) return undefined;
  const id = y * field.span + x;
  return field.cells[id] ? id : undefined;
}

export function axialOf(field: BattleField, id: BattleCellId): Axial {
  return { q: (id % field.span) - field.offset, r: Math.floor(id / field.span) - field.offset };
}

export function fieldCell(field: BattleField, id: BattleCellId): BattleCell | undefined {
  return field.cells[id] ?? undefined;
}

/** Field cells next to `id`, in HEX_DIRS order (cells outside the field are skipped). */
export function fieldNeighbors(field: BattleField, id: BattleCellId): BattleCellId[] {
  const out: BattleCellId[] = [];
  for (const n of hexNeighbors(axialOf(field, id))) {
    const c = cellIdOf(field, n);
    if (c !== undefined) out.push(c);
  }
  return out;
}

export function fieldDistance(field: BattleField, a: BattleCellId, b: BattleCellId): number {
  return hexDistance(axialOf(field, a), axialOf(field, b));
}

/** Ground a unit can stand on (no obstacle, not water). Units and structures are not checked. */
export function isOpenCell(field: BattleField, id: BattleCellId): boolean {
  const c = fieldCell(field, id);
  return c !== undefined && !c.obstacle && !c.blocked;
}

/** Movement points to enter a cell (slow cells cost 2). */
export function enterCost(field: BattleField, id: BattleCellId): number {
  return fieldCell(field, id)?.slow ? 2 : 1;
}

/**
 * Line of sight between two cell centers along the cube line. Obstacles right next to either end
 * don't block (units lean out of their own cover, and cover next to the target gives cover
 * instead, see `coverAgainst`); further along, a `block` obstacle stops the line and so do two
 * `thick` ones (trees). Cells off the field don't block.
 */
export function hasLineOfSight(
  field: BattleField,
  from: BattleCellId,
  to: BattleCellId,
  /** Cells whose obstacles don't block (e.g. a turret firing over its own district). */
  ignore?: (id: BattleCellId) => boolean,
): boolean {
  const line = hexLine(axialOf(field, from), axialOf(field, to));
  let thick = 0;
  for (let i = 2; i < line.length - 2; i++) {
    const id = cellIdOf(field, line[i] as Axial);
    const obstacle = id === undefined ? undefined : fieldCell(field, id)?.obstacle;
    if (!obstacle || (id !== undefined && ignore?.(id))) continue;
    const sight = OBSTACLES[obstacle].sight;
    if (sight === 'block') return false;
    if (sight === 'thick' && ++thick >= 2) return false;
  }
  return true;
}

/**
 * Cover (0 none, 1 half, 2 full) of a unit on `target` against a shot from `shooter`: the best
 * obstacle next to the target that lies on the shooter's side (closer to the shooter than the
 * target is). No such obstacle means the target is flanked.
 */
export function coverAgainst(
  field: BattleField,
  target: BattleCellId,
  shooter: BattleCellId,
): 0 | 1 | 2 {
  const d = fieldDistance(field, target, shooter);
  let best: 0 | 1 | 2 = 0;
  for (const n of fieldNeighbors(field, target)) {
    const obstacle = fieldCell(field, n)?.obstacle;
    if (!obstacle || fieldDistance(field, n, shooter) >= d) continue;
    const cover = OBSTACLES[obstacle].cover;
    if (cover > best) best = cover;
  }
  return best;
}

/** Field cells of one patch, in id order. */
export function patchCells(field: BattleField, patch: number): BattleCellId[] {
  const out: BattleCellId[] = [];
  field.cells.forEach((c, id) => {
    if (c && c.patch === patch) out.push(id);
  });
  return out;
}

/** The patch built from map cell `mapCell`, or undefined if it isn't part of the field. */
export function patchOfMapCell(field: BattleField, mapCell: CellId): number | undefined {
  const i = field.patches.findIndex((p) => p.mapCell === mapCell);
  return i < 0 ? undefined : i;
}

// ---------------------------------------------------------------------------------------------
// Generation

/**
 * Offset between the centers of two neighboring patches of radius R: hexes of radius R tile the
 * plane with centers (R + 1, R) apart, rotated by 60° steps.
 */
function patchOffset(radius: number, dir: number): Axial {
  return hexRotate({ q: radius + 1, r: radius }, dir);
}

function pickFrom(rng: RngHolder, items: readonly BattleCellId[]): BattleCellId {
  return items[randomInt(rng, 0, items.length - 1)] as BattleCellId;
}

/** Marks up to clusters × size cells among `allowed`, grown as connected clusters. */
function scatter(
  field: BattleField,
  rng: RngHolder,
  allowed: (id: BattleCellId) => boolean,
  cells: readonly BattleCellId[],
  clusters: number,
  size: number,
  mark: (id: BattleCellId) => void,
): void {
  const taken = new Set<BattleCellId>();
  const free = (id: BattleCellId) => !taken.has(id) && allowed(id);
  for (let k = 0; k < clusters; k++) {
    const seeds = cells.filter(free);
    if (seeds.length === 0) return;
    const cluster = [pickFrom(rng, seeds)];
    taken.add(cluster[0] as BattleCellId);
    while (cluster.length < size) {
      const frontier = new Set<BattleCellId>();
      for (const c of cluster)
        for (const n of fieldNeighbors(field, c)) if (free(n)) frontier.add(n);
      const options = [...frontier].filter((n) => cells.includes(n)).sort((a, b) => a - b);
      if (options.length === 0) break;
      const next = pickFrom(rng, options);
      taken.add(next);
      cluster.push(next);
    }
  }
  for (const id of [...taken].sort((a, b) => a - b)) mark(id);
}

function applyRule(
  field: BattleField,
  rng: RngHolder,
  rule: PatchRule,
  cells: readonly BattleCellId[],
  center: BattleCellId,
): void {
  const get = (id: BattleCellId) => field.cells[id] as BattleCell;
  if (rule.blocked) for (const id of cells) get(id).blocked = true;
  if (rule.high)
    scatter(
      field,
      rng,
      (id) => !get(id).blocked,
      cells,
      rule.high.clusters,
      rule.high.size,
      (id) => {
        get(id).high = true;
      },
    );
  if (rule.slow)
    scatter(
      field,
      rng,
      (id) => !get(id).blocked,
      cells,
      rule.slow.clusters,
      rule.slow.size,
      (id) => {
        get(id).slow = true;
      },
    );
  for (const o of rule.obstacles ?? []) {
    const allowed = (id: BattleCellId) => {
      const c = get(id);
      return (
        !c.blocked &&
        !c.obstacle &&
        !c.river &&
        fieldDistance(field, id, center) > PATCH_CLEAR_RADIUS
      );
    };
    scatter(field, rng, allowed, cells, o.clusters, o.size, (id) => {
      get(id).obstacle = o.obstacle;
    });
  }
}

/**
 * Which river patches the river joins: a spanning tree over adjacent river patches (breadth
 * first from the lowest patch of each group), so rivers branch but never run in a loop.
 */
function riverLinks(
  centers: readonly Axial[],
  riverPatches: ReadonlySet<number>,
  radius: number,
): Map<number, number[]> {
  const links = new Map<number, number[]>([...riverPatches].map((p) => [p, []]));
  const seen = new Set<number>();
  for (const start of [...riverPatches].sort((a, b) => a - b)) {
    if (seen.has(start)) continue;
    seen.add(start);
    const queue = [start];
    while (queue.length > 0) {
      const p = queue.shift() as number;
      centers.forEach((o, q) => {
        if (seen.has(q) || !riverPatches.has(q)) return;
        if (hexDistance(centers[p] as Axial, o) !== 2 * radius + 1) return;
        seen.add(q);
        links.get(p)?.push(q);
        links.get(q)?.push(p);
        queue.push(q);
      });
    }
  }
  return links;
}

/**
 * A river across a patch: from the patch center towards every river patch it is linked with
 * (`riverLinks`; along one canonical hex line per pair, so neighboring patches meet at their border), and on
 * towards the far edge when fewer than two neighbors carry it (straight on or bending by 60°; with
 * no river neighbor at all, straight through in a random direction).
 */
function addRiver(
  field: BattleField,
  rng: RngHolder,
  patch: number,
  centers: readonly Axial[],
  linked: readonly number[],
  radius: number,
): void {
  const c = centers[patch] as Axial;
  const links: [Axial, Axial][] = linked.map((p) => {
    const o = centers[p] as Axial;
    return p < patch ? [o, c] : [c, o];
  });
  if (links.length === 0) {
    const dir = HEX_DIRS[randomInt(rng, 0, 5)] as Axial;
    links.push([hexAdd(c, hexScale(dir, -radius)), hexAdd(c, hexScale(dir, radius))]);
  } else if (links.length === 1) {
    const [a, b] = links[0] as [Axial, Axial];
    const other = a.q === c.q && a.r === c.r ? b : a;
    const back = { q: c.q - other.q, r: c.r - other.r };
    const bend = randomInt(rng, -1, 1);
    links.push([c, hexAdd(c, hexRotate(back, (bend + 6) % 6))]);
  }
  const mark = (a: Axial) => {
    const id = cellIdOf(field, a);
    const cell = id === undefined ? undefined : field.cells[id];
    if (!cell || cell.patch !== patch || cell.blocked) return;
    cell.slow = true;
    cell.river = true;
  };
  for (const [a, b] of links)
    for (const h of hexLine(a, b))
      for (let w = 0; w < PATCH_RULES.river.width; w++)
        mark(hexAdd(h, hexScale(HEX_DIRS[0] as Axial, w)));
}

/**
 * Opens a way into every pocket of open ground that obstacles cut off from the defended patch:
 * the fewest obstacles on a path to the main open area are cleared (paths through a forest).
 * Water, buildings and walls are never crossed. Deterministic: pockets in cell id order, neighbors in HEX_DIRS order.
 */
function connectOpenGround(field: BattleField): void {
  const open = (id: BattleCellId) => isOpenCell(field, id);
  const start = (field.patches[0] as BattlePatch).center;
  if (!open(start)) return;
  const reached = new Uint8Array(field.cells.length);
  const flood = (from: BattleCellId) => {
    const stack = [from];
    reached[from] = 1;
    while (stack.length > 0) {
      const id = stack.pop() as BattleCellId;
      for (const n of fieldNeighbors(field, id))
        if (!reached[n] && open(n)) {
          reached[n] = 1;
          stack.push(n);
        }
    }
  };
  flood(start);
  for (let id = 0; id < field.cells.length; id++) {
    if (!field.cells[id] || reached[id] || !open(id)) continue;
    // 0-1 BFS from the pocket: open cells cost 0, obstacles 1, water can't be crossed.
    const cost = new Map<BattleCellId, number>([[id, 0]]);
    const prev = new Map<BattleCellId, BattleCellId>();
    const deque: BattleCellId[] = [id];
    let goal: BattleCellId | undefined;
    while (deque.length > 0) {
      const cur = deque.shift() as BattleCellId;
      if (reached[cur]) {
        goal = cur;
        break;
      }
      const base = cost.get(cur) as number;
      for (const n of fieldNeighbors(field, cur)) {
        const cell = field.cells[n] as BattleCell;
        if (cell.blocked || cell.obstacle === 'building' || cell.obstacle === 'wall') continue;
        const step = cell.obstacle ? 1 : 0;
        if (cost.has(n) && (cost.get(n) as number) <= base + step) continue;
        cost.set(n, base + step);
        prev.set(n, cur);
        if (step === 0) deque.unshift(n);
        else deque.push(n);
      }
    }
    if (goal === undefined) continue;
    for (let c: BattleCellId | undefined = goal; c !== undefined; c = prev.get(c))
      delete (field.cells[c] as BattleCell).obstacle;
    flood(id);
  }
}

/**
 * A district's structures on its patch: one `building` block per building (up to
 * `PATCH_RULES.district.maxBlocks`, building i of n in direction floor(6i / n)) on the ring
 * `PATCH_RULES.district.buildingRing`, wall rings with gates from `wall` buildings (a `wall`
 * trait lists the gates), `turret` traits from turret buildings and `support` traits from other
 * buildings with a battle ability (`PATCH_RULES.building`). Cities belong to the player, so the
 * traits are the player's whichever side attacks.
 */
function addDistrict(
  field: BattleField,
  tile: Tile,
  patch: number,
  centerAxial: Axial,
  traits: BattleTrait[],
): void {
  const place = (a: Axial, obstacle: 'building' | 'wall') => {
    const id = cellIdOf(field, a);
    const c = id === undefined ? undefined : field.cells[id];
    if (!c || c.patch !== patch || c.blocked || c.river) return;
    c.obstacle = obstacle;
  };
  const buildings = districtBuildings(tile);
  const blocks = buildings.slice(0, PATCH_RULES.district.maxBlocks);
  blocks.forEach((_, i) => {
    const dir = HEX_DIRS[Math.floor((6 * i) / blocks.length) % 6] as Axial;
    place(hexAdd(centerAxial, hexScale(dir, PATCH_RULES.district.buildingRing)), 'building');
  });
  const center = (field.patches[patch] as BattlePatch).center;
  buildings.forEach((b) => {
    const rule = PATCH_RULES.building[b];
    if (!rule) return;
    const base = { building: b, owner: 'player' as const, patch, cell: center };
    const ability = rule.ability ? { ability: rule.ability } : {};
    if (rule.wall) {
      const ring = hexRing(centerAxial, rule.wall.ring);
      const gates = new Set<number>();
      for (let g = 0; g < rule.wall.gates; g++) {
        const start = Math.floor((g * ring.length) / rule.wall.gates);
        for (let w = 0; w < rule.wall.gateWidth; w++) gates.add((start + w) % ring.length);
      }
      const gateCells: BattleCellId[] = [];
      ring.forEach((a, i) => {
        if (!gates.has(i)) {
          place(a, 'wall');
          return;
        }
        const id = cellIdOf(field, a);
        const c = id === undefined ? undefined : field.cells[id];
        if (id !== undefined && c && c.patch === patch && !c.blocked) gateCells.push(id);
      });
      traits.push({
        id: `wall-${tile.cell}-${b}`,
        kind: 'wall',
        ...base,
        gates: gateCells.sort((a, b) => a - b),
        ...ability,
      });
    } else if (rule.turret && BUILDINGS[b].turretAttack > 0) {
      traits.push({
        id: `turret-${tile.cell}-${b}`,
        kind: 'turret',
        ...base,
        attack: BUILDINGS[b].turretAttack,
        ...ability,
      });
    } else if (rule.ability) {
      traits.push({ id: `support-${tile.cell}-${b}`, kind: 'support', ...base, ...ability });
    }
  });
}

/**
 * Builds the battlefield for a fight over map tile `at`: the tile and each of its map neighbors
 * (ring order) become one hex patch of radius `BALANCE.battlePatchRadius`, patch 0 in the
 * middle, patch i + 1 in direction i. Each patch gets its tile's terrain, river, district and
 * feature rules (PATCH_RULES), scattered with a battle RNG seeded by `seed`. Only tile data and the seed
 * are read, so the same battle always gets the same field.
 */
export function generateBattleField(
  state: GameState,
  planetId: string,
  at: CellId,
  seed: RngState,
): BattleField {
  const map = getMap(state, planetId);
  if (!map) throw new Error('generateBattleField: planet has no map');
  const radius = BALANCE.battlePatchRadius;
  const offset = 3 * radius + 1;
  const span = 2 * offset + 1;
  const field: BattleField = {
    patchRadius: radius,
    span,
    offset,
    cells: new Array<BattleCell | null>(span * span).fill(null),
    patches: [],
  };
  const sources: { mapCell: CellId; center: Axial }[] = [{ mapCell: at, center: { q: 0, r: 0 } }];
  neighborsOf(map, at).forEach((n, i) =>
    sources.push({ mapCell: n, center: patchOffset(radius, i) }),
  );

  sources.forEach((src, patch) => {
    const tile = map.tiles[src.mapCell] as Tile;
    for (const a of hexesInRange(src.center, radius)) {
      const id = (a.r + offset) * span + (a.q + offset);
      field.cells[id] = { q: a.q, r: a.r, patch, terrain: tile.terrain };
    }
    field.patches.push({
      mapCell: src.mapCell,
      center: (src.center.r + offset) * span + (src.center.q + offset),
    } satisfies BattlePatch);
  });

  const rng: RngHolder = { rngState: seed };
  const traits: BattleTrait[] = [];
  const centers = sources.map((src) => src.center);
  const riverPatches = new Set<number>();
  sources.forEach((src, patch) => {
    const tile = map.tiles[src.mapCell] as Tile;
    if (tile.hasRiver && !PATCH_RULES.terrain[tile.terrain].blocked) riverPatches.add(patch);
  });
  const rivers = riverLinks(centers, riverPatches, radius);
  sources.forEach((src, patch) => {
    const tile = map.tiles[src.mapCell] as Tile;
    const cells = patchCells(field, patch);
    const center = (field.patches[patch] as BattlePatch).center;
    const base = PATCH_RULES.terrain[tile.terrain];
    if (base.blocked) {
      applyRule(field, rng, base, cells, center);
      return;
    }
    const linked = rivers.get(patch);
    if (linked) addRiver(field, rng, patch, centers, linked, radius);
    if (tile.district && tile.ownerCityId) addDistrict(field, tile, patch, src.center, traits);
    applyRule(field, rng, base, cells, center);
    if (tile.feature) applyRule(field, rng, PATCH_RULES.feature[tile.feature], cells, center);
  });
  connectOpenGround(field);
  if (traits.length > 0) field.traits = traits;
  return field;
}
