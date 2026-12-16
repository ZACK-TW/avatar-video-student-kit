// sdf3d.glsl — Verified 3D Signed Distance Functions for raymarched sculpture, architecture, and product visuals.
// Depends on: common.

/// Exact 3D sphere SDF of radius r.
/// @use metaballs, planets, botanical berries, studio spheres
/// @exact
float sdSphere(vec3 p, float r) {
  return length(p) - r;
}

/// Exact 3D axis-aligned box SDF with half-extents b.
/// @use architectural masses, pedestals, books, mechanical blocks
/// @exact
float sdBox(vec3 p, vec3 b) {
  vec3 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

/// Exact 3D rounded box SDF with half-extents b and corner radius r.
/// @use ceramic vessels, device bodies, soft architectural slabs
/// @exact
float sdRoundBox(vec3 p, vec3 b, float r) {
  vec3 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}

/// Exact 3D hollow box wireframe SDF with half-extents b and strut thickness e.
/// @use exhibition frames, architectural scaffolding, technical bounding cages
/// @exact
float sdBoxFrame(vec3 p, vec3 b, float e) {
  p = abs(p) - b;
  vec3 q = abs(p + e) - e;
  return min(
    min(
      length(max(vec3(p.x, q.y, q.z), 0.0)) + min(max(p.x, max(q.y, q.z)), 0.0),
      length(max(vec3(q.x, p.y, q.z), 0.0)) + min(max(q.x, max(p.y, q.z)), 0.0)
    ),
    length(max(vec3(q.x, q.y, p.z), 0.0)) + min(max(q.x, max(q.y, p.z)), 0.0)
  );
}

/// Exact 3D torus SDF in XZ plane with major radius t.x and minor radius t.y.
/// @use rings, handles, orbitals, ceramic rims
/// @exact
float sdTorus(vec3 p, vec2 t) {
  vec2 q = vec2(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

/// Exact 3D capped torus SDF in XY plane with aperture sc = vec2(sin(a), cos(a)), major ra, minor rb.
/// @use arches, ribs, C-clamps, partial rings
/// @exact
float sdCappedTorus(vec3 p, vec2 sc, float ra, float rb) {
  p.x = abs(p.x);
  float k = (sc.y * p.x > sc.x * p.y) ? dot(p.xy, sc) : length(p.xy);
  return sqrt(max(dot(p, p) + ra * ra - 2.0 * ra * k, 0.0)) - rb;
}

/// Exact 3D infinite plane SDF with unit normal n and offset h.
/// @use studio floors, water planes, cutaway sections
/// @exact
float sdPlane(vec3 p, vec3 n, float h) {
  return dot(p, n) + h;
}

/// Exact 3D capsule SDF between endpoints a and b with radius r.
/// @use limbs, struts, molecular bonds, organic branches
/// @exact
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h) - r;
}

/// Exact vertical 3D capsule SDF from (0,0,0) to (0,h,0) with radius r.
/// @use columns, posts, pills, stylized figures
/// @exact
float sdVerticalCapsule(vec3 p, float h, float r) {
  p.y -= clamp(p.y, 0.0, h);
  return length(p) - r;
}

/// Exact vertical capped cylinder SDF of half-height h and radius r.
/// @use pillars, drums, architectural drums, lenses
/// @exact
float sdCylinder(vec3 p, float h, float r) {
  vec2 d = abs(vec2(length(p.xz), p.y)) - vec2(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0));
}

/// Exact vertical capped cone (frustum) SDF of half-height h, bottom radius r1, top radius r2.
/// @use tapered columns, lamp shades, chimneys, architectural spires
/// @exact
float sdCappedCone(vec3 p, float h, float r1, float r2) {
  vec2 q = vec2(length(p.xz), p.y);
  vec2 k1 = vec2(r2, h);
  vec2 k2 = vec2(r2 - r1, 2.0 * h);
  vec2 ca = vec2(q.x - min(q.x, (q.y < 0.0) ? r1 : r2), abs(q.y) - h);
  vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / max(dot(k2, k2), 1e-8), 0.0, 1.0);
  float s = (cb.x < 0.0 && ca.y < 0.0) ? -1.0 : 1.0;
  return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
}

/// Exact vertical round cone SDF from y=0 (radius r1) to y=h (radius r2).
/// @use organic stems, droplets, tapered limbs, smooth funnels
/// @exact
float sdRoundCone(vec3 p, float r1, float r2, float h) {
  float b = (r1 - r2) / max(h, 1e-6);
  float a = sqrt(max(1.0 - b * b, 0.0));
  vec2 q = vec2(length(p.xz), p.y);
  float k = dot(q, vec2(-b, a));
  if (k < 0.0) return length(q) - r1;
  if (k > a * h) return length(q - vec2(0.0, h)) - r2;
  return dot(q, vec2(a, b)) - r1;
}

/// Exact 3D regular octahedron SDF of half-size s.
/// @use crystal facets, polyhedral monuments, geometric markers
/// @exact
float sdOctahedron(vec3 p, float s) {
  p = abs(p);
  float m = p.x + p.y + p.z - s;
  vec3 q;
  if (3.0 * p.x < m) q = p.xyz;
  else if (3.0 * p.y < m) q = p.yzx;
  else if (3.0 * p.z < m) q = p.zxy;
  else return m * 0.57735027;
  float k = clamp(0.5 * (q.z - q.y + s), 0.0, s);
  return length(vec3(q.x, q.y - s + k, q.z - k));
}

/// Safe lower-bound 3D gyroid minimal surface SDF with spatial frequency scale and shell thickness.
/// @use porous bone/sponge structures, metamaterials, organic lattices
/// @bound
float sdGyroid(vec3 p, float scale, float thickness) {
  vec3 sp = p * scale;
  float g = dot(sin(sp), cos(sp.zxy));
  // Max gradient norm of dot(sin(x), cos(zxy)) is sqrt(3) ~ 1.732 -> divide by 1.8 for safe Lipschitz <= 1
  return (abs(g) / (scale * 1.8)) - thickness;
}
