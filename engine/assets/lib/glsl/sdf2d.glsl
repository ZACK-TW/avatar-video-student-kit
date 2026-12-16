// sdf2d.glsl — Exact 2D Signed Distance Functions for posters, diagrams, UI, and extrusion profiles.
// Depends on: common.

/// Exact 2D circle SDF of radius r.
/// @use dots, suns, diagram nodes, seals
/// @exact
float sdCircle(vec2 p, float r) {
  return length(p) - r;
}

/// Exact 2D axis-aligned box SDF with half-extents b.
/// @use frames, cards, bars, editorial grids
/// @exact
float sdBox(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

/// Exact 2D rounded box SDF with per-corner radii r = (tr, br, tl, bl).
/// @use UI panels, speech bubbles, stylized callout cards
/// @exact
float sdRoundedBox(vec2 p, vec2 b, vec4 r) {
  r.xy = (p.x > 0.0) ? r.xy : r.zw;
  r.x = (p.y > 0.0) ? r.x : r.y;
  vec2 q = abs(p) - b + r.x;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r.x;
}

/// Exact 2D line segment SDF from a to b (subtract thickness for capsule).
/// @use arrows, connectors, branches, leader lines
/// @exact
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-8), 0.0, 1.0);
  return length(pa - ba * h);
}

/// Exact 2D uneven capsule SDF from (0,0) with radius r1 to (0,h) with radius r2.
/// @use tapered stems, pins, teardrops, pointer needles
/// @exact
float sdUnevenCapsule(vec2 p, float r1, float r2, float h) {
  p.x = abs(p.x);
  float b = (r1 - r2) / max(h, 1e-6);
  float a = sqrt(max(1.0 - b * b, 0.0));
  float k = dot(p, vec2(-b, a));
  if (k < 0.0) return length(p) - r1;
  if (k > a * h) return length(p - vec2(0.0, h)) - r2;
  return dot(p, vec2(a, b)) - r1;
}

/// Exact 2D equilateral triangle SDF of circumradius r.
/// @use play icons, arrowheads, mountain silhouettes, badges
/// @exact
float sdEquilateralTriangle(vec2 p, float r) {
  const float k = 1.73205080757;
  p.x = abs(p.x) - r;
  p.y = p.y + r / k;
  if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) * 0.5;
  p.x -= clamp(p.x, -2.0 * r, 0.0);
  return -length(p) * sign(p.y);
}

/// Exact 2D arbitrary triangle SDF for vertices p0, p1, p2 (any winding).
/// @use origami facets, polygonal illustrations, diagram wedges
/// @exact
float sdTriangle(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / max(dot(e0, e0), 1e-8), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / max(dot(e1, e1), 1e-8), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / max(dot(e2, e2), 1e-8), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(
    min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
        vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
    vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x))
  );
  return -sqrt(d.x) * sign(d.y);
}

/// Exact 2D regular n-gon SDF with circumradius r (n >= 3).
/// @use hexagons, seals, badges, architectural floor plans
/// @exact
float sdRegularPolygon(vec2 p, float r, int n) {
  float an = PI / float(n);
  if (dot(p, p) < 1e-12) return -r * cos(an);
  float a = mod(atan(p.x, p.y) + an, 2.0 * an) - an;
  vec2 qp = length(p) * vec2(sin(abs(a)), cos(a));
  vec2 v = vec2(r * sin(an), r * cos(an));
  vec2 w = qp - vec2(clamp(qp.x, 0.0, v.x), v.y);
  return length(w) * sign(qp.y - v.y);
}

/// Exact 2D n-pointed star SDF with outer radius r and sharpness m in [2, n].
/// @use highlights, compass roses, botanical flowers, editorial ornaments
/// @exact
float sdStar(vec2 p, float r, int n, float m) {
  float an = PI / float(n);
  float en = PI / m;
  vec2 acs = vec2(cos(an), sin(an));
  vec2 ecs = vec2(cos(en), sin(en));
  if (dot(p, p) < 1e-12) return -r * acs.y / max(ecs.y, 1e-6) * sin(en);
  float bn = mod(atan(p.x, p.y), 2.0 * an) - an;
  p = length(p) * vec2(cos(bn), abs(sin(bn)));
  p -= r * acs;
  p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / max(ecs.y, 1e-6));
  return length(p) * sign(p.x);
}

/// Exact 2D circular arc SDF with aperture sc = vec2(sin(a), cos(a)), radius ra, thickness rb.
/// @use radial gauges, progress rings, curved diagram brackets
/// @exact
float sdArc(vec2 p, vec2 sc, float ra, float rb) {
  p.x = abs(p.x);
  return ((sc.y * p.x > sc.x * p.y) ? length(p - sc * ra) : abs(length(p) - ra)) - rb;
}

/// Exact 2D circular pie wedge SDF with aperture sc = vec2(sin(a), cos(a)) and radius r.
/// @use pie charts, radar cones, directional indicators
/// @exact
float sdPie(vec2 p, vec2 sc, float r) {
  p.x = abs(p.x);
  float l = length(p) - r;
  float m = length(p - sc * clamp(dot(p, sc), 0.0, r));
  return max(l, m * sign(sc.y * p.x - sc.x * p.y));
}

/// Exact 2D vesica (lens/leaf) SDF with circle radius r and half-offset d.
/// @use botanical leaves, eyes, petals, optical lenses
/// @exact
float sdVesica(vec2 p, float r, float d) {
  p = abs(p);
  float b = sqrt(max(r * r - d * d, 0.0));
  return ((p.y - b) * d > p.x * b) ? length(p - vec2(0.0, b)) : length(p - vec2(-d, 0.0)) - r;
}

/// Exact 2D crescent moon SDF (circle ra minus offset circle rb at distance d).
/// @use nocturnal illustrations, phase diagrams, editorial emblems
/// @exact
float sdMoon(vec2 p, float d, float ra, float rb) {
  p.y = abs(p.y);
  float a = (ra * ra - rb * rb + d * d) / max(2.0 * d, 1e-6);
  float b = sqrt(max(ra * ra - a * a, 0.0));
  if (d * (p.x * b - p.y * a) > d * d * max(b - p.y, 0.0)) {
    return length(p - vec2(a, b));
  }
  return max(length(p) - ra, -(length(p - vec2(d, 0.0)) - rb));
}

/// Exact 2D rhombus (diamond) SDF with half-axes b.
/// @use flowchart decision nodes, architectural tiles, editorial diamonds
/// @exact
float sdRhombus(vec2 p, vec2 b) {
  p = abs(p);
  vec2 e = vec2(-b.x, b.y);
  float t = clamp(dot(p - vec2(b.x, 0.0), e) / max(dot(e, e), 1e-8), 0.0, 1.0);
  vec2 closest = vec2(b.x, 0.0) + e * t;
  float s = sign(p.x * b.y + p.y * b.x - b.x * b.y);
  return length(p - closest) * s;
}

/// Unsigned distance to 2D quadratic Bezier curve (A, B, C); subtract half-width for a stroke.
/// @use curved arrows, organic stems, calligraphy strokes, data ribbons
/// @exact
float sdQuadraticBezier(vec2 pos, vec2 A, vec2 B, vec2 C) {
  vec2 a = B - A;
  vec2 b = A - 2.0 * B + C;
  vec2 c = a * 2.0;
  vec2 d = A - pos;
  float bb = dot(b, b);
  if (bb < 1e-7) {
    return sdSegment(pos, A, C);
  }
  float kk = 1.0 / bb;
  float kx = kk * dot(a, b);
  float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  float kz = kk * dot(d, a);
  float res = 0.0;
  float p = ky - kx * kx;
  float p3 = p * p * p;
  float q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  float h = q * q + 4.0 * p3;
  if (h >= 0.0) {
    h = sqrt(h);
    vec2 x = (vec2(h, -h) - q) * 0.5;
    vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
    float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    vec2 qv = d + (c + b * t) * t;
    res = dot(qv, qv);
  } else {
    float z = sqrt(-p);
    float v = acos(clamp(q / (p * z * 2.0), -1.0, 1.0)) / 3.0;
    float m = cos(v);
    float n = sin(v) * 1.732050808;
    vec3 t = clamp(vec3(m + m, -n - m, n - m) * z - kx, 0.0, 1.0);
    vec2 q0 = d + (c + b * t.x) * t.x;
    vec2 q1 = d + (c + b * t.y) * t.y;
    vec2 q2 = d + (c + b * t.z) * t.z;
    res = min(min(dot(q0, q0), dot(q1, q1)), dot(q2, q2));
  }
  return sqrt(max(res, 0.0));
}
