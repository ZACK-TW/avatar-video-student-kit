/**
 * generative-canvas-engine.js
 * Track A-Canvas2D：自包含無狀態 2D 生成藝術與繪圖儀引擎（零外部依賴，100% 任意 Seek）
 * 移植自 lemo-opuscar / p5.js / iart-ai 生成藝術原語：
 *  1. 'flow-field'      流場風線（Curl Noise 向量場 + 數百條有機漸隱軌跡）
 *  2. 'pen-plotter'     筆式繪圖儀（暖紙 + 機械精準等高線 + 平行排線陰影 + 虛擬筆尖繪製）
 *  3. 'oscilloscope'    示波器數學（CRT 螢光磷光餘暉 + 李薩如/傅立葉諧波疊加）
 *  4. 'flying-white'    飛白毛筆與多鬃筆觸（Loaded Brushstroke + 12fps 拍二手作感 + 朱紅印章）
 *  5. 'firefly-swarm'   螢火光點與群聚流（發光微塵 + 柔和景深光暈 + 視差浮動）
 *
 * 依賴：先載入 ./glsl-snippets.js（使用其確定性 createSeededRandom）
 */
(function (root) {
  'use strict';

  function smoothNoise2D(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const h = (ix, iy) => {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  class GenerativeCanvasEngine {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.width = options.width || canvas.width || 1280;
      this.height = options.height || canvas.height || 720;
      this.seed = options.seed !== undefined ? options.seed : 19;
      this.mode = options.mode || 'flow-field';
      this.ctx = canvas.getContext('2d');
    }

    setMode(mode) { this.mode = mode; }
    setSeed(seed) { this.seed = seed; }

    renderFrame(frame, durationFrames = 180, fps = 30) {
      const f = Math.max(0, Math.min(durationFrames - 1, Math.round(frame)));
      const t = f / fps;
      const prog = f / Math.max(1, durationFrames - 1);
      const ctx = this.ctx;
      ctx.save();
      if (this.mode === 'flow-field') this._renderFlowField(ctx, t, prog);
      else if (this.mode === 'pen-plotter') this._renderPenPlotter(ctx, t, prog);
      else if (this.mode === 'oscilloscope') this._renderOscilloscope(ctx, t, prog);
      else if (this.mode === 'flying-white') this._renderFlyingWhite(ctx, f, t, prog);
      else this._renderFireflySwarm(ctx, t, prog);
      ctx.restore();
      return f;
    }

    // 1. 流場風線（Curl / Noise Flow Field）
    _renderFlowField(ctx, t, prog) {
      const W = this.width, H = this.height;
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#09111c'); bg.addColorStop(1, '#102030');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

      const rng = root.ArtisticGLSL.createSeededRandom(this.seed * 31 + 7);
      const count = 260;
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        let x = rng() * W, y = rng() * H;
        const speed = 4.2 + rng() * 5.0;
        const steps = 22 + Math.floor(rng() * 28);
        const phase = rng();
        const hue = 185 + phase * 42 + Math.sin(t + phase * 6) * 14;
        const alpha = (0.14 + 0.34 * phase) * Math.sin(Math.min(1, prog * 2.2) * Math.PI * 0.5);

        ctx.beginPath();
        // 讓起點隨時間沿流場漂移，仍維持純函式無狀態
        const shift = t * 18 * (0.6 + phase * 0.8);
        x = (x + shift) % (W + 120) - 60;
        ctx.moveTo(x, y);
        for (let s = 0; s < steps; s++) {
          const n = smoothNoise2D(x * 0.0028 + t * 0.14, y * 0.0028 - t * 0.08, this.seed);
          const ang = n * Math.PI * 4.0 + Math.sin(y * 0.004 + t * 0.6) * 0.6;
          x += Math.cos(ang) * speed;
          y += Math.sin(ang) * speed;
          ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `hsla(${hue}, 78%, 68%, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 0.8 + phase * 1.6;
        ctx.stroke();
      }
    }

    // 2. 筆式繪圖儀（Pen Plotter — 精密等高線 + 機械筆尖繪製）
    _renderPenPlotter(ctx, t, prog) {
      const W = this.width, H = this.height;
      ctx.fillStyle = '#f4efe3'; ctx.fillRect(0, 0, W, H);

      // 細微工程格線
      ctx.strokeStyle = 'rgba(30, 36, 48, 0.06)'; ctx.lineWidth = 1;
      for (let x = 80; x < W; x += 80) { ctx.beginPath(); ctx.moveTo(x, 40); ctx.lineTo(x, H - 40); ctx.stroke(); }
      for (let y = 80; y < H; y += 80) { ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(W - 40, y); ctx.stroke(); }

      // 繪圖框線與四隅校準十字
      ctx.strokeStyle = 'rgba(26, 30, 38, 0.45)'; ctx.lineWidth = 1.2;
      ctx.strokeRect(56, 48, W - 112, H - 96);

      // 逐條繪製地形剖面波線（模擬物理筆式繪圖儀的繪製進度）
      const rows = 42, cols = 120;
      const totalSegs = rows * cols;
      const drawLimit = Math.floor(totalSegs * Math.min(1, prog * 1.18));
      let segCount = 0, penX = 120, penY = 120;

      for (let r = 0; r < rows; r++) {
        const v = r / (rows - 1);
        const baseY = 120 + v * (H - 220);
        const isAccent = (r % 9 === 0);
        ctx.beginPath();
        let started = false;
        for (let c = 0; c <= cols; c++) {
          if (segCount++ > drawLimit) break;
          const u = c / cols;
          const x = 110 + u * (W - 220);
          const dx = u - 0.52, dy = v - 0.48;
          const peak = Math.exp(-(dx * dx * 14 + dy * dy * 10)) * 135;
          const ridge = Math.exp(-((u - 0.28) ** 2 * 22 + (v - 0.58) ** 2 * 14)) * 78;
          const n = (smoothNoise2D(u * 4.5, v * 4.5 + t * 0.12, this.seed) - 0.5) * 34;
          const y = baseY - (peak + ridge + n) * (0.4 + 0.6 * Math.sin(u * Math.PI));
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
          penX = x; penY = y;
        }
        ctx.strokeStyle = isAccent ? 'rgba(182, 46, 36, 0.85)' : 'rgba(22, 28, 42, 0.72)';
        ctx.lineWidth = isAccent ? 1.5 : 1.05;
        ctx.stroke();
      }

      // 機械筆尖指示器（繪製中顯示）
      if (prog < 0.86) {
        ctx.strokeStyle = '#b62e24'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(penX, penY, 8, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(penX - 14, penY); ctx.lineTo(penX + 14, penY); ctx.moveTo(penX, penY - 14); ctx.lineTo(penX, penY + 14); ctx.stroke();
      }
    }

    // 3. 示波器數學（CRT Phosphor Glow + Lissajous / Fourier）
    _renderOscilloscope(ctx, t, prog) {
      const W = this.width, H = this.height;
      ctx.fillStyle = '#060c09'; ctx.fillRect(0, 0, W, H);

      // 示波器刻度網格
      ctx.strokeStyle = 'rgba(72, 235, 148, 0.10)'; ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y <= H; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

      const cx = W * 0.5, cy = H * 0.5;
      const a = 3, b = 2 + Math.floor(prog * 3);
      const delta = t * 1.15;
      const samples = 900;

      // 多層磷光餘暉（外暈 + 中暈 + 亮核）
      const passes = [
        { lw: 10, col: 'rgba(56, 255, 160, 0.08)' },
        { lw: 4.5, col: 'rgba(84, 255, 178, 0.28)' },
        { lw: 1.6, col: 'rgba(210, 255, 232, 0.96)' }
      ];
      for (const p of passes) {
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const u = (i / samples) * Math.PI * 2;
          // 傅立葉諧波疊加李薩如曲線
          const x = cx + Math.sin(a * u + delta) * 340 + Math.sin(7 * u - t * 2) * 38;
          const y = cy + Math.sin(b * u) * 220 + Math.cos(5 * u + t * 1.5) * 34;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = p.col; ctx.lineWidth = p.lw; ctx.stroke();
      }
    }

    // 4. 飛白毛筆（Loaded Brushstroke + Flying White + 12fps 拍二節奏）
    _renderFlyingWhite(ctx, frame, t, prog) {
      const W = this.width, H = this.height;
      // 暖宣紙底
      ctx.fillStyle = '#f2ecde'; ctx.fillRect(0, 0, W, H);
      // 拍二（On Twos）量化：讓手作筆觸每 2-3 幀微幅沸騰，不呈現塑膠滑順感
      const steppedFrame = Math.floor(frame / 2) * 2;
      const drawProg = Math.min(1, prog * 1.25);

      const drawBrushStroke = (pts, baseWidth, bristles, inkAlpha, dryness, seedOff) => {
        const rng = root.ArtisticGLSL.createSeededRandom(this.seed + seedOff);
        const maxIdx = Math.max(2, Math.floor(pts.length * drawProg));
        for (let b = 0; b < bristles; b++) {
          const frac = (b / Math.max(1, bristles - 1)) - 0.5; // -0.5..0.5
          // 側鋒蓄墨：單側較濃（Loaded stroke），自動形成墨骨輪廓
          const sideLoad = 0.55 + 0.45 * (frac + 0.5);
          const bristleAlpha = inkAlpha * sideLoad * (0.45 + 0.55 * rng());
          const breakPhase = rng() * 10;

          ctx.strokeStyle = `rgba(22, 20, 18, ${bristleAlpha.toFixed(3)})`;
          ctx.lineWidth = Math.max(0.8, (baseWidth / bristles) * (1.2 + rng() * 0.9));
          ctx.lineCap = 'round';

          let drawing = false;
          ctx.beginPath();
          for (let i = 0; i < maxIdx; i++) {
            const u = i / (pts.length - 1);
            const [x, y, nx, ny, press] = pts[i];
            const w = baseWidth * press;
            const boil = (smoothNoise2D(u * 6, b + steppedFrame * 0.08, this.seed) - 0.5) * 2.2;
            const px = x + nx * (frac * w + boil);
            const py = y + ny * (frac * w + boil);

            // 飛白斷裂：長尺度雜訊 + 筆劃後半段墨量遞減
            const inkLeft = 1.0 - u * dryness;
            const gap = smoothNoise2D(u * 9.0 + breakPhase, b * 1.7, this.seed + 13);
            if (gap < inkLeft) {
              if (!drawing) { ctx.moveTo(px, py); drawing = true; }
              else ctx.lineTo(px, py);
            } else {
              drawing = false;
            }
          }
          ctx.stroke();
        }
      };

      // 構造兩道氣勢飛白筆勢
      const makeCurve = (fn, n = 90) => {
        const pts = [];
        for (let i = 0; i < n; i++) {
          const u = i / (n - 1);
          const [x, y, press] = fn(u);
          const [x2, y2] = fn(Math.min(1, u + 0.01));
          const dx = x2 - x, dy = y2 - y, l = Math.hypot(dx, dy) || 1;
          pts.push([x, y, -dy / l, dx / l, press]);
        }
        return pts;
      };

      const stroke1 = makeCurve((u) => [
        150 + u * 960,
        440 - Math.sin(u * Math.PI * 1.15) * 185 + Math.cos(u * 6) * 18,
        0.35 + 0.85 * Math.sin(u * Math.PI)
      ]);
      const stroke2 = makeCurve((u) => [
        260 + u * 780,
        520 - Math.sin(u * Math.PI * 0.9) * 95,
        0.25 + 0.65 * Math.sin(u * Math.PI)
      ]);

      drawBrushStroke(stroke1, 68, 34, 0.72, 0.52, 101);
      drawBrushStroke(stroke2, 34, 22, 0.42, 0.68, 202);

      // 朱紅白文印章（於尾段蓋下）
      if (prog > 0.62) {
        const a = Math.min(1, (prog - 0.62) / 0.14);
        ctx.fillStyle = `rgba(176, 46, 34, ${a.toFixed(3)})`;
        ctx.fillRect(1040, 510, 48, 48);
        ctx.strokeStyle = '#f2ecde'; ctx.lineWidth = 2.4;
        ctx.strokeRect(1046, 516, 36, 36);
      }
    }

    // 5. 螢火光點與群聚流（Firefly Pointillism）
    _renderFireflySwarm(ctx, t, prog) {
      const W = this.width, H = this.height;
      const bg = ctx.createRadialGradient(W * 0.5, H * 0.45, 40, W * 0.5, H * 0.5, W * 0.72);
      bg.addColorStop(0, '#101b24'); bg.addColorStop(1, '#04070c');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

      const rng = root.ArtisticGLSL.createSeededRandom(this.seed * 17 + 3);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 220; i++) {
        const bx = rng() * W, by = rng() * H;
        const depth = 0.3 + rng() * 0.9;
        const ph = rng() * Math.PI * 2;
        const x = (bx + Math.sin(t * 0.7 * depth + ph) * 65 + t * 22 * depth) % (W + 80) - 40;
        const y = by + Math.cos(t * 0.9 * depth + ph * 1.3) * 48 - prog * 30 * depth;
        const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.6 + ph * 3.0));
        const r = (2.5 + depth * 8.5) * (0.7 + 0.5 * pulse);

        const g = ctx.createRadialGradient(x, y, 0, x, y, r * 2.2);
        const warm = i % 5 === 0;
        g.addColorStop(0, warm ? `rgba(255, 210, 130, ${(0.85 * pulse).toFixed(3)})` : `rgba(170, 235, 255, ${(0.80 * pulse).toFixed(3)})`);
        g.addColorStop(0.4, warm ? `rgba(245, 145, 60, ${(0.28 * pulse).toFixed(3)})` : `rgba(80, 175, 255, ${(0.25 * pulse).toFixed(3)})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r * 2.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  root.GenerativeCanvasEngine = GenerativeCanvasEngine;
  if (typeof module !== 'undefined' && module.exports) module.exports = GenerativeCanvasEngine;
})(typeof window !== 'undefined' ? window : globalThis);
