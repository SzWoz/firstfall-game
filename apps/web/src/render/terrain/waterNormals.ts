import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  RGBAFormat,
} from 'three';

/**
 * Procedural, seamlessly tiling water normal map (sum of periodic sine waves). Built once at
 * runtime so we don't ship a water texture; scrolling its offset animates the surface.
 */
export function createWaterNormalTexture(size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const waves = [
    { kx: 3, ky: 1, a: 1.0, p: 0.3 },
    { kx: -2, ky: 4, a: 0.7, p: 1.7 },
    { kx: 5, ky: -3, a: 0.45, p: 2.9 },
    { kx: -7, ky: -6, a: 0.25, p: 0.9 },
    { kx: 11, ky: 4, a: 0.15, p: 4.1 },
  ];
  const height = (x: number, y: number) =>
    waves.reduce((h, w) => h + w.a * Math.sin(2 * Math.PI * (w.kx * x + w.ky * y) + w.p), 0);
  const e = 1 / size;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size;
      const y = j / size;
      const dx = (height(x + e, y) - height(x - e, y)) / (2 * e);
      const dy = (height(x, y + e) - height(x, y - e)) / (2 * e);
      const strength = 0.012;
      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (j * size + i) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}
