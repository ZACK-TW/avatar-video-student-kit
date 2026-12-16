/**
 * cinematic-post-pipeline.js
 * 零依賴 WebGL2 電影級光學後製與離線子幀累積管線（純原生 GLSL ES 3.00）
 *
 * 綜合吸收 golden-temple/src/core/post.js 與 shanshui/src/engine/engine.js 之核心技術：
 *  1. HDR 浮點緩衝（RGBA16F）＋ 固定子幀索引 k 的 Sub-frame Accumulation（零閃爍）
 *  2. Halton (2,3) 次像素抗鋸齒偏移 + 高斯重建濾波（σ = 0.5px）+ 質數置換 180° 快門時間取樣
 *  3. 7 層 CoD/Unreal Mip-Chain Bloom（第 0 層內建 Karis Average，專門壓制點雲高光閃點 Fireflies）
 *  4. ACES / AgX (Punchy) / 50-50 混合色調映射 + 高光暖暈（Highlight Warmth）
 *  5. Lift / Gamma / Gain 調色 + 暗角 + 微色散 + 依明度衰減 Film Grain + TPDF Dither 防色帶
 *  6. 統一紙材纖維與微滲邊 Pass（支援淺色宣紙／建築紙面點雲，徹底消除數位浮貼感）
 *  7. GPU 直接打包平面 BT.709 YUV 4:2:0（供無頭 FFmpeg 零落地高速串流）
 */
(function (root) {
  'use strict';

  const FULL_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const G = root.ArtisticGLSL;
  const PCG_HASH_FALLBACK = `
float uintToUnit(uint u) { return float(u >> 8u) * (1.0 / 16777216.0); }
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
float hash12i(ivec2 p) { return uintToUnit(pcg3d(uvec3(uint(p.x), uint(p.y), 0x9E3779B9u)).x); }
float hash12(vec2 p) { uvec2 u = floatBitsToUint(p + 0.0); return uintToUnit(pcg3d(uvec3(u.x, u.y, 0x9E3779B9u)).x); }
float hash13(vec3 p) { uvec3 u = floatBitsToUint(p + 0.0); return uintToUnit(pcg3d(u).x); }
`;

  const YUV_HASH_BLOCK = (G && G.MODULES && G.MODULES.hash) ? G.MODULES.hash : PCG_HASH_FALLBACK;

  const NOISE_COMMON = (G && G.HASH_NOISE && G.FBM_WARP && G.PAPER_MATERIAL)
    ? `${G.HASH_NOISE}\n${G.FBM_WARP}\n${G.PAPER_MATERIAL}`
    : `${PCG_HASH_FALLBACK}
float vnoise(vec2 p) {
  vec2 fl = floor(p); ivec2 i = ivec2(fl); vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(hash12i(i), hash12i(i + ivec2(1, 0)), u.x),
    mix(hash12i(i + ivec2(0, 1)), hash12i(i + ivec2(1, 1)), u.x),
    u.y
  );
}
float fbm4(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return s;
}
// 宣紙／建築美術紙靜態纖維場（螢幕空間固定，避免運鏡閃爍）
float paperFiberField(vec2 px) {
  float mottle = fbm4(px * 0.0045) * 0.55 + fbm4(px * 0.018) * 0.30;
  float longFibA = fbm4(vec2(px.x * 0.009, px.y * 0.072) + 3.1) * 0.35;
  float longFibB = fbm4(vec2(px.x * 0.065, px.y * 0.011) + 8.7) * 0.25;
  float tooth = vnoise(px * 0.42 + 19.3) * 0.28;
  return (mottle + longFibA + longFibB + tooth) - 0.86;
}
`;

  // 子幀加權累積（Additive Blend）＋選配 Potree Eye-Dome Lighting (EDL) 深度雕塑陰影
  const ACCUM_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform sampler2D uDepthTex;
uniform vec2 uRes;
uniform float uWeight;
uniform float uEdlStrength;
uniform float uEdlRadius;
uniform float uNear;
uniform float uFar;
out vec4 o;

float linLogDepth(vec2 uv) {
  float d = texture(uDepthTex, uv).r;
  if (d >= 0.9999) return 0.0;
  float ndc = d * 2.0 - 1.0;
  float lin = (2.0 * uNear * uFar) / max(uFar + uNear - ndc * (uFar - uNear), 1e-4);
  return log2(max(lin, 1e-4));
}

void main() {
  vec4 c = texture(uSrc, vUv);
  vec3 rgb = min(max(c.rgb, vec3(0.0)), vec3(60000.0));
  if (any(isnan(rgb))) rgb = vec3(0.0);

  // Potree Eye-Dome Lighting（8 鄰域對數深度差，零法線也能勾勒雕塑輪廓與縫隙遮蔽）
  if (uEdlStrength > 0.001) {
    float centerD = linLogDepth(vUv);
    if (centerD > 0.0) {
      vec2 stepUv = (uEdlRadius * (uRes.x / 1280.0)) / uRes;
      float sum = 0.0;
      for (int i = 0; i < 8; i++) {
        float ang = float(i) * 0.78539816;
        vec2 off = vec2(cos(ang), sin(ang)) * stepUv;
        float nd = linLogDepth(clamp(vUv + off, vec2(0.001), vec2(0.999)));
        if (nd > 0.0) {
          sum += max(0.0, centerD - nd);
        }
      }
      float res = sum * 0.125;
      float shade = max(0.26, exp(-res * 6.5 * uEdlStrength));
      rgb *= shade;
    }
  }

  o = vec4(rgb * uWeight, uWeight);
}`;

  // Bloom Downsample（13-tap CoD / Unreal 濾波器，第 0 層啟用 Karis Average 防點雲閃點）
  const BLOOM_DOWN_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uKaris;
uniform float uThreshold;
out vec4 o;

vec3 sampleSrc(vec2 off) {
  vec3 c = texture(uSrc, vUv + off * uTexel).rgb;
  if (uKaris > 0.5) {
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // 軟門檻萃取高光，同時以 Karis 權重抑制單像素極端亮點（Fireflies）
    float soft = max(l - uThreshold, 0.0);
    float knee = soft / (soft + 0.35);
    c *= knee * (24.0 / (24.0 + l));
  }
  return max(c, vec3(0.0));
}
float kw(vec3 c) {
  return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
}
void main() {
  vec3 a = sampleSrc(vec2(-2.0,  2.0)), b = sampleSrc(vec2(0.0,  2.0)), c = sampleSrc(vec2(2.0,  2.0));
  vec3 d = sampleSrc(vec2(-2.0,  0.0)), e = sampleSrc(vec2(0.0,  0.0)), f = sampleSrc(vec2(2.0,  0.0));
  vec3 g = sampleSrc(vec2(-2.0, -2.0)), h = sampleSrc(vec2(0.0, -2.0)), i = sampleSrc(vec2(2.0, -2.0));
  vec3 j = sampleSrc(vec2(-1.0,  1.0)), k = sampleSrc(vec2(1.0,  1.0));
  vec3 l = sampleSrc(vec2(-1.0, -1.0)), m = sampleSrc(vec2(1.0, -1.0));
  vec3 r;
  if (uKaris > 0.5) {
    vec3 g0 = (a + b + d + e) * 0.25;
    vec3 g1 = (b + c + e + f) * 0.25;
    vec3 g2 = (d + e + g + h) * 0.25;
    vec3 g3 = (e + f + h + i) * 0.25;
    vec3 g4 = (j + k + l + m) * 0.25;
    float w0 = kw(g0), w1 = kw(g1), w2 = kw(g2), w3 = kw(g3), w4 = kw(g4);
    r = (g0 * w0 * 0.125 + g1 * w1 * 0.125 + g2 * w2 * 0.125 + g3 * w3 * 0.125 + g4 * w4 * 0.5)
      / max(w0 * 0.125 + w1 * 0.125 + w2 * 0.125 + w3 * 0.125 + w4 * 0.5, 1e-5);
  } else {
    r = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  o = vec4(max(r, vec3(0.0)), 1.0);
}`;

  // Bloom Upsample（3x3 Tent Filter，Additive 疊加回上一層）
  const BLOOM_UP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uRadius;
out vec4 o;
vec3 s(vec2 off) { return texture(uSrc, vUv + off * uTexel * uRadius).rgb; }
void main() {
  vec3 r = s(vec2(0.0)) * 4.0
    + (s(vec2(-1.0, 0.0)) + s(vec2(1.0, 0.0)) + s(vec2(0.0, -1.0)) + s(vec2(0.0, 1.0))) * 2.0
    + (s(vec2(-1.0, -1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, 1.0)));
  o = vec4(r / 16.0, 1.0);
}`;

  // 靜態紙紋烘焙（開機烘焙一次，零每幀成本）
  const PAPER_BAKE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
out vec4 o;
${NOISE_COMMON}
void main() {
  float f = paperFiberField(vUv * uRes);
  o = vec4(clamp(f * 0.5 + 0.5, 0.0, 1.0), 0.0, 0.0, 1.0);
}`;

  // 最終電影級調色、色調映射、紙材融合與防色帶輸出
  const FINAL_GRADE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uColorTex;
uniform sampler2D uBloomTex;
uniform sampler2D uPaperTex;
uniform vec2 uRes;
uniform float uExposure;
uniform float uBloom;
uniform float uTonemap;      // 0=ACES, 1=AgX-punchy, 2=50/50 Mix, 3=Soft-Paper (淺色紙面保真)
uniform float uPunch;
uniform float uHiWarm;
uniform float uSaturation;
uniform float uContrast;
uniform float uVignette;
uniform float uGrain;
uniform float uChromAb;
uniform float uSharpen;
uniform float uPaperAmt;     // >0 啟用紙纖維質感（適合宣紙／建築白模）
uniform float uInkWick;      // >0 啟用微滲墨邊緣柔和
uniform float uFrame;
uniform vec3 uWB;
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
out vec4 o;

${NOISE_COMMON}

vec3 acesFit(vec3 v) {
  const mat3 inM = mat3(
    0.59719, 0.07600, 0.02840,
    0.35458, 0.90834, 0.13383,
    0.04823, 0.01566, 0.83777
  );
  const mat3 outM = mat3(
    1.60475, -0.10208, -0.00327,
   -0.53108,  1.10813, -0.07276,
   -0.07367, -0.00605,  1.07602
  );
  v = inM * v;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(outM * (a / b), 0.0, 1.0);
}

// AgX (Troy Sobotka / Benjamin Wrensch fit)
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 v) {
  const mat3 m = mat3(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const float mn = -12.47393, mx = 4.026069;
  v = m * v;
  v = clamp(log2(max(v, vec3(1e-10))), mn, mx);
  v = (v - mn) / (mx - mn);
  return agxContrast(v);
}
vec3 agxEotf(vec3 v) {
  const mat3 mi = mat3(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
   -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
   -0.0990297440797205, -0.0989611768448433, 1.15107367264116
  );
  v = mi * v;
  return pow(max(v, vec3(0.0)), vec3(2.2));
}
vec3 agxPunchy(vec3 v) {
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  vec3 pw = vec3(mix(1.0, 1.12, uPunch));
  float sat = mix(1.0, 1.20, uPunch);
  v = pow(max(v, vec3(0.0)), pw);
  return vec3(l) + sat * (v - vec3(l));
}

vec3 toSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uRes;
  vec2 cc = uv - 0.5;
  float r2 = dot(cc, cc);

  // 紙面微滲邊：讓淺色宣紙墨點沿纖維方向輕微吃進紙裡
  if (uInkWick > 0.001) {
    float gx = texture(uPaperTex, uv + vec2(texel.x * 2.0, 0.0)).r - texture(uPaperTex, uv - vec2(texel.x * 2.0, 0.0)).r;
    float gy = texture(uPaperTex, uv + vec2(0.0, texel.y * 2.0)).r - texture(uPaperTex, uv - vec2(0.0, texel.y * 2.0)).r;
    uv += vec2(gx, gy) * uInkWick * 7.0 * texel;
  }

  vec3 col;
  if (uChromAb > 0.0001) {
    vec2 ca = cc * r2 * uChromAb * 4.0;
    col.r = texture(uColorTex, uv - ca).r;
    col.g = texture(uColorTex, uv).g;
    col.b = texture(uColorTex, uv + ca).b;
  } else {
    col = texture(uColorTex, uv).rgb;
  }

  // 墨色毛細微滲（僅在淺紙水墨模式下啟用）
  if (uInkWick > 0.001) {
    vec3 mn = col, acc = vec3(0.0);
    float rad = 1.35 * (uRes.x / 1920.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982 + 0.39;
      vec3 s = texture(uColorTex, uv + vec2(cos(a), sin(a)) * rad * texel).rgb;
      acc += s;
      mn = min(mn, s);
    }
    acc /= 8.0;
    vec3 wick = min(col, mix(acc, mn, 0.35) + 0.02);
    col = mix(col, wick, uInkWick * 0.45);
  }

  // 節制型抗光暈銳化
  if (uSharpen > 0.001) {
    vec3 n = texture(uColorTex, uv + vec2(texel.x, 0.0)).rgb
           + texture(uColorTex, uv - vec2(texel.x, 0.0)).rgb
           + texture(uColorTex, uv + vec2(0.0, texel.y)).rgb
           + texture(uColorTex, uv - vec2(0.0, texel.y)).rgb;
    vec3 d = col - n * 0.25;
    col = max(col + uSharpen * clamp(d, -0.45 * (col + 0.05), 0.45 * (col + 0.05)), vec3(0.0));
  }

  // 疊加 HDR Bloom
  col += texture(uBloomTex, vUv).rgb * uBloom;
  col *= uExposure * uWB;

  // 高光暖化微暈（電影感 Halation）
  if (uHiWarm > 0.001) {
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, col * vec3(1.07, 0.98, 0.87), clamp(lum * 0.26, 0.0, 1.0) * uHiWarm);
  }

  // 色調映射
  vec3 t;
  if (uTonemap > 2.5) {
    // Soft-Paper 模式：保護宣紙與淺灰底色不變暗、不偏移，僅柔和高光尖峰
    t = col / (vec3(1.0) + max(col - vec3(0.88), vec3(0.0)) * 0.85);
    t = clamp(t, 0.0, 1.0);
  } else {
    vec3 tA = acesFit(col * 0.86);
    vec3 tX = agxEotf(agxPunchy(agx(col)));
    t = uTonemap < 0.5 ? tA : (uTonemap < 1.5 ? tX : mix(tA, tX, 0.5));
  }

  // 顯示端調色（Gamma / Gain / Lift / Saturation / Contrast）
  t = pow(max(t, vec3(0.0)), 1.0 / max(uGamma, vec3(0.1)));
  t = t * uGain + uLift * (1.0 - t);
  float luma = dot(t, vec3(0.2126, 0.7152, 0.0722));
  t = vec3(luma) + (t - vec3(luma)) * uSaturation;
  float pivot = uTonemap > 2.5 ? 0.62 : 0.50;
  t = (t - pivot) * uContrast + pivot;

  // 暗角
  float vig = 1.0 - uVignette * smoothstep(0.16, 0.96, r2 * 2.15);
  t *= vig;
  t = clamp(t, 0.0, 1.0);

  // sRGB 轉換（Soft-Paper 已在線性／感知空間微調，其餘從線性 HDR 轉 sRGB）
  vec3 outCol = uTonemap > 2.5 ? t : toSRGB(t);

  // 紙纖維紋理疊加（在深墨處更明顯，與宣紙融為一體）
  if (uPaperAmt > 0.001) {
    float pf = texture(uPaperTex, vUv).r * 2.0 - 1.0;
    float dark = 1.0 - dot(outCol, vec3(0.2126, 0.7152, 0.0722));
    outCol *= 1.0 + uPaperAmt * pf * (0.45 + 1.15 * dark);
  }

  // 依明度衰減的細膩底片顆粒（暗部有空氣感，高光保持純淨）
  if (uGrain > 0.0001) {
    float gr1 = hash13(vec3(gl_FragCoord.xy, uFrame)) - 0.5;
    float gr2 = hash13(vec3(gl_FragCoord.xy * 0.5 + 17.0, uFrame + 3.0)) - 0.5;
    float grainVal = gr1 * 0.6 + gr2 * 0.4;
    outCol += grainVal * uGrain * (1.0 - outCol * 0.7);
  }

  // TPDF 三角分布 Dither（徹底消除深暗漸層與霧氣色帶）
  float d1 = hash13(vec3(gl_FragCoord.xy, uFrame + 11.0)) - 0.5;
  float d2 = hash13(vec3(gl_FragCoord.xy * 1.37 + 7.1, uFrame + 23.0)) - 0.5;
  outCol += (d1 + d2) / 255.0;

  o = vec4(clamp(outCol, 0.0, 1.0), 1.0);
}`;

  // 銳利 2D 文字疊層 Alpha Over 合成（於 Bloom / DoF / Tonemap 之後執行，確保文字 100% 銳利）
  const OVERLAY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uOverlayTex;
out vec4 o;
void main() {
  vec4 c = texture(uOverlayTex, vec2(vUv.x, 1.0 - vUv.y));
  o = c;
}`;

  // GPU 直接打包 BT.709 平面 YUV 4:2:0（供無頭 FFmpeg 零落地串流，頻寬省 62.5%）
  const YUV_PACK_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
uniform sampler2D uSrc;
uniform ivec2 uSize;
out vec4 o;
${YUV_HASH_BLOCK}
vec3 px(int x, int y) {
  return clamp(texelFetch(uSrc, ivec2(x, uSize.y - 1 - y), 0).rgb, 0.0, 1.0);
}
float Yof(vec3 c) {
  return 16.0 + 219.0 * dot(c, vec3(0.2126, 0.7152, 0.0722));
}
float byteAt(int idx) {
  int W = uSize.x, H = uSize.y;
  int npx = W * H;
  float d = (hash12(vec2(float(idx % 4093), float(idx / 4093)) + 0.31) - 0.5)
          + (hash12(vec2(float(idx / 3001), float(idx % 3001)) * 1.7 + 4.2) - 0.5);
  if (idx < npx) {
    return clamp(floor(Yof(px(idx % W, idx / W)) + 0.5 + d * 0.5), 0.0, 255.0);
  }
  int j = idx - npx;
  int q = npx / 4;
  bool isV = j >= q;
  if (isV) j -= q;
  int hw = W / 2;
  int x = (j % hw) * 2, y = (j / hw) * 2;
  vec3 c = (px(x, y) + px(x + 1, y) + px(x, y + 1) + px(x + 1, y + 1)) * 0.25;
  float Yn = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float v = isV ? 128.0 + 224.0 * (c.r - Yn) / 1.5748 : 128.0 + 224.0 * (c.b - Yn) / 1.8556;
  return clamp(floor(v + 0.5 + d * 0.5), 0.0, 255.0);
}
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy);
  int base = (f.y * (uSize.x / 4) + f.x) * 4;
  o = vec4(byteAt(base), byteAt(base + 1), byteAt(base + 2), byteAt(base + 3)) / 255.0;
}`;

  const DEFAULT_POST = {
    exposure: 1.05,
    bloom: 0.14,
    bloomThreshold: 0.55,
    bloomRadius: 0.88,
    tonemap: 2, // 0=ACES, 1=AgX, 2=50/50 Mix, 3=Soft-Paper
    punch: 0.45,
    highlightWarmth: 0.22,
    saturation: 1.04,
    contrast: 1.04,
    temperature: 0.0,
    tint: 0.0,
    lift: [0, 0, 0],
    gamma: [1, 1, 1],
    gain: [1, 1, 1],
    vignette: 0.28,
    grain: 0.008,
    chromAb: 0.0012,
    sharpen: 0.14,
    paperAmt: 0.0,
    inkWick: 0.0,
  };

  function whiteBalance(temp, tint) {
    return [1 + 0.12 * temp + 0.02 * tint, 1 - 0.06 * tint, 1 - 0.14 * temp + 0.02 * tint];
  }

  function compileShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('PostPipeline GLSL Compile Error:\n' + gl.getShaderInfoLog(s));
    }
    return s;
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const p = gl.createProgram();
    gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('PostPipeline GLSL Link Error:\n' + gl.getProgramInfoLog(p));
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u, bind() { gl.useProgram(p); } };
  }

  function createFBO(gl, w, h, { useFloat = true, withDepth = false, withDepthTexture = false } = {}) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const internalFormat = useFloat ? gl.RGBA16F : gl.RGBA8;
    const type = useFloat ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, gl.RGBA, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    let depthRB = null;
    let depthTex = null;
    if (withDepthTexture) {
      depthTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, depthTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
    } else if (withDepth) {
      depthRB = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthRB);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRB);
    }

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(tex);
      if (depthRB) gl.deleteRenderbuffer(depthRB);
      if (depthTex) gl.deleteTexture(depthTex);
      return null;
    }
    return { fb, tex, depthRB, depthTex, w, h, useFloat };
  }

  function deleteFBO(gl, fbo) {
    if (!fbo) return;
    if (fbo.fb) gl.deleteFramebuffer(fbo.fb);
    if (fbo.tex) gl.deleteTexture(fbo.tex);
    if (fbo.depthRB) gl.deleteRenderbuffer(fbo.depthRB);
    if (fbo.depthTex) gl.deleteTexture(fbo.depthTex);
  }

  class CinematicPostPipeline {
    constructor(gl, width, height) {
      this.gl = gl;
      // 啟用 WebGL2 浮點色彩緩衝擴充
      this.extFloat = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
      this.useFloat = Boolean(this.extFloat);

      this.quadVAO = gl.createVertexArray();
      gl.bindVertexArray(this.quadVAO);
      this.quadVBO = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVBO);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      this.progAccum = createProgram(gl, FULL_VS, ACCUM_FS);
      this.progDown = createProgram(gl, FULL_VS, BLOOM_DOWN_FS);
      this.progUp = createProgram(gl, FULL_VS, BLOOM_UP_FS);
      this.progPaper = createProgram(gl, FULL_VS, PAPER_BAKE_FS);
      this.progFinal = createProgram(gl, FULL_VS, FINAL_GRADE_FS);
      this.progYuv = null;
      this.progOverlay = null;
      this.overlayTex = null;

      this.bloomMips = [];
      this.pbos = [];
      this.pboSize = 0;
      this.resize(width, height);
    }

    _disposePBOs() {
      const gl = this.gl;
      for (const b of this.pbos) gl.deleteBuffer(b);
      this.pbos = [];
      this.pboSize = 0;
    }

    resize(w, h) {
      const gl = this.gl;
      this.w = Math.max(4, Math.round(w));
      this.h = Math.max(4, Math.round(h));

      deleteFBO(gl, this.sceneFBO);
      deleteFBO(gl, this.accumFBO);
      deleteFBO(gl, this.paperFBO);
      deleteFBO(gl, this.finalFBO);
      deleteFBO(gl, this.yuvFBO);
      this.yuvFBO = null;
      this._disposePBOs();
      for (const m of this.bloomMips) deleteFBO(gl, m);
      this.bloomMips = [];

      // 優先配置可採樣的 DEPTH_COMPONENT24 紋理（供 Potree EDL 深度陰影）；若驅動不支援自動降級
      this.sceneFBO = createFBO(gl, this.w, this.h, { useFloat: this.useFloat, withDepthTexture: true })
        || createFBO(gl, this.w, this.h, { useFloat: this.useFloat, withDepth: true });
      if (!this.sceneFBO && this.useFloat) {
        this.useFloat = false;
        this.sceneFBO = createFBO(gl, this.w, this.h, { useFloat: false, withDepthTexture: true })
          || createFBO(gl, this.w, this.h, { useFloat: false, withDepth: true });
      }
      this.accumFBO = createFBO(gl, this.w, this.h, { useFloat: this.useFloat, withDepth: false });
      this.paperFBO = createFBO(gl, this.w, this.h, { useFloat: false, withDepth: false });
      this.finalFBO = createFBO(gl, this.w, this.h, { useFloat: false, withDepth: false });

      // 7 層 Bloom Mip Chain
      let bw = this.w, bh = this.h;
      for (let i = 0; i < 7; i++) {
        bw = Math.max(1, Math.ceil(bw / 2));
        bh = Math.max(1, Math.ceil(bh / 2));
        this.bloomMips.push(createFBO(gl, bw, bh, { useFloat: this.useFloat, withDepth: false }));
      }

      // 開機烘焙一次靜態紙纖維紋理
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.paperFBO.fb);
      gl.viewport(0, 0, this.w, this.h);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      this.progPaper.bind();
      gl.uniform2f(this.progPaper.u.uRes, this.w, this.h);
      this._drawQuad();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _drawQuad() {
      const gl = this.gl;
      gl.bindVertexArray(this.quadVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    /** 開始一幀的離線子幀累積 */
    beginFrame() {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFBO.fb);
      gl.viewport(0, 0, this.w, this.h);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    /** 綁定 HDR 場景目標，準備繪製單一子幀 */
    bindSceneTarget() {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFBO.fb);
      gl.viewport(0, 0, this.w, this.h);
    }

    /** 將剛畫好的 HDR 場景子幀以高斯重建權重疊加至 accumFBO（選配 Potree EDL 深度陰影） */
    accumulateSubframe(weight, edlOpts = null) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFBO.fb);
      gl.viewport(0, 0, this.w, this.h);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      this.progAccum.bind();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.tex);
      gl.uniform1i(this.progAccum.u.uSrc, 0);

      const useEdl = Boolean(edlOpts && edlOpts.strength > 0.001 && this.sceneFBO.depthTex);
      if (this.sceneFBO.depthTex) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.depthTex);
        gl.uniform1i(this.progAccum.u.uDepthTex, 1);
      }
      gl.uniform2f(this.progAccum.u.uRes, this.w, this.h);
      gl.uniform1f(this.progAccum.u.uWeight, weight);
      gl.uniform1f(this.progAccum.u.uEdlStrength, useEdl ? edlOpts.strength : 0.0);
      gl.uniform1f(this.progAccum.u.uEdlRadius, (edlOpts && edlOpts.radius) || 1.6);
      gl.uniform1f(this.progAccum.u.uNear, (edlOpts && edlOpts.near) || 0.08);
      gl.uniform1f(this.progAccum.u.uFar, (edlOpts && edlOpts.far) || 120.0);

      this._drawQuad();
      // 明確解除 sceneFBO 顏色與深度紋理綁定，杜絕下一子幀寫入 sceneFBO 時觸發 WebGL2 Feedback Loop
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    }

    /**
     * 完成單幀後製：7 層 Karis Bloom → 色調映射 → 調色 → 紙紋 → 顆粒與 Dither
     * @param {object} postOpts 後製參數（覆寫 DEFAULT_POST）
     * @param {number} frameIndex 影格編號（僅用於極低幅度顆粒與 Dither）
     * @param {boolean} toOffscreen 是否輸出到 finalFBO（供 readYUV 使用）；預設 false 直出畫布
     */
    endFrame(postOpts = {}, frameIndex = 0, toOffscreen = false) {
      const gl = this.gl;
      const P = { ...DEFAULT_POST, ...postOpts };
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);

      // 1. 7 層 Bloom Downsample（第 0 層啟用 Karis Average）
      let inTex = this.accumFBO.tex;
      let inW = this.w, inH = this.h;
      gl.disable(gl.BLEND);
      this.progDown.bind();
      for (let i = 0; i < this.bloomMips.length; i++) {
        const dst = this.bloomMips[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, inTex);
        gl.uniform1i(this.progDown.u.uSrc, 0);
        gl.uniform2f(this.progDown.u.uTexel, 1 / inW, 1 / inH);
        gl.uniform1f(this.progDown.u.uKaris, i === 0 ? 1.0 : 0.0);
        gl.uniform1f(this.progDown.u.uThreshold, P.bloomThreshold);
        this._drawQuad();
        inTex = dst.tex;
        inW = dst.w;
        inH = dst.h;
      }

      // 2. Bloom Upsample 疊加鏈
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.ONE, gl.ONE);
      this.progUp.bind();
      for (let i = this.bloomMips.length - 1; i > 0; i--) {
        const src = this.bloomMips[i];
        const dst = this.bloomMips[i - 1];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform1i(this.progUp.u.uSrc, 0);
        gl.uniform2f(this.progUp.u.uTexel, 1 / src.w, 1 / src.h);
        gl.uniform1f(this.progUp.u.uRadius, P.bloomRadius);
        this._drawQuad();
      }
      gl.disable(gl.BLEND);

      // 3. Final Grade / Tone Mapping / Paper / Film Grain / Dither
      const targetFB = toOffscreen ? this.finalFBO.fb : null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFB);
      gl.viewport(0, 0, this.w, this.h);
      this.progFinal.bind();

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.accumFBO.tex);
      gl.uniform1i(this.progFinal.u.uColorTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomMips[0].tex);
      gl.uniform1i(this.progFinal.u.uBloomTex, 1);

      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.paperFBO.tex);
      gl.uniform1i(this.progFinal.u.uPaperTex, 2);

      const wb = whiteBalance(P.temperature || 0, P.tint || 0);
      gl.uniform2f(this.progFinal.u.uRes, this.w, this.h);
      gl.uniform1f(this.progFinal.u.uExposure, P.exposure);
      gl.uniform1f(this.progFinal.u.uBloom, P.bloom);
      gl.uniform1f(this.progFinal.u.uTonemap, P.tonemap);
      gl.uniform1f(this.progFinal.u.uPunch, P.punch);
      gl.uniform1f(this.progFinal.u.uHiWarm, P.highlightWarmth);
      gl.uniform1f(this.progFinal.u.uSaturation, P.saturation);
      gl.uniform1f(this.progFinal.u.uContrast, P.contrast);
      gl.uniform1f(this.progFinal.u.uVignette, P.vignette);
      gl.uniform1f(this.progFinal.u.uGrain, P.grain);
      gl.uniform1f(this.progFinal.u.uChromAb, P.chromAb);
      gl.uniform1f(this.progFinal.u.uSharpen, P.sharpen);
      gl.uniform1f(this.progFinal.u.uPaperAmt, P.paperAmt);
      gl.uniform1f(this.progFinal.u.uInkWick, P.inkWick);
      gl.uniform1f(this.progFinal.u.uFrame, frameIndex % 1000);
      gl.uniform3f(this.progFinal.u.uWB, wb[0], wb[1], wb[2]);
      gl.uniform3f(this.progFinal.u.uLift, P.lift[0], P.lift[1], P.lift[2]);
      gl.uniform3f(this.progFinal.u.uGamma, P.gamma[0], P.gamma[1], P.gamma[2]);
      gl.uniform3f(this.progFinal.u.uGain, P.gain[0], P.gain[1], P.gain[2]);

      this._drawQuad();
      gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    /**
     * 將高解析 2D Canvas 文字疊層以 Alpha Over 直接合成到最終輸出緩衝（支援畫面顯示與離線 YUV 回讀）
     * 不經點雲散景（DoF）與強 Bloom 污染，確保 1080p 文字 100% 銳利。
     */
    compositeOverlayCanvas(overlayCanvas, toOffscreen = false) {
      if (!overlayCanvas) return;
      const gl = this.gl;
      if (!this.progOverlay) this.progOverlay = createProgram(gl, FULL_VS, OVERLAY_FS);
      if (!this.overlayTex) {
        this.overlayTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      }

      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlayCanvas);

      const targetFB = toOffscreen ? this.finalFBO.fb : null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFB);
      gl.viewport(0, 0, this.w, this.h);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      this.progOverlay.bind();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
      gl.uniform1i(this.progOverlay.u.uOverlayTex, 0);
      this._drawQuad();

      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    _ensureYuvResources() {
      const gl = this.gl;
      if (this.w % 4 !== 0 || this.h % 2 !== 0) {
        throw new Error(`readYUV requires width%4==0 and height%2==0 (got ${this.w}x${this.h})`);
      }
      if (!this.progYuv) this.progYuv = createProgram(gl, FULL_VS, YUV_PACK_FS);
      const pw = this.w / 4;
      const ph = (this.h * 3) / 2;
      if (!this.yuvFBO) this.yuvFBO = createFBO(gl, pw, ph, { useFloat: false, withDepth: false });
      return { pw, ph, byteSize: pw * ph * 4 };
    }

    _renderYuvPass(pw, ph) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.yuvFBO.fb);
      gl.viewport(0, 0, pw, ph);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      this.progYuv.bind();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.finalFBO.tex);
      gl.uniform1i(this.progYuv.u.uSrc, 0);
      gl.uniform2i(this.progYuv.u.uSize, this.w, this.h);
      this._drawQuad();
    }

    /** 將 finalFBO 在 GPU 直接打包為平面 BT.709 yuv420p 位元組（同步版，向下相容） */
    readYUV(outBuf) {
      const gl = this.gl;
      const { pw, ph, byteSize } = this._ensureYuvResources();
      this._renderYuvPass(pw, ph);
      const buf = outBuf || new Uint8Array(byteSize);
      gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return buf;
    }

    /**
     * Triple-PBO + fenceSync 非阻塞回讀（借鏡 dfadify-web/turbo-render）
     * 發起當前幀 GPU→PBO 複製並立即返回，讓 GPU 在背景傳像素時 CPU/GPU 繼續畫下一幀
     */
    enqueueAsyncYUV(slot) {
      const gl = this.gl;
      const { pw, ph, byteSize } = this._ensureYuvResources();
      if (this.pbos.length < 3 || this.pboSize !== byteSize) {
        this._disposePBOs();
        for (let i = 0; i < 3; i++) {
          const b = gl.createBuffer();
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, byteSize, gl.STREAM_READ);
          this.pbos.push(b);
        }
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        this.pboSize = byteSize;
      }
      this._renderYuvPass(pw, ph);
      const pbo = this.pbos[slot % 3];
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      return { slot: slot % 3, sync, byteSize };
    }

    /** 非阻塞輪詢 fence 完成後自 PBO 取出 YUV 緩衝（不鎖死 GPU 管線） */
    async collectAsyncYUV(ticket, outBuf) {
      const gl = this.gl;
      const { slot, sync, byteSize } = ticket;
      while (true) {
        const st = gl.clientWaitSync(sync, 0, 0);
        if (st === gl.ALREADY_SIGNALED || st === gl.CONDITION_SATISFIED) break;
        if (st === gl.WAIT_FAILED) break;
        await new Promise((r) => setTimeout(r, 0));
      }
      gl.deleteSync(sync);
      const buf = outBuf || new Uint8Array(byteSize);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbos[slot]);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, buf);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      return buf;
    }

    dispose() {
      const gl = this.gl;
      this._disposePBOs();
      deleteFBO(gl, this.sceneFBO);
      deleteFBO(gl, this.accumFBO);
      deleteFBO(gl, this.paperFBO);
      deleteFBO(gl, this.finalFBO);
      deleteFBO(gl, this.yuvFBO);
      if (this.overlayTex) gl.deleteTexture(this.overlayTex);
      for (const m of this.bloomMips) deleteFBO(gl, m);
    }
  }

  const api = { CinematicPostPipeline, DEFAULT_POST };
  root.CinematicPostPipeline = CinematicPostPipeline;
  root.CinematicPostDefaults = DEFAULT_POST;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
