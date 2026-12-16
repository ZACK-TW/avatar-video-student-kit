// noise.glsl — Deterministic value, gradient, simplex, analytic-derivative fBm, curl, and Voronoi noise.
// Depends on: common, hash.

/// Smooth 2D value noise in [0, 1] using quintic interpolation and PCG lattice hash.
/// @use paper grain, soft masks, clouds, organic washes
float valueNoise(vec2 p) {
  vec2 fl = floor(p);
  ivec2 i = ivec2(fl);
  vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12i(i + ivec2(0, 0));
  float b = hash12i(i + ivec2(1, 0));
  float c = hash12i(i + ivec2(0, 1));
  float d = hash12i(i + ivec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/// Smooth 2D value noise with analytic derivative: returns vec3(value in [0,1], d/dx, d/dy).
/// @use single-pass normals, slope-aware shading, shimmer-free gradients
vec3 valueNoiseD(vec2 p) {
  vec2 fl = floor(p);
  ivec2 i = ivec2(fl);
  vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = hash12i(i + ivec2(0, 0));
  float b = hash12i(i + ivec2(1, 0));
  float c = hash12i(i + ivec2(0, 1));
  float d = hash12i(i + ivec2(1, 1));
  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = a - b - c + d;
  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
  vec2 grad = du * vec2(k1 + k3 * u.y, k2 + k3 * u.x);
  return vec3(val, grad);
}

/// Unit-length 2D pseudo-random lattice gradient vector from integer cell.
/// @use gradient noise internal lattice
vec2 latticeGrad2(ivec2 i) {
  float a = hash12i(i) * TAU;
  return vec2(cos(a), sin(a));
}

/// 2D Perlin-style gradient noise with analytic derivative: returns vec3(value in ~[-1,1], d/dx, d/dy).
/// @use terrain slopes, ink edge gradients, analytic 2D curl fields
vec3 gradientNoiseD(vec2 p) {
  vec2 fl = floor(p);
  ivec2 i = ivec2(fl);
  vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

  vec2 ga = latticeGrad2(i + ivec2(0, 0));
  vec2 gb = latticeGrad2(i + ivec2(1, 0));
  vec2 gc = latticeGrad2(i + ivec2(0, 1));
  vec2 gd = latticeGrad2(i + ivec2(1, 1));

  float va = dot(ga, f - vec2(0.0, 0.0));
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));

  float val = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd);
  vec2 grad = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
            + du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va);
  return vec3(val, grad);
}

/// 2D Perlin-style gradient noise in ~[-1, 1].
/// @use rolling hills, broad masks, smooth atmospheric density
float gradientNoise(vec2 p) {
  return gradientNoiseD(p).x;
}

/// 2D simplex noise with analytic derivative: returns vec3(value in ~[-1,1], d/dx, d/dy).
/// @use isotropic organic flow, streamline fields, rippling water
vec3 simplexNoiseD(vec2 p) {
  const float K1 = 0.3660254037844386; // (sqrt(3)-1)/2
  const float K2 = 0.2113248654051871; // (3-sqrt(3))/6

  vec2 fl = floor(p + (p.x + p.y) * K1);
  ivec2 i = ivec2(fl);
  vec2 a = p - fl + (fl.x + fl.y) * K2;
  float m = step(a.y, a.x);
  ivec2 o = ivec2(int(m), int(1.0 - m));
  vec2 b = a - vec2(o) + K2;
  vec2 c = a - 1.0 + 2.0 * K2;

  vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
  vec3 h2 = h * h;
  vec3 h4 = h2 * h2;

  vec2 ga = latticeGrad2(i);
  vec2 gb = latticeGrad2(i + o);
  vec2 gc = latticeGrad2(i + ivec2(1, 1));

  float da = dot(ga, a);
  float db = dot(gb, b);
  float dc = dot(gc, c);

  const float scale = 70.0;
  float val = scale * (h4.x * da + h4.y * db + h4.z * dc);
  vec2 grad = scale * (
    h4.x * ga - 8.0 * h2.x * h.x * da * a +
    h4.y * gb - 8.0 * h2.y * h.y * db * b +
    h4.z * gc - 8.0 * h2.z * h.z * dc * c
  );
  return vec3(val, grad);
}

/// 2D simplex noise in ~[-1, 1].
/// @use isotropic flow, lava, turbulence without axis alignment
float simplexNoise(vec2 p) {
  return simplexNoiseD(p).x;
}

/// Legacy-compatible alias for smooth 2D value noise in [0, 1].
/// @use backwards compatibility with v2 studio shaders
float vnoise(vec2 p) {
  return valueNoise(p);
}

/// 5-octave rotated fractal Brownian motion (value noise, range ~[0, 1]).
/// @use paper fiber, clouds, washes, multi-scale terrain
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}

/// 5-octave rotated gradient fBm with exact analytic derivative: vec3(val, d/dx, d/dy).
/// @use analytic curl2D, shimmer-free bump/slope maps, erosion shading
vec3 fbmD(vec2 p) {
  float v = 0.0;
  vec2 d = vec2(0.0);
  float a = 0.5;
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  mat2 m = mat2(1.0, 0.0, 0.0, 1.0);
  for (int i = 0; i < 5; i++) {
    vec3 n = gradientNoiseD(p);
    v += a * n.x;
    d += a * (transpose(m) * n.yz);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    m = (rot * 2.03) * m;
    a *= 0.5;
  }
  return vec3(v, d);
}

/// Footprint-aware anti-aliased fBm that attenuates octaves approaching Nyquist limit.
/// @use zoom-safe terrain grain, moire-free paper fibers, camera dolly shots
float fbmFiltered(vec2 p, float pixelSize) {
  float v = 0.0;
  float a = 0.5;
  float freq = 1.0;
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 6; i++) {
    float fade = 1.0 - smoothstep(0.18, 0.55, pixelSize * freq);
    if (fade <= 0.001) break;
    v += a * fade * valueNoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    freq *= 2.03;
    a *= 0.5;
  }
  return v;
}

/// Ridged multifractal fBm in [0, 1] emphasizing sharp crests.
/// @use mountain ridges, rock veins, tectonic faults, mineral strata
float ridgedFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  float w = 1.0;
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    float n = 1.0 - abs(gradientNoise(p));
    n = n * n * w;
    w = clamp(n * 1.8, 0.0, 1.0);
    v += a * n;
    p = rot * p * 2.03 + vec2(11.3, 23.7);
    a *= 0.5;
  }
  return clamp(v, 0.0, 1.0);
}

/// Billow fBm in [0, 1] emphasizing rounded puffy lobes.
/// @use cumulus clouds, smoke puffs, soft foliage canopies
float billowFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * abs(gradientNoise(p));
    p = rot * p * 2.03 + vec2(7.3, 19.1);
    a *= 0.5;
  }
  return clamp(v, 0.0, 1.0);
}

/// Two-level domain-warped fBm in ~[0, 1].
/// @use ink wash diffusion, marble veins, agate bands, painterly skies
float domainWarp(vec2 p, float t, float seed) {
  vec2 q = vec2(
    fbm(p * 1.9 + vec2(seed * 1.3, t * 0.12)),
    fbm(p * 1.9 + vec2(5.2 + seed * 0.7, -t * 0.10))
  );
  vec2 r = vec2(
    fbm(p * 2.3 + 2.6 * q + vec2(1.7, 9.2) + t * 0.08),
    fbm(p * 2.3 + 2.6 * q + vec2(8.3, 2.8) - t * 0.07)
  );
  return fbm(p * 1.8 + 1.9 * r);
}

/// Divergence-free 2D curl vector field computed analytically from fbmD (zero finite-difference shimmer).
/// @use incompressible flow lines, ink wisps, particle advection, streamline press
vec2 curl2D(vec2 p, float t) {
  vec3 d = fbmD(p + vec2(t * 0.08, t * 0.08));
  return vec2(d.z, -d.y);
}

/// 2D Voronoi returning vec3(F1 distance, F2 distance, cell hash ID).
/// @use cellular foams, stone plates, biome mosaics, crystal pockets
vec3 voronoi(vec2 p) {
  vec2 fl = floor(p);
  ivec2 n = ivec2(fl);
  vec2 f = p - fl;
  float d1 = 8.0;
  float d2 = 8.0;
  float id = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 g = ivec2(i, j);
      vec2 o = hash22i(n + g);
      vec2 r = vec2(g) + o - f;
      float d = dot(r, r);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = hash12i(n + g);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}

/// Constant-width Euclidean distance to nearest Voronoi cell border.
/// @use rock cracks, dry earth fissures, stained glass leading, cellular walls
float voronoiBorder(vec2 p) {
  vec2 fl = floor(p);
  ivec2 n = ivec2(fl);
  vec2 f = p - fl;
  vec2 mr = vec2(0.0);
  ivec2 mg = ivec2(0);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 g = ivec2(i, j);
      vec2 o = hash22i(n + g);
      vec2 r = vec2(g) + o - f;
      float d = dot(r, r);
      if (d < md) {
        md = d;
        mr = r;
        mg = g;
      }
    }
  }
  md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 g = mg + ivec2(i, j);
      vec2 o = hash22i(n + g);
      vec2 r = vec2(g) + o - f;
      if (dot(mr - r, mr - r) > 1e-5) {
        md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
      }
    }
  }
  return md;
}

/// Animated Worley cellular distance field in [0, ~1.4].
/// @use water caustics, organic membranes, glass ripples
float worley(vec2 p, float t) {
  vec2 fl = floor(p);
  ivec2 n = ivec2(fl);
  vec2 f = p - fl;
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      ivec2 g = ivec2(i, j);
      vec2 o = hash22i(n + g);
      o = 0.5 + 0.45 * sin(t * 1.1 + TAU * o);
      vec2 r = vec2(g) + o - f;
      md = min(md, dot(r, r));
    }
  }
  return sqrt(md);
}

/// Dual-layer interference water caustic intensity in [0, 1].
/// @use caustic glass, shallow water floor light, refractive overlays
float waterCaustic(vec2 uv, float t) {
  float w1 = worley(uv * 5.0 + vec2(t * 0.25, -t * 0.15), t);
  float w2 = worley(uv * 7.5 - vec2(t * 0.18, t * 0.22) + 3.1, t * 1.2);
  return pow(clamp(1.0 - abs(w1 - w2) * 1.8, 0.0, 1.0), 4.0);
}
