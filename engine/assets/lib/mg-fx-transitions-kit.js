/**
 * mg-fx-transitions-kit.js (v6.1)
 * 39 款零依賴、100% 確定性（純 frame 函數）高衝擊 3D 運鏡光效、擴充數據圖表、進階轉場與節奏蒙太奇引擎（Browser Global + CommonJS）
 *
 * 統一渲染入口：MGFxTransitionsKit.render(ctx, w, h, frame, totalFrames, effectId, theme, opts)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGFxTransitionsKit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function outCubic(t) { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); }
  function inOutCubic(t) { const u = clamp(t, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  function outExpo(t) { const u = clamp(t, 0, 1); return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u); }
  function outBack(t) { const u = clamp(t, 0, 1); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2); }

  function mulberry32(seed) {
    let a = (seed | 0) || 2026;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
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

  function drawSceneA(ctx, w, h, th, label = 'SCENE A') {
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = th.accent2; ctx.lineWidth = 3;
    ctx.strokeRect(84, 84, w - 168, h - 168);
    ctx.fillStyle = th.ink; ctx.font = '800 54px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, w * 0.5, h * 0.52);
    ctx.textAlign = 'left';
  }

  function drawSceneB(ctx, w, h, th, label = 'SCENE B') {
    ctx.fillStyle = '#151926'; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = th.accent; ctx.lineWidth = 4;
    ctx.strokeRect(84, 84, w - 168, h - 168);
    ctx.fillStyle = '#f8f5ee'; ctx.font = '800 54px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, w * 0.5, h * 0.52);
    ctx.textAlign = 'left';
  }

  const RENDERERS = {
    // ======================== A. High-Impact Camera & Spatial FX (11) ========================
    'fx:crash-zoom-punch'(ctx, w, h, f, t, th) {
      const p = outExpo(clamp(t * 3.8, 0, 1));
      const shake = t > 0.22 && t < 0.44 ? Math.sin(f * 3.1) * (1 - (t - 0.22) / 0.22) * 14 : 0;
      const sc = lerp(0.75, 1.55, p);
      ctx.save();
      ctx.translate(w * 0.5 + shake, h * 0.5 - shake * 0.6);
      ctx.scale(sc, sc);
      ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.accent; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-220, -120, 440, 240, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = th.accent; ctx.font = '900 62px monospace'; ctx.textAlign = 'center';
      ctx.fillText('94.8%', 0, 12);
      ctx.fillStyle = th.ink; ctx.font = '700 20px "Noto Sans TC", sans-serif';
      ctx.fillText('6 幀急推＋撞停震屏鎖定', 0, 62);
      ctx.restore();
    },

    'fx:exploded-view'(ctx, w, h, f, t, th) {
      const split = Math.sin(clamp(t * 1.15, 0, 1) * Math.PI);
      const layers = [
        { name: 'Layer 1 · 底層紙材與陰影', col: '#2c3e50' },
        { name: 'Layer 2 · 主體視覺圖層', col: th.accent2 },
        { name: 'Layer 3 · 數據與線稿標註', col: th.accent },
        { name: 'Layer 4 · 前景文字與高光', col: '#d97706' },
      ];
      const cx = w * 0.5, cy = h * 0.56;
      layers.forEach((ly, i) => {
        const zOff = (i - 1.5) * 90 * split;
        ctx.save();
        ctx.translate(cx, cy - zOff);
        ctx.transform(1, -0.22 * split, 0.42 * split, 0.72 + 0.28 * (1 - split), 0, 0);
        ctx.fillStyle = th.cardBg; ctx.strokeStyle = ly.col; ctx.lineWidth = 3;
        ctx.shadowColor = 'rgba(0,0,0,0.22)'; ctx.shadowBlur = 16;
        ctx.beginPath(); ctx.roundRect(-240, -120, 480, 240, 14); ctx.fill(); ctx.shadowColor = 'transparent'; ctx.stroke();
        ctx.fillStyle = ly.col; ctx.fillRect(-220, -96, 440, 14);
        ctx.fillStyle = th.ink; ctx.font = '700 22px "Noto Sans TC", sans-serif';
        ctx.fillText(ly.name, -208, 12);
        ctx.restore();
      });
    },

    'fx:graze-face-tour'(ctx, w, h, f, t, th) {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.54);
      ctx.transform(1.1, -0.26, 0.55, 0.62, lerp(240, -240, inOutCubic(t)), lerp(60, -40, inOutCubic(t)));
      ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.ink; ctx.lineWidth = 2;
      ctx.fillRect(-460, -260, 920, 520); ctx.strokeRect(-460, -260, 920, 520);
      for (let i = 0; i < 6; i++) {
        const dropP = outCubic(clamp(t * 2.5 - i * 0.14, 0, 1));
        const lift = (1 - dropP) * 75;
        const bx = -400 + (i % 3) * 280, by = -200 + Math.floor(i / 3) * 220;
        // Soft floor shadow
        ctx.fillStyle = `rgba(0,0,0,${0.08 + dropP * 0.12})`;
        ctx.fillRect(bx + 12, by + 14, 240, 170);
        // Floating UI block landing onto surface
        ctx.fillStyle = i === 1 ? th.accent : th.bg;
        ctx.strokeStyle = th.ink; ctx.lineWidth = 2;
        ctx.fillRect(bx - lift * 0.4, by - lift, 240, 170);
        ctx.strokeRect(bx - lift * 0.4, by - lift, 240, 170);
        ctx.fillStyle = i === 1 ? '#fff' : th.ink; ctx.font = '700 20px sans-serif';
        ctx.fillText(`NODE 0${i + 1}`, bx - lift * 0.4 + 24, by - lift + 92);
      }
      ctx.restore();
    },

    'fx:spotlight-hero-card'(ctx, w, h, f, t, th) {
      ctx.fillStyle = '#0a0b10'; ctx.fillRect(0, 0, w, h);
      const sx = lerp(w * 0.15, w * 0.5, outCubic(clamp(t * 2.2, 0, 1)));
      // Volumetric spotlight beam
      const bg = ctx.createLinearGradient(sx, 0, sx, h * 0.9);
      bg.addColorStop(0, 'rgba(255, 224, 150, 0.34)'); bg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.moveTo(sx - 30, 0); ctx.lineTo(sx + 30, 0); ctx.lineTo(sx + 290, h); ctx.lineTo(sx - 290, h); ctx.closePath(); ctx.fill();
      const lift = outBack(clamp((t - 0.32) * 2.5, 0, 1));
      const cw = 460, ch = 260, cx = (w - cw) * 0.5, cy = (h - ch) * 0.5 - lift * 24;
      ctx.save(); ctx.translate(cx + cw * 0.5, cy + ch * 0.5); ctx.scale(1 + lift * 0.08, 1 + lift * 0.08);
      ctx.fillStyle = '#181c28'; ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, ch);
      // Perimeter gold trace light
      const perim = 2 * (cw + ch);
      const traceP = clamp((t - 0.35) * 2, 0, 1);
      ctx.strokeStyle = '#f5c469'; ctx.lineWidth = 4;
      ctx.setLineDash([perim * traceP, perim]); ctx.strokeRect(-cw * 0.5, -ch * 0.5, cw, ch); ctx.setLineDash([]);
      ctx.fillStyle = '#faf6ee'; ctx.font = '800 34px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('SPOTLIGHT HERO', 0, 12);
      ctx.restore();
    },

    'fx:scan-bracket-sweep'(ctx, w, h, f, t, th) {
      const rx = w * 0.24, ry = h * 0.14, rw = w * 0.52, rh = h * 0.72;
      ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.ink; ctx.lineWidth = 2;
      ctx.fillRect(rx, ry, rw, rh); ctx.strokeRect(rx, ry, rw, rh);
      for (let i = 0; i < 8; i++) {
        ctx.fillStyle = th.dark ? 'rgba(255,255,255,0.14)' : 'rgba(30,35,45,0.14)';
        ctx.fillRect(rx + 42, ry + 54 + i * 54, rw - 84 - (i % 3) * 90, 20);
      }
      // Corner L brackets
      const len = 34; ctx.strokeStyle = th.accent; ctx.lineWidth = 4;
      [[rx - 14, ry - 14, 1, 1], [rx + rw + 14, ry - 14, -1, 1], [rx - 14, ry + rh + 14, 1, -1], [rx + rw + 14, ry + rh + 14, -1, -1]].forEach(([cx, cy, dx, dy]) => {
        ctx.beginPath(); ctx.moveTo(cx + dx * len, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * len); ctx.stroke();
      });
      // Reciprocating glowing scan band
      const scanY = ry + ((Math.sin(t * Math.PI * 4 - Math.PI * 0.5) + 1) * 0.5) * (rh - 24);
      const sg = ctx.createLinearGradient(0, scanY - 40, 0, scanY + 40);
      sg.addColorStop(0, 'rgba(176,46,34,0)'); sg.addColorStop(0.5, 'rgba(176,46,34,0.45)'); sg.addColorStop(1, 'rgba(176,46,34,0)');
      ctx.fillStyle = sg; ctx.fillRect(rx, scanY - 40, rw, 80);
      ctx.fillStyle = th.accent; ctx.fillRect(rx, scanY, rw, 3);
    },

    'fx:neon-frame-forerun'(ctx, w, h, f, t, th) {
      ctx.fillStyle = '#0b0e17'; ctx.fillRect(0, 0, w, h);
      const rx = 180, ry = 110, rw = w - 360, rh = h - 220;
      const perim = 2 * (rw + rh);
      const frameP = outCubic(clamp(t * 2.4, 0, 1));
      ctx.save();
      ctx.shadowColor = '#38bdf8'; ctx.shadowBlur = 22;
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3.5;
      ctx.setLineDash([perim * frameP, perim]); ctx.strokeRect(rx, ry, rw, rh); ctx.setLineDash([]);
      ctx.restore();
      const dropP = outCubic(clamp((t - 0.35) * 2.5, 0, 1));
      if (dropP > 0.01) {
        ctx.save(); ctx.globalAlpha = dropP;
        ctx.fillStyle = 'rgba(56,189,248,0.08)'; ctx.fillRect(rx, ry, rw, rh);
        ctx.fillStyle = '#f8fafc'; ctx.font = '800 44px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('霓虹先導框 · 元件空降貼合', w * 0.5, h * 0.5 - (1 - dropP) * 70);
        ctx.restore();
      }
    },

    'fx:fracture-tiles'(ctx, w, h, f, t, th) {
      const cols = 5, rows = 5, tw = 160, thh = 100;
      const ox = (w - cols * tw) * 0.5, oy = (h - rows * thh) * 0.5;
      const rng = mulberry32(88);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const d = Math.hypot(c - 2, r - 2) / 3;
        const pIn = outCubic(clamp(t * 2.8 - d * 0.45, 0, 1));
        const pOut = t > 0.72 ? outExpo(clamp((t - 0.72 - d * 0.12) * 3.8, 0, 1)) : 0;
        const dirX = (c - 2) * 180 + (rng() - 0.5) * 80;
        const dirY = (r - 2) * 140 + (rng() - 0.5) * 80;
        const x = ox + c * tw + dirX * (1 - pIn + pOut * 1.4);
        const y = oy + r * thh + dirY * (1 - pIn + pOut * 1.4);
        const rot = (1 - pIn) * 0.8 + pOut * 1.2 * (c % 2 ? 1 : -1);
        ctx.save(); ctx.translate(x + tw * 0.5, y + thh * 0.5); ctx.rotate(rot); ctx.globalAlpha = clamp(pIn * (1 - pOut), 0, 1);
        ctx.fillStyle = (r + c) % 2 === 0 ? th.accent : th.accent2;
        ctx.fillRect(-tw * 0.5 + 2, -thh * 0.5 + 2, tw - 4, thh - 4);
        ctx.restore();
      }
    },

    'fx:icon-field-colorize'(ctx, w, h, f, t, th) {
      const cols = 12, rows = 6, dx = w / (cols + 1), dy = h / (rows + 1);
      const waveY = lerp(-80, h + 160, inOutCubic(clamp((t - 0.25) / 0.65, 0, 1)));
      const colsPal = [th.accent, th.accent2, '#10b981', '#f59e0b', '#8b5cf6'];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x = (c + 1) * dx, y = (r + 1) * dy;
        const lit = y < waveY;
        const sc = lit && Math.abs(y - waveY) < 90 ? 1.35 : 1.0;
        ctx.save(); ctx.translate(x, y); ctx.scale(sc, sc);
        ctx.fillStyle = lit ? colsPal[(r + c) % colsPal.length] : 'rgba(130,138,150,0.28)';
        ctx.beginPath();
        if ((r + c) % 3 === 0) ctx.arc(0, 0, 18, 0, Math.PI * 2);
        else if ((r + c) % 3 === 1) ctx.roundRect(-16, -16, 32, 32, 6);
        else { ctx.moveTo(0, -18); ctx.lineTo(18, 16); ctx.lineTo(-18, 16); ctx.closePath(); }
        ctx.fill();
        ctx.restore();
      }
    },

    'fx:anime-impact-frame'(ctx, w, h, f, t, th) {
      const impact = t > 0.38 && t < 0.48;
      ctx.fillStyle = impact ? '#0b0c10' : th.bg; ctx.fillRect(0, 0, w, h);
      const cx = w * 0.5, cy = h * 0.5;
      // Speed action lines radiating from center
      const rng = mulberry32(404 + Math.floor(f / 2));
      ctx.strokeStyle = impact ? '#ffffff' : th.ink;
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        const r1 = 180 + rng() * 140;
        ctx.lineWidth = 1.5 + rng() * 3.5;
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * w, cy + Math.sin(a) * w); ctx.stroke();
      }
      const sc = outBack(clamp(t * 3, 0, 1)) * (impact ? 1.15 : 1);
      ctx.save(); ctx.translate(cx, cy); ctx.scale(sc, sc);
      ctx.font = '900 88px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      if (impact) {
        ctx.fillStyle = '#00f0ff'; ctx.fillText('BOOM!', -6, 26);
        ctx.fillStyle = '#ff0055'; ctx.fillText('BOOM!', 6, 26);
      }
      ctx.fillStyle = impact ? '#ffffff' : th.accent;
      ctx.fillText('BOOM!', 0, 26);
      ctx.restore();
    },

    'fx:riso-misregistration-hit'(ctx, w, h, f, t, th) {
      const settle = outExpo(clamp((t - 0.18) / 0.45, 0, 1));
      const off = (1 - settle) * 26 * Math.sin(f * 1.9);
      const cx = w * 0.5, cy = h * 0.52;
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.font = '900 96px "Noto Serif TC", serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 140, 195, 0.85)'; ctx.fillText('套印衝擊', cx - off, cy - off * 0.4);
      ctx.fillStyle = 'rgba(225, 58, 52, 0.85)'; ctx.fillText('套印衝擊', cx + off, cy + off * 0.4);
      ctx.restore();
    },

    'fx:glow-orb-flyline'(ctx, w, h, f, t, th) {
      ctx.fillStyle = '#090c14'; ctx.fillRect(0, 0, w, h);
      const pts = [[200, 520], [520, 220], [840, 480], [1080, 200]];
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
        const cx = (x1 + x2) * 0.5, cy = Math.min(y1, y2) - 120;
        const p = outCubic(clamp(t * 2.2 - i * 0.25, 0, 1));
        ctx.strokeStyle = 'rgba(139,92,246,0.45)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.quadraticCurveTo(cx, cy, x2, y2); ctx.stroke();
        // Glowing orb traveling along quadratic bezier
        const u = ((t * 1.6 - i * 0.25) % 1 + 1) % 1;
        const ox = (1 - u) * (1 - u) * x1 + 2 * (1 - u) * u * cx + u * u * x2;
        const oy = (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * cy + u * u * y2;
        const g = ctx.createRadialGradient(ox, oy, 2, ox, oy, 26);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, '#a78bfa'); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, 26, 0, Math.PI * 2); ctx.fill();
      }
      pts.forEach(([x, y], i) => {
        ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(x, y, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#e2e8f0'; ctx.font = '700 16px monospace'; ctx.fillText(`HUB-0${i + 1}`, x - 30, y + 32);
      });
    },

    // ======================== B. Extended Data & Infographics (10) ========================
    'data:map-route-pin'(ctx, w, h, f, t, th) {
      // Stylized minimal map grid
      ctx.strokeStyle = 'rgba(128,128,128,0.18)'; ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y < h; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
      const stops = [{ x: 240, y: 480, n: '台北 Taipei' }, { x: 640, y: 260, n: '東京 Tokyo' }, { x: 1020, y: 380, n: '舊金山 SF' }];
      const p = outCubic(t);
      ctx.save(); ctx.strokeStyle = th.accent; ctx.lineWidth = 4; ctx.setLineDash([12, 10]);
      ctx.beginPath(); ctx.moveTo(stops[0].x, stops[0].y);
      if (p < 0.5) {
        const u = p * 2;
        ctx.lineTo(lerp(stops[0].x, stops[1].x, u), lerp(stops[0].y, stops[1].y, u));
      } else {
        const u = (p - 0.5) * 2;
        ctx.lineTo(stops[1].x, stops[1].y);
        ctx.lineTo(lerp(stops[1].x, stops[2].x, u), lerp(stops[1].y, stops[2].y, u));
      }
      ctx.stroke(); ctx.setLineDash([]); ctx.restore();
      stops.forEach((s, i) => {
        const arrived = p >= i * 0.48;
        if (!arrived) return;
        const bp = outBack(clamp((p - i * 0.48) * 5, 0, 1));
        ctx.save(); ctx.translate(s.x, s.y - (1 - bp) * 60); ctx.scale(bp, bp);
        ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(0, -18, 14, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(10, -10); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill();
        ctx.fillStyle = th.ink; ctx.font = '800 20px "Noto Sans TC", sans-serif'; ctx.fillText(s.n, 20, -12);
        ctx.restore();
      });
    },

    'data:needle-sweep-selftest'(ctx, w, h, f, t, th) {
      const cx = w * 0.5, cy = h * 0.62, r = 210;
      const startA = Math.PI * 0.85, endA = Math.PI * 2.15;
      // Full self-test sweep to 100%, then settle back to 78%
      const needleVal = t < 0.42 ? outExpo(t / 0.42) : lerp(1.0, 0.78, inOutCubic(clamp((t - 0.42) / 0.42, 0, 1)));
      ctx.strokeStyle = 'rgba(128,128,128,0.25)'; ctx.lineWidth = 24; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, cy, r, startA, endA); ctx.stroke();
      ctx.strokeStyle = th.accent;
      ctx.beginPath(); ctx.arc(cx, cy, r, startA, lerp(startA, endA, needleVal)); ctx.stroke();
      const ang = lerp(startA, endA, needleVal);
      ctx.strokeStyle = th.ink; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * (r - 28), cy + Math.sin(ang) * (r - 28)); ctx.stroke();
      ctx.fillStyle = th.accent; ctx.beginPath(); ctx.arc(cx, cy, 14, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = th.ink; ctx.font = '900 56px monospace'; ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(needleVal * 100)}%`, cx, cy + 78);
    },

    'data:tape-scroll-readout'(ctx, w, h, f, t, th) {
      const val = lerp(120, 486, outExpo(t));
      const cy = h * 0.5;
      ctx.fillStyle = th.cardBg; ctx.fillRect(100, cy - 84, w - 200, 168);
      ctx.strokeStyle = th.ink; ctx.lineWidth = 2; ctx.strokeRect(100, cy - 84, w - 200, 168);
      ctx.save(); ctx.beginPath(); ctx.rect(100, cy - 84, w - 200, 168); ctx.clip();
      const pxPerUnit = 14;
      for (let u = Math.floor(val - 40); u <= Math.ceil(val + 40); u++) {
        const x = w * 0.5 + (u - val) * pxPerUnit;
        const major = u % 10 === 0;
        ctx.strokeStyle = major ? th.ink : th.muted; ctx.lineWidth = major ? 2.5 : 1.2;
        ctx.beginPath(); ctx.moveTo(x, cy + 84); ctx.lineTo(x, cy + (major ? 22 : 52)); ctx.stroke();
        if (major) { ctx.fillStyle = th.ink; ctx.font = '700 18px monospace'; ctx.textAlign = 'center'; ctx.fillText(String(u), x, cy + 4); }
      }
      ctx.restore();
      ctx.fillStyle = th.accent; ctx.fillRect(w * 0.5 - 2, cy - 102, 4, 204);
      ctx.font = '900 44px monospace'; ctx.textAlign = 'center'; ctx.fillText(`${Math.round(val)} ms`, w * 0.5, cy - 118);
    },

    'data:oscilloscope-stream'(ctx, w, h, f, t, th) {
      ctx.fillStyle = '#090d14'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(56,189,248,0.14)'; ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 3.5; ctx.beginPath();
      const maxX = w * 0.88;
      for (let x = 80; x <= maxX; x += 4) {
        const u = (x - 80) / (maxX - 80);
        const phase = u * 18 + t * 14;
        const spike = Math.exp(-Math.pow((u - 0.68) * 18, 2)) * 210 * (t > 0.3 ? 1 : 0);
        const y = h * 0.55 - Math.sin(phase) * 34 - Math.cos(phase * 2.3) * 14 - spike;
        if (x === 80) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (t > 0.35) {
        const px = 80 + (maxX - 80) * 0.68, py = h * 0.55 - 220;
        ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fill();
        ctx.font = '800 22px monospace'; ctx.fillText('PEAK ANOMALY +312%', px - 90, py - 22);
      }
    },

    'data:dot-swarm-regroup'(ctx, w, h, f, t, th) {
      const rng = mulberry32(555);
      const p = inOutCubic(clamp((t - 0.15) / 0.65, 0, 1));
      for (let i = 0; i < 100; i++) {
        const sx = w * (0.15 + rng() * 0.7), sy = h * (0.18 + rng() * 0.64);
        const isGroupA = i < 72;
        const idx = isGroupA ? i : i - 72;
        const gx = isGroupA ? (w * 0.16 + (idx % 9) * 36) : (w * 0.68 + (idx % 7) * 36);
        const gy = isGroupA ? (h * 0.28 + Math.floor(idx / 9) * 36) : (h * 0.42 + Math.floor(idx / 7) * 36);
        ctx.fillStyle = isGroupA ? th.accent : th.accent2;
        ctx.beginPath(); ctx.arc(lerp(sx, gx, p), lerp(sy, gy, p), 9, 0, Math.PI * 2); ctx.fill();
      }
      if (p > 0.75) {
        ctx.globalAlpha = (p - 0.75) * 4;
        ctx.fillStyle = th.accent; ctx.font = '900 44px monospace'; ctx.fillText('72%', w * 0.16, h * 0.22);
        ctx.fillStyle = th.accent2; ctx.fillText('28%', w * 0.68, h * 0.36);
        ctx.globalAlpha = 1;
      }
    },

    'data:timeline-travel'(ctx, w, h, f, t, th) {
      const vers = ['v1 腳本', 'v2 色票', 'v3 3DGS', 'v4 CLI', 'v5 GLSL', 'v6 MG大全'];
      const pan = outExpo(t) * 1180;
      ctx.strokeStyle = th.ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(0, h * 0.62); ctx.lineTo(w, h * 0.62); ctx.stroke();
      vers.forEach((v, i) => {
        const x = 220 + i * 320 - pan;
        const isLast = i === vers.length - 1;
        ctx.fillStyle = isLast ? th.accent : th.ink;
        ctx.beginPath(); ctx.arc(x, h * 0.62, isLast ? 13 : 8, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = th.cardBg; ctx.strokeStyle = isLast ? th.accent : th.ink; ctx.lineWidth = isLast ? 3 : 1.8;
        ctx.beginPath(); ctx.roundRect(x - 105, h * 0.32, 210, 150, 12); ctx.fill(); ctx.stroke();
        ctx.fillStyle = isLast ? th.accent : th.ink; ctx.font = '800 24px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(v, x, h * 0.44);
      });
    },

    'data:changelog-scroll-brake'(ctx, w, h, f, t, th) {
      const rows = 14, rh = 72;
      const scrollY = outExpo(t) * 540;
      const targetIdx = 8;
      ctx.save(); ctx.beginPath(); ctx.rect(200, 90, w - 400, h - 180); ctx.clip();
      for (let i = 0; i < rows; i++) {
        const y = 120 + i * (rh + 12) - scrollY;
        const isTarget = i === targetIdx && t > 0.65;
        ctx.fillStyle = isTarget ? th.accent : th.cardBg;
        ctx.strokeStyle = th.ink; ctx.lineWidth = isTarget ? 3 : 1.4;
        ctx.beginPath(); ctx.roundRect(220, y, w - 440, rh, 10); ctx.fill(); ctx.stroke();
        ctx.fillStyle = isTarget ? '#ffffff' : th.ink; ctx.font = '700 20px monospace';
        ctx.fillText(`RELEASE #0${i + 1} · ${isTarget ? '★ 關鍵里程碑鎖定' : 'routine patch update'}`, 250, y + 43);
      }
      ctx.restore();
    },

    'data:number-slab-pop'(ctx, w, h, f, t, th) {
      const slabP = outExpo(clamp(t * 3, 0, 1));
      const numP = outBack(clamp((t - 0.25) * 3, 0, 1));
      const bw = 540 * slabP, bh = 240;
      ctx.fillStyle = th.accent;
      ctx.beginPath(); ctx.roundRect((w - bw) * 0.5, (h - bh) * 0.5 - 20, bw, bh, 18); ctx.fill();
      if (numP > 0.01) {
        ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(numP, numP);
        ctx.fillStyle = '#ffffff'; ctx.font = '900 112px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('75+', 0, 26);
        ctx.restore();
      }
      if (t > 0.55) {
        ctx.fillStyle = th.ink; ctx.font = '700 26px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('全新零依賴確定性 MG 動效即刻上線', w * 0.5, h * 0.78);
      }
    },

    'data:info-term-card'(ctx, w, h, f, t, th) {
      const p = t < 0.8 ? outCubic(clamp(t * 3, 0, 1)) : 1 - outCubic((t - 0.8) / 0.2);
      const bob = Math.sin(t * Math.PI * 3) * 6;
      const x = lerp(w + 60, w - 540, p), y = h * 0.26 + bob;
      ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.accent; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(x, y, 470, 220, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = th.accent; ctx.font = '800 15px monospace'; ctx.fillText('GLOSSARY · 名詞解釋', x + 28, y + 40);
      ctx.fillStyle = th.ink; ctx.font = '800 30px "Noto Sans TC", sans-serif'; ctx.fillText('確定性渲染 Determinism', x + 28, y + 88);
      ctx.fillStyle = th.muted; ctx.font = '500 18px "Noto Sans TC", sans-serif';
      ctx.fillText('任意跳轉到同一幀號，皆產出位元完全一致的畫面。', x + 28, y + 136);
      ctx.fillText('告別隨機飄移，支援分段快取與精準復現。', x + 28, y + 168);
    },

    'data:numbered-step-stack'(ctx, w, h, f, t, th) {
      const items = ['建立單一真相來源 video.project.json', '完成字級時間軸與語意選卡', '透過全風格總閘與 7 維嚴苛評審'];
      items.forEach((txt, i) => {
        const p = outBack(clamp(t * 2.5 - i * 0.24, 0, 1));
        if (p <= 0.01) return;
        const x = lerp(w * 0.6, 220, clamp(p, 0, 1)), y = 175 + i * 136;
        ctx.fillStyle = th.accent; ctx.beginPath(); ctx.roundRect(x, y, 86, 86, 14); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = '900 36px monospace'; ctx.textAlign = 'center'; ctx.fillText(`0${i + 1}`, x + 43, y + 55);
        ctx.textAlign = 'left';
        ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.ink; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(x + 102, y, 720, 86, 14); ctx.fill(); ctx.stroke();
        ctx.fillStyle = th.ink; ctx.font = '700 24px "Noto Sans TC", sans-serif'; ctx.fillText(txt, x + 132, y + 52);
      });
    },

    // ======================== C. 13 Advanced Transitions ========================
    'tr:black-slam'(ctx, w, h, f, t, th) {
      if (t < 0.42) drawSceneA(ctx, w, h, th, '反轉前 · SCENE A');
      else if (t < 0.56) { ctx.fillStyle = '#050507'; ctx.fillRect(0, 0, w, h); }
      else drawSceneB(ctx, w, h, th, '重砸反轉 · SCENE B');
    },

    'tr:particle-weld'(ctx, w, h, f, t, th) {
      if (t < 0.5) drawSceneA(ctx, w, h, th); else drawSceneB(ctx, w, h, th);
      const burst = Math.sin(t * Math.PI);
      const rng = mulberry32(909);
      for (let i = 0; i < 160; i++) {
        const x = rng() * w, y = rng() * h;
        ctx.fillStyle = i % 2 ? th.accent : '#ffffff';
        ctx.globalAlpha = burst * 0.9;
        ctx.beginPath(); ctx.arc(x + Math.cos(i) * burst * 90, y + Math.sin(i) * burst * 90, 3 + burst * 10, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },

    'tr:caret-wipe'(ctx, w, h, f, t, th) {
      const cutX = w * inOutCubic(t);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, cutX, h); ctx.clip(); drawSceneB(ctx, w, h, th, 'NEW DRAFT'); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(cutX, 0, w - cutX, h); ctx.clip(); drawSceneA(ctx, w, h, th, 'OLD DRAFT'); ctx.restore();
      ctx.fillStyle = th.accent; ctx.fillRect(cutX - 4, 0, 8, h);
    },

    'tr:circle-match-iris'(ctx, w, h, f, t, th) {
      drawSceneA(ctx, w, h, th, 'ANCHOR A');
      const r = outExpo(t) * Math.hypot(w, h) * 0.7;
      ctx.save(); ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2); ctx.clip();
      drawSceneB(ctx, w, h, th, 'MATCHED IRIS B');
      ctx.restore();
      ctx.strokeStyle = th.accent; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2); ctx.stroke();
    },

    'tr:card-flip-reveal'(ctx, w, h, f, t, th) {
      const p = inOutCubic(t);
      const cosA = Math.cos(p * Math.PI);
      const showBack = cosA < 0;
      ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(Math.max(0.02, Math.abs(cosA)), 1);
      ctx.fillStyle = showBack ? th.accent : th.cardBg;
      ctx.strokeStyle = th.ink; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-260, -170, 520, 340, 20); ctx.fill(); ctx.stroke();
      ctx.fillStyle = showBack ? '#ffffff' : th.ink; ctx.font = '900 54px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(showBack ? '+312%' : 'FRONT UI', 0, 18);
      ctx.restore();
    },

    'tr:card-flock-tumble'(ctx, w, h, f, t, th) {
      const suck = inOutCubic(clamp((t - 0.35) / 0.35, 0, 1));
      if (t < 0.7) {
        for (let i = 0; i < 3; i++) {
          const x = lerp(w * (0.24 + i * 0.26), w * 0.5, suck);
          const y = lerp(h * 0.5, h * 0.5, suck);
          const sc = lerp(1, 0.1, suck);
          ctx.save(); ctx.translate(x, y); ctx.rotate(t * 3 + i); ctx.scale(sc, sc);
          ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.accent; ctx.lineWidth = 3;
          ctx.fillRect(-110, -150, 220, 300); ctx.strokeRect(-110, -150, 220, 300);
          ctx.restore();
        }
      } else {
        const bp = outExpo((t - 0.7) / 0.3);
        ctx.strokeStyle = th.accent; ctx.lineWidth = 10 * (1 - bp);
        ctx.beginPath(); ctx.arc(w * 0.5, h * 0.5, bp * 420, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = th.ink; ctx.font = '900 68px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('核心結論登場', w * 0.5, h * 0.52);
      }
    },

    'tr:barn-door-split'(ctx, w, h, f, t, th) {
      drawSceneB(ctx, w, h, th, 'REVEALED B');
      const open = inOutCubic(t) * (w * 0.52);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, Math.max(0, w * 0.5 - open), h); ctx.clip(); drawSceneA(ctx, w, h, th); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(w * 0.5 + open, 0, Math.max(0, w * 0.5 - open), h); ctx.clip(); drawSceneA(ctx, w, h, th); ctx.restore();
    },

    'tr:blinds-slice'(ctx, w, h, f, t, th) {
      const n = 12, sw = w / n;
      for (let i = 0; i < n; i++) {
        const lp = clamp(t * 1.9 - (i / n) * 0.8, 0, 1);
        ctx.save(); ctx.beginPath(); ctx.rect(i * sw, 0, sw + 0.5, h); ctx.clip();
        if (lp < 0.5) drawSceneA(ctx, w, h, th); else drawSceneB(ctx, w, h, th);
        ctx.restore();
      }
    },

    'tr:glitch-displace'(ctx, w, h, f, t, th) {
      const slices = 16, sh = h / slices;
      const rng = mulberry32(f * 37 + 11);
      const intensity = Math.sin(t * Math.PI);
      for (let i = 0; i < slices; i++) {
        const dx = (rng() - 0.5) * 140 * intensity;
        ctx.save(); ctx.beginPath(); ctx.rect(0, i * sh, w, sh + 0.5); ctx.clip();
        ctx.translate(dx, 0);
        if (t < 0.5) drawSceneA(ctx, w, h, th); else drawSceneB(ctx, w, h, th);
        ctx.restore();
      }
    },

    'tr:ink-bleed-reveal'(ctx, w, h, f, t, th) {
      drawSceneA(ctx, w, h, th);
      const p = inOutCubic(t);
      const rng = mulberry32(314);
      ctx.save(); ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const cx = (i / 23) * w, cy = h * (0.2 + rng() * 0.6);
        const r = Math.max(0, (p * 1.35 - (i / 23) * 0.35)) * h * 0.9;
        ctx.moveTo(cx + r, cy); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      }
      ctx.clip();
      drawSceneB(ctx, w, h, th, 'INK BLEED B');
      ctx.restore();
    },

    'tr:mosaic-reframe'(ctx, w, h, f, t, th) {
      const p = inOutCubic(t);
      for (let i = 0; i < 12; i++) {
        // Layout A: 4x3 uniform grid -> Layout B: diagonal feature cascade
        const ax = 120 + (i % 4) * 265, ay = 100 + Math.floor(i / 4) * 180, aw = 240, ah = 156;
        const bx = i === 0 ? 120 : 540 + ((i - 1) % 3) * 205;
        const by = i === 0 ? 100 : 100 + Math.floor((i - 1) / 3) * 135;
        const bw = i === 0 ? 390 : 185, bh = i === 0 ? 520 : 115;
        const x = lerp(ax, bx, p), y = lerp(ay, by, p), cw = lerp(aw, bw, p), ch = lerp(ah, bh, p);
        ctx.fillStyle = i === 0 ? th.accent : th.cardBg;
        ctx.strokeStyle = th.ink; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(x, y, cw, ch, 12); ctx.fill(); ctx.stroke();
      }
    },

    'tr:bottom-push-stack'(ctx, w, h, f, t, th) {
      const shift = inOutCubic(t) * h;
      ctx.save(); ctx.translate(0, -shift); drawSceneA(ctx, w, h, th, 'CHAPTER 01'); ctx.restore();
      ctx.save(); ctx.translate(0, h - shift); drawSceneB(ctx, w, h, th, 'CHAPTER 02'); ctx.restore();
    },

    'tr:text-as-mask-portal'(ctx, w, h, f, t, th) {
      const zoom = t > 0.55 ? 1 + Math.pow((t - 0.55) / 0.45, 3) * 18 : 1;
      ctx.fillStyle = th.bg; ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5); ctx.scale(zoom, zoom);
      ctx.font = '900 180px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = th.accent;
      ctx.fillText('NEXT', 0, 0);
      ctx.restore();
      if (t > 0.82) {
        ctx.save(); ctx.globalAlpha = clamp((t - 0.82) / 0.18, 0, 1);
        drawSceneB(ctx, w, h, th, 'ENTERED PORTAL');
        ctx.restore();
      }
    },

    // ======================== D. 5 Rhythm Montages ========================
    'rhythm:comic-panel-split'(ctx, w, h, f, t, th) {
      const panels = [
        { at: 0.05, col: '#2c6e8a', lbl: '機位 01 · 全景', x0: 0, x1: w * 0.36 },
        { at: 0.30, col: '#b02e22', lbl: '機位 02 · 中景', x0: w * 0.34, x1: w * 0.68 },
        { at: 0.55, col: '#181c26', lbl: '機位 03 · 特寫吃屏', x0: w * 0.66, x1: w },
      ];
      const expand = t > 0.78 ? outExpo((t - 0.78) / 0.22) : 0;
      panels.forEach((pn, i) => {
        if (t < pn.at) return;
        const x0 = i === 2 ? lerp(pn.x0, 0, expand) : pn.x0;
        ctx.save(); ctx.fillStyle = pn.col; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.moveTo(x0 + (i ? 28 : 0), 0); ctx.lineTo(pn.x1, 0); ctx.lineTo(pn.x1 - (i < 2 ? 28 : 0), h); ctx.lineTo(x0, h); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffffff'; ctx.font = '800 30px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(pn.lbl, (x0 + pn.x1) * 0.5, h * 0.52);
        ctx.restore();
      });
    },

    'rhythm:quad-split-parallel'(ctx, w, h, f, t, th) {
      const hw = w * 0.5, hh = h * 0.5;
      const quads = [
        { x: 0, y: 0, c: '#1e293b', lbl: 'QUAD A · 實時資料', off: 0 },
        { x: hw, y: 0, c: '#7c2d12', lbl: 'QUAD B · 運鏡推近', off: 0.08 },
        { x: 0, y: hh, c: '#14532d', lbl: 'QUAD C · 波形同步', off: 0.16 },
        { x: hw, y: hh, c: '#312e81', lbl: 'QUAD D · 結果收束', off: 0.24 },
      ];
      quads.forEach((q) => {
        const p = outBack(clamp((t - q.off) * 2.4, 0, 1));
        ctx.fillStyle = q.c; ctx.fillRect(q.x + 6, q.y + 6, hw - 12, hh - 12);
        ctx.save(); ctx.translate(q.x + hw * 0.5, q.y + hh * 0.5); ctx.scale(p, p);
        ctx.fillStyle = '#ffffff'; ctx.font = '800 28px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(q.lbl, 0, 10);
        ctx.restore();
      });
    },

    'rhythm:jump-cut-punch'(ctx, w, h, f, t, th) {
      // Zero-interpolation 3-step hard jump-cut zoom-in
      const step = t < 0.33 ? 0 : (t < 0.66 ? 1 : 2);
      const sc = [1.0, 1.38, 1.85][step];
      ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(sc, sc);
      ctx.fillStyle = th.cardBg; ctx.strokeStyle = th.accent; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.roundRect(-220, -120, 440, 240, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = th.ink; ctx.font = '900 44px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(`JUMP ×${sc.toFixed(2)}`, 0, 14);
      ctx.restore();
    },

    'rhythm:sakuga-timing-shift'(ctx, w, h, f, t, th) {
      // First half: stepped 10fps on-threes; second half: silky 30fps sprint
      const quantizedT = t < 0.55 ? Math.floor(t * 12) / 12 : t;
      const x = lerp(140, w - 140, quantizedT);
      const isSprint = t >= 0.55;
      ctx.fillStyle = isSprint ? th.accent : th.ink;
      ctx.beginPath(); ctx.arc(x, h * 0.5, 58, 0, Math.PI * 2); ctx.fill();
      if (isSprint) {
        for (let i = 1; i <= 4; i++) {
          ctx.globalAlpha = 0.28 / i;
          ctx.beginPath(); ctx.arc(x - i * 24, h * 0.5, 58 - i * 6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = th.ink; ctx.font = '700 24px monospace'; ctx.textAlign = 'center';
      ctx.fillText(isSprint ? 'ON-ONES · 30fps SILKY SPRINT' : 'ON-THREES · 10fps STEPPED', w * 0.5, h * 0.78);
    },

    'rhythm:trailer-bumper'(ctx, w, h, f, t, th) {
      if (t < 0.18) drawSceneA(ctx, w, h, th, 'HOOK CUT 01');
      else if (t < 0.36) drawSceneB(ctx, w, h, th, 'HOOK CUT 02');
      else if (t < 0.54) { ctx.fillStyle = th.accent; ctx.fillRect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.font = '900 62px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('HOOK CUT 03', w * 0.5, h * 0.52); }
      else if (t < 0.68) { ctx.fillStyle = '#050507'; ctx.fillRect(0, 0, w, h); } // 1-beat black silence
      else {
        const p = outBack(clamp((t - 0.68) * 3.5, 0, 1));
        ctx.fillStyle = '#0b0e14'; ctx.fillRect(0, 0, w, h);
        ctx.save(); ctx.translate(w * 0.5, h * 0.5); ctx.scale(p, p);
        ctx.fillStyle = '#ffffff'; ctx.font = '900 84px "Noto Sans TC", sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('正式片名揭曉', 0, 26);
        ctx.restore();
      }
    },
  };

  const CATALOG = [
    { id: 'fx:crash-zoom-punch', name: '6 幀急推撞停震屏', category: 'fx-camera', semantics: ['強調', '開篇鉤子', '數據衝擊'], input: ['圖', '網頁', '文'] },
    { id: 'fx:exploded-view', name: '3D 傾斜分層爆炸拆解', category: 'fx-camera', semantics: ['架構', '原理', '拆解'], input: ['圖', '文'] },
    { id: 'fx:graze-face-tour', name: '大傾角貼面低飛＋文字貼落', category: 'fx-camera', semantics: ['示範', '產品'], input: ['網頁', '圖'] },
    { id: 'fx:spotlight-hero-card', name: '暗場體積聚光鎖定繞框', category: 'fx-camera', semantics: ['核心概念', '高光'], input: ['圖', '文'] },
    { id: 'fx:scan-bracket-sweep', name: '取景角框＋往復掃描光帶', category: 'fx-camera', semantics: ['證據', '細節'], input: ['網頁', '圖'] },
    { id: 'fx:neon-frame-forerun', name: '霓虹先導框＋元件空降貼合', category: 'fx-camera', semantics: ['開篇鉤子', '產品'], input: ['網頁', '文'] },
    { id: 'fx:fracture-tiles', name: '5x5 3D 瓦片波紋聚合爆散', category: 'fx-camera', semantics: ['開篇鉤子', '轉折'], input: ['圖', '文'] },
    { id: 'fx:icon-field-colorize', name: '滿屏圖示品牌色波紋點亮', category: 'fx-camera', semantics: ['開篇鉤子', '總結'], input: ['文'] },
    { id: 'fx:anime-impact-frame', name: '動漫打擊幀（集中線＋負片）', category: 'fx-camera', semantics: ['數據衝擊', '轉折'], input: ['文'] },
    { id: 'fx:riso-misregistration-hit', name: '孔版雙色套印錯位撞擊', category: 'fx-camera', semantics: ['強調', '轉折'], input: ['文'] },
    { id: 'fx:glow-orb-flyline', name: '暗場光斑＋弧形飛線接力', category: 'fx-camera', semantics: ['流程', '整合', '架構'], input: ['文'] },
    { id: 'data:map-route-pin', name: '地圖虛線路徑＋圖釘重砸', category: 'data-extended', semantics: ['時間軸', '空間', '流程'], input: ['文'] },
    { id: 'data:needle-sweep-selftest', name: '儀表盤滿弧掃針自檢', category: 'data-extended', semantics: ['數據衝擊', '統計'], input: ['文'] },
    { id: 'data:tape-scroll-readout', name: '捲尺式數值刻度急停', category: 'data-extended', semantics: ['數據衝擊', '對比'], input: ['文'] },
    { id: 'data:oscilloscope-stream', name: '示波流線＋突發尖峰告警', category: 'data-extended', semantics: ['趨勢', '轉折', '數據衝擊'], input: ['文'] },
    { id: 'data:dot-swarm-regroup', name: '百點粒子群動態重分組', category: 'data-extended', semantics: ['比例', '對比', '統計'], input: ['文'] },
    { id: 'data:timeline-travel', name: '版本時間軸高速掠過停靠', category: 'data-extended', semantics: ['時間軸', '演進'], input: ['文'] },
    { id: 'data:changelog-scroll-brake', name: '長清單指數急剎＋目標抬升', category: 'data-extended', semantics: ['列舉', '強調'], input: ['文'] },
    { id: 'data:number-slab-pop', name: '實色塊砸出超大結論數字', category: 'data-extended', semantics: ['數據衝擊', '金句'], input: ['文'] },
    { id: 'data:info-term-card', name: '名詞解釋懸浮卡片', category: 'data-extended', semantics: ['定義', '核心概念'], input: ['文'] },
    { id: 'data:numbered-step-stack', name: '編號方塊條錯峰堆入', category: 'data-extended', semantics: ['步驟', '列舉'], input: ['文'] },
    { id: 'tr:black-slam', name: '全黑重砸硬切轉場', category: 'transition-adv', semantics: ['轉折', '迷思翻轉'], input: ['V', '圖', '文'] },
    { id: 'tr:particle-weld', name: '粒子熔焊轉場', category: 'transition-adv', semantics: ['轉折', '整合'], input: ['V', '圖', '文'] },
    { id: 'tr:caret-wipe', name: '編輯器游標橫掃擦除', category: 'transition-adv', semantics: ['轉折', '章節'], input: ['文', '網頁'] },
    { id: 'tr:circle-match-iris', name: '圓心匹配光圈炸開切場', category: 'transition-adv', semantics: ['連貫', '轉折'], input: ['圖', 'V'] },
    { id: 'tr:card-flip-reveal', name: '3D 翻面側稜亮閃揭結論', category: 'transition-adv', semantics: ['迷思翻轉', '數據衝擊'], input: ['圖', '文'] },
    { id: 'tr:card-flock-tumble', name: '三卡翻飛吸入炸煙霧環', category: 'transition-adv', semantics: ['總結', '章節'], input: ['圖', '文'] },
    { id: 'tr:barn-door-split', name: '對開門裂幕轉場', category: 'transition-adv', semantics: ['揭露', '章節'], input: ['V', '圖'] },
    { id: 'tr:blinds-slice', name: '12 葉片百葉窗波浪翻頁', category: 'transition-adv', semantics: ['章節', '對比'], input: ['V', '圖'] },
    { id: 'tr:glitch-displace', name: '16 橫條故障撕裂硬切', category: 'transition-adv', semantics: ['轉折', '科技'], input: ['V', '圖'] },
    { id: 'tr:ink-bleed-reveal', name: '墨滲鬚邊洇開換景', category: 'transition-adv', semantics: ['人文', '章節'], input: ['圖', '文'] },
    { id: 'tr:mosaic-reframe', name: '12 瓦片三版式連續變形', category: 'transition-adv', semantics: ['整合', '列舉'], input: ['圖'] },
    { id: 'tr:bottom-push-stack', name: '底邊上推整屏頂出換章', category: 'transition-adv', semantics: ['章節'], input: ['文', '圖'] },
    { id: 'tr:text-as-mask-portal', name: '巨型字腔穿透換景', category: 'transition-adv', semantics: ['開篇鉤子', '章節'], input: ['V', '文'] },
    { id: 'rhythm:comic-panel-split', name: '漫畫斜格三機位吃屏', category: 'rhythm', semantics: ['開篇鉤子', '快節奏'], input: ['V', '圖'] },
    { id: 'rhythm:quad-split-parallel', name: '2x2 四宮格錯峰資訊轟炸', category: 'rhythm', semantics: ['列舉', '開篇鉤子'], input: ['V', '圖'] },
    { id: 'rhythm:jump-cut-punch', name: '三級無補間跳切逼近', category: 'rhythm', semantics: ['強調', '快節奏'], input: ['圖', '文'] },
    { id: 'rhythm:sakuga-timing-shift', name: '拍三頓挫突切拍一衝刺', category: 'rhythm', semantics: ['轉折', '高光'], input: ['文'] },
    { id: 'rhythm:trailer-bumper', name: '三鏡速剪＋黑場靜默鉤子', category: 'rhythm', semantics: ['開篇鉤子'], input: ['V', '圖'] },
  ];

  function render(ctx, w, h, frame, totalFrames, effectId, theme = {}, opts = {}) {
    const f = Math.max(0, Math.round(frame));
    const t = clamp((f % totalFrames) / Math.max(1, totalFrames - 1), 0, 1);
    const th = normTheme(theme);
    const fn = RENDERERS[effectId];
    if (fn) fn(ctx, w, h, f, t, th, opts);
  }

  return { version: '6.1.0', CATALOG, RENDERERS, render };
});
