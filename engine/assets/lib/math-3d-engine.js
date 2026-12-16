/**
 * math-3d-engine.js
 * Track A-3D：自包含無狀態 3D 點・線・面與數學幾何渲染引擎（零外部依賴，100% 支援任意 Seek）
 * 支援模式：
 *  - 'point-morph'         9,000 點雲拓撲變形（斐波那契球殼 ↔ 環面紐結 ↔ 螺旋場）+ 長焦景深虛化
 *  - 'lidar-terrain'       LiDAR 地形高度場 + 雷達掃描光帶 + 等高線網格
 *  - 'white-model-surface' 淺色建築紙底參數曲面（半透明面 + 繪圖儀經緯線 + 朱紅節點）
 *  - 'geometric-lattice'   三層異速旋轉 3D 空間晶格與距離拓撲連線
 *
 * 依賴：先載入 ./glsl-snippets.js（掛載 window.ArtisticGLSL）
 */
(function (root) {
  'use strict';

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const smoothstep = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2), nf = 1 / (near - far);
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
  }
  function mat4LookAt(eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    const zl = Math.hypot(zx, zy, zz) || 1; zx /= zl; zy /= zl; zz /= zl;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    const xl = Math.hypot(xx, xy, xz) || 1; xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return new Float32Array([
      xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1
    ]);
  }
  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  class Math3DEngine {
    constructor(canvas, options = {}) {
      const G = root.ArtisticGLSL;
      if (!G) throw new Error('請先載入 lib/glsl-snippets.js');

      this.canvas = canvas;
      this.width = options.width || canvas.width || 1280;
      this.height = options.height || canvas.height || 720;
      this.mode = options.mode || 'point-morph';

      const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
      if (!gl) throw new Error('此環境不支援 WebGL2');
      this.gl = gl;

      this.progPoints = G.createProgram(gl, `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aCol;
layout(location=2) in float aSize;
uniform mat4 uView, uProj;
uniform float uFocusDist, uDofStrength;
out vec4 vCol; out float vBlur;
void main() {
  vec4 vp = uView * vec4(aPos, 1.0);
  gl_Position = uProj * vp;
  float dist = max(0.2, -vp.z);
  vBlur = clamp(abs(dist - uFocusDist) * uDofStrength, 0.0, 1.0);
  gl_PointSize = clamp((aSize * 260.0 / dist) * (1.0 + vBlur * 2.4), 1.2, 26.0);
  vCol = vec4(aCol.rgb, aCol.a / (1.0 + vBlur * 1.6));
}`, `#version 300 es
precision highp float;
in vec4 vCol; in float vBlur; out vec4 o;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  if (r > 1.0) discard;
  float edge = mix(0.25, 0.85, vBlur);
  float alpha = (1.0 - smoothstep(1.0 - edge, 1.0, r)) * vCol.a;
  float core = exp(-r * r * mix(5.0, 1.4, vBlur));
  o = vec4(vCol.rgb * (0.82 + 0.45 * core), alpha);
}`);

      this.progGeom = G.createProgram(gl, `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol;
uniform mat4 uMVP; out vec4 vCol;
void main() { gl_Position = uMVP * vec4(aPos, 1.0); vCol = aCol; }`,
      `#version 300 es
precision highp float; in vec4 vCol; out vec4 o;
void main() { o = vCol; }`);

      this.ptVAO = gl.createVertexArray();
      this.ptPosBuf = gl.createBuffer(); this.ptColBuf = gl.createBuffer(); this.ptSizeBuf = gl.createBuffer();
      gl.bindVertexArray(this.ptVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptPosBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptColBuf); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptSizeBuf); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);

      this.geomVAO = gl.createVertexArray();
      this.geomPosBuf = gl.createBuffer(); this.geomColBuf = gl.createBuffer();
      gl.bindVertexArray(this.geomVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geomPosBuf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geomColBuf); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);

      this.proj = mat4Perspective(42 * Math.PI / 180, this.width / this.height, 0.1, 40.0);
      this._initGeometryCaches();
    }

    _initGeometryCaches() {
      // Point morph cache (9,000 pts)
      const N = 9000;
      this.N_MORPH = N;
      this.shapeSphere = new Float32Array(N * 3);
      this.shapeKnot = new Float32Array(N * 3);
      this.shapeSpiral = new Float32Array(N * 3);
      this.ptPhase = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const u = (i + 0.5) / N; this.ptPhase[i] = u;
        const y = 1 - 2 * u, rad = Math.sqrt(Math.max(0, 1 - y * y)), th = GOLDEN_ANGLE * i;
        const rib = 1.48 + 0.14 * Math.sin(th * 6.0) * Math.cos(y * 5.0);
        this.shapeSphere[i * 3] = Math.cos(th) * rad * rib; this.shapeSphere[i * 3 + 1] = y * rib; this.shapeSphere[i * 3 + 2] = Math.sin(th) * rad * rib;

        const t = u * Math.PI * 6.0, rTube = 0.28 * Math.sqrt((i * 197 % 100) / 100), phi = (i * 0.6180339) * Math.PI * 2;
        const R = 1.15 + 0.42 * Math.cos(5 * t / 3);
        this.shapeKnot[i * 3] = (R + rTube * Math.cos(phi)) * Math.cos(t);
        this.shapeKnot[i * 3 + 1] = 0.48 * Math.sin(5 * t / 3) + rTube * Math.sin(phi);
        this.shapeKnot[i * 3 + 2] = (R + rTube * Math.cos(phi)) * Math.sin(t);

        const arm = i % 4, r = 0.15 + Math.pow(u, 0.72) * 2.15, a = r * 2.4 + arm * (Math.PI / 2) + Math.sin(i * 12.9898) * 0.22;
        this.shapeSpiral[i * 3] = Math.cos(a) * r;
        this.shapeSpiral[i * 3 + 1] = Math.sin(r * 3.2 - arm) * 0.28 * (1 - u * 0.4) + Math.cos(i * 78.233) * 0.08;
        this.shapeSpiral[i * 3 + 2] = Math.sin(a) * r;
      }
      this.morphPos = new Float32Array(N * 3); this.morphCol = new Float32Array(N * 4); this.morphSize = new Float32Array(N);

      // Lattice nodes (140 pts)
      this.N_NODES = 140;
      this.nodeBase = [];
      for (let i = 0; i < this.N_NODES; i++) {
        const u = (i + 0.5) / this.N_NODES, layer = i % 3, R = 0.72 + layer * 0.58;
        const y = 1 - 2 * u, rad = Math.sqrt(Math.max(0, 1 - y * y)), th = GOLDEN_ANGLE * i * (1 + layer * 0.15);
        this.nodeBase.push([Math.cos(th) * rad * R, y * R, Math.sin(th) * rad * R, layer]);
      }
    }

    _drawPoints(pos, col, sizes, count, view, focusDist, dof, additive) {
      const gl = this.gl;
      gl.bindVertexArray(this.ptVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptPosBuf); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptColBuf); gl.bufferData(gl.ARRAY_BUFFER, col, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ptSizeBuf); gl.bufferData(gl.ARRAY_BUFFER, sizes, gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      this.progPoints.bind();
      gl.uniformMatrix4fv(this.progPoints.u.uView, false, view);
      gl.uniformMatrix4fv(this.progPoints.u.uProj, false, this.proj);
      gl.uniform1f(this.progPoints.u.uFocusDist, focusDist);
      gl.uniform1f(this.progPoints.u.uDofStrength, dof);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.depthMask(true);
    }

    _drawGeom(mode, pos, col, count, mvp, additive) {
      const gl = this.gl;
      gl.bindVertexArray(this.geomVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geomPosBuf); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.geomColBuf); gl.bufferData(gl.ARRAY_BUFFER, col, gl.DYNAMIC_DRAW);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, additive ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      this.progGeom.bind();
      gl.uniformMatrix4fv(this.progGeom.u.uMVP, false, mvp);
      gl.drawArrays(mode, 0, count);
      gl.depthMask(true);
    }

    setMode(mode) { this.mode = mode; }

    renderFrame(frame, durationFrames = 240, fps = 30) {
      const gl = this.gl;
      const f = Math.max(0, Math.min(durationFrames - 1, Math.round(frame)));
      const t = f / fps, prog = f / Math.max(1, durationFrames - 1);

      const orbit = prog * Math.PI * 1.35 + 0.45;
      const dist = this.mode === 'lidar-terrain' ? 5.1 : this.mode === 'white-model-surface' ? 4.9 : 4.55 - 0.35 * Math.sin(prog * Math.PI);
      const camY = this.mode === 'lidar-terrain' ? 2.15 : this.mode === 'white-model-surface' ? 1.85 + 0.35 * Math.cos(prog * Math.PI) : 1.05 * Math.sin(prog * Math.PI * 1.2);
      const eye = [Math.cos(orbit) * dist, camY, Math.sin(orbit) * dist];
      const view = mat4LookAt(eye, [0, 0, 0], [0, 1, 0]);
      const mvp = mat4Mul(this.proj, view);

      gl.viewport(0, 0, this.width, this.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.enable(gl.DEPTH_TEST);

      if (this.mode === 'point-morph') this._renderPointMorph(t, prog, view);
      else if (this.mode === 'lidar-terrain') this._renderLidar(t, prog, view, mvp);
      else if (this.mode === 'white-model-surface') this._renderWhiteModel(t, view, mvp);
      else if (this.mode === 'vector-streamlines') this._renderVectorStreamlines(t, view, mvp);
      else if (this.mode === 'fourier-ribbon') this._renderFourierRibbon(t, view, mvp);
      else this._renderLattice(t, view, mvp);

      return { frame: f, eye };
    }

    _renderPointMorph(t, prog, view) {
      const gl = this.gl;
      gl.clearColor(0.035, 0.042, 0.062, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const w1 = smoothstep(0.12, 0.48, prog), w2 = smoothstep(0.56, 0.90, prog), scanY = -1.8 + prog * 3.6;
      for (let i = 0; i < this.N_MORPH; i++) {
        const idx = i * 3, ph = this.ptPhase[i];
        const s1 = smoothstep(0, 1, w1 * 1.35 - ph * 0.35), s2 = smoothstep(0, 1, w2 * 1.35 - (1 - ph) * 0.35);
        let x = this.shapeSphere[idx] + (this.shapeKnot[idx] - this.shapeSphere[idx]) * s1;
        let y = this.shapeSphere[idx + 1] + (this.shapeKnot[idx + 1] - this.shapeSphere[idx + 1]) * s1;
        let z = this.shapeSphere[idx + 2] + (this.shapeKnot[idx + 2] - this.shapeSphere[idx + 2]) * s1;
        x += (this.shapeSpiral[idx] - x) * s2; y += (this.shapeSpiral[idx + 1] - y) * s2; z += (this.shapeSpiral[idx + 2] - z) * s2;
        const br = 0.04 * Math.sin(t * 1.8 + ph * 18.0);
        this.morphPos[idx] = x + br; this.morphPos[idx + 1] = y + br * 0.7; this.morphPos[idx + 2] = z - br;
        const hit = Math.exp(-Math.pow((y - scanY) * 4.5, 2)), c = i * 4;
        this.morphCol[c] = 0.25 + 0.55 * ph + 0.45 * hit; this.morphCol[c + 1] = 0.58 + 0.25 * (1 - ph) + 0.35 * hit;
        this.morphCol[c + 2] = 0.96; this.morphCol[c + 3] = 0.48 + 0.45 * hit;
        this.morphSize[i] = 0.042 + 0.055 * hit;
      }
      this._drawPoints(this.morphPos, this.morphCol, this.morphSize, this.N_MORPH, view, 4.6, 0.36, true);
    }

    _renderLidar(t, prog, view, mvp) {
      const gl = this.gl, GX = 72, GZ = 48;
      gl.clearColor(0.028, 0.036, 0.045, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const pts = new Float32Array(GX * GZ * 3), col = new Float32Array(GX * GZ * 4), sz = new Float32Array(GX * GZ);
      const lPos = new Float32Array(GX * (GZ - 1) * 2 * 3), lCol = new Float32Array(GX * (GZ - 1) * 2 * 4);
      const hFn = (x, z) => 0.92 * Math.exp(-((x - 0.8) ** 2 + (z + 0.3) ** 2) * 0.65)
        + 0.65 * Math.exp(-((x + 1.1) ** 2 + (z - 0.5) ** 2) * 0.85)
        + 0.14 * Math.sin(x * 2.1 + t * 1.4) * Math.cos(z * 1.8 - t * 0.9) + 0.18 * Math.cos(x * 1.2 - z * 1.5) - 0.25;
      const scanX = -2.8 + ((prog * 1.4) % 1.0) * 5.6;
      let pi = 0, li = 0;
      for (let ix = 0; ix < GX; ix++) {
        const x = (ix / (GX - 1) - 0.5) * 5.2;
        for (let iz = 0; iz < GZ; iz++) {
          const z = (iz / (GZ - 1) - 0.5) * 3.6, y = hFn(x, z);
          pts[pi * 3] = x; pts[pi * 3 + 1] = y; pts[pi * 3 + 2] = z;
          const hN = clamp01((y + 0.4) / 1.45), sc = Math.exp(-Math.pow((x - scanX) * 3.8, 2));
          col[pi * 4] = 0.10 + 0.85 * hN * hN + 0.55 * sc; col[pi * 4 + 1] = 0.42 + 0.48 * hN + 0.45 * sc;
          col[pi * 4 + 2] = 0.62 * (1 - hN * 0.5) + 0.40 * sc; col[pi * 4 + 3] = 0.55 + 0.45 * sc;
          sz[pi] = 0.036 + 0.055 * sc; pi++;
          if (iz < GZ - 1 && ix % 2 === 0) {
            const z2 = ((iz + 1) / (GZ - 1) - 0.5) * 3.6, y2 = hFn(x, z2);
            for (const p of [[x, y, z], [x, y2, z2]]) {
              lPos[li * 3] = p[0]; lPos[li * 3 + 1] = p[1]; lPos[li * 3 + 2] = p[2];
              lCol[li * 4] = 0.22 + 0.6 * sc; lCol[li * 4 + 1] = 0.62 + 0.3 * sc; lCol[li * 4 + 2] = 0.78; lCol[li * 4 + 3] = 0.14 + 0.42 * sc;
              li++;
            }
          }
        }
      }
      this._drawGeom(gl.LINES, lPos, lCol, li, mvp, true);
      this._drawPoints(pts, col, sz, pi, view, 4.9, 0.24, true);
    }

    _renderWhiteModel(t, view, mvp) {
      const gl = this.gl, SU = 36, SV = 36;
      gl.clearColor(0.952, 0.940, 0.912, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const grid = [], pts = new Float32Array(SU * SV * 3), pCol = new Float32Array(SU * SV * 4), pSz = new Float32Array(SU * SV);
      let pi = 0;
      for (let i = 0; i < SU; i++) {
        grid[i] = [];
        const x = (i / (SU - 1) - 0.5) * 3.8;
        for (let j = 0; j < SV; j++) {
          const z = (j / (SV - 1) - 0.5) * 3.8, r = Math.hypot(x, z);
          const y = 0.22 * (x * x - z * z) * 0.42 + 0.38 * Math.sin(r * 2.2 - t * 2.0) * Math.exp(-r * 0.28);
          grid[i][j] = [x, y, z];
          pts[pi * 3] = x; pts[pi * 3 + 1] = y; pts[pi * 3 + 2] = z;
          const acc = (i % 6 === 0 && j % 6 === 0);
          pCol[pi * 4] = acc ? 0.72 : 0.14; pCol[pi * 4 + 1] = acc ? 0.20 : 0.16; pCol[pi * 4 + 2] = acc ? 0.16 : 0.20; pCol[pi * 4 + 3] = acc ? 0.92 : 0.32;
          pSz[pi] = acc ? 0.075 : 0.028; pi++;
        }
      }
      const tPos = new Float32Array((SU - 1) * (SV - 1) * 18), tCol = new Float32Array((SU - 1) * (SV - 1) * 24);
      let ti = 0;
      for (let i = 0; i < SU - 1; i++) {
        for (let j = 0; j < SV - 1; j++) {
          const a = grid[i][j], b = grid[i + 1][j], c = grid[i][j + 1], d = grid[i + 1][j + 1];
          const sh = clamp01(0.84 + (b[1] - a[1]) * 1.8 - (c[1] - a[1]) * 1.2);
          for (const p of [a, b, d, a, d, c]) {
            tPos[ti * 3] = p[0]; tPos[ti * 3 + 1] = p[1]; tPos[ti * 3 + 2] = p[2];
            tCol[ti * 4] = 0.88 * sh; tCol[ti * 4 + 1] = 0.86 * sh; tCol[ti * 4 + 2] = 0.82 * sh; tCol[ti * 4 + 3] = 0.42; ti++;
          }
        }
      }
      const lPos = new Float32Array((SU * (SV - 1) + SV * (SU - 1)) * 6), lCol = new Float32Array((SU * (SV - 1) + SV * (SU - 1)) * 8);
      let li = 0;
      const pushSeg = (p1, p2, alpha) => {
        for (const p of [p1, p2]) {
          lPos[li * 3] = p[0]; lPos[li * 3 + 1] = p[1]; lPos[li * 3 + 2] = p[2];
          lCol[li * 4] = 0.14; lCol[li * 4 + 1] = 0.15; lCol[li * 4 + 2] = 0.18; lCol[li * 4 + 3] = alpha; li++;
        }
      };
      for (let i = 0; i < SU; i++) for (let j = 0; j < SV - 1; j++) pushSeg(grid[i][j], grid[i][j + 1], i % 6 === 0 ? 0.55 : 0.18);
      for (let j = 0; j < SV; j++) for (let i = 0; i < SU - 1; i++) pushSeg(grid[i][j], grid[i + 1][j], j % 6 === 0 ? 0.55 : 0.18);

      this._drawGeom(gl.TRIANGLES, tPos, tCol, ti, mvp, false);
      this._drawGeom(gl.LINES, lPos, lCol, li, mvp, false);
      this._drawPoints(pts, pCol, pSz, pi, view, 4.8, 0.14, false);
    }

    _renderLattice(t, view, mvp) {
      const gl = this.gl, N = this.N_NODES;
      gl.clearColor(0.042, 0.045, 0.058, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const pts = new Float32Array(N * 3), pCol = new Float32Array(N * 4), pSz = new Float32Array(N), cur = [];
      for (let i = 0; i < N; i++) {
        const [bx, by, bz, layer] = this.nodeBase[i];
        const ang = t * (layer === 0 ? 0.55 : layer === 1 ? -0.35 : 0.22), ca = Math.cos(ang), sa = Math.sin(ang);
        const pulse = 1 + 0.08 * Math.sin(t * 2.2 + i * 0.35);
        const x = (bx * ca - bz * sa) * pulse, y = by * pulse + 0.08 * Math.sin(t * 1.5 + bx * 2), z = (bx * sa + bz * ca) * pulse;
        cur.push([x, y, z, layer]);
        pts[i * 3] = x; pts[i * 3 + 1] = y; pts[i * 3 + 2] = z;
        const core = layer === 0;
        pCol[i * 4] = core ? 1.0 : 0.58; pCol[i * 4 + 1] = core ? 0.72 : 0.80; pCol[i * 4 + 2] = core ? 0.35 : 1.0; pCol[i * 4 + 3] = core ? 0.95 : 0.78;
        pSz[i] = core ? 0.095 : 0.062;
      }
      const maxE = N * 14, lPos = new Float32Array(maxE * 6), lCol = new Float32Array(maxE * 8);
      let li = 0;
      for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
          if (li / 2 >= maxE - 1) break;
          const a = cur[i], b = cur[j], d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          if (d < 0.86) {
            const al = Math.pow(1 - d / 0.86, 1.4) * 0.55, w = (a[3] === 0 || b[3] === 0);
            for (const p of [a, b]) {
              lPos[li * 3] = p[0]; lPos[li * 3 + 1] = p[1]; lPos[li * 3 + 2] = p[2];
              lCol[li * 4] = w ? 0.96 : 0.45; lCol[li * 4 + 1] = w ? 0.68 : 0.74; lCol[li * 4 + 2] = w ? 0.40 : 0.98; lCol[li * 4 + 3] = al; li++;
            }
          }
        }
      }
      this._drawGeom(gl.LINES, lPos, lCol, li, mvp, true);
      this._drawPoints(pts, pCol, pSz, N, view, 4.4, 0.28, true);
    }

    // 5. 3D 向量場流線（Vector Field Streamlines — 移植自 Manim / 科學視覺化語彙）
    _renderVectorStreamlines(t, view, mvp) {
      const gl = this.gl;
      gl.clearColor(0.030, 0.038, 0.055, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const numLines = 96, steps = 26;
      const lPos = new Float32Array(numLines * (steps - 1) * 2 * 3);
      const lCol = new Float32Array(numLines * (steps - 1) * 2 * 4);
      const pts = new Float32Array(numLines * 3), pCol = new Float32Array(numLines * 4), pSz = new Float32Array(numLines);
      let li = 0;

      for (let i = 0; i < numLines; i++) {
        const u = (i + 0.5) / numLines;
        const th = GOLDEN_ANGLE * i;
        const rad = 0.65 + 1.15 * Math.sqrt(u);
        let x = Math.cos(th) * rad, y = (u - 0.5) * 2.2, z = Math.sin(th) * rad;
        for (let s = 0; s < steps; s++) {
          const sf = s / (steps - 1);
          // 3D 磁偶極／渦旋場向量
          const vx = -z * 0.85 + Math.sin(y * 1.8 + t * 1.1) * 0.45;
          const vy = Math.cos(x * 1.5 - t * 0.9) * 0.42 - y * 0.22;
          const vz = x * 0.85 + Math.sin(x * 1.4 + t * 0.8) * 0.45;
          const nx = x + vx * 0.095, ny = y + vy * 0.095, nz = z + vz * 0.095;
          if (s < steps - 1) {
            const al = Math.sin(sf * Math.PI) * 0.68;
            for (const p of [[x, y, z], [nx, ny, nz]]) {
              lPos[li * 3] = p[0]; lPos[li * 3 + 1] = p[1]; lPos[li * 3 + 2] = p[2];
              lCol[li * 4] = 0.18 + 0.72 * sf; lCol[li * 4 + 1] = 0.65 + 0.25 * (1 - sf); lCol[li * 4 + 2] = 0.98; lCol[li * 4 + 3] = al;
              li++;
            }
          }
          if (s === steps - 1) {
            pts[i * 3] = nx; pts[i * 3 + 1] = ny; pts[i * 3 + 2] = nz;
            pCol[i * 4] = 0.96; pCol[i * 4 + 1] = 0.86; pCol[i * 4 + 2] = 0.58; pCol[i * 4 + 3] = 0.92;
            pSz[i] = 0.068;
          }
          x = nx; y = ny; z = nz;
        }
      }
      this._drawGeom(gl.LINES, lPos, lCol, li, mvp, true);
      this._drawPoints(pts, pCol, pSz, numLines, view, 4.6, 0.25, true);
    }

    // 6. 3D 傅立葉共振光帶（Harmonic Fourier Ribbon — 音樂／頻率／週期敘事）
    _renderFourierRibbon(t, view, mvp) {
      const gl = this.gl;
      gl.clearColor(0.036, 0.032, 0.048, 1.0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const strands = 14, segs = 160;
      const lPos = new Float32Array(strands * (segs - 1) * 2 * 3);
      const lCol = new Float32Array(strands * (segs - 1) * 2 * 4);
      let li = 0;

      for (let k = 0; k < strands; k++) {
        const kf = k / (strands - 1);
        const phase = kf * Math.PI * 0.65;
        for (let i = 0; i < segs - 1; i++) {
          const calc = (idx) => {
            const u = (idx / (segs - 1)) * Math.PI * 2;
            const r = 1.25 + 0.34 * Math.cos(3 * u + t * 1.4 + phase) + 0.16 * Math.sin(5 * u - t * 2.1);
            const y = 0.42 * Math.sin(2 * u + t * 1.2 + phase) + (kf - 0.5) * 0.55;
            return [Math.cos(u) * r, y, Math.sin(u) * r];
          };
          const a = calc(i), b = calc(i + 1);
          const al = 0.25 + 0.55 * Math.sin(kf * Math.PI);
          for (const p of [a, b]) {
            lPos[li * 3] = p[0]; lPos[li * 3 + 1] = p[1]; lPos[li * 3 + 2] = p[2];
            lCol[li * 4] = 0.92 * kf + 0.22 * (1 - kf);
            lCol[li * 4 + 1] = 0.42 + 0.45 * Math.sin(kf * Math.PI);
            lCol[li * 4 + 2] = 0.96 * (1 - kf) + 0.35 * kf;
            lCol[li * 4 + 3] = al;
            li++;
          }
        }
      }
      this._drawGeom(gl.LINES, lPos, lCol, li, mvp, true);
    }
  }

  root.Math3DEngine = Math3DEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = Math3DEngine;
})(typeof window !== 'undefined' ? window : globalThis);
