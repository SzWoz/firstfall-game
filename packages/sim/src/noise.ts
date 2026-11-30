import { random, type RngHolder } from './rng';

/**
 * Seeded 2D value noise on a lattice, bilinear-interpolated with smoothstep.
 * Returns a sampler over [0, width) x [0, height) producing values in [0, 1].
 */
export function makeValueNoise(
  rng: RngHolder,
  width: number,
  height: number,
  cellSize: number,
): (x: number, y: number) => number {
  const gw = Math.ceil(width / cellSize) + 2;
  const gh = Math.ceil(height / cellSize) + 2;
  const grid: number[] = [];
  for (let i = 0; i < gw * gh; i++) grid.push(random(rng));
  const at = (gx: number, gy: number) => grid[gy * gw + gx] ?? 0;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / cellSize;
    const fy = y / cellSize;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = smooth(fx - x0);
    const ty = smooth(fy - y0);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return a + (b - a) * ty;
  };
}

/** Sum of octaves normalized to [0, 1]. */
export function makeFractalNoise(
  rng: RngHolder,
  width: number,
  height: number,
  baseCell: number,
  octaves: number,
): (x: number, y: number) => number {
  const layers = Array.from({ length: octaves }, (_, i) =>
    makeValueNoise(rng, width, height, Math.max(1, baseCell / 2 ** i)),
  );
  return (x, y) => {
    let sum = 0;
    let norm = 0;
    layers.forEach((layer, i) => {
      const w = 1 / 2 ** i;
      sum += layer(x, y) * w;
      norm += w;
    });
    return sum / norm;
  };
}
