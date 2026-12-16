/**
 * presenter-layer.js (v6.3)
 * 零依賴人物／虛擬主播統一舞台圖層引擎（支援 file:// 與 CommonJS）
 *
 * 適用來源：
 *   1. HeyGen 真人 Avatar 影片（MP4 / 綠幕去背後透明 WebM / 逐幀透明 PNG 序列）
 *   2. Live2D Cubism / Anime2.5DRig 匯出之透明影片或 PNG 序列
 *   3. 單張去背插畫立繪或 Canvas 虛擬講者
 *
 * 核心能力：
 *   - 6 種電影級版位模式：full-bleed（全幅底層）、pip-circle（圓形浮框）、pip-squircle（圓角方框）、
 *     pip-frame（整合 ThemeFrame 8 式外框）、split-left / split-right（36/64 分屏）、cutout-sandwich（去背夾心層）
 *   - 16:9 與 9:16（Reels / TikTok / Shorts）安全區自動避讓，絕不遮擋底部字幕帶或平台按鈕
 *   - 確定性時間軸狀態內插（evalTimeline）：支援全幅 → 分屏 → 圓框讓位 → 隱藏等平滑過渡，純 frame 函數
 *   - 人物頭部焦點裁切（focusY，預設 0.22），圓框／方框絕不切頭
 *   - 可選音訊 RMS 聲波光環（吃 presenter_prep.mjs 產出的 rms.json，100% 確定性）
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOutCubic = (t) => {
    const x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };

  const MODES = [
    'full-bleed',
    'pip-circle',
    'pip-squircle',
    'pip-frame',
    'split-left',
    'split-right',
    'cutout-sandwich',
    'hidden',
  ];

  /** 依畫幅比例（16:9 或 9:16）計算安全區，避開底部字幕帶與 9:16 平台按鈕 */
  function getSafeMargins(W, H) {
    const isVertical = H > W;
    if (isVertical) {
      return {
        top: Math.round(H * 0.11),
        bottom: Math.round(H * 0.22),
        left: Math.round(W * 0.055),
        right: Math.round(W * 0.16), // 避開 Reels/TikTok/Shorts 右側互動鈕
      };
    }
    return {
      top: Math.round(H * 0.06),
      bottom: Math.round(H * 0.155), // 避開 16:9 底部字幕帶
      left: Math.round(W * 0.045),
      right: Math.round(W * 0.045),
    };
  }

  /** 計算每種版位模式之標準幾何狀態（純函數，可供跨模式平滑內插） */
  function computeModeRect(mode, W, H, opts = {}) {
    const safe = getSafeMargins(W, H);
    const isVertical = H > W;
    const anchor = opts.anchor || (isVertical ? 'tr' : 'br');
    const pipRatio = opts.pipScale || (isVertical ? 0.27 : 0.215);
    const pipSize = Math.round(Math.min(W, H) * pipRatio);
    const radiusOverride = opts.radius;

    if (mode === 'hidden') {
      const base = computeModeRect(opts.fallbackMode || 'pip-circle', W, H, opts);
      return { ...base, opacity: 0, scale: 0.72, mode: 'hidden' };
    }

    if (mode === 'full-bleed') {
      return {
        mode, x: 0, y: 0, w: W, h: H, radius: 0, isCircle: false,
        opacity: 1, scale: 1, borderWidth: 0, shadowAlpha: 0,
        scrim: opts.scrim !== undefined ? opts.scrim : 'bottom',
        focusX: opts.focusX ?? 0.5, focusY: opts.focusY ?? 0.24,
      };
    }

    if (mode === 'split-left' || mode === 'split-right') {
      const splitRatio = clamp(opts.splitRatio ?? 0.36, 0.24, 0.55);
      const pad = Math.round(Math.min(W, H) * 0.032);
      if (isVertical) {
        // 9:16 改為上下分屏（上 38% 講者，下 62% 圖解）
        const ph = Math.round(H * 0.36);
        const y = mode === 'split-left' ? safe.top : H - safe.bottom - ph;
        return {
          mode, x: safe.left, y, w: W - safe.left - safe.right, h: ph,
          radius: radiusOverride ?? 20, isCircle: false,
          opacity: 1, scale: 1, borderWidth: 2, shadowAlpha: 0.22,
          scrim: 'none', focusX: opts.focusX ?? 0.5, focusY: opts.focusY ?? 0.22,
        };
      }
      const pw = Math.round(W * splitRatio) - pad * 1.5;
      const ph = H - safe.top - safe.bottom;
      const x = mode === 'split-left' ? safe.left : W - safe.right - pw;
      return {
        mode, x, y: safe.top, w: pw, h: ph,
        radius: radiusOverride ?? 20, isCircle: false,
        opacity: 1, scale: 1, borderWidth: 2, shadowAlpha: 0.24,
        scrim: 'none', focusX: opts.focusX ?? 0.5, focusY: opts.focusY ?? 0.22,
      };
    }

    if (mode === 'cutout-sandwich') {
      const cw = Math.round(W * (isVertical ? 0.68 : 0.38));
      const ch = Math.round(H * (isVertical ? 0.52 : 0.84));
      const align = opts.align || 'right';
      const x = align === 'left' ? safe.left : align === 'center' ? Math.round((W - cw) * 0.5) : W - safe.right - cw;
      const y = H - ch;
      return {
        mode, x, y, w: cw, h: ch, radius: 0, isCircle: false,
        opacity: 1, scale: 1, borderWidth: 0, shadowAlpha: 0.28,
        scrim: 'none', focusX: opts.focusX ?? 0.5, focusY: opts.focusY ?? 0.18,
      };
    }

    // PiP modes: pip-circle, pip-squircle, pip-frame
    const w = mode === 'pip-circle' ? pipSize : Math.round(pipSize * (mode === 'pip-frame' ? 1.18 : 1.08));
    const h = mode === 'pip-circle' ? pipSize : Math.round(pipSize * (mode === 'pip-frame' ? 1.32 : 1.16));
    const isLeft = anchor === 'tl' || anchor === 'bl';
    const isTop = anchor === 'tl' || anchor === 'tr';
    const x = isLeft ? safe.left : W - safe.right - w;
    const y = isTop ? safe.top : H - safe.bottom - h;
    const isCircle = mode === 'pip-circle';
    return {
      mode, x, y, w, h,
      radius: isCircle ? Math.round(w * 0.5) : (radiusOverride ?? Math.round(Math.min(w, h) * 0.16)),
      isCircle,
      opacity: 1, scale: 1,
      borderWidth: opts.borderWidth ?? (isCircle ? 4 : 3),
      shadowAlpha: 0.30,
      scrim: 'none',
      focusX: opts.focusX ?? 0.5,
      focusY: opts.focusY ?? 0.20,
    };
  }

  /**
   * 確定性時間軸狀態求值器：依分段清單在鏡頭間平滑變形（例如 full-bleed → split-left → pip-circle → hidden）
   * segments: [{ startFrame, mode, transitionFrames=16, anchor?, pipScale?, align?, scrim?, nameTag? }]
   */
  function evalTimeline(frame, segments, W, H, defaults = {}) {
    if (!Array.isArray(segments) || segments.length === 0) {
      return computeModeRect(defaults.mode || 'pip-circle', W, H, defaults);
    }
    const sorted = segments.slice().sort((a, b) => (a.startFrame || 0) - (b.startFrame || 0));
    let idx = 0;
    for (let i = 0; i < sorted.length; i++) {
      if (frame >= (sorted[i].startFrame || 0)) idx = i;
    }
    const cur = sorted[idx];
    const curOpts = { ...defaults, ...cur };
    const toRect = computeModeRect(cur.mode || 'pip-circle', W, H, curOpts);

    if (idx === 0) return { ...toRect, ...curOpts, mode: cur.mode || toRect.mode };

    const transDur = Math.max(1, cur.transitionFrames ?? 16);
    const localF = frame - (cur.startFrame || 0);
    if (localF >= transDur) return { ...toRect, ...curOpts, mode: cur.mode || toRect.mode };

    const prev = sorted[idx - 1];
    const prevOpts = { ...defaults, ...prev };
    const fromRect = computeModeRect(prev.mode || 'pip-circle', W, H, prevOpts);
    const t = easeInOutCubic(localF / transDur);

    return {
      ...toRect,
      ...curOpts,
      mode: t < 0.5 ? fromRect.mode : toRect.mode,
      x: lerp(fromRect.x, toRect.x, t),
      y: lerp(fromRect.y, toRect.y, t),
      w: lerp(fromRect.w, toRect.w, t),
      h: lerp(fromRect.h, toRect.h, t),
      radius: lerp(fromRect.radius, toRect.radius, t),
      opacity: lerp(fromRect.opacity, toRect.opacity, t),
      scale: lerp(fromRect.scale, toRect.scale, t),
      borderWidth: lerp(fromRect.borderWidth, toRect.borderWidth, t),
      shadowAlpha: lerp(fromRect.shadowAlpha, toRect.shadowAlpha, t),
      focusX: lerp(fromRect.focusX, toRect.focusX, t),
      focusY: lerp(fromRect.focusY, toRect.focusY, t),
      isCircle: cur.mode === 'pip-circle' && t > 0.75,
      transitionT: t,
    };
  }

  /** 以頭像焦點（focusX, focusY）進行 Cover 等比裁切繪製，確保圓框／分屏不切頭 */
  function drawCoverMedia(ctx, media, dx, dy, dw, dh, focusX = 0.5, focusY = 0.22, zoom = 1.0) {
    const mw = media.videoWidth || media.naturalWidth || media.width || 0;
    const mh = media.videoHeight || media.naturalHeight || media.height || 0;
    if (!mw || !mh) return;
    const scale = Math.max(dw / mw, dh / mh) * Math.max(1, zoom);
    const sw = dw / scale;
    const sh = dh / scale;
    const sx = clamp((mw - sw) * focusX, 0, Math.max(0, mw - sw));
    const sy = clamp((mh - sh) * focusY, 0, Math.max(0, mh - sh));
    ctx.drawImage(media, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  function drawScrim(ctx, x, y, w, h, scrimMode, dark) {
    if (!scrimMode || scrimMode === 'none') return;
    const tint = dark ? 'rgba(6,8,14,' : 'rgba(18,16,14,';
    let g;
    if (scrimMode === 'bottom') {
      g = ctx.createLinearGradient(0, y + h * 0.48, 0, y + h);
      g.addColorStop(0, `${tint}0)`);
      g.addColorStop(1, `${tint}0.74)`);
    } else if (scrimMode === 'left') {
      g = ctx.createLinearGradient(x, 0, x + w * 0.62, 0);
      g.addColorStop(0, `${tint}0.76)`);
      g.addColorStop(1, `${tint}0)`);
    } else if (scrimMode === 'right') {
      g = ctx.createLinearGradient(x + w, 0, x + w * 0.38, 0);
      g.addColorStop(0, `${tint}0.76)`);
      g.addColorStop(1, `${tint}0)`);
    }
    if (g) {
      ctx.fillStyle = g;
      ctx.fillRect(x, y, w, h);
    }
  }

  /**
   * 繪製統一講者圖層
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} W
   * @param {number} H
   * @param {number} frame
   * @param {HTMLImageElement|HTMLCanvasElement|HTMLVideoElement} media
   * @param {object} config - { mode, segments, anchor, pipScale, frameKind, nameTag, rms, zoom, outlineWidth, ... }
   * @param {object} theme  - 來自 ColorSystem.toMGTheme(...) 或任意色票物件
   */
  function draw(ctx, W, H, frame, media, config = {}, theme = {}) {
    if (!media) return null;
    const th = {
      bg: theme.bg || '#101218',
      cardBg: theme.cardBg || '#1b1e28',
      ink: theme.ink || '#f4f4f6',
      muted: theme.muted || '#9ca3af',
      accent: theme.accent || '#5b8cff',
      accent2: theme.accent2 || '#3ee6d0',
      onAccent: theme.onAccent || '#ffffff',
      shadow: theme.shadow || '#000000',
      dark: theme.dark ?? true,
    };

    const st = config.segments
      ? evalTimeline(frame, config.segments, W, H, config)
      : { ...computeModeRect(config.mode || 'pip-circle', W, H, config), ...config };

    if (st.opacity <= 0.01) return st;

    const rms = clamp(
      typeof config.rms === 'number'
        ? config.rms
        : (Array.isArray(config.rmsByFrame) ? (config.rmsByFrame[Math.floor(frame)] || 0) : 0),
      0,
      1
    );

    ctx.save();
    ctx.globalAlpha = st.opacity;
    const cx = st.x + st.w * 0.5;
    const cy = st.y + st.h * 0.5;
    if (st.scale !== 1) {
      ctx.translate(cx, cy);
      ctx.scale(st.scale, st.scale);
      ctx.translate(-cx, -cy);
    }

    // 1. Cutout sandwich mode (transparent avatar directly on stage, optional soft shadow)
    if (st.mode === 'cutout-sandwich') {
      if (st.shadowAlpha > 0) {
        ctx.save();
        ctx.shadowColor = th.shadow;
        ctx.shadowBlur = 28;
        ctx.shadowOffsetY = 12;
        drawCoverMedia(ctx, media, st.x, st.y, st.w, st.h, st.focusX, st.focusY, config.zoom || 1);
        ctx.restore();
      } else {
        drawCoverMedia(ctx, media, st.x, st.y, st.w, st.h, st.focusX, st.focusY, config.zoom || 1);
      }
      ctx.restore();
      return st;
    }

    // 2. ThemeFrame mode (reuses MGStageKit.ThemeFrame if loaded)
    if (st.mode === 'pip-frame' && root.MGStageKit && root.MGStageKit.ThemeFrame) {
      root.MGStageKit.ThemeFrame.draw(ctx, { x: st.x, y: st.y, w: st.w, h: st.h }, config.frameKind || 'polaroid', {
        ink: th.ink,
        paper: th.cardBg,
        accent: th.accent,
        label: config.nameTag || 'HOST',
        drawMedia: (mc, inner) => {
          drawCoverMedia(mc, media, inner.x, inner.y, inner.w, inner.h, st.focusX, st.focusY, config.zoom || 1.04);
        },
      });
      ctx.restore();
      return st;
    }

    // 3. Speaking pulse halo for circle / squircle PiP
    if ((st.mode === 'pip-circle' || st.mode === 'pip-squircle') && rms > 0.03) {
      ctx.save();
      const expand = 5 + rms * 14;
      ctx.strokeStyle = th.accent;
      ctx.globalAlpha = st.opacity * (0.18 + rms * 0.45);
      ctx.lineWidth = 2.5 + rms * 3;
      ctx.beginPath();
      if (st.isCircle) {
        ctx.arc(cx, cy, st.w * 0.5 + expand, 0, Math.PI * 2);
      } else {
        ctx.roundRect(st.x - expand, st.y - expand, st.w + expand * 2, st.h + expand * 2, st.radius + expand * 0.5);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 4. Drop shadow behind framed shapes
    if (st.shadowAlpha > 0 && st.mode !== 'full-bleed') {
      ctx.save();
      ctx.shadowColor = th.shadow;
      ctx.shadowBlur = 32;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = th.cardBg;
      ctx.beginPath();
      if (st.isCircle) ctx.arc(cx, cy, st.w * 0.5, 0, Math.PI * 2);
      else ctx.roundRect(st.x, st.y, st.w, st.h, st.radius);
      ctx.fill();
      ctx.restore();
    }

    // 5. Clipped media fill
    ctx.save();
    ctx.beginPath();
    if (st.isCircle) ctx.arc(cx, cy, st.w * 0.5, 0, Math.PI * 2);
    else if (st.radius > 0) ctx.roundRect(st.x, st.y, st.w, st.h, st.radius);
    else ctx.rect(st.x, st.y, st.w, st.h);
    ctx.clip();

    // Subtle backing in case media is transparent WebM/PNG inside a PiP bubble
    if (st.mode !== 'full-bleed') {
      ctx.fillStyle = config.bubbleBg || th.cardBg;
      ctx.fillRect(st.x, st.y, st.w, st.h);
    }

    drawCoverMedia(ctx, media, st.x, st.y, st.w, st.h, st.focusX, st.focusY, config.zoom || 1.0);

    if (st.mode === 'full-bleed') {
      drawScrim(ctx, st.x, st.y, st.w, st.h, st.scrim, th.dark);
    }
    ctx.restore();

    // 6. Crisp border ring
    if (st.borderWidth > 0) {
      ctx.save();
      ctx.strokeStyle = config.borderColor || (st.mode === 'pip-circle' ? th.accent : th.ink);
      ctx.lineWidth = st.borderWidth;
      ctx.beginPath();
      if (st.isCircle) ctx.arc(cx, cy, st.w * 0.5, 0, Math.PI * 2);
      else ctx.roundRect(st.x, st.y, st.w, st.h, st.radius);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Optional Name Tag pill below/inside PiP or Split
    if (config.nameTag && st.mode !== 'full-bleed') {
      ctx.save();
      ctx.font = '700 14px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
      const tw = ctx.measureText(config.nameTag).width;
      const pw = tw + 22;
      const ph = 26;
      const px = cx - pw * 0.5;
      const py = st.y + st.h - ph * 0.55;
      ctx.fillStyle = th.accent;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph, 999);
      ctx.fill();
      ctx.fillStyle = th.onAccent;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(config.nameTag, cx, py + ph * 0.52);
      ctx.restore();
    }

    ctx.restore();
    return st;
  }

  /**
   * 內建確定性示意講者（供離線預覽／無素材測試使用，100% 純 frame 函數、零隨機）
   * @param {HTMLCanvasElement} targetCanvas
   * @param {number} frame
   * @param {object} opts - { theme, transparentBg, fps }
   */
  function renderDemoHost(targetCanvas, frame, opts = {}) {
    const ctx = targetCanvas.getContext('2d');
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    const fps = opts.fps || 30;
    const t = frame / fps;
    const th = opts.theme || { bg: '#1e2436', accent: '#5b8cff', accent2: '#3ee6d0', ink: '#f2f5ff' };

    ctx.clearRect(0, 0, w, h);
    if (!opts.transparentBg) {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1e273a');
      g.addColorStop(1, '#111622');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // Soft studio key-light circle
      const rg = ctx.createRadialGradient(w * 0.5, h * 0.34, 12, w * 0.5, h * 0.34, w * 0.46);
      rg.addColorStop(0, 'rgba(91,140,255,0.22)');
      rg.addColorStop(1, 'rgba(91,140,255,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }

    // Deterministic breathing, nod, blink & lip-sync curve
    const breathY = Math.sin(t * 2.2) * (h * 0.008);
    const nod = Math.sin(t * 3.8) * 0.035;
    const blinkCycle = (t * 0.28) % 1;
    const blink = blinkCycle > 0.94 ? Math.sin(((blinkCycle - 0.94) / 0.06) * Math.PI) : 0;
    const speech = Math.max(0, 0.5 + 0.5 * Math.sin(t * 14.5) * Math.cos(t * 5.3));

    const cx = w * 0.5;
    const baseY = h * 0.96 + breathY;

    ctx.save();
    // Shoulders & jacket
    ctx.fillStyle = '#253147';
    ctx.beginPath();
    ctx.ellipse(cx, baseY + h * 0.05, w * 0.34, h * 0.33, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    // Shirt collar accent
    ctx.fillStyle = th.accent;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.08, h * 0.66 + breathY);
    ctx.lineTo(cx, h * 0.80 + breathY);
    ctx.lineTo(cx + w * 0.08, h * 0.66 + breathY);
    ctx.closePath();
    ctx.fill();

    // Neck
    ctx.fillStyle = '#f2cbb0';
    ctx.fillRect(cx - w * 0.045, h * 0.51 + breathY, w * 0.09, h * 0.16);

    // Head transform
    const headX = cx;
    const headY = h * 0.36 + breathY;
    ctx.translate(headX, headY);
    ctx.rotate(nod);

    // Back hair
    ctx.fillStyle = '#1b2030';
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.02, w * 0.19, h * 0.20, 0, 0, Math.PI * 2);
    ctx.fill();

    // Face
    ctx.fillStyle = '#f7d5bc';
    ctx.beginPath();
    ctx.ellipse(0, h * 0.015, w * 0.145, h * 0.165, 0, 0, Math.PI * 2);
    ctx.fill();

    // Front hair bangs
    ctx.fillStyle = '#1b2030';
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.09, w * 0.165, h * 0.10, 0, Math.PI, Math.PI * 2);
    ctx.fill();

    // Eyes with deterministic blink
    const eyeH = Math.max(2, h * 0.024 * (1 - blink * 0.92));
    ctx.fillStyle = '#181c28';
    ctx.beginPath(); ctx.ellipse(-w * 0.052, -h * 0.005, w * 0.019, eyeH, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(w * 0.052, -h * 0.005, w * 0.019, eyeH, 0, 0, Math.PI * 2); ctx.fill();
    if (blink < 0.6) {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(-w * 0.046, -h * 0.012, w * 0.006, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w * 0.058, -h * 0.012, w * 0.006, 0, Math.PI * 2); ctx.fill();
    }

    // Minimal glasses frame
    ctx.strokeStyle = th.accent2 || '#3ee6d0';
    ctx.lineWidth = Math.max(2, w * 0.005);
    ctx.strokeRect(-w * 0.095, -h * 0.04, w * 0.082, h * 0.068);
    ctx.strokeRect(w * 0.013, -h * 0.04, w * 0.082, h * 0.068);
    ctx.beginPath(); ctx.moveTo(-w * 0.013, -h * 0.008); ctx.lineTo(w * 0.013, -h * 0.008); ctx.stroke();

    // Mouth driven by deterministic speech curve
    ctx.fillStyle = '#a83c48';
    const mh = h * (0.008 + speech * 0.032);
    const mw = w * (0.036 + speech * 0.016);
    ctx.beginPath();
    ctx.ellipse(0, h * 0.085, mw, mh, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    return speech;
  }

  /**
   * 確定性逐幀 PNG 序列載入器（供無頭 Chrome 任意跳幀算繪用）
   * manifest: { dir, pattern: 'frame_%06d.png', frameCount, fps, rmsByFrame }
   */
  class FrameSequenceSource {
    constructor(manifest) {
      this.manifest = manifest;
      this.cache = new Map();
    }
    urlForFrame(frame) {
      const idx = clamp(Math.floor(frame), 0, Math.max(0, (this.manifest.frameCount || 1) - 1)) + 1;
      const padded = String(idx).padStart(6, '0');
      const base = String(this.manifest.dir || '.').replace(/\/$/, '');
      return `${base}/frame_${padded}.png`;
    }
    loadFrame(frame) {
      const url = this.urlForFrame(frame);
      if (this.cache.has(url)) return Promise.resolve(this.cache.get(url));
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          if (this.cache.size > 90) {
            const firstKey = this.cache.keys().next().value;
            this.cache.delete(firstKey);
          }
          this.cache.set(url, img);
          resolve(img);
        };
        img.onerror = (e) => reject(e);
        img.src = url;
      });
    }
  }

  const api = {
    version: '6.3.0',
    MODES,
    getSafeMargins,
    computeModeRect,
    evalTimeline,
    drawCoverMedia,
    draw,
    renderDemoHost,
    FrameSequenceSource,
  };

  root.PresenterLayer = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
