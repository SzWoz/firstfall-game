import { describe, expect, it } from 'vitest';
import {
  areNeighbors,
  axialToOffset,
  axialToPixel,
  hex,
  hexDistance,
  hexesInRange,
  hexKey,
  hexNeighbors,
  hexRound,
  offsetToAxial,
  parseHexKey,
  pixelToAxial,
} from './hex';

describe('hex', () => {
  it('has six distinct neighbors at distance 1', () => {
    const c = hex(2, -3);
    const ns = hexNeighbors(c);
    expect(ns).toHaveLength(6);
    expect(new Set(ns.map(hexKey)).size).toBe(6);
    for (const n of ns) expect(hexDistance(c, n)).toBe(1);
  });

  it('computes distance symmetrically', () => {
    expect(hexDistance(hex(0, 0), hex(3, -1))).toBe(3);
    expect(hexDistance(hex(0, 0), hex(-2, -2))).toBe(4);
    expect(hexDistance(hex(1, 2), hex(4, -3))).toBe(hexDistance(hex(4, -3), hex(1, 2)));
    expect(hexDistance(hex(5, 5), hex(5, 5))).toBe(0);
  });

  it('detects neighbors', () => {
    expect(areNeighbors(hex(0, 0), hex(1, -1))).toBe(true);
    expect(areNeighbors(hex(0, 0), hex(1, 1))).toBe(false);
  });

  it('round-trips keys', () => {
    const h = hex(-4, 7);
    expect(parseHexKey(hexKey(h))).toEqual(h);
    expect(() => parseHexKey('nope')).toThrow();
  });

  it('returns 1 + 3r(r+1) hexes in range, center first', () => {
    for (const r of [0, 1, 2, 3]) {
      const hs = hexesInRange(hex(1, 1), r);
      expect(hs).toHaveLength(1 + 3 * r * (r + 1));
      expect(hs[0]).toEqual(hex(1, 1));
      for (const h of hs) expect(hexDistance(hex(1, 1), h)).toBeLessThanOrEqual(r);
    }
  });

  it('round-trips offset <-> axial', () => {
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 6; col++) {
        expect(axialToOffset(offsetToAxial({ col, row }))).toEqual({ col, row });
      }
    }
  });

  it('round-trips axial <-> pixel', () => {
    for (const h of hexesInRange(hex(0, 0), 4)) {
      expect(pixelToAxial(axialToPixel(h, 1.3), 1.3)).toEqual(h);
    }
  });

  it('rounds fractional coordinates to nearest hex', () => {
    expect(hexRound(0.1, 0.1)).toEqual(hex(0, 0));
    expect(hexRound(0.9, -0.1)).toEqual(hex(1, 0));
  });
});
