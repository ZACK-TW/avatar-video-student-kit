/**
 * motion-physics.js
 * 零依賴確定性物理緩動、彈簧、拍二異步節奏與運鏡連續性檢核庫（Browser Global + CommonJS）
 *
 * 靈感源自 xikhar/papercraft (MIT) 的 paper-motion.js，並對齊 programmatic-video-studio
 * 100% 確定性任意跳幀契約（無 Math.random()、無 Date.now() / performance.now()）：
 *   - smootherstep(e0, e1, x)
 *   - springAt(t, opts)         : 解析解阻尼彈簧（100% 無狀態任意 Seek，與順播完全一致）
 *   - flapSpringAt(t, opts)     : 紙卡／標題單次克制過衝彈簧（約 ~1s 穩定落定）
 *   - Spring / FlapSpring       : 固定步長步進版彈簧（含 reset 與確定性重演）
 *   - glideSchedule(opts)       : 起止留白＋中段停頓的電影推軌曲線
 *   - steppedFrame(frame, fps, targetFps) : 拍二（12fps）vs 拍一（30fps）異步幀率工具
 *   - polarCameraPos(opts)      : 球座標柔和有機運鏡位置
 *   - windSway(t, x, z, opts)   : 確定性有機微風呼吸擺動
 *   - checkContinuity(evalFn, opts) : 自動檢核運鏡／物件瞬移與循環接縫（支援白名單 cuts）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MotionPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(x, lo, hi) {
    return x < lo ? lo : x > hi ? hi : x;
  }

  function smootherstep(e0, e1, x) {
    if (e1 === e0) return x >= e1 ? 1 : 0;
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  /**
   * 拍二（12fps）vs 拍一（30fps）異步幀率量化器。
   * 回傳量化後的時間秒數與整數步進索引，讓手繪／紙雕主體具手作感同時鏡頭維持流暢。
   */
  function steppedFrame(frame, fps = 30, targetFps = 12) {
    const t = Math.max(0, frame) / Math.max(1, fps);
    const step = Math.floor(t * Math.max(1, targetFps) + 1e-9);
    return {
      step,
      time: step / Math.max(1, targetFps),
      rawTime: t,
    };
  }

  /**
   * 解析解阻尼諧振子彈簧（100% 無狀態，支援任意 Seek 跳幀）。
   * 預設為輕微克制過衝（dampingRatio ≈ 0.72），適合人文編輯排版與紙卡翻起。
   */
  function springAt(t, opts = {}) {
    const {
      from = 0,
      to = 1,
      stiffness = 140,
      damping = 17,
      mass = 1,
      velocity = 0,
      delay = 0,
    } = opts;

    const dt = t - delay;
    if (dt <= 0) return from;

    const x0 = from - to;
    const v0 = velocity;
    const m = Math.max(1e-6, mass);
    const k = Math.max(1e-6, stiffness);
    const c = Math.max(0, damping);

    const w0 = Math.sqrt(k / m);
    const zeta = c / (2 * Math.sqrt(k * m));

    let disp;
    if (zeta < 1 - 1e-6) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      const decay = Math.exp(-zeta * w0 * dt);
      const A = x0;
      const B = (v0 + zeta * w0 * x0) / wd;
      disp = decay * (A * Math.cos(wd * dt) + B * Math.sin(wd * dt));
    } else if (Math.abs(zeta - 1) <= 1e-6) {
      const decay = Math.exp(-w0 * dt);
      disp = decay * (x0 + (v0 + w0 * x0) * dt);
    } else {
      const s = w0 * Math.sqrt(zeta * zeta - 1);
      const r1 = -zeta * w0 + s;
      const r2 = -zeta * w0 - s;
      const c1 = (v0 - r2 * x0) / (r1 - r2);
      const c2 = x0 - c1;
      disp = c1 * Math.exp(r1 * dt) + c2 * Math.exp(r2 * dt);
    }

    if (Math.abs(disp) < 1e-5 && dt > 0.5) return to;
    return to + disp;
  }

  /**
   * 紙卡翻起／標題進場專用彈簧：單次柔和過衝（約 5–8%），在 ~0.9–1.1s 內平穩落定。
   */
  function flapSpringAt(t, opts = {}) {
    const {
      from = 0,
      to = 1,
      delay = 0,
      size = 0.5, // 0=小卡俐落, 1=大件沉穩
    } = opts;
    const s = clamp(size, 0, 1);
    const stiffness = 175 - s * 75; // 175..100
    const mass = 1.0 + s * 0.35;
    const zeta = 0.64 + s * 0.08; // 單次克制過衝
    const damping = 2 * zeta * Math.sqrt(stiffness * mass);
    return springAt(t, { from, to, delay, stiffness, damping, mass });
  }

  class Spring {
    constructor(opts = {}) {
      this.stiffness = opts.stiffness ?? 140;
      this.damping = opts.damping ?? 17;
      this.mass = opts.mass ?? 1;
      this.value = opts.value ?? 0;
      this.target = opts.target ?? this.value;
      this.velocity = opts.velocity ?? 0;
      this.restEps = opts.restEps ?? 1e-4;
    }
    reset(value = 0, target = value) {
      this.value = value;
      this.target = target;
      this.velocity = 0;
    }
    step(dt) {
      const clamped = clamp(dt, 0, 0.05);
      if (clamped === 0) return this.value;
      const sub = clamped > 1 / 90 ? 2 : 1;
      const h = clamped / sub;
      for (let i = 0; i < sub; i++) {
        const force = -this.stiffness * (this.value - this.target) - this.damping * this.velocity;
        this.velocity += (force / this.mass) * h;
        this.value += this.velocity * h;
      }
      if (Math.abs(this.value - this.target) < this.restEps && Math.abs(this.velocity) < this.restEps) {
        this.value = this.target;
        this.velocity = 0;
      }
      return this.value;
    }
  }

  class FlapSpring extends Spring {
    constructor(opts = {}) {
      const s = clamp(opts.size ?? 0.5, 0, 1);
      const stiffness = opts.stiffness ?? (175 - s * 75);
      const mass = opts.mass ?? (1.0 + s * 0.35);
      const zeta = opts.zeta ?? (0.64 + s * 0.08);
      const damping = opts.damping ?? (2 * zeta * Math.sqrt(stiffness * mass));
      super({ stiffness, damping, mass, value: opts.value ?? 0, target: opts.target ?? 0 });
      this.latched = false;
    }
    trigger(target = 1) {
      this.target = target;
      this.latched = false;
    }
    step(dt) {
      if (this.latched) return this.value;
      super.step(dt);
      if (this.value === this.target && this.velocity === 0) this.latched = true;
      return this.value;
    }
  }

  /**
   * 電影運鏡推進時間表：起段靜止 → 緩啟動 → 均速推進（可選中段停頓 dips）→ 緩停 → 結尾靜止。
   * 回傳函式 progress(t) ∈ [0, 1]，100% 單調平滑且支援任意 Seek。
   */
  function glideSchedule(opts = {}) {
    const duration = Math.max(0.1, opts.duration ?? 10);
    const fps = Math.max(10, opts.fps ?? 60);
    const holdStart = Math.max(0, opts.holdStart ?? 0.8);
    const easeIn = Math.max(0.01, opts.easeIn ?? 1.6);
    const easeOut = Math.max(0.01, opts.easeOut ?? 1.6);
    const holdEnd = Math.max(0, opts.holdEnd ?? 1.0);
    const dips = Array.isArray(opts.dips) ? opts.dips : []; // [{ at: sec, width: sec, depth: 0..0.9 }]

    const n = Math.max(2, Math.round(duration * fps));
    const dt = duration / n;
    const cum = new Float64Array(n + 1);
    const activeEnd = Math.max(holdStart + 0.05, duration - holdEnd);

    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * dt;
      let speed = 1;
      if (t < holdStart || t > activeEnd) {
        speed = 0;
      } else {
        const up = smootherstep(holdStart, holdStart + easeIn, t);
        const dn = 1 - smootherstep(activeEnd - easeOut, activeEnd, t);
        speed = up * dn;
        for (let d = 0; d < dips.length; d++) {
          const dip = dips[d];
          const w = Math.max(0.05, dip.width ?? 1.2);
          const depth = clamp(dip.depth ?? 0.65, 0, 0.95);
          const dist = Math.abs(t - dip.at);
          if (dist < w) {
            const k = Math.cos((dist / w) * Math.PI * 0.5);
            speed *= 1 - depth * k * k;
          }
        }
      }
      cum[i + 1] = cum[i] + speed * dt;
    }

    const total = cum[n] || 1;
    for (let i = 0; i <= n; i++) cum[i] /= total;

    return function progressAt(t) {
      if (t <= 0) return 0;
      if (t >= duration) return 1;
      const f = (t / duration) * n;
      const i0 = Math.min(n - 1, Math.floor(f));
      const frac = f - i0;
      return cum[i0] + (cum[i0 + 1] - cum[i0]) * frac;
    };
  }

  /**
   * 柔和球座標運鏡位置（可搭配微小確定性有機呼吸漂移）。
   */
  function polarCameraPos(opts = {}) {
    const target = opts.target || [0, 0, 0];
    const azim = opts.azim ?? 0;
    const pitchRad = ((opts.pitchDeg ?? 28) * Math.PI) / 180;
    const dist = opts.dist ?? 12;
    const t = opts.time ?? 0;
    const drift = opts.drift ?? 0;

    const dAz = drift ? Math.sin(t * 0.41) * 0.025 * drift : 0;
    const dEl = drift ? Math.cos(t * 0.33 + 1.1) * 0.015 * drift : 0;
    const a = azim + dAz;
    const p = clamp(pitchRad + dEl, -Math.PI * 0.48, Math.PI * 0.48);

    const cp = Math.cos(p);
    return [
      target[0] + Math.sin(a) * cp * dist,
      target[1] + Math.sin(p) * dist,
      target[2] + Math.cos(a) * cp * dist,
    ];
  }

  /**
   * 確定性微風有機呼吸擺動（回傳弧度偏移，適用於植物、吊掛紙卡、柔光粒子）。
   */
  function windSway(t, x = 0, z = 0, opts = {}) {
    const amp = opts.amp ?? 0.03;
    const hz = opts.hz ?? 0.45;
    const phase = opts.phase ?? 0;
    const dir = opts.dir ?? 0.52;
    const spatial = (x * Math.cos(dir) + z * Math.sin(dir)) * 0.35;
    const w = t * hz * Math.PI * 2 + phase + spatial;
    return amp * (0.68 * Math.sin(w) + 0.32 * Math.sin(w * 1.73 + 0.9));
  }

  /**
   * 運鏡／物件位置與角度連續性自動檢核（防瞬移、防循環接縫斷裂）。
   * evalFn(t) 應回傳 { pos?: [x,y,z], angle?: rad, dist?: num, pitch?: deg }
   */
  function checkContinuity(evalFn, opts = {}) {
    const duration = Math.max(0.1, opts.duration ?? 8);
    const fps = Math.max(1, opts.fps ?? 30);
    const cuts = (opts.cuts || []).map(Number);
    const loop = Boolean(opts.loop);
    const maxPosStep = opts.maxPosStep ?? null;
    const maxAngleStep = opts.maxAngleStep ?? null;

    const total = Math.max(2, Math.round(duration * fps));
    const dt = 1 / fps;
    const posSteps = [];
    const angleSteps = [];
    const violations = [];

    const isNearCut = (t) => cuts.some((c) => Math.abs(t - c) <= dt * 1.1);
    const vecDist = (a, b) => Math.hypot((a[0] || 0) - (b[0] || 0), (a[1] || 0) - (b[1] || 0), (a[2] || 0) - (b[2] || 0));
    const angleDiff = (a, b) => {
      let d = (a - b) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    const samples = [];
    for (let i = 0; i <= total; i++) {
      const t = Math.min(duration, i * dt);
      samples.push({ t, state: evalFn(t) || {} });
    }

    for (let i = 1; i < samples.length; i++) {
      const prev = samples[i - 1];
      const cur = samples[i];
      if (isNearCut(cur.t)) continue;
      if (prev.state.pos && cur.state.pos) {
        const dp = vecDist(prev.state.pos, cur.state.pos);
        posSteps.push({ t: cur.t, step: dp });
      }
      if (typeof prev.state.angle === 'number' && typeof cur.state.angle === 'number') {
        const da = angleDiff(prev.state.angle, cur.state.angle);
        angleSteps.push({ t: cur.t, step: da });
      }
    }

    const median = (arr) => {
      if (!arr.length) return 0;
      const s = arr.map((x) => x.step).sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)];
    };

    const posMed = median(posSteps);
    const angMed = median(angleSteps);
    const posThresh = maxPosStep ?? Math.max(0.25, posMed * 6);
    const angThresh = maxAngleStep ?? Math.max(0.18, angMed * 6);

    for (const p of posSteps) {
      if (p.step > posThresh) {
        violations.push({ type: 'pos-jump', t: Number(p.t.toFixed(3)), step: Number(p.step.toFixed(4)), limit: Number(posThresh.toFixed(4)) });
      }
    }
    for (const a of angleSteps) {
      if (a.step > angThresh) {
        violations.push({ type: 'angle-jump', t: Number(a.t.toFixed(3)), step: Number(a.step.toFixed(4)), limit: Number(angThresh.toFixed(4)) });
      }
    }

    if (loop && samples.length >= 2) {
      const first = samples[0].state;
      const last = samples[samples.length - 1].state;
      if (first.pos && last.pos) {
        const seam = vecDist(first.pos, last.pos);
        if (seam > posThresh) {
          violations.push({ type: 'loop-pos-seam', t: duration, step: Number(seam.toFixed(4)), limit: Number(posThresh.toFixed(4)) });
        }
      }
      if (typeof first.angle === 'number' && typeof last.angle === 'number') {
        const seamA = angleDiff(first.angle, last.angle);
        if (seamA > angThresh) {
          violations.push({ type: 'loop-angle-seam', t: duration, step: Number(seamA.toFixed(4)), limit: Number(angThresh.toFixed(4)) });
        }
      }
    }

    return {
      ok: violations.length === 0,
      samples: samples.length,
      maxPosStep: posSteps.length ? Number(Math.max(...posSteps.map((x) => x.step)).toFixed(4)) : 0,
      maxAngleStep: angleSteps.length ? Number(Math.max(...angleSteps.map((x) => x.step)).toFixed(4)) : 0,
      violations,
    };
  }

  function runSelfCheck() {
    const s0 = flapSpringAt(0, { from: 0, to: 1 });
    const sMid = flapSpringAt(0.35, { from: 0, to: 1 });
    const sEnd = flapSpringAt(2.0, { from: 0, to: 1 });
    const g = glideSchedule({ duration: 6, holdStart: 0.5, holdEnd: 0.5, dips: [{ at: 3, width: 0.8, depth: 0.6 }] });
    const cont = checkContinuity((t) => ({ pos: [g(t) * 10, 0, 0], angle: g(t) * 0.5 }), { duration: 6, fps: 30 });
    if (s0 !== 0 || Math.abs(sEnd - 1) > 1e-3 || !cont.ok) {
      throw new Error(`MotionPhysics self-check failed: s0=${s0}, sEnd=${sEnd}, ok=${cont.ok}`);
    }
    return { sMid: Number(sMid.toFixed(4)), glideMid: Number(g(3).toFixed(4)), ok: true };
  }

  return {
    clamp,
    smootherstep,
    steppedFrame,
    springAt,
    flapSpringAt,
    Spring,
    FlapSpring,
    glideSchedule,
    polarCameraPos,
    windSway,
    checkContinuity,
    runSelfCheck,
  };
});
