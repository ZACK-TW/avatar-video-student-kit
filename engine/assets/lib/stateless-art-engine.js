/**
 * stateless-art-engine.js (v5 - 12 Diverse Stateless WebGL2 Presets + Static Paper Cache + DEBUG_MODE + QUALITY)
 * Track A-2D：100% 無狀態、支援任意 Seek 的 WebGL2 藝術著色引擎
 *
 * 支援 12 種風格：
 *   0. 'ink-wash'         水墨暈染（宣紙 + Beer-Lambert + 解析梯度水痕積邊 + 液態文字折射）
 *   1. 'indigo-wash'      靛青水彩（棉紙 + 疊色水彩暈邊）
 *   2. 'risograph'        孔版雙色錯版（旋轉網點 + 疊印 + 錯位）
 *   3. 'double-exposure'  光學雙重曝光（深底 + 柔和色散 + PCG 流光底片顆粒）
 *   4. 'liquid-metaball'  3D SDF 液態金屬雕塑（4-tap 四面體法線 + 線性 PBR/Oklab + AgX）
 *   5. 'bayer-dither'     1-bit 秩序點陣（復古報紙 / 傳真 / 像素版畫美學）
 *   6. 'thermal-xray'     熱成像／儀器實證（科學熱圖色階 + 盒濾波掃描網格）
 *   7. 'caustic-glass'    水波焦散玻璃（Worley 細胞焦散 + 光學折射色散）
 *   8. 'streamline-press' 和紙流線版畫（向量勢流 + 解析 Curl + 紙纖維順流雕刻 + 朱紅圓柱駐點）
 *   9. 'engraved-patina'  隨機六角雕刻微紋理（Mikkelsen 六角無重複鋪貼 + 凹槽銅綠 + 線性 GGX 高光）
 *  10. 'mineral-agate'    濾波礦物年輪斷層（Footprint-aware 條帶 + Voronoi 晶洞 + Oklab 背光）
 *  11. 'sdf-editorial'    2D 精確距離場圖解海報（盒濾波工程格網 + 精確 2D SDF / 貝茲曲線 + Oklab 漸層）
 *
 * v5 工程升級：
 *  - 靜態紙材底層 FBO 快取（Static Paper Cache）：每組 (width, height, seed) 僅烘焙一次，動畫幀單次查表
 *  - 標準化診斷通道 DEBUG_MODE (0=終圖, 1=距離場, 2=法線/梯度, 3=圖層ID, 4=步進熱力, 5=主遮罩, 6=原始光照項)
 *  - 標準化品質檔位 QUALITY (1=草稿預覽, 2=標準成片, 3=高細節終算)
 *  - @variant QUALITY=1
 *  - @variant QUALITY=2
 *  - @variant QUALITY=3
 *
 * 依賴：先載入 ./glsl-snippets.js（掛載 window.ArtisticGLSL）
 */
(function (root) {
  'use strict';

  const PRESET_IDS = {
    'ink-wash': 0,
    'indigo-wash': 1,
    'risograph': 2,
    'double-exposure': 3,
    'liquid-metaball': 4,
    'bayer-dither': 5,
    'thermal-xray': 6,
    'caustic-glass': 7,
    'streamline-press': 8,
    'engraved-patina': 9,
    'mineral-agate': 10,
    'sdf-editorial': 11,
  };

  const DEBUG_MODE_LABELS = [
    '0: Final Beauty',
    '1: Distance Field',
    '2: Normals / Grad',
    '3: Layer IDs',
    '4: Step / Cost Heat',
    '5: Primary Mask',
    '6: Lighting / Optical',
  ];

  class StatelessArtEngine {
    constructor(canvas, options = {}) {
      const G = root.ArtisticGLSL;
      if (!G) throw new Error('請先載入 lib/glsl-snippets.js');

      this.canvas = canvas;
      this.width = options.width || canvas.width || 1280;
      this.height = options.height || canvas.height || 720;
      this.seed = options.seed !== undefined ? options.seed : 7;
      this.preset = PRESET_IDS[options.preset] !== undefined ? options.preset : 'ink-wash';
      this.debugMode = Number(options.debugMode || 0);
      this.quality = Math.max(1, Math.min(3, Number(options.quality || 2)));
      this.paperCacheEnabled = options.paperCache !== false;
      this._paperCacheKey = '';
      this._paperCacheHits = 0;
      this._paperCacheBakes = 0;

      const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
      if (!gl) throw new Error('此環境不支援 WebGL2');
      this.gl = gl;
      this.vao = G.createFullscreenQuadVAO(gl);

      this.overlayTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

      // 靜態紙材底層 FBO 快取（RGBA8: R=fiber, G=tooth, B=grain, A=longFiber）
      this.paperTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.paperTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      this.paperFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.paperFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.paperTex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      const paperBakeFs = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uRes;
uniform float uSeed;
${G.HASH_NOISE}
${G.FBM_WARP}
void main() {
  vec2 px = vUv * uRes;
  float fiber = clamp(fbm(px * 0.018 + vec2(uSeed * 3.1, 0.0)), 0.0, 1.0);
  float longFiber = clamp(fbm(vec2(px.x * 0.008, px.y * 0.055) + uSeed), 0.0, 1.0);
  float tooth = clamp(valueNoise(px * 0.35 + uSeed * 7.0), 0.0, 1.0);
  float grain = clamp(fbm(px * 0.09 + 31.7 + uSeed), 0.0, 1.0);
  fragColor = vec4(fiber, tooth, grain, longFiber);
}`;
      this.paperBakeProg = G.createProgram(gl, G.FULLSCREEN_VS, paperBakeFs);

      const fsSrc = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uOverlayTex;
uniform sampler2D uPaperTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uProgress;
uniform float uSeed;
uniform int uPreset;
uniform int uDebugMode;
uniform int uQuality;
uniform int uUsePaperCache;

${G.HASH_NOISE}
${G.FBM_WARP}
${G.WORLEY_CAUSTICS}
${G.PAPER_MATERIAL}
${G.OPTICAL_AND_PRINT}
${G.SDF_SHAPES}

PaperSample fetchPaper(vec2 uv, vec2 px, float seed, vec3 warmTone) {
  if (uUsePaperCache == 1) {
    vec4 t = texture(uPaperTex, uv);
    PaperSample ps;
    ps.fiber = t.r;
    ps.tooth = t.g;
    ps.grain = t.b;
    float longFiber = t.a;
    ps.baseColor = warmTone
      - (ps.fiber - 0.5) * 0.045
      - (longFiber - 0.5) * 0.025
      - (ps.tooth - 0.5) * 0.020;
    return ps;
  }
  return samplePaper(px, seed, warmTone);
}

// 解析導數版有機墨場（單次 fbmD 評估同時取得數值與無閃爍梯度）
vec3 organicFieldD(vec2 uv, float t, float seed, float prog) {
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  vec3 dBase = fbmD(p * 1.95 + vec2(seed * 1.3, t * 0.10));
  float f = 0.5 + 0.5 * dBase.x;
  vec2 dfduv = 0.5 * 1.95 * dBase.yz * vec2(aspect, 1.0);

  vec2 v1 = (uv - vec2(0.75, 0.48)) * vec2(1.35, 1.0);
  float r1 = max(length(v1), 1e-4);
  float x1 = r1 - (f - 0.5) * 0.48;
  float e1Hi = 0.42 + 0.56 * prog;
  float b1 = 1.0 - smoothstep(0.05, e1Hi, x1);
  vec2 dx1 = (v1 / r1) * vec2(1.35, 1.0) - dfduv * 0.48;

  vec2 v2 = (uv - vec2(0.28, 0.28)) * vec2(1.2, 1.5);
  float r2 = max(length(v2), 1e-4);
  float x2 = r2 - (f - 0.5) * 0.55;
  float e2Hi = 0.24 + 0.48 * smoothstep(0.12, 0.85, prog);
  float b2 = 1.0 - smoothstep(0.02, e2Hi, x2);
  vec2 dx2 = (v2 / r2) * vec2(1.2, 1.5) - dfduv * 0.55;

  float val = clamp(b1 * 0.92 + b2 * 0.56, 0.0, 1.4);
  float s1 = (x1 > 0.05 && x1 < e1Hi) ? -1.5 / max(e1Hi - 0.05, 1e-4) : 0.0;
  float s2 = (x2 > 0.02 && x2 < e2Hi) ? -1.5 / max(e2Hi - 0.02, 1e-4) : 0.0;
  vec2 grad = dx1 * s1 * 0.92 + dx2 * s2 * 0.56;
  return vec3(val, grad);
}

// 3D SDF 液態金屬雕塑場（Mode 4，採用 C2 sminCubic 平滑高光）
float mapMetaballs(vec3 p, float t) {
  float d = sdSphere(p - vec3(sin(t * 0.9) * 0.65, cos(t * 0.7) * 0.35, 0.0), 0.52);
  d = sminCubic(d, sdSphere(p - vec3(-cos(t * 0.8) * 0.72, sin(t * 1.1) * 0.42, sin(t * 0.6) * 0.3), 0.44), 0.55);
  d = sminCubic(d, sdSphere(p - vec3(cos(t * 0.6) * 0.35, -sin(t * 0.85) * 0.55, cos(t * 0.9) * 0.35), 0.38), 0.52);
  d = sminCubic(d, sdSphere(p - vec3(0.0, 0.0, sin(t * 0.5) * 0.2), 0.35), 0.48);
  return d;
}

// 4-tap 四面體法線（比 6-tap 省 33% SDF 呼叫）
vec3 calcNormalTet(vec3 p, float t) {
  const vec2 k = vec2(1.0, -1.0);
  const float eps = 0.0025;
  return normalize(
    k.xyy * mapMetaballs(p + k.xyy * eps, t) +
    k.yyx * mapMetaballs(p + k.yyx * eps, t) +
    k.yxy * mapMetaballs(p + k.yxy * eps, t) +
    k.xxx * mapMetaballs(p + k.xxx * eps, t)
  );
}

// 六角隨機鋪貼紋理採樣（消除大面積重複感）
float sampleHexGrain(vec2 p) {
  vec3 w; ivec2 v1; ivec2 v2; ivec2 v3;
  hexTileWeights(p, w, v1, v2, v3);
  vec2 o1 = hash22i(v1) * 19.3;
  vec2 o2 = hash22i(v2) * 19.3;
  vec2 o3 = hash22i(v3) * 19.3;
  float g1 = valueNoise(p * 14.0 + o1) * 0.6 + valueNoise(p * 37.0 + o1 * 1.7) * 0.4;
  float g2 = valueNoise(p * 14.0 + o2) * 0.6 + valueNoise(p * 37.0 + o2 * 1.7) * 0.4;
  float g3 = valueNoise(p * 14.0 + o3) * 0.6 + valueNoise(p * 37.0 + o3 * 1.7) * 0.4;
  vec3 wp = pow(w, vec3(3.0));
  wp /= max(wp.x + wp.y + wp.z, 1e-5);
  return g1 * wp.x + g2 * wp.y + g3 * wp.z;
}

void main() {
  vec2 px = vUv * uRes;
  float aspect = uRes.x / max(uRes.y, 1.0);
  vec2 sp = (vUv - 0.5) * vec2(aspect, 1.0);
  float pxWorld = 1.0 / max(uRes.y, 1.0);

  vec3 warmTone = (uPreset == 1) ? vec3(0.960, 0.955, 0.932)
                : (uPreset == 2 || uPreset == 8) ? vec3(0.958, 0.938, 0.892)
                : (uPreset == 11) ? vec3(0.949, 0.933, 0.894)
                : vec3(0.955, 0.938, 0.900);
  PaperSample ps = fetchPaper(vUv, px, uSeed, warmTone);

  vec3 org = organicFieldD(vUv, uTime, uSeed, uProgress);
  float mC = org.x;
  vec2 grad = org.yz * (4.0 / max(uRes.y, 1.0));
  float edge = length(org.yz) * 0.018;

  float calm = smoothstep(0.08, 0.55, uProgress);
  float refractAmt = (1.0 - calm) * 0.018;
  vec2 textUv = vUv + grad * refractAmt * 4.5 + (vec2(ps.fiber, ps.grain) - 0.5) * refractAmt * 0.4;
  vec3 tSample = texture(uOverlayTex, textUv).rgb;

  float mainRev = smoothstep(0.08, 0.45, uProgress - vUv.x * 0.22 + (ps.fiber - 0.5) * 0.12);
  float subRev  = smoothstep(0.24, 0.62, uProgress + (ps.fiber - 0.5) * 0.10);
  float sealRev = smoothstep(0.52, 0.70, uProgress);
  float textInk = tSample.r * mainRev + tSample.g * subRev * 0.78;
  float sealMask = tSample.b * sealRev;

  // 診斷變數（供 DEBUG_MODE 1..6 共用）
  float dbgDist = mC - 0.5;
  vec3 dbgNorm = normalize(vec3(org.yz * 0.08, 1.0));
  float dbgId = (sealMask > 0.2) ? 3.0 : (textInk > 0.15 ? 2.0 : (mC > 0.35 ? 1.0 : 0.0));
  float dbgStepRatio = 0.15;
  float dbgMask = clamp(mC, 0.0, 1.0);
  vec3 dbgLight = vec3(0.5);

  vec3 col;
  bool useLinearPipeline = false;

  if (uPreset == 2) {
    // Risograph 雙色錯版
    vec2 off1 = vec2(2.6, -1.6) / uRes;
    vec2 off2 = vec2(-2.2, 2.1) / uRes;
    float p1 = clamp(organicFieldD(vUv + off1, uTime, uSeed, uProgress).x * 0.72 + texture(uOverlayTex, textUv + off1).r * mainRev * 0.95 + texture(uOverlayTex, textUv + off1).g * subRev * 0.75, 0.0, 1.0);
    float p2 = clamp(smoothstep(0.32, 0.85, organicFieldD(vUv + off2, uTime * 1.15, uSeed + 9.0, uProgress).x) * 0.65 + texture(uOverlayTex, textUv + off2).b * sealRev * 0.98, 0.0, 1.0);
    float cov1 = risoHalftone(px, p1, 0.26, 6.5, uSeed);
    float cov2 = risoHalftone(px, p2, 0.78, 6.5, uSeed + 3.0);
    col = ps.baseColor * mix(vec3(1.0), vec3(0.18, 0.30, 0.52), cov1 * 0.92)
                       * mix(vec3(1.0), vec3(0.88, 0.30, 0.25), cov2 * 0.90);
    dbgMask = cov1;
    dbgLight = vec3(cov1, cov2, 0.0);
  } else if (uPreset == 3) {
    // 光學雙重曝光
    vec2 cShift = grad * 0.014 + vec2(0.0022, 0.0) * (1.0 - calm * 0.7);
    float rCh = texture(uOverlayTex, textUv + cShift).r * mainRev + texture(uOverlayTex, textUv + cShift).g * subRev * 0.72;
    float bCh = texture(uOverlayTex, textUv - cShift).r * mainRev + texture(uOverlayTex, textUv - cShift).g * subRev * 0.72;
    vec3 bg = mix(vec3(0.04, 0.05, 0.08), vec3(0.14, 0.26, 0.38), clamp(mC * 0.85, 0.0, 1.0));
    bg += vec3(0.85, 0.48, 0.28) * pow(clamp(edge * 0.45, 0.0, 1.0), 1.6) * 0.45;
    col = bg + vec3(rCh, textInk, bCh) * vec3(0.96, 0.95, 0.92) * 0.92 + vec3(0.92, 0.28, 0.22) * sealMask * 0.95;
    col += (hash13(vec3(floor(px), floor(uTime * 30.0))) - 0.5) * 0.03;
    dbgLight = bg;
  } else if (uPreset == 4) {
    // 3D SDF 液態金屬雕塑（線性 PBR + Oklab 虹彩 + AgX）
    useLinearPipeline = true;
    int maxSteps = (uQuality == 1) ? 28 : (uQuality == 3 ? 72 : 48);
    vec3 ro = vec3(0.0, 0.0, 2.7), rd = normalize(vec3(sp, -1.35));
    float tRay = 0.0, hit = 0.0;
    int steps = 0;
    for (int i = 0; i < 72; i++) {
      if (i >= maxSteps) break;
      steps = i + 1;
      float d = mapMetaballs(ro + rd * tRay, uTime);
      if (d < max(0.001, 0.0012 * tRay)) { hit = 1.0; break; }
      tRay += d;
      if (tRay > 6.5) break;
    }
    dbgStepRatio = float(steps) / float(maxSteps);
    dbgDist = mapMetaballs(ro + rd * min(tRay, 3.0), uTime);
    col = mixOklab(srgbToLinear(vec3(0.05, 0.06, 0.09)), srgbToLinear(vec3(0.10, 0.14, 0.22)), vUv.y);
    dbgId = (hit > 0.5) ? 4.0 : 0.0;
    if (hit > 0.5) {
      vec3 pos = ro + rd * tRay;
      vec3 N = calcNormalTet(pos, uTime);
      dbgNorm = N;
      vec3 V = -rd;
      vec3 L1 = normalize(vec3(0.75, 0.85, 0.65));
      vec3 L2 = normalize(vec3(-0.7, -0.35, 0.55));
      float fres = fresnelDielectric(max(dot(N, V), 0.0), 1.0, 1.8);
      vec3 irid = srgbToLinear(cosinePalette(fres * 0.85 + pos.y * 0.35 + uTime * 0.1, vec3(0.5), vec3(0.45), vec3(1.0), vec3(0.02, 0.18, 0.35)));
      vec3 lit = shadePBR(N, V, L1, vec3(2.4, 2.3, 2.15), irid, 0.88, 0.18)
               + shadePBR(N, V, L2, vec3(0.65, 1.05, 1.45), irid, 0.88, 0.24)
               + irid * (0.14 + 0.55 * fres);
      col = lit;
      dbgMask = fres;
      dbgLight = lit;
    }
    col = mix(col, srgbToLinear(vec3(0.96, 0.95, 0.92)), textInk * 0.92);
    col = mix(col, srgbToLinear(vec3(0.88, 0.26, 0.22)), sealMask * 0.95);
  } else if (uPreset == 5) {
    // 1-bit Bayer 秩序點陣
    float lum = clamp(1.0 - (mC * 0.72 + textInk * 0.95), 0.0, 1.0);
    float bit = step(bayer4x4(px * 0.5), lum);
    col = mix(vec3(0.09, 0.10, 0.12), ps.baseColor, bit);
    col = mix(col, vec3(0.82, 0.22, 0.18), sealMask * 0.95);
    dbgMask = bit;
  } else if (uPreset == 6) {
    // 熱成像／儀器實證（升級為盒濾波掃描網格，縮放無摩爾紋）
    float heat = clamp(mC * 0.82 + textInk * 0.55 + sealMask * 0.8, 0.0, 1.0);
    col = cosinePalette(heat, vec3(0.52, 0.44, 0.48), vec3(0.48, 0.48, 0.45), vec3(0.85, 0.85, 0.65), vec3(0.75, 0.48, 0.18));
    float grid = gridFiltered(sp * 10.0, vec2(10.0 * pxWorld), 0.035);
    col *= 0.94 + 0.06 * stripesFiltered(px.y * 0.22, 0.22, 0.5);
    col = mix(col, vec3(1.0, 0.96, 0.85), grid * 0.14 + textInk * 0.65);
    dbgMask = heat;
  } else if (uPreset == 7) {
    // 水波焦散玻璃
    float caust = waterCaustic(vUv * vec2(aspect, 1.0), uTime);
    vec2 refr = vec2(caust - 0.3) * 0.012;
    float rT = texture(uOverlayTex, vUv + refr * 1.4).r * mainRev + texture(uOverlayTex, vUv + refr * 1.4).g * subRev * 0.75;
    float gT = texture(uOverlayTex, vUv + refr * 0.8).r * mainRev + texture(uOverlayTex, vUv + refr * 0.8).g * subRev * 0.75;
    float bT = texture(uOverlayTex, vUv - refr * 0.6).r * mainRev + texture(uOverlayTex, vUv - refr * 0.6).g * subRev * 0.75;
    vec3 glassBg = mix(vec3(0.04, 0.12, 0.20), vec3(0.10, 0.34, 0.48), vUv.y) + vec3(0.42, 0.82, 0.96) * caust * 0.65;
    col = glassBg + vec3(rT, gT, bT) * 0.95 + vec3(0.95, 0.32, 0.25) * sealMask;
    dbgMask = caust;
  } else if (uPreset == 8) {
    // v5 新增：和紙流線版畫（Streamline Press — 向量勢流 + 解析 Curl + 朱紅圓柱駐點）
    useLinearPipeline = true;
    vec2 cylCenter = vec2(0.24 * sin(uTime * 0.35), 0.04 * cos(uTime * 0.45));
    float cylR = 0.16;
    vec2 q = sp - cylCenter;
    float dCyl = sdCircle(q, cylR);
    int licSteps = (uQuality == 1) ? 6 : (uQuality == 3 ? 16 : 10);
    vec2 adv = q;
    float licAcc = 0.0;
    float spdAcc = 0.0;
    for (int i = 0; i < 16; i++) {
      if (i >= licSteps) break;
      vec3 fl = streamlineCylinder(adv, cylR);
      vec2 curl = curl2D(adv * 2.2 + vec2(uSeed * 0.3, 0.0), uTime * 0.6) * 0.14;
      vec2 dir = normalize(fl.xy + curl);
      adv += dir * 0.018;
      float streak = valueNoise(vec2(adv.x * 8.0 - uTime * 0.8, adv.y * 42.0 + uSeed));
      licAcc += streak;
      spdAcc += fl.z;
    }
    float lic = licAcc / float(licSteps);
    float meanSpd = spdAcc / float(licSteps);
    // 勢流等值線（流線版畫雕刻線條）
    float psi = q.y * (1.0 - (cylR * cylR) / max(dot(q, q), 1e-4));
    float flowLines = stripesFiltered(psi * 13.0, 13.0 * pxWorld * meanSpd, 0.20);
    float pressInk = clamp(flowLines * 0.62 + (1.0 - lic) * 0.38, 0.0, 1.0);
    vec3 paperLin = srgbToLinear(ps.baseColor);
    vec3 inkLin = srgbToLinear(vec3(0.11, 0.14, 0.19));
    vec3 vermilionLin = srgbToLinear(vec3(0.76, 0.21, 0.15));
    vec3 fieldCol = mixOklab(paperLin, inkLin, pressInk * 0.78 * smoothstep(-0.004, 0.025, dCyl));
    // 朱紅主體圓柱（含精確抗鋸齒邊與紙紋質感）
    float cylMask = 1.0 - smoothstep(-pxWorld * 1.5, pxWorld * 1.5, dCyl);
    vec3 cylShade = vermilionLin * (0.86 + 0.18 * (1.0 - length(q) / cylR) + 0.10 * (ps.grain - 0.5));
    col = mix(fieldCol, cylShade, cylMask);
    col = mix(col, inkLin, textInk * 0.92);
    col = mix(col, vermilionLin, sealMask * 0.94);

    dbgDist = dCyl;
    dbgNorm = normalize(vec3(streamlineCylinder(q, cylR).xy, 0.35));
    dbgId = (cylMask > 0.5) ? 5.0 : (textInk > 0.15 ? 2.0 : 1.0);
    dbgStepRatio = float(licSteps) / 16.0;
    dbgMask = pressInk;
    dbgLight = vec3(meanSpd * 0.5, lic, cylMask);
  } else if (uPreset == 9) {
    // v5 新增：隨機六角雕刻微紋理（Engraved Patina — Mikkelsen 六角無重複鋪貼 + 凹槽銅綠 + 線性 GGX）
    useLinearPipeline = true;
    float grainC = sampleHexGrain(sp * 2.4 + vec2(uSeed * 0.17));
    float e = pxWorld * 1.8;
    float grainX = sampleHexGrain((sp + vec2(e, 0.0)) * 2.4 + vec2(uSeed * 0.17));
    float grainY = sampleHexGrain((sp + vec2(0.0, e)) * 2.4 + vec2(uSeed * 0.17));

    // 雕刻幾何淺浮雕（精確 2D SDF 圓環 + 六角印記 + 貝茲曲線）
    float dRing = abs(sdCircle(sp - vec2(0.28, 0.0), 0.26)) - 0.018;
    float dHex = abs(sdRegularPolygon(rot2(uTime * 0.12) * (sp - vec2(0.28, 0.0)), 0.17, 6)) - 0.012;
    float dBorder = abs(sdRoundedBox(sp, vec2(aspect * 0.44, 0.42), vec4(0.03))) - 0.008;
    float dRelief = min(min(dRing, dHex), dBorder);
    float recess = 1.0 - smoothstep(-0.004, 0.014, dRelief);
    float reliefX = 1.0 - smoothstep(-0.004, 0.014, min(abs(sdCircle((sp + vec2(e, 0.0)) - vec2(0.28, 0.0), 0.26)) - 0.018, abs(sdRegularPolygon(rot2(uTime * 0.12) * ((sp + vec2(e, 0.0)) - vec2(0.28, 0.0)), 0.17, 6)) - 0.012));
    float reliefY = 1.0 - smoothstep(-0.004, 0.014, min(abs(sdCircle((sp + vec2(0.0, e)) - vec2(0.28, 0.0), 0.26)) - 0.018, abs(sdRegularPolygon(rot2(uTime * 0.12) * ((sp + vec2(0.0, e)) - vec2(0.28, 0.0)), 0.17, 6)) - 0.012));

    float hC = grainC * 0.18 - recess * 0.55 - textInk * 0.45;
    vec3 N = normalize(vec3((grainC - grainX) * 2.2 + (reliefX - recess) * 1.4, (grainC - grainY) * 2.2 + (reliefY - recess) * 1.4, 1.0));
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L = normalize(vec3(0.55 * cos(uTime * 0.35), 0.45 + 0.2 * sin(uTime * 0.25), 0.72));

    float patinaMask = clamp(recess * 0.85 + smoothstep(0.58, 0.82, grainC) * 0.32 + textInk * 0.7, 0.0, 1.0);
    vec3 brassLin = srgbToLinear(vec3(0.76, 0.60, 0.33));
    vec3 patinaLin = srgbToLinear(vec3(0.20, 0.43, 0.38));
    vec3 albedo = mixOklab(brassLin, patinaLin, patinaMask);
    float metallic = mix(0.88, 0.08, patinaMask);
    float rough = mix(0.28 + grainC * 0.16, 0.78, patinaMask);

    vec3 lit = shadePBR(N, V, L, vec3(2.5, 2.35, 2.05), albedo, metallic, rough)
             + albedo * (0.14 + 0.10 * (1.0 - recess));
    col = mix(lit, srgbToLinear(vec3(0.78, 0.21, 0.15)), sealMask * 0.92);

    dbgDist = dRelief;
    dbgNorm = N;
    dbgId = (patinaMask > 0.5) ? 6.0 : 4.0;
    dbgStepRatio = 0.35;
    dbgMask = patinaMask;
    dbgLight = lit + vec3(hC * 0.0);
  } else if (uPreset == 10) {
    // v5 新增：濾波礦物年輪斷層（Mineral Agate — Footprint-aware 條帶 + Voronoi 晶洞 + Oklab 背光）
    useLinearPipeline = true;
    vec2 pAg = sp * 1.45;
    float pocketD = sdVesica(rot2(0.32) * (sp - vec2(0.16, -0.02)), 0.38, 0.21);
    float warp = fbmFiltered(pAg * 1.6 + vec2(uSeed * 0.7, uTime * 0.04), pxWorld * 2.3);
    float bandCoord = pocketD * 14.0 + warp * 5.2;
    float bandWave = 0.5 + 0.5 * sin(bandCoord * TAU);
    float fineBand = stripesFiltered(bandCoord * 2.0, 28.0 * pxWorld, 0.42);
    float bandMix = clamp(bandWave * 0.65 + fineBand * 0.35, 0.0, 1.0);

    vec3 cOuter = srgbToLinear(vec3(0.14, 0.21, 0.27));
    vec3 cOchre = srgbToLinear(vec3(0.72, 0.48, 0.24));
    vec3 cCream = srgbToLinear(vec3(0.92, 0.87, 0.78));
    vec3 cQuartz = srgbToLinear(vec3(0.86, 0.90, 0.93));
    vec3 bandCol = mixOklab(mixOklab(cOuter, cOchre, bandMix), cCream, smoothstep(0.65, 0.95, bandWave));

    // 晶洞內部 Voronoi 晶面與背光透射
    float inPocket = 1.0 - smoothstep(-0.012, 0.012, pocketD);
    vec3 vor = voronoi(sp * 16.0 + vec2(uSeed));
    float facet = smoothstep(0.0, 0.14, voronoiBorder(sp * 16.0 + vec2(uSeed)));
    float backlight = exp(-max(-pocketD, 0.0) * 3.2) * (0.65 + 0.35 * vor.z);
    vec3 crystalCol = mixOklab(cOchre * 0.85, cQuartz * (1.25 + 0.45 * backlight), facet * 0.8 + 0.2);

    col = mix(bandCol, crystalCol, inPocket);
    col *= 0.90 + 0.18 * (ps.grain - 0.5);
    col = mix(col, srgbToLinear(vec3(0.96, 0.94, 0.89)), textInk * 0.90);
    col = mix(col, srgbToLinear(vec3(0.80, 0.22, 0.16)), sealMask * 0.95);

    dbgDist = pocketD;
    dbgNorm = normalize(vec3(dFdx(bandCoord) * 12.0, dFdy(bandCoord) * 12.0, 1.0));
    dbgId = (inPocket > 0.5) ? 7.0 : 2.0;
    dbgStepRatio = 0.45;
    dbgMask = inPocket;
    dbgLight = vec3(backlight, facet, bandMix);
  } else if (uPreset == 11) {
    // v5 新增：2D 精確距離場圖解海報（SDF Editorial — 盒濾波格網 + 精確 2D SDF / 貝茲曲線 + Oklab）
    useLinearPipeline = true;
    vec3 bgTop = srgbToLinear(ps.baseColor);
    vec3 bgBot = srgbToLinear(vec3(0.88, 0.85, 0.78));
    vec3 bg = mixOklab(bgTop, bgBot, vUv.y);

    // 盒濾波精密工程格網（縮放完全無摩爾紋）
    float gridMaj = gridFiltered(sp * 4.0, vec2(4.0 * pxWorld), 0.012);
    float gridMin = gridFiltered(sp * 16.0, vec2(16.0 * pxWorld), 0.010);
    vec3 inkLin = srgbToLinear(vec3(0.14, 0.17, 0.22));
    vec3 indigoLin = srgbToLinear(vec3(0.17, 0.34, 0.48));
    vec3 vermLin = srgbToLinear(vec3(0.75, 0.23, 0.17));
    vec3 ochreLin = srgbToLinear(vec3(0.78, 0.58, 0.26));

    col = mix(bg, inkLin, gridMin * 0.07 + gridMaj * 0.15);

    // 精確 2D SDF 幾何組件（右側視覺焦點，避開左側標題區）
    vec2 c0 = vec2(0.30, 0.02);
    float rotA = uTime * 0.25;
    float dOrb = abs(sdCircle(sp - c0, 0.24)) - 0.004;
    float dArc = sdArc(rot2(rotA) * (sp - c0), vec2(sin(1.75), cos(1.75)), 0.24, 0.008);
    float dLens = sdVesica(rot2(-0.45 + 0.15 * sin(uTime * 0.5)) * (sp - c0), 0.24, 0.13);
    float dCurve = sdQuadraticBezier(sp, vec2(-0.52, -0.26), vec2(-0.05, 0.18 * sin(uTime * 0.45)), c0) - 0.005;
    float dNodeA = sdCircle(sp - vec2(-0.52, -0.26), 0.018);
    float dNodeB = sdCircle(sp - c0, 0.022);
    float dFrame = abs(sdRoundedBox(sp, vec2(aspect * 0.46, 0.43), vec4(0.015))) - 0.003;

    float aa = pxWorld * 1.4;
    col = mix(col, mixOklab(indigoLin, ochreLin, 0.35), (1.0 - smoothstep(-aa, aa, dLens)) * 0.22);
    col = mix(col, indigoLin, (1.0 - smoothstep(-aa, aa, abs(dLens) - 0.004)) * 0.85);
    col = mix(col, inkLin, (1.0 - smoothstep(-aa, aa, dOrb)) * 0.45);
    col = mix(col, vermLin, (1.0 - smoothstep(-aa, aa, dArc)) * 0.92);
    col = mix(col, indigoLin, (1.0 - smoothstep(-aa, aa, dCurve)) * 0.88);
    col = mix(col, vermLin, (1.0 - smoothstep(-aa, aa, min(dNodeA, dNodeB))) * 0.95);
    col = mix(col, inkLin, (1.0 - smoothstep(-aa, aa, dFrame)) * 0.35);

    col = mix(col, inkLin, textInk * 0.94);
    col = mix(col, vermLin, sealMask * 0.95);

    dbgDist = min(min(dLens, dArc), dCurve);
    dbgNorm = normalize(vec3(dFdx(dbgDist) * 20.0, dFdy(dbgDist) * 20.0, 1.0));
    dbgId = (dNodeB < 0.0 || dArc < 0.0) ? 5.0 : (dLens < 0.0 ? 3.0 : (textInk > 0.15 ? 2.0 : 0.0));
    dbgStepRatio = 0.10;
    dbgMask = 1.0 - smoothstep(-aa, aa, dLens);
    dbgLight = vec3(gridMaj, 1.0 - smoothstep(-aa, aa, dCurve), 1.0 - smoothstep(-aa, aa, dArc));
  } else {
    // 水墨 (0) / 靛青水彩 (1)
    vec3 bgAbs = (uPreset == 0)
      ? vec3(1.00, 0.96, 0.89) * (mC * 0.95)
      : vec3(1.05, 0.58, 0.26) * (mC * 1.15);
    vec3 typeAbs = vec3(1.05, 1.00, 0.92) * (textInk * 2.25) * (0.90 + 0.22 * ps.grain);
    col = beerLambert(ps.baseColor, bgAbs + typeAbs, edge, 0.85, ps.grain, 0.55 * clamp(mC * 1.8, 0.0, 1.0));
    float stampGrain = smoothstep(0.22, 0.78, ps.grain + 0.15);
    col = mix(col, vec3(0.71, 0.18, 0.14) * (0.92 + 0.14 * ps.tooth), sealMask * (0.78 + 0.22 * stampGrain));
    dbgLight = exp(-(bgAbs + typeAbs));
  }

  // 統一診斷通道輸出（DEBUG_MODE 1..6）
  if (uDebugMode == 1) {
    fragColor = vec4(debugDistance(dbgDist, 8.0), 1.0);
    return;
  } else if (uDebugMode == 2) {
    fragColor = vec4(debugNormal(dbgNorm), 1.0);
    return;
  } else if (uDebugMode == 3) {
    fragColor = vec4(debugId(dbgId), 1.0);
    return;
  } else if (uDebugMode == 4) {
    fragColor = vec4(debugSteps(dbgStepRatio, 1.0), 1.0);
    return;
  } else if (uDebugMode == 5) {
    fragColor = vec4(debugMask(dbgMask), 1.0);
    return;
  } else if (uDebugMode == 6) {
    vec3 lOut = useLinearPipeline ? linearToSrgb(tonemapPbrNeutral(max(dbgLight, vec3(0.0)))) : clamp(dbgLight, 0.0, 1.0);
    fragColor = vec4(lOut, 1.0);
    return;
  }

  if (useLinearPipeline) {
    // 標準線性管線：線性光 -> PBR Neutral / AgX -> sRGB -> 暗角 -> TPDF 抖動
    vec3 mapped = (uPreset == 4 || uPreset == 9) ? tonemapAgX(col) : tonemapPbrNeutral(col);
    vec3 srgb = linearToSrgb(mapped);
    srgb = applyVignette(srgb, vUv, 0.16);
    fragColor = vec4(ditherTPDF(srgb, gl_FragCoord.xy, floor(uTime * 30.0) + uSeed), 1.0);
  } else {
    fragColor = vec4(applyVignette(col, vUv, 0.18), 1.0);
  }
}`;

      this.prog = G.createProgram(gl, G.FULLSCREEN_VS, fsSrc);
    }

    _ensurePaperCache() {
      if (!this.paperCacheEnabled) return;
      const key = `${this.width}x${this.height}:${this.seed}`;
      if (this._paperCacheKey === key) {
        this._paperCacheHits++;
        return;
      }
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.paperTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.width, this.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.paperFbo);
      gl.viewport(0, 0, this.width, this.height);
      gl.bindVertexArray(this.vao);
      this.paperBakeProg.bind();
      gl.uniform2f(this.paperBakeProg.u.uRes, this.width, this.height);
      gl.uniform1f(this.paperBakeProg.u.uSeed, this.seed);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this._paperCacheKey = key;
      this._paperCacheBakes++;
    }

    setOverlayCanvas(sourceCanvas) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    }

    setPreset(presetName) {
      if (PRESET_IDS[presetName] !== undefined) this.preset = presetName;
    }

    setSeed(seed) { this.seed = seed; }
    setDebugMode(mode) { this.debugMode = Math.max(0, Math.min(6, Math.round(Number(mode) || 0))); }
    setQuality(q) { this.quality = Math.max(1, Math.min(3, Math.round(Number(q) || 2))); }
    setPaperCache(enabled) { this.paperCacheEnabled = Boolean(enabled); }
    getStats() {
      return {
        preset: this.preset,
        debugMode: this.debugMode,
        quality: this.quality,
        paperCacheEnabled: this.paperCacheEnabled,
        paperCacheBakes: this._paperCacheBakes,
        paperCacheHits: this._paperCacheHits,
      };
    }

    renderFrame(frame, durationFrames = 180, fps = 30) {
      const gl = this.gl;
      const f = Math.max(0, Math.min(durationFrames - 1, Math.round(frame)));
      this._ensurePaperCache();
      gl.viewport(0, 0, this.width, this.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(this.vao);
      this.prog.bind();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex);
      gl.uniform1i(this.prog.u.uOverlayTex, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.paperTex);
      gl.uniform1i(this.prog.u.uPaperTex, 1);
      gl.uniform2f(this.prog.u.uRes, this.width, this.height);
      gl.uniform1f(this.prog.u.uTime, f / fps);
      gl.uniform1f(this.prog.u.uProgress, f / Math.max(1, durationFrames - 1));
      gl.uniform1f(this.prog.u.uSeed, this.seed);
      gl.uniform1i(this.prog.u.uPreset, PRESET_IDS[this.preset] || 0);
      gl.uniform1i(this.prog.u.uDebugMode, this.debugMode);
      gl.uniform1i(this.prog.u.uQuality, this.quality);
      gl.uniform1i(this.prog.u.uUsePaperCache, this.paperCacheEnabled ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return f;
    }
  }

  StatelessArtEngine.PRESETS = Object.keys(PRESET_IDS);
  StatelessArtEngine.DEBUG_MODE_LABELS = DEBUG_MODE_LABELS;
  root.StatelessArtEngine = StatelessArtEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = StatelessArtEngine;
})(typeof window !== 'undefined' ? window : globalThis);
