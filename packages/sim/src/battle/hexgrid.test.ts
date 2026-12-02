import { describe, expect, it } from 'vitest';
import {
  HEX_DIRS,
  hexAdd,
  hexDistance,
  hexLine,
  hexNeighbors,
  hexRotate,
  hexesInRange,
  type Axial,
} from './hexgrid';

describe('battle hex grid', () => {
  it('has six neighbors at distance 1, in rotation order', () => {
    const o = { q: 2, r: -3 };
    for (const n of hexNeighbors(o)) expect(hexDistance(o, n)).toBe(1);
    for (let i = 0; i < 6; i++)
      expect(hexRotate(HEX_DIRS[i] as Axial, 1)).toEqual(HEX_DIRS[(i + 1) % 6]);
    expect(hexRotate({ q: 5, r: 4 }, 6)).toEqual({ q: 5, r: 4 });
  });

  it('a hex of radius 4 has 61 cells', () => {
    const cells = hexesInRange({ q: 1, r: 1 }, 4);
    expect(cells).toHaveLength(61);
    expect(new Set(cells.map((c) => `${c.q},${c.r}`)).size).toBe(61);
  });

  it('lines are contiguous and exact', () => {
    const pairs: [Axial, Axial][] = [
      [
        { q: 0, r: 0 },
        { q: 5, r: 0 },
      ],
      [
        { q: -3, r: 2 },
        { q: 4, r: -4 },
      ],
      [
        { q: 0, r: 0 },
        { q: 3, r: 3 },
      ],
      [
        { q: 2, r: 2 },
        { q: 2, r: 2 },
      ],
    ];
    for (const [a, b] of pairs) {
      const line = hexLine(a, b);
      expect(line).toHaveLength(hexDistance(a, b) + 1);
      expect(line[0]).toEqual(a);
      expect(line[line.length - 1]).toEqual(b);
      for (let i = 1; i < line.length; i++)
        expect(hexDistance(line[i - 1] as Axial, line[i] as Axial)).toBe(1);
    }
    expect(hexLine({ q: 0, r: 0 }, hexAdd({ q: 0, r: 0 }, { q: 4, r: 0 }))[2]).toEqual({
      q: 2,
      r: 0,
    });
  });
});
