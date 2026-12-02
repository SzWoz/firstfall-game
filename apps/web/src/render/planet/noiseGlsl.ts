/**
 * GLSL value noise shared by the ground and water shaders. Visual only.
 *
 * `<prefix>Noise(x)` is smooth value noise on the integer lattice with the hash
 * `fract(q.x q.y q.z (q.x + q.y + q.z))`, `q = 17 fract(i * 0.3183099 + 0.1)` per corner `i`.
 * The per-axis part of the hash is computed once for the two lattice coordinates of each axis
 * and the pairwise products once for the four xy corners, instead of hashing all eight corners
 * from scratch: about half the work, with every corner value evaluated in the same order of
 * operations as the per-corner hash (so the noise is the same).
 */
export function valueNoiseGlsl(prefix: string): string {
  return /* glsl */ `
  float ${prefix}Noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    vec3 a = fract(i * 0.3183099 + 0.1) * 17.0;
    vec3 b = fract((i + 1.0) * 0.3183099 + 0.1) * 17.0;
    float xy00 = a.x * a.y;
    float xy10 = b.x * a.y;
    float xy01 = a.x * b.y;
    float xy11 = b.x * b.y;
    float s00 = a.x + a.y;
    float s10 = b.x + a.y;
    float s01 = a.x + b.y;
    float s11 = b.x + b.y;
    float n000 = fract(xy00 * a.z * (s00 + a.z));
    float n100 = fract(xy10 * a.z * (s10 + a.z));
    float n010 = fract(xy01 * a.z * (s01 + a.z));
    float n110 = fract(xy11 * a.z * (s11 + a.z));
    float n001 = fract(xy00 * b.z * (s00 + b.z));
    float n101 = fract(xy10 * b.z * (s10 + b.z));
    float n011 = fract(xy01 * b.z * (s01 + b.z));
    float n111 = fract(xy11 * b.z * (s11 + b.z));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z);
  }
`;
}
