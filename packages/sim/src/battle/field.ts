/**
 * The tactical battlefield: generation from the defended map tile and its neighbors (one hex
 * patch per map hex, rules in data/battlefield.ts) and the field geometry every other battle
 * module uses (cell ids, neighbors, movement cost, line of sight, cover).
 */
import { BALANCE } from '../data/balance';
import { OBSTACLES, PATCH_CLEAR_RADIUS, PATCH_RULES, type PatchRule } from '../data/battlefield';
import type { CellId } from '../grid';
import { UPGRADES } from '../data/upgrades';
import { districtSlots, districtUpgrades, getMap, neighborsOf } from '../queries';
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

function addRiver(field: BattleField, rng: RngHolder, centerAxial: Axial, radius: number): void {
  const dir = HEX_DIRS[randomInt(rng, 0, 2)] as Axial;
  const side = HEX_DIRS[(HEX_DIRS.indexOf(dir) + 2) % 6] as Axial;
  for (let w = 0; w < PATCH_RULES.river.width; w++) {
    for (let t = -radius; t <= radius; t++) {
      const a = hexAdd(hexAdd(centerAxial, hexScale(dir, t)), hexScale(side, w));
      const id = cellIdOf(field, a);
      const c = id === undefined ? undefined : field.cells[id];
      if (!c || c.blocked || hexDistance(a, centerAxial) > radius) continue;
      c.slow = true;
      c.river = true;
    }
  }
}

/**
 * A district's structures on its patch: one `building` block per built slot on the ring
 * `PATCH_RULES.district.buildingRing` (slot i of n in direction floor(6i / n)), wall rings with
 * gates from `wall` upgrades (a `wall` trait lists the gates), `turret` traits from turret
 * upgrades and `support` traits from other upgrades with a battle ability. Cities belong to the
 * player, so the traits are the player's whichever side attacks.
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
  const slots = districtSlots(tile);
  slots.forEach((b, i) => {
    if (!b) return;
    const dir = HEX_DIRS[Math.floor((6 * i) / slots.length) % 6] as Axial;
    place(hexAdd(centerAxial, hexScale(dir, PATCH_RULES.district.buildingRing)), 'building');
  });
  const center = (field.patches[patch] as BattlePatch).center;
  districtUpgrades(tile).forEach((up, slot) => {
    if (!up) return;
    const rule = PATCH_RULES.upgrade[up];
    const base = { upgrade: up, owner: 'player' as const, patch, cell: center };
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
        id: `wall-${tile.cell}-${slot}`,
        kind: 'wall',
        ...base,
        gates: gateCells.sort((a, b) => a - b),
        ...ability,
      });
    } else if (rule.turret && UPGRADES[up].turretAttack > 0) {
      traits.push({
        id: `turret-${tile.cell}-${slot}`,
        kind: 'turret',
        ...base,
        attack: UPGRADES[up].turretAttack,
        ...ability,
      });
    } else if (rule.ability) {
      traits.push({ id: `support-${tile.cell}-${slot}`, kind: 'support', ...base, ...ability });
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
  sources.forEach((src, patch) => {
    const tile = map.tiles[src.mapCell] as Tile;
    const cells = patchCells(field, patch);
    const center = (field.patches[patch] as BattlePatch).center;
    const base = PATCH_RULES.terrain[tile.terrain];
    if (base.blocked) {
      applyRule(field, rng, base, cells, center);
      return;
    }
    if (tile.hasRiver) addRiver(field, rng, src.center, radius);
    if (tile.district && tile.ownerCityId) addDistrict(field, tile, patch, src.center, traits);
    applyRule(field, rng, base, cells, center);
    if (tile.feature) applyRule(field, rng, PATCH_RULES.feature[tile.feature], cells, center);
  });
  if (traits.length > 0) field.traits = traits;
  return field;
}
