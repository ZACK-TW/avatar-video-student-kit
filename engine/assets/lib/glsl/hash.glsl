// hash.glsl — Bit-exact integer PCG hashes and deterministic screen-space dither.
// Replaces non-portable fract(sin(...)) hashes so Windows/macOS/ANGLE/GPU outputs match bit-for-bit.

/// Convert unsigned 32-bit integer to unit float in [0, 1).
/// @use hash normalization
float uintToUnit(uint u) {
  return float(u >> 8u) * (1.0 / 16777216.0);
}

/// 3D PCG integer hash (Jarzynski & Olano 2020), bit-exact across GPUs.
/// @use deterministic PRNG, procedural grain, particle seeds
/// @see https://jcgt.org/published/0009/03/02/
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

/// 4D PCG integer hash (Jarzynski & Olano 2020), bit-exact across GPUs.
/// @use 3D+time jitter, multi-channel procedural variation
/// @see https://jcgt.org/published/0009/03/02/
uvec4 pcg4d(uvec4 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.w;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v.w += v.y * v.z;
  return v;
}

/// Deterministic scalar hash from integer 2D lattice cell in [0, 1).
/// @use value noise lattice, tile variation, grid cell IDs
float hash12i(ivec2 p) {
  return uintToUnit(pcg3d(uvec3(uint(p.x), uint(p.y), 0x9E3779B9u)).x);
}

/// Deterministic vec2 hash from integer 2D lattice cell in [0, 1)^2.
/// @use Voronoi feature points, gradient noise lattice, hex jitter
vec2 hash22i(ivec2 p) {
  uvec3 h = pcg3d(uvec3(uint(p.x), uint(p.y), 0x85EBCA6Bu));
  return vec2(uintToUnit(h.x), uintToUnit(h.y));
}

/// Deterministic vec3 hash from integer 3D lattice cell in [0, 1)^3.
/// @use 3D Voronoi, volumetric jitter, 3D particle scatter
vec3 hash33i(ivec3 p) {
  uvec3 h = pcg3d(uvec3(uint(p.x), uint(p.y), uint(p.z)));
  return vec3(uintToUnit(h.x), uintToUnit(h.y), uintToUnit(h.z));
}

/// Bit-exact 1D float hash in [0, 1).
/// @use 1D procedural seeds, line variation, audio-visual phase jitter
float hash11(float p) {
  uint u = floatBitsToUint(p + 0.0);
  return uintToUnit(pcg3d(uvec3(u, 0x6C078965u, 0x9E3779B9u)).x);
}

/// Bit-exact 2D-to-1D float hash in [0, 1) supporting both integer cells and fractional UVs.
/// @use paper tooth, film grain, halftone jitter, procedural masks
float hash12(vec2 p) {
  uvec2 u = floatBitsToUint(p + 0.0);
  return uintToUnit(pcg3d(uvec3(u.x, u.y, 0x9E3779B9u)).x);
}

/// Bit-exact 3D-to-1D float hash in [0, 1).
/// @use spatio-temporal grain, volumetric dithering, 3D masks
float hash13(vec3 p) {
  uvec3 u = floatBitsToUint(p + 0.0);
  return uintToUnit(pcg3d(u).x);
}

/// Bit-exact 2D-to-2D float hash in [0, 1)^2.
/// @use 2D jitter, stochastic sampling, Worley feature offsets
vec2 hash22(vec2 p) {
  uvec2 u = floatBitsToUint(p + 0.0);
  uvec3 h = pcg3d(uvec3(u.x, u.y, 0x85EBCA6Bu));
  return vec2(uintToUnit(h.x), uintToUnit(h.y));
}

/// Bit-exact 3D-to-3D float hash in [0, 1)^3.
/// @use 3D color variation, 3D scatter, volumetric offsets
vec3 hash33(vec3 p) {
  uvec3 u = floatBitsToUint(p + 0.0);
  uvec3 h = pcg3d(u);
  return vec3(uintToUnit(h.x), uintToUnit(h.y), uintToUnit(h.z));
}

/// Interleaved gradient noise in [0, 1) (Jimenez 2014) for low-discrepancy screen-space dithering.
/// @use raymarch start jitter, shadow dithering, banding suppression
/// @see http://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare
float interleavedGradientNoise(vec2 fragCoord) {
  return fract(52.9829189 * fract(dot(fragCoord, vec2(0.06711056, 0.00583715))));
}

/// R2 quasirandom 2D sequence offset for index n in [0, 1)^2 (Martin Roberts).
/// @use deterministic AA supersampling, soft DOF disk sampling
/// @see https://extremelearning.com.au/unreasonable-effectiveness-of-quasirandom-sequences/
vec2 r2Sequence(int n) {
  const vec2 alpha = vec2(0.7548776662466927, 0.5698402909980532);
  return fract(vec2(0.5) + float(n) * alpha);
}
