/**
 * deterministic-fluid-engine.js
 * Track B：自包含確定性 WebGL2 水墨與 2D 流體引擎（零外部依賴）
 * 整併功能：
 *  1. 水墨宣紙物理（濕紙約束流速 + 渦度增強 + 色彩分離暈染 + Beer-Lambert 吸光 + 水痕積邊）
 *  2. 流體折射與揭示遮罩（將外部文字/圖片貼圖送入流體速度場扭曲，並以流體密度場作為有機遮罩）
 *  3. 確定性步進 seek：renderToFrame(targetFrame, scriptFn) 確保任意跳幀與順播 100% 一致
 *
 * 依賴：先載入 ./glsl-snippets.js（掛載 window.ArtisticGLSL）
 */
(function (root) {
  'use strict';

  class DeterministicFluidEngine {
    constructor(canvas, options = {}) {
      const G = root.ArtisticGLSL;
      if (!G) throw new Error('請先載入 lib/glsl-snippets.js');

      this.canvas = canvas;
      this.width = options.width || canvas.width || 1280;
      this.height = options.height || canvas.height || 720;
      this.fps = options.fps || 30;
      this.fixedDt = 1 / this.fps;
      this.displayMode = options.displayMode || 'ink-paper'; // 'ink-paper' | 'fluid-reveal'
      this.simW = options.simWidth || 320;
      this.simH = options.simHeight || 180;
      this.dyeW = options.dyeWidth || 960;
      this.dyeH = options.dyeHeight || 540;
      this.pressureIters = options.pressureIters || 18;
      this.currentFrame = -1;

      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
        throw new Error('需要支援 WebGL2 與 EXT_color_buffer_float');
      }
      this.gl = gl;
      this.vao = G.createFullscreenQuadVAO(gl);

      // 選填前景/底圖貼圖（供 fluid-reveal 模式進行液態折射與遮罩揭示）
      this.revealTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.revealTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));

      const mk = (fs) => G.createProgram(gl, G.FULLSCREEN_VS, fs);
      this.progCopy = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uTex; uniform float uVal;
void main(){ o = texture(uTex, vUv) * uVal; }`);

      this.progSplat = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform float uAspect, uRadius; uniform vec2 uPoint; uniform vec4 uColor;
void main(){ vec2 p = vUv - uPoint; p.x *= uAspect; o = uColor * exp(-dot(p, p) / uRadius); }`);

      this.progAdvVel = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel, uWet; uniform vec2 uTexel; uniform float uDt, uDiss;
void main(){
  vec2 coord = vUv - uDt * texture(uVel, vUv).xy * uTexel;
  vec2 vel = texture(uVel, coord).xy * uDiss;
  float mask = smoothstep(0.005, 0.20, texture(uWet, vUv).x);
  o = vec4(vel * mask, 0.0, 1.0);
}`);

      this.progCurl = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform vec2 uTexel;
void main(){
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).y;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(0.5 * ((R - L) - (T - B)), 0.0, 0.0, 1.0);
}`);

      this.progVort = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel, uCurl; uniform vec2 uTexel; uniform float uCurlAmt, uDt;
void main(){
  float L = texture(uCurl, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uCurl, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uCurl, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uCurl, vUv + vec2(0.0, uTexel.y)).x;
  float C = texture(uCurl, vUv).x;
  vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  f /= length(f) + 1e-4;
  f *= uCurlAmt * C * vec2(1.0, -1.0);
  o = vec4(clamp(texture(uVel, vUv).xy + f * uDt, -900.0, 900.0), 0.0, 1.0);
}`);

      this.progDiv = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel; uniform vec2 uTexel;
void main(){
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).y;
  float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).y;
  o = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
}`);

      this.progPress = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uPress, uDiv; uniform vec2 uTexel;
void main(){
  float L = texture(uPress, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uPress, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPress, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uPress, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4((L + R + B + T - texture(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0);
}`);

      this.progGradSub = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uPress, uVel; uniform vec2 uTexel;
void main(){
  float L = texture(uPress, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture(uPress, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPress, vUv - vec2(0.0, uTexel.y)).x;
  float T = texture(uPress, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(texture(uVel, vUv).xy - 0.5 * vec2(R - L, T - B), 0.0, 1.0);
}`);

      this.progAdvWet = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel, uWet; uniform vec2 uTexel, uSrcTexel; uniform float uDt, uDecay, uSpread;
void main(){
  vec2 coord = vUv - uDt * texture(uVel, vUv).xy * uTexel * 0.6;
  float w = texture(uWet, coord).x;
  vec2 b = uSrcTexel * 1.6;
  float n = (texture(uWet, coord + vec2(b.x, 0.0)).x + texture(uWet, coord - vec2(b.x, 0.0)).x
           + texture(uWet, coord + vec2(0.0, b.y)).x + texture(uWet, coord - vec2(0.0, b.y)).x) * 0.25;
  o = vec4(mix(w, n, uSpread) * uDecay, 0.0, 0.0, 1.0);
}`);

      this.progAdvInk = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uVel, uSrc, uWet; uniform vec2 uTexel, uSrcTexel;
uniform float uDt, uBleed; uniform vec3 uChroma;
void main(){
  float mob = smoothstep(0.02, 0.45, texture(uWet, vUv).x);
  vec4 cur = texture(uSrc, vUv);
  if (mob < 0.002) { o = cur; return; }
  vec2 coord = vUv - uDt * texture(uVel, vUv).xy * uTexel * mob;
  vec4 adv = texture(uSrc, coord);
  vec2 b = uSrcTexel * 1.6;
  vec4 n = (texture(uSrc, coord + vec2(b.x, 0.0)) + texture(uSrc, coord - vec2(b.x, 0.0))
          + texture(uSrc, coord + vec2(0.0, b.y)) + texture(uSrc, coord - vec2(0.0, b.y))) * 0.25;
  vec4 bleedAmt = clamp(uBleed * 0.55 * mob * vec4(uChroma, 1.0), 0.0, 0.90);
  o = mix(cur, mix(adv, n, bleedAmt), mob);
}`);

      this.progDisplay = mk(`#version 300 es
precision highp float; in vec2 vUv; out vec4 o;
uniform sampler2D uInk, uWet, uVel, uRevealTex;
uniform vec2 uTexel, uRes;
uniform int uMode; // 0: ink-paper, 1: fluid-reveal, 2: oil-slick, 3: smoke-veil, 4: water-caustics

${G.HASH_NOISE}
${G.FBM_WARP}
${G.WORLEY_CAUSTICS}
${G.PAPER_MATERIAL}
${G.OPTICAL_AND_PRINT}

void main() {
  vec3 p = texture(uInk, vUv).rgb;
  float c = dot(p, vec3(1.0));
  float l = dot(texture(uInk, vUv - vec2(uTexel.x, 0.0)).rgb, vec3(1.0));
  float r = dot(texture(uInk, vUv + vec2(uTexel.x, 0.0)).rgb, vec3(1.0));
  float b = dot(texture(uInk, vUv - vec2(0.0, uTexel.y)).rgb, vec3(1.0));
  float t = dot(texture(uInk, vUv + vec2(0.0, uTexel.y)).rgb, vec3(1.0));
  float edge = length(vec2(r - l, t - b));
  vec2 vel = texture(uVel, vUv).xy;
  float speed = length(vel);
  float wetVal = texture(uWet, vUv).x;

  if (uMode == 1) {
    // 1. 流體折射 + 有機密度揭示遮罩
    vec2 refractUv = vUv + vel * 0.00035;
    float revealMask = smoothstep(0.04, 0.52, c * 0.65 + wetVal * 0.55);
    vec4 revR = texture(uRevealTex, refractUv + vec2(0.002, 0.0));
    vec4 revG = texture(uRevealTex, refractUv);
    vec4 revB = texture(uRevealTex, refractUv - vec2(0.002, 0.0));
    vec3 revealCol = vec3(revR.r, revG.g, revB.b);
    vec3 darkBg = vec3(0.045, 0.052, 0.068) + vec3(0.08, 0.16, 0.24) * clamp(c * 0.45, 0.0, 1.0);
    vec3 rim = vec3(0.45, 0.78, 1.0) * clamp(edge * 1.4, 0.0, 1.0) * 0.55;
    vec3 col = mix(darkBg, revealCol * 0.96 + vec3(0.10, 0.14, 0.20), revealMask * max(revG.a, 0.35)) + rim;
    o = vec4(applyVignette(col, vUv, 0.22), 1.0);
    return;
  }

  if (uMode == 2) {
    // 2. 油彩金屬光澤（Oil Slick — 速度場驅動彩虹干涉 + 立體法線高光）
    vec3 N = normalize(vec3((r - l) * 6.0, (t - b) * 6.0, 0.35));
    float spec = pow(max(dot(N, normalize(vec3(0.5, 0.7, 0.8))), 0.0), 18.0);
    vec3 irid = cosinePalette(c * 0.45 + speed * 0.004, vec3(0.45), vec3(0.45), vec3(1.0), vec3(0.0, 0.22, 0.48));
    vec3 col = mix(vec3(0.04, 0.045, 0.06), irid, smoothstep(0.05, 0.75, c * 0.85 + wetVal * 0.3)) + vec3(0.95) * spec * clamp(c, 0.0, 1.0) * 0.75;
    o = vec4(applyVignette(col, vUv, 0.24), 1.0);
    return;
  }

  if (uMode == 3) {
    // 3. 煙霧薄紗（Smoke Veil — 暗室柔霧 + 暖金背光邊緣）
    float dens = smoothstep(0.02, 1.15, c * 0.75 + wetVal * 0.25);
    vec3 smokeCol = mix(vec3(0.05, 0.055, 0.065), vec3(0.76, 0.79, 0.83), dens * 0.82);
    smokeCol += vec3(0.92, 0.68, 0.42) * clamp(edge * 1.2, 0.0, 1.0) * 0.35;
    o = vec4(applyVignette(smokeCol, vUv, 0.28), 1.0);
    return;
  }

  if (uMode == 4) {
    // 4. 水波焦散折射（Water Caustics — 流體速度折射 + 焦散亮紋）
    vec2 refractUv = vUv + vel * 0.00045;
    float caust = waterCaustic(refractUv * vec2(uRes.x / uRes.y, 1.0), speed * 0.01 + wetVal * 2.5);
    vec3 bg = mix(vec3(0.03, 0.10, 0.17), vec3(0.08, 0.26, 0.38), vUv.y);
    bg += vec3(0.45, 0.86, 1.0) * caust * (0.25 + 0.75 * smoothstep(0.02, 0.6, wetVal + c * 0.5));
    vec4 rev = texture(uRevealTex, refractUv);
    vec3 col = mix(bg, rev.rgb + vec3(0.25, 0.65, 0.85) * caust * 0.45, rev.a * 0.72);
    o = vec4(applyVignette(col, vUv, 0.20), 1.0);
    return;
  }

  // 0. 宣紙水墨物理（ink-paper）
  PaperSample ps = samplePaper(vUv * uRes, 7.0, vec3(0.958, 0.946, 0.916));
  vec3 col = beerLambert(ps.baseColor, p * 1.95, edge, 1.45, ps.grain, 0.55 * clamp(c * 2.0, 0.0, 1.0));
  float ws = smoothstep(0.02, 0.65, wetVal);
  col *= vec3(1.0) - ws * vec3(0.14, 0.13, 0.09);
  vec3 tSample = texture(uRevealTex, vUv + vel * 0.00012).rgb;
  float tInk = tSample.r * 0.95 + tSample.g * 0.72;
  col *= exp(-vec3(1.05, 1.0, 0.92) * tInk * 2.1);
  col = mix(col, vec3(0.71, 0.18, 0.14), tSample.b * 0.90);
  o = vec4(applyVignette(col, vUv, 0.16), 1.0);
}`);

      this.velocity = this._createDouble(this.simW, this.simH, gl.RG16F, gl.RG, gl.LINEAR);
      this.divergence = this._createFBO(this.simW, this.simH, gl.R16F, gl.RED, gl.NEAREST);
      this.curl = this._createFBO(this.simW, this.simH, gl.R16F, gl.RED, gl.NEAREST);
      this.pressure = this._createDouble(this.simW, this.simH, gl.R16F, gl.RED, gl.NEAREST);
      this.ink = this._createDouble(this.dyeW, this.dyeH, gl.RGBA16F, gl.RGBA, gl.LINEAR);
      this.wet = this._createDouble(this.dyeW, this.dyeH, gl.R16F, gl.RED, gl.LINEAR);
    }

    _createFBO(w, h, internal, format, filter) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      return {
        tex, fbo, w, h, texel: [1 / w, 1 / h],
        attach(unit) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, this.tex); return unit; }
      };
    }

    _createDouble(w, h, internal, format, filter) {
      let a = this._createFBO(w, h, internal, format, filter);
      let b = this._createFBO(w, h, internal, format, filter);
      return { w, h, texel: [1 / w, 1 / h], get read() { return a; }, get write() { return b; }, swap() { const t = a; a = b; b = t; } };
    }

    _blit(target) {
      const gl = this.gl;
      gl.bindVertexArray(this.vao);
      if (!target) { gl.viewport(0, 0, this.width, this.height); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
      else { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    setRevealCanvas(sourceCanvas) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.revealTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    }

    setDisplayMode(mode) { this.displayMode = mode; }

    reset() {
      const gl = this.gl;
      for (const d of [this.velocity, this.pressure, this.ink, this.wet]) {
        for (const f of [d.read, d.write]) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }
      }
      this.currentFrame = -1;
    }

    _splat(target, x, y, r, rgba, useMax) {
      const gl = this.gl;
      const f = target.read;
      gl.bindVertexArray(this.vao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
      gl.viewport(0, 0, f.w, f.h);
      gl.enable(gl.BLEND);
      if (useMax) gl.blendEquation(gl.MAX);
      else { gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE); }
      this.progSplat.bind();
      gl.uniform1f(this.progSplat.u.uAspect, this.width / this.height);
      gl.uniform2f(this.progSplat.u.uPoint, x, y);
      gl.uniform4f(this.progSplat.u.uColor, rgba[0], rgba[1], rgba[2], rgba[3]);
      gl.uniform1f(this.progSplat.u.uRadius, r * r);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    }

    splatInk(x, y, radius = 0.01, rgb = [0.95, 0.92, 0.84], wetAmount = 0.22) {
      this._splat(this.ink, x, y, radius, [rgb[0], rgb[1], rgb[2], 0], false);
      if (wetAmount > 0) this._splat(this.wet, x, y, radius * 2.4, [wetAmount, 0, 0, 0], true);
    }

    splatWater(x, y, radius = 0.08, vx = 0, vy = 0, wetAmount = 0.85) {
      this._splat(this.wet, x, y, radius, [wetAmount, 0, 0, 0], true);
      if (vx !== 0 || vy !== 0) this._splat(this.velocity, x, y, radius * 1.15, [vx, vy, 0, 0], false);
    }

    step(dt = this.fixedDt) {
      const gl = this.gl;
      this.progAdvVel.bind();
      gl.uniform1i(this.progAdvVel.u.uVel, this.velocity.read.attach(0));
      gl.uniform1i(this.progAdvVel.u.uWet, this.wet.read.attach(1));
      gl.uniform2f(this.progAdvVel.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      gl.uniform1f(this.progAdvVel.u.uDt, dt);
      gl.uniform1f(this.progAdvVel.u.uDiss, Math.exp(-dt * 1.45));
      this._blit(this.velocity.write); this.velocity.swap();

      this.progCurl.bind();
      gl.uniform1i(this.progCurl.u.uVel, this.velocity.read.attach(0));
      gl.uniform2f(this.progCurl.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      this._blit(this.curl);

      this.progVort.bind();
      gl.uniform1i(this.progVort.u.uVel, this.velocity.read.attach(0));
      gl.uniform1i(this.progVort.u.uCurl, this.curl.attach(1));
      gl.uniform2f(this.progVort.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      gl.uniform1f(this.progVort.u.uCurlAmt, 18.0);
      gl.uniform1f(this.progVort.u.uDt, dt);
      this._blit(this.velocity.write); this.velocity.swap();

      this.progDiv.bind();
      gl.uniform1i(this.progDiv.u.uVel, this.velocity.read.attach(0));
      gl.uniform2f(this.progDiv.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      this._blit(this.divergence);

      this.progCopy.bind();
      gl.uniform1i(this.progCopy.u.uTex, this.pressure.read.attach(0));
      gl.uniform1f(this.progCopy.u.uVal, 0.8);
      this._blit(this.pressure.write); this.pressure.swap();

      this.progPress.bind();
      gl.uniform1i(this.progPress.u.uDiv, this.divergence.attach(1));
      gl.uniform2f(this.progPress.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      for (let i = 0; i < this.pressureIters; i++) {
        gl.uniform1i(this.progPress.u.uPress, this.pressure.read.attach(0));
        this._blit(this.pressure.write); this.pressure.swap();
      }

      this.progGradSub.bind();
      gl.uniform1i(this.progGradSub.u.uPress, this.pressure.read.attach(0));
      gl.uniform1i(this.progGradSub.u.uVel, this.velocity.read.attach(1));
      gl.uniform2f(this.progGradSub.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      this._blit(this.velocity.write); this.velocity.swap();

      this.progAdvWet.bind();
      gl.uniform1i(this.progAdvWet.u.uVel, this.velocity.read.attach(0));
      gl.uniform1i(this.progAdvWet.u.uWet, this.wet.read.attach(1));
      gl.uniform2f(this.progAdvWet.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      gl.uniform2f(this.progAdvWet.u.uSrcTexel, this.wet.texel[0], this.wet.texel[1]);
      gl.uniform1f(this.progAdvWet.u.uDt, dt);
      gl.uniform1f(this.progAdvWet.u.uDecay, Math.exp(-dt / 5.5));
      gl.uniform1f(this.progAdvWet.u.uSpread, 0.14);
      this._blit(this.wet.write); this.wet.swap();

      this.progAdvInk.bind();
      gl.uniform1i(this.progAdvInk.u.uVel, this.velocity.read.attach(0));
      gl.uniform1i(this.progAdvInk.u.uSrc, this.ink.read.attach(1));
      gl.uniform1i(this.progAdvInk.u.uWet, this.wet.read.attach(2));
      gl.uniform2f(this.progAdvInk.u.uTexel, this.velocity.texel[0], this.velocity.texel[1]);
      gl.uniform2f(this.progAdvInk.u.uSrcTexel, this.ink.texel[0], this.ink.texel[1]);
      gl.uniform1f(this.progAdvInk.u.uDt, dt);
      gl.uniform1f(this.progAdvInk.u.uBleed, 0.62);
      gl.uniform3f(this.progAdvInk.u.uChroma, 1.55, 1.08, 0.58);
      this._blit(this.ink.write); this.ink.swap();
    }

    display() {
      const gl = this.gl;
      const modeMap = { 'ink-paper': 0, 'fluid-reveal': 1, 'oil-slick': 2, 'smoke-veil': 3, 'water-caustics': 4 };
      this.progDisplay.bind();
      gl.uniform1i(this.progDisplay.u.uInk, this.ink.read.attach(0));
      gl.uniform1i(this.progDisplay.u.uWet, this.wet.read.attach(1));
      gl.uniform1i(this.progDisplay.u.uVel, this.velocity.read.attach(2));
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.revealTex);
      gl.uniform1i(this.progDisplay.u.uRevealTex, 3);
      gl.uniform2f(this.progDisplay.u.uTexel, this.ink.texel[0], this.ink.texel[1]);
      gl.uniform2f(this.progDisplay.u.uRes, this.width, this.height);
      gl.uniform1i(this.progDisplay.u.uMode, modeMap[this.displayMode] || 0);
      this._blit(null);
    }

    /** 確定性步進至指定 frame（支援往回 Seek 自動重置重演） */
    renderToFrame(targetFrame, scriptFn) {
      const target = Math.max(0, Math.round(targetFrame));
      if (target < this.currentFrame || this.currentFrame < 0) {
        this.reset();
      }
      while (this.currentFrame < target) {
        this.currentFrame++;
        if (typeof scriptFn === 'function') scriptFn(this, this.currentFrame, this.fixedDt);
        this.step(this.fixedDt);
      }
      this.display();
      return target;
    }
  }

  root.DeterministicFluidEngine = DeterministicFluidEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = DeterministicFluidEngine;
})(typeof window !== 'undefined' ? window : globalThis);
