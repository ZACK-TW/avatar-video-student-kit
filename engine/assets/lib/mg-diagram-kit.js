/**
 * mg-diagram-kit.js (v6 Phase 2)
 * 零依賴、100% 確定性（純 frame / progress 函數）證據運鏡、手繪標註、一筆畫線稿與數據敘事套件（Browser Global + CommonJS）
 *
 * 包含 5 大模組：
 *  1. PageCam         — 2.5D 網頁證據巡游、放大鏡、畫中畫拎出、取景角括號鎖定、3D 分層炸開
 *  2. EditorialMarks  — 編輯手繪標註（螢光筆、手繪橢圓圈選、手繪箭頭、折線引出標籤、刪除線換詞）
 *  3. SchematicKit    — 一筆畫線稿示意圖（Node / Connector / Traveller / DrawIcon / Tick / Cross）
 *  4. DataStoryKit    — 6 款高張力數據敘事（axis-rescale-shock / unit-grid-proportion / line-chart-story-draw / metric-with-sparkline / bezier-source-converge / step-timeline-vertical）
 *  5. InteractionKit  — 6 款數位互動與節奏（cursor-actor / chat-message-flow / before-after-slider / palette-theme-ripple / paparazzi-flash / speed-ramp-freeze）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGDiagramKit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function outCubic(t) { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); }
  function inOutCubic(t) { const u = clamp(t, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function outExpo(t) { const u = clamp(t, 0, 1); return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u); }

  function mulberry32(seed) {
    let a = (seed | 0) || 1337;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 1. PageCam: 2.5D 網頁與證據巡游
  const PageCam = {
    drawEvidenceScroll(ctx, viewport, img, progress, opts = {}) {
      const { x, y, w, h } = viewport;
      const iw = img.naturalWidth || img.width || w;
      const ih = img.naturalHeight || img.height || h;
      const scale = (w / iw) * (opts.zoom ?? 1.0);
      const drawW = iw * scale;
      const drawH = ih * scale;
      const maxScroll = Math.max(0, drawH - h);
      const scrollY = maxScroll * inOutCubic(progress);
      const tilt = opts.tilt ?? 0;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, opts.radius ?? 10);
      ctx.clip();
      ctx.translate(x + w * 0.5, y + h * 0.5);
      if (tilt) ctx.transform(1, tilt * 0.08, -tilt * 0.12, 1, 0, 0);
      ctx.drawImage(img, -drawW * 0.5, -h * 0.5 - scrollY, drawW, drawH);
      ctx.restore();
      return { drawW, drawH, scrollY, scale };
    },

    drawMagnifier(ctx, img, imgRect, normCenter, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const r = (opts.radius || 96) * lerp(0.55, 1.0, p);
      const zoom = opts.zoom || 2.1;
      const cx = imgRect.x + imgRect.w * normCenter.x;
      const cy = imgRect.y + imgRect.h * normCenter.y;
      const iw = img.naturalWidth || img.width || imgRect.w;
      const ih = img.naturalHeight || img.height || imgRect.h;

      ctx.save();
      ctx.globalAlpha = clamp(p * 1.4, 0, 1);
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 22;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.clip();

      const sx = iw * normCenter.x - (r / zoom) * (iw / imgRect.w);
      const sy = ih * normCenter.y - (r / zoom) * (ih / imgRect.h);
      const sw = (r * 2 / zoom) * (iw / imgRect.w);
      const sh = (r * 2 / zoom) * (ih / imgRect.h);
      ctx.drawImage(img, sx, sy, sw, sh, cx - r, cy - r, r * 2, r * 2);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = opts.accent || '#b02e22';
      ctx.lineWidth = opts.lineWidth || 4;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    },

    drawPipZoom(ctx, img, imgRect, srcNormRect, dstRect, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const sx = imgRect.x + srcNormRect.x * imgRect.w;
      const sy = imgRect.y + srcNormRect.y * imgRect.h;
      const sw = srcNormRect.w * imgRect.w;
      const sh = srcNormRect.h * imgRect.h;
      const accent = opts.accent || '#b02e22';

      ctx.save();
      ctx.globalAlpha = p;
      // Source box
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(sx, sy, sw, sh);
      // Leader line
      ctx.beginPath();
      ctx.moveTo(sx + sw, sy + sh * 0.5);
      ctx.lineTo(dstRect.x, dstRect.y + dstRect.h * 0.5);
      ctx.stroke();
      // Zoomed callout panel
      const curW = dstRect.w * lerp(0.85, 1, p);
      const curH = dstRect.h * lerp(0.85, 1, p);
      const iw = img.naturalWidth || img.width || imgRect.w;
      const ih = img.naturalHeight || img.height || imgRect.h;
      ctx.shadowColor = 'rgba(0,0,0,0.22)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#fff';
      ctx.fillRect(dstRect.x, dstRect.y, curW, curH);
      ctx.shadowColor = 'transparent';
      ctx.drawImage(img, srcNormRect.x * iw, srcNormRect.y * ih, srcNormRect.w * iw, srcNormRect.h * ih, dstRect.x, dstRect.y, curW, curH);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3;
      ctx.strokeRect(dstRect.x, dstRect.y, curW, curH);
      ctx.restore();
    },

    drawCornerBrackets(ctx, rect, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const pad = lerp(28, 0, p);
      const len = opts.len || Math.min(28, rect.w * 0.18, rect.h * 0.25);
      const x0 = rect.x - pad;
      const y0 = rect.y - pad;
      const x1 = rect.x + rect.w + pad;
      const y1 = rect.y + rect.h + pad;
      ctx.save();
      ctx.strokeStyle = opts.color || '#b02e22';
      ctx.lineWidth = opts.lineWidth || 3.5;
      ctx.lineCap = 'square';
      ctx.globalAlpha = p;
      const corners = [
        [x0, y0, 1, 1],
        [x1, y0, -1, 1],
        [x0, y1, 1, -1],
        [x1, y1, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx + dx * len, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + dy * len);
        ctx.stroke();
      }
      ctx.restore();
    },
  };

  // 2. EditorialMarks: 編輯手繪標註層
  const EditorialMarks = {
    highlighterSweep(ctx, rect, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.fillStyle = opts.color || 'rgba(235, 196, 68, 0.42)';
      const w = rect.w * p;
      ctx.beginPath();
      ctx.moveTo(rect.x, rect.y + 2);
      ctx.lineTo(rect.x + w, rect.y);
      ctx.lineTo(rect.x + w - 4, rect.y + rect.h);
      ctx.lineTo(rect.x + 2, rect.y + rect.h - 2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    },

    handDrawnEllipse(ctx, cx, cy, rx, ry, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const rng = mulberry32(opts.seed ?? 42);
      const steps = 64;
      const maxStep = Math.floor(steps * p);
      ctx.save();
      ctx.strokeStyle = opts.color || '#b02e22';
      ctx.lineWidth = opts.lineWidth || 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= maxStep; i++) {
        const a = -Math.PI * 0.45 + (i / steps) * Math.PI * 2.08;
        const wob = 1 + (rng() - 0.5) * 0.055;
        const px = cx + Math.cos(a) * rx * wob;
        const py = cy + Math.sin(a) * ry * wob;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    },

    scribbleArrow(ctx, x1, y1, x2, y2, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const cx = (x1 + x2) * 0.5 + (opts.curveX ?? 0);
      const cy = (y1 + y2) * 0.5 + (opts.curveY ?? -38);
      const steps = 36;
      const n = Math.max(1, Math.floor(steps * p));
      ctx.save();
      ctx.strokeStyle = opts.color || '#b02e22';
      ctx.lineWidth = opts.lineWidth || 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      let lx = x1, ly = y1, px = x1, py = y1;
      for (let i = 0; i <= n; i++) {
        const t = i / steps;
        const u = 1 - t;
        px = u * u * x1 + 2 * u * t * cx + t * t * x2;
        py = u * u * y1 + 2 * u * t * cy + t * t * y2;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
        if (i === n - 1) { lx = px; ly = py; }
      }
      ctx.stroke();
      if (p > 0.72) {
        const ang = Math.atan2(py - ly, px - lx);
        const head = opts.headSize || 12;
        const hp = clamp((p - 0.72) / 0.28, 0, 1);
        ctx.beginPath();
        ctx.moveTo(px - Math.cos(ang - 0.52) * head * hp, py - Math.sin(ang - 0.52) * head * hp);
        ctx.lineTo(px, py);
        ctx.lineTo(px - Math.cos(ang + 0.52) * head * hp, py - Math.sin(ang + 0.52) * head * hp);
        ctx.stroke();
      }
      ctx.restore();
    },

    calloutLineLabel(ctx, anchorX, anchorY, labelX, labelY, text, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const elbowX = lerp(anchorX, labelX, 0.5);
      const p1 = clamp(p / 0.55, 0, 1);
      const p2 = clamp((p - 0.45) / 0.55, 0, 1);
      const color = opts.color || '#1f2329';
      const accent = opts.accent || '#b02e22';
      ctx.save();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(anchorX, anchorY, 5 * p1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(lerp(anchorX, elbowX, p1), lerp(anchorY, labelY, p1));
      if (p2 > 0) ctx.lineTo(lerp(elbowX, labelX, p2), labelY);
      ctx.stroke();
      if (p2 > 0.2) {
        ctx.globalAlpha = clamp((p2 - 0.2) / 0.8, 0, 1);
        ctx.fillStyle = color;
        ctx.font = opts.font || '600 18px sans-serif';
        ctx.textAlign = labelX >= anchorX ? 'left' : 'right';
        ctx.fillText(text, labelX + (labelX >= anchorX ? 8 : -8), labelY + 6);
      }
      ctx.restore();
    },

    strikeAndReplace(ctx, x, y, oldText, newText, progress, opts = {}) {
      const p = clamp(progress, 0, 1);
      const font = opts.font || '700 34px sans-serif';
      const ink = opts.ink || '#1f2329';
      const accent = opts.accent || '#b02e22';
      ctx.save();
      ctx.font = font;
      const oldW = ctx.measureText(oldText).width;
      const pStrike = outCubic(clamp(p / 0.45, 0, 1));
      const pNew = outCubic(clamp((p - 0.4) / 0.6, 0, 1));
      ctx.fillStyle = ink;
      ctx.globalAlpha = lerp(1, 0.35, pNew);
      ctx.fillText(oldText, x, y);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 10);
      ctx.lineTo(x - 4 + (oldW + 8) * pStrike, y - 10);
      ctx.stroke();
      if (pNew > 0.01) {
        ctx.globalAlpha = pNew;
        ctx.fillStyle = accent;
        ctx.fillText(newText, x, y - 38 - (1 - pNew) * 14);
      }
      ctx.restore();
    },
  };

  // 3. SchematicKit: 一筆畫線稿示意圖系統（支援和紙墨線 & 黑底發光線雙主題）
  const SchematicKit = {
    drawIcon(ctx, kind, cx, cy, size, progress, color) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const s = size * 0.5;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalAlpha = p;
      ctx.beginPath();
      if (kind === 'db') {
        ctx.ellipse(cx, cy - s * 0.55, s * 0.72, s * 0.25, 0, 0, Math.PI * 2);
        ctx.moveTo(cx - s * 0.72, cy - s * 0.55);
        ctx.lineTo(cx - s * 0.72, cy + s * 0.55);
        ctx.ellipse(cx, cy + s * 0.55, s * 0.72, s * 0.25, 0, 0, Math.PI);
        ctx.moveTo(cx + s * 0.72, cy - s * 0.55);
        ctx.lineTo(cx + s * 0.72, cy + s * 0.55);
      } else if (kind === 'doc') {
        ctx.rect(cx - s * 0.65, cy - s * 0.8, s * 1.3, s * 1.6);
        ctx.moveTo(cx - s * 0.35, cy - s * 0.25); ctx.lineTo(cx + s * 0.35, cy - s * 0.25);
        ctx.moveTo(cx - s * 0.35, cy + s * 0.15); ctx.lineTo(cx + s * 0.35, cy + s * 0.15);
        ctx.moveTo(cx - s * 0.35, cy + s * 0.50); ctx.lineTo(cx + s * 0.15, cy + s * 0.50);
      } else if (kind === 'cpu') {
        ctx.rect(cx - s * 0.55, cy - s * 0.55, s * 1.1, s * 1.1);
        for (const off of [-0.28, 0.28]) {
          ctx.moveTo(cx + s * off, cy - s * 0.55); ctx.lineTo(cx + s * off, cy - s * 0.88);
          ctx.moveTo(cx + s * off, cy + s * 0.55); ctx.lineTo(cx + s * off, cy + s * 0.88);
          ctx.moveTo(cx - s * 0.55, cy + s * off); ctx.lineTo(cx - s * 0.88, cy + s * off);
          ctx.moveTo(cx + s * 0.55, cy + s * off); ctx.lineTo(cx + s * 0.88, cy + s * off);
        }
      } else if (kind === 'check') {
        ctx.moveTo(cx - s * 0.55, cy);
        ctx.lineTo(cx - s * 0.12, cy + s * 0.45);
        ctx.lineTo(cx + s * 0.6, cy - s * 0.45);
      } else if (kind === 'cross') {
        ctx.moveTo(cx - s * 0.45, cy - s * 0.45); ctx.lineTo(cx + s * 0.45, cy + s * 0.45);
        ctx.moveTo(cx + s * 0.45, cy - s * 0.45); ctx.lineTo(cx - s * 0.45, cy + s * 0.45);
      } else {
        // spark / node default
        ctx.arc(cx, cy, s * 0.62, 0, Math.PI * 2 * p);
      }
      ctx.stroke();
      ctx.restore();
    },

    drawNode(ctx, rect, label, progress, theme = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const stroke = theme.stroke || '#1f2329';
      const fill = theme.fill || 'rgba(246, 242, 232, 0.92)';
      const accent = theme.accent || '#b02e22';
      const active = Boolean(theme.active);
      ctx.save();
      ctx.globalAlpha = p;
      ctx.translate(rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
      ctx.scale(lerp(0.92, 1, p), lerp(0.92, 1, p));
      ctx.translate(-(rect.x + rect.w * 0.5), -(rect.y + rect.h * 0.5));
      if (active) {
        ctx.shadowColor = accent;
        ctx.shadowBlur = 22;
      }
      ctx.fillStyle = fill;
      ctx.strokeStyle = active ? accent : stroke;
      ctx.lineWidth = active ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.w, rect.h, theme.radius ?? 10);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();
      if (theme.icon) {
        this.drawIcon(ctx, theme.icon, rect.x + 28, rect.y + rect.h * 0.5, 26, p, active ? accent : stroke);
      }
      ctx.fillStyle = stroke;
      ctx.font = theme.font || '600 18px sans-serif';
      ctx.textAlign = theme.icon ? 'left' : 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, theme.icon ? rect.x + 50 : rect.x + rect.w * 0.5, rect.y + rect.h * 0.5);
      ctx.restore();
    },

    drawConnector(ctx, x1, y1, x2, y2, progress, opts = {}) {
      const p = outCubic(progress);
      if (p <= 0.01) return;
      const color = opts.color || '#1f2329';
      const accent = opts.accent || '#b02e22';
      const ex = lerp(x1, x2, p);
      const ey = lerp(y1, y2, p);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = opts.lineWidth || 2.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      if (p > 0.7) {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex - Math.cos(ang - 0.45) * 10, ey - Math.sin(ang - 0.45) * 10);
        ctx.lineTo(ex - Math.cos(ang + 0.45) * 10, ey - Math.sin(ang + 0.45) * 10);
        ctx.closePath();
        ctx.fill();
      }
      // Travelling pulse dot along completed connector
      if (opts.travellerPhase !== undefined && p >= 0.95) {
        const tp = ((opts.travellerPhase % 1) + 1) % 1;
        const tx = lerp(x1, x2, tp);
        const ty = lerp(y1, y2, tp);
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    },
  };

  // 4. DataStoryKit: 6 款高張力數據敘事圖表
  const DataStoryKit = {
    // (1) axis-rescale-shock: 數據衝破舊上限後，座標軸動態拉高重縮放
    axisRescaleShock(ctx, rect, spec, progress, theme = {}) {
      const p = clamp(progress, 0, 1);
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      const values = spec.values || [18, 26, 35, 44, 148];
      const labels = spec.labels || ['2022', '2023', '2024', '2025', '2026'];
      const oldMax = spec.initialMax || 50;
      const newMax = spec.finalMax || Math.max(...values) * 1.15;

      const pGrow = outCubic(clamp(p / 0.52, 0, 1));
      const pShock = inOutCubic(clamp((p - 0.52) / 0.38, 0, 1));
      const currentMax = lerp(oldMax, newMax, pShock);

      const padL = 56, padB = 38, padT = 26, padR = 20;
      const gx = rect.x + padL, gy = rect.y + padT;
      const gw = rect.w - padL - padR, gh = rect.h - padT - padB;

      ctx.save();
      // Grid + dynamic Y axis ticks
      ctx.strokeStyle = 'rgba(128,128,128,0.22)';
      ctx.fillStyle = ink;
      ctx.font = '13px monospace';
      ctx.textAlign = 'right';
      for (let i = 0; i <= 4; i++) {
        const val = Math.round((currentMax * i) / 4);
        const yy = gy + gh - (gh * i) / 4;
        ctx.beginPath(); ctx.moveTo(gx, yy); ctx.lineTo(gx + gw, yy); ctx.stroke();
        ctx.fillText(String(val), gx - 10, yy + 4);
      }

      const barGap = gw / values.length;
      const barW = barGap * 0.56;
      for (let i = 0; i < values.length; i++) {
        const isHero = i === values.length - 1;
        const barProg = isHero
          ? clamp((p - 0.25) / 0.45, 0, 1)
          : clamp((pGrow - i * 0.12) / 0.45, 0, 1);
        const v = values[i] * outCubic(barProg);
        const bh = Math.min(gh * 1.12, (v / currentMax) * gh);
        const bx = gx + i * barGap + (barGap - barW) * 0.5;
        const by = gy + gh - bh;
        ctx.fillStyle = isHero ? accent : (theme.muted || '#5c6670');
        ctx.fillRect(bx, by, barW, bh);
        ctx.fillStyle = ink;
        ctx.textAlign = 'center';
        ctx.font = isHero ? '700 15px sans-serif' : '13px sans-serif';
        ctx.fillText(labels[i] || '', bx + barW * 0.5, gy + gh + 22);
        if (barProg > 0.6) {
          ctx.fillStyle = isHero ? accent : ink;
          ctx.fillText(String(Math.round(v)), bx + barW * 0.5, by - 8);
        }
      }
      ctx.restore();
    },

    // (2) unit-grid-proportion: 10x10 單位方格矩陣
    unitGridProportion(ctx, rect, spec, progress, theme = {}) {
      const cols = spec.cols || 10;
      const rows = spec.rows || 10;
      const total = cols * rows;
      const targetCount = clamp(spec.highlightCount ?? 27, 0, total);
      const revealed = Math.round(targetCount * outCubic(progress));
      const accent = theme.accent || '#b02e22';
      const empty = theme.empty || 'rgba(128,128,128,0.22)';
      const cellW = rect.w / cols;
      const cellH = rect.h / rows;
      const gap = Math.max(3, Math.min(cellW, cellH) * 0.18);
      ctx.save();
      for (let i = 0; i < total; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const active = i < revealed;
        ctx.fillStyle = active ? accent : empty;
        ctx.beginPath();
        ctx.roundRect(rect.x + c * cellW + gap * 0.5, rect.y + r * cellH + gap * 0.5, cellW - gap, cellH - gap, 4);
        ctx.fill();
      }
      ctx.restore();
    },

    // (3) line-chart-story-draw: 折線故事畫線＋高點插旗
    lineChartStoryDraw(ctx, rect, spec, progress, theme = {}) {
      const pts = spec.values || [12, 22, 19, 38, 46, 82, 76, 94];
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      const maxV = Math.max(...pts) * 1.1;
      const p = outCubic(progress);
      const pad = 28;
      const gx = rect.x + pad, gy = rect.y + pad, gw = rect.w - pad * 2, gh = rect.h - pad * 2;
      const coords = pts.map((v, i) => ({
        x: gx + (gw * i) / Math.max(1, pts.length - 1),
        y: gy + gh - (v / maxV) * gh,
        v,
      }));
      const segF = p * (coords.length - 1);
      const fullIdx = Math.floor(segF);
      const rem = segF - fullIdx;

      ctx.save();
      ctx.strokeStyle = 'rgba(128,128,128,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, gy + gh); ctx.lineTo(gx + gw, gy + gh);
      ctx.stroke();

      ctx.strokeStyle = accent;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= fullIdx && i < coords.length; i++) {
        if (i === 0) ctx.moveTo(coords[i].x, coords[i].y);
        else ctx.lineTo(coords[i].x, coords[i].y);
      }
      if (fullIdx < coords.length - 1) {
        const nx = lerp(coords[fullIdx].x, coords[fullIdx + 1].x, rem);
        const ny = lerp(coords[fullIdx].y, coords[fullIdx + 1].y, rem);
        ctx.lineTo(nx, ny);
      }
      ctx.stroke();

      const peakIdx = pts.indexOf(Math.max(...pts));
      if (segF >= peakIdx) {
        const pk = coords[peakIdx];
        ctx.fillStyle = accent;
        ctx.beginPath(); ctx.arc(pk.x, pk.y, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = ink;
        ctx.font = '700 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(spec.peakLabel || String(pk.v), pk.x, pk.y - 14);
      }
      ctx.restore();
    },

    // (4) metric-with-sparkline: 大數字 KPI + 趨勢線
    metricWithSparkline(ctx, rect, spec, progress, theme = {}) {
      const p = outCubic(progress);
      const val = lerp(spec.from ?? 0, spec.to ?? 92.4, p);
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      ctx.save();
      ctx.fillStyle = theme.cardBg || 'rgba(246,242,232,0.92)';
      ctx.strokeStyle = 'rgba(128,128,128,0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = 'rgba(100,105,115,0.9)';
      ctx.font = '600 15px sans-serif';
      ctx.fillText(spec.label || '核心指標', rect.x + 22, rect.y + 30);
      ctx.fillStyle = ink;
      ctx.font = '800 54px sans-serif';
      const txt = `${val.toFixed(spec.decimals ?? 1)}${spec.unit || '%'}`;
      ctx.fillText(txt, rect.x + 22, rect.y + 92);
      this.lineChartStoryDraw(ctx, { x: rect.x + 8, y: rect.y + rect.h * 0.54, w: rect.w - 16, h: rect.h * 0.42 }, {
        values: spec.spark || [20, 28, 33, 45, 58, 74, 92],
        peakLabel: '',
      }, p, { ink, accent });
      ctx.restore();
    },

    // (5) bezier-source-converge: 多來源沿貝茲曲線匯聚合併
    bezierSourceConverge(ctx, rect, spec, progress, theme = {}) {
      const sources = spec.sources || ['文件', '錄音', '數據', '圖譜'];
      const targetLabel = spec.target || '統一知識核心';
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      const p = outCubic(progress);
      const tx = rect.x + rect.w * 0.78;
      const ty = rect.y + rect.h * 0.5;
      ctx.save();
      for (let i = 0; i < sources.length; i++) {
        const sy = rect.y + ((i + 0.5) / sources.length) * rect.h;
        const sx = rect.x + rect.w * 0.16;
        const cp1x = lerp(sx, tx, 0.45);
        const cp2x = lerp(sx, tx, 0.55);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.4;
        ctx.globalAlpha = 0.75 * p;
        ctx.beginPath();
        ctx.moveTo(sx + 58, sy);
        ctx.bezierCurveTo(cp1x, sy, cp2x, ty, lerp(sx + 58, tx - 70, p), lerp(sy, ty, p));
        ctx.stroke();
        ctx.globalAlpha = 1;
        SchematicKit.drawNode(ctx, { x: sx - 58, y: sy - 20, w: 116, h: 40 }, sources[i], clamp(p * 1.4, 0, 1), { stroke: ink, accent, fill: theme.fill });
      }
      SchematicKit.drawNode(ctx, { x: tx - 72, y: ty - 30, w: 144, h: 60 }, targetLabel, clamp((p - 0.35) / 0.65, 0, 1), { stroke: ink, accent, fill: theme.fill, active: true });
      ctx.restore();
    },

    // (6) step-timeline-vertical: 垂直步驟推進軸
    stepTimelineVertical(ctx, rect, spec, progress, theme = {}) {
      const steps = spec.steps || ['步驟一：定義問題', '步驟二：建立模型', '步驟三：量化驗證'];
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      const p = outCubic(progress);
      const lx = rect.x + 28;
      const topY = rect.y + 24;
      const botY = rect.y + rect.h - 24;
      ctx.save();
      ctx.strokeStyle = 'rgba(128,128,128,0.28)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(lx, topY); ctx.lineTo(lx, botY); ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath(); ctx.moveTo(lx, topY); ctx.lineTo(lx, lerp(topY, botY, p)); ctx.stroke();
      for (let i = 0; i < steps.length; i++) {
        const frac = i / Math.max(1, steps.length - 1);
        const yy = lerp(topY, botY, frac);
        const sp = clamp((p - frac * 0.72) / 0.28, 0, 1);
        ctx.fillStyle = sp > 0.1 ? accent : '#9aa1aa';
        ctx.beginPath(); ctx.arc(lx, yy, 9 * lerp(0.7, 1, sp), 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = sp;
        ctx.fillStyle = ink;
        ctx.font = '600 20px sans-serif';
        ctx.fillText(steps[i], lx + 26 + (1 - sp) * 14, yy + 7);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    },
  };

  // 5. InteractionKit: 數位互動與節奏蒙太奇
  const InteractionKit = {
    cursorActor(ctx, x, y, clickProgress = 0, opts = {}) {
      ctx.save();
      if (clickProgress > 0 && clickProgress < 1) {
        ctx.strokeStyle = opts.accent || '#b02e22';
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = 1 - clickProgress;
        ctx.beginPath();
        ctx.arc(x, y, 8 + clickProgress * 28, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.translate(x, y);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#14161c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 17); ctx.lineTo(11, 26); ctx.lineTo(14, 24); ctx.lineTo(9, 15); ctx.lineTo(17, 15);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    },

    chatMessageFlow(ctx, rect, messages, progress, theme = {}) {
      const ink = theme.ink || '#1f2329';
      const accent = theme.accent || '#b02e22';
      let cy = rect.y + 16;
      ctx.save();
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        const mp = outCubic(clamp((progress * messages.length - i * 0.85), 0, 1));
        if (mp <= 0.01) continue;
        const bw = Math.min(rect.w * 0.72, Math.max(160, String(m.text).length * 16 + 44));
        const bh = 46;
        const isRight = m.role === 'user';
        const bx = isRight ? rect.x + rect.w - bw - 12 : rect.x + 12;
        ctx.globalAlpha = mp;
        ctx.fillStyle = isRight ? accent : (theme.botBg || '#ebe6da');
        ctx.beginPath(); ctx.roundRect(bx, cy + (1 - mp) * 14, bw, bh, 14); ctx.fill();
        ctx.fillStyle = isRight ? '#ffffff' : ink;
        ctx.font = '500 16px sans-serif';
        ctx.fillText(m.text, bx + 18, cy + (1 - mp) * 14 + 28);
        cy += bh + 14;
      }
      ctx.restore();
    },

    beforeAfterSlider(ctx, rect, drawBefore, drawAfter, progress, opts = {}) {
      const splitX = rect.x + rect.w * inOutCubic(progress);
      ctx.save();
      ctx.beginPath(); ctx.rect(rect.x, rect.y, splitX - rect.x, rect.h); ctx.clip();
      drawBefore(ctx, rect);
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.rect(splitX, rect.y, rect.x + rect.w - splitX, rect.h); ctx.clip();
      drawAfter(ctx, rect);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = opts.color || '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(splitX, rect.y); ctx.lineTo(splitX, rect.y + rect.h); ctx.stroke();
      ctx.fillStyle = opts.accent || '#b02e22';
      ctx.beginPath(); ctx.arc(splitX, rect.y + rect.h * 0.5, 14, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    },

    paletteThemeRipple(ctx, w, h, cx, cy, drawOld, drawNew, progress) {
      const p = outExpo(progress);
      drawOld(ctx);
      if (p <= 0.001) return;
      const maxR = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) + 16;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, maxR * p, 0, Math.PI * 2);
      ctx.clip();
      drawNew(ctx);
      ctx.restore();
    },

    speedRampFreeze(tNorm, spec = {}) {
      const freezeStart = spec.freezeStart ?? 0.38;
      const freezeEnd = spec.freezeEnd ?? 0.72;
      const u = clamp(tNorm, 0, 1);
      if (u < freezeStart) return outExpo(u / freezeStart) * 0.5;
      if (u <= freezeEnd) return 0.5 + ((u - freezeStart) / Math.max(0.01, freezeEnd - freezeStart)) * 0.04;
      return 0.54 + inOutCubic((u - freezeEnd) / Math.max(0.01, 1 - freezeEnd)) * 0.46;
    },
  };

  const CATALOG = [
    { id: 'mg-diagram:page-evidence-scroll', name: '2.5D 網頁證據巡游', category: 'evidence', semantics: ['證據', '引用', '示範'], input: ['網頁', '圖'] },
    { id: 'mg-diagram:magnifier-detail', name: '圓形放大鏡特寫', category: 'evidence', semantics: ['證據', '細節', '強調'], input: ['網頁', '圖'] },
    { id: 'mg-diagram:pip-zoom-box', name: '畫中畫拎出放大框', category: 'evidence', semantics: ['證據', '細節', '對比'], input: ['網頁', '圖'] },
    { id: 'mg-diagram:corner-bracket-frame', name: '取景角括號鎖定', category: 'evidence', semantics: ['強調', '鎖定', '證據'], input: ['網頁', '圖', 'V'] },
    { id: 'mg-diagram:highlighter-sweep', name: '螢光筆掃亮標註', category: 'annotation', semantics: ['強調', '引用', '金句'], input: ['網頁', '文'] },
    { id: 'mg-diagram:hand-drawn-ellipse', name: '手繪橢圓圈選', category: 'annotation', semantics: ['強調', '細節', '糾錯'], input: ['網頁', '圖', '文'] },
    { id: 'mg-diagram:strike-and-replace', name: '刪除線改字對照', category: 'annotation', semantics: ['轉折', '迷思翻轉', '糾錯'], input: ['文'] },
    { id: 'mg-diagram:schematic-flow', name: '一筆畫線稿示意圖', category: 'diagram', semantics: ['原理', '流程', '架構', '因果', '定義'], input: ['文'] },
    { id: 'mg-diagram:axis-rescale-shock', name: '數據衝破座標軸重縮放', category: 'data', semantics: ['數據衝擊', '轉折', '對比'], input: ['文'] },
    { id: 'mg-diagram:unit-grid-proportion', name: '10x10 單位方格比例', category: 'data', semantics: ['比例', '數據衝擊', '統計'], input: ['文'] },
    { id: 'mg-diagram:line-chart-story-draw', name: '折線故事畫線', category: 'data', semantics: ['趨勢', '時間軸', '數據衝擊'], input: ['文'] },
    { id: 'mg-diagram:metric-with-sparkline', name: '大指標卡與趨勢線', category: 'data', semantics: ['數據衝擊', '結論', '指標'], input: ['文'] },
    { id: 'mg-diagram:bezier-source-converge', name: '多源貝茲匯聚合併', category: 'data', semantics: ['整合', '因果', '總結'], input: ['文', '圖'] },
    { id: 'mg-diagram:step-timeline-vertical', name: '垂直步驟推進軸', category: 'data', semantics: ['步驟', '列舉', '流程'], input: ['文'] },
    { id: 'mg-diagram:before-after-slider', name: '拉桿前後對比', category: 'interaction', semantics: ['對比', '升級', '改善'], input: ['圖', '網頁'] },
    { id: 'mg-diagram:chat-message-flow', name: '對話氣泡流演示', category: 'interaction', semantics: ['問答', '示範', '情境'], input: ['文'] },
    { id: 'mg-diagram:palette-theme-ripple', name: '波紋全畫面換主題', category: 'interaction', semantics: ['轉折', '章節', '對比'], input: ['圖', '文'] },
  ];

  return {
    version: '6.0.0',
    PageCam,
    EditorialMarks,
    SchematicKit,
    DataStoryKit,
    InteractionKit,
    CATALOG,
  };
});
