import { describe, expect, it } from 'vitest';
import { random, randomInt, rngStep, seedFrom, shuffled } from './rng';

function sequence(seed: number, n: number): number[] {
  const h = { rngState: seed };
  return Array.from({ length: n }, () => random(h));
}

describe('rng', () => {
  it('is deterministic for the same seed', () => {
    expect(sequence(12345, 50)).toEqual(sequence(12345, 50));
  });

  it('differs for different seeds', () => {
    expect(sequence(1, 10)).not.toEqual(sequence(2, 10));
  });

  it('produces values in [0, 1)', () => {
    for (const v of sequence(999, 1000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('can resume from a saved state', () => {
    const h = { rngState: 42 };
    random(h);
    random(h);
    const saved = JSON.parse(JSON.stringify(h)) as { rngState: number };
    const a = [random(h), random(h)];
    const b = [random(saved), random(saved)];
    expect(a).toEqual(b);
  });

  it('rngStep is pure', () => {
    expect(rngStep(7)).toEqual(rngStep(7));
  });

  it('randomInt stays within inclusive bounds and hits both ends', () => {
    const h = { rngState: 3 };
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const v = randomInt(h, -1, 1);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
      seen.add(v);
    }
    expect(seen).toEqual(new Set([-1, 0, 1]));
  });

  it('shuffle is deterministic and a permutation', () => {
    const a = shuffled({ rngState: 5 }, [1, 2, 3, 4, 5, 6]);
    const b = shuffled({ rngState: 5 }, [1, 2, 3, 4, 5, 6]);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('seedFrom hashes strings stably', () => {
    expect(seedFrom('firstfall')).toBe(seedFrom('firstfall'));
    expect(seedFrom('a')).not.toBe(seedFrom('b'));
    expect(seedFrom(123)).toBeGreaterThanOrEqual(0);
  });
});
