// tonemap.glsl — Filmic tonemapping (AgX default, Khronos PBR Neutral, ACES), TPDF dither, and vignette.
// Depends on: common, hash, color.

/// AgX default sigmoid approximation on inset log2 domain.
/// @use AgX internal curve
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         -  6.868   * x2 * x
         +  0.4298  * x2
         +  0.1191  * x
         -  0.00232;
}

/// AgX filmic tonemapper (Troy Sobotka / Blender) preserving hue and highlight desaturation.
/// Input: linear HDR RGB >= 0. Output: linear display-referred RGB in [0, 1].
/// @use default tonemapper for cinematic and editorial shaders
vec3 tonemapAgX(vec3 col) {
  const mat3 agxMat = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agxMatInv = mat3(
     1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  vec3 v = agxMat * max(col, vec3(0.0));
  v = clamp(log2(max(v, vec3(1e-6))), minEv, maxEv);
  v = (v - minEv) / (maxEv - minEv);
  v = agxDefaultContrastApprox(v);
  v = agxMatInv * v;
  return clamp(v, 0.0, 1.0);
}

/// AgX Punchy look with gentle contrast and saturation boost.
/// @use high-contrast editorial visuals, dark cinematic shots
vec3 tonemapAgXPunchy(vec3 col) {
  vec3 v = tonemapAgX(col);
  float l = luminance(v);
  v = max(vec3(0.0), mix(vec3(l), v, 1.25));
  return clamp(pow(v, vec3(1.12)), 0.0, 1.0);
}

/// Khronos PBR Neutral tonemapper keeping brand/albedo hues faithful under bright highlights.
/// @use ZANDCLASS_01 exact palette fidelity, UI-adjacent 3D product shots
/// @see https://github.com/KhronosGroup/ToneMapping/tree/main/PBR_Neutral
vec3 tonemapPbrNeutral(vec3 col) {
  col = max(col, vec3(0.0));
  const float startCompression = 0.8 - 0.04;
  const float desaturation = 0.15;
  float x = min(col.r, min(col.g, col.b));
  float offset = (x < 0.08) ? (x - 6.25 * x * x) : 0.04;
  col -= offset;
  float peak = max(col.r, max(col.g, col.b));
  if (peak < startCompression) return clamp(col, 0.0, 1.0);
  float d = 1.0 - startCompression;
  float newPeak = 1.0 - d * d / (peak + d - startCompression);
  col *= newPeak / max(peak, 1e-6);
  float g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return clamp(mix(col, vec3(newPeak), g), 0.0, 1.0);
}

/// Narkowicz fitted ACES filmic curve in [0, 1].
/// @use dramatic HDR blooms, point cloud cinematic look
vec3 tonemapACES(vec3 x) {
  x = max(x, vec3(0.0));
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

/// Triangular-PDF 8-bit dither applied after sRGB encoding to eliminate gradient banding.
/// @use smooth sky ramps, dark film backgrounds, MP4 8-bit delivery
vec3 ditherTPDF(vec3 srgb, vec2 fragCoord, float frameSeed) {
  float n1 = hash13(vec3(floor(fragCoord), frameSeed));
  float n2 = hash13(vec3(floor(fragCoord), frameSeed + 17.0));
  float tri = (n1 + n2 - 1.0) / 255.0;
  return clamp(srgb + tri, 0.0, 1.0);
}

/// Smooth radial vignette attenuation for UV in [0, 1]^2.
/// @use framing focus, cinematic dark borders, editorial print edges
vec3 applyVignette(vec3 col, vec2 uv, float strength) {
  vec2 q = uv - 0.5;
  return col * max(0.0, 1.0 - dot(q, q) * strength);
}
