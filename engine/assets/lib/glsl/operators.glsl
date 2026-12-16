// operators.glsl — SDF boolean, smooth blending, chamfer/stairs, shell, extrude, and revolve operators.
// Depends on: common.

/// Quadratic polynomial smooth minimum of d1 and d2 with smoothing radius k (C1 continuous).
/// @use liquid metaballs, organic joints, soft terrain blends
/// @bound
float smin(float d1, float d2, float k) {
  float h = max(k - abs(d1 - d2), 0.0) / max(k, 1e-6);
  return min(d1, d2) - h * h * k * 0.25;
}

/// Legacy-compatible alias for quadratic smooth union.
/// @use backwards compatibility with v2 studio shaders
/// @bound
float opSmoothUnion(float d1, float d2, float k) {
  return smin(d1, d2, k);
}

/// Cubic polynomial smooth minimum (C2 continuous, smoother specular highlights across seams).
/// @use reflective liquid metal, ceramic joints, studio product blends
/// @bound
float sminCubic(float d1, float d2, float k) {
  float h = max(k - abs(d1 - d2), 0.0) / max(k, 1e-6);
  return min(d1, d2) - h * h * h * k * (1.0 / 6.0);
}

/// Quadratic smooth maximum (smooth intersection) with smoothing radius k.
/// @use soft clipping volumes, rounded intersections
/// @bound
float smax(float d1, float d2, float k) {
  return -smin(-d1, -d2, k);
}

/// Smooth boolean subtraction (carve d2 out of d1) with smoothing radius k.
/// @use carved recesses, rounded cutouts, engraved reliefs
/// @bound
float smoothSubtract(float d1, float d2, float k) {
  return smax(d1, -d2, k);
}

/// Smooth minimum returning vec2(distance, blendFactor in [0, 1]) for seamless material mixing.
/// @use blending two materials across smooth SDF joints
/// @bound
vec2 sminMat(float d1, float d2, float k) {
  float h = clamp(0.5 + 0.5 * (d2 - d1) / max(k, 1e-6), 0.0, 1.0);
  float d = mix(d2, d1, h) - k * h * (1.0 - h);
  return vec2(d, 1.0 - h);
}

/// 45-degree chamfered union of d1 and d2 with chamfer size r (hg_sdf).
/// @use machined edges, architectural corners, bevelled transitions
/// @bound
float opChamferUnion(float d1, float d2, float r) {
  return min(min(d1, d2), (d1 - r + d2) * 0.70710678);
}

/// Stepped architectural union with step size r and n steps (hg_sdf).
/// @use amphitheaters, terraced roofs, stepped pedestals
/// @bound
float opStairsUnion(float d1, float d2, float r, float n) {
  float s = r / max(n, 1.0);
  float u = d2 - r;
  return min(min(d1, d2), 0.5 * (u + d1 + abs(mod(u - d1 + s, 2.0 * s) - s)));
}

/// Round any exact SDF outward by radius r (preserves exactness).
/// @use softening sharp edges, bevels, inflatable silhouettes
/// @exact
float opRound(float d, float r) {
  return d - r;
}

/// Hollow out an SDF into a thin shell of half-thickness thickness (preserves exactness).
/// @use paper layers, hollow bowls, cross-section walls
/// @exact
float opOnion(float d, float thickness) {
  return abs(d) - thickness;
}

/// Exact extrusion of a 2D SDF d2d along Z by half-height h.
/// @use 3D typography, extruded icons, paper diorama standees
/// @exact
float opExtrude(vec3 p, float d2d, float h) {
  vec2 w = vec2(d2d, abs(p.z) - h);
  return min(max(w.x, w.y), 0.0) + length(max(w, 0.0));
}

/// Revolve coordinate mapping around the Y axis with radial offset o (feed result to a 2D SDF).
/// @use vases, bowls, lathe-turned columns, domes
vec2 opRevolve(vec3 p, float o) {
  return vec2(length(p.xz) - o, p.y);
}

/// Exact elongation coordinate warp by half-extents h (feed result to an exact 3D SDF).
/// @use stretching spheres into capsules, boxes into lozenges without distortion
vec3 opElongate(vec3 p, vec3 h) {
  return p - clamp(p, -h, h);
}
