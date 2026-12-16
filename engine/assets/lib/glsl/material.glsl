// material.glsl — Studio tactile paper, Beer-Lambert pigment optics, PBR BRDF, and dielectric Fresnel.
// Depends on: common, hash, noise, pattern.

/// Tactile paper surface sample combining macro fiber, tooth, and fine mineral grain.
struct PaperSample {
  vec3 baseColor;
  float fiber;
  float tooth;
  float grain;
};

/// Procedural washi / editorial print paper substrate using PCG-backed fBm.
/// @use ZANDCLASS_01 backgrounds, ink wash paper, print cards
PaperSample samplePaper(vec2 px, float seed, vec3 warmTone) {
  PaperSample ps;
  ps.fiber = fbm(px * 0.018 + vec2(seed * 3.1, 0.0));
  float longFiber = fbm(vec2(px.x * 0.008, px.y * 0.055) + seed);
  ps.tooth = valueNoise(px * 0.35 + seed * 7.0);
  ps.grain = fbm(px * 0.09 + 31.7 + seed);
  ps.baseColor = warmTone
    - (ps.fiber - 0.5) * 0.045
    - (longFiber - 0.5) * 0.025
    - (ps.tooth - 0.5) * 0.020;
  return ps;
}

/// Screen-space static washi / fine-art paper fiber height field centered near 0.
/// @use post-pipeline paper tooth overlay, print unification without camera shimmer
float paperFiberField(vec2 px) {
  float mottle = fbm(px * 0.0045) * 0.55 + fbm(px * 0.018) * 0.30;
  float longFibA = fbm(vec2(px.x * 0.009, px.y * 0.072) + 3.1) * 0.35;
  float longFibB = fbm(vec2(px.x * 0.065, px.y * 0.011) + 8.7) * 0.25;
  float tooth = valueNoise(px * 0.42 + 19.3) * 0.28;
  return (mottle + longFibA + longFibB + tooth) - 0.86;
}

/// Beer-Lambert optical pigment absorption over a paper substrate with edge pooling and grain.
/// @use ink wash, watercolor washes, mineral glazes, translucent layers
vec3 beerLambert(vec3 paper, vec3 absorbance, float edgeGrad, float edgeWeight, float grain, float grainWeight) {
  vec3 absb = max(absorbance, vec3(0.0));
  absb *= max(0.0, 1.0 + edgeGrad * edgeWeight);
  absb *= max(0.0, 1.0 + (grain - 0.5) * grainWeight);
  return paper * exp(-absb);
}

/// Schlick Fresnel approximation for metallic/dielectric specular reflection.
/// @use PBR specular, rim highlights, metallic sheen
vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  float m = clamp(1.0 - cosTheta, 0.0, 1.0);
  float m2 = m * m;
  return F0 + (1.0 - F0) * (m2 * m2 * m);
}

/// Exact unpolarized dielectric Fresnel reflectance in [0, 1], including total internal reflection (TIR).
/// @use water optics, glass refraction, backlit crystal facets
float fresnelDielectric(float cosThetaI, float etaI, float etaT) {
  float ci = clamp(cosThetaI, 0.0, 1.0);
  float sinThetaI2 = max(0.0, 1.0 - ci * ci);
  float eta = etaI / max(etaT, 1e-6);
  float sinThetaT2 = eta * eta * sinThetaI2;
  if (sinThetaT2 >= 1.0) return 1.0;
  float ct = sqrt(max(0.0, 1.0 - sinThetaT2));
  float rs = (etaI * ci - etaT * ct) / max(etaI * ci + etaT * ct, 1e-6);
  float rp = (etaT * ci - etaI * ct) / max(etaT * ci + etaI * ct, 1e-6);
  return 0.5 * (rs * rs + rp * rp);
}

/// GGX / Trowbridge-Reitz microfacet normal distribution function.
/// @use PBR metallic-roughness shading
float ggxD(float ndoth, float roughness) {
  float a = max(roughness * roughness, 0.002);
  float a2 = a * a;
  float d = (ndoth * ndoth) * (a2 - 1.0) + 1.0;
  return a2 * INV_PI / max(d * d, 1e-6);
}

/// Height-correlated Smith-GGX visibility term V = G2 / (4 * ndotv * ndotl).
/// @use PBR specular energy conservation
float smithVisGGX(float ndotv, float ndotl, float roughness) {
  float a = max(roughness * roughness, 0.002);
  float a2 = a * a;
  float gv = ndotl * sqrt(ndotv * ndotv * (1.0 - a2) + a2);
  float gl = ndotv * sqrt(ndotl * ndotl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-6);
}

/// Direct metallic-roughness PBR lighting contribution (linear color space).
/// @use 3D SDF sculptures, architectural materials, studio still life
vec3 shadePBR(vec3 n, vec3 v, vec3 l, vec3 lightCol, vec3 albedo, float metallic, float roughness) {
  vec3 h = normalize(v + l);
  float ndotl = max(dot(n, l), 0.0);
  float ndotv = max(dot(n, v), 1e-4);
  float ndoth = max(dot(n, h), 0.0);
  float vdoth = max(dot(v, h), 0.0);
  vec3 F0 = mix(vec3(0.04), albedo, metallic);
  vec3 F = fresnelSchlick(vdoth, F0);
  float D = ggxD(ndoth, roughness);
  float V = smithVisGGX(ndotv, ndotl, roughness);
  vec3 spec = D * V * F;
  vec3 kd = (1.0 - F) * (1.0 - metallic);
  vec3 diff = kd * albedo * INV_PI;
  return (diff + spec) * lightCol * ndotl;
}

/// Potential-flow streamline around a cylinder of radius R (returns tangent direction and speed).
/// @use streamline engraving prints, aerodynamic/magnetic field editorial diagrams
vec3 streamlineCylinder(vec2 p, float R) {
  float r2 = max(dot(p, p), 1e-5);
  float R2 = R * R;
  float r4 = r2 * r2;
  vec2 vel = vec2(
    1.0 - R2 * (p.x * p.x - p.y * p.y) / r4,
    -2.0 * R2 * p.x * p.y / r4
  );
  float spd = length(vel);
  return vec3(vel / max(spd, 1e-5), spd);
}
