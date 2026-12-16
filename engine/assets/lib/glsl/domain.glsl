// domain.glsl — Domain repetition, polar symmetry, plane folding, and Lipschitz-safe twist/bend.
// Depends on: common.

/// Infinite 3D domain repetition with cell spacing s.
/// @use infinite colonnades, architectural grids, repeating crystal arrays
vec3 domRep(vec3 p, vec3 s) {
  return p - s * floor(p / s + 0.5);
}

/// Finite 3D domain repetition with cell spacing s and symmetric count limits lim.
/// @use window rows, finite arrays of pillars, shelf objects
vec3 domRepLim(vec3 p, vec3 s, vec3 lim) {
  return p - s * clamp(floor(p / s + 0.5), -lim, lim);
}

/// Mirrored infinite repetition eliminating seam discontinuity for asymmetric shapes.
/// @use tiled reliefs, interlocking patterns, symmetric facades
vec3 domRepMirror(vec3 p, vec3 s) {
  vec3 id = floor(p / s + 0.5);
  vec3 q = p - s * id;
  vec3 m = mod(id, 2.0) * 2.0 - 1.0;
  return q * (-m);
}

/// Polar sector repetition in 2D around origin with n symmetric sectors.
/// @use radial ornaments, gear teeth, flower petals, sunbursts
vec2 domPolar(vec2 p, float n) {
  float an = TAU / max(n, 1.0);
  float a = mod(atan(p.y, p.x) + 0.5 * an, an) - 0.5 * an;
  return length(p) * vec2(cos(a), sin(a));
}

/// Reflect space across the plane through origin with unit normal n (keeps dot(p, n) >= 0).
/// @use kaleidoscopic symmetry, origami folds, crystalline facets
vec3 domFold(vec3 p, vec3 n) {
  return p - 2.0 * min(0.0, dot(p, n)) * n;
}

/// Twist space around the Y axis by k radians per unit height.
/// Pair with domTwistBound(k, maxRadius) when raymarching to prevent holes!
/// @use twisted columns, DNA helices, sculptural ribbons
vec3 domTwist(vec3 p, float k) {
  float c = cos(k * p.y);
  float s = sin(k * p.y);
  return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
}

/// Safe Lipschitz divisor for domTwist(p, k) inside a cylinder of radius maxR.
/// Divide the twisted SDF by this factor so sphere tracing never overshoots.
/// @use fixing raymarch holes on twisted geometry
float domTwistBound(float k, float maxR) {
  float kr = abs(k) * max(maxR, 0.0);
  return 0.5 * kr + sqrt(1.0 + 0.25 * kr * kr);
}

/// Bend space in the XY plane with curvature k (divide SDF by 1 + |k|*maxY if strongly bent).
/// @use curved arches, bent stems, flexible paper strips
vec3 domBend(vec3 p, float k) {
  float c = cos(k * p.x);
  float s = sin(k * p.x);
  return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z);
}
