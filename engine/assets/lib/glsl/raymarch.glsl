// raymarch.glsl — Scene-contract sphere tracing, tetrahedral normals, soft shadows, AO, and thickness.
// Depends on: common.
// Scene contract: define `vec2 map(vec3 p)` returning vec2(distance, materialId).

vec2 map(vec3 p);

/// 4-tap tetrahedral surface normal (33% fewer map() calls than 6-tap central differences).
/// @use raymarched lighting, Fresnel reflections, normal debug view
vec3 calcNormal(vec3 p, float eps) {
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * map(p + k.xyy * eps).x +
    k.yyx * map(p + k.yyx * eps).x +
    k.yxy * map(p + k.yxy * eps).x +
    k.xxx * map(p + k.xxx * eps).x
  );
}

/// Sphere tracing with distance-relative hit threshold; returns vec3(t, materialId, steps).
/// @use 3D SDF scenes, sculpture rendering, step-heat diagnostics
vec3 raymarch(vec3 ro, vec3 rd, float tMin, float tMax, float stepScale) {
  float t = tMin;
  float matId = -1.0;
  int steps = 0;
  for (int i = 0; i < 128; i++) {
    steps = i + 1;
    vec2 h = map(ro + rd * t);
    float eps = max(0.0005, 0.0012 * t);
    if (h.x < eps) {
      matId = h.y;
      break;
    }
    t += h.x * stepScale;
    if (t > tMax) break;
  }
  return vec3(t, matId, float(steps));
}

/// Improved penumbra soft shadow along light direction rd with sharpness k (Inigo Quilez).
/// @use grounded studio shadows, sunlit terrain, sculptural depth
/// @see https://iquilezles.org/articles/rmshadows/
float softShadow(vec3 ro, vec3 rd, float tMin, float tMax, float k) {
  float res = 1.0;
  float ph = 1e10;
  float t = tMin;
  for (int i = 0; i < 48; i++) {
    float h = map(ro + rd * t).x;
    if (h < 0.0005) return 0.0;
    float y = (h * h) / max(2.0 * ph, 1e-6);
    float d = sqrt(max(h * h - y * y, 0.0));
    res = min(res, k * d / max(0.0001, t - y));
    ph = h;
    t += clamp(h, 0.01, 0.25);
    if (t > tMax) break;
  }
  return clamp(res, 0.0, 1.0);
}

/// 5-tap multi-scale SDF ambient occlusion in [0, 1].
/// @use contact shadows, crevice darkening, sculptural clarity
float calcAO(vec3 p, vec3 n) {
  float occ = 0.0;
  float sca = 1.0;
  for (int i = 0; i < 5; i++) {
    float h = 0.02 + 0.14 * float(i) / 4.0;
    float d = map(p + n * h).x;
    occ += (h - d) * sca;
    sca *= 0.72;
  }
  return clamp(1.0 - 2.6 * occ, 0.0, 1.0);
}

/// Estimate local SDF thickness along -n for subsurface scattering and backlit translucency.
/// @use backlit agate, wax, jade, paper translucency
float sdfThickness(vec3 p, vec3 n, float maxDist) {
  float acc = 0.0;
  for (int i = 1; i <= 5; i++) {
    float h = maxDist * float(i) / 5.0;
    float d = map(p - n * h).x;
    acc += max(0.0, h + d);
  }
  return clamp(1.0 - acc / max(maxDist * 1.5, 1e-5), 0.0, 1.0);
}
