/**
 * webgl-curved-text.js
 * 零依賴 WebGL2 真 3D 曲面扭曲文字渲染器（移植自 httpstersk/kinetic-typography-playground 核心 GLSL 概念）
 *
 * 支援 3 種真 3D GPU 曲面模式（全數 100% 無狀態確定性、透明背景可直接疊加至任何影片或點雲層）：
 *  - 'wave'     : 3D 絲綢波浪緞帶（即時解析法線打光＋視角微傾）
 *  - 'cylinder' : 3D 圓柱環繞捲動字帶（無縫 UV 水平捲動＋背面柔和衰減）
 *  - 'helix'    : 3D 螺旋扭轉緞帶（高張力片頭視覺）
 */
(function (root) {
  'use strict';

  const CURVED_VS = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec2 aUv;
uniform float uTime;
uniform float uAspect;
uniform int uMode; // 0=wave, 1=cylinder, 2=helix
out vec2 vUv;
out vec3 vNormal;
out float vDepthFade;

vec3 evalPos(vec2 uv, float t, int mode) {
  float x = (uv.x - 0.5) * 3.4;
  float y = (uv.y - 0.5) * 0.78;
  if (mode == 1) {
    // 3D 圓柱環繞
    float ang = (uv.x - 0.5) * 3.45 + sin(t * 0.6) * 0.15;
    float R = 1.45;
    return vec3(sin(ang) * R, y * 1.15, cos(ang) * R - R * 0.75);
  }
  if (mode == 2) {
    // 3D 螺旋緞帶扭轉
    float twist = (uv.x - 0.5) * 2.2 + t * 0.85;
    float cy = cos(twist) * y;
    float cz = sin(twist) * y;
    return vec3(x, cy + sin(x * 1.4 - t * 1.3) * 0.16, cz - 0.35);
  }
  // 0: 3D 絲綢波浪曲面
  float z = sin(x * 2.1 - t * 2.2) * 0.28 + cos(y * 3.6 + t * 1.4) * 0.08;
  float dy = cos(x * 1.5 - t * 1.7) * 0.10;
  return vec3(x, y + dy, z - 0.25);
}

void main() {
  vUv = aUv;
  vec3 p = evalPos(aUv, uTime, uMode);
  vec3 pu = evalPos(aUv + vec2(0.01, 0.0), uTime, uMode) - p;
  vec3 pv = evalPos(aUv + vec2(0.0, 0.01), uTime, uMode) - p;
  vec3 n = normalize(cross(pu, pv));

  // 透視投影（固定優雅微俯角攝影機）
  float camZ = 3.15;
  float zView = camZ - p.z;
  float fovScale = 1.85;
  vec2 ndc = vec2(p.x / max(0.4, zView) * fovScale / max(0.5, uAspect), p.y / max(0.4, zView) * fovScale);
  gl_Position = vec4(ndc, clamp((zView - 0.5) / 8.0, 0.0, 1.0) * 2.0 - 1.0, 1.0);
  vNormal = n;
  vDepthFade = clamp(1.15 - (zView - 2.0) * 0.24, 0.28, 1.0);
}`;

  const CURVED_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in vec3 vNormal;
in float vDepthFade;
uniform sampler2D uTextTex;
uniform float uTime;
uniform float uAlpha;
uniform int uMode;
uniform vec3 uAccent;
out vec4 o;

void main() {
  vec2 uv = vUv;
  if (uMode == 1) {
    uv.x = fract(uv.x * 1.5 - uTime * 0.14);
  } else {
    uv.x = fract(uv.x - uTime * 0.06);
  }
  vec4 tex = texture(uTextTex, vec2(uv.x, 1.0 - uv.y));
  if (tex.a < 0.02) discard;

  vec3 n = normalize(vNormal);
  vec3 lightDir = normalize(vec3(0.45, 0.65, 0.85));
  float diff = 0.58 + 0.42 * abs(dot(n, lightDir));
  float rim = pow(1.0 - abs(n.z), 2.4) * 0.52;
  vec3 col = tex.rgb * diff + uAccent * rim;
  float a = tex.a * vDepthFade * uAlpha;
  o = vec4(col, a);
}`;

  function parseHexRgb(hex) {
    const h = String(hex || '#E0A45C').replace('#', '');
    if (h.length !== 6) return [0.88, 0.64, 0.36];
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }

  class WebGLCurvedTextRenderer {
    constructor(width = 1920, height = 1080) {
      this.width = width;
      this.height = height;
      this.glCanvas = (typeof document !== 'undefined')
        ? Object.assign(document.createElement('canvas'), { width, height })
        : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null);
      this.gl = this.glCanvas ? this.glCanvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: true, preserveDrawingBuffer: true }) : null;
      this.texCanvas = (typeof document !== 'undefined')
        ? Object.assign(document.createElement('canvas'), { width: 1024, height: 256 })
        : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1024, 256) : null);
      this.texCtx = this.texCanvas ? this.texCanvas.getContext('2d') : null;
      this.lastTexKey = '';
      if (this.gl) this._initGL();
    }

    _initGL() {
      const gl = this.gl;
      const comp = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, comp(gl.VERTEX_SHADER, CURVED_VS));
      gl.attachShader(prog, comp(gl.FRAGMENT_SHADER, CURVED_FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      this.prog = prog;
      this.u = {
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uAspect: gl.getUniformLocation(prog, 'uAspect'),
        uMode: gl.getUniformLocation(prog, 'uMode'),
        uTextTex: gl.getUniformLocation(prog, 'uTextTex'),
        uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
        uAccent: gl.getUniformLocation(prog, 'uAccent')
      };

      // 建立高細分 96x16 曲面網格
      const nx = 96, ny = 16;
      const verts = [];
      const indices = [];
      for (let iy = 0; iy <= ny; iy++) {
        for (let ix = 0; ix <= nx; ix++) {
          verts.push(ix / nx, iy / ny);
        }
      }
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const a = iy * (nx + 1) + ix;
          const b = a + 1;
          const c = a + (nx + 1);
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      this.idxCount = indices.length;
      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      this.tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }

    resize(w, h) {
      this.width = Math.max(4, Math.round(w));
      this.height = Math.max(4, Math.round(h));
      if (this.glCanvas) {
        this.glCanvas.width = this.width;
        this.glCanvas.height = this.height;
      }
    }

    _updateTexture(text, family, weight, color) {
      const key = `${text}|${family}|${weight}|${color}`;
      if (key === this.lastTexKey || !this.texCtx || !this.gl) return;
      this.lastTexKey = key;
      const ctx = this.texCtx;
      const W = this.texCanvas.width, H = this.texCanvas.height;
      ctx.clearRect(0, 0, W, H);
      ctx.font = `${weight || '600'} 116px "${family || 'SourceHanSerifTC'}", "Noto Serif TC", sans-serif`;
      ctx.fillStyle = color || '#F3EFE6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(text || 'KINETIC TYPE'), W * 0.5, H * 0.52);

      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.texCanvas);
    }

    renderTo2D(targetCtx, opts = {}) {
      if (!this.gl || !this.glCanvas || !targetCtx) return;
      this._updateTexture(opts.text, opts.fontFamily, opts.fontWeight, opts.color);
      const gl = this.gl;
      gl.viewport(0, 0, this.width, this.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const modeInt = opts.mode === 'cylinder' ? 1 : (opts.mode === 'helix' ? 2 : 0);
      const t = (opts.frame || 0) / (opts.fps || 30);
      const acc = parseHexRgb(opts.accentColor);

      gl.useProgram(this.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.uniform1i(this.u.uTextTex, 0);
      gl.uniform1f(this.u.uTime, t);
      gl.uniform1f(this.u.uAspect, this.width / Math.max(1, this.height));
      gl.uniform1i(this.u.uMode, modeInt);
      gl.uniform1f(this.u.uAlpha, opts.alpha ?? 1.0);
      gl.uniform3f(this.u.uAccent, acc[0], acc[1], acc[2]);

      gl.bindVertexArray(this.vao);
      gl.drawElements(gl.TRIANGLES, this.idxCount, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);

      targetCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    }
  }

  root.WebGLCurvedTextRenderer = WebGLCurvedTextRenderer;
  if (typeof module !== 'undefined' && module.exports) module.exports = { WebGLCurvedTextRenderer };
})(typeof window !== 'undefined' ? window : globalThis);
