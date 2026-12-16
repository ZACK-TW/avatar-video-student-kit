/**
 * mg-cards-ui-kit.js (v6.1)
 * 40 款零依賴、100% 確定性（純 frame 函數）卡片入場、界面劇劇場、多素材編排、節目包裝與收尾 MG 引擎（Browser Global + CommonJS）
 *
 * 統一渲染入口：MGCardsUIKit.render(ctx, w, h, frame, totalFrames, effectId, theme, opts)
 * 全部支援 ZANDCLASS_01 亮底和紙與暗底科技科普雙主題自動蒙皮。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGCardsUIKit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function outCubic(t) { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); }
  function inOutCubic(t) { const u = clamp(t, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function outExpo(t) { const u = clamp(t, 0, 1); return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u); }
  function outBack(t) { const u = clamp(t, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); }

  function mulberry32(seed) {
    let a = (seed | 0) || 7331;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normTheme(th = {}) {
    return {
      bg: th.bg || '#f5f0e4',
      cardBg: th.cardBg || '#faf7f0',
      ink: th.ink || '#1f2329',
      muted: th.muted || '#6b7280',
      accent: th.accent || '#b02e22',
      accent2: th.accent2 || '#2c6e8a',
      dark: Boolean(th.dark),
    };
  }

  function drawCard(ctx, x, y, w, h, th, opts = {}) {
    ctx.save();
    if (opts.shadow !== false) {
      ctx.shadowColor = th.dark ? 'rgba(0,0,0,0.45)' : 'rgba(20,24,34,0.14)';
      ctx.shadowBlur = opts.shadowBlur ?? 18;
      ctx.shadowOffsetY = opts.shadowY ?? 8;
    }
    ctx.fillStyle = opts.fill || th.cardBg;
    ctx.strokeStyle = opts.stroke || (th.dark ? 'rgba(255,255,255,0.16)' : 'rgba(31,35,41,0.18)');
    ctx.lineWidth = opts.lineWidth ?? 1.8;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, opts.radius ?? 12);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.stroke();
    if (opts.title) {
      ctx.fillStyle = opts.titleColor || th.ink;
      ctx.font = opts.titleFont || '700 18px "Noto Sans TC", sans-serif';
      ctx.fillText(opts.title, x + 18, y + 32);
    }
    if (opts.sub) {
      ctx.fillStyle = opts.subColor || th.muted;
      ctx.font = '500 13px "Noto Sans TC", sans-serif';
      ctx.fillText(opts.sub, x + 18, y + 54);
    }
    ctx.restore();
  }

  function drawMiniPhoto(ctx, x, y, w, h, idx, th) {
    const pals = [
      ['#2d4a66', '#d97757'], ['#3d5a45', '#e6b86a'], ['#5c3b52', '#d98c7a'],
      ['#243b53', '#62b0e8'], ['#4b3f35', '#c89b6d'], ['#2c3e50', '#16a085'],
    ];
    const [c1, c2] = pals[idx % pals.length];
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, c1); g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(x + w * 0.74, y + h * 0.3, Math.min(w, h) * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.24)';
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w * 0.36, y + h * 0.56);
    ctx.lineTo(x + w * 0.65, y + h * 0.78);
    ctx.lineTo(x + w, y + h * 0.45);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
    ctx.fill();
  }

  function drawCursor(ctx, x, y, clickP = 0, accent = '#b02e22') {
    ctx.save();
    if (clickP > 0 && clickP < 1) {
      ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.globalAlpha = 1 - clickP;
      ctx.beginPath(); ctx.arc(x, y, 8 + clickP * 26, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.translate(x, y);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#111318'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, 22); ctx.lineTo(6, 17); ctx.lineTo(11, 26); ctx.lineTo(14, 24); ctx.lineTo(9, 15); ctx.lineTo(17, 15);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  const RENDERERS = {
    // ======================== A. UI & Card Entrance (14) ========================
    'ui:deck-deal-flyin'(ctx, w, h, f, t, th) {
      const cols = 4, rows = 2, cw = 230, ch = 160, gx = 28, gy = 28;
      const sx = (w - (cols * cw + (cols - 1) * gx)) * 0.5;
      const sy = (h - (rows * ch + (rows - 1) * gy)) * 0.5;
      for (let i = 0; i < 8; i++) {
        const p = outExpo(clamp((t * 1.9 - i * 0.08), 0, 1));
        const tx = sx + (i % cols) * (cw + gx);
        const ty = sy + Math.floor(i / cols) * (ch + gy);
        const x = lerp(w * 0.08, tx, p);
        const y = lerp(h * 0.86, ty, p);
        const rot = lerp(-0.32 + i * 0.04, 0, p);
        const lift = Math.sin(p * Math.PI) * 26;
        ctx.save();
        ctx.translate(x + cw * 0.5, y + ch * 0.5 - lift);
        ctx.rotate(rot);
        drawCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, th, {
          shadowBlur: 14 + lift, shadowY: 6 + lift * 0.7,
          title: `模組 0${i + 1}`, sub: '物理發牌入位',
          stroke: i === 5 ? th.accent : undefined, lineWidth: i === 5 ? 3 : 1.8,
        });
        ctx.fillStyle = i === 5 ? th.accent : th.accent2;
        ctx.fillRect(-cw * 0.5 + 18, 22, (cw - 36) * (0.4 + (i % 4) * 0.18), 10);
        ctx.restore();
      }
    },

    'ui:card-stack-fan'(ctx, w, h, f, t, th) {
      const n = 7, cw = 260, ch = 330;
      const cx = w * 0.5, cy = h * 0.56;
      const fanP = outBack(clamp((t - 0.42) / 0.42, 0, 1));
      for (let i = 0; i < n; i++) {
        const dropP = outCubic(clamp((t * 2.8 - i * 0.1), 0, 1));
        if (dropP <= 0.01) continue;
        const idxOff = i - (n - 1) * 0.5;
        const ang = idxOff * 0.115 * fanP;
        const ox = idxOff * 42 * fanP;
        const oy = Math.abs(idxOff) * 14 * fanP + (1 - dropP) * 320;
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        ctx.rotate(ang);
        drawCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, th, {
          title: `配方卡 #0${i + 1}`, sub: '扇形展開落位',
          stroke: i === 3 ? th.accent : undefined, lineWidth: i === 3 ? 3 : 1.8,
        });
        drawMiniPhoto(ctx, -cw * 0.5 + 16, -ch * 0.5 + 70, cw - 32, ch - 110, i, th);
        ctx.restore();
      }
    },

    'ui:carousel-3d'(ctx, w, h, f, t, th) {
      const n = 8, rx = 380, ry = 92;
      const stepPhase = t * 4;
      const baseAngle = (Math.floor(stepPhase) + outCubic(clamp((stepPhase % 1) * 1.6, 0, 1))) * (Math.PI / 4);
      const cards = [];
      for (let i = 0; i < n; i++) {
        const a = baseAngle + (i / n) * Math.PI * 2;
        const z = Math.sin(a); // -1 back .. +1 front
        cards.push({ i, x: w * 0.5 + Math.cos(a) * rx, y: h * 0.5 + z * ry, z, sc: 0.62 + (z + 1) * 0.24 });
      }
      cards.sort((a, b) => a.z - b.z);
      cards.forEach((c) => {
        const cw = 210 * c.sc, ch = 260 * c.sc;
        ctx.save();
        ctx.globalAlpha = clamp(0.35 + (c.z + 1) * 0.36, 0.25, 1);
        drawCard(ctx, c.x - cw * 0.5, c.y - ch * 0.5, cw, ch, th, {
          title: `ITEM 0${c.i + 1}`, stroke: c.z > 0.85 ? th.accent : undefined, lineWidth: c.z > 0.85 ? 3 : 1.5,
        });
        drawMiniPhoto(ctx, c.x - cw * 0.5 + 12, c.y - ch * 0.5 + 48, cw - 24, ch - 68, c.i, th);
        ctx.restore();
      });
    },

    'ui:cloner-depth-echo'(ctx, w, h, f, t, th) {
      const spread = t < 0.5 ? outExpo(t * 2) : 1 - outExpo((t - 0.5) * 2);
      const snapBounce = t > 0.78 ? 1 + Math.sin(((t - 0.78) / 0.22) * Math.PI) * 0.08 : 1;
      const cw = 360, ch = 220;
      for (let i = 7; i >= 0; i--) {
        const frac = i / 7;
        const ox = -i * 28 * spread;
        const oy = -i * 18 * spread;
        const sc = (1 - frac * 0.22 * spread) * (i === 0 ? snapBounce : 1);
        ctx.save();
        ctx.globalAlpha = i === 0 ? 1 : (1 - frac * 0.82) * spread;
        ctx.translate(w * 0.54 + ox, h * 0.54 + oy);
        ctx.scale(sc, sc);
        drawCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, th, {
          title: i === 0 ? '主體焦點卡片' : '',
          sub: i === 0 ? '7 層縱深分身複印 → 加速吸回彈跳' : '',
          stroke: i === 0 ? th.accent : th.accent2,
          lineWidth: i === 0 ? 3 : 1.5,
        });
        ctx.restore();
      }
    },

    'ui:doc-park-left-pill-deal'(ctx, w, h, f, t, th) {
      const parkP = inOutCubic(clamp(t * 2.4, 0, 1));
      const docX = lerp(w * 0.22, -w * 0.14, parkP);
      const docSc = lerp(1.0, 0.9, parkP);
      ctx.save();
      ctx.translate(docX, h * 0.12); ctx.scale(docSc, docSc);
      drawCard(ctx, 0, 0, 620, 560, th, { title: '原始研究報告 · 2026', sub: '文件向左停靠 35%，騰出右側重點區' });
      for (let r = 0; r < 9; r++) {
        ctx.fillStyle = th.dark ? 'rgba(255,255,255,0.1)' : 'rgba(30,35,45,0.1)';
        ctx.fillRect(24, 92 + r * 44, 540 - (r % 3) * 80, 16);
      }
      ctx.restore();
      const pills = ['重點 01 · 確定性跳幀零誤差', '重點 02 · 字級時間錨點對拍', '重點 03 · 雙格式透明通道直出'];
      pills.forEach((txt, i) => {
        const pp = outBack(clamp((t - 0.28 - i * 0.16) * 3.2, 0, 1));
        if (pp <= 0.01) return;
        const px = w * 0.44 + (1 - pp) * 140;
        const py = h * (0.26 + i * 0.2);
        ctx.save(); ctx.globalAlpha = clamp(pp, 0, 1);
        drawCard(ctx, px, py, 560, 86, th, { radius: 43, stroke: i === 0 ? th.accent : th.ink, lineWidth: 2.4 });
        ctx.fillStyle = th.ink; ctx.font = '700 22px "Noto Sans TC", sans-serif';
        ctx.fillText(txt, px + 34, py + 51);
        ctx.restore();
      });
    },

    'ui:bento-wall-reveal'(ctx, w, h, f, t, th) {
      const tiles = [
        [0, 0, 2, 2, '核心引擎', th.accent], [2, 0, 2, 1, '81 款文字動效', th.accent2],
        [4, 0, 1, 2, '50 風格', '#39b58a'], [2, 1, 1, 1, '3DGS', '#d97706'],
        [3, 1, 1, 1, '紙雕', '#7c3aed'], [0, 2, 3, 1, '零依賴無頭 CDP 算繪管線', th.ink],
        [3, 2, 2, 1, '-14 LUFS 原聲', th.accent],
      ];
      const cw = 200, ch = 164, gap = 16;
      const ox = (w - (5 * cw + 4 * gap)) * 0.5, oy = (h - (3 * ch + 2 * gap)) * 0.5;
      tiles.forEach(([c, r, cs, rs, lbl, col], idx) => {
        const p = outCubic(clamp((t * 2.2 - idx * 0.12), 0, 1));
        const x = ox + c * (cw + gap), y = oy + r * (ch + gap);
        const tw = cs * cw + (cs - 1) * gap, thh = rs * ch + (rs - 1) * gap;
        ctx.save(); ctx.globalAlpha = 0.15 + 0.85 * p;
        drawCard(ctx, x, y, tw, thh, th, {
          fill: idx === 0 ? col : th.cardBg,
          stroke: p > 0.5 ? col : undefined, lineWidth: p > 0.5 ? 2.5 : 1.5,
          title: lbl, titleColor: idx === 0 ? '#ffffff' : th.ink,
        });
        ctx.restore();
      });
    },

    'ui:blueprint-wall-reveal'(ctx, w, h, f, t, th) {
      ctx.fillStyle = '#0f2036'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(130, 195, 255, 0.15)'; ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      const boxes = [
        [120, 100, 420, 240, 'MOD-A · INGEST'], [580, 100, 580, 240, 'MOD-B · TIMELINE ENGINE'],
        [120, 380, 660, 240, 'MOD-C · DETERMINISTIC STAGE'], [820, 380, 340, 240, 'MOD-D · QC GATE'],
      ];
      boxes.forEach(([x, y, bw, bh, lbl], i) => {
        const p = outCubic(clamp(t * 2.2 - i * 0.18, 0, 1));
        const perim = 2 * (bw + bh);
        ctx.save();
        ctx.strokeStyle = '#7cc4ff'; ctx.lineWidth = 2.2;
        ctx.setLineDash([perim * p, perim]);
        ctx.strokeRect(x, y, bw, bh);
        ctx.setLineDash([]);
        if (p > 0.5) {
          ctx.globalAlpha = (p - 0.5) * 2;
          ctx.fillStyle = 'rgba(124,196,255,0.08)'; ctx.fillRect(x, y, bw, bh);
          ctx.fillStyle = '#cbe7ff'; ctx.font = '700 18px monospace';
          ctx.fillText(lbl, x + 18, y + 34);
        }
        ctx.restore();
      });
    },

    'ui:integration-hub-map'(ctx, w, h, f, t, th) {
      const cx = w * 0.5, cy = h * 0.5;
      const flipP = outCubic(clamp(t * 2.8, 0, 1));
      const nodes = ['Whisper', 'GLSL v5', '3DGS', 'mgaudio', 'FFmpeg'];
      const cols = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6'];
      const r = 240;
      nodes.forEach((name, i) => {
        const ang = -Math.PI * 0.5 + (i / nodes.length) * Math.PI * 2;
        const nx = cx + Math.cos(ang) * r * 1.35, ny = cy + Math.sin(ang) * r * 0.85;
        const lp = outCubic(clamp((t - 0.25) * 2.6, 0, 1));
        ctx.save();
        ctx.strokeStyle = cols[i]; ctx.lineWidth = 3.5; ctx.globalAlpha = 0.78 * lp;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(lerp(cx, nx, lp), lerp(cy, ny, lp)); ctx.stroke();
        // Pulse dot traveling along tube
        if (lp > 0.8) {
          const pp = ((t * 2.4 + i * 0.2) % 1);
          ctx.fillStyle = '#ffffff'; ctx.beginPath();
          ctx.arc(lerp(cx, nx, pp), lerp(cy, ny, pp), 6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        const np = outBack(clamp((t - 0.18 - i * 0.05) * 3, 0, 1));
        if (np > 0.01) {
          ctx.translate(nx, ny); ctx.scale(np, np);
          drawCard(ctx, -68, -32, 136, 64, th, { stroke: cols[i], lineWidth: 2.5 });
          ctx.fillStyle = th.ink; ctx.font = '700 16px sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(name, 0, 6);
        }
        ctx.restore();
      });
      // Center hub flipping in
      ctx.save(); ctx.translate(cx, cy); ctx.scale(Math.max(0.05, Math.abs(Math.cos((1 - flipP) * Math.PI * 0.5))), 1);
      drawCard(ctx, -90, -54, 180, 108, th, { fill: th.accent, stroke: '#ffffff', lineWidth: 2.5 });
      ctx.fillStyle = '#ffffff'; ctx.font = '800 22px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('STUDIO v6', 0, 8);
      ctx.restore();
    },

    'ui:radial-wave'(ctx, w, h, f, t, th) {
      const cols = 17, rows = 9;
      const sx = w * 0.12, sy = h * 0.16, dx = (w * 0.76) / (cols - 1), dy = (h * 0.68) / (rows - 1);
      const cx = (cols - 1) * 0.5, cy = (rows - 1) * 0.5;
      const maxD = Math.hypot(cx, cy);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const d = Math.hypot(c - cx, r - cy) / maxD;
        const w1 = outBack(clamp((t * 2.2 - d * 0.75) * 2.5, 0, 1));
        const w2 = Math.exp(-Math.pow((1 - d) - (t - 0.45) * 2.2, 2) * 32);
        const rad = 6 + w1 * 7 + w2 * 9;
        ctx.fillStyle = w2 > 0.35 ? th.accent2 : (w1 > 0.5 ? th.accent : th.muted);
        ctx.globalAlpha = 0.2 + w1 * 0.75;
        ctx.beginPath(); ctx.arc(sx + c * dx, sy + r * dy, rad, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },

    'ui:value-stagger-gradient'(ctx, w, h, f, t, th) {
      const n = 16, bw = 42, gap = 16;
      const sx = (w - (n * bw + (n - 1) * gap)) * 0.5, baseY = h * 0.78;
      for (let i = 0; i < n; i++) {
        const frac = i / (n - 1);
        const p1 = outBack(clamp(t * 2.4 - frac * 0.65, 0, 1));
        const distC = Math.abs(frac - 0.5) * 2;
        const pulse = t > 0.55 ? Math.sin(clamp((t - 0.55 - distC * 0.25) * 5, 0, 1) * Math.PI) * 55 : 0;
        const bh = (80 + frac * 310) * p1 + pulse;
        ctx.fillStyle = `hsl(${lerp(12, 215, frac)}, 68%, ${th.dark ? 58 : 48}%)`;
        ctx.globalAlpha = 0.35 + 0.65 * p1;
        ctx.beginPath(); ctx.roundRect(sx + i * (bw + gap), baseY - bh, bw, bh, 8); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },

    'ui:research-card-stack'(ctx, w, h, f, t, th) {
      const papers = ['Attention Is All You Need', 'Deterministic Video Synthesis', '3D Gaussian Splatting', 'Zero-Dependency WebGL2 MG'];
      const step = Math.min(papers.length - 1, Math.floor(t * papers.length));
      for (let i = 0; i <= step; i++) {
        const depth = step - i;
        const localP = i === step ? outCubic(clamp((t * papers.length - i) * 2.2, 0, 1)) : 1;
        const cw = 640, ch = 260;
        const x = w * 0.5 - cw * 0.5 + (1 - localP) * 180 - depth * 18;
        const y = h * 0.5 - ch * 0.5 + (1 - localP) * 120 - depth * 22;
        ctx.save();
        ctx.globalAlpha = clamp(1 - depth * 0.26, 0.22, 1) * localP;
        drawCard(ctx, x, y, cw, ch, th, {
          title: `PAPER 0${i + 1} · ${papers[i]}`,
          sub: depth === 0 ? '焦點論文清晰呈現，下層卡片隨堆疊深度自動壓暗退讓' : '已歸檔至底層堆疊',
          stroke: depth === 0 ? th.accent : undefined, lineWidth: depth === 0 ? 3 : 1.5,
        });
        ctx.restore();
      }
    },

    'ui:page-waterfall-wall'(ctx, w, h, f, t, th) {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.transform(1, -0.08, 0.14, 0.92, 0, 0);
      ctx.translate(-w * 0.5, -h * 0.5);
      const cols = 4, cw = 250, ch = 170, gap = 22;
      const sx = (w - (cols * cw + (cols - 1) * gap)) * 0.5;
      for (let c = 0; c < cols; c++) {
        const dir = c % 2 === 0 ? -1 : 1;
        const speed = 260 + (c % 2) * 80;
        for (let r = -1; r < 6; r++) {
          const yy = ((r * (ch + gap) + dir * t * speed) % (6 * (ch + gap)) + 6 * (ch + gap)) % (6 * (ch + gap)) - ch;
          drawCard(ctx, sx + c * (cw + gap), yy, cw, ch, th, { shadow: false });
          drawMiniPhoto(ctx, sx + c * (cw + gap) + 12, yy + 12, cw - 24, ch - 46, c * 3 + r + 5, th);
        }
      }
      ctx.restore();
    },

    'ui:row-embed'(ctx, w, h, f, t, th) {
      const rows = ['音訊預剪與字級時間軸', '語意選卡與版式輪換閘', '零依賴 MG 確定性算繪', '全風格總閘與 7 維評審'];
      const rw = 740, rh = 92, sx = (w - rw) * 0.5, sy = 140;
      rows.forEach((txt, i) => {
        const p = outCubic(clamp(t * 2.6 - i * 0.22, 0, 1));
        if (p <= 0.01) return;
        const y = sy + i * (rh + 18) - (1 - p) * 68;
        const scY = lerp(0.55, 1, p);
        ctx.save();
        ctx.translate(sx + rw * 0.5, y + rh * 0.5);
        ctx.scale(lerp(1.06, 1, p), scY);
        ctx.globalAlpha = p;
        drawCard(ctx, -rw * 0.5, -rh * 0.5, rw, rh, th, { title: txt, sub: `ROW 0${i + 1} · 3D 降落嵌合` });
        // Glowing seam flash on landing
        const seam = Math.exp(-Math.pow((p - 0.88) * 10, 2));
        if (seam > 0.05) {
          ctx.fillStyle = th.accent; ctx.globalAlpha = seam;
          ctx.fillRect(-rw * 0.5 + 8, rh * 0.5 - 4, rw - 16, 4);
        }
        ctx.restore();
      });
    },

    'ui:list-stack-press'(ctx, w, h, f, t, th) {
      const count = 5;
      const shown = Math.min(count, Math.floor(t * (count + 0.8)) + 1);
      const frac = (t * (count + 0.8)) % 1;
      const squash = Math.sin(clamp(frac * 3, 0, 1) * Math.PI) * 0.05;
      ctx.save();
      ctx.translate(w * 0.44, h * 0.78);
      ctx.scale(1 + squash, 1 - squash);
      for (let i = 0; i < shown; i++) {
        const lp = i === shown - 1 ? outExpo(clamp(frac * 2.5, 0, 1)) : 1;
        const y = -i * 78 - 70 + (1 - lp) * 260;
        drawCard(ctx, -280, y, 560, 64, th, { title: `交付檢核項目 #0${i + 1}`, stroke: i === shown - 1 ? th.accent : undefined });
      }
      ctx.restore();
      // Live jumping counter badge
      drawCard(ctx, w * 0.76, h * 0.36, 170, 140, th, { fill: th.accent });
      ctx.fillStyle = '#fff'; ctx.font = '900 68px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`0${shown}`, w * 0.76 + 85, h * 0.36 + 94);
    },

    // ======================== B. UI Theater (8) ========================
    'theater:agent-terminal-chain'(ctx, w, h, f, t, th) {
      const tx = 140, ty = 84, tw = w - 280, thh = h - 168;
      ctx.fillStyle = '#11141c'; ctx.strokeStyle = '#334155'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(tx, ty, tw, thh, 14); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e2433'; ctx.fillRect(tx, ty, tw, 38);
      ['#ef4444', '#f59e0b', '#22c55e'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(tx + 22 + i * 18, ty + 19, 5.5, 0, Math.PI * 2); ctx.fill(); });
      const lines = [
        { at: 0.05, col: '#38bdf8', txt: '$ node v2_cli.mjs preflight video.project.json --compact' },
        { at: 0.22, col: '#94a3b8', txt: '  [tool] scanning 12 shots, semantic tags & beat tail guards...' },
        { at: 0.40, col: '#4ade80', txt: '  + [preflight] PASS | shots=12 | fails=0 | warns=0' },
        { at: 0.56, col: '#fbbf24', txt: '  ~ diff: S04 switched to mg-diagram:axis-rescale-shock' },
        { at: 0.74, col: '#a78bfa', txt: '  ✓ [final-qc] PASS | totalScore=96.4 / 100 (0 hardFails)' },
      ];
      ctx.font = '600 19px Consolas, monospace';
      lines.forEach((ln, idx) => {
        if (t < ln.at) return;
        const cp = clamp((t - ln.at) * 8, 0, 1);
        const chars = idx === 0 ? Math.floor(ln.txt.length * cp) : ln.txt.length;
        ctx.fillStyle = ln.col;
        ctx.fillText(ln.txt.slice(0, chars), tx + 28, ty + 88 + idx * 54);
      });
    },

    'theater:ai-chat-composer'(ctx, w, h, f, t, th) {
      const prompt = '請用 ZANDCLASS_01 風格做一支 90 秒科普片';
      const typed = Math.floor(prompt.length * clamp(t * 2.4, 0, 1));
      const sent = t > 0.48;
      // Pill input bar
      drawCard(ctx, w * 0.16, h * 0.22, w * 0.68, 78, th, { radius: 39, stroke: sent ? th.accent : undefined, lineWidth: 2.5 });
      ctx.fillStyle = th.ink; ctx.font = '600 22px "Noto Sans TC", sans-serif';
      ctx.fillText(prompt.slice(0, typed) + (t < 0.45 && Math.floor(f / 8) % 2 ? '|' : ''), w * 0.16 + 34, h * 0.22 + 47);
      // Morphing voice -> send button
      ctx.fillStyle = sent ? th.accent : th.ink;
      ctx.beginPath(); ctx.arc(w * 0.84 - 38, h * 0.22 + 39, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.font = '700 18px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(sent ? '↑' : '●', w * 0.84 - 38, h * 0.22 + 45);
      ctx.textAlign = 'left';
      // Streamed response card
      if (sent) {
        const rp = outCubic(clamp((t - 0.5) * 2.5, 0, 1));
        const reply = '已完成校訂 SRT 與字級 timing.json，並輸出 3 張 Style Frames 與 Pilot Shot 首鏡打樣，請確認後開工。';
        const rc = Math.floor(reply.length * clamp((t - 0.54) * 2.8, 0, 1));
        ctx.save(); ctx.globalAlpha = rp;
        drawCard(ctx, w * 0.16, h * 0.40, w * 0.68, 220, th, { title: 'Antigravity Studio v6', sub: '流式回應生成中...' });
        ctx.fillStyle = th.ink; ctx.font = '500 21px "Noto Sans TC", sans-serif';
        ctx.fillText(reply.slice(0, Math.min(24, rc)), w * 0.16 + 24, h * 0.40 + 108);
        if (rc > 24) ctx.fillText(reply.slice(24, rc), w * 0.16 + 24, h * 0.40 + 144);
        ctx.restore();
      }
    },

    'theater:glass-code-walk'(ctx, w, h, f, t, th) {
      const code = [
        'const cam = MGStageKit.CameraRig.eval(frame, { mode: "push-in" });',
        'const anchor = timing.frameOf(0, "暴增");',
        'const st = MGStageKit.DemoteMachine.stateAt(frame, beatSpec);',
        'MGDiagramKit.DataStoryKit.axisRescaleShock(ctx, rect, data, p);',
        'MGStageKit.HeroHighlight.drawGlow(ctx, cx, cy, 180, theme.accent);',
      ];
      const active = Math.min(code.length - 1, Math.floor(t * code.length));
      const bx = 110, by = 120, bw = w - 220, bh = h - 240;
      ctx.fillStyle = '#0f1320'; ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 18); ctx.fill(); ctx.stroke();
      ctx.font = '600 19px Consolas, monospace';
      code.forEach((ln, i) => {
        const yy = by + 76 + i * 74;
        const isHi = i === active;
        if (isHi) {
          ctx.fillStyle = 'rgba(139, 92, 246, 0.24)';
          ctx.fillRect(bx + 18, yy - 30, bw - 36, 48);
          ctx.fillStyle = '#a78bfa'; ctx.fillRect(bx + 18, yy - 30, 5, 48);
        }
        ctx.fillStyle = isHi ? '#ffffff' : 'rgba(148, 163, 184, 0.36)';
        ctx.fillText(`${i + 1}  ${ln}`, bx + 38, yy);
      });
    },

    'theater:voice-waveform-live'(ctx, w, h, f, t, th) {
      const bars = 64, pillW = 760, pillH = 148;
      const collapse = t > 0.82 ? 1 - outCubic((t - 0.82) / 0.18) : 1;
      const curW = lerp(120, pillW, collapse);
      drawCard(ctx, (w - curW) * 0.5, (h - pillH) * 0.5, curW, pillH, th, { radius: 74, stroke: th.accent, lineWidth: 3 });
      const speaking = (t > 0.08 && t < 0.42) || (t > 0.52 && t < 0.82);
      const bw = (curW - 80) / bars;
      for (let i = 0; i < bars; i++) {
        const env = Math.sin((i / (bars - 1)) * Math.PI);
        const amp = speaking ? (0.15 + 0.85 * Math.abs(Math.sin(i * 0.48 - t * 24)) * env) : 0.08;
        const bh = Math.max(6, amp * 92 * collapse);
        ctx.fillStyle = i > bars * 0.3 && i < bars * 0.7 ? th.accent : th.ink;
        ctx.beginPath(); ctx.roundRect((w - curW) * 0.5 + 40 + i * bw, h * 0.5 - bh * 0.5, Math.max(3, bw * 0.55), bh, 3); ctx.fill();
      }
    },

    'theater:autolayout-gap-dial'(ctx, w, h, f, t, th) {
      const gap = Math.round(12 + Math.sin(t * Math.PI) * 56);
      const bw = 190, bh = 160, n = 4;
      const totalW = n * bw + (n - 1) * gap;
      const sx = (w - totalW) * 0.5, sy = h * 0.42;
      for (let i = 0; i < n; i++) {
        const x = sx + i * (bw + gap);
        drawCard(ctx, x, sy, bw, bh, th, { title: `Block 0${i + 1}`, stroke: th.accent2, lineWidth: 2 });
        if (i < n - 1) {
          ctx.fillStyle = 'rgba(176, 46, 34, 0.16)';
          ctx.fillRect(x + bw, sy + 10, gap, bh - 20);
        }
      }
      drawCard(ctx, w * 0.5 - 110, h * 0.16, 220, 64, th, { fill: th.accent, radius: 32 });
      ctx.fillStyle = '#fff'; ctx.font = '800 26px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`GAP: ${gap}px`, w * 0.5, h * 0.16 + 41);
    },

    'theater:chip-grid-select'(ctx, w, h, f, t, th) {
      const labels = ['傳統模板', '隨機生片', '確定性 MG', '手動剪輯', '靜態簡報'];
      const selected = 2;
      const clicked = t > 0.5;
      labels.forEach((lbl, i) => {
        const row = i < 3 ? 0 : 1, col = i < 3 ? i : i - 3;
        const cnt = row === 0 ? 3 : 2;
        const cw = 240, ch = 84, gap = 28;
        const sx = (w - (cnt * cw + (cnt - 1) * gap)) * 0.5;
        const x = sx + col * (cw + gap), y = h * 0.34 + row * 124;
        const isSel = clicked && i === selected;
        const sc = isSel ? 1 + Math.sin(clamp((t - 0.5) * 6, 0, 1) * Math.PI) * 0.08 : 1;
        ctx.save();
        ctx.globalAlpha = clicked && !isSel ? 0.28 : outCubic(clamp(t * 3 - i * 0.1, 0, 1));
        ctx.translate(x + cw * 0.5, y + ch * 0.5); ctx.scale(sc, sc);
        drawCard(ctx, -cw * 0.5, -ch * 0.5, cw, ch, th, { radius: 42, fill: isSel ? th.ink : th.cardBg, stroke: isSel ? th.accent : undefined, lineWidth: isSel ? 3 : 1.8 });
        ctx.fillStyle = isSel ? '#ffffff' : th.ink; ctx.font = '700 22px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(lbl, 0, 8);
        ctx.restore();
      });
    },

    'theater:picker-carousel'(ctx, w, h, f, t, th) {
      const items = ['水墨暈染', '孔版印刷', '3D 紙雕微縮', '手繪沸騰線', '貼紙人科普', '一筆畫線條', '賽博 HUD'];
      const scroll = t * 4;
      const focusIdx = Math.floor(scroll) + outCubic(clamp((scroll % 1) * 1.6, 0, 1));
      // Fixed center focus pill
      drawCard(ctx, w * 0.25, h * 0.5 - 46, w * 0.5, 92, th, { radius: 46, stroke: th.accent, lineWidth: 3 });
      items.forEach((lbl, i) => {
        const dist = i - focusIdx;
        if (Math.abs(dist) > 2.6) return;
        const yy = h * 0.5 + dist * 96;
        const alpha = clamp(1 - Math.abs(dist) * 0.38, 0.12, 1);
        const sc = clamp(1.12 - Math.abs(dist) * 0.18, 0.72, 1.12);
        ctx.save(); ctx.globalAlpha = alpha; ctx.translate(w * 0.5, yy); ctx.scale(sc, sc);
        ctx.fillStyle = Math.abs(dist) < 0.35 ? th.accent : th.ink;
        ctx.font = '800 34px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(lbl, 0, 12);
        ctx.restore();
      });
    },

    'theater:segmented-thumb'(ctx, w, h, f, t, th) {
      const segs = ['草稿 Q1', '標準 Q2', '終算 Q3'];
      const pw = 660, ph = 98, px = (w - pw) * 0.5, py = (h - ph) * 0.5;
      drawCard(ctx, px, py, pw, ph, th, { radius: 49, fill: th.dark ? '#1b202e' : '#e5dfd1' });
      const activeIdx = t < 0.35 ? 0 : (t < 0.7 ? 1 : 2);
      const thumbPos = t < 0.35 ? 0 : (t < 0.7 ? outBack(clamp((t - 0.35) * 4, 0, 1)) : 1 + outBack(clamp((t - 0.7) * 4, 0, 1)));
      const sw = (pw - 16) / 3;
      drawCard(ctx, px + 8 + thumbPos * sw, py + 8, sw, ph - 16, th, { radius: 41, fill: th.accent });
      segs.forEach((s, i) => {
        ctx.fillStyle = i === activeIdx ? '#ffffff' : th.ink;
        ctx.font = '800 24px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(s, px + 8 + (i + 0.5) * sw, py + ph * 0.5 + 9);
      });
      drawCursor(ctx, px + 8 + (thumbPos + 0.5) * sw, py + ph * 0.5 + 18, (t * 3) % 1, th.accent);
    },

    // ======================== C. Multi-Media Composition (9) ========================
    'media:pop-in-stack'(ctx, w, h, f, t, th) {
      const rng = mulberry32(99);
      for (let i = 0; i < 4; i++) {
        const p = outBack(clamp(t * 2.2 - i * 0.22, 0, 1));
        if (p <= 0.01) continue;
        const rot = (rng() - 0.5) * 0.22;
        const ox = (i - 1.5) * 110, oy = (i % 2 === 0 ? -24 : 28);
        ctx.save();
        ctx.translate(w * 0.5 + ox, h * 0.5 + oy); ctx.rotate(rot); ctx.scale(lerp(0.76, 1, p), lerp(0.76, 1, p));
        ctx.globalAlpha = clamp(p, 0, 1);
        drawCard(ctx, -180, -135, 360, 270, th, { fill: '#ffffff', radius: 6 });
        drawMiniPhoto(ctx, -166, -121, 332, 224, i, th);
        ctx.restore();
      }
    },

    'media:news-card-desk'(ctx, w, h, f, t, th) {
      const p1 = outCubic(clamp(t * 2.5, 0, 1));
      const ul = outCubic(clamp((t - 0.35) * 3, 0, 1));
      ctx.save(); ctx.translate(w * 0.48, h * 0.5 + (1 - p1) * 120); ctx.rotate(-0.035);
      drawCard(ctx, -340, -180, 680, 360, th, { fill: '#faf7f0', title: 'THE DAILY TECH · 2026', sub: 'BREAKING REPORT' });
      ctx.fillStyle = '#1f2329'; ctx.font = '800 32px "Noto Serif TC", serif';
      ctx.fillText('編程式影片正式進入全自動量化品管時代', -308, -20);
      ctx.fillStyle = th.accent; ctx.fillRect(-308, -8, 600 * ul, 6);
      for (let r = 0; r < 4; r++) { ctx.fillStyle = 'rgba(30,35,45,0.14)'; ctx.fillRect(-308, 30 + r * 30, 560 - r * 45, 14); }
      ctx.restore();
    },

    'media:filmstrip-conveyor'(ctx, w, h, f, t, th) {
      const stripY = h * 0.24, stripH = h * 0.52;
      ctx.fillStyle = '#14161c'; ctx.fillRect(0, stripY, w, stripH);
      const offset = t * 620;
      for (let sx = -40; sx < w + 40; sx += 36) {
        const px = ((sx - offset) % (w + 80) + (w + 80)) % (w + 80) - 40;
        ctx.fillStyle = '#e5e0d4'; ctx.fillRect(px, stripY + 12, 16, 12); ctx.fillRect(px, stripY + stripH - 24, 16, 12);
      }
      for (let i = 0; i < 6; i++) {
        const fx = i * 340 - offset * 0.8 + 120;
        drawMiniPhoto(ctx, fx, stripY + 38, 300, stripH - 76, i, th);
      }
    },

    'media:timeline-photo-strip'(ctx, w, h, f, t, th) {
      const years = ['2022', '2023', '2024', '2025', '2026'];
      const pan = inOutCubic(t) * 680;
      ctx.strokeStyle = th.accent; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, h * 0.72); ctx.lineTo(w, h * 0.72); ctx.stroke();
      years.forEach((yr, i) => {
        const cx = 240 + i * 360 - pan;
        ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(cx, h * 0.72, 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = th.ink; ctx.font = '800 22px monospace'; ctx.textAlign = 'center';
        ctx.fillText(yr, cx, h * 0.72 + 36);
        drawCard(ctx, cx - 130, h * 0.22, 260, 290, th);
        drawMiniPhoto(ctx, cx - 116, h * 0.22 + 16, 232, 210, i, th);
      });
    },

    'media:gallery-wall-dolly'(ctx, w, h, f, t, th) {
      const pan = inOutCubic(t) * 520;
      for (let i = 0; i < 5; i++) {
        const x = 120 + i * 340 - pan;
        const isHero = i === 2;
        const sc = isHero ? lerp(1, 1.12, outCubic(clamp((t - 0.4) * 2.5, 0, 1))) : 1;
        ctx.save(); ctx.translate(x + 130, h * 0.5); ctx.scale(sc, sc);
        drawCard(ctx, -130, -170, 260, 340, th, { stroke: isHero ? th.accent : th.ink, lineWidth: isHero ? 4 : 2 });
        drawMiniPhoto(ctx, -112, -152, 224, 260, i, th);
        ctx.restore();
      }
    },

    'media:rack-focus-pair'(ctx, w, h, f, t, th) {
      const focusRight = inOutCubic(clamp((t - 0.35) * 2.6, 0, 1));
      const drawHalf = (x, idx, activeAmt, label) => {
        ctx.save();
        ctx.globalAlpha = lerp(0.38, 1.0, activeAmt);
        const sc = lerp(0.94, 1.04, activeAmt);
        ctx.translate(x + 240, h * 0.5); ctx.scale(sc, sc);
        drawCard(ctx, -240, -190, 480, 380, th, { stroke: activeAmt > 0.5 ? th.accent : undefined, lineWidth: activeAmt > 0.5 ? 3.5 : 1.5 });
        drawMiniPhoto(ctx, -224, -174, 448, 290, idx, th);
        ctx.fillStyle = th.ink; ctx.font = '700 22px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(label, 0, 156);
        ctx.restore();
      };
      drawHalf(120, 0, 1 - focusRight, '前景焦點 A');
      drawHalf(w - 600, 3, focusRight, '切換焦點 B');
    },

    'media:grid-to-hero'(ctx, w, h, f, t, th) {
      const p = inOutCubic(clamp((t - 0.32) / 0.55, 0, 1));
      const cols = 3, rows = 2, cw = 320, ch = 220, gap = 24;
      const sx = (w - (cols * cw + 2 * gap)) * 0.5, sy = (h - (rows * ch + gap)) * 0.5;
      for (let i = 0; i < 6; i++) {
        if (i === 4) continue;
        ctx.save(); ctx.globalAlpha = 1 - p;
        const x = sx + (i % 3) * (cw + gap), y = sy + Math.floor(i / 3) * (ch + gap);
        drawCard(ctx, x, y, cw, ch, th); drawMiniPhoto(ctx, x + 10, y + 10, cw - 20, ch - 20, i, th);
        ctx.restore();
      }
      // Hero tile #4 expands to full viewport
      const hx = lerp(sx + 1 * (cw + gap), 48, p), hy = lerp(sy + 1 * (ch + gap), 48, p);
      const hw = lerp(cw, w - 96, p), hh = lerp(ch, h - 96, p);
      drawCard(ctx, hx, hy, hw, hh, th, { stroke: th.accent, lineWidth: 3 });
      drawMiniPhoto(ctx, hx + 12, hy + 12, hw - 24, hh - 24, 4, th);
    },

    'media:split-60-40-story'(ctx, w, h, f, t, th) {
      const leftW = w * 0.56;
      drawCard(ctx, 48, 64, leftW - 64, h - 128, th, { stroke: th.accent, lineWidth: 2.5 });
      drawMiniPhoto(ctx, 64, 80, leftW - 96, h - 160, 1, th);
      const pts = ['01 · 畫面左 60% 承載實證素材', '02 · 右 40% 依旁白逐條接力', '03 · 視覺重心明確不互搶'];
      pts.forEach((txt, i) => {
        const p = outCubic(clamp(t * 2.6 - i * 0.24, 0, 1));
        if (p <= 0.01) return;
        ctx.save(); ctx.globalAlpha = p;
        drawCard(ctx, leftW + 16 + (1 - p) * 40, 140 + i * 145, w - leftW - 64, 112, th, { title: txt, sub: '60/40 非對稱敘事版型' });
        ctx.restore();
      });
    },

    'media:bed-echo-blur'(ctx, w, h, f, t, th) {
      // Soft atmospheric echoed bed
      ctx.save(); ctx.globalAlpha = 0.35; drawMiniPhoto(ctx, -40, -40, w + 80, h + 80, 2, th); ctx.restore();
      ctx.fillStyle = th.dark ? 'rgba(10,12,18,0.62)' : 'rgba(245,240,228,0.58)'; ctx.fillRect(0, 0, w, h);
      const sc = lerp(1.0, 1.05, t);
      ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(sc, sc);
      drawCard(ctx, -380, -220, 760, 440, th, { stroke: '#ffffff', lineWidth: 4 });
      drawMiniPhoto(ctx, -366, -206, 732, 412, 2, th);
      ctx.restore();
    },

    // ======================== D. Host, Packaging, Social & Outro (9) ========================
    'host:lower-third-nameplate'(ctx, w, h, f, t, th) {
      const p = t < 0.78 ? outCubic(clamp(t * 3.2, 0, 1)) : 1 - outCubic((t - 0.78) / 0.22);
      const bx = 76, by = h - 180;
      ctx.save();
      ctx.fillStyle = th.accent; ctx.fillRect(bx, by, 10, 92 * p);
      if (p > 0.1) {
        const bw = 380 * p;
        drawCard(ctx, bx + 14, by, bw, 92, th, { radius: 8 });
        ctx.save(); ctx.beginPath(); ctx.rect(bx + 14, by, bw, 92); ctx.clip();
        ctx.fillStyle = th.ink; ctx.font = '800 28px "Noto Sans TC", sans-serif'; ctx.fillText('林知行 Dr. Lin', bx + 34, by + 40);
        ctx.fillStyle = th.muted; ctx.font = '500 17px "Noto Sans TC", sans-serif'; ctx.fillText('編程式視覺導演 · ZANDCLASS', bx + 34, by + 72);
        ctx.restore();
      }
      ctx.restore();
    },

    'host:chevron-lower-third'(ctx, w, h, f, t, th) {
      const p = outCubic(clamp(t * 3, 0, 1));
      const bx = 76, by = h - 170;
      drawCard(ctx, bx, by, 440 * p, 84, th, { radius: 42, stroke: th.accent, lineWidth: 2.5 });
      if (p > 0.4) {
        ctx.fillStyle = th.ink; ctx.font = '800 26px "Noto Sans TC", sans-serif';
        ctx.fillText('主講人 · 視覺實驗室', bx + 32, by + 51);
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = th.accent;
          ctx.globalAlpha = clamp((t * 4 - 0.5 - i * 0.25), 0.2, 1);
          ctx.font = '900 26px monospace'; ctx.fillText('›', bx + 356 + i * 18, by + 50);
        }
        ctx.globalAlpha = 1;
      }
    },

    'host:shrink-to-chip'(ctx, w, h, f, t, th) {
      const p = inOutCubic(clamp((t - 0.22) / 0.45, 0, 1));
      // Evidence content fades in once host yields to corner chip
      ctx.save(); ctx.globalAlpha = p;
      drawCard(ctx, 220, 90, w - 300, h - 180, th, { title: '實證內容接管主舞台', sub: '真人出鏡自動縮為左下角常駐圓形頭像章' });
      drawMiniPhoto(ctx, 240, 165, w - 340, h - 275, 4, th);
      ctx.restore();
      // Host frame shrinking to corner avatar chip
      const cx = lerp(w * 0.5, 118, p), cy = lerp(h * 0.5, h - 118, p);
      const r = lerp(240, 68, p);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      drawMiniPhoto(ctx, cx - r, cy - r, r * 2, r * 2, 0, th);
      ctx.restore();
      ctx.strokeStyle = th.accent; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    },

    'host:chapter-hud-bar'(ctx, w, h, f, t, th) {
      // Top capsule HUD
      drawCard(ctx, 44, 34, 340, 48, th, { radius: 24, stroke: th.accent, lineWidth: 2 });
      ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(70, 58, 7, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = th.ink; ctx.font = '700 17px "Noto Sans TC", sans-serif';
      ctx.fillText('CH.02 · 核心機制拆解', 90, 64);
      // Center chapter title reveal
      const p = outCubic(clamp(t * 2.6, 0, 1));
      ctx.save(); ctx.globalAlpha = p;
      ctx.fillStyle = th.accent; ctx.font = '900 92px monospace'; ctx.textAlign = 'center';
      ctx.fillText('02', w * 0.5, h * 0.44);
      ctx.fillStyle = th.ink; ctx.font = '800 48px "Noto Sans TC", sans-serif';
      ctx.fillText('為什麼確定性優於隨機生成？', w * 0.5, h * 0.56);
      ctx.restore();
      // Bottom segmented chapter progress bar (4 chapters)
      const chs = ['01 問題背景', '02 核心機制', '03 量化實測', '04 落地總結'];
      const bw = w / chs.length;
      chs.forEach((c, i) => {
        const x = i * bw;
        ctx.fillStyle = th.dark ? '#181c28' : '#e5dfd1'; ctx.fillRect(x + 2, h - 44, bw - 4, 40);
        const fillW = i < 1 ? (bw - 4) : (i === 1 ? (bw - 4) * t : 0);
        ctx.fillStyle = th.accent; ctx.fillRect(x + 2, h - 44, fillW, 40);
        ctx.fillStyle = i <= 1 ? '#ffffff' : th.ink; ctx.font = '700 15px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(c, x + bw * 0.5, h - 18);
      });
    },

    'host:danmu-praise'(ctx, w, h, f, t, th) {
      const msgs = [
        { txt: '「這段圖解終於讓我秒懂！」', side: -1, y: 180, hero: false },
        { txt: '「每幀都是程式碼畫的太扯了🔥」', side: 1, y: 290, hero: true },
        { txt: '「收藏起來當教材範本」', side: -1, y: 400, hero: false },
        { txt: '「音畫卡點超絲滑！」', side: 1, y: 500, hero: false },
      ];
      msgs.forEach((m, i) => {
        const p = outBack(clamp(t * 2.6 - i * 0.2, 0, 1));
        if (p <= 0.01) return;
        const bx = m.side < 0 ? lerp(-340, 140, p) : lerp(w + 60, w - 580, p);
        drawCard(ctx, bx, m.y, 440, 68, th, { radius: 34, fill: m.hero ? th.accent : th.cardBg });
        ctx.fillStyle = m.hero ? '#ffffff' : th.ink; ctx.font = '700 20px "Noto Sans TC", sans-serif';
        ctx.fillText(m.txt, bx + 28, m.y + 42);
      });
    },

    'host:social-follow-card'(ctx, w, h, f, t, th) {
      const p = outBack(clamp(t * 2.5, 0, 1));
      const clicked = t > 0.58;
      ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(p, p);
      drawCard(ctx, -290, -140, 580, 280, th, { radius: 22 });
      ctx.fillStyle = th.accent2; ctx.beginPath(); ctx.arc(-200, -40, 44, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = th.ink; ctx.font = '800 28px "Noto Sans TC", sans-serif'; ctx.fillText('ZANDCLASS Studio', -132, -46);
      ctx.fillStyle = th.muted; ctx.font = '500 17px monospace'; ctx.fillText(`@zandclass · ${clicked ? '12,481' : '12,480'} Followers`, -132, -14);
      // Follow button flipping state
      ctx.fillStyle = clicked ? '#2ea043' : th.accent;
      ctx.beginPath(); ctx.roundRect(110, -64, 148, 48, 24); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '700 18px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(clicked ? '✓ 已關注' : '+ 關注', 184, -34);
      ctx.textAlign = 'left';
      ctx.fillStyle = th.ink; ctx.font = '500 18px "Noto Sans TC", sans-serif';
      ctx.fillText('每週拆解深度知識與編程式動態視覺設計。', -244, 72);
      ctx.restore();
      const cx = lerp(w * 0.72, w * 0.5 + 184, outCubic(clamp(t * 1.8, 0, 1)));
      const cy = lerp(h * 0.72, h * 0.5 - 38, outCubic(clamp(t * 1.8, 0, 1)));
      drawCursor(ctx, cx, cy, clicked ? clamp((t - 0.58) * 4, 0, 1) : 0, th.accent);
    },

    'outro:logo-ring-lockup'(ctx, w, h, f, t, th) {
      const shrinkP = outExpo(clamp(t * 2.2, 0, 1));
      const shiftP = inOutCubic(clamp((t - 0.45) * 2.8, 0, 1));
      const cx = lerp(w * 0.5, w * 0.36, shiftP), cy = h * 0.5;
      const r = lerp(240, 46, shrinkP);
      ctx.strokeStyle = th.accent; ctx.lineWidth = lerp(22, 10, shrinkP);
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      if (shiftP > 0.1) {
        ctx.save(); ctx.globalAlpha = shiftP;
        ctx.fillStyle = th.ink; ctx.font = '900 58px sans-serif';
        ctx.fillText('ZANDCLASS', cx + 76 + (1 - shiftP) * 32, cy + 20);
        ctx.restore();
      }
    },

    'outro:ui-strip-away'(ctx, w, h, f, t, th) {
      const evap = outCubic(clamp(t * 1.8, 0, 1));
      const cx = w * 0.5, cy = h * 0.5;
      // Outer chrome evaporating outward
      if (evap < 0.95) {
        ctx.save(); ctx.globalAlpha = 1 - evap;
        drawCard(ctx, 80 - evap * 80, 64, 240, h - 128, th, { title: 'Sidebar' });
        drawCard(ctx, w - 320 + evap * 80, 64, 240, h - 128, th, { title: 'Inspector' });
        drawCard(ctx, 350, 64 - evap * 60, w - 700, 90, th, { title: 'Toolbar' });
        ctx.restore();
      }
      // Core publish CTA button gliding to center & morphing to brand badge
      const bx = lerp(w - 220, cx, evap), by = lerp(110, cy, evap);
      const sc = lerp(1.0, 1.45, evap);
      ctx.save(); ctx.translate(bx, by); ctx.scale(sc, sc);
      drawCard(ctx, -110, -34, 220, 68, th, { radius: 34, fill: th.accent });
      ctx.fillStyle = '#ffffff'; ctx.font = '800 22px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(evap > 0.65 ? 'STUDIO v6' : 'PUBLISH →', 0, 8);
      ctx.restore();
    },

    'outro:group-photo-launch'(ctx, w, h, f, t, th) {
      const p = outExpo(clamp(t * 1.8, 0, 1));
      const ring = 8;
      for (let i = 0; i < ring; i++) {
        const ang = (i / ring) * Math.PI * 2;
        const dist = lerp(580, 260, p);
        const cx = w * 0.5 + Math.cos(ang) * dist * 1.35;
        const cy = h * 0.5 + Math.sin(ang) * dist * 0.78;
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.cos(ang) * 0.12);
        drawCard(ctx, -84, -56, 168, 112, th);
        drawMiniPhoto(ctx, -74, -46, 148, 92, i, th);
        ctx.restore();
      }
      const cp = outBack(clamp((t - 0.25) * 2.5, 0, 1));
      ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(cp, cp);
      drawCard(ctx, -160, -76, 320, 152, th, { fill: th.accent, radius: 24 });
      ctx.fillStyle = '#fff'; ctx.font = '900 40px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('ALL IN ONE', 0, 14);
      ctx.restore();
    },
  };

  const CATALOG = [
    { id: 'ui:deck-deal-flyin', name: '桌面發牌甩入網格', category: 'ui-entrance', semantics: ['列舉', '產品', '開篇鉤子'], input: ['圖', '網頁'] },
    { id: 'ui:card-stack-fan', name: '卡片疊落扇形展牌', category: 'ui-entrance', semantics: ['列舉', '展示'], input: ['圖'] },
    { id: 'ui:carousel-3d', name: '3D 圓環公轉停靠', category: 'ui-entrance', semantics: ['列舉', '產品'], input: ['圖'] },
    { id: 'ui:cloner-depth-echo', name: '7 層縱深克隆分身', category: 'ui-entrance', semantics: ['強調', '高光'], input: ['圖', '文'] },
    { id: 'ui:doc-park-left-pill-deal', name: '文件左停＋右側發藥丸卡', category: 'ui-entrance', semantics: ['引用', '證據', '列舉'], input: ['網頁', '文'] },
    { id: 'ui:bento-wall-reveal', name: 'Bento 網格原位逐格點亮', category: 'ui-entrance', semantics: ['總結', '架構', '列舉'], input: ['文', '圖'] },
    { id: 'ui:blueprint-wall-reveal', name: '藍圖 CAD 描線整牆成形', category: 'ui-entrance', semantics: ['架構', '原理'], input: ['文'] },
    { id: 'ui:integration-hub-map', name: '中樞翻牌＋五光管脈衝圖', category: 'ui-entrance', semantics: ['整合', '架構', '因果'], input: ['文'] },
    { id: 'ui:radial-wave', name: '17x9 圓點雙向歐氏波紋', category: 'ui-entrance', semantics: ['開篇鉤子', '轉折'], input: ['文'] },
    { id: 'ui:value-stagger-gradient', name: '16 柱四維錯峰梯度', category: 'ui-entrance', semantics: ['數據衝擊', '趨勢'], input: ['文'] },
    { id: 'ui:research-card-stack', name: '論文卡景深堆疊滾動', category: 'ui-entrance', semantics: ['證據', '引用'], input: ['文', '網頁'] },
    { id: 'ui:page-waterfall-wall', name: '3D 傾斜多欄瀑布牆', category: 'ui-entrance', semantics: ['列舉', '氛圍'], input: ['圖', '網頁'] },
    { id: 'ui:row-embed', name: '3D 內容行空降嵌合發光縫', category: 'ui-entrance', semantics: ['步驟', '列舉'], input: ['文'] },
    { id: 'ui:list-stack-press', name: '底入疊壓整疊回彈＋計數', category: 'ui-entrance', semantics: ['列舉', '統計'], input: ['文'] },
    { id: 'theater:agent-terminal-chain', name: '智能體終端因果鏈', category: 'ui-theater', semantics: ['示範', '流程', '證據'], input: ['文'] },
    { id: 'theater:ai-chat-composer', name: 'AI 對話輸入框流式自演', category: 'ui-theater', semantics: ['示範', '問答'], input: ['文'] },
    { id: 'theater:glass-code-walk', name: '玻璃程式碼逐行高亮走讀', category: 'ui-theater', semantics: ['原理', '細節', '示範'], input: ['文'] },
    { id: 'theater:voice-waveform-live', name: '64 條即時聲紋膠囊', category: 'ui-theater', semantics: ['音訊', '示範'], input: ['文'] },
    { id: 'theater:autolayout-gap-dial', name: '參數撥盤即時驅動間距', category: 'ui-theater', semantics: ['原理', '示範'], input: ['文'] },
    { id: 'theater:chip-grid-select', name: '3+2 選項格反黑選中', category: 'ui-theater', semantics: ['對比', '選擇'], input: ['文'] },
    { id: 'theater:picker-carousel', name: '直向滾輪選擇器焦點吸附', category: 'ui-theater', semantics: ['列舉', '選擇'], input: ['文'] },
    { id: 'theater:segmented-thumb', name: '超大膠囊分段切換特寫', category: 'ui-theater', semantics: ['對比', '選擇'], input: ['文'] },
    { id: 'media:pop-in-stack', name: '白邊照片歪斜拍桌堆疊', category: 'multi-media', semantics: ['證據', '列舉'], input: ['圖'] },
    { id: 'media:news-card-desk', name: '新聞卡歪斜上桌劃紅線', category: 'multi-media', semantics: ['引用', '證據'], input: ['圖', '網頁'] },
    { id: 'media:filmstrip-conveyor', name: '橫向膠片傳送帶', category: 'multi-media', semantics: ['列舉', '時間軸'], input: ['圖'] },
    { id: 'media:timeline-photo-strip', name: '年份刻度水平照片帶', category: 'multi-media', semantics: ['時間軸', '證據'], input: ['圖'] },
    { id: 'media:gallery-wall-dolly', name: '畫廊照片牆橫推停靠', category: 'multi-media', semantics: ['列舉', '對比'], input: ['圖'] },
    { id: 'media:rack-focus-pair', name: '雙圖前後景變焦切換', category: 'multi-media', semantics: ['對比', '轉折'], input: ['圖'] },
    { id: 'media:grid-to-hero', name: '縮圖網格放大接管全屏', category: 'multi-media', semantics: ['選擇', '證據'], input: ['圖', 'V'] },
    { id: 'media:split-60-40-story', name: '60/40 非對稱分屏敘事', category: 'multi-media', semantics: ['步驟', '證據'], input: ['V', '文'] },
    { id: 'media:bed-echo-blur', name: '模糊底床＋前景清晰裝框', category: 'multi-media', semantics: ['證據', '氛圍'], input: ['V'] },
    { id: 'host:lower-third-nameplate', name: '三段接力新聞人名條', category: 'host-outro', semantics: ['自我介紹', '引用'], input: ['文'] },
    { id: 'host:chevron-lower-third', name: '動態晶片三箭頭人名條', category: 'host-outro', semantics: ['自我介紹'], input: ['文'] },
    { id: 'host:shrink-to-chip', name: '真人畫面縮為角標頭像章', category: 'host-outro', semantics: ['證據', '示範'], input: ['V', '圖'] },
    { id: 'host:chapter-hud-bar', name: '章節卡＋頂部 HUD＋底部進度條', category: 'host-outro', semantics: ['章節', '時間軸'], input: ['文'] },
    { id: 'host:danmu-praise', name: '評論區彈幕氣泡共識', category: 'host-outro', semantics: ['引用', '證據'], input: ['文'] },
    { id: 'host:social-follow-card', name: '社群主頁卡＋點擊關注 +1', category: 'host-outro', semantics: ['引用', '自我介紹'], input: ['文'] },
    { id: 'outro:logo-ring-lockup', name: '大環收束成 Logo＋字標鎖定', category: 'host-outro', semantics: ['收束', '總結'], input: ['文'] },
    { id: 'outro:ui-strip-away', name: '外圍 UI 蒸發減法收尾', category: 'host-outro', semantics: ['收束'], input: ['文'] },
    { id: 'outro:group-photo-launch', name: '全片元素飛回合影收官', category: 'host-outro', semantics: ['收束', '總結'], input: ['圖'] },
  ];

  /**
   * 依口播 SRT 段落起訖秒數自動推算卡內逐條節奏（ms），避免超過 8 秒的卡片一次亮完乾等。
   */
  function computeStepMs(startSec, endSec, itemCount, leadRatio = 0.9) {
    const dur = Math.max(0.5, Number(endSec) - Number(startSec));
    const n = Math.max(1, Math.round(Number(itemCount) || 1));
    return Math.max(250, Math.round((dur * 1000 / n) * leadRatio));
  }

  /**
   * 段落分組（seg）自動順排＋講過讓位（dimAt）確定性佈局求解器（純 tSec 函數）。
   * - 同 seg 卡片自動於左/右欄共線豎排（預設 x=120, y=96, gap=28），首張卡的 offsetX/offsetY 移動整組。
   * - 到達 dimAt（秒）後依 dimMode（both|fade|shrink）平滑縮小至 dimScale（預設 0.86）並降透明至 dimAlpha（預設 0.58），
   *   縮放後的實際佔高參與排版，讓下方新進卡片自動平滑補位，段末共用 end 統一清場。
   */
  function computeSegmentLayout(cards = [], tSec = 0, opts = {}) {
    const baseX = opts.baseX ?? 120;
    const baseY = opts.baseY ?? 96;
    const gap = opts.gap ?? 28;
    const dimDur = opts.dimDuration ?? 0.35;
    const dimScaleDef = opts.dimScale ?? 0.86;
    const dimAlphaDef = opts.dimAlpha ?? 0.58;
    const enterDur = opts.enterDuration ?? 0.32;
    const exitDur = opts.exitDuration ?? 0.25;

    const active = cards.filter((c) => tSec >= (c.start ?? 0) && tSec <= (c.end ?? Infinity));
    const segCursors = new Map();
    const segAnchor = new Map();
    const laidOut = [];

    for (const c of active) {
      const start = c.start ?? 0;
      const end = c.end ?? (start + 4);
      const enterP = outCubic(clamp((tSec - start) / enterDur, 0, 1));
      const exitP = tSec > end - exitDur ? 1 - clamp((tSec - (end - exitDur)) / exitDur, 0, 1) : 1;
      const visAlpha = enterP * exitP;

      let dimP = 0;
      if (typeof c.dimAt === 'number' && tSec >= c.dimAt) {
        dimP = outCubic(clamp((tSec - c.dimAt) / dimDur, 0, 1));
      }
      const dimMode = c.dimMode || 'both';
      const scaleMul = (dimMode === 'fade') ? 1 : lerp(1, c.dimScale ?? dimScaleDef, dimP);
      const alphaMul = (dimMode === 'shrink') ? 1 : lerp(1, c.dimAlpha ?? dimAlphaDef, dimP);

      const baseScale = (c.scale ?? 1) * scaleMul;
      const cw = (c.w ?? 420) * baseScale;
      const ch = (c.h ?? 118) * baseScale;

      let x = c.x ?? baseX;
      let y = c.y ?? baseY;
      if (c.seg) {
        if (!segAnchor.has(c.seg)) {
          segAnchor.set(c.seg, { ox: c.offsetX ?? 0, oy: c.offsetY ?? 0 });
          segCursors.set(c.seg, baseY + (c.offsetY ?? 0));
          x = baseX + (c.offsetX ?? 0);
          y = segCursors.get(c.seg);
        } else {
          const anc = segAnchor.get(c.seg);
          x = baseX + anc.ox + (c.offsetX ?? 0);
          y = segCursors.get(c.seg) + (c.offsetY ?? 0);
        }
        segCursors.set(c.seg, y + ch + gap);
      } else {
        x += (c.offsetX ?? 0);
        y += (c.offsetY ?? 0);
      }

      const items = Array.isArray(c.items) ? c.items : null;
      const stepMs = c.stepMs ?? (items ? computeStepMs(start, end, items.length) : null);
      const revealedCount = items && stepMs ? clamp(Math.floor(((tSec - start) * 1000) / stepMs) + 1, 1, items.length) : (items ? items.length : 0);

      laidOut.push({
        card: c,
        x,
        y: y + (1 - enterP) * 18,
        w: cw,
        h: ch,
        scale: baseScale,
        alpha: clamp(visAlpha * alphaMul, 0, 1),
        dimmed: dimP > 0.01,
        dimProgress: dimP,
        stepMs,
        revealedCount,
      });
    }
    return laidOut;
  }

  function renderSegmentStack(ctx, w, h, tSec, cards = [], theme = {}, opts = {}) {
    const th = normTheme(theme);
    const items = computeSegmentLayout(cards, tSec, opts);
    for (const it of items) {
      ctx.save();
      ctx.globalAlpha = it.alpha;
      const c = it.card;
      drawCard(ctx, it.x, it.y, it.w, it.h, th, {
        title: c.title || '',
        sub: c.source ? `${c.sub || ''} · ${c.source}` : (c.sub || ''),
        stroke: it.dimmed ? (th.dark ? 'rgba(255,255,255,0.08)' : 'rgba(31,35,41,0.1)') : th.accent,
        lineWidth: it.dimmed ? 1.2 : 2,
      });
      if (Array.isArray(c.items) && it.revealedCount > 0) {
        ctx.fillStyle = th.ink;
        ctx.font = `500 ${Math.round(14 * it.scale)}px "Noto Sans TC", sans-serif`;
        for (let i = 0; i < it.revealedCount; i++) {
          ctx.fillText(`• ${c.items[i]}`, it.x + 18, it.y + 72 * it.scale + i * 22 * it.scale);
        }
      }
      ctx.restore();
    }
    return items;
  }

  function render(ctx, w, h, frame, totalFrames, effectId, theme = {}, opts = {}) {
    const f = Math.max(0, Math.round(frame));
    const t = clamp((f % totalFrames) / Math.max(1, totalFrames - 1), 0, 1);
    const th = normTheme(theme);
    const fn = RENDERERS[effectId];
    if (fn) fn(ctx, w, h, f, t, th, opts);
  }

  return {
    version: '6.9.0',
    CATALOG,
    RENDERERS,
    render,
    computeStepMs,
    computeSegmentLayout,
    renderSegmentStack,
  };
});
