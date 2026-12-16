/**
 * mg-backdrops.js (v6.1)
 * 12 款零依賴、100% 確定性（純 frame 函數、零 Math.random）動態幕底系統（Browser Global + CommonJS）
 *
 * 專為字卡、圖解、口播與數據鏡頭設計——「有呼吸感但不搶主角」：
 *   淺底 6 款：pastel-mesh-flow / paper-grain / grid-spot-light / iridescent-sheen / glass-blobs / ink-wash-bed
 *   深底 6 款：dot-field-wave / mesh-flow-dark / aurora-veil / beams-grid / spotlight-stage / orbs-dark
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGBackdrops = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function mulberry32(seed) {
    let a = (seed | 0) || 409;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function radialOrb(ctx, cx, cy, r, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(cx, cy, r * 0.04, cx, cy, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const CATALOG = [
    // Light 6
    { id: 'bd:pastel-mesh-flow', name: '柔彩網格流（淺底）', tone: 'light', category: 'backdrop', semantics: ['氛圍', '說明', '口播'], input: ['文', '圖'] },
    { id: 'bd:paper-grain', name: '和紙微粒呼吸（淺底）', tone: 'light', category: 'backdrop', semantics: ['氛圍', '人文', '引用'], input: ['文', '圖'] },
    { id: 'bd:grid-spot-light', name: '淺格線柔光斑（淺底）', tone: 'light', category: 'backdrop', semantics: ['數據', '圖解', '架構'], input: ['文'] },
    { id: 'bd:iridescent-sheen', name: '珍珠微虹光（淺底）', tone: 'light', category: 'backdrop', semantics: ['產品', '品牌', '設計'], input: ['文', '圖'] },
    { id: 'bd:glass-blobs', name: '毛玻璃流體球（淺底）', tone: 'light', category: 'backdrop', semantics: ['現代', 'UI', '氛圍'], input: ['文', '圖'] },
    { id: 'bd:ink-wash-bed', name: '淡墨微暈底床（淺底）', tone: 'light', category: 'backdrop', semantics: ['人文', '哲學', '東方'], input: ['文', '圖'] },
    // Dark 6
    { id: 'bd:dot-field-wave', name: '科普點陣波（深底）', tone: 'dark', category: 'backdrop', semantics: ['科普', '原理', '數據', '技術'], input: ['文'] },
    { id: 'bd:mesh-flow-dark', name: '深色網格流（深底）', tone: 'dark', category: 'backdrop', semantics: ['氛圍', '科技', '產品'], input: ['文', '圖'] },
    { id: 'bd:aurora-veil', name: '極光薄紗（深底）', tone: 'dark', category: 'backdrop', semantics: ['AI', '品牌', '片頭'], input: ['文'] },
    { id: 'bd:beams-grid', name: '科技光束格網（深底）', tone: 'dark', category: 'backdrop', semantics: ['系統', '架構', '數據'], input: ['文'] },
    { id: 'bd:spotlight-stage', name: '劇院追光舞台（深底）', tone: 'dark', category: 'backdrop', semantics: ['焦點', '金句', '發表'], input: ['文', '圖'] },
    { id: 'bd:orbs-dark', name: '暗場深景柔光球（深底）', tone: 'dark', category: 'backdrop', semantics: ['氛圍', '情緒', '收尾'], input: ['文'] },
  ];

  function render(ctx, w, h, frame, kind = 'pastel-mesh-flow', opts = {}) {
    const id = String(kind).replace(/^bd:/, '');
    const fps = opts.fps || 30;
    const t = (frame || 0) / fps;
    const accent = opts.accent || (id.includes('dark') || id === 'dot-field-wave' || id === 'aurora-veil' || id === 'beams-grid' || id === 'spotlight-stage' || id === 'orbs-dark' ? '#8b5cf6' : '#c95b3c');
    const seed = opts.seed ?? 17;

    ctx.save();
    if (id === 'pastel-mesh-flow') {
      ctx.fillStyle = '#f6f3ec';
      ctx.fillRect(0, 0, w, h);
      radialOrb(ctx, w * (0.24 + 0.08 * Math.sin(t * 0.55)), h * (0.28 + 0.07 * Math.cos(t * 0.4)), w * 0.45, '#f2c9a0', 0.42);
      radialOrb(ctx, w * (0.78 + 0.07 * Math.cos(t * 0.48)), h * (0.35 + 0.08 * Math.sin(t * 0.5)), w * 0.44, '#b8d8e8', 0.40);
      radialOrb(ctx, w * (0.52 + 0.09 * Math.sin(t * 0.35 + 1.2)), h * (0.82 + 0.05 * Math.cos(t * 0.6)), w * 0.48, '#e8c4d8', 0.34);
    } else if (id === 'paper-grain') {
      ctx.fillStyle = '#f4efe3';
      ctx.fillRect(0, 0, w, h);
      const g = ctx.createRadialGradient(w * 0.5, h * 0.46, w * 0.1, w * 0.5, h * 0.5, w * 0.72);
      g.addColorStop(0, 'rgba(255,253,246,0.55)');
      g.addColorStop(1, 'rgba(205,192,168,0.32)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      const rng = mulberry32(seed + Math.floor(frame / 4) * 13);
      ctx.fillStyle = 'rgba(65, 56, 44, 0.065)';
      for (let i = 0; i < 420; i++) {
        ctx.fillRect(rng() * w, rng() * h, 1.5 + rng() * 1.5, 1.5);
      }
      // Subtle paper fibers
      ctx.strokeStyle = 'rgba(92, 80, 64, 0.055)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 45; i++) {
        const x = rng() * w, y = rng() * h, a = rng() * Math.PI * 2, len = 10 + rng() * 24;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); ctx.stroke();
      }
    } else if (id === 'grid-spot-light') {
      ctx.fillStyle = '#f7f8fa';
      ctx.fillRect(0, 0, w, h);
      const sx = w * (0.5 + 0.22 * Math.sin(t * 0.6));
      const sy = h * (0.45 + 0.14 * Math.cos(t * 0.5));
      radialOrb(ctx, sx, sy, w * 0.46, '#dbeafe', 0.68);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.075)';
      ctx.lineWidth = 1;
      const step = 48;
      for (let x = 0; x < w; x += step) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += step) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      // Crisp intersection plus marks near spotlight
      ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
      for (let x = step; x < w; x += step * 2) {
        for (let y = step; y < h; y += step * 2) {
          if (Math.hypot(x - sx, y - sy) < w * 0.32) ctx.fillRect(x - 2, y - 2, 4, 4);
        }
      }
    } else if (id === 'iridescent-sheen') {
      ctx.fillStyle = '#f8f7fb';
      ctx.fillRect(0, 0, w, h);
      const shift = Math.sin(t * 0.7) * w * 0.18;
      const g = ctx.createLinearGradient(shift, 0, w + shift, h);
      g.addColorStop(0, 'rgba(224, 242, 254, 0.75)');
      g.addColorStop(0.35, 'rgba(243, 232, 255, 0.72)');
      g.addColorStop(0.68, 'rgba(254, 243, 199, 0.65)');
      g.addColorStop(1, 'rgba(209, 250, 229, 0.72)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // Subtle diagonal specular ribbon
      const rx = ((t * 140) % (w * 1.6)) - w * 0.3;
      const sg = ctx.createLinearGradient(rx - 180, 0, rx + 180, h);
      sg.addColorStop(0, 'rgba(255,255,255,0)');
      sg.addColorStop(0.5, 'rgba(255,255,255,0.48)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'glass-blobs') {
      ctx.fillStyle = '#eef2f6';
      ctx.fillRect(0, 0, w, h);
      const blobs = [
        { x: 0.22, y: 0.32, r: 0.24, c: '#93c5fd', sp: 0.6 },
        { x: 0.76, y: 0.28, r: 0.26, c: '#f9a8d4', sp: -0.5 },
        { x: 0.58, y: 0.78, r: 0.28, c: '#fde68a', sp: 0.45 },
      ];
      blobs.forEach((b, i) => {
        radialOrb(ctx, w * (b.x + 0.07 * Math.sin(t * b.sp + i)), h * (b.y + 0.06 * Math.cos(t * b.sp + i * 2)), w * b.r, b.c, 0.58);
      });
      // Frosted subtle translucent glass pane lines
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = 1.5;
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath(); ctx.roundRect(w * 0.05, h * 0.06, w * 0.9, h * 0.88, 22); ctx.fill(); ctx.stroke();
    } else if (id === 'ink-wash-bed') {
      ctx.fillStyle = '#f3eee2';
      ctx.fillRect(0, 0, w, h);
      radialOrb(ctx, w * (0.18 + 0.04 * Math.sin(t * 0.4)), h * 0.78, w * 0.42, 'rgba(42, 48, 56, 0.22)', 0.55);
      radialOrb(ctx, w * (0.85 - 0.03 * Math.cos(t * 0.35)), h * 0.22, w * 0.36, 'rgba(60, 74, 88, 0.16)', 0.48);
      radialOrb(ctx, w * 0.5, h * 0.5, w * 0.3, 'rgba(176, 46, 34, 0.08)', 0.45);
    } else if (id === 'dot-field-wave') {
      // Classic black-canvas science explainer 3D undulating dot-field wave
      ctx.fillStyle = '#08090d';
      ctx.fillRect(0, 0, w, h);
      radialOrb(ctx, w * 0.5, h * 0.42, w * 0.48, accent, 0.14);
      const cols = 38, rows = 20;
      for (let r = 0; r < rows; r++) {
        const zn = r / (rows - 1);
        const persp = 0.42 + zn * 0.78;
        const baseY = h * (0.34 + zn * 0.62);
        for (let c = 0; c < cols; c++) {
          const xn = (c / (cols - 1)) - 0.5;
          const wave = Math.sin(xn * 7.5 + t * 1.45 + zn * 3.8) * Math.cos(zn * 5.2 - t * 0.95);
          const px = w * 0.5 + xn * w * 1.18 * persp;
          const py = baseY + wave * 24 * persp;
          const rad = (1.2 + zn * 1.9) * (0.75 + 0.35 * (wave + 1) * 0.5);
          const alpha = 0.12 + zn * 0.42 + Math.max(0, wave) * 0.22;
          ctx.fillStyle = wave > 0.45 ? accent : '#c7d2fe';
          ctx.globalAlpha = Math.min(0.85, alpha);
          ctx.beginPath(); ctx.arc(px, py, rad, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    } else if (id === 'mesh-flow-dark') {
      ctx.fillStyle = '#0b0d14';
      ctx.fillRect(0, 0, w, h);
      radialOrb(ctx, w * (0.26 + 0.1 * Math.sin(t * 0.5)), h * (0.3 + 0.08 * Math.cos(t * 0.4)), w * 0.46, '#4f46e5', 0.28);
      radialOrb(ctx, w * (0.76 + 0.08 * Math.cos(t * 0.45)), h * (0.68 + 0.08 * Math.sin(t * 0.55)), w * 0.44, '#0ea5e9', 0.22);
      radialOrb(ctx, w * (0.52 + 0.06 * Math.sin(t * 0.6)), h * 0.2, w * 0.34, '#a855f7', 0.18);
    } else if (id === 'aurora-veil') {
      ctx.fillStyle = '#070910';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 4; i++) {
        const yOff = h * (0.25 + i * 0.14);
        ctx.save();
        ctx.globalAlpha = 0.22;
        const g = ctx.createLinearGradient(0, yOff - 120, w, yOff + 120);
        g.addColorStop(0, 'rgba(16, 185, 129, 0)');
        g.addColorStop(0.35, i % 2 ? '#34d399' : '#818cf8');
        g.addColorStop(0.65, i % 2 ? '#38bdf8' : '#c084fc');
        g.addColorStop(1, 'rgba(139, 92, 246, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 40) {
          const y = yOff + Math.sin(x * 0.0045 + t * (0.7 + i * 0.18) + i) * 58 + Math.cos(x * 0.009 - t * 0.5) * 26;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else if (id === 'beams-grid') {
      ctx.fillStyle = '#090c14';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      // Moving vertical light beams along grid lines
      for (let i = 0; i < 6; i++) {
        const bx = ((i * 2 + 1) * 128) % w;
        const by = ((t * (140 + i * 28) + i * 190) % (h + 260)) - 130;
        const bg = ctx.createLinearGradient(bx, by - 90, bx, by + 90);
        bg.addColorStop(0, 'rgba(56,189,248,0)');
        bg.addColorStop(0.5, i % 2 ? 'rgba(139,92,246,0.65)' : 'rgba(56,189,248,0.65)');
        bg.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.strokeStyle = bg;
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(bx, by - 90); ctx.lineTo(bx, by + 90); ctx.stroke();
      }
    } else if (id === 'spotlight-stage') {
      ctx.fillStyle = '#09090d';
      ctx.fillRect(0, 0, w, h);
      const sx = w * (0.5 + 0.14 * Math.sin(t * 0.55));
      const beam = ctx.createLinearGradient(sx, 0, sx, h * 0.92);
      beam.addColorStop(0, 'rgba(255, 244, 214, 0.24)');
      beam.addColorStop(0.7, 'rgba(255, 244, 214, 0.06)');
      beam.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(sx - 40, 0); ctx.lineTo(sx + 40, 0);
      ctx.lineTo(sx + w * 0.36, h); ctx.lineTo(sx - w * 0.36, h);
      ctx.closePath(); ctx.fill();
      radialOrb(ctx, sx, h * 0.78, w * 0.32, '#fde68a', 0.14);
    } else {
      // orbs-dark
      ctx.fillStyle = '#0a0b11';
      ctx.fillRect(0, 0, w, h);
      const orbs = [
        { x: 0.2, y: 0.28, r: 0.32, c: '#6366f1', sp: 0.42 },
        { x: 0.8, y: 0.34, r: 0.28, c: '#ec4899', sp: -0.38 },
        { x: 0.48, y: 0.82, r: 0.34, c: '#14b8a6', sp: 0.32 },
      ];
      orbs.forEach((o, i) => {
        radialOrb(ctx, w * (o.x + 0.08 * Math.sin(t * o.sp + i)), h * (o.y + 0.07 * Math.cos(t * o.sp + i * 1.7)), w * o.r, o.c, 0.22);
      });
    }
    ctx.restore();
  }

  return { version: '6.1.0', CATALOG, render };
});
