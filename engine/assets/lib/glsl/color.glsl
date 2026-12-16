// color.glsl — Exact IEC 61966-2-1 sRGB transfer, Oklab perceptual mixing, and blackbody radiators.
// Depends on: common.

/// Exact sRGB to linear light decoding (IEC 61966-2-1).
/// @use decoding curated ZANDCLASS_01 hex/sRGB palette colors before lighting
vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

/// Exact linear light to sRGB encoding (IEC 61966-2-1). Apply once after tonemapping.
/// @use final output encoding before TPDF dithering
vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

/// Rec.709 / sRGB relative luminance from linear RGB.
/// @use exposure metering, contrast checks, Karis bloom weights
float luminance(vec3 lin) {
  return dot(lin, vec3(0.2126, 0.7152, 0.0722));
}

/// Linear sRGB to Oklab perceptual color space (Bjorn Ottosson 2020).
/// @use artifact-free gradients, perceptual color interpolation, matching color-system.js OKLCH
/// @see https://bottosson.github.io/posts/oklab/
vec3 linearToOklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  float l_ = sign(l) * pow(abs(l), 1.0 / 3.0);
  float m_ = sign(m) * pow(abs(m), 1.0 / 3.0);
  float s_ = sign(s) * pow(abs(s), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

/// Oklab perceptual color space to linear sRGB (Bjorn Ottosson 2020).
/// @use converting interpolated Oklab colors back to linear light
/// @see https://bottosson.github.io/posts/oklab/
vec3 oklabToLinear(vec3 lab) {
  float l_ = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m_ = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s_ = lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return vec3(
     4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

/// Perceptually uniform linear-RGB color mix through Oklab (avoids muddy midtones).
/// @use sky gradients, poster color ramps, editorial palette blends
vec3 mixOklab(vec3 linA, vec3 linB, float t) {
  return max(oklabToLinear(mix(linearToOklab(linA), linearToOklab(linB), t)), vec3(0.0));
}

/// Approximate linear RGB emission color for blackbody temperature K in [1000, 15000].
/// @use warm lamps, fire, stars, scientific thermal indicators
vec3 blackbodyColor(float kelvin) {
  float t = clamp(kelvin, 1000.0, 15000.0) / 100.0;
  float r = (t <= 66.0) ? 1.0 : clamp(1.292936186 * pow(max(t - 60.0, 0.01), -0.1332047592), 0.0, 1.0);
  float g = (t <= 66.0)
    ? clamp(0.390081579 * log(max(t, 1.0)) - 0.631841444, 0.0, 1.0)
    : clamp(1.129890861 * pow(max(t - 60.0, 0.01), -0.0755148492), 0.0, 1.0);
  float b = (t >= 66.0) ? 1.0
    : ((t <= 19.0) ? 0.0 : clamp(0.543206789 * log(max(t - 10.0, 1.0)) - 1.196254089, 0.0, 1.0));
  return srgbToLinear(vec3(r, g, b));
}
