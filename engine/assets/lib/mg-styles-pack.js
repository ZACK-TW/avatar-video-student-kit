/**
 * mg-styles-pack.js (v6.1 — 全套 15 種零依賴 2D MG 視覺風格引擎)
 * 靈感與風格路線完整移植自 Vincentwei1021/mg-styles-15（MIT License），
 * 以本製程原生 Canvas2D + window.renderFrame(frame) 確定性契約建構（零 Remotion / 零外部依賴）：
 *
 *  01. flat-vector   — 扁平向量幾何彈跳（Squash & Stretch）
 *  02. line-art      — 一筆畫極簡線條連續形變
 *  03. isometric     — 等軸 2.5D 幾何城市生長
 *  04. clay-3d-soft  — 柔和 3D 黏土與球體光影質感
 *  05. cel-boil      — 逐幀手繪沸騰線（12fps 拍二抖動＋紙齒＋墨塵）
 *  06. collage       — 編輯拼貼剪報停格（7.5fps＋撕紙邊緣）
 *  07. liquid-2d     — 2D 扁平液滴粘稠分裂與匯聚
 *  08. morph-pure    — 一形萬象純向量拓撲無縫形變
 *  09. bauhaus       — 幾何構成與包豪斯網格
 *  10. synthwave     — 80s Synthwave / VHS 復古霓虹透視日落
 *  11. aurora-glass  — 彌散漸層與玻璃擬態（Aurora Glassmorphism）
 *  12. hanazi-9x16   — 綜藝多層描邊彈跳花字
 *  13. paperclip     — 粗描邊貼紙人科普 MG（108 課綱／科普）
 *  14. pixel         — 8-bit / 16-bit 像素冒險與 CRT 掃描線
 *  15. cyber-hud     — 賽博朋克戰術 HUD / FUI 雷達鎖定
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGStylesPack = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function outCubic(t) { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); }
  function outBack(t) { const u = clamp(t, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); }
  function inOutCubic(t) { const u = clamp(t, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }

  function mulberry32(seed) {
    let a = (seed | 0) || 101;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function drawBoilPoly(ctx, pts, closed, rng, amp = 2.6) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const nx = p[0] + (rng() - 0.5) * amp * 2;
      const ny = p[1] + (rng() - 0.5) * amp * 2;
      if (i === 0) ctx.moveTo(nx, ny);
      else ctx.lineTo(nx, ny);
    }
    if (closed) ctx.closePath();
  }

  class MGStylesPack {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.width = opts.width || canvas.width || 1280;
      this.height = opts.height || canvas.height || 720;
      this.seed = opts.seed ?? 7;
      this.mode = opts.mode || 'cel-boil';
      this.title = opts.title || '手作溫度';
      this.subtitle = opts.subtitle || 'PROGRAMMATIC MG STYLES · V6.1';
      this.alphaBg = Boolean(opts.alphaBg);
    }

    setMode(mode) {
      // Backward compatibility for v6.0 merged IDs
      if (mode === 'morph-bauhaus') this.mode = 'bauhaus';
      else if (mode === 'hanazi-hud') this.mode = 'cyber-hud';
      else this.mode = mode;
    }

    setText(title, subtitle) {
      if (title) this.title = title;
      if (subtitle !== undefined) this.subtitle = subtitle;
    }

    renderFrame(frame, totalFrames = 180, fps = 30) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const f = Math.max(0, Math.round(frame));
      const t = clamp(f / Math.max(1, totalFrames - 1), 0, 1);
      ctx.clearRect(0, 0, w, h);

      const fn = this['_render_' + this.mode.replace(/-/g, '_')];
      if (typeof fn === 'function') fn.call(this, ctx, w, h, f, t, fps);
      else this._render_cel_boil(ctx, w, h, f, t, fps);
    }

    // 01. flat-vector: 扁平向量幾何彈跳 (Squash & Stretch)
    _render_flat_vector(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#fff5e4'; ctx.fillRect(0, 0, w, h); }
      const bounce = Math.abs(Math.sin(t * Math.PI * 3));
      const squash = 1 + (1 - bounce) * 0.24;
      const stretch = 1 / squash;
      const cx = lerp(w * 0.18, w * 0.5, outCubic(clamp(t * 1.4, 0, 1)));
      const groundY = h * 0.68;
      const ballY = groundY - 68 * stretch - bounce * 220;
      ctx.save();
      // Ground shadow
      ctx.fillStyle = 'rgba(20, 24, 34, 0.16)';
      ctx.beginPath(); ctx.ellipse(cx, groundY + 10, 74 * (1 - bounce * 0.35), 14, 0, 0, Math.PI * 2); ctx.fill();
      // Accent burst rings on impact
      const burstP = (t * 3) % 1;
      if (burstP < 0.35) {
        ctx.strokeStyle = '#ff5c39'; ctx.lineWidth = 4;
        ctx.globalAlpha = 1 - burstP / 0.35;
        ctx.beginPath(); ctx.arc(cx, groundY, 40 + burstP * 220, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
      // Geometric shapes popping around
      const shapes = [
        { x: w * 0.78, y: h * 0.34, c: '#2563eb', r: 64, k: 'tri' },
        { x: w * 0.22, y: h * 0.3, c: '#10b981', r: 52, k: 'sq' },
        { x: w * 0.72, y: h * 0.66, c: '#f59e0b', r: 44, k: 'dot' },
      ];
      shapes.forEach((s, i) => {
        const sp = outBack(clamp((t * 2.4 - i * 0.18), 0, 1));
        ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(t * (i % 2 ? 2.4 : -2.0)); ctx.scale(sp, sp);
        ctx.fillStyle = s.c;
        if (s.k === 'sq') ctx.fillRect(-s.r, -s.r, s.r * 2, s.r * 2);
        else if (s.k === 'dot') { ctx.beginPath(); ctx.arc(0, 0, s.r, 0, Math.PI * 2); ctx.fill(); }
        else { ctx.beginPath(); ctx.moveTo(0, -s.r); ctx.lineTo(s.r, s.r); ctx.lineTo(-s.r, s.r); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      });
      // Main bouncy dot
      ctx.save(); ctx.translate(cx, ballY); ctx.scale(squash, stretch);
      ctx.fillStyle = '#ff5c39';
      ctx.beginPath(); ctx.arc(0, 0, 68, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#14171f'; ctx.font = '900 54px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, w * 0.5, h * 0.86);
      ctx.restore();
    }

    // 02. line-art: 一筆畫極簡線條連續形變
    _render_line_art(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#f8f5ee'; ctx.fillRect(0, 0, w, h); }
      const p = inOutCubic(t);
      const pts = 180;
      const drawCount = Math.max(2, Math.floor(pts * clamp(t * 1.45, 0.02, 1)));
      const cx = w * 0.5, cy = h * 0.45;
      ctx.save();
      ctx.strokeStyle = '#1b1d22'; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath();
      let tipX = cx, tipY = cy;
      for (let i = 0; i < drawCount; i++) {
        const u = i / (pts - 1), a = u * Math.PI * 6;
        const xA = cx + Math.sin(a * 0.5) * 272, yA = cy + Math.sin(a) * 140;
        const rad = 165 * (0.65 + 0.55 * Math.cos(a * 1.5));
        const xB = cx + Math.cos(a * 0.66) * rad, yB = cy + Math.sin(a * 0.66) * rad;
        tipX = lerp(xA, xB, p); tipY = lerp(yA, yB, p);
        if (i === 0) ctx.moveTo(tipX, tipY); else ctx.lineTo(tipX, tipY);
      }
      ctx.stroke();
      ctx.fillStyle = '#b02e22'; ctx.beginPath(); ctx.arc(tipX, tipY, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#1b1d22'; ctx.font = '700 46px "Noto Serif TC", serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, cx, h * 0.83);
      ctx.restore();
    }

    // 03. isometric: 等軸 2.5D 幾何生長
    _render_isometric(ctx, w, h, f, t) {
      if (!this.alphaBg) {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#eef3f7'); g.addColorStop(1, '#dce5ee');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      const ox = w * 0.5, oy = h * 0.58, tile = 54;
      const iso = (gx, gy, gz) => [ox + (gx - gy) * tile * 0.866, oy + (gx + gy) * tile * 0.5 - gz * tile * 0.85];
      const drawCube = (gx, gy, hu, cols) => {
        if (hu <= 0.01) return;
        const faces = [
          [[iso(gx, gy + 1, hu), iso(gx + 1, gy + 1, hu), iso(gx + 1, gy + 1, 0), iso(gx, gy + 1, 0)], cols[1]],
          [[iso(gx + 1, gy, hu), iso(gx + 1, gy + 1, hu), iso(gx + 1, gy + 1, 0), iso(gx + 1, gy, 0)], cols[2]],
          [[iso(gx, gy, hu), iso(gx + 1, gy, hu), iso(gx + 1, gy + 1, hu), iso(gx, gy + 1, hu)], cols[0]],
        ];
        faces.forEach(([pts, col]) => {
          ctx.fillStyle = col; ctx.beginPath();
          pts.forEach((pt, idx) => (idx ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1])));
          ctx.closePath(); ctx.fill();
          ctx.strokeStyle = 'rgba(20,30,45,0.22)'; ctx.lineWidth = 1.2; ctx.stroke();
        });
      };
      const rng = mulberry32(this.seed * 19);
      const blocks = [];
      for (let gx = -3; gx <= 2; gx++) for (let gy = -3; gy <= 2; gy++) {
        const dist = Math.hypot(gx + 0.5, gy + 0.5);
        blocks.push({ gx, gy, maxH: clamp(3.4 - dist * 0.65 + rng() * 1.1, 0.4, 3.8), delay: dist * 0.11, isAccent: gx === 0 && gy === 0 });
      }
      blocks.sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy));
      blocks.forEach((b) => drawCube(b.gx, b.gy, b.maxH * outBack(clamp(t * 1.75 - b.delay, 0, 1)), b.isAccent ? ['#e65c45', '#b02e22', '#8f2218'] : ['#faf7f0', '#c7d3e0', '#9ab0c7']));
      ctx.fillStyle = '#1b2638'; ctx.font = '800 44px "Noto Sans TC", sans-serif'; ctx.fillText(this.title, 56, 86);
    }

    // 04. clay-3d-soft: 柔和 C4D / Blender 黏土球體與柔影質感
    _render_clay_3d_soft(ctx, w, h, f, t) {
      if (!this.alphaBg) {
        const bg = ctx.createLinearGradient(0, 0, 0, h);
        bg.addColorStop(0, '#f7ece6'); bg.addColorStop(1, '#e8d9d2');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      }
      const spheres = [
        { x: 0.34, y: 0.46, r: 108, c1: '#ffd6cc', c2: '#e28b78', c3: '#a65041', ph: 0 },
        { x: 0.52, y: 0.42, r: 132, c1: '#e6f0ff', c2: '#89aee0', c3: '#4a6b9c', ph: 1.2 },
        { x: 0.68, y: 0.50, r: 96, c1: '#fff4cc', c2: '#e6be6c', c3: '#9e7830', ph: 2.3 },
      ];
      spheres.forEach((s, i) => {
        const p = outBack(clamp(t * 2.1 - i * 0.16, 0, 1));
        const cx = w * s.x, cy = h * s.y + Math.sin(t * Math.PI * 2 + s.ph) * 18;
        const r = s.r * p;
        if (r <= 2) return;
        ctx.save();
        // Soft floor contact shadow
        ctx.fillStyle = 'rgba(84, 58, 52, 0.14)';
        ctx.beginPath(); ctx.ellipse(cx, h * 0.72, r * 0.85, r * 0.18, 0, 0, Math.PI * 2); ctx.fill();
        // Clay shaded sphere with rim light
        const grad = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.34, r * 0.08, cx, cy, r);
        grad.addColorStop(0, s.c1); grad.addColorStop(0.62, s.c2); grad.addColorStop(1, s.c3);
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      });
      ctx.fillStyle = '#3c302c'; ctx.font = '800 48px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, w * 0.5, h * 0.86);
    }

    // 05. cel-boil: 逐幀手繪沸騰線 (12fps 拍二)
    _render_cel_boil(ctx, w, h, f, t, fps) {
      const step2 = Math.floor(f / Math.max(1, Math.round(fps / 12)));
      const rng = mulberry32(this.seed * 97 + step2 * 31);
      if (!this.alphaBg) { ctx.fillStyle = '#f4eee1'; ctx.fillRect(0, 0, w, h); }
      ctx.save();
      ctx.fillStyle = 'rgba(34, 30, 26, 0.06)';
      for (let i = 0; i < 140; i++) ctx.fillRect(rng() * w, rng() * h, 1 + rng() * 2.2, 1 + rng() * 2.2);
      const m = 48, framePts = [];
      for (let i = 0; i <= 10; i++) framePts.push([lerp(m, w - m, i / 10), m]);
      for (let i = 1; i <= 6; i++) framePts.push([w - m, lerp(m, h - m, i / 6)]);
      for (let i = 1; i <= 10; i++) framePts.push([lerp(w - m, m, i / 10), h - m]);
      for (let i = 1; i < 6; i++) framePts.push([m, lerp(h - m, m, i / 6)]);
      ctx.strokeStyle = '#201e1c'; ctx.lineWidth = 3; drawBoilPoly(ctx, framePts, true, rng, 2.2); ctx.stroke();
      const p = outCubic(clamp(t * 2.2, 0, 1)), cx = w * 0.5, cy = h * 0.44, r = lerp(24, 156, p);
      const circlePts = Array.from({ length: 36 }, (_, i) => { const a = (i / 36) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
      ctx.fillStyle = '#b93829'; drawBoilPoly(ctx, circlePts, true, rng, 3.2); ctx.fill();
      ctx.strokeStyle = '#1e1c1a'; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.fillStyle = '#1c1b19'; ctx.font = '800 66px "Noto Serif TC", serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, cx + (rng() - 0.5) * 2.2, h * 0.78 + (rng() - 0.5) * 2.2);
      ctx.restore();
    }

    // 06. collage: 編輯拼貼剪報停格
    _render_collage(ctx, w, h, f, t) {
      const step = Math.floor(f / 4);
      const rng = mulberry32(this.seed * 53 + step * 17);
      if (!this.alphaBg) { ctx.fillStyle = '#ebe3d2'; ctx.fillRect(0, 0, w, h); }
      const strips = [
        { x: 90, y: 110, w: 500, h: 480, bg: '#f7f3e8', rot: -0.04 },
        { x: 540, y: 150, w: 620, h: 420, bg: '#22262e', rot: 0.03 },
      ];
      strips.forEach((s, idx) => {
        const p = outCubic(clamp(t * 2.4 - idx * 0.2, 0, 1));
        ctx.save();
        ctx.translate(s.x + s.w * 0.5, s.y + s.h * 0.5 + (1 - p) * 90);
        ctx.rotate(s.rot + (rng() - 0.5) * 0.014);
        ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8;
        ctx.fillStyle = s.bg; ctx.fillRect(-s.w * 0.5, -s.h * 0.5, s.w, s.h);
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = idx === 0 ? 'rgba(30,30,30,0.12)' : 'rgba(245,240,228,0.14)';
        for (let r = 0; r < 14; r++) ctx.fillRect(-s.w * 0.5 + 28, -s.h * 0.5 + 42 + r * 28, s.w - 56 - (r % 3) * 40, 12);
        ctx.restore();
      });
      const hp = outCubic(clamp((t - 0.15) * 2.5, 0, 1));
      ctx.save(); ctx.translate(w * 0.5, h * 0.52); ctx.rotate(-0.025); ctx.scale(hp, hp);
      ctx.fillStyle = '#c23626'; ctx.fillRect(-340, -64, 680, 128);
      ctx.fillStyle = '#faf6ec'; ctx.font = '900 62px "Noto Serif TC", serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, 0, 22);
      ctx.restore();
    }

    // 07. liquid-2d: 2D 扁平液滴粘稠分裂與匯聚
    _render_liquid_2d(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#0e131b'; ctx.fillRect(0, 0, w, h); }
      const cx = w * 0.5, cy = h * 0.48;
      const spread = Math.sin(t * Math.PI) * 220;
      const drops = [
        { x: cx, y: cy, r: 105 - spread * 0.12 },
        { x: cx - spread, y: cy - Math.sin(t * Math.PI * 2) * 40, r: 72 },
        { x: cx + spread, y: cy + Math.sin(t * Math.PI * 2) * 40, r: 72 },
        { x: cx, y: cy - spread * 0.55, r: 54 },
      ];
      ctx.save();
      // Draw viscous bridges between center & orbiting drops
      ctx.fillStyle = '#2dd4bf';
      drops.forEach((d, idx) => {
        if (idx > 0 && Math.hypot(d.x - cx, d.y - cy) < 230) {
          const mx = (d.x + cx) * 0.5, my = (d.y + cy) * 0.5;
          const neck = Math.max(8, 52 - Math.hypot(d.x - cx, d.y - cy) * 0.19);
          ctx.beginPath(); ctx.arc(mx, my, neck, 0, Math.PI * 2); ctx.fill();
        }
        ctx.beginPath(); ctx.arc(d.x, d.y, Math.max(12, d.r), 0, Math.PI * 2); ctx.fill();
        // Glossy flat liquid highlight crescent
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath(); ctx.arc(d.x - d.r * 0.28, d.y - d.r * 0.28, d.r * 0.18, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#2dd4bf';
      });
      ctx.fillStyle = '#f0fdfa'; ctx.font = '800 50px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, cx, h * 0.85);
      ctx.restore();
    }

    // 08. morph-pure: 一形萬象純向量拓撲無縫形變（圓 -> 菱 -> 星 -> 圓角方）
    _render_morph_pure(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#121318'; ctx.fillRect(0, 0, w, h); }
      const cx = w * 0.5, cy = h * 0.45, R = 170, N = 72;
      const stage = t * 3;
      const idx = Math.min(2, Math.floor(stage));
      const lp = inOutCubic(stage - idx);
      const shapeRadius = (a, kind) => {
        if (kind === 0) return R; // circle
        if (kind === 1) return R * (0.72 + 0.36 * Math.abs(Math.cos(a * 2))); // diamond-petal
        if (kind === 2) return R * (0.58 + 0.48 * Math.pow(Math.cos(a * 2.5), 2)); // 5-point star
        return R / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) * 0.78; // square
      };
      ctx.save();
      ctx.fillStyle = '#f97316';
      ctx.strokeStyle = '#fff7ed';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2 + t * 0.6;
        const r = lerp(shapeRadius(a, idx), shapeRadius(a, idx + 1), lp);
        const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#faf7f0'; ctx.font = '800 48px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, cx, h * 0.84);
      ctx.restore();
    }

    // 09. bauhaus: 幾何構成與包豪斯網格
    _render_bauhaus(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#f2ece0'; ctx.fillRect(0, 0, w, h); }
      const p = inOutCubic(t);
      ctx.save();
      ctx.strokeStyle = 'rgba(20,20,20,0.14)'; ctx.lineWidth = 1.5;
      for (let i = 1; i < 6; i++) { ctx.beginPath(); ctx.moveTo((w * i) / 6, 0); ctx.lineTo((w * i) / 6, h); ctx.stroke(); }
      for (let j = 1; j < 4; j++) { ctx.beginPath(); ctx.moveTo(0, (h * j) / 4); ctx.lineTo(w, (h * j) / 4); ctx.stroke(); }
      const cx = w * 0.5, cy = h * 0.5;
      ctx.fillStyle = '#d13426'; ctx.beginPath(); ctx.arc(lerp(w * 0.28, w * 0.42, p), cy, lerp(90, 148, p), 0, Math.PI * 2); ctx.fill();
      ctx.save(); ctx.translate(lerp(w * 0.72, w * 0.62, p), cy); ctx.rotate(p * Math.PI * 0.5);
      ctx.fillStyle = '#224b9c'; ctx.fillRect(-110, -110, 220, 220); ctx.restore();
      ctx.fillStyle = '#efb920'; ctx.beginPath();
      const tx = lerp(cx, w * 0.52, p);
      ctx.moveTo(tx, cy - 165); ctx.lineTo(tx + 150, cy + 125); ctx.lineTo(tx - 150, cy + 125); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#141518'; ctx.fillRect(w * 0.08, h * 0.78, w * 0.84 * outCubic(t), 12);
      ctx.font = '900 54px sans-serif'; ctx.fillText(this.title, w * 0.08, h * 0.75);
      ctx.restore();
    }

    // 10. synthwave: 80s Synthwave / VHS 復古霓虹
    _render_synthwave(ctx, w, h, f, t) {
      const horiz = h * 0.54;
      if (!this.alphaBg) {
        const sky = ctx.createLinearGradient(0, 0, 0, horiz);
        sky.addColorStop(0, '#0d0424'); sky.addColorStop(0.6, '#3b0764'); sky.addColorStop(1, '#db2777');
        ctx.fillStyle = sky; ctx.fillRect(0, 0, w, horiz);
        ctx.fillStyle = '#120524'; ctx.fillRect(0, horiz, w, h - horiz);
      }
      ctx.save();
      // Striped retro sunset disc
      const sunR = 148, sx = w * 0.5, sy = horiz - 24;
      const sg = ctx.createLinearGradient(sx, sy - sunR, sx, sy + sunR);
      sg.addColorStop(0, '#fef08a'); sg.addColorStop(0.5, '#fb923c'); sg.addColorStop(1, '#ec4899');
      ctx.save(); ctx.beginPath(); ctx.arc(sx, sy, sunR, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = sg; ctx.fillRect(sx - sunR, sy - sunR, sunR * 2, sunR * 2);
      ctx.fillStyle = '#240747';
      for (let i = 0; i < 6; i++) ctx.fillRect(sx - sunR, sy + 18 + i * 22, sunR * 2, 4 + i * 1.6);
      ctx.restore();
      // Perspective moving neon grid
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
      for (let i = -10; i <= 10; i++) {
        ctx.beginPath(); ctx.moveTo(w * 0.5 + i * 36, horiz); ctx.lineTo(w * 0.5 + i * 210, h); ctx.stroke();
      }
      for (let j = 0; j < 10; j++) {
        const z = ((j / 10 + t * 1.4) % 1);
        const yy = horiz + Math.pow(z, 2.2) * (h - horiz);
        ctx.globalAlpha = 0.25 + z * 0.75;
        ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(w, yy); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // Chrome / chromatic offset title
      ctx.textAlign = 'center'; ctx.font = '900 66px sans-serif';
      ctx.fillStyle = 'rgba(56,189,248,0.75)'; ctx.fillText(this.title, w * 0.5 - 3, h * 0.84);
      ctx.fillStyle = 'rgba(244,63,94,0.75)'; ctx.fillText(this.title, w * 0.5 + 3, h * 0.84);
      ctx.fillStyle = '#ffffff'; ctx.fillText(this.title, w * 0.5, h * 0.84);
      ctx.restore();
    }

    // 11. aurora-glass: 彌散漸層與玻璃擬態
    _render_aurora_glass(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#090d1a'; ctx.fillRect(0, 0, w, h); }
      const blobs = [
        [w * (0.3 + 0.14 * Math.sin(t * 2.4)), h * 0.36, 320, '#38bdf8'],
        [w * (0.7 - 0.14 * Math.cos(t * 2.1)), h * 0.44, 340, '#a855f7'],
        [w * 0.5, h * (0.72 + 0.08 * Math.sin(t * 1.8)), 300, '#34d399'],
      ];
      blobs.forEach(([x, y, r, c]) => {
        const g = ctx.createRadialGradient(x, y, 10, x, y, r);
        g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save(); ctx.globalAlpha = 0.52; ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      });
      // Frosted glass hero card
      const p = outCubic(clamp(t * 2.2, 0, 1));
      const cw = 700, ch = 260, cx = (w - cw) * 0.5, cy = (h - ch) * 0.5 + (1 - p) * 28;
      ctx.save();
      ctx.globalAlpha = p;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.strokeStyle = 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(cx, cy, cw, ch, 26); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = '700 54px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, w * 0.5, cy + 125);
      ctx.fillStyle = 'rgba(226,232,240,0.82)'; ctx.font = '400 20px sans-serif';
      ctx.fillText(this.subtitle, w * 0.5, cy + 180);
      ctx.restore();
    }

    // 12. hanazi-9x16: 綜藝多層描邊彈跳花字
    _render_hanazi_9x16(ctx, w, h, f, t) {
      if (!this.alphaBg) {
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, '#ffecd2'); g.addColorStop(1, '#fcb69f');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      const pop = outBack(clamp(t * 2.6, 0, 1));
      const wobble = Math.sin(t * Math.PI * 6) * 0.025;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(-0.04 + wobble);
      ctx.scale(pop, pop);
      // Comic radial burst rays behind text
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + t * 0.5;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, Math.max(w, h) * 0.45, a, a + 0.14); ctx.closePath(); ctx.fill();
      }
      ctx.textAlign = 'center'; ctx.font = '900 84px "Noto Sans TC", sans-serif'; ctx.lineJoin = 'round';
      ctx.lineWidth = 24; ctx.strokeStyle = '#181a1f'; ctx.strokeText(this.title, 0, 16);
      ctx.lineWidth = 13; ctx.strokeStyle = '#ffffff'; ctx.strokeText(this.title, 0, 16);
      ctx.fillStyle = '#ff4b3e'; ctx.fillText(this.title, 0, 16);
      ctx.restore();
    }

    // 13. paperclip: 粗描邊貼紙人科普 MG
    _render_paperclip(ctx, w, h, f, t) {
      if (!this.alphaBg) {
        ctx.fillStyle = '#fff9ec'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(40,50,70,0.12)';
        for (let y = 36; y < h; y += 36) for (let x = 36; x < w; x += 36) ctx.fillRect(x, y, 2.5, 2.5);
      }
      const colors = ['#ff6b4a', '#ffd147', '#39b58a', '#4f86f7'];
      const labels = ['觀察現象', '提出假設', '實驗驗證', '得出規律'];
      for (let i = 0; i < 4; i++) {
        const p = outBack(clamp(t * 2.6 - i * 0.24, 0, 1));
        if (p <= 0.01) continue;
        ctx.save();
        ctx.translate(w * (0.16 + i * 0.225), h * (0.48 + Math.sin(i * 1.4 + t * 5) * 0.025));
        ctx.rotate((i % 2 === 0 ? -0.05 : 0.05) * p);
        ctx.scale(p, p);
        ctx.fillStyle = '#181a1f'; ctx.beginPath(); ctx.roundRect(-94, -104, 198, 224, 24); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#181a1f'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.roundRect(-102, -112, 198, 224, 24); ctx.fill(); ctx.stroke();
        ctx.fillStyle = colors[i]; ctx.beginPath(); ctx.roundRect(-84, -92, 162, 128, 16); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#181a1f';
        ctx.beginPath(); ctx.arc(-28, -36, 8, 0, Math.PI * 2); ctx.arc(22, -36, 8, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(-3, -18, 16, 0.15 * Math.PI, 0.85 * Math.PI); ctx.lineWidth = 5; ctx.stroke();
        ctx.font = '800 22px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center'; ctx.fillText(labels[i], -3, 76);
        ctx.restore();
      }
      const hp = outBack(clamp(t * 3, 0, 1));
      ctx.save(); ctx.translate(w * 0.5, 92); ctx.scale(hp, hp);
      ctx.fillStyle = '#181a1f'; ctx.beginPath(); ctx.roundRect(-248, -32, 504, 72, 18); ctx.fill();
      ctx.fillStyle = '#ffd147'; ctx.strokeStyle = '#181a1f'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.roundRect(-254, -38, 504, 72, 18); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#181a1f'; ctx.font = '900 34px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(this.title, -2, 10);
      ctx.restore();
    }

    // 14. pixel: 8-bit / 16-bit 像素冒險與 CRT 掃描線
    _render_pixel(ctx, w, h, f, t) {
      const px = 12;
      if (!this.alphaBg) {
        ctx.fillStyle = '#1a1c2c'; ctx.fillRect(0, 0, w, h);
        // Pixel sky bands
        ctx.fillStyle = '#29366f'; ctx.fillRect(0, h * 0.25, w, h * 0.45);
        ctx.fillStyle = '#3b5dc9'; ctx.fillRect(0, h * 0.48, w, h * 0.22);
        // Ground tiles
        for (let x = 0; x < w; x += px * 4) {
          ctx.fillStyle = '#38b764'; ctx.fillRect(x, h * 0.70, px * 4, px * 2);
          ctx.fillStyle = '#5d275d'; ctx.fillRect(x, h * 0.70 + px * 2, px * 4, h * 0.3);
        }
      }
      // Stepping pixel hero sprite
      const walkStep = Math.floor(f / 6) % 2;
      const hx = Math.floor(lerp(w * 0.14, w * 0.78, t) / px) * px;
      const hy = Math.floor((h * 0.70 - px * 6 - walkStep * px) / px) * px;
      const drawPx = (dx, dy, col) => { ctx.fillStyle = col; ctx.fillRect(hx + dx * px, hy + dy * px, px, px); };
      for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) {
        if (r === 0 && (c === 0 || c === 4)) continue;
        drawPx(c, r, r < 2 ? '#ef7d57' : (r < 4 ? '#ffcd75' : '#41a6f6'));
      }
      // Floating pixel coins
      for (let i = 0; i < 5; i++) {
        const cx = Math.floor((w * (0.25 + i * 0.13)) / px) * px;
        const cy = Math.floor((h * 0.48 + Math.sin(t * 8 + i) * 18) / px) * px;
        ctx.fillStyle = '#ffcd75'; ctx.fillRect(cx, cy, px * 2, px * 2);
      }
      // CRT scanlines
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1.5);
      ctx.fillStyle = '#f4f4f4'; ctx.font = '900 44px monospace'; ctx.textAlign = 'center';
      ctx.fillText(this.title, w * 0.5, 110);
    }

    // 15. cyber-hud: 賽博戰術 HUD / FUI
    _render_cyber_hud(ctx, w, h, f, t) {
      if (!this.alphaBg) { ctx.fillStyle = '#070b12'; ctx.fillRect(0, 0, w, h); }
      const cx = w * 0.5, cy = h * 0.5;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 224, 255, 0.2)'; ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      for (let i = 0; i < 3; i++) {
        const r = 110 + i * 68;
        ctx.strokeStyle = i === 1 ? '#38e0ff' : 'rgba(56, 224, 255, 0.42)';
        ctx.lineWidth = i === 1 ? 2.8 : 1.5;
        ctx.beginPath();
        const a0 = t * Math.PI * (i % 2 === 0 ? 2 : -1.5);
        ctx.arc(cx, cy, r, a0, a0 + Math.PI * 1.45); ctx.stroke();
      }
      ctx.fillStyle = '#38e0ff'; ctx.font = '700 44px monospace'; ctx.textAlign = 'center';
      ctx.fillText(this.title, cx, cy + 16);
      ctx.font = '600 15px monospace'; ctx.fillStyle = '#ff5b5b';
      ctx.fillText(`TARGET LOCKED · F${String(f).padStart(4, '0')} · AZIMUTH ${(t * 360).toFixed(1)}°`, cx, cy + 52);
      ctx.restore();
    }
  }

  MGStylesPack.PRESETS = [
    'flat-vector', 'line-art', 'isometric', 'clay-3d-soft', 'cel-boil',
    'collage', 'liquid-2d', 'morph-pure', 'bauhaus', 'synthwave',
    'aurora-glass', 'hanazi-9x16', 'paperclip', 'pixel', 'cyber-hud',
  ];
  return MGStylesPack;
});
