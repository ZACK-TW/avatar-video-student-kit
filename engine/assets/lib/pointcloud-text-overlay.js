/**
 * pointcloud-text-overlay.js
 * 點雲式影片專屬高解析 2D/WebGL 文字動效疊層（委派全製程共用核心 KineticTextEngine）
 *
 * 職責：
 *  1. 依點雲風格套餐（PointCloudStylePresets）載入隨包 OFL 字型與角色預設動效組合。
 *  2. 允許任何分鏡文字自由選用全製程 61 款文字動效（包含 HTextView 換句、TypeIt 回刪、卡拉OK膠囊、motion-primitives 物理動效、WebGL2 3D 曲面字等）。
 *  3. 獨立於點雲 WebGL2 的景深與強 Bloom 之外合成，維持 1080p 100% 銳利並輸出 window.TEXTS(t) 供 readcheck 檢核。
 */
(function (root) {
  'use strict';

  const ROLE_FONT_SCALE = {
    display: 0.066,
    heading: 0.044,
    body: 0.032,
    caption: 0.028,
    numeric: 0.064,
    accent: 0.022
  };

  class PointCloudTextOverlay {
    constructor(width = 1920, height = 1080) {
      this.width = width;
      this.height = height;
      this.canvas = (typeof document !== 'undefined')
        ? Object.assign(document.createElement('canvas'), { width, height })
        : (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : null);
      this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
      const Kte = root.KineticTextEngine && (root.KineticTextEngine.KineticTextEngine || root.KineticTextEngine);
      this.engine = Kte ? new Kte(width, height) : null;
      this.loadedFonts = new Set();
      this.lastVisibleBoxes = [];
    }

    resize(w, h) {
      this.width = Math.max(4, Math.round(w));
      this.height = Math.max(4, Math.round(h));
      if (this.canvas) {
        this.canvas.width = this.width;
        this.canvas.height = this.height;
      }
      if (this.engine) this.engine.resize(this.width, this.height);
    }

    async ensureFontsForStyle(stylePreset, fontBaseUrl = '../fonts') {
      if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !stylePreset?.typography) return;
      const t = stylePreset.typography;
      const pairs = [
        [t.displayFamily, t.displayFile, '600'],
        [t.bodyFamily, t.bodyFile, '400'],
        [t.subFamily, t.subFile, '400']
      ];
      const jobs = [];
      for (const [family, file, weight] of pairs) {
        if (!family || !file) continue;
        const key = `${family}:${weight}:${file}`;
        if (this.loadedFonts.has(key)) continue;
        this.loadedFonts.add(key);
        const url = `${fontBaseUrl.replace(/\/+$/, '')}/${file}`;
        const face = new FontFace(family, `url("${url}")`, { weight });
        jobs.push(face.load().then((loaded) => { document.fonts.add(loaded); }).catch(() => {}));
      }
      if (jobs.length) await Promise.all(jobs);
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
    }

    getVisibleTexts() {
      return this.lastVisibleBoxes.slice();
    }

    renderFrame(shotState, stylePreset, fps = 30) {
      this.lastVisibleBoxes = [];
      if (!this.ctx || !shotState || !stylePreset) return false;
      const ctx = this.ctx;
      const W = this.width, H = this.height;
      ctx.clearRect(0, 0, W, H);

      const texts = Array.isArray(shotState.texts) ? shotState.texts : [];
      if (texts.length === 0) return false;

      const localFrame = shotState.localFrame || 0;
      const pal = stylePreset.palette || {};
      const typo = stylePreset.typography || {};
      const roleDefaults = typo.defaultMotions || {};
      let drewAny = false;

      for (const item of texts) {
        const s = item.localStartFrame ?? 0;
        const e = item.localEndFrame ?? (shotState.shotFrames || 120);
        if (localFrame < s || localFrame >= e) continue;

        const role = item.role || 'heading';
        const chosenEffect = item.motion || item.effect || roleDefaults[role] || typo.defaultMotion || 'word-rise';
        const isDisplay = role === 'display' || role === 'heading';
        const fontSize = Math.max(20, Math.round(H * (ROLE_FONT_SCALE[role] || 0.044)));

        if (this.engine) {
          const box = this.engine.renderItem(ctx, {
            ...item,
            width: W,
            height: H,
            fps,
            localFrame: localFrame - s,
            durationFrames: Math.max(1, e - s),
            inFrames: item.inFrames ?? 18,
            outFrames: item.outFrames ?? 12,
            effect: chosenEffect,
            zone: item.zone || shotState.textSafeZone || typo.defaultZone || 'bottom-left',
            fontSize,
            fontFamily: isDisplay ? (typo.displayFamily || 'SourceHanSerifTC') : (typo.bodyFamily || 'TaipeiSansTCBeta'),
            subFontFamily: typo.subFamily || 'TaipeiSansTCBeta',
            fontWeight: role === 'display' ? '600' : '400',
            letterSpacingEm: typo.letterSpacingEm ?? 0.06,
            color: pal.inkHex || '#F3EFE6',
            subColor: pal.subInkHex || pal.inkHex || '#C7BFB0',
            accentColor: pal.accentHex || '#E0A45C',
            scrimRgba: pal.scrimRgba,
            scrimEdgeRgba: pal.scrimEdgeRgba,
            shadow: typo.shadow
          });
          if (box) {
            this.lastVisibleBoxes.push(box);
            drewAny = true;
          }
        }
      }

      return drewAny;
    }
  }

  const api = { PointCloudTextOverlay };
  root.PointCloudTextOverlay = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
