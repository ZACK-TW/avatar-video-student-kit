/**
 * pointcloud-engine.js
 * 電影級全功能 WebGL2 GPU 點雲引擎（零外部依賴、100% 無狀態確定性、支援任意 Seek 與離線子幀累積）
 *
 * 綜合吸收 golden-temple / shanshui / cook 的核心光學與結構方法：
 *  1. 100% GPU Vertex Shader 驅動（支援 50,000–100,000+ 微粒，免除每幀 CPU 迴圈瓶頸）
 *  2. 物理法線打光（主光＋半球天光＋逆光 Rim）＋ Henyey-Greenstein 大氣透視霧＋能量守恆光學散景
 *  3. 離線子幀累積（spp = 1 預覽 / spp = 4–8 電影母帶：真 180° 快門動態模糊＋Halton 零閃爍 AA＋薄透鏡景深）
 *  4. 內建 8 大多元風格預設（涵蓋深空光學、夕陽水岸城市、宣紙水墨山水、LiDAR 測繪、建築白模、奇異吸引子、3D 文字凝聚、圖片深度浮雕）
 *  5. 開放完整生成器 API（PointCloudGenerators）：支援任意繁中/英文文字、任意上傳圖片、參數曲面與自訂數據點陣列
 *
 * 依賴：先載入 ./cinematic-camera.js 與 ./cinematic-post-pipeline.js
 */
(function (root) {
  'use strict';

  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clamp01 = (v) => clamp(v, 0, 1);

  function createRng(seed = 1) {
    let a = (seed >>> 0) || 1;
    const next = () => {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.range = (lo, hi) => lo + (hi - lo) * next();
    next.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * next());
    next.gauss = () => {
      const u1 = Math.max(1e-7, next());
      const u2 = next();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };
    return next;
  }

  function hash2(x, y) {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }
  function smoothNoise2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy);
    const c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function fbm2(x, y, oct = 4) {
    let s = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < oct; i++) {
      s += amp * smoothNoise2(x * freq, y * freq);
      freq *= 2.03;
      amp *= 0.5;
    }
    return s;
  }

  function norm3(x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }

  // ---- Shaders ----
  const BACKDROP_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  // 電影大氣天球背景（視線光線方向＋低角度太陽盤＋Mie 前向輝光＋宣紙暖底）
  const BACKDROP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uCamFwd, uCamRight, uCamUp;
uniform float uTanHalfFov, uAspect;
uniform vec3 uSkyZenith, uSkyHorizon, uSkyGround;
uniform vec3 uSunDir, uSunGlowCol;
uniform float uSunIntensity, uSunDiscSize, uMieG;
uniform float uPaperMode; // 1.0 = 淺色宣紙／建築紙面
out vec4 o;
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 dir = normalize(uCamFwd + uCamRight * (ndc.x * uTanHalfFov * uAspect) + uCamUp * (ndc.y * uTanHalfFov));

  if (uPaperMode > 0.5) {
    // 淺色紙面：極柔和由上而下的天光漸變，絕不使用純白 #FFFFFF
    float g = smoothstep(-0.25, 0.85, vUv.y);
    vec3 col = mix(uSkyGround, mix(uSkyHorizon, uSkyZenith, g), 0.88);
    // 微弱暖陽暈（如宣紙淡淡秋光）
    float mu = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uSunGlowCol * pow(mu, 10.0) * uSunIntensity * 0.25;
    o = vec4(col, 1.0);
    return;
  }

  float up = dir.y;
  vec3 col;
  if (uSunDiscSize > 0.0001) {
    // 具真實水岸地平線的戶外天球（如落日水岸城市）：地平線柔和過渡，水面略暗承接倒影
    float hUp = pow(1.0 - clamp(max(up, 0.0), 0.0, 1.0), 2.4);
    float hDn = pow(1.0 - clamp(max(-up, 0.0), 0.0, 1.0), 3.6);
    vec3 skySide = mix(uSkyZenith, uSkyHorizon, hUp);
    vec3 waterSide = mix(uSkyGround, uSkyHorizon * 0.42, hDn);
    col = mix(waterSide, skySide, smoothstep(-0.015, 0.018, up));
  } else {
    // 抽象空間／展覽暗室背景：全程平滑漸層，絕對不出現生硬水平接縫
    float g1 = smoothstep(-0.65, 0.65, up);
    float midGlow = exp(-up * up * 4.5);
    col = mix(uSkyGround, uSkyZenith, g1) + (uSkyHorizon - uSkyZenith) * midGlow * 0.65;
  }

  // Henyey-Greenstein Mie 前向太陽大氣輝光＋HDR 太陽盤
  vec3 sDir = normalize(uSunDir);
  float mu = dot(dir, sDir);
  float g = clamp(uMieG, 0.0, 0.96);
  float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-3), 1.5) / 12.566;
  float horizMask = uSunDiscSize > 0.0001 ? smoothstep(-0.06, 0.14, up) : 1.0;
  col += uSunGlowCol * min(hg * 0.72, 1.45) * uSunIntensity * horizMask;

  if (uSunDiscSize > 0.0001) {
    float ang = acos(clamp(mu, -1.0, 1.0));
    float disc = smoothstep(uSunDiscSize * 1.45, uSunDiscSize * 0.55, ang);
    float corona = exp(-ang / max(uSunDiscSize * 3.5, 0.01)) * 0.55;
    col += uSunGlowCol * (disc * 5.2 + corona * 1.1) * uSunIntensity * smoothstep(-0.02, 0.02, up);
  }
  o = vec4(max(col, vec3(0.0)), 1.0);
}`;

  // GPU 高密度點雲著色器：支援無狀態 Morph、3D Curl 渦流、法線打光、大氣透視霧與光學散景
  const POINT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosA;
layout(location=1) in vec3 aPosB;
layout(location=2) in vec3 aNormA;
layout(location=3) in vec3 aNormB;
layout(location=4) in vec4 aCol;   // rgb = linear base color, a = alpha/density
layout(location=5) in vec4 aMeta;  // x = phase(0..1), y = size, z = emissive, w = groupId

uniform mat4 uView, uProj;
uniform vec3 uCamPos;
uniform float uTime, uProg;
uniform float uMorph;              // 0..1 morph between A and B
uniform float uMorphStagger;       // 0..0.6 spatial stagger
uniform float uFlowMode;           // 0 = normal morph, 1 = continuous flow A->B, 2 = laminar-to-curl incense smoke plume
uniform float uTurbAmp, uTurbFreq; // 3D organic Bitangent curl displacement
uniform float uScatter;            // 0 = normal, >0 = cinematic multi-act scatter dissolve
uniform float uSizeScale, uResY, uMinPtPx, uMaxPtPx;
uniform float uFocusDist, uDofStrength, uBokehExpand, uBokehDim, uFocusDeadzone, uCrispMode;
uniform float uDepthPush, uScanWipe, uScanDir;

// Lighting & Atmosphere (adapted from golden-temple/src/core/fog.js)
uniform vec3 uSunDir, uSunCol, uAmbientCol, uRimCol;
uniform vec3 uFogCol, uSunGlowCol;
uniform float uFogGround, uFogAir, uFogHeight, uMieG;
uniform float uShadingMode;        // 0 = optical dark bokeh, 1 = sunlit sculptural, 2 = paper ink stipple
uniform float uAdditive;           // 1.0 = additive blending, 0.0 = alpha blending
uniform float uEdlWrite;           // 1.0 = write crisp core depth for Potree EDL

// Optional Scanline / Wave Excitation
uniform vec3 uScanAxis;
uniform float uScanPos, uScanWidth, uScanStrength;
uniform vec3 uScanCol;

// Optional Palette Tint Override
uniform vec3 uTintA, uTintB;
uniform float uTintMix;

out vec4 vCol;
out float vBlur;
out float vSeed;
out float vMode;
out float vEdlWrite;
out float vCrisp;

// 雙切線啟發無散度多諧波 3D Curl 雜訊（較傳統三軸 Simplex 差分快 3x 且具絲滑捲曲感）
vec3 bitangentCurl(vec3 p, float t) {
  vec3 q1 = p * 1.15 + vec3(0.0, -t * 0.42, t * 0.18);
  vec3 a = vec3(
    sin(q1.y * 1.7 + cos(q1.z * 1.3 - t * 0.55)),
    sin(q1.z * 1.9 + cos(q1.x * 1.5 + t * 0.48)),
    sin(q1.x * 1.6 + cos(q1.y * 1.4 - t * 0.52))
  );
  vec3 q2 = p * 2.35 + vec3(t * 0.31, -t * 0.72, -t * 0.24);
  vec3 b = vec3(
    cos(q2.z * 1.4 - sin(q2.y * 1.8 + t * 0.65)),
    cos(q2.x * 1.5 - sin(q2.z * 1.7 - t * 0.61)),
    cos(q2.y * 1.6 - sin(q2.x * 1.3 + t * 0.57))
  );
  vec3 c1 = cross(a, normalize(b + vec3(1e-4)));
  return (c1 * 0.58 + (a - b.yzx) * 0.24) * 0.48;
}

void main() {
  float phase = aMeta.x;
  float baseSize = aMeta.y;
  float emissive = aMeta.z;
  float groupId = aMeta.w;

  vec3 pos;
  vec3 nrm;
  vec3 smokeTint = vec3(1.0);
  float lifeAlpha = 1.0;

  if (uFlowMode > 1.5 && groupId < 1.5) {
    // 無狀態確定性薰香煙霧流場（借鏡 realistic-webgl-smoke：底部細緻層流→優雅絲綢煙縷分離→頂部柔和 3D 捲曲擴散）
    float speed = max(0.06, aPosB.z);
    float age = fract(phase + uTime * speed);
    float h = age * 3.85;
    float wispIdx = aPosB.x;
    float rSeed = aPosB.y;
    float phi = fract(phase * 17.31 + rSeed * 6.28318) * 6.2831853;

    // 底部緊密層流柱（h < 0.65）→ 中段柔順分離成 5 股絲綢薄煙幕並逐步向外擴散
    float sep = smoothstep(0.45, 2.55, h);
    float diffuse = pow(rSeed, 1.55) * (0.015 + 0.42 * sep);
    float helix = wispIdx * 1.256637 + h * 0.55 + uTime * 0.20;
    float wispR = sep * (0.18 + 0.16 * sin(wispIdx * 1.9 + h * 1.05));
    vec3 baseP = aPosA + vec3(
      cos(helix) * wispR + cos(phi) * diffuse,
      h,
      sin(helix) * wispR * 0.72 + sin(phi) * diffuse * 0.82
    );

    // 低頻大尺度優雅捲曲（避免生硬折角，形成真實絲綢薰香捲紋）
    float turbEnv = smoothstep(0.65, 3.25, h);
    vec3 curl = bitangentCurl(baseP * 0.46 + vec3(wispIdx * 0.35), uTime * 0.52);
    float sway = sin(h * 1.15 - uTime * 0.75 + wispIdx * 0.7) * 0.22 * smoothstep(0.20, 2.5, h);
    pos = baseP + curl * (turbEnv * 0.85) + vec3(sway + h * h * 0.045, 0.0, cos(h * 0.92 + uTime * 0.45) * 0.14 * sep);
    nrm = normalize(vec3(curl.x + 0.15, 0.55, curl.z + 0.45));

    // 電影暖冷色溫演變：底部餘燼暖琥珀金 → 中段溫潤象牙銀煙 → 頂端冷青靛薄霧消散
    vec3 hotCol = vec3(1.18, 0.72, 0.36);
    vec3 midCol = vec3(0.76, 0.82, 0.90);
    vec3 coolCol = vec3(0.30, 0.46, 0.66);
    smokeTint = mix(hotCol, midCol, smoothstep(0.0, 0.24, age));
    smokeTint = mix(smokeTint, coolCol, smoothstep(0.48, 0.95, age));
    emissive = mix(0.42, 0.06, smoothstep(0.0, 0.26, age));
    baseSize *= mix(0.55, 2.65, smoothstep(0.0, 0.92, age));
    // 隨煙霧擴散降低單顆透明度，重疊處自然呈絲綢半透明光影而非過曝白條
    lifeAlpha = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.42, 1.0, age)) * mix(0.65, 0.30, sep);
  } else if (uFlowMode > 0.5 && groupId < 1.5) {
    // 連續流場軌道模式（奇異吸引子高速流動，配 spp=8 快門產生極美絲綢光尾）
    float f = fract(phase + uTime * 0.32);
    pos = mix(aPosA, aPosB, f);
    nrm = normalize(mix(aNormA, aNormB, f) + vec3(1e-5));
    lifeAlpha = sin(f * 3.14159265);
  } else {
    float stag = uMorphStagger;
    float m = smoothstep(0.0, 1.0, (uMorph * (1.0 + stag) - phase * stag) / max(1.0 - stag * 0.25, 0.2));
    pos = mix(aPosA, aPosB, m);
    nrm = normalize(mix(aNormA, aNormB, m) + vec3(1e-5));
    // Morph 中段加入無散度捲曲渦流張力，起終點完全精準鎖定
    float mid = sin(m * 3.14159265);
    if (mid > 0.001 && groupId < 1.5) {
      pos += bitangentCurl(pos * 1.05 + phase * 3.0, uTime) * (mid * 0.44);
    }
  }

  // 多幕短片跨鏡頭解構飛散轉場（uScatter = 0 時零開銷）
  if (uScatter > 0.0005) {
    float sc = smoothstep(0.0, 1.0, clamp(uScatter * 1.45 - phase * 0.45, 0.0, 1.0));
    pos += bitangentCurl(pos * 1.1 + phase * 4.7, uTime) * (sc * 2.1) + vec3(0.0, sc * sc * 0.55, 0.0);
    lifeAlpha *= (1.0 - sc * 0.65);
  }
  // 穿雲推鏡過渡（前景向鏡頭兩側展開淡出）
  if (uDepthPush > 0.0005) {
    float dp = smoothstep(0.0, 1.0, clamp(uDepthPush * 1.35 - phase * 0.35, 0.0, 1.0));
    pos.z += dp * 2.6;
    pos.xy *= 1.0 + dp * 0.42;
    lifeAlpha *= clamp(1.0 - uDepthPush * 0.92, 0.0, 1.0);
  }

  // 水面波紋擾動（groupId == 1 表示水面鏡像倒影與海面耀光）
  if (abs(groupId - 1.0) < 0.25) {
    float w1 = sin(pos.x * 4.2 + uTime * 2.1 + pos.z * 2.5);
    float w2 = cos(pos.z * 5.8 - uTime * 1.7 + pos.x * 1.4);
    pos.x += (w1 * 0.025 + w2 * 0.015);
    pos.y += w1 * 0.008;
    emissive *= 0.78 + 0.42 * pow(max(0.0, 0.5 + 0.5 * sin(phase * 91.0 + uTime * 3.4 + w1 * 2.0)), 3.0);
  } else if (abs(groupId - 2.0) < 0.25) {
    // 漂浮空氣微塵／山嵐霧氣慢漂
    pos += vec3(
      sin(uTime * 0.35 + phase * 19.0) * 0.16 + uTime * 0.04,
      cos(uTime * 0.28 + phase * 13.0) * 0.08,
      sin(uTime * 0.22 + phase * 23.0) * 0.12
    );
  } else if (uTurbAmp > 0.0001 && uFlowMode < 1.5) {
    pos += bitangentCurl(pos * uTurbFreq + vec3(phase * 4.1), uTime) * uTurbAmp;
  }

  vec4 vp = uView * vec4(pos, 1.0);
  gl_Position = uProj * vp;
  float dist = max(0.18, -vp.z);

  // 物理感散景圈（CoC）：加入焦平面死區保護（uFocusDeadzone），確保主體深度帶內 100% 銳利
  float dofDelta = max(0.0, abs(dist - uFocusDist) - max(0.0, uFocusDeadzone));
  float coc = dofDelta * uDofStrength / (0.65 + uFocusDist * 0.22);
  vBlur = clamp(coc, 0.0, 1.0);

  // 掃描光帶激發（LiDAR / 雕塑光波）
  float scanHit = 0.0;
  if (uScanStrength > 0.001 && groupId < 1.5) {
    float projAxis = dot(pos, uScanAxis);
    scanHit = exp(-pow((projAxis - uScanPos) / max(uScanWidth, 0.05), 2.0)) * uScanStrength;
  }

  float ptSize = (baseSize * (1.0 + 0.75 * scanHit) * uSizeScale * uResY / dist) * (1.0 + vBlur * uBokehExpand);
  gl_PointSize = clamp(ptSize, uMinPtPx, uMaxPtPx);

  // 基礎色彩（支援煙霧年齡色溫與色票主題調和；淺紙墨彩模式以低飽和礦物明度穩定著色）
  vec3 baseCol = aCol.rgb * smokeTint;
  if (uTintMix > 0.001) {
    vec3 themed = mix(uTintA, uTintB, clamp(phase * 0.7 + (nrm.y * 0.5 + 0.5) * 0.3, 0.0, 1.0));
    float l = dot(baseCol, vec3(0.2126, 0.7152, 0.0722));
    vec3 modulated = uShadingMode > 1.5 ? themed * (0.76 + 0.34 * clamp(l, 0.0, 1.0)) : themed * (0.45 + 1.15 * l);
    baseCol = mix(baseCol, modulated, uTintMix);
  }

  // 法線物理打光（主光＋天光＋逆光 Rim）
  vec3 V = normalize(uCamPos - pos);
  vec3 L = normalize(uSunDir);
  float ndl = clamp((dot(nrm, L) + 0.32) / 1.32, 0.0, 1.0);
  float hemi = 0.5 + 0.5 * nrm.y;
  float rim = pow(1.0 - abs(dot(nrm, V)), 2.5) * (0.35 + 0.65 * clamp(dot(V, -L) * 0.5 + 0.5, 0.0, 1.0));

  vec3 litCol;
  if (uShadingMode > 1.5) {
    float shade = 0.70 + 0.30 * ndl + 0.12 * hemi;
    litCol = baseCol * shade;
  } else if (uShadingMode > 0.5) {
    litCol = baseCol * (uAmbientCol * (0.58 + 0.42 * hemi) + uSunCol * ndl)
           + uRimCol * rim * 0.42
           + baseCol * emissive;
  } else {
    litCol = baseCol * (uAmbientCol * 0.52 + uSunCol * (0.45 + 0.85 * ndl))
           + uRimCol * rim * 0.65
           + baseCol * emissive;
  }

  litCol += uScanCol * scanHit * (uShadingMode > 1.5 ? 0.35 : 1.55);

  // Henyey-Greenstein 大氣透視霧
  vec3 rayV = pos - uCamPos;
  float rDist = length(rayV);
  vec3 rDir = rayV / max(rDist, 1e-4);
  float H = max(uFogHeight, 0.5);
  float y0 = max(uCamPos.y, -2.0);
  float y1 = max(pos.y, -2.0);
  float dy = y1 - y0;
  float hfac = abs(dy) > 0.01 ? (exp(-y0 / H) - exp(-y1 / H)) * H / dy : exp(-y0 / H);
  float od = (uFogGround * hfac + uFogAir) * rDist;
  float T = exp(-od);

  float mu = dot(rDir, L);
  float g = clamp(uMieG, 0.0, 0.94);
  float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-3), 1.5) / 12.566;
  float toward = pow(clamp(mu * 0.5 + 0.5, 0.0, 1.0), 3.0);
  vec3 ambFog = mix(uFogCol, uFogCol * vec3(1.42, 1.08, 0.78), toward);
  vec3 inscatter = ambFog + uSunGlowCol * min(hg * 3.0, 1.45);

  float alpha = aCol.a * lifeAlpha;
  if (uAdditive > 0.5) {
    litCol = litCol * (0.28 + 0.72 * T) + inscatter * (1.0 - T) * 0.16;
    alpha *= (0.25 + 0.75 * T);
  } else {
    litCol = litCol * T + inscatter * (1.0 - T);
  }

  float bokehEnergy = 1.0 / (1.0 + vBlur * vBlur * uBokehDim);
  alpha *= bokehEnergy;
  if (scanHit > 0.01) alpha = min(1.0, alpha + scanHit * 0.45);
  if (abs(uScanDir) > 0.5) {
    float front = mix(-3.2, 3.2, clamp(uScanWipe, 0.0, 1.0));
    float dScan = (pos.x - front) * uScanDir;
    float vis = smoothstep(-0.32, 0.18, -dScan);
    float band = exp(-pow((pos.x - front) / 0.16, 2.0));
    litCol += vec3(0.45, 0.78, 0.98) * band * 0.85;
    alpha *= vis;
  }

  vCol = vec4(max(litCol, vec3(0.0)), clamp(alpha, 0.0, 1.0));
  vSeed = phase;
  vMode = uShadingMode;
  vEdlWrite = uEdlWrite;
  vCrisp = uCrispMode;
}`;

  const POINT_FS = `#version 300 es
precision highp float;
in vec4 vCol;
in float vBlur;
in float vSeed;
in float vMode;
in float vEdlWrite;
in float vCrisp;
out vec4 o;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;

  if (vMode > 1.5) {
    float ang = atan(p.y, p.x);
    float organic = 1.0 - 0.10 * sin(ang * 3.0 + vSeed * 41.0) * cos(ang * 2.0 - vSeed * 19.0);
    float rr = r / organic;
    if (rr > 1.0) discard;
    float edge = mix(0.28, 0.85, vBlur);
    float a = (1.0 - smoothstep(1.0 - edge, 1.0, rr)) * vCol.a;
    if (vEdlWrite > 0.5 && a < 0.08) discard;
    o = vec4(vCol.rgb, a);
    return;
  }

  float baseEdge = vCrisp > 0.5 ? 0.12 : 0.24;
  float edge = mix(baseEdge, 0.72, vBlur);
  float disc = 1.0 - smoothstep(1.0 - edge, 1.0, r);
  float core = exp(-r * r * mix(4.6, 1.35, vBlur));
  float bokehRing = smoothstep(0.55, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r)) * vBlur * 0.35;
  float profile = mix(0.72 + 0.58 * core, 0.85 + bokehRing, vBlur * 0.75);
  float outA = disc * vCol.a;
  if (vEdlWrite > 0.5 && (r > 0.84 || outA < 0.06)) discard;
  o = vec4(vCol.rgb * profile, outA);
}`;

  // 伴隨 3D 結構線著色器（等高線、建築繪圖儀線框、懸索、掃描格線）
  const LINE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aCol;
uniform mat4 uMVP;
uniform vec3 uCamPos, uFogCol;
uniform float uFogAir, uAdditive;
out vec4 vCol;
void main() {
  gl_Position = uMVP * vec4(aPos, 1.0);
  float dist = length(aPos - uCamPos);
  float T = exp(-uFogAir * dist * 1.4);
  vec3 c = uAdditive > 0.5 ? aCol.rgb * T : mix(uFogCol, aCol.rgb, T);
  vCol = vec4(c, aCol.a * (0.25 + 0.75 * T));
}`;

  const LINE_FS = `#version 300 es
precision highp float;
in vec4 vCol;
out vec4 o;
void main() { o = vCol; }`;

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('PointCloud GLSL Compile Error:\n' + gl.getShaderInfoLog(s));
    }
    return s;
  }
  function makeProgram(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('PointCloud GLSL Link Error:\n' + gl.getProgramInfoLog(p));
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u, bind() { gl.useProgram(p); } };
  }

  // ---- Point Cloud Buffer Builder Helper ----
  function allocCloud(count) {
    return {
      count,
      posA: new Float32Array(count * 3),
      posB: new Float32Array(count * 3),
      normA: new Float32Array(count * 3),
      normB: new Float32Array(count * 3),
      col: new Float32Array(count * 4),
      meta: new Float32Array(count * 4),
      linePos: null,
      lineCol: null,
      lineCount: 0,
      cursor: 0
    };
  }

  function pushPoint(buf, xA, yA, zA, xB, yB, zB, nxA, nyA, nzA, nxB, nyB, nzB, r, g, b, a, phase, size, emissive, groupId) {
    const i = buf.cursor;
    if (i >= buf.count) return;
    const i3 = i * 3, i4 = i * 4;
    buf.posA[i3] = xA; buf.posA[i3 + 1] = yA; buf.posA[i3 + 2] = zA;
    buf.posB[i3] = xB; buf.posB[i3 + 1] = yB; buf.posB[i3 + 2] = zB;
    buf.normA[i3] = nxA; buf.normA[i3 + 1] = nyA; buf.normA[i3 + 2] = nzA;
    buf.normB[i3] = nxB; buf.normB[i3 + 1] = nyB; buf.normB[i3 + 2] = nzB;
    buf.col[i4] = r; buf.col[i4 + 1] = g; buf.col[i4 + 2] = b; buf.col[i4 + 3] = a;
    buf.meta[i4] = phase; buf.meta[i4 + 1] = size; buf.meta[i4 + 2] = emissive; buf.meta[i4 + 3] = groupId;
    buf.cursor++;
  }

  // =========================================================================
  // 1. 開放式點雲生成器庫（PointCloudGenerators）
  // =========================================================================
  const Generators = {
    /**
     * 預設 01：雕塑級點雲拓撲演化（65,000 點：諧波球殼 ↔ 雙環紐結星系 + 前景散景微塵）
     */
    buildMorphSculpture(count = 65000, seed = 11) {
      const rng = createRng(seed);
      const dustN = Math.round(count * 0.055);
      const mainN = count - dustN;
      const buf = allocCloud(count);

      for (let i = 0; i < mainN; i++) {
        const u = (i + 0.5) / mainN;
        const y = 1 - 2 * u;
        const rad = Math.sqrt(Math.max(0, 1 - y * y));
        const th = GOLDEN_ANGLE * i;
        // Shape A: 精密建築雕刻感雙曲肋條球體
        const ridge = 1.52 + 0.22 * Math.sin(th * 5.0 + y * 3.0) * Math.cos(y * 4.5)
          + 0.08 * Math.cos(th * 11.0 - y * 6.0);
        const ax = Math.cos(th) * rad * ridge;
        const ay = y * ridge;
        const az = Math.sin(th) * rad * ridge;
        const [nax, nay, naz] = norm3(ax, ay, az);

        // Shape B: (3,5) 空間紐結緞帶 + 外層對數星臂
        let bx, by, bz, nbx, nby, nbz;
        if (i % 5 !== 0) {
          const t = u * Math.PI * 6.0;
          const tubeR = 0.22 + 0.16 * Math.sqrt(rng());
          const phi = rng() * Math.PI * 2;
          const R = 1.28 + 0.45 * Math.cos((5 * t) / 3);
          const cx = R * Math.cos(t);
          const cy = 0.56 * Math.sin((5 * t) / 3);
          const cz = R * Math.sin(t);
          const ox = tubeR * Math.cos(phi) * Math.cos(t);
          const oy = tubeR * Math.sin(phi);
          const oz = tubeR * Math.cos(phi) * Math.sin(t);
          bx = cx + ox; by = cy + oy; bz = cz + oz;
          [nbx, nby, nbz] = norm3(ox, oy, oz);
        } else {
          const arm = i % 3;
          const r = 0.35 + Math.pow(u, 0.68) * 2.55;
          const ang = r * 2.1 + arm * ((Math.PI * 2) / 3) + rng.gauss() * 0.14;
          bx = Math.cos(ang) * r;
          by = Math.sin(r * 2.6 - arm) * 0.26 * (1 - u * 0.35) + rng.gauss() * 0.06;
          bz = Math.sin(ang) * r;
          [nbx, nby, nbz] = norm3(Math.cos(ang) * 0.3, 1.0, Math.sin(ang) * 0.3);
        }

        // 電影克制雙色：冷銀青 ↔ 溫潤琥珀金（拒絕廉價螢光紫）
        const warmBand = Math.pow(Math.max(0, Math.sin(th * 2.0 + y * 2.2)), 3.0);
        const r = 0.24 + 0.66 * warmBand + 0.08 * (1 - u);
        const g = 0.44 + 0.30 * warmBand + 0.10 * (1 - u);
        const b = 0.72 - 0.44 * warmBand + 0.14 * u;
        const isSpark = rng() < 0.028;
        pushPoint(
          buf, ax, ay, az, bx, by, bz, nax, nay, naz, nbx, nby, nbz,
          isSpark ? 1.12 : r, isSpark ? 0.86 : g, isSpark ? 0.54 : b,
          isSpark ? 0.82 : 0.24 + 0.18 * rng(),
          u, isSpark ? 0.026 : 0.011 + 0.009 * rng(), isSpark ? 0.85 : 0.05, 0
        );
      }

      // 前景／空間懸浮散景微塵（創造長焦景深層次）
      for (let i = 0; i < dustN; i++) {
        const rr = rng.range(1.9, 6.2);
        const th = rng.range(0, Math.PI * 2);
        const y = rng.range(-2.2, 2.4);
        const x = Math.cos(th) * rr, z = Math.sin(th) * rr;
        const warm = rng() > 0.45;
        pushPoint(
          buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0,
          warm ? 0.95 : 0.52, warm ? 0.76 : 0.74, warm ? 0.52 : 0.92,
          rng.range(0.14, 0.36), rng(), rng.range(0.018, 0.048), 0.35, 2
        );
      }
      return buf;
    },

    /**
     * 預設 02：落日水岸點雲城市（85,000 點 — 結構化立面網格＋俐落逆光天際線剪影＋暖光窗格＋拱橋＋夕陽水面耀光）
     */
    buildSunsetHarborCity(count = 85000, seed = 42) {
      const rng = createRng(seed);
      const buf = allocCloud(count);
      const lineVerts = [];
      const lineCols = [];
      const addLine = (a, b, col) => {
        lineVerts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        lineCols.push(col[0], col[1], col[2], col[3], col[0], col[1], col[2], col[3]);
      };

      // 1. 遠方海灣群山剪影（z = -14..-9.5）
      const mtnN = Math.round(count * 0.06);
      for (let i = 0; i < mtnN; i++) {
        const x = rng.range(-15.5, 15.5);
        const z = rng.range(-13.5, -9.5);
        const peak = 2.35 * fbm2(x * 0.19 + 2.4, z * 0.14, 4) * Math.exp(-Math.pow((x + 1.2) / 13.0, 2));
        const y = Math.pow(rng(), 0.72) * peak;
        pushPoint(buf, x, y, z, x, y, z, 0, 0.7, 0.7, 0, 0.7, 0.7, 0.16, 0.09, 0.08, 0.65, rng(), 0.052, 0.0, 0);
      }

      // 2. 生成 44 棟高低錯落的濱海天際線建築（避開正太陽通道讓落日從峽谷天際線透出！）
      const buildings = [];
      for (let i = 0; i < 44; i++) {
        const tier = i < 14 ? 2 : (i < 28 ? 1 : 0);
        const x = ((i % 15) / 14 - 0.5) * 13.8 + rng.range(-0.28, 0.28);
        const z = tier === 2 ? rng.range(-6.2, -4.4) : tier === 1 ? rng.range(-3.8, -2.0) : rng.range(-1.5, -0.45);
        // 在太陽方向 x ≈ -1.6 留出微微低矮河谷，左右兩側形成戲劇化高低天際線（類似 X 影片構圖）
        const sunGap = 1.0 - 0.58 * Math.exp(-Math.pow((x + 1.55) / 1.45, 2));
        const cluster = 0.65 + 0.65 * Math.exp(-Math.pow((x - 1.3) / 4.2, 2)) + 0.55 * Math.exp(-Math.pow((x + 4.4) / 3.2, 2));
        const w = tier === 0 ? rng.range(0.68, 1.15) : rng.range(0.58, 1.02);
        const d = rng.range(0.62, 1.05);
        const h = (tier === 0 ? rng.range(0.75, 1.55) : (0.95 + cluster * (tier === 2 ? 2.45 : 1.75)) * rng.range(0.80, 1.15)) * sunGap;
        const brick = tier === 0 && rng() > 0.25;
        buildings.push({ x, z, w, d, h, tier, brick, stepped: tier >= 1 && h > 2.2, hasSpire: tier === 2 && h > 2.5 && rng() > 0.4 });
      }
      buildings.sort((a, b) => a.z - b.z);

      const bldgTarget = Math.round(count * 0.54);
      const totalArea = buildings.reduce((s, b) => s + (b.w + b.d) * b.h, 0);
      const reflQueue = [];

      for (const b of buildings) {
        const area = (b.w + b.d) * b.h;
        const nPts = Math.max(220, Math.round((area / totalArea) * bldgTarget));
        // 深炭暖棕／暗紅磚剪影，在金黃落日前極具量體辨識度
        const baseR = b.brick ? rng.range(0.11, 0.17) : rng.range(0.055, 0.095);
        const baseG = b.brick ? rng.range(0.048, 0.075) : rng.range(0.048, 0.078);
        const baseB = b.brick ? rng.range(0.038, 0.058) : rng.range(0.058, 0.095);

        const cols = Math.max(6, Math.round(Math.sqrt(nPts * (b.w / Math.max(0.4, b.h)))));
        const rows = Math.max(6, Math.round(nPts / cols));
        const winCols = Math.max(3, Math.round(b.w * 7));
        const winRows = Math.max(3, Math.round(b.h * 5));

        // 結構化規則立面點陣（讓每棟大樓邊角、窗格、階梯頂部清晰可辨）
        for (let ir = 0; ir < rows; ir++) {
          const v = (ir + 0.5) / rows;
          const stepShrink = (b.stepped && v > 0.78) ? 0.68 : 1.0;
          const curW = b.w * stepShrink;
          for (let ic = 0; ic < cols; ic++) {
            if (buf.cursor >= buf.count - Math.round(count * 0.36)) break;
            const u = (ic + 0.5) / cols;
            const onSide = ic >= Math.floor(cols * 0.78);
            let px, py, pz, nx, ny, nz;
            if (!onSide) {
              const fu = ic / Math.max(1, Math.floor(cols * 0.78) - 1);
              px = b.x + (fu - 0.5) * curW + (rng() - 0.5) * 0.012;
              py = v * b.h + (rng() - 0.5) * 0.010;
              pz = b.z + b.d * 0.5 * stepShrink;
              nx = 0; ny = 0; nz = 1;
            } else {
              const su = (ic - Math.floor(cols * 0.78)) / Math.max(1, cols - Math.floor(cols * 0.78) - 1);
              px = b.x + curW * 0.5;
              py = v * b.h + (rng() - 0.5) * 0.010;
              pz = b.z + (su - 0.5) * b.d * stepShrink;
              nx = 1; ny = 0; nz = 0;
            }

            const wu = (u * winCols) % 1, wv = (v * winRows) % 1;
            const isWinCell = !onSide && wu > 0.25 && wu < 0.72 && wv > 0.22 && wv < 0.72 && v > 0.08 && v < 0.92;
            const isWindow = isWinCell && hash2(Math.floor(u * winCols) + b.x * 13, Math.floor(v * winRows) + b.z * 7) > 0.66;
            const isEdge = (ir === rows - 1 || ic === 0 || ic === Math.floor(cols * 0.78) - 1);

            const cr = isWindow ? 2.15 : (isEdge ? baseR * 1.45 : baseR);
            const cg = isWindow ? 1.28 : (isEdge ? baseG * 1.28 : baseG);
            const cb = isWindow ? 0.48 : (isEdge ? baseB * 1.15 : baseB);
            const em = isWindow ? 1.85 : 0.0;
            const sz = isWindow ? 0.030 : (isEdge ? 0.038 : 0.044);
            const phase = rng();
            pushPoint(buf, px, py, pz, px, py, pz, nx, ny, nz, nx, ny, nz, cr, cg, cb, isWindow ? 1.0 : 0.96, phase, sz, em, 0);

            if ((ir + ic) % 5 === 0 && py > 0.08 && py < 3.2) {
              reflQueue.push([px, -py * 0.62, pz + 0.3, nx, -ny, nz, cr * 0.44, cg * 0.32, cb * 0.24, (isWindow ? 0.78 : 0.46) * Math.exp(-py * 0.48), phase, sz * 1.1, isWindow ? 1.25 : 0.0]);
            }
          }
        }
        // 大樓頂部外框與尖塔極細結構線
        const tw = b.w * (b.stepped ? 0.68 : 1.0) * 0.5;
        addLine([b.x - tw, b.h, b.z + b.d * 0.34], [b.x + tw, b.h, b.z + b.d * 0.34], [0.12, 0.08, 0.07, 0.58]);
        if (b.hasSpire) addLine([b.x, b.h, b.z], [b.x, b.h + 0.75, b.z], [0.14, 0.09, 0.08, 0.68]);
      }

      // 3. 水面基底＋建築倒影＋夕陽耀光光柱（Sun Glitter Path，groupId = 1）
      const waterBudget = Math.round(count * 0.14);
      for (let i = 0; i < waterBudget; i++) {
        const z = rng.range(-1.0, 6.4);
        const x = rng.range(-9.5, 9.5);
        const glitterAlign = Math.exp(-Math.pow((x + 1.48 - z * 0.14) / (0.38 + (6.4 - z) * 0.09), 2));
        const waveSpark = Math.pow(rng(), 1.85) * glitterAlign;
        const isGlitter = waveSpark > 0.16;
        const r = isGlitter ? 2.45 : 0.045 + 0.14 * glitterAlign;
        const g = isGlitter ? 1.48 : 0.038 + 0.075 * glitterAlign;
        const b = isGlitter ? 0.58 : 0.055 + 0.035 * glitterAlign;
        pushPoint(
          buf, x, 0.0, z, x, 0.0, z, 0, 1, 0, 0, 1, 0,
          r, g, b, isGlitter ? 0.98 : 0.76, rng(),
          isGlitter ? rng.range(0.026, 0.052) : rng.range(0.032, 0.048),
          isGlitter ? 2.0 : 0.0, 1
        );
      }
      for (const rq of reflQueue) {
        if (buf.cursor >= buf.count - Math.round(count * 0.14)) break;
        pushPoint(buf, rq[0], rq[1], rq[2], rq[0], rq[1], rq[2], rq[3], rq[4], rq[5], rq[3], rq[4], rq[5], rq[6], rq[7], rq[8], rq[9], rq[10], rq[11], rq[12], 1);
      }

      // 4. 中景三拱石橋剪影＋錯落暖燈串（z = 1.65）
      const bridgeN = Math.round(count * 0.095);
      const bridgeZ = 1.65;
      for (let i = 0; i < bridgeN; i++) {
        const u = i / bridgeN;
        const x = (u - 0.5) * 11.4;
        const archPhase = ((x + 5.7) / 2.28) % 1;
        const archCut = Math.sin(archPhase * Math.PI) * 0.52;
        const y = rng.range(archCut, 0.80);
        const z = bridgeZ + rng.range(-0.24, 0.24);
        pushPoint(buf, x, y, z, x, y, z, 0, 0.2, 0.98, 0, 0.2, 0.98, 0.045, 0.032, 0.032, 0.96, u, 0.038, 0.0, 0);
      }
      // 11 盞有節奏感的橋柱暖燈（取代過密燈點線）
      for (let l = 0; l < 11; l++) {
        const lx = (l / 10 - 0.5) * 9.8;
        const ly = 0.98, lz = bridgeZ + 0.24;
        pushPoint(buf, lx, ly, lz, lx, ly, lz, 0, 1, 0, 0, 1, 0, 2.35, 1.48, 0.62, 1.0, l / 11, 0.046, 2.2, 0);
        pushPoint(buf, lx, -ly * 0.65, lz, lx, -ly * 0.65, lz, 0, -1, 0, 0, -1, 0, 1.65, 0.96, 0.40, 0.68, l / 11, 0.052, 1.4, 1);
      }
      addLine([-5.7, 0.82, bridgeZ + 0.24], [5.7, 0.82, bridgeZ + 0.24], [0.08, 0.05, 0.05, 0.78]);

      // 5. 前景碼頭木樁剪影＋柔和暖金懸浮微光
      const fgRemain = buf.count - buf.cursor;
      for (let i = 0; i < fgRemain; i++) {
        if (i < fgRemain * 0.76) {
          const postIdx = i % 4;
          const postX = [-3.25, -2.55, 2.85, 3.65][postIdx];
          const postZ = [4.35, 3.75, 3.95, 4.65][postIdx];
          const ang = rng() * Math.PI * 2;
          const px = postX + Math.cos(ang) * 0.095;
          const pz = postZ + Math.sin(ang) * 0.095;
          const py = rng.range(-0.05, 1.55);
          pushPoint(buf, px, py, pz, px, py, pz, Math.cos(ang), 0, Math.sin(ang), Math.cos(ang), 0, Math.sin(ang), 0.032, 0.022, 0.024, 0.98, rng(), 0.040, 0.0, 0);
        } else {
          const px = rng.range(-5.5, 5.5), py = rng.range(0.5, 3.2), pz = rng.range(-1.5, 4.5);
          pushPoint(buf, px, py, pz, px, py, pz, 0, 1, 0, 0, 1, 0, 1.35, 0.88, 0.45, 0.28, rng(), rng.range(0.016, 0.036), 0.55, 2);
        }
      }

      buf.linePos = new Float32Array(lineVerts);
      buf.lineCol = new Float32Array(lineCols);
      buf.lineCount = lineVerts.length / 3;
      return buf;
    },

    /**
     * 預設 03：宣紙水墨山水點雲（75,000 點，淺宣紙底 — 起伏黃山奇峰＋蒼松拱覆朱紅山亭＋遠山淡霧留白）
     */
    buildInkShanshuiCloud(count = 75000, seed = 77) {
      const rng = createRng(seed);
      const buf = allocCloud(count);

      // 1. 遠景群峰（柔和淡墨溶於宣紙霧，z = -9.5..-5.8）
      const farN = Math.round(count * 0.20);
      for (let i = 0; i < farN; i++) {
        const x = rng.range(-10.5, 10.5);
        const z = rng.range(-9.2, -5.8);
        const ridge = 3.5 * Math.pow(fbm2(x * 0.30 + 4.1, z * 0.22, 4), 1.3) + 0.55;
        const hFrac = Math.pow(rng(), 0.55);
        const y = hFrac * ridge;
        const inkTone = 0.32 + 0.40 * (1 - hFrac);
        pushPoint(buf, x, y, z, x, y, z, 0, 0.8, 0.6, 0, 0.8, 0.6, inkTone, inkTone * 0.99, inkTone * 0.96, 0.36 + 0.40 * hFrac, rng(), rng.range(0.026, 0.052), 0, 0);
      }

      // 2. 山谷流動雲霧（暖紙色柔和雲帶，groupId = 2）
      const mistN = Math.round(count * 0.10);
      for (let i = 0; i < mistN; i++) {
        const x = rng.range(-8.5, 8.5);
        const z = rng.range(-6.5, 1.2);
        const y = 0.25 + rng.range(0, 0.95) * fbm2(x * 0.3, z * 0.3, 3);
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.942, 0.914, 0.870, rng.range(0.14, 0.28), rng(), rng.range(0.075, 0.155), 0, 2);
      }

      // 3. 中景自然起伏的黃山主峰與側峰（告別平頂柱狀，以多峰山脊高度函數塑形！）
      const midN = Math.round(count * 0.36);
      const peaks = [
        { cx: -1.4, cz: -3.0, rx: 1.55, rz: 1.15, h: 2.95, sharp: 1.45 },
        { cx: 1.25, cz: -3.6, rx: 1.85, rz: 1.30, h: 3.75, sharp: 1.65 },
        { cx: 2.45, cz: -3.2, rx: 1.25, rz: 0.95, h: 2.55, sharp: 1.50 },
        { cx: 3.85, cz: -2.5, rx: 1.55, rz: 1.05, h: 2.95, sharp: 1.55 },
        { cx: -3.95, cz: -3.9, rx: 1.65, rz: 1.15, h: 2.85, sharp: 1.40 }
      ];
      for (let i = 0; i < midN; i++) {
        const p = peaks[i % peaks.length];
        const rRad = Math.pow(rng(), 0.72);
        const ang = rng() * Math.PI * 2;
        const lx = Math.cos(ang) * rRad * p.rx;
        const lz = Math.sin(ang) * rRad * p.rz;
        const x = p.cx + lx;
        const z = p.cz + lz;
        // 尖聳自然山勢剖面＋崎嶇岩脊起伏
        const dome = Math.pow(Math.max(0, 1.0 - rRad * rRad), 0.78);
        const crag = 0.76 + 0.42 * fbm2(x * 1.45 + 2.1, z * 1.45 - 1.3, 4);
        const summitY = p.h * Math.pow(dome, 0.65) * crag;
        // 山脊濃墨勾勒，山腹以垂直斧劈皴漸隱入谷霧
        const onCrest = rng() < 0.38;
        const v = onCrest ? rng.range(0.84, 1.0) : Math.pow(rng(), 0.65);
        const y = v * summitY;
        const cun = fbm2(x * 5.2, y * 1.15, 3);
        const dark = onCrest ? (0.04 + 0.10 * rng()) : (0.10 + 0.36 * (1 - v) + 0.24 * cun);
        const [nx, ny, nz] = norm3(lx, 0.45, lz);
        pushPoint(buf, x, y, z, x, y, z, nx, ny, nz, nx, ny, nz, dark, dark * 0.98, dark * 0.95, onCrest ? 0.92 : (0.34 + 0.50 * v), rng(), onCrest ? 0.030 : rng.range(0.022, 0.044), 0, 0);
      }

      // 4. 湖面水紋與淡墨倒影（y = 0，z = -3.0..2.8）
      const lakeN = Math.round(count * 0.08);
      for (let i = 0; i < lakeN; i++) {
        const x = rng.range(-6.5, 6.5);
        const z = rng.range(-2.8, 2.8);
        const streak = fbm2(x * 0.45, z * 4.2, 3);
        const tone = 0.48 + 0.32 * streak;
        pushPoint(buf, x, 0.0, z, x, 0.0, z, 0, 1, 0, 0, 1, 0, tone, tone * 0.98, tone * 0.94, 0.36, rng(), rng.range(0.020, 0.038), 0, 1);
      }

      // 5. 近景左崖磐石＋朱紅山亭＋自左側盤曲「拱覆」於亭頂上方的蒼松（松幹完全不遮擋朱紅亭柱！）
      const nearLeft = buf.count - buf.cursor;
      const cliffN = Math.round(nearLeft * 0.44);
      const pavN = Math.round(nearLeft * 0.16);
      const pineN = nearLeft - cliffN - pavN;

      // 近崖磐石（左側山體，頂部留出平整崖台承托山亭）
      for (let i = 0; i < cliffN; i++) {
        const u = rng(), v = Math.pow(rng(), 0.72);
        const x = -3.65 + u * 2.55 + Math.sin(v * 4.2) * 0.12;
        const slope = 1.0 - Math.pow(u, 1.8) * 0.36;
        const y = v * 1.45 * slope;
        const z = 1.05 + (rng() - 0.5) * 0.9;
        const ink = 0.028 + 0.14 * (1 - v) + 0.10 * fbm2(x * 5, y * 3, 2);
        pushPoint(buf, x, y, z, x, y, z, 0.4, 0.6, 0.7, 0.4, 0.6, 0.7, ink, ink * 0.96, ink * 0.92, 0.90, rng(), rng.range(0.024, 0.044), 0, 0);
      }
      // 山亭（穩坐於崖台 x = -1.65，四根朱紅柱清晰完整！）
      for (let i = 0; i < pavN; i++) {
        const px0 = -1.65, py0 = 1.24, pz0 = 1.08;
        if (i < pavN * 0.46) {
          const c = i % 4;
          const ox = (c % 2 === 0 ? -0.19 : 0.19), oz = (c < 2 ? -0.19 : 0.19);
          const x = px0 + ox + rng.gauss() * 0.012;
          const y = py0 + rng() * 0.35;
          const z = pz0 + oz + rng.gauss() * 0.012;
          pushPoint(buf, x, y, z, x, y, z, 0, 0.2, 0.98, 0, 0.2, 0.98, 0.74, 0.14, 0.11, 0.98, rng(), 0.026, 0, 3);
        } else {
          const r = rng();
          const ang = rng() * Math.PI * 2;
          const x = px0 + Math.cos(ang) * r * 0.44;
          const z = pz0 + Math.sin(ang) * r * 0.44;
          const y = py0 + 0.35 + (1 - r) * 0.22 + Math.pow(r, 3) * 0.07;
          pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.045, 0.045, 0.05, 0.96, rng(), 0.024, 0, 0);
        }
      }
      // 蒼松：樹幹自山亭左側 (-2.85) 拔起盤曲，枝椏優雅探出至山亭「上方」(+0.4m 高處) 形成畫框！
      const pads = [
        [-2.75, 2.38, 1.15, 0.88, 0.19],
        [-1.85, 2.58, 1.20, 0.86, 0.18],
        [-0.95, 2.34, 1.25, 0.76, 0.17],
        [-0.18, 2.18, 1.28, 0.56, 0.14]
      ];
      for (let i = 0; i < pineN; i++) {
        if (i < pineN * 0.24) {
          const s = rng();
          // 左側直起彎曲向右上探出的老松主幹，完全避開山亭範圍
          const x = -2.95 - Math.sin(s * Math.PI * 0.85) * 0.35 + Math.pow(s, 1.55) * 1.45;
          const y = 1.15 + s * 1.38;
          const z = 1.15 + rng.gauss() * 0.04;
          const thick = 0.036 * (1.0 - s * 0.45);
          pushPoint(buf, x + rng.gauss() * thick, y, z, x + rng.gauss() * thick, y, z, 0, 0.5, 0.86, 0, 0.5, 0.86, 0.03, 0.028, 0.025, 0.96, rng(), 0.028, 0, 0);
        } else {
          const pad = pads[i % pads.length];
          const r = Math.sqrt(rng());
          const ang = rng() * Math.PI * 2;
          const x = pad[0] + Math.cos(ang) * pad[3] * r;
          const y = pad[1] + (rng() - 0.5) * pad[4] * (1.1 - 0.6 * r);
          const z = pad[2] + Math.sin(ang) * pad[3] * 0.50 * r;
          const ink = 0.025 + 0.14 * r;
          pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, ink, ink * 0.98, ink * 0.94, 0.94 - 0.28 * r, rng(), rng.range(0.020, 0.038), 0, 0);
        }
      }
      return buf;
    },

    /**
     * 預設 04：精密 LiDAR 地形與地質測繪（70,000 點＋精準等高線切片＋琥珀青光掃描帶）
     */
    buildLidarTopography(count = 70000, seed = 23) {
      const rng = createRng(seed);
      const gridX = 280, gridZ = 240; // 67,200 網格點 + 餘量微塵
      const gridN = Math.min(count, gridX * gridZ);
      const buf = allocCloud(count);
      const lineVerts = [];
      const lineCols = [];

      const heightAt = (x, z) => {
        const d1 = Math.hypot(x - 1.4, z + 0.8);
        const d2 = Math.hypot(x + 1.9, z - 0.7);
        const d3 = Math.hypot(x - 0.1, z + 2.5);
        const p1 = 1.45 * Math.exp(-d1 * d1 * 0.28);
        const p2 = 1.15 * Math.exp(-d2 * d2 * 0.34);
        const p3 = 1.05 * Math.exp(-d3 * d3 * 0.24);
        const canyon = -0.58 * Math.exp(-Math.pow((x + 0.35 * Math.sin(z * 0.85)) * 1.15, 2));
        const detail = 0.38 * (fbm2(x * 0.65 + 4.2, z * 0.65 - 1.7, 4) - 0.5);
        return p1 + p2 + p3 + canyon + detail - 0.35;
      };

      const eps = 0.04;
      const spanX = 9.2, spanZ = 7.4;
      for (let ix = 0; ix < gridX && buf.cursor < gridN; ix++) {
        const u = ix / (gridX - 1);
        const x = (u - 0.5) * spanX;
        for (let iz = 0; iz < gridZ && buf.cursor < gridN; iz++) {
          const v = iz / (gridZ - 1);
          const z = (v - 0.5) * spanZ;
          const jx = x + (rng() - 0.5) * 0.025;
          const jz = z + (rng() - 0.5) * 0.025;
          const y = heightAt(jx, jz);
          const hx = heightAt(jx + eps, jz) - heightAt(jx - eps, jz);
          const hz = heightAt(jx, jz + eps) - heightAt(jx, jz - eps);
          const [nx, ny, nz] = norm3(-hx, 2 * eps, -hz);

          const hN = clamp01((y + 0.75) / 2.25);
          // 等高線強調（每 0.24 高度一個銳利亮點環）
          const iso = Math.exp(-Math.pow(((y + 2.0) % 0.24 - 0.12) * 28.0, 2));
          // 克制測繪色階：深石板青 → 柔和海青 → 暖銅琥珀山脊
          const r = 0.12 + 0.86 * Math.pow(hN, 1.9) + 0.28 * iso;
          const g = 0.42 + 0.38 * hN + 0.22 * iso;
          const b = 0.62 * (1 - hN * 0.55) + 0.15 * iso;
          pushPoint(buf, jx, y, jz, jx, y, jz, nx, ny, nz, nx, ny, nz, r, g, b, 0.54 + 0.38 * iso, u, 0.018 + 0.012 * iso, iso * 0.45, 0);
        }
      }

      // 橫縱精密測繪網格線（低透明度髮絲線）
      for (let ix = 0; ix < gridX; ix += 14) {
        const x = (ix / (gridX - 1) - 0.5) * spanX;
        for (let iz = 0; iz < gridZ - 4; iz += 4) {
          const z1 = (iz / (gridZ - 1) - 0.5) * spanZ;
          const z2 = ((iz + 4) / (gridZ - 1) - 0.5) * spanZ;
          lineVerts.push(x, heightAt(x, z1), z1, x, heightAt(x, z2), z2);
          lineCols.push(0.28, 0.62, 0.76, 0.16, 0.28, 0.62, 0.76, 0.16);
        }
      }
      // 補齊空氣微塵
      while (buf.cursor < count) {
        const x = rng.range(-4.5, 4.5), y = rng.range(0.5, 3.0), z = rng.range(-3.5, 3.5);
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.55, 0.82, 0.92, 0.22, rng(), 0.024, 0.25, 2);
      }

      buf.linePos = new Float32Array(lineVerts);
      buf.lineCol = new Float32Array(lineCols);
      buf.lineCount = lineVerts.length / 3;
      return buf;
    },

    /**
     * 預設 05：極簡建築白模點雲（60,000 點，淺建築紙底 — 雙曲薄殼屋頂＋懸挑樓板＋柱列＋朱紅基準點）
     */
    buildArchitectPavilion(count = 60000, seed = 31) {
      const rng = createRng(seed);
      const buf = allocCloud(count);
      const lineVerts = [];
      const lineCols = [];
      const addLine = (a, b, col) => {
        lineVerts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        lineCols.push(col[0], col[1], col[2], col[3], col[0], col[1], col[2], col[3]);
      };

      const roofY = (x, z) => 1.55 + 0.085 * (x * x - z * z) - 0.04 * Math.hypot(x, z);

      // 1. 基準地台與水鏡廣場（底層先畫）
      const baseN = Math.round(count * 0.26);
      for (let i = 0; i < baseN; i++) {
        const x = rng.range(-3.6, 3.6);
        const z = rng.range(-3.2, 3.2);
        const onPlinth = Math.abs(x) < 2.65 && Math.abs(z) < 2.15;
        const y = onPlinth ? 0.14 : 0.0;
        const shade = onPlinth ? 0.22 : 0.42;
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, shade, shade * 1.02, shade * 1.06, onPlinth ? 0.42 : 0.24, rng(), 0.018, 0, 0);
      }

      // 2. 12 根極簡建築柱列 + 懸挑夾層樓板
      const structN = Math.round(count * 0.24);
      const cols = [];
      for (let ix = -1.5; ix <= 1.5; ix += 1.0) {
        for (let iz = -1.2; iz <= 1.2; iz += 1.2) {
          cols.push([ix * 1.35, iz * 1.35]);
        }
      }
      for (let i = 0; i < structN; i++) {
        if (i < structN * 0.55) {
          const [cx, cz] = cols[i % cols.length];
          const topY = roofY(cx, cz);
          const ang = rng() * Math.PI * 2;
          const r = 0.075;
          const x = cx + Math.cos(ang) * r;
          const z = cz + Math.sin(ang) * r;
          const y = rng.range(0.14, topY);
          pushPoint(buf, x, y, z, x, y, z, Math.cos(ang), 0, Math.sin(ang), Math.cos(ang), 0, Math.sin(ang), 0.12, 0.13, 0.16, 0.82, rng(), 0.020, 0, 0);
        } else {
          // 懸挑二層觀景樓板
          const x = rng.range(-1.95, 2.35);
          const z = rng.range(-1.35, 1.35);
          const y = 0.82 + (rng() > 0.85 ? rng.range(-0.06, 0) : 0);
          pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.16, 0.18, 0.22, 0.56, rng(), 0.018, 0, 0);
        }
      }

      // 3. 雙曲鞍面薄殼屋頂（高密度碳粉點雲＋朱紅結構錨點）
      const roofN = buf.count - buf.cursor;
      const su = 190, sv = 160;
      const eps = 0.03;
      for (let i = 0; i < roofN; i++) {
        const u = (i % su) / (su - 1);
        const v = Math.floor(i / su) / Math.max(1, Math.ceil(roofN / su) - 1);
        const x = (u - 0.5) * 5.2 + (rng() - 0.5) * 0.018;
        const z = (v - 0.5) * 4.4 + (rng() - 0.5) * 0.018;
        const y = roofY(x, z);
        const hx = roofY(x + eps, z) - roofY(x - eps, z);
        const hz = roofY(x, z + eps) - roofY(x, z - eps);
        const [nx, ny, nz] = norm3(-hx, 2 * eps, -hz);
        const isGrid = ((i % su) % 19 === 0) || (Math.floor(i / su) % 16 === 0);
        const isAnchor = ((i % su) % 38 === 0) && (Math.floor(i / su) % 32 === 0);
        const r = isAnchor ? 0.72 : (isGrid ? 0.06 : 0.14);
        const g = isAnchor ? 0.16 : (isGrid ? 0.07 : 0.16);
        const b = isAnchor ? 0.12 : (isGrid ? 0.10 : 0.20);
        pushPoint(buf, x, y, z, x, y, z, nx, ny, nz, nx, ny, nz, r, g, b, isAnchor ? 0.98 : (isGrid ? 0.88 : 0.56), u, isAnchor ? 0.052 : (isGrid ? 0.026 : 0.019), 0, isAnchor ? 3 : 0);
      }

      // 建築筆式繪圖儀經緯細線與立柱軸線
      const inkLine = [0.14, 0.16, 0.20, 0.34];
      const redLine = [0.72, 0.19, 0.15, 0.52];
      for (let k = -4; k <= 4; k++) {
        const x = (k / 4) * 2.6;
        for (let s = 0; s < 24; s++) {
          const z1 = -2.2 + (s / 24) * 4.4, z2 = -2.2 + ((s + 1) / 24) * 4.4;
          addLine([x, roofY(x, z1), z1], [x, roofY(x, z2), z2], k === 0 ? redLine : inkLine);
        }
      }
      for (let k = -3; k <= 3; k++) {
        const z = (k / 3) * 2.2;
        for (let s = 0; s < 24; s++) {
          const x1 = -2.6 + (s / 24) * 5.2, x2 = -2.6 + ((s + 1) / 24) * 5.2;
          addLine([x1, roofY(x1, z), z], [x2, roofY(x2, z), z], inkLine);
        }
      }
      for (const [cx, cz] of cols) {
        addLine([cx, 0.14, cz], [cx, roofY(cx, cz), cz], [0.15, 0.17, 0.22, 0.42]);
      }

      buf.linePos = new Float32Array(lineVerts);
      buf.lineCol = new Float32Array(lineCols);
      buf.lineCount = lineVerts.length / 3;
      return buf;
    },

    /**
     * 預設 06：奇異吸引子動力流場（80,000 點，Aizawa + Thomas 雙混沌軌道，搭配 spp=8 展現絲綢動態模糊！）
     */
    buildAttractorNebula(count = 80000, seed = 55) {
      const rng = createRng(seed);
      const buf = allocCloud(count);
      const mainN = Math.round(count * 0.94);

      // 以 RK4 數值積分產生 Aizawa 奇異吸引子高密度軌道
      const a = 0.95, b = 0.7, c = 0.6, d = 3.5, e = 0.25, f = 0.1;
      const deriv = (x, y, z) => [
        (z - b) * x - d * y,
        d * x + (z - b) * y,
        c + a * z - (z * z * z) / 3 - (x * x + y * y) * (1 + e * z) + f * z * x * x * x
      ];

      const raw = new Float32Array((mainN + 60) * 3);
      let x = 0.1, y = 0.0, z = 0.0;
      const dt = 0.011;
      // Warmup
      for (let i = 0; i < 600; i++) {
        const [k1x, k1y, k1z] = deriv(x, y, z);
        x += k1x * dt; y += k1y * dt; z += k1z * dt;
      }
      for (let i = 0; i < mainN + 60; i++) {
        const [k1x, k1y, k1z] = deriv(x, y, z);
        const [k2x, k2y, k2z] = deriv(x + 0.5 * dt * k1x, y + 0.5 * dt * k1y, z + 0.5 * dt * k1z);
        const [k3x, k3y, k3z] = deriv(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y, z + 0.5 * dt * k2z);
        const [k4x, k4y, k4z] = deriv(x + dt * k3x, y + dt * k3y, z + dt * k3z);
        x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
        y += (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
        z += (dt / 6) * (k1z + 2 * k2z + 2 * k3z + k4z);
        // 轉成 Y 軸朝上的視覺座標並縮放
        raw[i * 3] = x * 1.48;
        raw[i * 3 + 1] = (z - 0.68) * 1.48;
        raw[i * 3 + 2] = y * 1.48;
      }

      const stepAhead = 28;
      for (let i = 0; i < mainN; i++) {
        const j = i + stepAhead;
        const ax = raw[i * 3], ay = raw[i * 3 + 1], az = raw[i * 3 + 2];
        const bx = raw[j * 3], by = raw[j * 3 + 1], bz = raw[j * 3 + 2];
        const spd = Math.hypot(bx - ax, by - ay, bz - az);
        const sNorm = clamp01(spd / 1.4);
        const [nx, ny, nz] = norm3(ax, ay, az);
        // 速度映射到克制電影光譜：深海青 → 翡翠綠 → 熾熱琥珀金
        const r = 0.16 + 0.96 * Math.pow(sNorm, 1.5);
        const g = 0.58 + 0.28 * Math.sin(sNorm * Math.PI);
        const b = 0.84 * (1 - sNorm * 0.72) + 0.18;
        const spark = rng() < 0.04;
        pushPoint(
          buf, ax, ay, az, bx, by, bz, nx, ny, nz, nx, ny, nz,
          spark ? 1.35 : r, spark ? 1.05 : g, spark ? 0.62 : b,
          spark ? 0.92 : 0.42 + 0.28 * sNorm,
          (i % 1024) / 1024, spark ? 0.032 : 0.014 + 0.012 * sNorm, spark ? 1.1 : 0.15, 0
        );
      }

      // 空間外圍漂浮粒子
      while (buf.cursor < count) {
        const rr = rng.range(2.4, 5.8), th = rng.range(0, Math.PI * 2), py = rng.range(-2.2, 2.2);
        pushPoint(buf, Math.cos(th) * rr, py, Math.sin(th) * rr, Math.cos(th) * rr, py, Math.sin(th) * rr, 0, 1, 0, 0, 1, 0, 0.45, 0.72, 0.85, 0.22, rng(), rng.range(0.018, 0.042), 0.25, 2);
      }
      return buf;
    },

    /**
     * 預設 07：任意繁中／英文 3D 文字點雲凝聚（Canvas2D 體積取樣 → 從流場球殼凝聚成銳利立體字形）
     */
    fromText(title = '光影成詩', subtitle = 'POINT CLOUD CINEMA', options = {}) {
      const targetCount = options.count || 48000;
      const seed = options.seed || 99;
      const rng = createRng(seed);

      const cw = 1280, ch = 560;
      const cv = (typeof OffscreenCanvas !== 'undefined')
        ? new OffscreenCanvas(cw, ch)
        : Object.assign(document.createElement('canvas'), { width: cw, height: ch });
      const ctx = cv.getContext('2d');
      ctx.clearRect(0, 0, cw, ch);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const mainText = String(title || '光影成詩').trim() || '光影成詩';
      const subText = String(subtitle || '').trim();
      const fontSize = mainText.length <= 5 ? 210 : mainText.length <= 10 ? 155 : 112;
      ctx.font = `700 ${fontSize}px "Noto Serif TC", "Microsoft JhengHei", "PingFang TC", Georgia, serif`;
      ctx.fillText(mainText, cw / 2, subText ? ch * 0.42 : ch * 0.50);

      if (subText) {
        ctx.font = '500 44px "Segoe UI", "Noto Sans TC", system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillText(subText, cw / 2, ch * 0.74);
      }

      const img = ctx.getImageData(0, 0, cw, ch).data;
      const hits = [];
      const stride = 2;
      for (let y = stride; y < ch - stride; y += stride) {
        for (let x = stride; x < cw - stride; x += stride) {
          const a = img[(y * cw + x) * 4 + 3];
          if (a > 64) {
            // 計算筆劃邊緣梯度做 3D 斜角法線
            const al = img[(y * cw + (x - stride)) * 4 + 3] / 255;
            const ar = img[(y * cw + (x + stride)) * 4 + 3] / 255;
            const au = img[((y - stride) * cw + x) * 4 + 3] / 255;
            const ad = img[((y + stride) * cw + x) * 4 + 3] / 255;
            const gx = al - ar, gy = ad - au;
            const isEdge = Math.hypot(gx, gy) > 0.25;
            hits.push([x, y, a / 255, gx, gy, isEdge ? 1 : 0]);
          }
        }
      }

      const dustN = Math.round(targetCount * 0.08);
      const textN = targetCount - dustN;
      const buf = allocCloud(targetCount);

      for (let i = 0; i < textN; i++) {
        const h = hits.length ? hits[Math.floor(rng() * hits.length)] : [cw / 2, ch / 2, 1, 0, 0, 0];
        const bx = ((h[0] + rng.range(-1, 1)) / cw - 0.5) * 6.4;
        const by = (0.5 - (h[1] + rng.range(-1, 1)) / ch) * (6.4 * (ch / cw));
        const depthHalf = h[5] ? 0.10 : 0.16;
        const bz = rng.range(-depthHalf, depthHalf);
        const [nbx, nby, nbz] = norm3(h[3] * 1.4, h[4] * 1.4, bz >= 0 ? 1.0 : -1.0);

        // Shape A：開場為優雅環繞星環，隨進度凝聚為 3D 文字
        const u = i / textN;
        const th = GOLDEN_ANGLE * i * 0.65;
        const rr = 1.85 + 1.55 * Math.sqrt(rng());
        const ax = Math.cos(th) * rr;
        const ay = (rng() - 0.5) * 1.6 + Math.sin(th * 2.0) * 0.35;
        const az = Math.sin(th) * rr;
        const [nax, nay, naz] = norm3(ax, ay, az);

        const isSub = h[1] > ch * 0.62;
        const edgeGlow = h[5] > 0.5;
        const r = isSub ? 0.58 : (edgeGlow ? 1.18 : 0.94);
        const g = isSub ? 0.78 : (edgeGlow ? 0.92 : 0.88);
        const b = isSub ? 0.94 : (edgeGlow ? 0.62 : 0.80);

        // 依 X 軸由左至右產生波浪式凝聚節奏
        const staggerPhase = clamp01((bx + 3.2) / 6.4 * 0.78 + rng() * 0.22);
        pushPoint(
          buf, ax, ay, az, bx, by, bz, nax, nay, naz, nbx, nby, nbz,
          r, g, b, 0.55 + 0.38 * h[2], staggerPhase,
          edgeGlow ? 0.022 : 0.017 + 0.008 * rng(),
          edgeGlow ? 0.52 : 0.12, 0
        );
      }

      for (let i = 0; i < dustN; i++) {
        const x = rng.range(-4.8, 4.8), y = rng.range(-2.4, 2.4), z = rng.range(-2.5, 3.2);
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.96, 0.80, 0.56, 0.24, rng(), rng.range(0.018, 0.044), 0.35, 2);
      }
      return buf;
    },

    /**
     * 預設 08：任意圖片 → 2.5D 深度浮雕點雲雕塑（支援使用者上傳圖片或內建離線程序畫作）
     */
    fromImageData(imageSource, options = {}) {
      const targetW = options.gridW || 280;
      const targetH = options.gridH || 180;
      const depthScale = options.depthScale ?? 1.55;
      const seed = options.seed || 64;
      const rng = createRng(seed);

      const cv = (typeof OffscreenCanvas !== 'undefined')
        ? new OffscreenCanvas(targetW, targetH)
        : Object.assign(document.createElement('canvas'), { width: targetW, height: targetH });
      const ctx = cv.getContext('2d');

      if (imageSource) {
        // 等比居中鋪滿
        const sw = imageSource.width || targetW;
        const sh = imageSource.height || targetH;
        const scale = Math.max(targetW / sw, targetH / sh);
        const dw = sw * scale, dh = sh * scale;
        ctx.drawImage(imageSource, (targetW - dw) * 0.5, (targetH - dh) * 0.5, dw, dh);
      } else {
        // 內建 100% 離線程序生成：阿爾卑斯晨曦雪峰與湖泊光影圖
        const gSky = ctx.createLinearGradient(0, 0, 0, targetH * 0.62);
        gSky.addColorStop(0, '#132036');
        gSky.addColorStop(0.55, '#4b556b');
        gSky.addColorStop(0.88, '#d98a54');
        gSky.addColorStop(1, '#f4c78a');
        ctx.fillStyle = gSky;
        ctx.fillRect(0, 0, targetW, targetH);

        // 朝陽
        const sunG = ctx.createRadialGradient(targetW * 0.58, targetH * 0.48, 2, targetW * 0.58, targetH * 0.48, targetW * 0.26);
        sunG.addColorStop(0, '#fff7dc');
        sunG.addColorStop(0.25, 'rgba(255,196,120,0.85)');
        sunG.addColorStop(1, 'rgba(255,160,90,0)');
        ctx.fillStyle = sunG;
        ctx.fillRect(0, 0, targetW, targetH);

        // 遠近三層山脊
        const drawRidge = (yBase, amp, freq, phase, colTop, colBot) => {
          const g = ctx.createLinearGradient(0, yBase - amp, 0, targetH * 0.68);
          g.addColorStop(0, colTop); g.addColorStop(1, colBot);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(0, targetH);
          for (let x = 0; x <= targetW; x += 2) {
            const nx = x / targetW;
            const h = amp * (0.55 * Math.sin(nx * freq + phase) + 0.35 * Math.cos(nx * freq * 2.3 - phase) + 0.25 * fbm2(nx * 6 + phase, phase, 3));
            ctx.lineTo(x, yBase - Math.abs(h));
          }
          ctx.lineTo(targetW, targetH);
          ctx.closePath();
          ctx.fill();
        };
        drawRidge(targetH * 0.58, 52, 5.2, 1.1, '#e8c4a6', '#4a5568');
        drawRidge(targetH * 0.64, 44, 7.4, 2.7, '#708499', '#253244');
        drawRidge(targetH * 0.70, 32, 9.1, 0.4, '#2c3d4c', '#121b24');

        // 湖面與金光倒影
        const gLake = ctx.createLinearGradient(0, targetH * 0.64, 0, targetH);
        gLake.addColorStop(0, '#2a3c4f');
        gLake.addColorStop(0.5, '#192736');
        gLake.addColorStop(1, '#0d151f');
        ctx.fillStyle = gLake;
        ctx.fillRect(0, targetH * 0.64, targetW, targetH * 0.36);

        const refG = ctx.createRadialGradient(targetW * 0.58, targetH * 0.72, 2, targetW * 0.58, targetH * 0.80, targetW * 0.24);
        refG.addColorStop(0, 'rgba(255,212,140,0.85)');
        refG.addColorStop(0.5, 'rgba(235,148,86,0.35)');
        refG.addColorStop(1, 'rgba(20,30,45,0)');
        ctx.fillStyle = refG;
        ctx.fillRect(0, targetH * 0.64, targetW, targetH * 0.36);
      }

      const data = ctx.getImageData(0, 0, targetW, targetH).data;
      const depthMap = new Float32Array(targetW * targetH);
      for (let y = 0; y < targetH; y++) {
        const v = y / (targetH - 1);
        for (let x = 0; x < targetW; x++) {
          const idx = (y * targetW + x) * 4;
          const luma = (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) / 255;
          // 結合亮度浮雕＋自然前景透視坡度（畫面下方微近、上方微遠）
          depthMap[y * targetW + x] = (luma * 0.72 + Math.pow(v, 1.35) * 0.45 - 0.55) * depthScale;
        }
      }

      const dustN = 1800;
      const totalN = targetW * targetH + dustN;
      const buf = allocCloud(totalN);
      const aspect = targetW / targetH;
      const spanW = 4.9, spanH = spanW / aspect;

      for (let y = 0; y < targetH; y++) {
        const v = y / (targetH - 1);
        for (let x = 0; x < targetW; x++) {
          const u = x / (targetW - 1);
          const pIdx = y * targetW + x;
          const idx = pIdx * 4;
          const sr = data[idx] / 255, sg = data[idx + 1] / 255, sb = data[idx + 2] / 255;
          // 輕度線性壓縮保留豐富層次與中暗部色彩
          const lr = Math.pow(sr, 1.55), lg = Math.pow(sg, 1.55), lb = Math.pow(sb, 1.55);
          const luma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;

          const bx = (u - 0.5) * spanW + (rng() - 0.5) * 0.008;
          const by = (0.5 - v) * spanH + (rng() - 0.5) * 0.008;
          const bz = depthMap[pIdx];

          // Sobel 深度法線
          const xl = Math.max(0, x - 1), xr = Math.min(targetW - 1, x + 1);
          const yu = Math.max(0, y - 1), yd = Math.min(targetH - 1, y + 1);
          const dzx = depthMap[y * targetW + xr] - depthMap[y * targetW + xl];
          const dzy = depthMap[yu * targetW + x] - depthMap[yd * targetW + x];
          const [nx, ny, nz] = norm3(-dzx * 4.0, -dzy * 4.0, 1.0);

          const ax = bx + (rng() - 0.5) * 0.85;
          const ay = by + (rng() - 0.5) * 0.65;
          const az = bz - rng.range(0.7, 2.0);

          const em = Math.pow(Math.max(0, luma - 0.52), 1.6) * 1.35 + 0.12;
          pushPoint(buf, ax, ay, az, bx, by, bz, nx, ny, nz, nx, ny, nz, lr, lg, lb, 0.88 + 0.12 * luma, u * 0.6 + v * 0.4, 0.024 + 0.012 * luma, em, 0);
        }
      }

      for (let i = 0; i < dustN; i++) {
        const x = rng.range(-3.6, 3.6), y = rng.range(-2.2, 2.2), z = rng.range(-1.5, 2.4);
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.96, 0.80, 0.58, 0.22, rng(), rng.range(0.018, 0.044), 0.3, 2);
      }
      return buf;
    },

    /**
     * v4 高清晰 1080p 自適應筆觸點雲生成器（僅於點雲式影片啟用）：
     *  - 支援真實深度圖（depthSource）＋ Sobel 結構張量（Structure Tensor）計算局部筆觸切線
     *  - 特徵導向自適應重要度採樣（預設 220,000 點）：高頻細節／前景剪影加密保 1080p 清晰度，平坦背景區呈現風格化筆觸
     *  - 深度斷層去飛點（Flying-Pixel Filter）＋ 剪影邊緣鎖實，徹底消除 2.5D 拉絲毛邊
     */
    fromImageAndDepth(colorSource, depthSource = null, options = {}) {
      const workW = options.workW || 640;
      const workH = options.workH || 360;
      const targetPoints = clamp(Math.round(options.targetPoints || 220000), 40000, 320000);
      const depthScale = options.depthScale ?? 1.65;
      const adaptive = options.adaptive || {};
      const detailRatio = clamp(adaptive.detailRatio ?? 0.65, 0.25, 0.9);
      const flatAspect = clamp(adaptive.flatAspect ?? 2.0, 1.0, 4.5);
      const detailAspect = clamp(adaptive.detailAspect ?? 1.1, 1.0, 2.0);
      const flatSizeMul = adaptive.flatSizeMul ?? 1.65;
      const detailSizeMul = adaptive.detailSizeMul ?? 0.70;
      const flyingThresh = adaptive.flyingPixelThreshold ?? 0.085;
      const silhouetteBoost = adaptive.silhouetteBoost ?? 1.4;
      const brushStrength = options.brushStrength ?? 1.0;
      const seed = options.seed || 2026;
      const rng = createRng(seed);

      const makeCanvas = (w, h) => (typeof OffscreenCanvas !== 'undefined')
        ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement('canvas'), { width: w, height: h });

      const cvCol = makeCanvas(workW, workH);
      const ctxCol = cvCol.getContext('2d');
      if (colorSource) {
        const sw = colorSource.width || workW;
        const sh = colorSource.height || workH;
        const sc = Math.max(workW / sw, workH / sh);
        const dw = sw * sc, dh = sh * sc;
        ctxCol.drawImage(colorSource, (workW - dw) * 0.5, (workH - dh) * 0.5, dw, dh);
      } else {
        // 離線自檢備援圖
        const g = ctxCol.createLinearGradient(0, 0, workW, workH);
        g.addColorStop(0, '#182436'); g.addColorStop(0.55, '#5a6e82'); g.addColorStop(1, '#dca062');
        ctxCol.fillStyle = g; ctxCol.fillRect(0, 0, workW, workH);
      }
      const colData = ctxCol.getImageData(0, 0, workW, workH).data;

      // 1. 讀取真實深度圖（0=最遠, 1=最近）或離線透視推算
      const npix = workW * workH;
      const lumaArr = new Float32Array(npix);
      const depthNorm = new Float32Array(npix);
      let dData = null;
      if (depthSource) {
        const cvD = makeCanvas(workW, workH);
        const ctxD = cvD.getContext('2d');
        const sw = depthSource.width || workW;
        const sh = depthSource.height || workH;
        const sc = Math.max(workW / sw, workH / sh);
        const dw = sw * sc, dh = sh * sc;
        ctxD.drawImage(depthSource, (workW - dw) * 0.5, (workH - dh) * 0.5, dw, dh);
        dData = ctxD.getImageData(0, 0, workW, workH).data;
      }

      for (let y = 0; y < workH; y++) {
        const v = y / (workH - 1);
        for (let x = 0; x < workW; x++) {
          const p = y * workW + x;
          const i4 = p * 4;
          const lum = (0.2126 * colData[i4] + 0.7152 * colData[i4 + 1] + 0.0722 * colData[i4 + 2]) / 255;
          lumaArr[p] = lum;
          depthNorm[p] = dData ? (dData[i4] / 255) : clamp01(Math.pow(v, 1.25) * 0.52 + lum * 0.48);
        }
      }

      // 2. 計算 Sobel 色彩梯度、結構張量切線 (tx, ty) 與深度斷層飛點遮罩
      const edgeMag = new Float32Array(npix);
      const tanX = new Float32Array(npix);
      const tanY = new Float32Array(npix);
      const validMask = new Uint8Array(npix);
      const silhouetteMask = new Uint8Array(npix);
      const weights = new Float32Array(npix);

      let sumW = 0;
      for (let y = 0; y < workH; y++) {
        const yu = Math.max(0, y - 1), yd = Math.min(workH - 1, y + 1);
        for (let x = 0; x < workW; x++) {
          const xl = Math.max(0, x - 1), xr = Math.min(workW - 1, x + 1);
          const p = y * workW + x;
          const gx = lumaArr[y * workW + xr] - lumaArr[y * workW + xl];
          const gy = lumaArr[yd * workW + x] - lumaArr[yu * workW + x];
          const mag = Math.hypot(gx, gy);
          edgeMag[p] = mag;

          // 切線方向垂直於亮度梯度（順著物體邊緣與紋理走）
          if (mag > 0.008) {
            tanX[p] = -gy / mag;
            tanY[p] = -gx / mag; // Y 軸翻轉對齊 3D 世界 +Y 朝上
          } else {
            tanX[p] = 1.0;
            tanY[p] = 0.0;
          }

          // 深度斷層檢測（過濾前景/背景之間的拉絲過渡飛點）
          const dC = depthNorm[p];
          const dL = depthNorm[y * workW + xl], dR = depthNorm[y * workW + xr];
          const dU = depthNorm[yu * workW + x], dD = depthNorm[yd * workW + x];
          const maxDz = Math.max(Math.abs(dC - dL), Math.abs(dC - dR), Math.abs(dC - dU), Math.abs(dC - dD));
          const isFlying = maxDz > flyingThresh && (dC < Math.max(dL, dR, dU, dD) - flyingThresh * 0.45);
          if (isFlying) {
            validMask[p] = 0;
            weights[p] = 0;
            continue;
          }
          validMask[p] = 1;
          const isSil = maxDz > flyingThresh * 0.65 && dC >= Math.max(dL, dR, dU, dD) - 0.02;
          silhouetteMask[p] = isSil ? 1 : 0;

          // 特徵重要度權重：結合高頻邊緣、前景深度與剪影邊緣鎖實
          const detailFactor = clamp01(mag * 5.2);
          const fgWeight = 0.55 + 0.75 * dC;
          const wFlat = 1.0 - detailRatio;
          const wDet = detailRatio * (0.25 + 2.8 * detailFactor) * fgWeight * (isSil ? silhouetteBoost : 1.0);
          const wt = Math.max(0.05, wFlat * 0.65 + wDet);
          weights[p] = wt;
          sumW += wt;
        }
      }

      // 3. 確定性系統重要度採樣（CDF + 低差異步進，零隨機空洞）
      const dustN = Math.min(2200, Math.round(targetPoints * 0.01));
      const sampleN = Math.max(1000, targetPoints - dustN);
      const buf = allocCloud(sampleN + dustN);
      buf.tangentX = new Float32Array(sampleN + dustN);
      buf.tangentY = new Float32Array(sampleN + dustN);
      buf.brushAspect = new Float32Array(sampleN + dustN);

      const cdf = new Float64Array(npix);
      let acc = 0;
      const invSum = 1.0 / Math.max(1e-6, sumW);
      for (let i = 0; i < npix; i++) {
        acc += weights[i] * invSum;
        cdf[i] = acc;
      }

      const aspect = workW / workH;
      const spanW = 5.1, spanH = spanW / aspect;
      const pxWorld = spanW / workW;
      const basePt = pxWorld * 1.15;

      let pCur = 0;
      for (let s = 0; s < sampleN; s++) {
        const target = (s + 0.5) / sampleN;
        while (pCur < npix - 1 && cdf[pCur] < target) pCur++;
        const x = pCur % workW;
        const y = (pCur / workW) | 0;
        const u = (x + (rng() - 0.5) * 0.85) / (workW - 1);
        const v = (y + (rng() - 0.5) * 0.85) / (workH - 1);

        const i4 = pCur * 4;
        const sr = colData[i4] / 255, sg = colData[i4 + 1] / 255, sb = colData[i4 + 2] / 255;
        const lr = Math.pow(sr, 1.52), lg = Math.pow(sg, 1.52), lb = Math.pow(sb, 1.52);
        const lum = lumaArr[pCur];
        const dC = depthNorm[pCur];

        const bx = (u - 0.5) * spanW;
        const by = (0.5 - v) * spanH;
        const bz = (dC - 0.5) * depthScale;

        // Sobel 深度法線
        const xl = Math.max(0, x - 1), xr = Math.min(workW - 1, x + 1);
        const yu = Math.max(0, y - 1), yd = Math.min(workH - 1, y + 1);
        const dzx = (depthNorm[y * workW + xr] - depthNorm[y * workW + xl]) * depthScale;
        const dzy = (depthNorm[yu * workW + x] - depthNorm[yd * workW + x]) * depthScale;
        const [nx, ny, nz] = norm3(-dzx * 4.5, -dzy * 4.5, 1.0);

        // 依據局部高頻細節強度插值「筆觸大小」與「長寬比」：細節處細銳、平坦處有風格筆觸
        const detailT = clamp01(edgeMag[pCur] * 5.6 + (silhouetteMask[pCur] ? 0.55 : 0.0));
        const sizeMul = flatSizeMul + (detailSizeMul - flatSizeMul) * detailT;
        const rawAsp = flatAspect + (detailAspect - flatAspect) * detailT;
        const bAsp = 1.0 + (rawAsp - 1.0) * clamp(brushStrength, 0, 1.5);
        const ptSz = basePt * sizeMul;

        const ax = bx + (rng() - 0.5) * 0.9;
        const ay = by + (rng() - 0.5) * 0.65;
        const az = bz - rng.range(0.6, 1.8);
        const em = Math.pow(Math.max(0, lum - 0.58), 1.7) * 0.65 + 0.05;

        const outIdx = buf.cursor;
        pushPoint(
          buf, ax, ay, az, bx, by, bz, nx, ny, nz, nx, ny, nz,
          lr, lg, lb, 0.92 + 0.08 * detailT,
          clamp01(u * 0.65 + v * 0.35), ptSz, em, 0
        );
        buf.tangentX[outIdx] = tanX[pCur];
        buf.tangentY[outIdx] = tanY[pCur];
        buf.brushAspect[outIdx] = bAsp;
      }

      // 輕量空間微塵（groupId = 2）營造深邃空氣層次
      for (let i = 0; i < dustN; i++) {
        const x = rng.range(-3.5, 3.5), y = rng.range(-2.0, 2.0), z = rng.range(-1.4, 2.0);
        const outIdx = buf.cursor;
        pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 0.95, 0.86, 0.72, 0.16, rng(), rng.range(0.012, 0.026), 0.18, 2);
        buf.tangentX[outIdx] = 1;
        buf.tangentY[outIdx] = 0;
        buf.brushAspect[outIdx] = 1.0;
      }
      return buf;
    },

    /**
     * 將兩張分鏡點雲組合成同粒子數的 Morph 緩衝（aPosA = 圖 A, aPosB = 圖 B），支援 Bitangent Curl 跨分鏡粒子重組
     */
    buildMorphCloudPair(cloudA, cloudB) {
      const nA = cloudA.cursor || cloudA.count;
      const nB = cloudB.cursor || cloudB.count;
      const n = Math.min(nA, nB);
      const buf = allocCloud(n);
      buf.tangentX = new Float32Array(n);
      buf.tangentY = new Float32Array(n);
      buf.brushAspect = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const i3 = i * 3, i4 = i * 4;
        pushPoint(
          buf,
          cloudA.posB[i3], cloudA.posB[i3 + 1], cloudA.posB[i3 + 2],
          cloudB.posB[i3], cloudB.posB[i3 + 1], cloudB.posB[i3 + 2],
          cloudA.normB[i3], cloudA.normB[i3 + 1], cloudA.normB[i3 + 2],
          cloudB.normB[i3], cloudB.normB[i3 + 1], cloudB.normB[i3 + 2],
          cloudB.col[i4], cloudB.col[i4 + 1], cloudB.col[i4 + 2], cloudB.col[i4 + 3],
          cloudB.meta[i4], cloudB.meta[i4 + 1], cloudB.meta[i4 + 2], cloudB.meta[i4 + 3]
        );
        buf.tangentX[i] = cloudB.tangentX ? cloudB.tangentX[i] : 1;
        buf.tangentY[i] = cloudB.tangentY ? cloudB.tangentY[i] : 0;
        buf.brushAspect[i] = cloudB.brushAspect ? cloudB.brushAspect[i] : 1.0;
      }
      return buf;
    },

    /**
     * 開發者擴充介面：將任意自訂 3D 點資料陣列 [{x,y,z, r,g,b, a, nx,ny,nz, size, emissive}] 轉為 GPU 點雲
     */
    fromCustomData(points = []) {
      const n = Math.max(1, points.length);
      const buf = allocCloud(n);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const [nx, ny, nz] = norm3(p.nx ?? 0, p.ny ?? 1, p.nz ?? 0);
        pushPoint(
          buf, p.x || 0, p.y || 0, p.z || 0, p.x2 ?? p.x ?? 0, p.y2 ?? p.y ?? 0, p.z2 ?? p.z ?? 0,
          nx, ny, nz, nx, ny, nz,
          p.r ?? 0.85, p.g ?? 0.88, p.b ?? 0.92, p.a ?? 0.8,
          p.phase ?? (i / n), p.size ?? 0.025, p.emissive ?? 0.0, p.groupId ?? 0
        );
      }
      return buf;
    },

    /**
     * 預設 9：100,000 顆薰香煙霧流場（借鏡 realistic-webgl-smoke：底部層流→多股煙絲分離→頂部 3D 捲曲紊流）
     * 100% 無狀態確定性，任意跳幀位元完全一致
     */
    buildIncenseSmokeWisps(count = 100000, seed = 88) {
      const rng = createRng(seed);
      const emberN = 2200;
      const burnerN = 1800;
      const smokeN = Math.max(10000, count - emberN - burnerN);
      const buf = allocCloud(smokeN + emberN + burnerN);

      const wispCount = 5;
      for (let i = 0; i < smokeN; i++) {
        const wispIdx = i % wispCount;
        const rSeed = rng();
        const ox = (rng() - 0.5) * 0.032;
        const oy = -1.42 + (rng() - 0.5) * 0.016;
        const oz = (rng() - 0.5) * 0.032;
        const speed = 0.075 + 0.042 * rng();
        const baseA = 0.015 + 0.024 * Math.pow(rng(), 1.5);
        const baseSz = 0.028 + 0.034 * rng();
        pushPoint(
          buf, ox, oy, oz, wispIdx, rSeed, speed,
          0, 1, 0, 0, 1, 0,
          0.95, 0.96, 1.0, baseA,
          rng(), baseSz, 0.18, 0
        );
      }

      // 底部微光線香頭與細長香枝＋銅香爐剪影（清楚入鏡作為畫面視覺定錨）
      for (let i = 0; i < burnerN; i++) {
        const u = i / burnerN;
        if (i < 520) {
          const th = rng() * Math.PI * 2;
          const r = 0.028 * Math.sqrt(rng());
          const x = Math.cos(th) * r, y = -1.44 + (rng() - 0.5) * 0.04, z = Math.sin(th) * r;
          pushPoint(buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0, 1.45, 0.52, 0.16, 0.92, rng(), 0.026, 2.6, 2);
        } else {
          const isDish = u > 0.52;
          if (!isDish) {
            const h = -2.02 + ((u - 0.28) / 0.24) * 0.56;
            const x = (rng() - 0.5) * 0.022, z = (rng() - 0.5) * 0.022;
            pushPoint(buf, x, h, z, x, h, z, 0, 0, 1, 0, 0, 1, 0.42, 0.30, 0.22, 0.78, rng(), 0.018, 0.08, 2);
          } else {
            const th = rng() * Math.PI * 2;
            const r = 0.14 + 0.72 * Math.sqrt(rng());
            const y = -2.02 + Math.pow(r / 0.86, 2.0) * 0.15;
            pushPoint(buf, Math.cos(th) * r, y, Math.sin(th) * r, Math.cos(th) * r, y, Math.sin(th) * r, 0, 1, 0, 0, 1, 0, 0.52, 0.38, 0.26, 0.52, rng(), 0.020, 0.12, 2);
          }
        }
      }

      // 空間飄浮金塵散景
      for (let i = 0; i < emberN; i++) {
        const x = rng.range(-3.8, 3.8);
        const y = rng.range(-2.2, 3.0);
        const z = rng.range(-2.5, 2.6);
        const warm = rng() > 0.45;
        pushPoint(
          buf, x, y, z, x, y, z, 0, 1, 0, 0, 1, 0,
          warm ? 1.05 : 0.52, warm ? 0.76 : 0.70, warm ? 0.44 : 0.94,
          0.18 + 0.24 * rng(), rng(), rng.range(0.014, 0.036), 0.55, 2
        );
      }
      return buf;
    }
  };

  // =========================================================================
  // 2. 策展級電影色票覆寫組（嚴守 Anti-Slop，拒絕廉價純黑純白與AI紫霓虹）
  // =========================================================================
  const PALETTES = {
    native: { name: '預設原生配色（依場景客製）', mix: 0.0 },
    'golden-dusk': {
      name: '落日金琥珀（電影暖冷對比）', mix: 0.72,
      tintA: [0.22, 0.36, 0.56], tintB: [1.18, 0.74, 0.34],
      sunCol: [1.35, 0.84, 0.45], rimCol: [1.25, 0.76, 0.36],
      skyZenith: [0.04, 0.06, 0.11], skyHorizon: [0.24, 0.14, 0.09], fogCol: [0.16, 0.10, 0.07]
    },
    'arctic-slate': {
      name: '極地冷石板（理性科技紀錄片）', mix: 0.72,
      tintA: [0.20, 0.48, 0.72], tintB: [0.86, 0.94, 0.98],
      sunCol: [0.95, 1.04, 1.15], rimCol: [0.55, 0.86, 1.10],
      skyZenith: [0.025, 0.04, 0.068], skyHorizon: [0.06, 0.11, 0.17], fogCol: [0.045, 0.08, 0.12]
    },
    'ember-noir': {
      name: '黑曜熔金（高反差奢華形象）', mix: 0.76,
      tintA: [0.34, 0.28, 0.24], tintB: [1.25, 0.64, 0.24],
      sunCol: [1.25, 0.75, 0.38], rimCol: [1.35, 0.58, 0.22],
      skyZenith: [0.025, 0.022, 0.024], skyHorizon: [0.12, 0.065, 0.04], fogCol: [0.08, 0.045, 0.03]
    },
    'emerald-mist': {
      name: '森霧青瓷（自然生態與永續）', mix: 0.70,
      tintA: [0.14, 0.46, 0.44], tintB: [0.84, 0.92, 0.68],
      sunCol: [0.98, 1.05, 0.84], rimCol: [0.58, 0.95, 0.78],
      skyZenith: [0.02, 0.055, 0.058], skyHorizon: [0.07, 0.14, 0.13], fogCol: [0.05, 0.11, 0.10]
    },
    'ink-rice-paper': {
      name: '宣紙濃墨（淺色東方留白）', mix: 0.0, forcePaper: true,
      skyZenith: [0.935, 0.905, 0.858], skyHorizon: [0.948, 0.922, 0.878], skyGround: [0.915, 0.885, 0.835],
      fogCol: [0.938, 0.910, 0.865]
    },
    'zandclass-editorial': {
      name: 'ZANDCLASS_01｜東方法式和紙墨彩', mix: 0.96, forcePaper: true, allowPaperTint: true,
      // 生成色 #F2EFE6 / 鳥之子色 #E6DFD2 / 墨色 #353936 / 藍鼠 #536775 / 灰陶紅 #A98477（兼顧低飽和與閱讀明度差）
      tintA: [0.165, 0.210, 0.238], tintB: [0.535, 0.388, 0.342],
      skyZenith: [0.949, 0.937, 0.902], skyHorizon: [0.935, 0.920, 0.880], skyGround: [0.906, 0.880, 0.830],
      fogCol: [0.941, 0.926, 0.888]
    }
  };

  // =========================================================================
  // 3. 8 大預設完整導演腳本（運鏡＋光影＋大氣＋HDR 後製）
  // =========================================================================
  const PRESET_CONFIGS = {
    'morph-sculpture': {
      name: '雕塑點雲拓撲演化',
      subtitle: '65,000 微粒 · 諧波球殼 ↔ 紐結星臂 · 長焦散景移焦',
      tone: 'dark',
      shadingMode: 0,
      additive: true,
      flowMode: 0,
      morphWindow: [0.16, 0.82],
      morphStagger: 0.42,
      turbAmp: 0.028, turbFreq: 0.85,
      sizeScale: 0.95, minPtPx: 1.2, maxPtPx: 24.0,
      dofStrength: 0.36, bokehExpand: 2.5, bokehDim: 2.1, apertureScale: 0.038,
      sunDir: [0.68, 0.55, 0.48], sunCol: [1.08, 0.86, 0.62], ambientCol: [0.20, 0.32, 0.48], rimCol: [0.95, 0.74, 0.48],
      skyZenith: [0.018, 0.026, 0.046], skyHorizon: [0.048, 0.068, 0.105], skyGround: [0.014, 0.018, 0.030],
      sunGlowCol: [0.92, 0.68, 0.42], sunIntensity: 0.22, sunDiscSize: 0.0, mieG: 0.70,
      fogCol: [0.036, 0.054, 0.086], fogGround: 0.035, fogAir: 0.028, fogHeight: 6.0,
      scan: { axis: [0, 1, 0], from: -2.2, to: 2.2, width: 0.24, strength: 0.55, col: [1.10, 0.84, 0.48] },
      shot: {
        ease: 'reveal', smooth: 0.04,
        keys: [
          { pos: [2.45, 0.65, 3.65], look: [0.08, 0.04, 0.0], focal: 50, focus: 4.15, fstop: 2.8 },
          { pos: [3.85, 1.15, 4.65], look: [0.0, 0.0, 0.0], focal: 40, focus: 5.95, fstop: 3.5 },
          { pos: [-2.45, 1.45, 5.45], look: [0.0, 0.0, 0.0], focal: 36, focus: 6.10, fstop: 4.2 }
        ]
      },
      post: { exposure: 0.96, bloom: 0.15, bloomThreshold: 0.62, tonemap: 2, highlightWarmth: 0.26, vignette: 0.32, grain: 0.008 }
    },

    'sunset-harbor-city': {
      name: '落日水岸點雲城市',
      subtitle: '85,000 微粒 · 純程式濱海天際線 · 拱橋暖燈與夕陽水面耀光',
      tone: 'dark',
      shadingMode: 1,
      additive: false,
      edlStrength: 0.35,
      splatStyle: 'surfel',
      flowMode: 0,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.0, turbFreq: 1.0,
      sizeScale: 1.56, minPtPx: 1.8, maxPtPx: 26.0,
      dofStrength: 0.22, bokehExpand: 1.8, bokehDim: 1.15, apertureScale: 0.022,
      sunDir: [-0.20, 0.085, -0.97], sunCol: [1.05, 0.56, 0.28], ambientCol: [0.36, 0.26, 0.34], rimCol: [0.48, 0.26, 0.14],
      skyZenith: [0.038, 0.044, 0.105], skyHorizon: [0.54, 0.22, 0.10], skyGround: [0.022, 0.020, 0.034],
      sunGlowCol: [1.22, 0.68, 0.28], sunIntensity: 0.52, sunDiscSize: 0.020, mieG: 0.80,
      fogCol: [0.22, 0.11, 0.075], fogGround: 0.015, fogAir: 0.008, fogHeight: 2.4,
      shot: {
        ease: 'reveal', smooth: 0.045,
        keys: [
          { pos: [-1.85, 0.86, 5.15], look: [-0.45, 0.92, -2.0], focal: 46, focus: 5.2, fstop: 3.2 },
          { pos: [0.25, 1.38, 5.95], look: [-0.15, 0.98, -2.5], focal: 38, focus: 7.4, fstop: 4.8 },
          { pos: [2.55, 2.15, 6.65], look: [-0.10, 1.04, -2.9], focal: 32, focus: 9.4, fstop: 6.3 }
        ]
      },
      post: { exposure: 1.06, bloom: 0.18, bloomThreshold: 0.85, tonemap: 2, punch: 0.55, highlightWarmth: 0.32, saturation: 1.12, contrast: 1.10, vignette: 0.30, grain: 0.008 }
    },

    'ink-shanshui-cloud': {
      name: '宣紙水墨山水點雲',
      subtitle: '75,000 墨點 · 三遠法群峰松亭 · 宣紙纖維融合與朱印點睛',
      tone: 'light',
      shadingMode: 2,
      additive: false,
      splatStyle: 'brush',
      flowMode: 0,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.005, turbFreq: 0.6,
      sizeScale: 1.58, minPtPx: 1.6, maxPtPx: 30.0,
      dofStrength: 0.18, bokehExpand: 1.4, bokehDim: 0.65, apertureScale: 0.014,
      sunDir: [0.45, 0.65, 0.60], sunCol: [1.0, 0.98, 0.94], ambientCol: [0.85, 0.84, 0.82], rimCol: [0.0, 0.0, 0.0],
      skyZenith: [0.935, 0.905, 0.858], skyHorizon: [0.952, 0.925, 0.878], skyGround: [0.922, 0.892, 0.842],
      sunGlowCol: [0.96, 0.84, 0.62], sunIntensity: 0.25, sunDiscSize: 0.0, mieG: 0.60,
      fogCol: [0.942, 0.914, 0.868], fogGround: 0.044, fogAir: 0.022, fogHeight: 2.0,
      shot: {
        ease: 'inout', smooth: 0.05,
        keys: [
          { pos: [-0.95, 1.52, 5.75], look: [-0.45, 1.38, -1.8], focal: 40, focus: 5.0, fstop: 4.5 },
          { pos: [-0.15, 1.62, 5.95], look: [-0.10, 1.35, -2.2], focal: 36, focus: 6.8, fstop: 5.6 },
          { pos: [0.65, 1.72, 6.25], look: [0.10, 1.32, -2.6], focal: 34, focus: 7.8, fstop: 6.3 }
        ]
      },
      post: { exposure: 1.0, bloom: 0.0, tonemap: 3, highlightWarmth: 0.0, saturation: 1.06, contrast: 1.12, vignette: 0.14, grain: 0.004, chromAb: 0.0, sharpen: 0.12, paperAmt: 0.065, inkWick: 0.45 }
    },

    'lidar-topography': {
      name: '精密 LiDAR 地形測繪',
      subtitle: '70,000 測繪點 · 峽谷山脊等高線 · 雷達掃描光帶與高空霧',
      tone: 'dark',
      shadingMode: 1,
      additive: true,
      edlStrength: 0.72,
      splatStyle: 'surfel',
      flowMode: 0,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.0, turbFreq: 1.0,
      sizeScale: 1.15, minPtPx: 1.25, maxPtPx: 22.0,
      dofStrength: 0.28, bokehExpand: 1.9, bokehDim: 1.4, apertureScale: 0.025,
      sunDir: [0.75, 0.60, 0.28], sunCol: [1.22, 0.98, 0.76], ambientCol: [0.22, 0.36, 0.48], rimCol: [0.48, 0.85, 1.0],
      skyZenith: [0.018, 0.028, 0.042], skyHorizon: [0.045, 0.075, 0.105], skyGround: [0.014, 0.020, 0.030],
      sunGlowCol: [0.45, 0.78, 0.92], sunIntensity: 0.25, sunDiscSize: 0.0, mieG: 0.65,
      fogCol: [0.032, 0.052, 0.075], fogGround: 0.055, fogAir: 0.042, fogHeight: 2.5,
      scan: { axis: [1, 0, 0.25], from: -4.8, to: 4.8, width: 0.32, strength: 0.95, col: [1.15, 0.82, 0.42] },
      shot: {
        ease: 'inout', smooth: 0.04,
        keys: [
          { pos: [-4.1, 2.35, 4.35], look: [0.2, 0.25, -0.3], focal: 42, focus: 5.5, fstop: 4.0 },
          { pos: [0.55, 2.85, 5.15], look: [0.0, 0.20, -0.2], focal: 36, focus: 6.2, fstop: 5.6 },
          { pos: [4.45, 2.45, 3.85], look: [-0.2, 0.25, -0.1], focal: 38, focus: 5.8, fstop: 4.5 }
        ]
      },
      post: { exposure: 1.06, bloom: 0.16, bloomThreshold: 0.52, tonemap: 2, highlightWarmth: 0.18, vignette: 0.28, grain: 0.007 }
    },

    'architect-pavilion': {
      name: '極簡建築白模點雲',
      subtitle: '60,000 碳粉點 · 雙曲薄殼屋頂與柱列 · 建築繪圖儀美學',
      tone: 'light',
      shadingMode: 2,
      additive: false,
      edlStrength: 0.45,
      splatStyle: 'surfel',
      flowMode: 0,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.0, turbFreq: 1.0,
      sizeScale: 1.38, minPtPx: 1.45, maxPtPx: 22.0,
      dofStrength: 0.20, bokehExpand: 1.4, bokehDim: 0.7, apertureScale: 0.018,
      sunDir: [0.65, 0.72, 0.35], sunCol: [1.0, 0.99, 0.96], ambientCol: [0.88, 0.88, 0.89], rimCol: [0, 0, 0],
      skyZenith: [0.942, 0.932, 0.908], skyHorizon: [0.958, 0.948, 0.926], skyGround: [0.922, 0.910, 0.884],
      sunGlowCol: [0.96, 0.92, 0.85], sunIntensity: 0.15, sunDiscSize: 0.0, mieG: 0.5,
      fogCol: [0.948, 0.938, 0.915], fogGround: 0.03, fogAir: 0.022, fogHeight: 4.0,
      shot: {
        ease: 'reveal', smooth: 0.045,
        keys: [
          { pos: [3.65, 1.35, 3.45], look: [0.15, 0.98, 0.0], focal: 46, focus: 4.8, fstop: 3.5 },
          { pos: [5.15, 2.55, 4.95], look: [0.0, 0.88, 0.0], focal: 36, focus: 7.2, fstop: 5.6 },
          { pos: [-3.45, 3.15, 5.85], look: [0.0, 0.85, 0.0], focal: 34, focus: 7.1, fstop: 6.3 }
        ]
      },
      post: { exposure: 1.0, bloom: 0.0, tonemap: 3, highlightWarmth: 0.0, saturation: 1.08, contrast: 1.10, vignette: 0.12, grain: 0.004, chromAb: 0.0, sharpen: 0.12, paperAmt: 0.042, inkWick: 0.14 }
    },

    'attractor-nebula': {
      name: '奇異吸引子動力流場',
      subtitle: '80,000 軌道粒子 · Aizawa 混沌微分流線 · 快門光絲動態模糊',
      tone: 'dark',
      shadingMode: 0,
      additive: true,
      splatStyle: 'fiber',
      flowMode: 1,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.015, turbFreq: 0.9,
      sizeScale: 1.05, minPtPx: 1.2, maxPtPx: 26.0,
      dofStrength: 0.42, bokehExpand: 2.5, bokehDim: 1.85, apertureScale: 0.045,
      sunDir: [0.55, 0.62, 0.56], sunCol: [1.18, 0.92, 0.68], ambientCol: [0.22, 0.38, 0.46], rimCol: [1.10, 0.72, 0.36],
      skyZenith: [0.016, 0.025, 0.036], skyHorizon: [0.042, 0.068, 0.088], skyGround: [0.014, 0.020, 0.028],
      sunGlowCol: [0.95, 0.68, 0.38], sunIntensity: 0.24, sunDiscSize: 0.0, mieG: 0.70,
      fogCol: [0.030, 0.048, 0.065], fogGround: 0.035, fogAir: 0.032, fogHeight: 6.0,
      shot: {
        ease: 'inout', smooth: 0.04,
        keys: [
          { pos: [2.85, 0.65, 3.25], look: [0.0, 0.05, 0.0], focal: 48, focus: 4.2, fstop: 2.6 },
          { pos: [0.35, 1.55, 5.15], look: [0.0, 0.0, 0.0], focal: 38, focus: 5.3, fstop: 3.5 },
          { pos: [-3.75, -0.35, 3.65], look: [0.0, 0.0, 0.0], focal: 36, focus: 5.1, fstop: 4.0 }
        ]
      },
      post: { exposure: 1.06, bloom: 0.18, bloomThreshold: 0.48, tonemap: 2, highlightWarmth: 0.28, vignette: 0.30, grain: 0.008 }
    },

    'typo-point-morph': {
      name: '3D 文字點雲凝聚',
      subtitle: '48,000 體積微粒 · 任意繁中／英文輸入 · 星環渦流凝聚成字',
      tone: 'dark',
      shadingMode: 0,
      additive: true,
      flowMode: 0,
      morphWindow: [0.08, 0.58],
      morphStagger: 0.48,
      turbAmp: 0.010, turbFreq: 0.75,
      sizeScale: 1.00, minPtPx: 1.2, maxPtPx: 24.0,
      dofStrength: 0.32, bokehExpand: 2.4, bokehDim: 1.85, apertureScale: 0.028,
      sunDir: [0.45, 0.55, 0.70], sunCol: [1.20, 1.00, 0.76], ambientCol: [0.28, 0.35, 0.46], rimCol: [1.15, 0.82, 0.46],
      skyZenith: [0.020, 0.025, 0.040], skyHorizon: [0.048, 0.062, 0.092], skyGround: [0.016, 0.020, 0.032],
      sunGlowCol: [1.02, 0.78, 0.48], sunIntensity: 0.22, sunDiscSize: 0.0, mieG: 0.65,
      fogCol: [0.035, 0.048, 0.075], fogGround: 0.022, fogAir: 0.024, fogHeight: 6.0,
      scan: { axis: [1, 0, 0], from: -3.8, to: 3.8, width: 0.42, strength: 0.50, col: [1.15, 0.90, 0.55] },
      shot: {
        ease: 'reveal', smooth: 0.045,
        keys: [
          { pos: [-1.65, 0.35, 5.15], look: [0.0, 0.0, 0.0], focal: 46, focus: 5.3, fstop: 2.8 },
          { pos: [0.0, 0.06, 5.55], look: [0.0, 0.0, 0.0], focal: 42, focus: 5.55, fstop: 4.5 },
          { pos: [0.95, -0.08, 5.25], look: [0.0, 0.0, 0.0], focal: 42, focus: 5.35, fstop: 4.5 }
        ]
      },
      post: { exposure: 1.04, bloom: 0.16, bloomThreshold: 0.54, tonemap: 2, highlightWarmth: 0.25, vignette: 0.28, grain: 0.008 }
    },

    'image-depth-cloud': {
      name: '圖片 2.5D 深度點雲雕塑',
      subtitle: '52,200 色彩點 · 支援上傳任意圖片 · 深度浮雕與長焦推鏡',
      tone: 'dark',
      shadingMode: 1,
      additive: false,
      edlStrength: 0.35,
      splatStyle: 'surfel',
      flowMode: 0,
      morphWindow: [0.0, 0.26],
      morphStagger: 0.32,
      turbAmp: 0.006, turbFreq: 0.7,
      sizeScale: 1.72, minPtPx: 1.8, maxPtPx: 26.0,
      dofStrength: 0.28, bokehExpand: 1.9, bokehDim: 1.15, apertureScale: 0.028,
      sunDir: [0.35, 0.48, 0.80], sunCol: [0.78, 0.72, 0.66], ambientCol: [0.82, 0.84, 0.88], rimCol: [0.95, 0.72, 0.48],
      skyZenith: [0.020, 0.026, 0.042], skyHorizon: [0.048, 0.060, 0.088], skyGround: [0.016, 0.020, 0.030],
      sunGlowCol: [0.96, 0.74, 0.46], sunIntensity: 0.22, sunDiscSize: 0.0, mieG: 0.70,
      fogCol: [0.032, 0.042, 0.064], fogGround: 0.018, fogAir: 0.022, fogHeight: 6.0,
      shot: {
        ease: 'inout', smooth: 0.045,
        keys: [
          { pos: [-1.15, 0.26, 4.35], look: [0.0, 0.0, 0.0], focal: 44, focus: 4.45, fstop: 3.2 },
          { pos: [0.0, 0.05, 4.20], look: [0.0, 0.0, 0.0], focal: 42, focus: 4.20, fstop: 4.2 },
          { pos: [1.15, -0.18, 4.35], look: [0.0, 0.0, 0.0], focal: 44, focus: 4.45, fstop: 3.5 }
        ]
      },
      post: { exposure: 1.25, bloom: 0.14, bloomThreshold: 0.56, tonemap: 2, highlightWarmth: 0.22, saturation: 1.14, contrast: 1.06, vignette: 0.24, grain: 0.007 }
    },

    'incense-smoke-wisps': {
      name: '沉香層流煙霧微粒',
      subtitle: '100,000 微粒 · 層流→多股煙絲→3D 雙切線捲曲紊流 · 暖餘燼與冷靛青煙',
      tone: 'dark',
      shadingMode: 0,
      additive: true,
      splatStyle: 'fiber',
      flowMode: 2,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.0, turbFreq: 1.0,
      sizeScale: 1.48, minPtPx: 1.4, maxPtPx: 38.0,
      dofStrength: 0.32, bokehExpand: 2.2, bokehDim: 1.55, apertureScale: 0.032,
      sunDir: [0.65, 0.45, 0.62], sunCol: [1.10, 0.92, 0.74], ambientCol: [0.30, 0.38, 0.52], rimCol: [0.95, 0.78, 0.58],
      skyZenith: [0.012, 0.016, 0.026], skyHorizon: [0.032, 0.042, 0.062], skyGround: [0.010, 0.012, 0.018],
      sunGlowCol: [0.85, 0.66, 0.44], sunIntensity: 0.18, sunDiscSize: 0.0, mieG: 0.68,
      fogCol: [0.022, 0.030, 0.046], fogGround: 0.022, fogAir: 0.024, fogHeight: 6.0,
      shot: {
        ease: 'inout', smooth: 0.045,
        keys: [
          { pos: [1.55, -0.55, 5.75], look: [0.08, -0.10, 0.0], focal: 42, focus: 5.95, fstop: 3.0 },
          { pos: [0.22, -0.05, 5.95], look: [0.16, 0.12, 0.0], focal: 40, focus: 5.98, fstop: 3.6 },
          { pos: [-1.45, 0.42, 5.85], look: [0.22, 0.25, 0.0], focal: 38, focus: 6.02, fstop: 4.0 }
        ]
      },
      post: { exposure: 1.15, bloom: 0.18, bloomThreshold: 0.56, tonemap: 2, highlightWarmth: 0.26, vignette: 0.34, grain: 0.008 }
    },

    'gaussian-splat-scene': {
      name: '3D 高斯潑濺雕塑（支援 .splat/.ply）',
      subtitle: '各向異性 EWA 橢球高斯 · 32B RGBA32UI 封裝 · 支援拖放真實 3DGS 掃描檔',
      tone: 'dark',
      defaultRenderMode: 'splats',
      shadingMode: 1,
      additive: false,
      edlStrength: 0.0,
      splatStyle: 'native',
      flowMode: 0,
      morphWindow: [0, 0],
      morphStagger: 0.0,
      turbAmp: 0.0, turbFreq: 1.0,
      sizeScale: 1.0, minPtPx: 1.4, maxPtPx: 24.0,
      dofStrength: 0.16, bokehExpand: 1.4, bokehDim: 1.0, apertureScale: 0.020,
      sunDir: [0.58, 0.65, 0.48], sunCol: [1.12, 0.92, 0.68], ambientCol: [0.24, 0.32, 0.44], rimCol: [0.95, 0.74, 0.46],
      skyZenith: [0.018, 0.024, 0.042], skyHorizon: [0.048, 0.062, 0.095], skyGround: [0.015, 0.018, 0.028],
      sunGlowCol: [0.95, 0.72, 0.45], sunIntensity: 0.24, sunDiscSize: 0.0, mieG: 0.68,
      fogCol: [0.032, 0.044, 0.072], fogGround: 0.016, fogAir: 0.016, fogHeight: 6.0,
      shot: {
        ease: 'inout', smooth: 0.045,
        keys: [
          { pos: [4.55, 1.45, 6.25], look: [0.0, 0.0, 0.0], focal: 42, focus: 7.85, fstop: 4.5 },
          { pos: [0.65, 1.85, 7.15], look: [0.0, 0.0, 0.0], focal: 40, focus: 7.40, fstop: 5.0 },
          { pos: [-4.45, 1.25, 6.15], look: [0.0, 0.0, 0.0], focal: 38, focus: 7.70, fstop: 5.0 }
        ]
      },
      post: { exposure: 1.08, bloom: 0.14, bloomThreshold: 0.68, tonemap: 2, highlightWarmth: 0.22, saturation: 1.08, contrast: 1.08, vignette: 0.28, grain: 0.007 }
    }
  };

  // =========================================================================
  // 4. PointCloudEngine 主類別
  // =========================================================================
  class PointCloudEngine {
    constructor(canvas, options = {}) {
      const Cam = root.CinematicCamera;
      const Post = root.CinematicPostPipeline;
      if (!Cam || !Post) {
        throw new Error('請先載入 lib/cinematic-camera.js 與 lib/cinematic-post-pipeline.js');
      }

      this.Cam = Cam;
      this.canvas = canvas;
      this.width = options.width || canvas.width || 1280;
      this.height = options.height || canvas.height || 720;
      canvas.width = this.width;
      canvas.height = this.height;

      const gl = canvas.getContext('webgl2', {
        antialias: false, // 抗鋸齒交由 HDR 子幀 Halton AA 處理，避免 MSAA resolve 額外開銷
        alpha: false,
        depth: true,
        preserveDrawingBuffer: true
      });
      if (!gl) throw new Error('此環境不支援 WebGL2');
      this.gl = gl;

      this.post = new Post(gl, this.width, this.height);
      this.progBackdrop = makeProgram(gl, BACKDROP_VS, BACKDROP_FS);
      this.progPoints = makeProgram(gl, POINT_VS, POINT_FS);
      this.progLines = makeProgram(gl, LINE_VS, LINE_FS);

      // 選配整合各向異性 3D 高斯潑濺核心（支援 .splat / .ply 與動態 16-bit 零分配排序）
      this.splatCore = root.GaussianSplatCore || null;
      this.splatRenderer = this.splatCore ? new this.splatCore.GaussianSplatRenderer(gl) : null;

      // Fullscreen triangle VAO
      this.quadVAO = gl.createVertexArray();
      gl.bindVertexArray(this.quadVAO);
      const qvbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, qvbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // Point Cloud VAO + 6 Static VBOs + Dynamic Index EBO（支援 360° 無穿幫動態深度排序）
      this.ptVAO = gl.createVertexArray();
      gl.bindVertexArray(this.ptVAO);
      this.ptBufs = {};
      const specs = [
        ['posA', 0, 3], ['posB', 1, 3], ['normA', 2, 3],
        ['normB', 3, 3], ['col', 4, 4], ['meta', 5, 4]
      ];
      for (const [name, loc, comps] of specs) {
        const b = gl.createBuffer();
        this.ptBufs[name] = b;
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, comps, gl.FLOAT, false, 0, 0);
      }
      this.ptIdxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ptIdxBuf);

      // Lines VAO
      this.lineVAO = gl.createVertexArray();
      gl.bindVertexArray(this.lineVAO);
      this.linePosBuf = gl.createBuffer();
      this.lineColBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.linePosBuf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lineColBuf);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);

      // State
      this.seed = options.seed || 42;
      this.spp = options.spp || 1;
      this.paletteId = options.palette || 'native';
      this.renderMode = options.renderMode || 'points'; // 'points' | 'splats'
      this.customText = { title: '光影成詩', subtitle: 'POINT CLOUD CINEMA' };
      this.customImage = null;
      this.customSplatData = null;
      this.customSplatName = '';
      this.userOverrides = {
        bloomMul: 1.0,
        exposureMul: 1.0,
        dofMul: 1.0,
        fogMul: 1.0,
        sizeMul: 1.0,
        edlMul: 1.0,
        edlBonus: 0.0,
        scatter: 0.0,
        depthPush: 0.0,
        scanWipe: 0.0,
        scanDir: 0.0,
        focusDeadzone: 0.0,
        crispMode: false,
        morphOverride: null,   // null = preset default, or 0..1 explicit morph
        postOverride: null,    // null or partial post config override
        tonemapOverride: null, // null = preset default, or 0/1/2/3
        focusOffset: 0.0,
        orbitYawOffset: 0.0,
        orbitPitchOffset: 0.0,
        zoomMul: 1.0
      };

      this.cache = new Map();
      this.splatCache = new Map();
      this.currentCloud = null;
      this.ptSortScratch = null;
      this.ptLastViewDir = null;
      this.ptSortDirty = true;
      this.uploadedSplatKey = null;
      this.pointCount = 0;
      this.lineCount = 0;
      this.presetId = null;

      this.setPreset(options.preset || 'sunset-harbor-city');
    }

    resize(w, h) {
      this.width = Math.max(4, Math.round(w));
      this.height = Math.max(4, Math.round(h));
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.post.resize(this.width, this.height);
    }

    setSpp(spp) { this.spp = Math.max(1, Math.min(16, Math.round(spp))); }
    setPalette(paletteId) { if (PALETTES[paletteId]) this.paletteId = paletteId; }
    setOverrides(patch) { Object.assign(this.userOverrides, patch || {}); }

    setRenderMode(mode) {
      if (mode === 'splats' && !this.splatRenderer) {
        this.renderMode = 'points';
        return this.renderMode;
      }
      this.renderMode = mode === 'splats' ? 'splats' : 'points';
      if (this.renderMode === 'splats') this._syncSplatBuffer();
      return this.renderMode;
    }

    setCustomText(title, subtitle = '') {
      this.customText = { title: String(title || '光影成詩'), subtitle: String(subtitle || '') };
      this.cache.delete('typo-point-morph');
      this.splatCache.delete('typo-point-morph');
      if (this.presetId === 'typo-point-morph') {
        this._uploadCloud(this._buildPresetCloud('typo-point-morph'));
        if (this.renderMode === 'splats') this._syncSplatBuffer(true);
      }
    }

    setCustomImage(imgOrCanvas, depthOrNull = null, styleOptions = null) {
      this.customImage = imgOrCanvas;
      this.customDepth = depthOrNull || null;
      this.customStyleOptions = styleOptions || null;
      this.cache.delete('image-depth-cloud');
      this.splatCache.delete('image-depth-cloud');
      if (this.presetId === 'image-depth-cloud') {
        this._uploadCloud(this._buildPresetCloud('image-depth-cloud'));
        if (this.renderMode === 'splats') this._syncSplatBuffer(true);
      }
    }

    /** 載入 v4 風格分鏡圖＋深度圖，直接套用自適應高密度筆觸點雲與 1080p 清晰參數 */
    setImageDepthShot(colorImg, depthImg, stylePresetObj = null, shotOpts = {}) {
      const sp = stylePresetObj || (root.PointCloudStylePresets ? root.PointCloudStylePresets.getStylePreset('cinematic-warm') : null);
      const opts = {
        workW: shotOpts.workW || 640,
        workH: shotOpts.workH || 360,
        targetPoints: shotOpts.targetPoints || (sp ? sp.targetPointCount : 220000),
        depthScale: shotOpts.depthScale ?? 1.65,
        brushStrength: shotOpts.brushStrength ?? 1.0,
        adaptive: sp ? sp.adaptive : {},
        seed: shotOpts.seed || this.seed + 64
      };
      const cloud = Generators.fromImageAndDepth(colorImg, depthImg, opts);
      this.presetId = 'image-depth-cloud';
      this.cache.set('image-depth-cloud', cloud);
      this.splatCache.delete('image-depth-cloud');
      this._uploadCloud(cloud);
      if (sp) {
        this._customPatch = {
          tone: sp.tone,
          edlStrength: sp.optics.edlStrength,
          dofStrength: sp.optics.dofStrength,
          apertureScale: sp.optics.apertureScale,
          post: { ...PRESET_CONFIGS['image-depth-cloud'].post, ...sp.post }
        };
        this.setOverrides({
          focusDeadzone: sp.optics.focalDeadzone,
          fogMul: sp.optics.fogMul,
          crispMode: true
        });
      }
      if (this.renderMode === 'splats') this._syncSplatBuffer(true);
      return { pointCount: this.pointCount, renderMode: this.renderMode };
    }

    /** 載入外部 3DGS .splat 或 .ply 檔案並自動正規化至攝影棚鏡頭空間 */
    loadSplatFile(arrayBuffer, filename = 'custom.splat') {
      if (!this.splatCore) throw new Error('請先載入 lib/gaussian-splat-core.js 以支援 .splat / .ply 匯入');
      const lower = String(filename || '').toLowerCase();
      const parsed = lower.endsWith('.ply')
        ? this.splatCore.parsePLY(arrayBuffer, { flipY: 'auto', normalize: true })
        : this.splatCore.parseSplat(arrayBuffer, { flipY: true, normalize: true });
      this.customSplatData = parsed;
      this.customSplatName = filename;
      this.splatCache.delete('gaussian-splat-scene');
      this.uploadedSplatKey = null;
      this.presetId = 'gaussian-splat-scene';
      this.renderMode = 'splats';
      this._syncSplatBuffer(true);
      return { count: parsed.count, format: parsed.sourceFormat, filename };
    }

    resetCustomSplat() {
      this.customSplatData = null;
      this.customSplatName = '';
      this.splatCache.delete('gaussian-splat-scene');
      this.uploadedSplatKey = null;
      if (this.presetId === 'gaussian-splat-scene') this._syncSplatBuffer(true);
    }

    loadCustomCloud(cloudBuffer, presetConfigPatch = {}) {
      this._uploadCloud(cloudBuffer);
      if (presetConfigPatch) {
        this._customPatch = presetConfigPatch;
      }
    }

    _buildPresetCloud(id) {
      if (id === 'morph-sculpture') return Generators.buildMorphSculpture(65000, this.seed + 11);
      if (id === 'sunset-harbor-city') return Generators.buildSunsetHarborCity(85000, this.seed + 42);
      if (id === 'ink-shanshui-cloud') return Generators.buildInkShanshuiCloud(75000, this.seed + 77);
      if (id === 'lidar-topography') return Generators.buildLidarTopography(70000, this.seed + 23);
      if (id === 'architect-pavilion') return Generators.buildArchitectPavilion(60000, this.seed + 31);
      if (id === 'attractor-nebula') return Generators.buildAttractorNebula(80000, this.seed + 55);
      if (id === 'typo-point-morph') return Generators.fromText(this.customText.title, this.customText.subtitle, { count: 48000, seed: this.seed + 99 });
      if (id === 'image-depth-cloud') {
        if (this.customDepth || this.customStyleOptions) {
          return Generators.fromImageAndDepth(this.customImage, this.customDepth, { ...(this.customStyleOptions || {}), seed: this.seed + 64 });
        }
        return Generators.fromImageData(this.customImage, { gridW: 280, gridH: 180, seed: this.seed + 64 });
      }
      if (id === 'incense-smoke-wisps') return Generators.buildIncenseSmokeWisps(100000, this.seed + 88);
      if (id === 'gaussian-splat-scene') {
        // 若使用者切回圓點模式檢視 3DGS 場景，將 splat 中心轉成點雲緩衝供預覽
        const sp = this._getOrBuildSplatData('gaussian-splat-scene');
        const buf = allocCloud(sp.count);
        for (let i = 0; i < sp.count; i++) {
          const i3 = i * 3, i4 = i * 4;
          pushPoint(
            buf, sp.positions[i3], sp.positions[i3 + 1], sp.positions[i3 + 2],
            sp.positions[i3], sp.positions[i3 + 1], sp.positions[i3 + 2],
            0, 1, 0, 0, 1, 0,
            sp.colors[i4], sp.colors[i4 + 1], sp.colors[i4 + 2], sp.colors[i4 + 3],
            sp.phases ? sp.phases[i] : i / sp.count, 0.024, 0.08, 0
          );
        }
        return buf;
      }
      return Generators.buildMorphSculpture(65000, this.seed + 11);
    }

    _getOrBuildSplatData(id) {
      if (!this.splatCore) return null;
      if (id === 'gaussian-splat-scene' && this.customSplatData) return this.customSplatData;
      let sp = this.splatCache.get(id);
      if (!sp) {
        if (id === 'gaussian-splat-scene') {
          sp = this.splatCore.buildAnisotropicSculptureSplats(this.seed + 101);
        } else {
          let cloud = this.cache.get(id);
          if (!cloud) {
            cloud = this._buildPresetCloud(id);
            this.cache.set(id, cloud);
          }
          const cfg = PRESET_CONFIGS[id] || {};
          sp = this.splatCore.buildAnisotropicFromPointCloud(cloud, cfg.splatStyle || 'surfel', 1.0);
        }
        this.splatCache.set(id, sp);
      }
      return sp;
    }

    _syncSplatBuffer(force = false) {
      if (!this.splatRenderer) return;
      const key = `${this.presetId}:${this.customSplatName || 'native'}`;
      if (!force && this.uploadedSplatKey === key) return;
      const sp = this._getOrBuildSplatData(this.presetId);
      if (!sp) return;
      const isExternal = this.presetId === 'gaussian-splat-scene' && Boolean(this.customSplatData);
      this.splatRenderer.upload(sp, { linearizeColor: isExternal });
      this.pointCount = sp.count;
      this.uploadedSplatKey = key;
    }

    _uploadCloud(cloud) {
      const gl = this.gl;
      this.currentCloud = cloud;
      this.pointCount = cloud.cursor || cloud.count;
      const upload = (bufObj, arr) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, bufObj);
        gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      };
      upload(this.ptBufs.posA, cloud.posA);
      upload(this.ptBufs.posB, cloud.posB);
      upload(this.ptBufs.normA, cloud.normA);
      upload(this.ptBufs.normB, cloud.normB);
      upload(this.ptBufs.col, cloud.col);
      upload(this.ptBufs.meta, cloud.meta);

      this.ptSortDirty = true;
      this.ptLastViewDir = null;
      if (this.splatCore && (!this.ptSortScratch || this.ptSortScratch.count < this.pointCount)) {
        this.ptSortScratch = this.splatCore.createSortScratch(this.pointCount);
      }

      this.lineCount = cloud.lineCount || 0;
      if (this.lineCount > 0 && cloud.linePos && cloud.lineCol) {
        upload(this.linePosBuf, cloud.linePos);
        upload(this.lineColBuf, cloud.lineCol);
      }
    }

    setPreset(presetId, { keepRenderMode = false } = {}) {
      const id = PRESET_CONFIGS[presetId] ? presetId : 'sunset-harbor-city';
      const cfg = PRESET_CONFIGS[id];
      this.presetId = id;
      this._customPatch = null;

      // 若該預設標明原生為 3DGS（如 gaussian-splat-scene），自動切換至 splats；其餘回到 points（除非保留模式）
      if (cfg.defaultRenderMode === 'splats' && this.splatRenderer) {
        this.renderMode = 'splats';
        this.lineCount = 0;
        this._syncSplatBuffer();
        return cfg;
      }
      if (!keepRenderMode || !this.splatRenderer) {
        this.renderMode = 'points';
      }

      let cloud = this.cache.get(id);
      if (!cloud) {
        cloud = this._buildPresetCloud(id);
        this.cache.set(id, cloud);
      }
      this._uploadCloud(cloud);
      if (this.renderMode === 'splats') this._syncSplatBuffer();
      return cfg;
    }

    getPresetConfig() {
      const base = PRESET_CONFIGS[this.presetId] || PRESET_CONFIGS['morph-sculpture'];
      return this._customPatch ? { ...base, ...this._customPatch } : base;
    }

    _applyOrbitOverrides(camState) {
      const ov = this.userOverrides;
      if (Math.abs(ov.orbitYawOffset) < 1e-5 && Math.abs(ov.orbitPitchOffset) < 1e-5 && Math.abs(ov.zoomMul - 1.0) < 1e-5 && Math.abs(ov.focusOffset) < 1e-5) {
        return camState;
      }
      const dx = camState.pos[0] - camState.look[0];
      const dy = camState.pos[1] - camState.look[1];
      const dz = camState.pos[2] - camState.look[2];
      const r = Math.hypot(dx, dy, dz) * clamp(ov.zoomMul, 0.45, 2.2);
      const yaw = Math.atan2(dx, dz) + ov.orbitYawOffset;
      const pitch = clamp(Math.asin(clamp(dy / (Math.hypot(dx, dy, dz) || 1), -0.95, 0.95)) + ov.orbitPitchOffset, -1.1, 1.25);
      const cp = Math.cos(pitch);
      return {
        ...camState,
        pos: [
          camState.look[0] + Math.sin(yaw) * cp * r,
          camState.look[1] + Math.sin(pitch) * r,
          camState.look[2] + Math.cos(yaw) * cp * r
        ],
        focusDist: Math.max(0.25, camState.focusDist + ov.focusOffset)
      };
    }

    _ensurePointsDepthSorted(view) {
      if (!this.splatCore || !this.currentCloud || this.pointCount === 0) return false;
      const fx = view[2], fy = view[6], fz = view[10];
      if (!this.ptSortDirty && this.ptLastViewDir) {
        const dot = fx * this.ptLastViewDir[0] + fy * this.ptLastViewDir[1] + fz * this.ptLastViewDir[2];
        if (Math.abs(dot - 1) < 0.002) return true;
      }
      const order = this.splatCore.depthSortOrder(this.currentCloud.posB, this.pointCount, view, this.ptSortScratch);
      const gl = this.gl;
      gl.bindVertexArray(this.ptVAO);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ptIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(null);
      this.ptLastViewDir = [fx, fy, fz];
      this.ptSortDirty = false;
      return true;
    }

    _renderSingleSubframe(cfg, t, prog, subSample, useThinLens) {
      const gl = this.gl;
      const ov = this.userOverrides;
      const pal = PALETTES[this.paletteId] || PALETTES.native;
      const isPaper = (cfg.tone === 'light') || Boolean(pal.forcePaper);
      const edlStrength = Math.max(0, (cfg.edlStrength || 0) * ov.edlMul + (ov.edlBonus || 0));
      const useEdl = edlStrength > 0.001;

      const camRaw = this.Cam.evalShot(cfg.shot, clamp01(prog));
      const camState = this._applyOrbitOverrides(camRaw);
      const aperture = useThinLens ? (cfg.apertureScale || 0.03) * ov.dofMul : 0.0;
      const { view, proj, mvp, eye, fovY } = this.Cam.buildCameraMatrices(camState, this.width, this.height, subSample, aperture);

      const camRight = [view[0], view[4], view[8]];
      const camUp = [view[1], view[5], view[9]];
      const camFwd = [-view[2], -view[6], -view[10]];

      const skyZenith = (!isPaper && pal.skyZenith) ? pal.skyZenith : (pal.forcePaper ? pal.skyZenith : cfg.skyZenith);
      const skyHorizon = (!isPaper && pal.skyHorizon) ? pal.skyHorizon : (pal.forcePaper ? pal.skyHorizon : cfg.skyHorizon);
      const skyGround = pal.forcePaper ? pal.skyGround : cfg.skyGround;
      const fogCol = (!isPaper && pal.fogCol) ? pal.fogCol : (pal.forcePaper ? pal.fogCol : cfg.fogCol);
      const sunCol = (!isPaper && pal.sunCol) ? pal.sunCol : cfg.sunCol;
      const rimCol = (!isPaper && pal.rimCol) ? pal.rimCol : cfg.rimCol;

      this.post.bindSceneTarget();
      gl.clearColor(0, 0, 0, 1);
      gl.clearDepth(1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

      // 1. 繪製大氣天球／宣紙底色（不寫入深度緩衝，讓 Potree EDL 辨識背景為 1.0）
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.disable(gl.BLEND);
      this.progBackdrop.bind();
      gl.uniform3fv(this.progBackdrop.u.uCamFwd, camFwd);
      gl.uniform3fv(this.progBackdrop.u.uCamRight, camRight);
      gl.uniform3fv(this.progBackdrop.u.uCamUp, camUp);
      gl.uniform1f(this.progBackdrop.u.uTanHalfFov, Math.tan(fovY * 0.5));
      gl.uniform1f(this.progBackdrop.u.uAspect, this.width / this.height);
      gl.uniform3fv(this.progBackdrop.u.uSkyZenith, skyZenith);
      gl.uniform3fv(this.progBackdrop.u.uSkyHorizon, skyHorizon);
      gl.uniform3fv(this.progBackdrop.u.uSkyGround, skyGround);
      gl.uniform3fv(this.progBackdrop.u.uSunDir, cfg.sunDir);
      gl.uniform3fv(this.progBackdrop.u.uSunGlowCol, cfg.sunGlowCol);
      gl.uniform1f(this.progBackdrop.u.uSunIntensity, cfg.sunIntensity);
      gl.uniform1f(this.progBackdrop.u.uSunDiscSize, cfg.sunDiscSize || 0.0);
      gl.uniform1f(this.progBackdrop.u.uMieG, cfg.mieG);
      gl.uniform1f(this.progBackdrop.u.uPaperMode, isPaper ? 1.0 : 0.0);
      gl.bindVertexArray(this.quadVAO);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // 2. 伴隨 3D 結構線（等高線 / 建築線框 / 橋欄）
      const useAdditive = !isPaper && cfg.additive;
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.SRC_ALPHA, useAdditive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);

      if (this.lineCount > 0) {
        this.progLines.bind();
        gl.uniformMatrix4fv(this.progLines.u.uMVP, false, mvp);
        gl.uniform3fv(this.progLines.u.uCamPos, eye);
        gl.uniform3fv(this.progLines.u.uFogCol, fogCol);
        gl.uniform1f(this.progLines.u.uFogAir, cfg.fogAir * ov.fogMul);
        gl.uniform1f(this.progLines.u.uAdditive, useAdditive ? 1.0 : 0.0);
        gl.bindVertexArray(this.lineVAO);
        gl.drawArrays(gl.LINES, 0, this.lineCount);
      }

      const shaderDofFactor = useThinLens ? 0.65 : 1.0;
      const useTint = ((!isPaper || Boolean(pal.allowPaperTint)) && pal.mix > 0.001 && pal.tintA && pal.tintB);

      // 3. 分流繪製：各向異性 3D 高斯潑濺（EWA Splats）或高密度 GPU 點雲（Points）
      if (this.renderMode === 'splats' && this.splatRenderer) {
        this._syncSplatBuffer();
        const focalPx = (this.height * 0.5) / Math.tan(fovY * 0.5);
        this.splatRenderer.draw({
          view,
          proj,
          eye,
          focalX: focalPx,
          focalY: focalPx,
          width: this.width,
          height: this.height,
          sizeScale: ov.sizeMul * (this.presetId === 'gaussian-splat-scene' ? 1.0 : (cfg.sizeScale || 1.0) * 0.72),
          focusDist: camState.focusDist,
          dofStrength: cfg.dofStrength * ov.dofMul * shaderDofFactor,
          focusDeadzone: ov.focusDeadzone || 0.0,
          crispMode: Boolean(ov.crispMode),
          scatter: ov.scatter || 0.0,
          depthPush: ov.depthPush || 0.0,
          scanWipe: ov.scanWipe || 0.0,
          scanDir: ov.scanDir || 0.0,
          time: t,
          fogCol,
          sunDir: cfg.sunDir,
          sunGlowCol: cfg.sunGlowCol,
          fogGround: cfg.fogGround * ov.fogMul,
          fogAir: cfg.fogAir * ov.fogMul,
          fogHeight: cfg.fogHeight,
          mieG: cfg.mieG,
          tintA: useTint ? pal.tintA : [1, 1, 1],
          tintB: useTint ? pal.tintB : [1, 1, 1],
          tintMix: useTint ? pal.mix : 0.0,
          writeDepth: useEdl
        });
      } else {
        // 若是 3DGS 預設但使用者強制切到 Points 模式，確保點雲緩衝已建立
        if (!this.currentCloud || this.presetId === 'gaussian-splat-scene') {
          let cloud = this.cache.get(this.presetId);
          if (!cloud) {
            cloud = this._buildPresetCloud(this.presetId);
            this.cache.set(this.presetId, cloud);
          }
          if (this.currentCloud !== cloud) this._uploadCloud(cloud);
        }

        const [m0, m1] = cfg.morphWindow || [0, 0];
        const morphVal = ov.morphOverride !== null && ov.morphOverride !== undefined
          ? clamp01(ov.morphOverride)
          : (m1 > m0 ? clamp01((prog - m0) / (m1 - m0)) : 0.0);
        const scan = cfg.scan || null;
        const scanPos = scan ? scan.from + (scan.to - scan.from) * ((prog * 1.15) % 1.0) : 0.0;

        // 非加法半透明場景啟用 O(n) 動態由遠到近 16-bit 深度排序（360° 運鏡零穿幫）
        const useDynamicSort = !useAdditive && this._ensurePointsDepthSorted(view);

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(useEdl);
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.SRC_ALPHA, useAdditive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);

        this.progPoints.bind();
        gl.uniformMatrix4fv(this.progPoints.u.uView, false, view);
        gl.uniformMatrix4fv(this.progPoints.u.uProj, false, proj);
        gl.uniform3fv(this.progPoints.u.uCamPos, eye);
        gl.uniform1f(this.progPoints.u.uTime, t);
        gl.uniform1f(this.progPoints.u.uProg, prog);
        gl.uniform1f(this.progPoints.u.uMorph, morphVal);
        gl.uniform1f(this.progPoints.u.uMorphStagger, cfg.morphStagger || 0.0);
        gl.uniform1f(this.progPoints.u.uFlowMode, cfg.flowMode || 0.0);
        gl.uniform1f(this.progPoints.u.uTurbAmp, cfg.turbAmp || 0.0);
        gl.uniform1f(this.progPoints.u.uTurbFreq, cfg.turbFreq || 1.0);
        gl.uniform1f(this.progPoints.u.uScatter, ov.scatter || 0.0);
        gl.uniform1f(this.progPoints.u.uDepthPush, ov.depthPush || 0.0);
        gl.uniform1f(this.progPoints.u.uScanWipe, ov.scanWipe || 0.0);
        gl.uniform1f(this.progPoints.u.uScanDir, ov.scanDir || 0.0);
        gl.uniform1f(this.progPoints.u.uSizeScale, cfg.sizeScale * ov.sizeMul);
        gl.uniform1f(this.progPoints.u.uResY, this.height * 0.52);
        gl.uniform1f(this.progPoints.u.uMinPtPx, cfg.minPtPx);
        gl.uniform1f(this.progPoints.u.uMaxPtPx, cfg.maxPtPx);
        gl.uniform1f(this.progPoints.u.uFocusDist, camState.focusDist);
        gl.uniform1f(this.progPoints.u.uDofStrength, cfg.dofStrength * ov.dofMul * shaderDofFactor);
        gl.uniform1f(this.progPoints.u.uFocusDeadzone, ov.focusDeadzone || 0.0);
        gl.uniform1f(this.progPoints.u.uCrispMode, ov.crispMode ? 1.0 : 0.0);
        gl.uniform1f(this.progPoints.u.uBokehExpand, cfg.bokehExpand);
        gl.uniform1f(this.progPoints.u.uBokehDim, cfg.bokehDim);

        gl.uniform3fv(this.progPoints.u.uSunDir, cfg.sunDir);
        gl.uniform3fv(this.progPoints.u.uSunCol, sunCol);
        gl.uniform3fv(this.progPoints.u.uAmbientCol, cfg.ambientCol);
        gl.uniform3fv(this.progPoints.u.uRimCol, rimCol);
        gl.uniform3fv(this.progPoints.u.uFogCol, fogCol);
        gl.uniform3fv(this.progPoints.u.uSunGlowCol, cfg.sunGlowCol);
        gl.uniform1f(this.progPoints.u.uFogGround, cfg.fogGround * ov.fogMul);
        gl.uniform1f(this.progPoints.u.uFogAir, cfg.fogAir * ov.fogMul);
        gl.uniform1f(this.progPoints.u.uFogHeight, cfg.fogHeight);
        gl.uniform1f(this.progPoints.u.uMieG, cfg.mieG);
        gl.uniform1f(this.progPoints.u.uShadingMode, isPaper ? 2.0 : cfg.shadingMode);
        gl.uniform1f(this.progPoints.u.uAdditive, useAdditive ? 1.0 : 0.0);
        gl.uniform1f(this.progPoints.u.uEdlWrite, useEdl ? 1.0 : 0.0);

        gl.uniform3fv(this.progPoints.u.uScanAxis, scan ? scan.axis : [0, 1, 0]);
        gl.uniform1f(this.progPoints.u.uScanPos, scanPos);
        gl.uniform1f(this.progPoints.u.uScanWidth, scan ? scan.width : 0.3);
        gl.uniform1f(this.progPoints.u.uScanStrength, scan ? scan.strength : 0.0);
        gl.uniform3fv(this.progPoints.u.uScanCol, scan ? scan.col : [1, 1, 1]);

        gl.uniform3fv(this.progPoints.u.uTintA, useTint ? pal.tintA : [1, 1, 1]);
        gl.uniform3fv(this.progPoints.u.uTintB, useTint ? pal.tintB : [1, 1, 1]);
        gl.uniform1f(this.progPoints.u.uTintMix, useTint ? pal.mix : 0.0);

        gl.bindVertexArray(this.ptVAO);
        if (useDynamicSort) {
          gl.drawElements(gl.POINTS, this.pointCount, gl.UNSIGNED_INT, 0);
        } else {
          gl.drawArrays(gl.POINTS, 0, this.pointCount);
        }
      }

      gl.depthMask(true);
      gl.disable(gl.BLEND);
      return { eye, camState, edlStrength };
    }

    /**
     * 標準編程式影片契約：100% 無狀態確定性渲染單幀
     * 支援 spp = 1（即時預覽）或 spp = 4..8（離線電影子幀累積：真動態模糊＋Halton 零閃爍 AA＋薄透鏡散景＋Potree EDL）
     */
    renderFrame(frame, durationFrames = 240, fps = 30, opts = {}) {
      const cfg = this.getPresetConfig();
      const ov = this.userOverrides;
      const pal = PALETTES[this.paletteId] || PALETTES.native;
      const isPaper = (cfg.tone === 'light') || Boolean(pal.forcePaper);

      const f = Math.max(0, Math.min(durationFrames - 1, Math.round(frame)));
      const spp = opts.spp ?? this.spp;
      const schedule = this.Cam.buildSubframeSchedule(spp);
      const useThinLens = spp >= 4;

      this.post.beginFrame();
      let lastInfo = null;
      for (const s of schedule) {
        const subFrame = clamp(f + s.timeOff, 0, durationFrames - 1);
        const subT = subFrame / fps;
        const subProg = subFrame / Math.max(1, durationFrames - 1);
        lastInfo = this._renderSingleSubframe(cfg, subT, subProg, s, useThinLens);
        const edlOpts = lastInfo.edlStrength > 0.001
          ? { strength: lastInfo.edlStrength, radius: 1.65, near: lastInfo.camState.near, far: lastInfo.camState.far }
          : null;
        this.post.accumulateSubframe(s.weight, edlOpts);
      }

      const postCfg = {
        ...cfg.post,
        ...(ov.postOverride || {}),
        exposure: (cfg.post.exposure ?? 1.0) * ov.exposureMul,
        bloom: isPaper ? 0.0 : ((ov.postOverride?.bloom ?? cfg.post.bloom ?? 0.14) * ov.bloomMul),
        tonemap: isPaper ? 3 : (ov.tonemapOverride !== null ? ov.tonemapOverride : (ov.postOverride?.tonemap ?? cfg.post.tonemap ?? 2)),
        vignette: isPaper ? Math.min(cfg.post.vignette ?? 0.14, 0.15) : (ov.postOverride?.vignette ?? cfg.post.vignette ?? 0.28),
        chromAb: (isPaper || ov.crispMode) ? 0.0 : (ov.postOverride?.chromAb ?? cfg.post.chromAb ?? 0.0012),
        paperAmt: isPaper ? Math.max(0.048, cfg.post.paperAmt || 0.052) : (ov.postOverride?.paperAmt ?? cfg.post.paperAmt ?? 0.0),
        inkWick: isPaper ? Math.max(pal.allowPaperTint ? 0.24 : 0.0, cfg.post.inkWick || 0.0) : (ov.postOverride?.inkWick ?? cfg.post.inkWick ?? 0.0)
      };

      this.post.endFrame(postCfg, f, Boolean(opts.toOffscreen));

      return {
        frame: f,
        spp,
        renderMode: this.renderMode,
        pointCount: this.pointCount,
        hdrFloat: this.post.useFloat,
        edlStrength: lastInfo.edlStrength,
        eye: lastInfo.eye,
        focal: lastInfo.camState.focal,
        focusDist: lastInfo.camState.focusDist
      };
    }

    /** 輸出目前所有預設鏡頭的運鏡平順度分析報告（對應 camcheck.mjs） */
    analyzeAllShots(durationSec = 8.0, fps = 30) {
      const report = {};
      for (const [id, cfg] of Object.entries(PRESET_CONFIGS)) {
        report[id] = this.Cam.analyzeShotMotion(cfg.shot, durationSec, fps);
      }
      return report;
    }

    /** 將高解析 2D 文字疊層合成至最終輸出緩衝（同步生效於畫面預覽與 FFmpeg YUV 回讀） */
    compositeOverlay(overlayCanvas, toOffscreen = false) {
      if (overlayCanvas && this.post && this.post.compositeOverlayCanvas) {
        this.post.compositeOverlayCanvas(overlayCanvas, Boolean(toOffscreen));
      }
    }

    /** GPU 打包目前幀的 BT.709 YUV 4:2:0 位元組（同步版） */
    readYUV(outBuf) { return this.post.readYUV(outBuf); }
    /** Triple-PBO + fenceSync 非阻塞 YUV 回讀（供高速算片管線使用） */
    enqueueAsyncYUV(slot) { return this.post.enqueueAsyncYUV(slot); }
    collectAsyncYUV(ticket, outBuf) { return this.post.collectAsyncYUV(ticket, outBuf); }
  }

  const api = {
    PointCloudEngine,
    PointCloudGenerators: Generators,
    POINTCLOUD_PRESETS: PRESET_CONFIGS,
    POINTCLOUD_PALETTES: PALETTES
  };

  root.PointCloudEngine = PointCloudEngine;
  root.PointCloudGenerators = Generators;
  root.POINTCLOUD_PRESETS = PRESET_CONFIGS;
  root.POINTCLOUD_PALETTES = PALETTES;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
