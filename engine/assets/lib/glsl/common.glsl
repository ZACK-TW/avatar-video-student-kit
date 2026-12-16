// common.glsl — Core math constants, 2D rotation, remapping, and procedural palettes.
// Part of programmatic-video-studio GLSL v5 modular library (GLSL ES 3.00, zero external deps).

/// Mathematical constant pi.
/// @use angles, polar coordinates, periodic motion
const float PI = 3.14159265359;

/// Full circle 2*pi.
/// @use full rotations, wave phase, periodic loops
const float TAU = 6.28318530718;

/// Reciprocal of pi (1/pi).
/// @use Lambertian BRDF normalization, irradiance scaling
const float INV_PI = 0.31830988618;

/// Clamp float to [0, 1].
/// @use blending weights, masks, lighting falloffs
float saturate(float x) {
  return clamp(x, 0.0, 1.0);
}

/// Clamp vec3 to [0, 1].
/// @use linear color clamping, mask clamping
vec3 saturate(vec3 x) {
  return clamp(x, 0.0, 1.0);
}

/// 2x2 counter-clockwise rotation matrix by angle a (radians).
/// @use 2D shape rotation, fBm octave rotation, camera roll
mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

/// Linearly remap x from [inMin, inMax] to [outMin, outMax] without clamping.
/// @use animation timing, parameter normalization, elevation ranges
float remap(float x, float inMin, float inMax, float outMin, float outMax) {
  float denom = max(abs(inMax - inMin), 1e-6) * (inMax >= inMin ? 1.0 : -1.0);
  return outMin + (x - inMin) * (outMax - outMin) / denom;
}

/// Clamped linear remap from [inMin, inMax] to [outMin, outMax].
/// @use safe animation progress, distance masks, fog ramps
float remapClamped(float x, float inMin, float inMax, float outMin, float outMax) {
  float t = clamp((x - inMin) / max(inMax - inMin, 1e-6), 0.0, 1.0);
  return mix(outMin, outMax, t);
}

/// C2-continuous quintic smoothstep (6t^5 - 15t^4 + 10t^3).
/// @use artifact-free noise interpolation, smooth camera easing
float smootherstep(float edge0, float edge1, float x) {
  float t = clamp((x - edge0) / max(edge1 - edge0, 1e-6), 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

/// Smooth cosine procedural color palette (Inigo Quilez).
/// @use iridescent gradients, thermal color ramps, stylized skies
/// @see https://iquilezles.org/articles/palettes/
vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return a + b * cos(TAU * (c * t + d));
}
