/**
 * pointcloud-style-presets.js
 * 點雲式 1080p 高清晰風格套餐定義（僅於使用者明確指定點雲式影片時啟用）
 *
 * 每一套風格同時鎖定：
 *  1. 點雲自適應採樣與結構張量筆觸（平坦區長筆觸 vs 高頻細節區 1080p 細銳點）
 *  2. 焦平面死區保護（Focal Deadzone）、EDL 與 1080p 銳利後製參數
 *  3. 同風格繁中／英文隨包 OFL 字型配置與對應文字動效策略
 *  4. Gate A / Gate B 色彩與可讀性基準（配合 92 分雙閘門 QC）
 */
(function (root) {
  'use strict';

  const POINTCLOUD_STYLE_PRESETS = {
    'eastern-ink': {
      id: 'eastern-ink',
      name: '東方水墨宣紙',
      tone: 'light',
      description: '平坦留白區呈現 3:1 扁長皴法墨痕，主體與建築細節自動收斂為細銳焦墨點，融合靜態宣紙纖維。',
      renderMode: 'splats',
      targetPointCount: 220000,
      adaptive: {
        detailRatio: 0.62,          // 高頻／前景細節區分配 62% 點數保 1080p 清晰度
        flatAspect: 3.1,            // 平坦區筆觸長寬比（皴法墨痕）
        detailAspect: 1.15,         // 細節區近圓收緊
        flatSizeMul: 1.85,
        detailSizeMul: 0.72,
        flyingPixelThreshold: 0.085,
        silhouetteBoost: 1.35
      },
      optics: {
        edlStrength: 0.32,
        dofStrength: 0.16,
        focalDeadzone: 0.34,
        apertureScale: 0.008,
        fogMul: 0.35
      },
      post: {
        exposure: 1.0,
        bloom: 0.0,
        tonemap: 3,                 // Soft-Paper 保真宣紙暖底
        contrast: 1.04,
        saturation: 0.96,
        vignette: 0.10,
        grain: 0.002,
        chromAb: 0.0,
        sharpen: 0.20,
        paperAmt: 0.052,
        inkWick: 0.14
      },
      palette: {
        bgHex: '#F2EFE6',
        inkHex: '#2C302E',
        subInkHex: '#626864',
        accentHex: '#9E4738',
        scrimRgba: 'rgba(242, 239, 230, 0.72)',
        scrimEdgeRgba: 'rgba(242, 239, 230, 0.0)',
        lookQaProfile: 'zandclass_01',
        paletteHexes: ['#F2EFE6', '#E6DFD2', '#2C302E', '#536775', '#87917C', '#9E4738', '#B5A17B']
      },
      typography: {
        displayFamily: 'GenRyuMinTW',
        displayFile: 'GenRyuMinTW-SemiBold.ttf',
        bodyFamily: 'GenWanMinTW',
        bodyFile: 'GenWanMinTW-Regular.ttf',
        subFamily: 'TaipeiSansTCBeta',
        subFile: 'TaipeiSansTCBeta-Regular.ttf',
        defaultMotion: 'ink-mask-reveal',
        defaultMotions: {
          display: 'canopy-part-title',
          heading: 'ink-mask-reveal',
          body: 'per-word-crossfade',
          caption: 'soft-word-glow',
          numeric: 'counter-roll',
          accent: 'draw-text'
        },
        defaultZone: 'bottom-left',
        letterSpacingEm: 0.10,
        verticalSupported: true,
        shadow: 'none'
      },
      defaultTransition: { type: 'curl-morph', frames: 22 }
    },

    'cinematic-warm': {
      id: 'cinematic-warm',
      name: '電影暮光寫實',
      tone: 'dark',
      description: '焦平面主體呈現極細膩銳利微粒，遠景與邊緣轉為溫潤電影光學筆觸，搭配極克制暖暈。',
      renderMode: 'splats',
      targetPointCount: 240000,
      adaptive: {
        detailRatio: 0.68,
        flatAspect: 1.45,
        detailAspect: 1.05,
        flatSizeMul: 1.42,
        detailSizeMul: 0.68,
        flyingPixelThreshold: 0.08,
        silhouetteBoost: 1.45
      },
      optics: {
        edlStrength: 0.36,
        dofStrength: 0.24,
        focalDeadzone: 0.32,
        apertureScale: 0.012,
        fogMul: 0.30
      },
      post: {
        exposure: 1.04,
        bloom: 0.06,
        bloomThreshold: 0.78,
        tonemap: 2,                 // ACES + AgX 50/50 混合
        punch: 0.38,
        highlightWarmth: 0.18,
        contrast: 1.05,
        saturation: 1.03,
        vignette: 0.20,
        grain: 0.003,
        chromAb: 0.0,
        sharpen: 0.22,
        paperAmt: 0.0,
        inkWick: 0.0
      },
      palette: {
        bgHex: '#0F131A',
        inkHex: '#F3EFE6',
        subInkHex: '#C7BFB0',
        accentHex: '#E0A45C',
        scrimRgba: 'rgba(12, 15, 21, 0.66)',
        scrimEdgeRgba: 'rgba(12, 15, 21, 0.0)',
        lookQaProfile: 'cinematic',
        paletteHexes: ['#0F131A', '#1E2735', '#F3EFE6', '#E0A45C', '#B86E42', '#647C94']
      },
      typography: {
        displayFamily: 'SourceHanSerifTC',
        displayFile: 'SourceHanSerifTC-SemiBold.otf',
        bodyFamily: 'GenYoMinTW',
        bodyFile: 'GenYoMinTW-Regular.ttf',
        subFamily: 'TaipeiSansTCBeta',
        subFile: 'TaipeiSansTCBeta-Regular.ttf',
        defaultMotion: 'letter-track',
        defaultMotions: {
          display: 'shimmer-sweep',
          heading: 'letter-track',
          body: 'evaporate-replace',
          caption: 'karaoke-pill',
          numeric: 'counter-roll',
          accent: 'line-box-draw'
        },
        defaultZone: 'bottom-left',
        letterSpacingEm: 0.08,
        verticalSupported: false,
        shadow: '0 4px 24px rgba(8, 10, 14, 0.55)'
      },
      defaultTransition: { type: 'depth-push', frames: 20 }
    },

    'oil-impasto': {
      id: 'oil-impasto',
      name: '油畫厚塗插畫',
      tone: 'dark',
      description: '背景色塊採 2:1 飽滿短寬油畫筆觸與法線微立體光影，焦點人物／器物輪廓轉細筆觸勾勒。',
      renderMode: 'splats',
      targetPointCount: 220000,
      adaptive: {
        detailRatio: 0.60,
        flatAspect: 2.15,
        detailAspect: 1.18,
        flatSizeMul: 1.72,
        detailSizeMul: 0.74,
        flyingPixelThreshold: 0.085,
        silhouetteBoost: 1.38
      },
      optics: {
        edlStrength: 0.44,
        dofStrength: 0.18,
        focalDeadzone: 0.36,
        apertureScale: 0.009,
        fogMul: 0.22
      },
      post: {
        exposure: 1.03,
        bloom: 0.05,
        bloomThreshold: 0.82,
        tonemap: 1,                 // AgX-punchy 保厚塗色彩
        punch: 0.44,
        highlightWarmth: 0.15,
        contrast: 1.06,
        saturation: 1.06,
        vignette: 0.18,
        grain: 0.003,
        chromAb: 0.0,
        sharpen: 0.21,
        paperAmt: 0.022,
        inkWick: 0.0
      },
      palette: {
        bgHex: '#181512',
        inkHex: '#F4EDE1',
        subInkHex: '#CFC4B4',
        accentHex: '#D18B47',
        scrimRgba: 'rgba(20, 17, 14, 0.65)',
        scrimEdgeRgba: 'rgba(20, 17, 14, 0.0)',
        lookQaProfile: 'cinematic',
        paletteHexes: ['#181512', '#3B3026', '#F4EDE1', '#D18B47', '#8E503A', '#5F746A']
      },
      typography: {
        displayFamily: 'GenYoMinTW',
        displayFile: 'GenYoMinTW-Bold.ttf',
        bodyFamily: 'GenYoMinTW',
        bodyFile: 'GenYoMinTW-Regular.ttf',
        subFamily: 'GenSenMaruGothicTW',
        subFile: 'GenSenMaruGothicTW-Medium.ttf',
        defaultMotion: 'soft-word-glow',
        defaultMotions: {
          display: 'relief-type',
          heading: 'soft-word-glow',
          body: 'word-rise',
          caption: 'pill-slide',
          numeric: 'counter-roll',
          accent: 'dot-text'
        },
        defaultZone: 'bottom-left',
        letterSpacingEm: 0.06,
        verticalSupported: false,
        shadow: '0 3px 20px rgba(14, 11, 8, 0.52)'
      },
      defaultTransition: { type: 'curl-morph', frames: 20 }
    },

    'tech-lidar': {
      id: 'tech-lidar',
      name: '科技建築測繪',
      tone: 'dark',
      description: '高密等向精密微粒＋強化 Potree EDL 雕塑輪廓陰影，邊緣高度加密，呈現 LiDAR 精密測繪質感。',
      renderMode: 'splats',
      targetPointCount: 250000,
      adaptive: {
        detailRatio: 0.72,
        flatAspect: 1.12,
        detailAspect: 1.02,
        flatSizeMul: 1.15,
        detailSizeMul: 0.64,
        flyingPixelThreshold: 0.075,
        silhouetteBoost: 1.55
      },
      optics: {
        edlStrength: 0.65,
        dofStrength: 0.10,
        focalDeadzone: 0.45,
        apertureScale: 0.004,
        fogMul: 0.25
      },
      post: {
        exposure: 1.05,
        bloom: 0.06,
        bloomThreshold: 0.80,
        tonemap: 0,                 // ACES 高對比儀器感
        punch: 0.40,
        highlightWarmth: 0.04,
        contrast: 1.08,
        saturation: 1.02,
        vignette: 0.16,
        grain: 0.001,
        chromAb: 0.0,
        sharpen: 0.26,
        paperAmt: 0.0,
        inkWick: 0.0
      },
      palette: {
        bgHex: '#0A1019',
        inkHex: '#EBF3FA',
        subInkHex: '#94AEC6',
        accentHex: '#4FC3E8',
        scrimRgba: 'rgba(8, 14, 22, 0.68)',
        scrimEdgeRgba: 'rgba(8, 14, 22, 0.0)',
        lookQaProfile: 'cinematic',
        paletteHexes: ['#0A1019', '#162436', '#EBF3FA', '#4FC3E8', '#7FA4C4', '#E59A4B']
      },
      typography: {
        displayFamily: 'GenSekiGothicTW',
        displayFile: 'GenSekiGothicTW-Bold.ttf',
        bodyFamily: 'GenYoGothicTW',
        bodyFile: 'GenYoGothicTW-Regular.ttf',
        subFamily: 'TaipeiSansTCBeta',
        subFile: 'TaipeiSansTCBeta-Regular.ttf',
        defaultMotion: 'clip-slide-reveal',
        defaultMotions: {
          display: 'decode-lock',
          heading: 'scan-highlight',
          body: 'delete-retype',
          caption: 'karaoke-pill',
          numeric: 'counter-roll',
          accent: 'code-morph'
        },
        defaultZone: 'bottom-left',
        letterSpacingEm: 0.05,
        verticalSupported: false,
        shadow: '0 2px 18px rgba(4, 10, 18, 0.60)'
      },
      defaultTransition: { type: 'scanline-wipe', frames: 18 }
    }
  };

  function getStylePreset(id) {
    return POINTCLOUD_STYLE_PRESETS[id] || POINTCLOUD_STYLE_PRESETS['cinematic-warm'];
  }

  function listStylePresets() {
    return Object.values(POINTCLOUD_STYLE_PRESETS).map((p) => ({
      id: p.id,
      name: p.name,
      tone: p.tone,
      description: p.description,
      displayFamily: p.typography.displayFamily,
      defaultMotion: p.typography.defaultMotion,
      defaultTransition: p.defaultTransition.type
    }));
  }

  const api = {
    POINTCLOUD_STYLE_PRESETS,
    getStylePreset,
    listStylePresets
  };

  root.PointCloudStylePresets = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
