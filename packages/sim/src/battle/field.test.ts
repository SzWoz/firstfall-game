import { describe, expect, it } from 'vitest';
import { OBSTACLES, PATCH_CLEAR_RADIUS } from '../data/battlefield';
import { BALANCE } from '../data/balance';
import type { CellId } from '../grid';
import {
  TEST_PLANET,
  cityPos,
  line,
  makeTestState,
  neighbors,
  setTerrain,
  tileAt,
} from '../testing';
import type { BattleCell, BattleField } from '../types';
import {
  coverAgainst,
  fieldDistance,
  fieldNeighbors,
  generateBattleField,
  isOpenCell,
  hasLineOfSight,
  patchCells,
} from './field';

function setup() {
  const s = makeTestState();
  const at = line(s, cityPos(s), 3)[3] as CellId;
  return { s, at, nb: neighbors(s, at) };
}

describe('battlefield generation', () => {
  it('builds one hex patch per map hex, deterministically', () => {
    const { s, at, nb } = setup();
    const a = generateBattleField(s, TEST_PLANET, at, 42);
    const b = generateBattleField(s, TEST_PLANET, at, 42);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.patches).toHaveLength(1 + nb.length);
    const r = BALANCE.battlePatchRadius;
    const size = 3 * r * (r + 1) + 1;
    expect(a.cells.filter(Boolean)).toHaveLength(a.patches.length * size);
    a.patches.forEach((p, i) => {
      expect(patchCells(a, i)).toHaveLength(size);
      expect(p.mapCell).toBe(i === 0 ? at : nb[i - 1]);
    });
    const other = generateBattleField(s, TEST_PLANET, at, 43);
    expect(JSON.stringify(other)).not.toBe(JSON.stringify(a));
  });

  it('follows the terrain rules of each patch', () => {
    const { s, at, nb } = setup();
    setTerrain(s, nb[0] as CellId, 'water');
    setTerrain(s, nb[1] as CellId, 'forest');
    setTerrain(s, nb[2] as CellId, 'mountains');
    setTerrain(s, nb[3] as CellId, 'swamp');
    tileAt(s, nb[4] as CellId).hasRiver = true;
    const f: BattleField = generateBattleField(s, TEST_PLANET, at, 7);
    const cellsOf = (p: number) => patchCells(f, p).map((id) => f.cells[id] as BattleCell);
    expect(cellsOf(1).every((c) => c.blocked && c.terrain === 'water')).toBe(true);
    expect(cellsOf(2).some((c) => c.obstacle === 'tree')).toBe(true);
    expect(cellsOf(3).some((c) => c.obstacle === 'rock')).toBe(true);
    expect(cellsOf(3).some((c) => c.high)).toBe(true);
    expect(cellsOf(4).some((c) => c.slow)).toBe(true);
    expect(cellsOf(5).some((c) => c.river && c.slow)).toBe(true);
    // The deployment area around each patch center stays clear.
    f.patches.forEach((p, i) => {
      for (const id of patchCells(f, i))
        if (fieldDistance(f, id, p.center) <= PATCH_CLEAR_RADIUS)
          expect(f.cells[id]?.obstacle).toBeUndefined();
    });
  });

  it('makes a forest patch mostly forest and a hill patch mostly high ground', () => {
    const { s, at, nb } = setup();
    setTerrain(s, nb[0] as CellId, 'forest');
    setTerrain(s, nb[1] as CellId, 'hills');
    setTerrain(s, nb[2] as CellId, 'swamp');
    for (let seed = 1; seed <= 8; seed++) {
      const f = generateBattleField(s, TEST_PLANET, at, seed);
      const cellsOf = (p: number) => patchCells(f, p).map((id) => f.cells[id] as BattleCell);
      const share = (p: number, test: (c: BattleCell) => boolean) =>
        cellsOf(p).filter(test).length / cellsOf(p).length;
      expect(share(1, (c) => c.obstacle === 'tree')).toBeGreaterThan(0.25);
      expect(share(2, (c) => !!c.high)).toBeGreaterThan(0.45);
      expect(share(3, (c) => !!c.slow)).toBeGreaterThan(0.5);
    }
  });

  it('leaves no open pocket cut off from the defended patch', () => {
    const { s, at, nb } = setup();
    for (const n of nb) setTerrain(s, n, 'forest');
    setTerrain(s, at, 'forest');
    for (let seed = 1; seed <= 8; seed++) {
      const f = generateBattleField(s, TEST_PLANET, at, seed);
      const start = (f.patches[0] as { center: number }).center;
      const seen = new Set([start]);
      const stack = [start];
      while (stack.length > 0)
        for (const n of fieldNeighbors(f, stack.pop() as number))
          if (!seen.has(n) && isOpenCell(f, n)) {
            seen.add(n);
            stack.push(n);
          }
      f.cells.forEach((c, id) => {
        if (c && isOpenCell(f, id)) expect(seen.has(id)).toBe(true);
      });
    }
  });

  it('joins the rivers of neighboring river patches at their border', () => {
    const { s, at, nb } = setup();
    tileAt(s, at).hasRiver = true;
    tileAt(s, nb[0] as CellId).hasRiver = true;
    const f = generateBattleField(s, TEST_PLANET, at, 3);
    // Some river cell of patch 0 touches a river cell of patch 1.
    const touching = patchCells(f, 0).some(
      (id) =>
        f.cells[id]?.river &&
        fieldNeighbors(f, id).some((n) => f.cells[n]?.patch === 1 && f.cells[n]?.river),
    );
    expect(touching).toBe(true);
  });

  it('cover faces the shooter; full obstacles further away block sight', () => {
    const { s, at } = setup();
    const f = generateBattleField(s, TEST_PLANET, at, 1);
    for (const c of f.cells) if (c) delete c.obstacle;
    const id = (q: number, r: number) => (r + f.offset) * f.span + (q + f.offset);
    const cell = (q: number, r: number) => f.cells[id(q, r)] as BattleCell;
    const shooter = id(0, 0);
    const target = id(5, 0);
    expect(coverAgainst(f, target, shooter)).toBe(0);
    cell(4, 0).obstacle = 'boulder';
    expect(coverAgainst(f, target, shooter)).toBe(OBSTACLES.boulder.cover);
    // Seen from the other side the boulder is behind the target: flanked.
    expect(coverAgainst(f, target, id(8, 0))).toBe(0);
    expect(hasLineOfSight(f, shooter, target)).toBe(true);
    cell(2, 0).obstacle = 'rock';
    expect(hasLineOfSight(f, shooter, target)).toBe(false);
  });
});
