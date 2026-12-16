// pattern.glsl — Alias-free box-filtered patterns, hex grids, Truchet tiles, and print halftone/dither.
// Depends on: common, hash.

/// Box-filtered alias-free checkerboard in [0, 1] (Inigo Quilez), converges to 0.5 at high frequency.
/// @use ground grids, calibration backdrops, technical diagrams without moire
/// @see https://iquilezles.org/articles/checkerfiltering/
float checkerFiltered(vec2 p, vec2 dpdx, vec2 dpdy) {
  vec2 w = abs(dpdx) + abs(dpdy) + vec2(1e-4);
  vec2 i = 2.0 * (abs(fract((p - 0.5 * w) * 0.5) - 0.5) - abs(fract((p + 0.5 * w) * 0.5) - 0.5)) / w;
  return 0.5 - 0.5 * i.x * i.y;
}

/// Box-filtered alias-free 1D stripes in [0, 1] with duty cycle fill in (0, 1).
/// @use technical rulers, scanlines, architectural louvers, print hatching
float stripesFiltered(float x, float dx, float fill) {
  float w = max(abs(dx), 1e-4);
  float x0 = x - 0.5 * w;
  float x1 = x + 0.5 * w;
  float i0 = floor(x0) * fill + min(fract(x0), fill);
  float i1 = floor(x1) * fill + min(fract(x1), fill);
  return clamp((i1 - i0) / w, 0.0, 1.0);
}

/// Box-filtered alias-free 2D grid lines in [0, 1] with relative lineWidth in (0, 1).
/// @use blueprint grids, diagram coordinates, architectural facades
float gridFiltered(vec2 p, vec2 fw, float lineWidth) {
  vec2 w = max(abs(fw), vec2(1e-4));
  vec2 a = p + 0.5 * w;
  vec2 b = p - 0.5 * w;
  vec2 ia = floor(a) * lineWidth + min(fract(a), vec2(lineWidth));
  vec2 ib = floor(b) * lineWidth + min(fract(b), vec2(lineWidth));
  vec2 g = clamp((ia - ib) / w, 0.0, 1.0);
  return 1.0 - (1.0 - g.x) * (1.0 - g.y);
}

/// Hexagonal grid coordinates: returns vec4(local xy in hex cell, integer cell id xy).
/// @use honeycomb diagrams, stochastic hex tiling, stone/mosaic patterns
vec4 hexGrid(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 h = 0.5 * s;
  vec2 a = mod(p, s) - h;
  vec2 b = mod(p - h, s) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = p - gv;
  return vec4(gv, floor(id * 2.0 + 0.5));
}

/// Exact distance from hex cell center to nearest hex edge (0 at edge, 0.5 at center).
/// @use hex borders, honeycombs, bevelled tiles
float hexEdgeDistance(vec2 localHex) {
  vec2 p = abs(localHex);
  float d = max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  return 0.5 - d;
}

/// Stochastic hex-tile triangle barycentric weights and 3 vertex IDs (Mikkelsen 2022) for non-repeating grain.
/// @use seamless washi paper, brushed brass, stone texture without visible tiling
/// @see https://jcgt.org/published/0011/03/05/
void hexTileWeights(vec2 p, out vec3 weights, out ivec2 v1, out ivec2 v2, out ivec2 v3) {
  vec2 sp = p * 3.464101615; // 2*sqrt(3)
  const mat2 gridToSkewed = mat2(1.0, 0.0, -0.57735027, 1.15470054);
  vec2 skewed = gridToSkewed * sp;
  ivec2 baseId = ivec2(floor(skewed));
  vec3 temp = vec3(fract(skewed), 0.0);
  temp.z = 1.0 - temp.x - temp.y;
  if (temp.z > 0.0) {
    weights = vec3(temp.z, temp.y, temp.x);
    v1 = baseId;
    v2 = baseId + ivec2(0, 1);
    v3 = baseId + ivec2(1, 0);
  } else {
    weights = vec3(-temp.z, 1.0 - temp.y, 1.0 - temp.x);
    v1 = baseId + ivec2(1, 1);
    v2 = baseId + ivec2(1, 0);
    v3 = baseId + ivec2(0, 1);
  }
}

/// Signed distance to randomized Truchet quarter-circle arcs in a unit grid.
/// @use decorative borders, editorial dividers, procedural maze patterns
/// @exact
float truchetArcs(vec2 p, float halfWidth) {
  ivec2 id = ivec2(floor(p));
  vec2 gv = fract(p) - 0.5;
  if (hash12i(id) < 0.5) gv.x = -gv.x;
  vec2 q = gv - sign(gv.x + gv.y + 1e-6) * 0.5;
  return abs(length(q) - 0.5) - halfWidth;
}

/// 4x4 Bayer ordered dithering threshold in (0, 1).
/// @use 1-bit print aesthetic, retro fax/newspaper styles, ordered quantization
float bayer4x4(vec2 px) {
  int x = int(mod(floor(px.x), 4.0));
  int y = int(mod(floor(px.y), 4.0));
  int idx = y * 4 + x;
  float m[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (m[idx] + 0.5) / 16.0;
}

/// Rotated Risograph halftone screen mask in [0, 1] with deterministic paper grain jitter.
/// @use Risograph print overlays, editorial shading, screen-print illustrations
float risoHalftone(vec2 px, float density, float angle, float period, float seed) {
  if (density >= 0.92) return 1.0;
  if (density <= 0.02) return 0.0;
  vec2 rp = rot2(angle) * px / max(period, 1e-3);
  float dotVal = 0.5 + 0.25 * (cos(rp.x * TAU) + cos(rp.y * TAU));
  float g = (hash12(floor(px * 0.5) + vec2(seed)) - 0.5) * 0.12;
  float edge = 1.0 - density + g;
  return smoothstep(edge - 0.08, edge + 0.08, dotVal);
}
