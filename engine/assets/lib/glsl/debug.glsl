// debug.glsl — Standard DEBUG_MODE diagnostic field visualizers (0 final, 1 dist, 2 normal, 3 id, 4 steps, 5 mask).
// Depends on: common, color.

/// Visualize a 2D/3D signed distance value with interior/exterior tint and isoline contours.
/// @use DEBUG_MODE 1: inspecting SDF sign, zero-set accuracy, and Lipschitz spacing
vec3 debugDistance(float d, float contourFreq) {
  vec3 col = (d > 0.0) ? vec3(0.92, 0.55, 0.28) : vec3(0.26, 0.58, 0.88);
  col *= 1.0 - exp(-5.0 * abs(d));
  col *= 0.82 + 0.18 * cos(d * contourFreq * TAU);
  col = mix(col, vec3(1.0), 1.0 - smoothstep(0.0, 0.012, abs(d)));
  return col;
}

/// Map unit surface normal from [-1, 1]^3 to [0, 1]^3 RGB diagnostic view.
/// @use DEBUG_MODE 2: verifying normal orientation, smoothness, and crease artifacts
vec3 debugNormal(vec3 n) {
  return n * 0.5 + 0.5;
}

/// Deterministic false color for integer/float material or object ID.
/// @use DEBUG_MODE 3: verifying material separation and scene ID assignment
vec3 debugId(float id) {
  if (id < 0.0) return vec3(0.08, 0.09, 0.12);
  return cosinePalette(id * 0.27 + 0.11, vec3(0.5), vec3(0.45), vec3(1.0), vec3(0.0, 0.33, 0.67));
}

/// Heat map for raymarch iteration count normalized by maxSteps.
/// @use DEBUG_MODE 4: locating Lipschitz violations and expensive grazing silhouettes
vec3 debugSteps(float steps, float maxSteps) {
  float t = clamp(steps / max(maxSteps, 1.0), 0.0, 1.0);
  vec3 c0 = vec3(0.06, 0.10, 0.28);
  vec3 c1 = vec3(0.14, 0.66, 0.62);
  vec3 c2 = vec3(0.96, 0.82, 0.24);
  vec3 c3 = vec3(0.92, 0.20, 0.16);
  if (t < 0.33) return mix(c0, c1, t * 3.0);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) * 3.0);
  return mix(c2, c3, (t - 0.66) * 3.0);
}

/// Monochrome mask visualizer with out-of-range warning tints (red > 1, blue < 0).
/// @use DEBUG_MODE 5: inspecting Fresnel, snow/wetness, paper grain, or alpha masks
vec3 debugMask(float m) {
  if (m < 0.0) return vec3(0.1, 0.3, 0.95);
  if (m > 1.0) return vec3(0.95, 0.15, 0.15);
  return vec3(m);
}
