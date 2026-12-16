/**
 * motion-prompt-adapter.js
 * 零依賴確定性 Motion Prompt Canvas 2D 轉接器（Browser Global + CommonJS）
 *
 * 將 Motion Prompt（MIT License (c) 2026 Shohei Ohtaki）的純函式元素
 *   cell(ctx, cardW, cardH, u)   // u ∈ [0, cycle)
 * 無縫接入本製程的整數幀確定性管線 window.renderFrame(frame)。
 *
 * 內建三大核心能力：
 *   1. frameToU / frameToUDetail：遵守 porting.md 時間紀律（loop / hold / in-out，
 *      優先伸縮停留段而非拉長進退場，確保進退場手感不變形）。
 *   2. drawCell：以卡片原始座標系 (cardW, cardH) 繪製並透過 ctx.scale/translate/clip
 *      向量縮放至任意畫幅（1920x1080 / 1080x1920），自動隔離與還原 Canvas 狀態。
 *   3. mapColorSystemToKitPalette：將本製程 ColorSystem 14-Token 配色映射為各 pack 的 C 調色盤。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MotionPromptAdapter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const EPS = 1e-6;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  /**
   * 計算確定性週期時間 u（附縮放診斷資訊）
   * @param {number} frame 當前影格（整數）
   * @param {number} fps 幀率（預設 30）
   * @param {object} opts
   * @param {number} opts.cycle 元素原始週期（秒）
   * @param {'loop'|'hold'|'in-out'} [opts.mode='hold'] 播放模式
   * @param {number} [opts.startFrame=0] 該鏡頭起始幀
   * @param {number} [opts.totalFrames] 該鏡頭總幀數（in-out 模式必填）
   * @param {number} [opts.startU=0] 乾淨首幀的 u 起點（秒）
   * @param {number} [opts.holdAt] 進場結束並停留的 u（秒，預設 cycle * 0.55）
   * @param {number} [opts.exitStart] 退場起點 u（秒，預設 cycle * 0.80）
   * @param {number} [opts.exitEnd] 退場終點 u（秒，預設 cycle - EPS）
   */
  function frameToUDetail(frame, fps = 30, opts = {}) {
    const cycle = Math.max(EPS, Number(opts.cycle) || 4.7);
    const safeMax = Math.max(0, cycle - EPS);
    const mode = opts.mode || 'hold';
    const startFrame = Number(opts.startFrame) || 0;
    const startU = clamp(Number(opts.startU) || 0, 0, safeMax);
    const localSec = Math.max(0, (Number(frame) - startFrame) / Math.max(1, Number(fps) || 30));

    if (mode === 'loop') {
      const u = ((startU + localSec) % cycle + cycle) % cycle;
      return { u: clamp(u, 0, safeMax), phase: 'loop', scaled: false, scaleFactor: 1 };
    }

    const holdAt = clamp(
      opts.holdAt !== undefined ? Number(opts.holdAt) : cycle * 0.55,
      startU,
      safeMax
    );

    if (mode === 'hold') {
      const u = Math.min(startU + localSec, holdAt);
      return {
        u: clamp(u, 0, safeMax),
        phase: startU + localSec >= holdAt ? 'hold' : 'enter',
        scaled: false,
        scaleFactor: 1,
      };
    }

    // mode === 'in-out': 伸縮停留段，維持進場與退場原始速度
    const exitStart = clamp(
      opts.exitStart !== undefined ? Number(opts.exitStart) : cycle * 0.8,
      holdAt,
      safeMax
    );
    const exitEnd = clamp(
      opts.exitEnd !== undefined ? Number(opts.exitEnd) : safeMax,
      exitStart,
      safeMax
    );
    const enterDur = Math.max(0, holdAt - startU);
    const exitDur = Math.max(0, exitEnd - exitStart);
    const slotSec =
      opts.totalFrames !== undefined
        ? Math.max(EPS, Number(opts.totalFrames) / Math.max(1, Number(fps) || 30))
        : enterDur + exitDur;

    if (slotSec < enterDur + exitDur && enterDur + exitDur > EPS) {
      // 槽位短於「進場＋退場」總和時，才依 porting.md 規範等比縮放時間
      const k = (enterDur + exitDur) / slotSec;
      const scaledT = localSec * k;
      if (scaledT <= enterDur) {
        return { u: clamp(startU + scaledT, 0, safeMax), phase: 'enter', scaled: true, scaleFactor: k };
      }
      const exitElapsed = scaledT - enterDur;
      return { u: clamp(exitStart + exitElapsed, 0, exitEnd), phase: 'exit', scaled: true, scaleFactor: k };
    }

    const exitTriggerSec = Math.max(enterDur, slotSec - exitDur);
    if (localSec < enterDur) {
      return { u: clamp(startU + localSec, 0, holdAt), phase: 'enter', scaled: false, scaleFactor: 1 };
    }
    if (localSec < exitTriggerSec) {
      return { u: holdAt, phase: 'hold', scaled: false, scaleFactor: 1 };
    }
    return {
      u: clamp(exitStart + (localSec - exitTriggerSec), exitStart, exitEnd),
      phase: 'exit',
      scaled: false,
      scaleFactor: 1,
    };
  }

  function frameToU(frame, fps = 30, opts = {}) {
    return frameToUDetail(frame, fps, opts).u;
  }

  /**
   * 將 Motion Prompt 卡片元素向量縮放繪製至目標畫布區域。
   * 永遠傳入元素自有的 (cardW, cardH)，以 ctx.scale 保持向量文字與幾何銳利度。
   */
  function drawCell(ctx, cell, u, opts = {}) {
    if (!ctx || typeof cell !== 'function') {
      throw new Error('MotionPromptAdapter.drawCell 需要有效的 ctx 與 cell 函式。');
    }
    const cardW = Number(opts.cardW) || 539;
    const cardH = Number(opts.cardH) || 208;
    const x = Number(opts.x) || 0;
    const y = Number(opts.y) || 0;
    const width = Number(opts.width) || cardW;
    const height = Number(opts.height) || cardH;
    const fit = opts.fit || 'contain';
    const clip = opts.clip !== false;
    const alpha = opts.alpha !== undefined ? clamp(Number(opts.alpha), 0, 1) : 1;

    let sx = width / cardW;
    let sy = height / cardH;
    if (fit === 'contain') {
      const s = Math.min(sx, sy);
      sx = s;
      sy = s;
    } else if (fit === 'cover') {
      const s = Math.max(sx, sy);
      sx = s;
      sy = s;
    }

    const drawW = cardW * sx;
    const drawH = cardH * sy;
    const ox = x + (width - drawW) * 0.5;
    const oy = y + (height - drawH) * 0.5;

    ctx.save();
    try {
      ctx.globalAlpha = (ctx.globalAlpha ?? 1) * alpha;
      ctx.globalCompositeOperation = opts.composite || 'source-over';
      if ('filter' in ctx) ctx.filter = opts.filter || 'none';
      if (clip) {
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
      }
      ctx.translate(ox, oy);
      ctx.scale(sx, sy);
      if (clip) {
        ctx.beginPath();
        ctx.rect(0, 0, cardW, cardH);
        ctx.clip();
      }
      cell(ctx, cardW, cardH, u);
    } finally {
      ctx.restore();
    }
  }

  /**
   * 將本製程 ColorSystem 14-Token 主題映射為 Motion Prompt 各 pack 的調色盤物件 C。
   * 維持明暗對比與強調色角色，避免直接修改單一元素內的色碼常數。
   */
  function mapColorSystemToKitPalette(themeOrTokens, pack = 'motion') {
    const t = (themeOrTokens && themeOrTokens.tokens) ? themeOrTokens.tokens : (themeOrTokens || {});
    const bg = t.bg || t.canvas || '#0f172a';
    const surface = t.surface || t.card || '#1e293b';
    const ink = t.ink || t.text || '#f8fafc';
    const inkMuted = t.inkMuted || t.muted || '#94a3b8';
    const accent = t.accent || t.primary || '#e85d4a';
    const accent2 = t.accent2 || t.secondary || '#3b82f6';
    const accent3 = t.accent3 || t.highlight || '#f5c542';
    const border = t.border || t.line || 'rgba(148,163,184,0.35)';

    if (pack === 'motion' || pack === 'motion2') {
      return {
        navy: bg,
        card: surface,
        bg,
        ink,
        text: ink,
        muted: inkMuted,
        coral: accent,
        blue: accent2,
        yel: accent3,
        line: border,
      };
    }
    if (pack === 'camera' || pack === 'camera2' || pack === 'diagram') {
      return {
        bg,
        surface,
        ink,
        muted: inkMuted,
        blue: accent,
        blue2: accent2,
        blue3: accent3,
        accent,
        line: border,
      };
    }
    // ui / lp / lp2 / lp3
    return {
      bg,
      surface,
      ink,
      muted: inkMuted,
      accent,
      vermilion: accent,
      blue: accent2,
      yel: accent3,
      border,
      line: border,
    };
  }

  /**
   * 由 Motion Prompt 目錄條目組合 Google Flow / Veo / Imagen 提示詞
   */
  function buildPrompt(entry, opts = {}) {
    if (!entry) return '';
    const subject = opts.subject || '<SUBJECT>';
    const style = opts.style || '';
    const aspect = opts.aspect || '16:9';
    const specs = Array.isArray(entry.specEn) ? entry.specEn : [];
    const lines = (entry.pack === 'photo' || entry.pack === 'artstyle')
      ? specs.filter((l) => !/diagonal wipe|sample|card/i.test(l))
      : specs;
    return [
      `Based on Motion Prompt #${entry.id} (${entry.nameEn} / ${entry.nameZhHant}): ${entry.meaningEn}.`,
      `Subject: ${subject}${style ? `. Style: ${style}` : ''}. Aspect ratio: ${aspect}.`,
      lines.length ? `Spec:\n- ${lines.join('\n- ')}` : '',
      `Ref: https://showheyohtaki.github.io/motion-prompt/#${entry.id}`,
    ].filter(Boolean).join('\n');
  }

  return {
    frameToU,
    frameToUDetail,
    drawCell,
    mapColorSystemToKitPalette,
    buildPrompt,
  };
});
