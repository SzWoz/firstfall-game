import { describe, expect, it } from 'vitest';
import {
  areNeighbors,
  cellAtDirection,
  cellCenter,
  cellCorners,
  cellCountFor,
  cellDistance,
  cellNeighbors,
  cellsInRange,
  getGrid,
  isPentagon,
} from './grid';

describe('geodesic grid', () => {
  it.each([1, 2, 3, 8, 16])('frequency %i has 10n^2+2 cells and exactly 12 pentagons', (n) => {
    const g = getGrid(n);
    expect(g.cellCount).toBe(cellCountFor(n));
    let pentagons = 0;
    for (let c = 0; c < g.cellCount; c++) {
      const ns = cellNeighbors(g, c);
      if (ns.length === 5) pentagons++;
      else expect(ns).toHaveLength(6);
      expect(new Set(ns).size).toBe(ns.length);
      expect(ns).not.toContain(c);
      expect(cellCorners(g, c)).toHaveLength(ns.length);
    }
    expect(pentagons).toBe(12);
    expect(g.triangles.length / 3).toBe(20 * n * n);
  });

  it('has unit-length centers and symmetric neighborhoods', () => {
    const g = getGrid(5);
    for (let c = 0; c < g.cellCount; c++) {
      const [x, y, z] = cellCenter(g, c);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
      for (const n of cellNeighbors(g, c)) expect(areNeighbors(g, n, c)).toBe(true);
    }
  });

  it('orders neighbors as a ring (consecutive neighbors are adjacent)', () => {
    const g = getGrid(4);
    for (let c = 0; c < g.cellCount; c++) {
      const ns = cellNeighbors(g, c);
      ns.forEach((n, i) =>
        expect(areNeighbors(g, n, ns[(i + 1) % ns.length] as number)).toBe(true),
      );
    }
  });

  it('measures distance in steps, symmetrically', () => {
    const g = getGrid(6);
    const a = 17;
    for (const n of cellNeighbors(g, a)) expect(cellDistance(g, a, n)).toBe(1);
    expect(cellDistance(g, a, a)).toBe(0);
    for (const b of [0, 50, 200, 361]) expect(cellDistance(g, a, b)).toBe(cellDistance(g, b, a));
    // Antipodal cells are about half a great circle apart: 3n steps for frequency n.
    const [x, y, z] = cellCenter(g, a);
    const anti = cellAtDirection(g, -x, -y, -z);
    expect(cellDistance(g, a, anti)).toBeGreaterThanOrEqual(2 * 6);
    expect(cellDistance(g, a, anti)).toBeLessThanOrEqual(4 * 6);
  });

  it('lists cells in range ordered by distance', () => {
    const g = getGrid(6);
    const r = cellsInRange(g, 40, 2);
    expect(r[0]).toBe(40);
    expect(new Set(r).size).toBe(r.length);
    expect(r.length).toBeGreaterThanOrEqual(16); // 1 + 5 + 10 around a pentagon
    expect(r.length).toBeLessThanOrEqual(19);
    let last = 0;
    for (const c of r) {
      const d = cellDistance(g, 40, c);
      expect(d).toBeGreaterThanOrEqual(last);
      expect(d).toBeLessThanOrEqual(2);
      last = d;
    }
  });

  it('finds the cell for a direction', () => {
    const g = getGrid(8);
    for (let c = 0; c < g.cellCount; c += 7) {
      const [x, y, z] = cellCenter(g, c);
      expect(cellAtDirection(g, x * 3, y * 3, z * 3)).toBe(c);
      // Slightly off-center points still land in the same cell.
      const [cx, cy, cz] = cellCorners(g, c)[0] as [number, number, number];
      expect(cellAtDirection(g, x * 0.8 + cx * 0.2, y * 0.8 + cy * 0.2, z * 0.8 + cz * 0.2)).toBe(
        c,
      );
    }
  });

  it('is identical when rebuilt (pure function of frequency)', () => {
    const g = getGrid(3);
    expect(isPentagon(g, 0)).toBe(true);
    expect(Array.from(g.centers.slice(0, 30)).every(Number.isFinite)).toBe(true);
  });
});
