/**
 * cinematic-camera.js
 * 零依賴 3D 電影運鏡、對數移焦與離線子幀採樣數學庫
 *
 * 綜合吸收 golden-temple/src/shots.js 與 ARCHITECTURE.md 之核心運鏡演算法：
 *  1. 方向向量 + 對數距離 Catmull-Rom 軌道插值（特寫推拉遠景流暢不甩頭）
 *  2. 對數空間移焦（Log-space Rack Focus：0.8m 宏距 → 20m 全景視覺速度均勻）
 *  3. 電影緩動曲線：reveal（近景停留 → 加速揭示 → 柔停）、inout（中段保活動力）、linear
 *  4. 13 點高斯時間平滑（附帶端點點反射外推保持速度連續，消除手調關鍵影格頓挫）
 *  5. 固定子幀索引 k 的 Halton AA 偏移、高斯重建權重、質數置換快門與薄透鏡光圈散景抖動
 *  6. 內建純 CPU 運鏡平順度分析器 analyzeShotMotion()（對齊 golden-temple/tools/camcheck.mjs）
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  // ---- Minimal Vec3 & Mat4 Math ----
  const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vScale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vCross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const vLen = (a) => Math.hypot(a[0], a[1], a[2]);
  const vNorm = (a) => {
    const l = vLen(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  const vLerp = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  // Catmull-Rom 樣條（centripetal / tension = 0.5）
  function catmullRom3(pts, u) {
    const n = pts.length;
    if (n === 1) return pts[0].slice();
    if (n === 2) return vLerp(pts[0], pts[1], u);
    const scaled = clamp(u, 0, 1) * (n - 1);
    const i = Math.min(Math.floor(scaled), n - 2);
    const t = scaled - i;
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(n - 1, i + 2)];
    const t2 = t * t, t3 = t2 * t;
    const out = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      out[k] = 0.5 * (
        (2 * p1[k]) +
        (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
      );
    }
    return out;
  }

  function lerpArray(vals, u) {
    const n = vals.length - 1;
    if (n <= 0) return vals[0];
    const x = clamp(u, 0, 1) * n;
    const i = Math.min(Math.floor(x), n - 1);
    return lerp(vals[i], vals[i + 1], x - i);
  }

  // ---- Easing Curves ----
  function easeCurve(kind, u) {
    const x = clamp(u, 0, 1);
    if (kind === 'linear') return x;
    if (kind === 'reveal') {
      // 特寫停留 → 加速拉開揭示全景 → 柔停
      const s = x * x * (3 - 2 * x);
      return Math.pow(s, 1.35);
    }
    if (kind === 'expo-out') {
      return x >= 1 ? 1 : 1 - Math.pow(2, -8 * x);
    }
    // 預設 inout：中段保持 35% 線性動量避免中途死停
    const s = x * x * (3 - 2 * x);
    return x * 0.35 + s * 0.65;
  }

  // ---- Projection & View Matrices ----
  function focalMmToFovYRad(focalMm, sensorWidthMm = 36, aspect = 16 / 9) {
    const sensorH = sensorWidthMm / aspect;
    return 2 * Math.atan(sensorH / (2 * Math.max(8, focalMm)));
  }

  function mat4Perspective(fovRad, aspect, near, far, jitterX = 0, jitterY = 0) {
    const f = 1.0 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      jitterX, jitterY, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0
    ]);
  }

  function mat4LookAt(eye, center, up = [0, 1, 0], rollRad = 0) {
    const z = vNorm(vSub(eye, center));
    let x = vNorm(vCross(up, z));
    let y = vCross(z, x);
    if (Math.abs(rollRad) > 1e-6) {
      const c = Math.cos(rollRad), s = Math.sin(rollRad);
      const nx = [x[0] * c + y[0] * s, x[1] * c + y[1] * s, x[2] * c + y[2] * s];
      const ny = [-x[0] * s + y[0] * c, -x[1] * s + y[1] * c, -x[2] * s + y[2] * c];
      x = nx; y = ny;
    }
    return new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -vDot(x, eye), -vDot(y, eye), -vDot(z, eye), 1
    ]);
  }

  function mat4Mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[r] * b[c * 4] +
          a[4 + r] * b[c * 4 + 1] +
          a[8 + r] * b[c * 4 + 2] +
          a[12 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  // ---- Deterministic Sub-frame Sampling Patterns (只綁定子幀索引 k，零閃爍) ----
  function halton(index, base) {
    let f = 1, r = 0, i = index;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  }

  /**
   * 產生 spp 個時間穩定子幀參數：
   *  - aaX, aaY : Halton (2,3) 2px 寬次像素抗鋸齒偏移（像素單位）
   *  - weight   : 高斯重建濾波權重（σ = 0.5px，已正規化加總為 1）
   *  - timeOff  : 質數置換後的 180° 快門時間偏移（範圍 [-0.25, +0.25] * frameDt）
   *  - lensX, lensY : 黃金角圓盤薄透鏡光圈採樣（[-1, 1] 單位圓）
   */
  function buildSubframeSchedule(spp) {
    const n = Math.max(1, Math.round(spp));
    if (n === 1) {
      return [{ k: 0, aaX: 0, aaY: 0, weight: 1, timeOff: 0, lensX: 0, lensY: 0 }];
    }
    const permMul = (n % 5 === 0) ? 7 : 5;
    const raw = [];
    let wSum = 0;
    for (let k = 0; k < n; k++) {
      const ox = 2 * halton(k + 1, 2) - 1; // [-1, 1] px
      const oy = 2 * halton(k + 1, 3) - 1;
      const w = Math.exp(-(ox * ox + oy * oy) / (2 * 0.5 * 0.5));
      wSum += w;

      const pk = (permMul * k + 1) % n;
      const timeOff = ((pk + 0.5) / n - 0.5) * 0.5; // 180° shutter (-0.25..+0.25 frame)

      const r = Math.sqrt((k + 0.5) / n);
      const th = 2.39996323 * k + 0.7;
      raw.push({
        k,
        aaX: ox,
        aaY: oy,
        weight: w,
        timeOff,
        lensX: r * Math.cos(th),
        lensY: r * Math.sin(th)
      });
    }
    for (const s of raw) s.weight /= wSum;
    return raw;
  }

  // ---- Shot Keyframe Evaluator ----
  function evalShotRaw(shot, prog) {
    const u = easeCurve(shot.ease || 'inout', prog);
    const keys = shot.keys;
    const P = keys.map((k) => k.pos);
    const D = keys.map((k) => vNorm(vSub(k.look, k.pos)));
    const LD = keys.map((k) => Math.log(Math.max(vLen(vSub(k.look, k.pos)), 0.05)));

    const pos = catmullRom3(P, u);
    const dir = vNorm(catmullRom3(D, u));
    const ld = Math.exp(lerpArray(LD, u));
    const look = vAdd(pos, vScale(dir, ld));

    const focal = lerpArray(keys.map((k) => k.focal ?? shot.focal ?? 42), u);
    const fstop = lerpArray(keys.map((k) => k.fstop ?? shot.fstop ?? 4.0), u);
    const roll = lerpArray(keys.map((k) => k.roll ?? shot.roll ?? 0), u);

    const hasFocus = keys.some((k) => k.focus !== undefined);
    const focusDist = hasFocus
      ? Math.exp(lerpArray(keys.map((k, idx) => Math.log(Math.max(0.05, k.focus ?? Math.exp(LD[idx])))), u))
      : ld;

    return { pos, look, dir, focal, fstop, focusDist, roll, near: shot.near || 0.08, far: shot.far || 120.0 };
  }

  /**
   * 評估單鏡攝影機狀態（支援可選的高斯時間平滑 shot.smooth，單位：進度比例，如 0.04）
   */
  function evalShot(shot, prog) {
    const sg = shot.smooth || 0;
    if (!sg) return evalShotRaw(shot, prog);

    const c = evalShotRaw(shot, prog);
    let px = 0, py = 0, pz = 0;
    let dx = 0, dy = 0, dz = 0;
    let ldSum = 0, focalSum = 0, focusSum = 0, fstopSum = 0, rollSum = 0, wSum = 0;

    const sampleMirrored = (pk) => {
      if (pk >= 0 && pk <= 1) return evalShotRaw(shot, pk);
      const edge = pk < 0 ? 0 : 1;
      const mir = clamp(pk < 0 ? -pk : 2 - pk, 0, 1);
      const a = evalShotRaw(shot, edge);
      const b = evalShotRaw(shot, mir);
      const la = Math.max(vLen(vSub(a.look, a.pos)), 0.05);
      const lb = Math.max(vLen(vSub(b.look, b.pos)), 0.05);
      const posM = vSub(vScale(a.pos, 2), b.pos);
      const dirM = vNorm(vSub(vScale(a.dir, 2), b.dir));
      const lM = Math.exp(2 * Math.log(la) - Math.log(lb));
      return {
        pos: posM,
        dir: dirM,
        look: vAdd(posM, vScale(dirM, lM)),
        focal: 2 * a.focal - b.focal,
        fstop: 2 * a.fstop - b.fstop,
        focusDist: Math.exp(2 * Math.log(a.focusDist) - Math.log(b.focusDist)),
        roll: 2 * a.roll - b.roll
      };
    };

    for (let k = -6; k <= 6; k++) {
      const z = (k / 6) * 2.5;
      const w = Math.exp(-0.5 * z * z);
      const ck = sampleMirrored(prog + z * sg);
      const l = Math.max(vLen(vSub(ck.look, ck.pos)), 0.05);
      px += ck.pos[0] * w; py += ck.pos[1] * w; pz += ck.pos[2] * w;
      dx += ck.dir[0] * w; dy += ck.dir[1] * w; dz += ck.dir[2] * w;
      ldSum += Math.log(l) * w;
      focalSum += ck.focal * w;
      fstopSum += ck.fstop * w;
      focusSum += Math.log(Math.max(0.05, ck.focusDist)) * w;
      rollSum += ck.roll * w;
      wSum += w;
    }

    const pos = [px / wSum, py / wSum, pz / wSum];
    const dir = vNorm([dx, dy, dz]);
    const ld = Math.exp(ldSum / wSum);
    return {
      ...c,
      pos,
      dir,
      look: vAdd(pos, vScale(dir, ld)),
      focal: focalSum / wSum,
      fstop: fstopSum / wSum,
      focusDist: Math.exp(focusSum / wSum),
      roll: rollSum / wSum
    };
  }

  /**
   * 建構單一子幀的 View / Proj / MVP 矩陣（整合 Halton 次像素 AA 與薄透鏡光圈景深位移）
   */
  function buildCameraMatrices(camState, width, height, subSample, apertureScale = 0.0) {
    const aspect = width / height;
    const fovY = focalMmToFovYRad(camState.focal, 36, aspect);
    const jitterX = subSample ? (subSample.aaX * 2.0) / width : 0;
    const jitterY = subSample ? (subSample.aaY * 2.0) / height : 0;
    const proj = mat4Perspective(fovY, aspect, camState.near, camState.far, jitterX, jitterY);

    let eye = camState.pos;
    let target = camState.look;

    // 離線多子幀模式（spp > 1）啟用物理薄透鏡景深位移：焦平面固定不動，前後景自然產生光學散景
    if (subSample && apertureScale > 1e-5 && (subSample.lensX !== 0 || subSample.lensY !== 0)) {
      const fwd = vNorm(vSub(camState.look, camState.pos));
      const right = vNorm(vCross(fwd, [0, 1, 0]));
      const up = vCross(right, fwd);
      const radius = apertureScale * (camState.focal / 40.0) / Math.max(1.2, camState.fstop);
      const offset = vAdd(vScale(right, subSample.lensX * radius), vScale(up, subSample.lensY * radius));
      eye = vAdd(camState.pos, offset);
      target = vAdd(camState.pos, vScale(fwd, camState.focusDist));
    }

    const view = mat4LookAt(eye, target, [0, 1, 0], camState.roll || 0);
    const mvp = mat4Mul(proj, view);
    return { view, proj, mvp, eye, fovY };
  }

  /**
   * CPU 端運鏡平順度體檢（對齊 golden-temple/tools/camcheck.mjs）
   */
  function analyzeShotMotion(shot, durationSec = 8.0, fps = 30) {
    const n = Math.max(4, Math.round(durationSec * fps));
    const dt = durationSec / n;
    const P = [], D = [], F = [];
    for (let f = 0; f <= n; f++) {
      const c = evalShot(shot, f / n);
      P.push(c.pos);
      D.push(vNorm(vSub(c.look, c.pos)));
      F.push(c.focal);
    }
    const v = [], w = [];
    for (let f = 1; f <= n; f++) {
      v.push(vLen(vSub(P[f], P[f - 1])) / dt);
      w.push((Math.acos(clamp(vDot(D[f], D[f - 1]), -1, 1)) / dt) * (180 / Math.PI));
    }
    let maxAccel = 0, maxAccelAt = 0, maxTurnAccel = 0, maxTurnAccelAt = 0;
    for (let f = 1; f < v.length; f++) {
      const a = Math.abs(v[f] - v[f - 1]) / dt;
      if (a > maxAccel) { maxAccel = a; maxAccelAt = f * dt; }
      const aw = Math.abs(w[f] - w[f - 1]) / dt;
      if (aw > maxTurnAccel) { maxTurnAccel = aw; maxTurnAccelAt = f * dt; }
    }
    return {
      maxSpeed: Number(Math.max(...v).toFixed(3)),
      maxTurnDegPerSec: Number(Math.max(...w).toFixed(2)),
      maxAccel: Number(maxAccel.toFixed(3)),
      maxAccelAtSec: Number(maxAccelAt.toFixed(2)),
      maxTurnAccel: Number(maxTurnAccel.toFixed(2)),
      maxTurnAccelAtSec: Number(maxTurnAccelAt.toFixed(2)),
      focalRange: [Number(F[0].toFixed(1)), Number(F[n].toFixed(1))]
    };
  }

  const api = {
    evalShot,
    buildSubframeSchedule,
    buildCameraMatrices,
    analyzeShotMotion,
    focalMmToFovYRad,
    mat4Perspective,
    mat4LookAt,
    mat4Mul,
    easeCurve
  };

  root.CinematicCamera = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
