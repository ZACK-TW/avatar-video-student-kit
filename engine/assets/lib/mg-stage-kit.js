/**
 * mg-stage-kit.js (v6 Phase 2)
 * 零依賴、100% 確定性（純 frame 函數）MG 舞台與鏡頭運動系統（Browser Global + CommonJS）
 *
 * 包含 6 大舞台子系統：
 *  1. CameraRig        — 極緩推拉／微移相機（強制末段留白穩定期，零意外 idle wobble）
 *  2. DemoteMachine    — 四態讓位狀態機（hidden -> active -> demoted -> exit），新舊重點平順交棒不重疊
 *  3. LongTakeWorld    — 虛擬大畫布單軌長鏡頭（Waypoints 平滑滑行）
 *  4. StageTransition  — 6 式畫面內運動承接轉場（whip-pan / push-through / pullback-cool / shape-wipe / overexpose-flip / line-carry）
 *  5. ThemeFrame       — 8 式可換皮媒體容器外框（vintage-browser / magazine-frame / film-35mm / polaroid / blueprint / notebook / postage-stamp / double-hairline）
 *  6. HeroHighlight    — 節制高光系統（主角柔光、光環、單次掃光）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MGStageKit = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function invLerp(a, b, v) { return b === a ? 0 : clamp((v - a) / (b - a), 0, 1); }

  const EASE = {
    linear: (t) => clamp(t, 0, 1),
    outCubic: (t) => { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); },
    inCubic: (t) => { const u = clamp(t, 0, 1); return u * u * u; },
    inOutCubic: (t) => {
      const u = clamp(t, 0, 1);
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    },
    outExpo: (t) => {
      const u = clamp(t, 0, 1);
      return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u);
    },
    inOutQuart: (t) => {
      const u = clamp(t, 0, 1);
      return u < 0.5 ? 8 * u * u * u * u : 1 - Math.pow(-2 * u + 2, 4) / 2;
    },
    outBack: (t) => {
      const u = clamp(t, 0, 1);
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
    },
    springSettle: (t) => {
      const u = clamp(t, 0, 1);
      if (u <= 0) return 0;
      if (u >= 1) return 1;
      return 1 - Math.exp(-7.5 * u) * Math.cos(10.5 * u);
    },
  };

  function getEase(name) {
    return typeof name === 'function' ? name : (EASE[name] || EASE.inOutCubic);
  }

  // 1. CameraRig: 極緩推拉相機（運鏡於離場前 holdTailFrames 自動收尾定住）
  const CameraRig = {
    eval(frame, spec = {}) {
      const startFrame = spec.startFrame ?? 0;
      const durationFrames = Math.max(1, spec.durationFrames ?? 120);
      const holdTailFrames = Math.min(Math.floor(durationFrames * 0.45), spec.holdTailFrames ?? 30);
      const activeDur = Math.max(1, durationFrames - holdTailFrames);
      const rawT = clamp((frame - startFrame) / activeDur, 0, 1);
      const p = getEase(spec.ease || 'inOutCubic')(rawT);

      const mode = spec.mode || 'push-in'; // push-in | pull-out | pan-right | pan-left | static
      const fromScale = spec.fromScale ?? (mode === 'pull-out' ? 1.055 : 1.0);
      const toScale = spec.toScale ?? (mode === 'push-in' ? 1.055 : (mode === 'pull-out' ? 1.0 : 1.02));
      const fromX = spec.fromX ?? (mode === 'pan-right' ? -18 : mode === 'pan-left' ? 18 : 0);
      const toX = spec.toX ?? (mode === 'pan-right' ? 18 : mode === 'pan-left' ? -18 : 0);
      const fromY = spec.fromY ?? 0;
      const toY = spec.toY ?? 0;

      if (mode === 'static') return { scale: 1, tx: 0, ty: 0, progress: p, settled: true };
      return {
        scale: lerp(fromScale, toScale, p),
        tx: lerp(fromX, toX, p),
        ty: lerp(fromY, toY, p),
        progress: p,
        settled: rawT >= 1,
      };
    },
    apply(ctx, width, height, cam) {
      ctx.translate(width * 0.5 + (cam.tx || 0), height * 0.5 + (cam.ty || 0));
      ctx.scale(cam.scale || 1, cam.scale || 1);
      ctx.translate(-width * 0.5, -height * 0.5);
    },
  };

  // 2. DemoteMachine: 讓位狀態機（新重點進場時舊主體退讓留守，防重疊）
  const DemoteMachine = {
    stateAt(frame, item) {
      const enterAt = item.enterAt ?? 0;
      const enterDur = Math.max(1, item.enterFrames ?? 18);
      const demoteAt = item.demoteAt ?? Infinity;
      const demoteDur = Math.max(1, item.demoteFrames ?? 16);
      const exitAt = item.exitAt ?? Infinity;
      const exitDur = Math.max(1, item.exitFrames ?? 12);

      if (frame < enterAt) {
        return { phase: 'hidden', opacity: 0, scale: 0.92, dx: 0, dy: 24, demoteProgress: 0 };
      }

      const pIn = EASE.outCubic(invLerp(enterAt, enterAt + enterDur, frame));
      const pDemote = Number.isFinite(demoteAt) ? EASE.inOutCubic(invLerp(demoteAt, demoteAt + demoteDur, frame)) : 0;
      const pOut = Number.isFinite(exitAt) ? EASE.inCubic(invLerp(exitAt, exitAt + exitDur, frame)) : 0;

      if (pOut >= 1) {
        return { phase: 'exit', opacity: 0, scale: 0.85, dx: item.demoteDx ?? -220, dy: item.demoteDy ?? -120, demoteProgress: 1 };
      }

      const targetScale = item.demoteScale ?? 0.72;
      const targetOpacity = item.demoteOpacity ?? 0.48;
      const targetDx = item.demoteDx ?? -220;
      const targetDy = item.demoteDy ?? -110;

      const scale = lerp(lerp(0.92, 1.0, pIn), targetScale, pDemote) * lerp(1, 0.94, pOut);
      const opacity = lerp(pIn, targetOpacity, pDemote) * (1 - pOut);
      const dx = lerp(0, targetDx, pDemote);
      const dy = lerp(lerp(24, 0, pIn), targetDy, pDemote) - pOut * 14;

      let phase = 'active';
      if (pOut > 0) phase = 'exit';
      else if (pDemote > 0) phase = 'demoted';
      else if (pIn < 1) phase = 'enter';

      return { phase, opacity, scale, dx, dy, demoteProgress: pDemote };
    },
  };

  // 3. LongTakeWorld: 單軌長鏡頭世界畫布
  class LongTakeWorld {
    constructor(opts = {}) {
      this.worldWidth = opts.worldWidth || 4000;
      this.worldHeight = opts.worldHeight || 2500;
      this.waypoints = Array.isArray(opts.waypoints) ? opts.waypoints.slice().sort((a, b) => a.frame - b.frame) : [
        { frame: 0, x: 800, y: 600, zoom: 1.0 },
        { frame: 120, x: 2200, y: 1100, zoom: 1.08 },
      ];
    }
    cameraAt(frame) {
      const wps = this.waypoints;
      if (wps.length === 0) return { x: 0, y: 0, zoom: 1 };
      if (frame <= wps[0].frame) return { x: wps[0].x, y: wps[0].y, zoom: wps[0].zoom ?? 1 };
      const last = wps[wps.length - 1];
      if (frame >= last.frame) return { x: last.x, y: last.y, zoom: last.zoom ?? 1 };
      for (let i = 0; i < wps.length - 1; i++) {
        const a = wps[i];
        const b = wps[i + 1];
        if (frame >= a.frame && frame <= b.frame) {
          const p = getEase(b.ease || 'inOutCubic')(invLerp(a.frame, b.frame, frame));
          return {
            x: lerp(a.x, b.x, p),
            y: lerp(a.y, b.y, p),
            zoom: lerp(a.zoom ?? 1, b.zoom ?? 1, p),
          };
        }
      }
      return { x: last.x, y: last.y, zoom: last.zoom ?? 1 };
    }
    begin(ctx, viewW, viewH, frame) {
      const cam = this.cameraAt(frame);
      ctx.save();
      ctx.translate(viewW * 0.5, viewH * 0.5);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);
      return cam;
    }
    end(ctx) {
      ctx.restore();
    }
  }

  // 4. StageTransition: 6 式畫面內運動承接轉場
  const StageTransition = {
    KINDS: ['whip-pan', 'push-through', 'pullback-cool', 'shape-wipe', 'overexpose-flip', 'line-carry'],
    render(ctx, w, h, rawProgress, kind, opts = {}) {
      const p = clamp(rawProgress, 0, 1);
      const drawFrom = opts.drawFrom || (() => {});
      const drawTo = opts.drawTo || (() => {});
      const accent = opts.accent || '#b02e22';
      const bg = opts.bg || '#f6f2e8';

      if (kind === 'whip-pan') {
        const dir = opts.dir === 'left' ? -1 : 1;
        const e = EASE.inOutQuart(p);
        const shift = e * w * dir;
        const streak = Math.sin(p * Math.PI);
        ctx.save();
        ctx.translate(-shift, 0);
        drawFrom(ctx);
        ctx.restore();
        ctx.save();
        ctx.translate(w * dir - shift, 0);
        drawTo(ctx);
        ctx.restore();
        if (streak > 0.05) {
          ctx.save();
          ctx.globalAlpha = streak * 0.24;
          const grad = ctx.createLinearGradient(0, 0, w, 0);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(0.5, bg);
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        }
        return;
      }

      if (kind === 'push-through') {
        const e = EASE.inOutCubic(p);
        if (p < 0.5) {
          const u = e * 2;
          ctx.save();
          ctx.translate(w * 0.5, h * 0.5);
          ctx.scale(1 + u * 0.45, 1 + u * 0.45);
          ctx.translate(-w * 0.5, -h * 0.5);
          ctx.globalAlpha = 1 - u;
          drawFrom(ctx);
          ctx.restore();
        } else {
          const u = (e - 0.5) * 2;
          ctx.save();
          ctx.translate(w * 0.5, h * 0.5);
          ctx.scale(0.84 + u * 0.16, 0.84 + u * 0.16);
          ctx.translate(-w * 0.5, -h * 0.5);
          ctx.globalAlpha = u;
          drawTo(ctx);
          ctx.restore();
        }
        return;
      }

      if (kind === 'pullback-cool') {
        const e = EASE.inOutCubic(p);
        ctx.save();
        drawTo(ctx);
        ctx.restore();
        if (p < 0.99) {
          const sc = lerp(1.0, 0.62, e);
          const alpha = 1 - EASE.inCubic(p);
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.translate(w * 0.5, h * 0.5);
          ctx.scale(sc, sc);
          ctx.translate(-w * 0.5, -h * 0.5);
          drawFrom(ctx);
          ctx.restore();
        }
        return;
      }

      if (kind === 'shape-wipe') {
        const e = EASE.inOutQuart(p);
        if (p < 0.5) drawFrom(ctx);
        else drawTo(ctx);
        const leadX = lerp(-w * 0.25, w * 1.25, e);
        const bandW = w * 0.52 * Math.sin(p * Math.PI);
        if (bandW > 2) {
          ctx.save();
          ctx.fillStyle = accent;
          ctx.beginPath();
          ctx.moveTo(leadX - bandW, 0);
          ctx.lineTo(leadX + bandW * 0.25, 0);
          ctx.lineTo(leadX + bandW * 0.05, h);
          ctx.lineTo(leadX - bandW * 1.2, h);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        return;
      }

      if (kind === 'overexpose-flip') {
        const flash = Math.pow(Math.sin(p * Math.PI), 1.6);
        if (p < 0.5) drawFrom(ctx);
        else drawTo(ctx);
        ctx.save();
        ctx.fillStyle = opts.flashColor || '#faf7f0';
        ctx.globalAlpha = flash * 0.88;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        return;
      }

      // default: line-carry
      const e = EASE.inOutCubic(p);
      ctx.save();
      if (p < 0.5) {
        drawFrom(ctx);
      } else {
        drawTo(ctx);
      }
      const lineY = h * (opts.lineYRatio ?? 0.78);
      const x1 = lerp(w * 0.08, w * 0.92, clamp(e * 1.35, 0, 1));
      const x0 = lerp(w * 0.08, w * 0.92, clamp((e - 0.35) * 1.54, 0, 1));
      ctx.strokeStyle = accent;
      ctx.lineWidth = opts.lineWidth || 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, lineY);
      ctx.lineTo(x1, lineY);
      ctx.stroke();
      ctx.restore();
    },
  };

  // 5. ThemeFrame: 8 式可換皮媒體容器外框（絕不畫假播放器進度條）
  const ThemeFrame = {
    KINDS: [
      'vintage-browser', 'magazine-frame', 'film-35mm', 'polaroid',
      'blueprint', 'notebook', 'postage-stamp', 'double-hairline',
    ],
    draw(ctx, rect, kind, opts = {}) {
      const { x, y, w, h } = rect;
      const ink = opts.ink || '#1f2329';
      const paper = opts.paper || '#f6f2e8';
      const accent = opts.accent || '#b02e22';
      const label = opts.label || '';
      const drawMedia = opts.drawMedia || null;

      ctx.save();
      // Subtle grounded drop shadow
      ctx.shadowColor = 'rgba(20, 22, 28, 0.14)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 10;

      let inner = { x: x + 12, y: y + 12, w: w - 24, h: h - 24 };

      if (kind === 'vintage-browser') {
        const barH = 34;
        ctx.fillStyle = paper;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 10);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x, y + barH);
        ctx.lineTo(x + w, y + barH);
        ctx.stroke();
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.arc(x + 18 + i * 16, y + barH * 0.5, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = i === 0 ? accent : ink;
          ctx.globalAlpha = i === 0 ? 0.85 : 0.35;
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (label) {
          ctx.fillStyle = ink;
          ctx.font = '600 13px sans-serif';
          ctx.fillText(label, x + 76, y + 22);
        }
        inner = { x: x + 8, y: y + barH + 8, w: w - 16, h: h - barH - 16 };
      } else if (kind === 'film-35mm') {
        ctx.fillStyle = '#181a1f';
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        const rail = 26;
        ctx.fillStyle = paper;
        for (let sx = x + 14; sx < x + w - 18; sx += 28) {
          ctx.fillRect(sx, y + 7, 14, 10);
          ctx.fillRect(sx, y + h - 17, 14, 10);
        }
        inner = { x: x + 10, y: y + rail, w: w - 20, h: h - rail * 2 };
      } else if (kind === 'polaroid') {
        const bottomPad = Math.max(46, Math.round(h * 0.16));
        ctx.fillStyle = '#faf7f0';
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(30,30,30,0.18)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x, y, w, h);
        if (label) {
          ctx.fillStyle = ink;
          ctx.font = 'italic 16px serif';
          ctx.textAlign = 'center';
          ctx.fillText(label, x + w * 0.5, y + h - bottomPad * 0.38);
          ctx.textAlign = 'left';
        }
        inner = { x: x + 16, y: y + 16, w: w - 32, h: h - 16 - bottomPad };
      } else if (kind === 'blueprint') {
        ctx.fillStyle = '#14263d';
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(176, 214, 245, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
        const tick = 14;
        ctx.strokeStyle = '#9fd3ff';
        ctx.lineWidth = 2;
        [[x + 4, y + 4, 1, 1], [x + w - 4, y + 4, -1, 1], [x + 4, y + h - 4, 1, -1], [x + w - 4, y + h - 4, -1, -1]].forEach(([cx, cy, dx, dy]) => {
          ctx.beginPath();
          ctx.moveTo(cx + dx * tick, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + dy * tick);
          ctx.stroke();
        });
        inner = { x: x + 16, y: y + 16, w: w - 32, h: h - 32 };
      } else if (kind === 'notebook') {
        ctx.fillStyle = paper;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 8);
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // Top spiral rings
        for (let rx = x + 28; rx < x + w - 20; rx += 26) {
          ctx.fillStyle = '#2b2e36';
          ctx.beginPath();
          ctx.arc(rx, y + 14, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#555b66';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(rx, y + 4, 7, Math.PI * 0.9, Math.PI * 2.1);
          ctx.stroke();
        }
        inner = { x: x + 14, y: y + 28, w: w - 28, h: h - 42 };
      } else if (kind === 'postage-stamp') {
        ctx.fillStyle = paper;
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 6]);
        ctx.strokeRect(x + 4, y + 4, w - 8, h - 8);
        ctx.setLineDash([]);
        inner = { x: x + 16, y: y + 16, w: w - 32, h: h - 32 };
      } else if (kind === 'double-hairline') {
        ctx.fillStyle = paper;
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x, y, w, h);
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
        inner = { x: x + 12, y: y + 12, w: w - 24, h: h - 24 };
      } else {
        // magazine-frame
        ctx.fillStyle = paper;
        ctx.fillRect(x, y, w, h);
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
        ctx.fillStyle = accent;
        ctx.fillRect(x, y, w, 5);
        inner = { x: x + 14, y: y + 18, w: w - 28, h: h - 32 };
      }

      if (drawMedia) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(inner.x, inner.y, inner.w, inner.h);
        ctx.clip();
        drawMedia(ctx, inner);
        ctx.restore();
      }
      ctx.restore();
      return inner;
    },
  };

  // 6. HeroHighlight: 節制高光系統（主角柔光、聚焦光環、限量掃光）
  const HeroHighlight = {
    drawGlow(ctx, cx, cy, radius, color = '#7a5af8', alpha = 0.28) {
      ctx.save();
      const grad = ctx.createRadialGradient(cx, cy, radius * 0.08, cx, cy, radius);
      grad.addColorStop(0, color);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
    drawRing(ctx, cx, cy, radius, progress, color = '#7a5af8', lineWidth = 3) {
      const p = EASE.outCubic(progress);
      if (p <= 0) return;
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.globalAlpha = (1 - p * 0.35);
      ctx.beginPath();
      ctx.arc(cx, cy, radius * lerp(0.7, 1.0, p), -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * p);
      ctx.stroke();
      ctx.restore();
    },
    drawLightSweep(ctx, w, h, progress, color = '#a78bfa', alpha = 0.45) {
      const p = clamp(progress, 0, 1);
      if (p <= 0 || p >= 1) return;
      const cx = lerp(-w * 0.25, w * 1.25, EASE.inOutCubic(p));
      const band = w * 0.22;
      ctx.save();
      const grad = ctx.createLinearGradient(cx - band, 0, cx + band, h * 0.35);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.5, color);
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = alpha * Math.sin(p * Math.PI);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    },
  };

  const CATALOG = [
    { id: 'mg-stage:camera-push', name: '極緩推拉相機', category: 'stage', semantics: ['說明', '敘事', '開篇鉤子', '收束'], input: ['V', '圖', '網頁', '文'] },
    { id: 'mg-stage:demote-yield', name: '四態讓位狀態機', category: 'stage', semantics: ['對比', '列舉', '遞進', '因果'], input: ['圖', '文'] },
    { id: 'mg-stage:long-take-world', name: '長鏡頭世界畫布', category: 'stage', semantics: ['流程', '步驟', '架構', '時間軸'], input: ['圖', '文'] },
    { id: 'mg-stage:whip-pan', name: '甩鏡動態模糊轉場', category: 'transition', semantics: ['轉折', '對比', '快節奏'], input: ['V', '圖', '文'] },
    { id: 'mg-stage:push-through', name: '穿鏡推入轉場', category: 'transition', semantics: ['深入', '揭露', '因果'], input: ['V', '圖', '文'] },
    { id: 'mg-stage:shape-wipe', name: '幾何色塊掃場轉場', category: 'transition', semantics: ['章節', '轉折'], input: ['V', '圖', '文'] },
    { id: 'mg-stage:line-carry', name: '全場景承線轉場', category: 'transition', semantics: ['因果', '連貫', '流程'], input: ['圖', '文'] },
    { id: 'mg-stage:theme-frame', name: '8 式可換皮媒體外框', category: 'container', semantics: ['證據', '引用', '示範'], input: ['V', '網頁'] },
    { id: 'mg-stage:hero-highlight', name: '主角柔光與限量掃光', category: 'highlight', semantics: ['定義', '核心概念', '金句'], input: ['文', '圖'] },
  ];

  return {
    version: '6.0.0',
    EASE,
    CameraRig,
    DemoteMachine,
    LongTakeWorld,
    StageTransition,
    ThemeFrame,
    HeroHighlight,
    CATALOG,
  };
});
