/**
 * color-system.js (v6.10)
 * 自包含編程式影片色彩與色票系統（零外部依賴，支援 file:// 與 CommonJS）
 *
 * 核心能力：
 *  - OKLab / OKLCH 感知均勻色階與色域映射（告別 HSL 明度失真）
 *  - WCAG 2.1 AA / AAA 相對亮度、對比審計與自動校準（ensureContrast）
 *  - 跨色相同明度 10 階色尺（50..900）與幾何和聲生成
 *  - 48 套完整 14-Token 策展色票庫：
 *      · 12 套品牌與和紙美學（含 ZANDCLASS_01 淺/深、Catppuccin、LiDAR、Risograph 等）
 *      · 8 套電影級舞台 Look（look:*，受 Apache-2.0 video-shotcraft/Look.tsx 啟發）
 *      · 10 套 2D MG 風格專屬色板（mg:*，受 MIT mg-styles-15 啟發）
 *      · 3 套科普與編輯系統色（explainer:turing-purple、editorial:apple-light / apple-dark）
 *      · 15 套平面設計與動態美學研究 60-30-10 色票（atlas:P01–atlas:P15，來自 CLAUDE/ART_STYLE_RESERCH）
 *  - 8 大垂直題材領域風格檔（DOMAIN_PROFILES + recommendDomainProfile）
 *  - 淺底↔深底反差幕配對（getCounterActTheme）與 OKLCH 等明度多章節色相輪換（generateChapterSwatches）
 *  - 淺底兩條實測紅線保護標記（dark-dip 轉場 / 禁止 dim 字疊 opacity）
 *  - 多目標匯出（CSS Vars / 14-Token Stage / MG Kit Theme / WebGL2 vec3 / Beer-Lambert 吸光度）
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---- 1. sRGB ↔ Linear RGB ↔ OKLab ↔ OKLCH ----
  function hexToRgb(hex) {
    const h = String(hex || '#000000').replace(/^#/, '').trim();
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
    const n = parseInt(full, 16);
    if (Number.isNaN(n)) return [0, 0, 0];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(r, g, b) {
    const to2 = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
    return '#' + to2(r) + to2(g) + to2(b);
  }

  function alpha(hex, a) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${clamp(a, 0, 1)})`;
  }

  function srgbToLinear(c255) {
    const c = clamp(c255 / 255, 0, 1);
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(c) {
    const v = clamp(c, 0, 1);
    const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
    return Math.round(clamp(s, 0, 1) * 255);
  }

  function rgbToOklab(r, g, b) {
    const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    return {
      L: 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    };
  }

  function oklabToLinearRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
    const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
    return [
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  function inSrgbGamut(lin) {
    return lin[0] >= -1e-4 && lin[0] <= 1.0001 && lin[1] >= -1e-4 && lin[1] <= 1.0001 && lin[2] >= -1e-4 && lin[2] <= 1.0001;
  }

  function hexToOklch(hex) {
    const [r, g, b] = hexToRgb(hex);
    const lab = rgbToOklab(r, g, b);
    const C = Math.hypot(lab.a, lab.b);
    let H = Math.atan2(lab.b, lab.a) * (180 / Math.PI);
    if (H < 0) H += 360;
    return { L: lab.L, C, H };
  }

  /** OKLCH → sRGB Hex（超出 sRGB 色域時，固定明度 L 與色相 H，以二分法降彩度 C 尋界） */
  function oklchToHex(L, C, H) {
    const lc = clamp(L, 0, 1);
    const rad = ((H % 360 + 360) % 360) * (Math.PI / 180);
    const ca = Math.cos(rad), sb = Math.sin(rad);
    let lin = oklabToLinearRgb(lc, C * ca, C * sb);
    if (!inSrgbGamut(lin)) {
      let lo = 0, hi = C;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) * 0.5;
        if (inSrgbGamut(oklabToLinearRgb(lc, mid * ca, mid * sb))) lo = mid;
        else hi = mid;
      }
      lin = oklabToLinearRgb(lc, lo * ca, lo * sb);
    }
    return rgbToHex(linearToSrgb(lin[0]), linearToSrgb(lin[1]), linearToSrgb(lin[2]));
  }

  function shiftOklch(hex, dL = 0, cMul = 1, dH = 0) {
    const { L, C, H } = hexToOklch(hex);
    return oklchToHex(clamp(L + dL, 0.04, 0.99), clamp(C * cMul, 0, 0.34), H + dH);
  }

  // ---- 2. WCAG 2.1 相對亮度與對比度自動達標校準 ----
  function relativeLuminance(hex) {
    const [r, g, b] = hexToRgb(hex);
    return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  }

  function contrastRatio(hexA, hexB) {
    const la = relativeLuminance(hexA), lb = relativeLuminance(hexB);
    const hi = Math.max(la, lb), lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  /** 自動沿 OKLCH 明度調整前景色，保證對背景達到指定 WCAG 對比度（預設 AA 4.5 / AAA 7.0） */
  function ensureContrast(fgHex, bgHex, minRatio = 4.5) {
    if (contrastRatio(fgHex, bgHex) >= minRatio) return fgHex;
    const bgLum = relativeLuminance(bgHex);
    const goDark = bgLum > 0.32;
    const fg = hexToOklch(fgHex);
    let lo = goDark ? 0.05 : fg.L;
    let hi = goDark ? fg.L : 0.97;
    let best = goDark ? oklchToHex(0.08, fg.C * 0.6, fg.H) : oklchToHex(0.96, fg.C * 0.4, fg.H);
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) * 0.5;
      const cand = oklchToHex(mid, fg.C, fg.H);
      if (contrastRatio(cand, bgHex) >= minRatio) {
        best = cand;
        if (goDark) lo = mid; else hi = mid;
      } else {
        if (goDark) hi = mid; else lo = mid;
      }
    }
    return best;
  }

  function pickOnAccent(accentHex) {
    const light = '#ffffff';
    const dark = '#0d1017';
    return contrastRatio(light, accentHex) >= contrastRatio(dark, accentHex) ? light : dark;
  }

  // ---- 3. 感知均勻 10 階色尺（Open Color & Figma UI Color Palette）----
  function generateTonalScale(baseHex) {
    const { C, H } = hexToOklch(baseHex);
    const stops = [
      { key: '50',  L: 0.965, cMul: 0.22 },
      { key: '100', L: 0.920, cMul: 0.42 },
      { key: '200', L: 0.845, cMul: 0.65 },
      { key: '300', L: 0.755, cMul: 0.85 },
      { key: '400', L: 0.660, cMul: 0.98 },
      { key: '500', L: 0.575, cMul: 1.00 },
      { key: '600', L: 0.485, cMul: 0.96 },
      { key: '700', L: 0.395, cMul: 0.86 },
      { key: '800', L: 0.305, cMul: 0.72 },
      { key: '900', L: 0.215, cMul: 0.55 }
    ];
    const scale = {};
    for (const s of stops) scale[s.key] = oklchToHex(s.L, C * s.cMul, H);
    return scale;
  }

  // ---- 4. OKLCH 幾何和聲與無障礙品牌色票生成 ----
  function generateHarmony(baseHex, scheme = 'accessible-brand', darkMode = false) {
    const { L, C, H } = hexToOklch(baseHex);
    const rot = (deg, lOff = 0, cMul = 1) => oklchToHex(clamp(L + lOff, 0.14, 0.92), clamp(C * cMul, 0.01, 0.30), H + deg);

    const schemes = {
      'analogous':           [baseHex, rot(28, 0.04), rot(-28, -0.04), rot(54, 0.08, 0.85)],
      'complementary':       [baseHex, rot(180, 0.02), rot(0, 0.16, 0.65), rot(180, -0.14, 0.75)],
      'split-complementary': [baseHex, rot(150, 0.02), rot(210, 0.02), rot(0, -0.16, 0.7)],
      'triadic':             [baseHex, rot(120, 0.02), rot(240, -0.02), rot(0, 0.18, 0.5)],
      'tetradic':            [baseHex, rot(90, 0.02), rot(180, 0.0), rot(270, -0.02)],
      'monochromatic':       [oklchToHex(0.84, C * 0.5, H), oklchToHex(0.68, C * 0.85, H), baseHex, oklchToHex(0.36, C * 0.9, H)]
    };

    const canvas = darkMode ? oklchToHex(0.155, Math.min(C * 0.22, 0.022), H) : oklchToHex(0.958, Math.min(C * 0.16, 0.016), H);
    const surface = darkMode ? oklchToHex(0.210, Math.min(C * 0.25, 0.028), H) : oklchToHex(0.918, Math.min(C * 0.18, 0.020), H);
    const textPrimary = ensureContrast(darkMode ? oklchToHex(0.92, 0.018, H) : oklchToHex(0.19, 0.020, H), canvas, 7.0);
    const textSecondary = ensureContrast(darkMode ? oklchToHex(0.74, 0.022, H) : oklchToHex(0.42, 0.022, H), canvas, 4.5);
    const accent = ensureContrast(baseHex, canvas, 4.5);
    const counterpart = ensureContrast(rot(180, darkMode ? 0.10 : -0.08, 0.95), canvas, 4.5);

    return {
      scheme,
      tone: darkMode ? 'dark' : 'light',
      canvas,
      surface,
      textPrimary,
      textSecondary,
      accent,
      counterpart,
      swatches: schemes[scheme] || [accent, counterpart, rot(32, 0.05), rot(-32, -0.05)],
      wcag: {
        primaryTextRatio: Number(contrastRatio(textPrimary, canvas).toFixed(2)),
        secondaryTextRatio: Number(contrastRatio(textSecondary, canvas).toFixed(2)),
        accentRatio: Number(contrastRatio(accent, canvas).toFixed(2))
      }
    };
  }

  // ---- 5. 14-Token 完整舞台正規化器 ----
  function normalizeTheme(raw) {
    const dark = raw.tone === 'dark';
    const canvas = raw.canvas;
    const surface = raw.surface;
    const bgGradient = raw.bgGradient || (dark
      ? [shiftOklch(canvas, 0.045, 1.15), canvas, shiftOklch(canvas, -0.04, 0.9)]
      : [shiftOklch(canvas, 0.02, 0.85), canvas, shiftOklch(canvas, -0.032, 1.1)]);
    const canvasAlt = raw.canvasAlt || (dark ? shiftOklch(canvas, 0.05, 0.95) : shiftOklch(canvas, -0.026, 1.0));
    const surface2 = raw.surface2 || (dark ? shiftOklch(surface, 0.055, 1.05) : shiftOklch(surface, -0.035, 1.05));
    const accent2 = raw.accent2 || (Array.isArray(raw.dataSeries) && raw.dataSeries.find((c) => c.toLowerCase() !== raw.accent.toLowerCase())) || shiftOklch(raw.accent, 0, 0.9, 150);
    const light = raw.light || (dark ? raw.accent : '#ffffff');
    const line = raw.line || (dark ? alpha(raw.textPrimary, 0.13) : alpha(raw.textPrimary, 0.12));
    const ink3 = raw.ink3 || (dark ? shiftOklch(raw.textSecondary, -0.18, 0.9) : shiftOklch(raw.textSecondary, 0.14, 0.85));
    const onAccent = raw.onAccent || pickOnAccent(raw.accent);
    const shadow = raw.shadow || (dark ? '#020308' : shiftOklch(raw.textPrimary, -0.05, 0.6));
    const positive = raw.positive || (dark ? '#30d158' : '#248a3d');
    const negative = raw.negative || (dark ? '#ff453a' : '#d70015');
    const marker = raw.marker || (dark ? 'rgba(255,233,73,0.42)' : 'rgba(255,233,73,0.58)');
    const defaultBackdrop = raw.defaultBackdrop || (dark ? 'mesh-flow-dark' : 'pastel-mesh-flow');
    const defaultFrame = raw.defaultFrame || (dark ? 'hairline' : 'magazine');
    const lightSafety = {
      flashMode: dark ? 'white-flash' : 'dark-dip',
      allowDimOpacity: dark,
      darkDipPct: dark ? 0 : 0.08
    };

    return {
      ...raw,
      dark,
      group: raw.group || 'brand',
      bgGradient,
      canvasAlt,
      surface2,
      light,
      line,
      ink3,
      accent2,
      onAccent,
      shadow,
      positive,
      negative,
      marker,
      counterAct: raw.counterAct || (dark ? 'editorial:apple-light' : 'editorial:apple-dark'),
      defaultBackdrop,
      defaultFrame,
      lightSafety
    };
  }

  // ---- 6. 33 套完整 14-Token 策展色票庫 ----
  const RAW_THEMES = [
    // === Group 1: 12 套品牌、和紙、儀器與經典電影色票（完全向下相容既有 ID）===
    {
      id: 'paper-vermilion', name: '宣紙墨韻與朱印', group: 'brand', tone: 'light',
      keywords: ['水墨', '文化', '東方', '歷史', '哲思', '書法', '留白', 'ZS_001'],
      canvas: '#f2ecde', surface: '#e6decb', textPrimary: '#1b1a18', textSecondary: '#545049',
      accent: '#b02e22', accent2: '#2c353d', counterAct: 'zandclass-ink-dark',
      defaultBackdrop: 'ink-wash-bed', defaultFrame: 'magazine',
      dataSeries: ['#2c353d', '#5c6b73', '#b02e22', '#8c6d46']
    },
    {
      id: 'catppuccin-mocha', name: '舒緩暗夜（Mocha 調性）', group: 'brand', tone: 'dark',
      keywords: ['暗色', '程式', 'AI', '科技', '開發', '現代', '護眼', '柔和'],
      canvas: '#1e1e2e', surface: '#313244', textPrimary: '#cdd6f4', textSecondary: '#a6adc8',
      accent: '#89b4fa', accent2: '#a6e3a1', counterAct: 'catppuccin-latte',
      defaultBackdrop: 'mesh-flow-dark', defaultFrame: 'browser-retro',
      dataSeries: ['#89b4fa', '#a6e3a1', '#fab387', '#cba6f7', '#f38ba8']
    },
    {
      id: 'catppuccin-latte', name: '柔光拿鐵（Latte 調性）', group: 'brand', tone: 'light',
      keywords: ['明亮', '溫和', '教學', '解說', '產品', '簡潔', 'UI', '乾淨'],
      canvas: '#eff1f5', surface: '#e6e9ef', textPrimary: '#4c4f69', textSecondary: '#6c6f85',
      accent: '#1e66f5', accent2: '#40a02b', counterAct: 'catppuccin-mocha',
      defaultBackdrop: 'pastel-mesh-flow', defaultFrame: 'blueprint',
      dataSeries: ['#1e66f5', '#40a02b', '#fe640b', '#8839ef', '#d20f39']
    },
    {
      id: 'architect-white-model', name: '建築白模與朱點', group: 'brand', tone: 'light',
      keywords: ['建築', '白模', '極簡', '設計', '幾何', '3D', '工程', '繪圖儀'],
      canvas: '#f3f0e8', surface: '#e5e1d7', textPrimary: '#1d1e22', textSecondary: '#5b5e66',
      accent: '#b83227', accent2: '#273447', counterAct: 'look:graphite',
      defaultBackdrop: 'paper-grain', defaultFrame: 'blueprint',
      dataSeries: ['#273447', '#6c7a89', '#b83227', '#c49a6c']
    },
    {
      id: 'lidar-instrument', name: 'LiDAR 儀器實證', group: 'brand', tone: 'dark',
      keywords: ['LiDAR', '掃描', '雷達', '晶片', '硬體', '數據', '地圖', '調查'],
      canvas: '#0b0e14', surface: '#151c27', textPrimary: '#e6eef8', textSecondary: '#8fa3bc',
      accent: '#4cc9f0', accent2: '#2ec4b6', counterAct: 'look:porcelain',
      defaultBackdrop: 'dot-field-wave', defaultFrame: 'blueprint',
      dataSeries: ['#4cc9f0', '#2ec4b6', '#f4a261', '#e76f51']
    },
    {
      id: 'riso-editorial', name: '孔版雙色印刷', group: 'brand', tone: 'light',
      keywords: ['孔版', 'Risograph', '評論', '新聞', '雜誌', '海報', '印刷', '獨立'],
      canvas: '#f4eee2', surface: '#e9e0cf', textPrimary: '#1c2b48', textSecondary: '#475978',
      accent: '#e04f42', accent2: '#0078bf', counterAct: 'cinema-teal-amber',
      defaultBackdrop: 'paper-grain', defaultFrame: 'magazine',
      dataSeries: ['#0078bf', '#e04f42', '#e8b923', '#00838a']
    },
    {
      id: 'cinema-teal-amber', name: '電影冷暖雙曝', group: 'brand', tone: 'dark',
      keywords: ['電影', '情緒', '品牌', '紀錄片', '人物', '形象片', '高質感', '懸疑'],
      canvas: '#0d131a', surface: '#182430', textPrimary: '#f1ece1', textSecondary: '#9fb1c1',
      accent: '#e08a4b', accent2: '#3b8ea5', counterAct: 'look:sand',
      defaultBackdrop: 'spotlight-stage', defaultFrame: 'film',
      dataSeries: ['#3b8ea5', '#e08a4b', '#d1495b', '#edae49']
    },
    {
      id: 'botanical-indigo', name: '靛青田野水彩', group: 'brand', tone: 'light',
      keywords: ['水彩', '自然', '生態', '科普', '手記', '海洋', '植物', '旅行', '醫療', '健康'],
      canvas: '#f5f4ee', surface: '#e8e7dc', textPrimary: '#24303c', textSecondary: '#556573',
      accent: '#2c6e8a', accent2: '#5b8a65', counterAct: 'catppuccin-mocha',
      defaultBackdrop: 'pastel-mesh-flow', defaultFrame: 'hairline',
      dataSeries: ['#2c6e8a', '#5b8a65', '#c97b4b', '#8a5a6e']
    },
    {
      id: 'oscilloscope-phosphor', name: '示波器磷光綠', group: 'brand', tone: 'dark',
      keywords: ['數學', '物理', '示波器', '訊號', '聲波', '演算法', '終端機', '硬核'],
      canvas: '#060c09', surface: '#0f1d16', textPrimary: '#d7ffe8', textSecondary: '#79c29b',
      accent: '#38ffa0', accent2: '#5ce1e6', counterAct: 'botanical-indigo',
      defaultBackdrop: 'beams-grid', defaultFrame: 'blueprint',
      dataSeries: ['#38ffa0', '#5ce1e6', '#ffd166', '#ff6b6b']
    },
    {
      id: 'nordic-slate', name: '北歐冷灰金融', group: 'brand', tone: 'dark',
      keywords: ['金融', '財經', '市場', '金流', '趨勢', '商業', '報告', '專業'],
      canvas: '#11161d', surface: '#1b2430', textPrimary: '#edf2f7', textSecondary: '#9aa8b8',
      accent: '#e5a93c', accent2: '#4f9cf9', counterAct: 'editorial:apple-light',
      defaultBackdrop: 'mesh-flow-dark', defaultFrame: 'magazine',
      dataSeries: ['#4f9cf9', '#e5a93c', '#38b2ac', '#f56565']
    },
    {
      id: 'zandclass-editorial-light', name: 'ZANDCLASS_01｜東方法式和紙礦物彩', group: 'brand', tone: 'light',
      keywords: ['ZANDCLASS', 'ZANDCLASS_01', '法式', '編輯插畫', '和紙', '人文', '心理', '哲學', '知識', '職涯', '教育', '侘寂', '留白', '淡墨', '飛白'],
      canvas: '#f2efe6', surface: '#e6dfd2', planeLight: '#f8f5ee', planeDark: '#c8c3b8',
      textPrimary: '#353936', textSecondary: '#85756b',
      accent: '#a98477', accent2: '#536775', counterAct: 'zandclass-ink-dark',
      defaultBackdrop: 'ink-wash-bed', defaultFrame: 'magazine',
      focalAccents: { bengara: '#9e4738', ochre: '#b58a4a', deepIndigo: '#2b3e52', deepMoss: '#3d5245' },
      mineralPalette: {
        kinari: '#f2efe6', torinoko: '#e6dfd2', kaihakushoku: '#c8c3b8', sumi: '#353936',
        ainezumi: '#536775', aonibi: '#87917c', ashTerracotta: '#a98477', karekusa: '#b5a17b',
        usufuji: '#a9adb9', haizakura: '#bba3a6', rikyunezumi: '#9a9b90', karecha: '#85756b'
      },
      dataSeries: ['#536775', '#87917c', '#a98477', '#b5a17b', '#a9adb9', '#bba3a6', '#9a9b90', '#85756b']
    },
    {
      id: 'zandclass-ink-dark', name: 'ZANDCLASS_01｜夜墨藍鼠枯草金', group: 'brand', tone: 'dark',
      keywords: ['ZANDCLASS', 'ZANDCLASS_01', '夜墨', '深色人文', '內省', '潛意識', '哲思', '沉靜暗色'],
      canvas: '#17191c', surface: '#21252b', planeMid: '#323841', planeLight: '#536775',
      textPrimary: '#ece7dc', textSecondary: '#9a9b90',
      accent: '#c7a66b', accent2: '#536775', counterAct: 'zandclass-editorial-light',
      defaultBackdrop: 'spotlight-stage', defaultFrame: 'magazine',
      dataSeries: ['#536775', '#c7a66b', '#a98477', '#87917c', '#a9adb9']
    },

    // === Group 2: 8 套電影級舞台 Look（look:*，受 Apache-2.0 video-shotcraft/Look.tsx 啟發）===
    {
      id: 'look:midnight', name: 'Look · 深藍夜電影舞台（Midnight）', group: 'look', tone: 'dark',
      keywords: ['midnight', '深藍夜', '科技', 'AI', '產品發表', '電光藍', '舞台', 'shotcraft'],
      bgGradient: ['#0d1426', '#090d1a', '#05070e'], canvas: '#090d1a', canvasAlt: '#0d1426',
      light: '#3d63ff', surface: '#111827', surface2: '#172036', line: 'rgba(160,190,255,0.12)',
      textPrimary: '#f2f5ff', textSecondary: '#a9b4d0', ink3: '#5d6883',
      accent: '#5b8cff', accent2: '#3ee6d0', onAccent: '#050816', shadow: '#000208',
      counterAct: 'look:porcelain', defaultBackdrop: 'mesh-flow-dark', defaultFrame: 'laptop',
      dataSeries: ['#5b8cff', '#3ee6d0', '#a78bfa', '#fbbf24']
    },
    {
      id: 'look:aurora', name: 'Look · 極光紫粉發布（Aurora）', group: 'look', tone: 'dark',
      keywords: ['aurora', '極光', '發布會', '品牌', '魔法', '紫粉', '漸層', 'shotcraft'],
      bgGradient: ['#140d24', '#0b0816', '#06040c'], canvas: '#0b0816', canvasAlt: '#140d24',
      light: '#8b5cf6', surface: '#151024', surface2: '#1e1733', line: 'rgba(200,170,255,0.13)',
      textPrimary: '#f7f2ff', textSecondary: '#b9acd6', ink3: '#6a5f86',
      accent: '#a78bfa', accent2: '#f472b6', onAccent: '#0b0616', shadow: '#030108',
      counterAct: 'look:porcelain', defaultBackdrop: 'aurora-veil', defaultFrame: 'hairline',
      dataSeries: ['#a78bfa', '#f472b6', '#38bdf8', '#34d399']
    },
    {
      id: 'look:ember', name: 'Look · 餘燼燃橙衝擊（Ember）', group: 'look', tone: 'dark',
      keywords: ['ember', '餘燼', '燃橙', '能量', '衝擊', '速度', '預告', '燃', 'shotcraft'],
      bgGradient: ['#1c100a', '#100906', '#070403'], canvas: '#100906', canvasAlt: '#1c100a',
      light: '#ff6a2a', surface: '#1a120e', surface2: '#251913', line: 'rgba(255,190,150,0.12)',
      textPrimary: '#fff5ee', textSecondary: '#d4b6a4', ink3: '#7d6455',
      accent: '#ff6b2c', accent2: '#ffc24b', onAccent: '#140802', shadow: '#050100',
      counterAct: 'look:sand', defaultBackdrop: 'spotlight-stage', defaultFrame: 'film',
      dataSeries: ['#ff6b2c', '#ffc24b', '#f43f5e', '#fb923c']
    },
    {
      id: 'look:graphite', name: 'Look · 石墨高級暗場（Graphite）', group: 'look', tone: 'dark',
      keywords: ['graphite', '石墨', '單色', '高級', '克制', '黑白', '建築', '奢華', 'shotcraft'],
      bgGradient: ['#17181b', '#0e0f11', '#08080a'], canvas: '#0e0f11', canvasAlt: '#17181b',
      light: '#c8ccd6', surface: '#16171a', surface2: '#1e2024', line: 'rgba(255,255,255,0.09)',
      textPrimary: '#f4f4f2', textSecondary: '#a3a5ab', ink3: '#5c5f66',
      accent: '#ffffff', accent2: '#e4c58a', onAccent: '#0a0a0b', shadow: '#000000',
      counterAct: 'look:paper', defaultBackdrop: 'beams-grid', defaultFrame: 'hairline',
      dataSeries: ['#ffffff', '#e4c58a', '#9ca3af', '#60a5fa']
    },
    {
      id: 'look:lime', name: 'Look · 酸檸運動節奏（Lime）', group: 'look', tone: 'dark',
      keywords: ['lime', '酸檸', '運動', '螢光', '高能', '節奏', '數據衝擊', '潮牌', 'shotcraft'],
      bgGradient: ['#141612', '#0c0d0b', '#070806'], canvas: '#0c0d0b', canvasAlt: '#141612',
      light: '#b8ff3a', surface: '#141611', surface2: '#1c1f18', line: 'rgba(220,255,170,0.11)',
      textPrimary: '#f6f8f0', textSecondary: '#aab09e', ink3: '#5f6556',
      accent: '#c6f432', accent2: '#ffffff', onAccent: '#0b0d06', shadow: '#000000',
      counterAct: 'look:paper', defaultBackdrop: 'orbs-dark', defaultFrame: 'film',
      dataSeries: ['#c6f432', '#ffffff', '#38bdf8', '#fb923c']
    },
    {
      id: 'look:paper', name: 'Look · 編輯暖紙朱印（Paper）', group: 'look', tone: 'light',
      keywords: ['paper', '紙', '編輯', '文字', '人文', '排版', '朱紅', '閱讀', 'shotcraft'],
      bgGradient: ['#f6f2ea', '#f0ebe1', '#e7e0d3'], canvas: '#f0ebe1', canvasAlt: '#e7e0d3',
      light: '#fffaf0', surface: '#fffdf8', surface2: '#f4efe5', line: 'rgba(40,30,20,0.12)',
      textPrimary: '#17130f', textSecondary: '#5e554b', ink3: '#7c7265',
      accent: '#e5432d', accent2: '#1f5c4a', onAccent: '#fffaf3', shadow: '#2a1d10',
      counterAct: 'look:graphite', defaultBackdrop: 'paper-grain', defaultFrame: 'magazine',
      dataSeries: ['#e5432d', '#1f5c4a', '#2b4c7e', '#b57c2e']
    },
    {
      id: 'look:porcelain', name: 'Look · 瓷白 SaaS 介面（Porcelain）', group: 'look', tone: 'light',
      keywords: ['porcelain', '瓷白', 'SaaS', '產品', '介面', '冷白', '鈷藍', '演示', 'shotcraft'],
      bgGradient: ['#f7f9fc', '#eef2f8', '#e3e9f2'], canvas: '#eef2f8', canvasAlt: '#e3e9f2',
      light: '#ffffff', surface: '#ffffff', surface2: '#f3f6fb', line: 'rgba(15,30,60,0.10)',
      textPrimary: '#0d1324', textSecondary: '#4c566e', ink3: '#68738c',
      accent: '#2f5bff', accent2: '#00b39a', onAccent: '#ffffff', shadow: '#0c1a3a',
      counterAct: 'look:midnight', defaultBackdrop: 'grid-spot-light', defaultFrame: 'browser-retro',
      dataSeries: ['#2f5bff', '#00b39a', '#7c3aed', '#f59e0b']
    },
    {
      id: 'look:sand', name: 'Look · 暖沙赤陶生活（Sand）', group: 'look', tone: 'light',
      keywords: ['sand', '沙', '生活', '消費', '測評', '柔和', '赤陶', '米色', 'shotcraft'],
      bgGradient: ['#efe6da', '#e8ddce', '#ddd0bd'], canvas: '#e8ddce', canvasAlt: '#ddd0bd',
      light: '#fff6e8', surface: '#fbf6ef', surface2: '#f1e9de', line: 'rgba(70,45,20,0.12)',
      textPrimary: '#221a12', textSecondary: '#5c4e3e', ink3: '#7a6a58',
      accent: '#c4552d', accent2: '#3d5a80', onAccent: '#fff8f0', shadow: '#3a2410',
      counterAct: 'look:ember', defaultBackdrop: 'glass-blobs', defaultFrame: 'polaroid',
      dataSeries: ['#c4552d', '#3d5a80', '#6b8e6b', '#d49a43']
    },

    // === Group 3: 10 套 2D MG 風格專屬色板（mg:*，受 MIT mg-styles-15 啟發）===
    {
      id: 'mg:flat-pop', name: 'MG · 扁平幾何波普（Flat Pop）', group: 'mg', tone: 'light',
      keywords: ['flat', 'pop', '扁平', '向量', '彈跳', '活潑', 'mg-styles-15'],
      bgGradient: ['#fffaf0', '#fff6e9', '#f6e8d2'], canvas: '#fff6e9', canvasAlt: '#f6e8d2',
      surface: '#ffffff', surface2: '#f9efe0', line: 'rgba(21,20,51,0.14)',
      textPrimary: '#151433', textSecondary: '#484673', ink3: '#6a6894',
      accent: '#2b2bff', accent2: '#ff5a4e', onAccent: '#ffffff', shadow: '#151433',
      counterAct: 'mg:midnight-champagne', defaultBackdrop: 'pastel-mesh-flow', defaultFrame: 'stamp',
      dataSeries: ['#2b2bff', '#ff5a4e', '#ffc62b', '#2ee6a8']
    },
    {
      id: 'mg:midnight-champagne', name: 'MG · 午夜香檳一筆畫（Line Art）', group: 'mg', tone: 'dark',
      keywords: ['line-art', '一筆畫', '香檳金', '極簡線條', '優雅', '精品', 'mg-styles-15'],
      bgGradient: ['#101c2e', '#0b1320', '#060a12'], canvas: '#0b1320', canvasAlt: '#111d30',
      light: '#e9d7a5', surface: '#121d2f', surface2: '#1a2840', line: 'rgba(233,215,165,0.22)',
      textPrimary: '#f7f1df', textSecondary: '#b9b29d', ink3: '#7a776b',
      accent: '#e9d7a5', accent2: '#7aa7d9', onAccent: '#0b1320', shadow: '#02050a',
      counterAct: 'mg:flat-pop', defaultBackdrop: 'spotlight-stage', defaultFrame: 'hairline',
      dataSeries: ['#e9d7a5', '#7aa7d9', '#d48c70', '#8ab89c']
    },
    {
      id: 'mg:cel-tomato', name: 'MG · 手繪沸騰線番茄紅（Cel Boil）', group: 'mg', tone: 'light',
      keywords: ['cel', 'boil', '手繪', '逐幀', '漫畫', '番茄紅', '動畫', 'mg-styles-15'],
      bgGradient: ['#fdf8ec', '#faf3e3', '#f0e4cc'], canvas: '#faf3e3', canvasAlt: '#f0e4cc',
      surface: '#fffcf4', surface2: '#f3e8d2', line: 'rgba(26,23,21,0.18)',
      textPrimary: '#1a1715', textSecondary: '#544a42', ink3: '#796d62',
      accent: '#d93d26', accent2: '#f4c430', onAccent: '#fffaf3', shadow: '#261812',
      counterAct: 'mg:midnight-champagne', defaultBackdrop: 'paper-grain', defaultFrame: 'stamp',
      dataSeries: ['#d93d26', '#f4c430', '#1e4fa3', '#2e8b57']
    },
    {
      id: 'mg:bauhaus-primary', name: 'MG · 包豪斯三原色（Bauhaus）', group: 'mg', tone: 'light',
      keywords: ['bauhaus', '包豪斯', '三原色', '構成主義', '海報', '設計史', '幾何', 'mg-styles-15'],
      bgGradient: ['#f5efe2', '#f1e9da', '#e6dcc8'], canvas: '#f1e9da', canvasAlt: '#e6dcc8',
      surface: '#faf6ec', surface2: '#eae1ce', line: 'rgba(17,17,17,0.20)',
      textPrimary: '#111111', textSecondary: '#474540', ink3: '#6e6a62',
      accent: '#e03c31', accent2: '#1e4fa3', onAccent: '#fffaf0', shadow: '#111111',
      counterAct: 'look:graphite', defaultBackdrop: 'paper-grain', defaultFrame: 'magazine',
      dataSeries: ['#e03c31', '#1e4fa3', '#f2b705', '#111111']
    },
    {
      id: 'mg:paperclip-edu', name: 'MG · 貼紙人藍灰科普（Paperclip）', group: 'mg', tone: 'light',
      keywords: ['paperclip', '回形針', '科普', '教學', '板書', '資訊圖', '貼紙人', 'mg-styles-15'],
      bgGradient: ['#f2f5f8', '#e9eef2', '#dce4eb'], canvas: '#e9eef2', canvasAlt: '#dce4eb',
      surface: '#ffffff', surface2: '#f2f5f8', line: 'rgba(30,41,59,0.14)',
      textPrimary: '#1e293b', textSecondary: '#475569', ink3: '#64748b',
      accent: '#e84926', accent2: '#2563eb', onAccent: '#ffffff', shadow: '#1e293b',
      counterAct: 'explainer:turing-purple', defaultBackdrop: 'pastel-mesh-flow', defaultFrame: 'blueprint',
      dataSeries: ['#e84926', '#2563eb', '#0f766e', '#d97706']
    },
    {
      id: 'mg:cyber-hud-teal', name: 'MG · 賽博戰術 HUD（Cyber HUD）', group: 'mg', tone: 'dark',
      keywords: ['hud', '賽博', '戰術', '雷達', '介面', '科幻', '青光', '監控', 'mg-styles-15'],
      bgGradient: ['#091b22', '#061116', '#03090c'], canvas: '#061116', canvasAlt: '#0a1c24',
      light: '#00e5ff', surface: '#0b1e26', surface2: '#102b36', line: 'rgba(0,229,255,0.22)',
      textPrimary: '#e4fbff', textSecondary: '#7ec4cf', ink3: '#4a7f8a',
      accent: '#00e5ff', accent2: '#ff6a00', onAccent: '#031217', shadow: '#00080c',
      counterAct: 'mg:paperclip-edu', defaultBackdrop: 'dot-field-wave', defaultFrame: 'blueprint',
      dataSeries: ['#00e5ff', '#ff6a00', '#38ffa0', '#ffd166']
    },
    {
      id: 'mg:synthwave-neon', name: 'MG · 80s 合成波霓虹（Synthwave）', group: 'mg', tone: 'dark',
      keywords: ['synthwave', '80s', '復古未來', '霓虹', '蒸氣波', '遊戲', '音樂', 'mg-styles-15'],
      bgGradient: ['#210a3b', '#120624', '#080212'], canvas: '#120624', canvasAlt: '#1c0a33',
      light: '#ff2e97', surface: '#1b0b33', surface2: '#261047', line: 'rgba(255,46,151,0.24)',
      textPrimary: '#fff0fb', textSecondary: '#c7a4d8', ink3: '#7d5f94',
      accent: '#ff2e97', accent2: '#00f0ff', onAccent: '#120624', shadow: '#05000c',
      counterAct: 'mg:pastel-isometric', defaultBackdrop: 'aurora-veil', defaultFrame: 'film',
      dataSeries: ['#ff2e97', '#00f0ff', '#ffb800', '#a855f7']
    },
    {
      id: 'mg:pastel-isometric', name: 'MG · 等軸粉彩攝影棚（Isometric）', group: 'mg', tone: 'light',
      keywords: ['isometric', '等軸', '2.5D', '粉彩', '微型建築', '產品拆解', 'mg-styles-15'],
      bgGradient: ['#f8f6fd', '#f3f1fa', '#e7e3f4'], canvas: '#f3f1fa', canvasAlt: '#e7e3f4',
      surface: '#ffffff', surface2: '#efecf8', line: 'rgba(55,48,107,0.12)',
      textPrimary: '#1f1b3a', textSecondary: '#554f7a', ink3: '#746e99',
      accent: '#5a4fcf', accent2: '#2eb89b', onAccent: '#ffffff', shadow: '#2d2659',
      counterAct: 'mg:synthwave-neon', defaultBackdrop: 'glass-blobs', defaultFrame: 'hairline',
      dataSeries: ['#5a4fcf', '#2eb89b', '#f28c74', '#eab308']
    },
    {
      id: 'mg:soft-clay', name: 'MG · 柔和黏土暖杏（Soft Clay）', group: 'mg', tone: 'light',
      keywords: ['clay', '黏土', '3D', '暖杏', '圓潤', '治癒', '消費品', 'mg-styles-15'],
      bgGradient: ['#fbf5ef', '#f7efe7', '#ede1d4'], canvas: '#f7efe7', canvasAlt: '#ede1d4',
      surface: '#fffbf7', surface2: '#f2e7dc', line: 'rgba(84,54,36,0.12)',
      textPrimary: '#2b1e16', textSecondary: '#665043', ink3: '#877061',
      accent: '#c85535', accent2: '#467a63', onAccent: '#fffaf5', shadow: '#3d2415',
      counterAct: 'look:ember', defaultBackdrop: 'glass-blobs', defaultFrame: 'polaroid',
      dataSeries: ['#c85535', '#467a63', '#d99b38', '#6879a8']
    },
    {
      id: 'mg:pixel-pico8', name: 'MG · 8-Bit 像素冒險（PICO-8）', group: 'mg', tone: 'dark',
      keywords: ['pixel', '8-bit', '像素', 'PICO-8', '復古遊戲', 'CRT', '街機', 'mg-styles-15'],
      bgGradient: ['#243566', '#1d2b53', '#131d3a'], canvas: '#1d2b53', canvasAlt: '#26386b',
      light: '#29adff', surface: '#253766', surface2: '#2e447d', line: 'rgba(255,241,232,0.18)',
      textPrimary: '#fff1e8', textSecondary: '#c2c3c7', ink3: '#83769c',
      accent: '#ff004d', accent2: '#ffec27', onAccent: '#fff1e8', shadow: '#0b1021',
      positive: '#00e436', negative: '#ff004d',
      counterAct: 'mg:flat-pop', defaultBackdrop: 'beams-grid', defaultFrame: 'stamp',
      dataSeries: ['#ff004d', '#ffec27', '#00e436', '#29adff', '#ffa300']
    },

    // === Group 4: 3 套科普與編輯系統色（explainer:* & editorial:*）===
    {
      id: 'explainer:turing-purple', name: '科普 · 圖靈黑底紫光語意（Turing Purple）', group: 'explainer', tone: 'dark',
      keywords: ['turing', '圖靈', '演算法', 'RAG', '技術原理', '白線條', '黑底紫光', '科普', 'explainer'],
      bgGradient: ['#0f1018', '#0b0c11', '#050508'], canvas: '#0b0c11', canvasAlt: '#151621',
      light: '#6630f8', surface: '#14151f', surface2: '#1f2030', line: 'rgba(255,255,255,0.22)',
      textPrimary: '#ffffff', textSecondary: '#a0a0a1', ink3: '#747474',
      accent: '#6630f8', accent2: '#f05f41', onAccent: '#ffffff', shadow: '#000000',
      positive: '#8ff740', negative: '#ec081f', marker: 'rgba(161,117,241,0.42)',
      semanticTokens: {
        focusPurple: '#6630f8', highlightPurple: '#a175f1', techPurple: '#6530f4', deepPurple: '#5a3ad5',
        metricCoral: '#f05f41', alertRed: '#ec081f', checkGreen: '#8ff740',
        glitchMagenta: '#d100d6', glitchCyan: '#58ffee'
      },
      counterAct: 'editorial:apple-light', defaultBackdrop: 'dot-field-wave', defaultFrame: 'hairline',
      dataSeries: ['#6630f8', '#f05f41', '#8ff740', '#a175f1', '#58ffee']
    },
    {
      id: 'editorial:apple-light', name: '編輯 · 簡約白紙與安靜藍（Editorial Light）', group: 'explainer', tone: 'light',
      keywords: ['editorial', 'apple', '簡約', '白紙', '口播', '知識解說', '財經', '預設淺底'],
      bgGradient: ['#ffffff', '#fbfbfd', '#f5f5f7'], canvas: '#ffffff', canvasAlt: '#f5f5f7',
      light: '#ffffff', surface: '#f5f5f7', surface2: '#ebebef', line: '#e0e0e0',
      textPrimary: '#1d1d1f', textSecondary: '#66666b', ink3: '#7a7a7a',
      accent: '#0066cc', accent2: '#248a3d', onAccent: '#ffffff', shadow: '#1d1d1f',
      positive: '#248a3d', negative: '#d70015', marker: 'rgba(255,233,73,0.60)',
      counterAct: 'editorial:apple-dark', defaultBackdrop: 'pastel-mesh-flow', defaultFrame: 'hairline',
      dataSeries: ['#0066cc', '#248a3d', '#d70015', '#8e44ad', '#d97706']
    },
    {
      id: 'editorial:apple-dark', name: '編輯 · 中性近黑反差幕（Editorial Dark）', group: 'explainer', tone: 'dark',
      keywords: ['editorial', 'apple', '深底反差', '金句幕', '反轉幕', '代碼演示', '中性黑'],
      bgGradient: ['#272729', '#1d1d1f', '#141416'], canvas: '#1d1d1f', canvasAlt: '#272729',
      light: '#2997ff', surface: '#272729', surface2: '#323236', line: 'rgba(255,255,255,0.14)',
      textPrimary: '#f5f5f7', textSecondary: '#a1a1a6', ink3: '#6e6e73',
      accent: '#2997ff', accent2: '#30d158', onAccent: '#ffffff', shadow: '#000000',
      positive: '#30d158', negative: '#ff453a', marker: 'rgba(255,233,73,0.45)',
      counterAct: 'editorial:apple-light', defaultBackdrop: 'mesh-flow-dark', defaultFrame: 'laptop',
      dataSeries: ['#2997ff', '#30d158', '#ff453a', '#bf5af2', '#ffd60a']
    },

    // === Group 5: 15 套平面設計與動態美學研究 60-30-10 色票（atlas:P01–P15，CLAUDE/ART_STYLE_RESERCH）===
    {
      id: 'atlas:P01', name: '美學 P01 · 空靈美術館（松綠朱紅）', group: 'atlas', tone: 'light',
      keywords: ['P01', 'S09', 'S01', '空靈美術館', '松綠', '朱紅', '棉米', '人文敘事', 'atlas'],
      canvas: '#efe8cb', textPrimary: '#121312', accent: '#d0391b', accent2: '#324e44',
      counterAct: 'atlas:P03', defaultBackdrop: 'washi-fiber', defaultFrame: 'editorial',
      dataSeries: ['#324e44', '#d0391b', '#121312', '#8f7d58']
    },
    {
      id: 'atlas:P02', name: '美學 P02 · 空靈海濱（湖青珊瑚）', group: 'atlas', tone: 'light',
      keywords: ['P02', 'S09', 'S08', '空靈海濱', '湖青', '珊瑚', '象牙米', '清新觀察', 'atlas'],
      canvas: '#f2e8d1', textPrimary: '#1c2a2e', accent: '#dd664e', accent2: '#3da0ab',
      counterAct: 'atlas:P06', defaultBackdrop: 'washi-fiber', defaultFrame: 'ticket',
      dataSeries: ['#3da0ab', '#dd664e', '#1c2a2e', '#d6b26f']
    },
    {
      id: 'atlas:P03', name: '美學 P03 · 奢華至尊（緋紅古銅）', group: 'atlas', tone: 'dark',
      keywords: ['P03', 'S09', 'S05', '奢華', '緋紅', '古銅', '曜石黑', '商業權威', '重磅評論', 'atlas'],
      canvas: '#121312', textPrimary: '#ede6d6', accent: '#ad0013', accent2: '#a67d43',
      counterAct: 'atlas:P01', defaultBackdrop: 'vignette-grain', defaultFrame: 'editorial',
      dataSeries: ['#ad0013', '#a67d43', '#ede6d6', '#6b5b45']
    },
    {
      id: 'atlas:P04', name: '美學 P04 · 勃艮第絲緞（酒紅極簡）', group: 'atlas', tone: 'dark',
      keywords: ['P04', 'S07', 'S09', '勃艮第', '酒紅', '精品雜誌', '人物訪談', 'atlas'],
      canvas: '#0a0a0a', textPrimary: '#ffffff', accent: '#6d001a', accent2: '#b8b3ae',
      counterAct: 'atlas:P08', defaultBackdrop: 'vignette-grain', defaultFrame: 'magazine',
      dataSeries: ['#6d001a', '#ffffff', '#b8b3ae', '#9c3648']
    },
    {
      id: 'atlas:P05', name: '美學 P05 · 法式大地（駝棕裸沙）', group: 'atlas', tone: 'dark',
      keywords: ['P05', 'S07', 'S08', '法式大地', '駝棕', '裸沙', '生活美學', '設計論述', 'atlas'],
      canvas: '#111111', textPrimary: '#f4efea', accent: '#ad7d56', accent2: '#cdb49e',
      counterAct: 'atlas:P08', defaultBackdrop: 'vignette-grain', defaultFrame: 'editorial',
      dataSeries: ['#ad7d56', '#cdb49e', '#f4efea', '#6e523a']
    },
    {
      id: 'atlas:P06', name: '美學 P06 · 港式復古（珍珠橙石綠）', group: 'atlas', tone: 'dark',
      keywords: ['P06', 'S09', 'S06', '港式復古', '珍珠橙', '石綠', '潮流文化', '撞色', 'atlas'],
      canvas: '#0e0e0d', textPrimary: '#f1daa4', accent: '#ea642d', accent2: '#167c66',
      counterAct: 'atlas:P02', defaultBackdrop: 'riso-grain', defaultFrame: 'poster',
      dataSeries: ['#ea642d', '#167c66', '#f1daa4', '#c94c2c']
    },
    {
      id: 'atlas:P07', name: '美學 P07 · 美式復古黑膠（麥金磚紅）', group: 'atlas', tone: 'dark',
      keywords: ['P07', 'S09', 'S02', '美式復古', '黑膠', '麥金', '磚紅', '歷史回顧', 'atlas'],
      canvas: '#1d1c1a', textPrimary: '#f3ead8', accent: '#dfa05d', accent2: '#ac5045',
      counterAct: 'atlas:P09', defaultBackdrop: 'concrete-grunge', defaultFrame: 'poster',
      dataSeries: ['#dfa05d', '#ac5045', '#658761', '#c7b89c']
    },
    {
      id: 'atlas:P08', name: '美學 P08 · 美式復古電影（石板亞麻）', group: 'atlas', tone: 'light',
      keywords: ['P08', 'S09', 'S08', '復古電影', '石板藍', '亞麻', '紀錄片', '工作流解析', 'atlas'],
      canvas: '#dacbb6', textPrimary: '#222528', accent: '#5e7381', accent2: '#eac8a6',
      counterAct: 'atlas:P05', defaultBackdrop: 'washi-fiber', defaultFrame: 'editorial',
      dataSeries: ['#5e7381', '#222528', '#b57b52', '#7a8a78']
    },
    {
      id: 'atlas:P09', name: '美學 P09 · 復古終端機（舊紙軍綠）', group: 'atlas', tone: 'light',
      keywords: ['P09', 'S02', 'S09', '復古終端機', '軍綠', '鏽紅', 'AI工程', '開源工具', 'atlas'],
      canvas: '#dcc9a9', textPrimary: '#191b18', accent: '#b83a2d', accent2: '#4e6851',
      counterAct: 'atlas:P10', defaultBackdrop: 'washi-fiber', defaultFrame: 'ticket',
      dataSeries: ['#4e6851', '#b83a2d', '#191b18', '#8a7a5c']
    },
    {
      id: 'atlas:P10', name: '美學 P10 · 80s VHS 訊號工業', group: 'atlas', tone: 'dark',
      keywords: ['P10', 'S02', 'S01', 'VHS', '80s', '工業', '訊號橘', '工具評測', '技術開箱', 'atlas'],
      canvas: '#0b0b0b', textPrimary: '#ffffff', accent: '#ff4a1c', accent2: '#e5e5e5',
      counterAct: 'atlas:P09', defaultBackdrop: 'hatch-grid', defaultFrame: 'vhs-label',
      dataSeries: ['#ff4a1c', '#e5e5e5', '#efbb45', '#238498']
    },
    {
      id: 'atlas:P11', name: '美學 P11 · 日系熱血紅黑白', group: 'atlas', tone: 'light',
      keywords: ['P11', 'S05', 'S06', '日系熱血', '紅黑白', '漫畫破格', '強觀點宣言', 'atlas'],
      canvas: '#f4f1ea', textPrimary: '#0d0d0d', accent: '#e60012', accent2: '#0d0d0d',
      counterAct: 'atlas:P12', defaultBackdrop: 'halftone-screen', defaultFrame: 'manga',
      dataSeries: ['#e60012', '#0d0d0d', '#5c5c5c', '#ff1e3c']
    },
    {
      id: 'atlas:P12', name: '美學 P12 · 街頭警戒黃黑 × ZZZ 酸綠', group: 'atlas', tone: 'dark',
      keywords: ['P12', 'S06', '街頭', '警戒黃', 'ZZZ', '酸綠', '動漫潮牌', '高能快剪', 'atlas'],
      canvas: '#0d0e0d', textPrimary: '#ffffff', accent: '#ffd400', accent2: '#9cff2e',
      counterAct: 'atlas:P11', defaultBackdrop: 'op-ripples', defaultFrame: 'hud',
      dataSeries: ['#ffd400', '#9cff2e', '#ff1e6e', '#ffffff']
    },
    {
      id: 'atlas:P13', name: '美學 P13 · 勃艮第深林奶油（Bordo × Forest）', group: 'atlas', tone: 'dark',
      keywords: ['P13', 'S09', 'S07', '勃艮第', '深林綠', '暖奶油', '古典權威', '文化評析', 'atlas'],
      canvas: '#5c1916', textPrimary: '#ffffff', accent: '#f1d7be', accent2: '#173832',
      counterAct: 'atlas:P15', defaultBackdrop: 'washi-fiber', defaultFrame: 'magazine',
      dataSeries: ['#f1d7be', '#173832', '#ffffff', '#c78c62']
    },
    {
      id: 'atlas:P14', name: '美學 P14 · 皇室午夜藍金（Regal Heritage）', group: 'atlas', tone: 'dark',
      keywords: ['P14', 'S09', 'S10', '午夜藍', '液態金', '財經', '商業戰略', '高階課程', 'atlas'],
      canvas: '#14223b', textPrimary: '#f7f4ee', accent: '#b99242', accent2: '#ddd1bc',
      counterAct: 'atlas:P01', defaultBackdrop: 'vignette-grain', defaultFrame: 'editorial',
      dataSeries: ['#b99242', '#ddd1bc', '#4a6b9c', '#f7f4ee']
    },
    {
      id: 'atlas:P15', name: '美學 P15 · 孔版螢光珊瑚鈷藍（Fluo Riso）', group: 'atlas', tone: 'light',
      keywords: ['P15', 'S09', 'S01', '孔版', '螢光珊瑚', '鈷藍', '獨立出版', '創意設計', 'atlas'],
      canvas: '#f4efe4', textPrimary: '#1e46a8', accent: '#ff4f40', accent2: '#f5e642',
      counterAct: 'atlas:P13', defaultBackdrop: 'riso-grain', defaultFrame: 'poster',
      dataSeries: ['#1e46a8', '#ff4f40', '#f5e642', '#17254a']
    }
  ];

  const CURATED_THEMES = RAW_THEMES.map(normalizeTheme);

  function getTheme(id) {
    if (!id) return null;
    if (typeof id === 'object' && id.canvas) return normalizeTheme(id);
    return CURATED_THEMES.find((t) => t.id === id) || null;
  }

  function listThemes(group = 'all') {
    if (!group || group === 'all') return CURATED_THEMES.slice();
    return CURATED_THEMES.filter((t) => t.group === group);
  }

  function getCounterActTheme(themeOrId) {
    const t = getTheme(themeOrId) || CURATED_THEMES[0];
    return getTheme(t.counterAct) || (t.dark ? getTheme('editorial:apple-light') : getTheme('editorial:apple-dark'));
  }

  // ---- 7. OKLCH 等明度多章節色相輪換（同族不同章）----
  function generateChapterSwatches(themeOrIdOrHex, count = 4) {
    const n = clamp(Math.round(Number(count) || 4), 2, 8);
    let baseHex = '#2f5bff';
    let canvasHex = '#f5f5f7';
    let dark = false;
    let sourceId = 'custom';

    if (typeof themeOrIdOrHex === 'string' && /^#?[0-9a-f]{3,6}$/i.test(themeOrIdOrHex.trim())) {
      baseHex = themeOrIdOrHex.trim().startsWith('#') ? themeOrIdOrHex.trim() : '#' + themeOrIdOrHex.trim();
    } else {
      const th = getTheme(themeOrIdOrHex) || CURATED_THEMES[0];
      baseHex = th.accent;
      canvasHex = th.canvas;
      dark = th.dark;
      sourceId = th.id;
    }

    const base = hexToOklch(baseHex);
    const canvasLch = hexToOklch(canvasHex);
    const minC = Math.max(base.C, 0.11);
    const stepDeg = 360 / n;
    const chapters = [];
    for (let i = 0; i < n; i++) {
      const hue = (base.H + i * stepDeg) % 360;
      const rawAccent = i === 0 ? baseHex : oklchToHex(clamp(base.L, dark ? 0.58 : 0.42, dark ? 0.80 : 0.62), Math.min(minC, 0.24), hue);
      const accent = ensureContrast(rawAccent, canvasHex, 3.2);
      const accentSoft = oklchToHex(dark ? 0.28 : 0.92, Math.min(minC * 0.42, 0.08), hue);
      const surfaceTint = oklchToHex(clamp(canvasLch.L + (dark ? 0.04 : -0.025), 0.08, 0.97), 0.022, hue);
      const onAccent = pickOnAccent(accent);
      chapters.push({
        index: i + 1,
        chapterLabel: `CH ${String(i + 1).padStart(2, '0')}`,
        hueDeg: Math.round(hue),
        accent,
        accentSoft,
        surfaceTint,
        onAccent,
        contrastWithCanvas: Number(contrastRatio(accent, canvasHex).toFixed(2)),
        contrastOnAccent: Number(contrastRatio(onAccent, accent).toFixed(2))
      });
    }
    return { source: sourceId, tone: dark ? 'dark' : 'light', canvas: canvasHex, count: n, chapters };
  }

  // ---- 8. 8 大垂直題材領域風格檔（Domain → Palette / Backdrop / Frame / Typography）----
  const DOMAIN_PROFILES = [
    {
      id: 'tech-ai', name: '科技 · AI · 開發者',
      keywords: ['科技', 'AI', '開發', '程式', '架構', '模型', '演算法', 'SaaS', '產品', '軟體', '技術', 'code', 'agent'],
      canvasStrategy: '淺底預設為主，程式碼／終端機與架構反轉幕切換深 tile',
      primaryThemeId: 'look:porcelain',
      altThemeIds: ['editorial:apple-light', 'catppuccin-mocha', 'explainer:turing-purple'],
      counterActThemeId: 'look:midnight',
      typography: '幾何無襯線＋等寬數字（tabular-nums）',
      cardStyle: '1px 髮絲線卡片（圓角 12–16）＋深色終端機面板',
      chartLanguage: '極簡折線、淡網格、單一主強調色',
      defaultBackdrop: 'grid-spot-light',
      darkBackdrop: 'dot-field-wave',
      defaultFrame: 'browser-retro',
      energy: 'medium'
    },
    {
      id: 'finance-biz', name: '財經 · 商業 · 數據解讀',
      keywords: ['財經', '金融', '商業', '財報', '市場', '投資', '股票', '總經', '金流', '營收', '趨勢', '數據', '經濟'],
      canvasStrategy: '羊皮紙淺底建立報紙公信力；反轉幕切換藏藍深底',
      primaryThemeId: 'editorial:apple-light',
      altThemeIds: ['look:paper', 'nordic-slate'],
      counterActThemeId: 'nordic-slate',
      typography: '襯線大標題（報紙社論感）＋無襯線正文＋等寬數字',
      cardStyle: '紙感白卡＋表格細線（少圓角，無多餘發光）',
      chartLanguage: '完整座標軸與刻度、單位後置、漲綠跌紅僅進圖表',
      defaultBackdrop: 'paper-grain',
      darkBackdrop: 'mesh-flow-dark',
      defaultFrame: 'magazine',
      energy: 'low-medium'
    },
    {
      id: 'edu-science', name: '教育 · 科普 · 知識原理',
      keywords: ['科普', '教育', '知識', '原理', '教學', '物理', '化學', '生物', '數學', '課堂', '拆解', '入門'],
      canvasStrategy: '藍灰／和紙白底配高辨識暖橘，硬核機制轉黑底點陣波',
      primaryThemeId: 'mg:paperclip-edu',
      altThemeIds: ['explainer:turing-purple', 'catppuccin-latte', 'mg:pastel-isometric'],
      counterActThemeId: 'explainer:turing-purple',
      typography: '圓潤清晰無襯線，重點詞高對比標記',
      cardStyle: '手繪圈注、粉彩底板 chip、一筆畫線稿示意',
      chartLanguage: '圖形化優先（10×10 比例點陣、步驟條、Schematic 箭頭）',
      defaultBackdrop: 'pastel-mesh-flow',
      darkBackdrop: 'dot-field-wave',
      defaultFrame: 'blueprint',
      energy: 'medium'
    },
    {
      id: 'lifestyle-review', name: '生活 · 消費 · 產品測評',
      keywords: ['生活', '消費', '測評', '開箱', '好物', '旅行', '咖啡', '穿搭', '日常', '體驗', 'vlog', '質感'],
      canvasStrategy: '暖白／沙色底配品牌赤陶強調，夜晚氛圍幕轉餘燼暗場',
      primaryThemeId: 'look:sand',
      altThemeIds: ['mg:soft-clay', 'look:paper'],
      counterActThemeId: 'look:ember',
      typography: '中性溫潤無襯線，留白舒展',
      cardStyle: '白邊拍立得照片卡（圓角 20+）＋唯一柔和投影',
      chartLanguage: '評分卡、對比滑桿、表盤指標',
      defaultBackdrop: 'glass-blobs',
      darkBackdrop: 'spotlight-stage',
      defaultFrame: 'polaroid',
      energy: 'medium'
    },
    {
      id: 'humanities-history', name: '人文 · 歷史 · 文化哲思',
      keywords: ['人文', '歷史', '文化', '哲學', '書評', '建築', '藝術', '水墨', '故事', '人物', '紀錄', 'ZANDCLASS'],
      canvasStrategy: '和紙礦物彩 ↔ 夜墨藍鼠枯草金交替分幕',
      primaryThemeId: 'zandclass-editorial-light',
      altThemeIds: ['paper-vermilion', 'look:paper', 'riso-editorial'],
      counterActThemeId: 'zandclass-ink-dark',
      typography: '宋體／明體大標配無襯線正文，手寫底線與朱印落款',
      cardStyle: '宣紙紋理、雜誌通欄細線、無科技感投影',
      chartLanguage: '時間軸、地圖脈絡、引用卡片（少用現代儀表板）',
      defaultBackdrop: 'ink-wash-bed',
      darkBackdrop: 'spotlight-stage',
      defaultFrame: 'magazine',
      energy: 'low'
    },
    {
      id: 'health-psych', name: '健康 · 醫療 · 心理療癒',
      keywords: ['健康', '醫療', '心理', '睡眠', '情緒', '冥想', '飲食', '神經', '焦慮', '自我成長', '療癒'],
      canvasStrategy: '柔和白底配靛青／鼠尾草綠，內省段落切換舒緩 Mocha 深底',
      primaryThemeId: 'botanical-indigo',
      altThemeIds: ['mg:soft-clay', 'catppuccin-latte'],
      counterActThemeId: 'catppuccin-mocha',
      typography: '圓潤低侵略性無襯線，行高寬鬆（1.5）',
      cardStyle: '大圓角柔和卡片、極輕描邊、舒緩呼吸節奏',
      chartLanguage: '簡化示意圖、比例點陣、對比條',
      defaultBackdrop: 'pastel-mesh-flow',
      darkBackdrop: 'aurora-veil',
      defaultFrame: 'hairline',
      energy: 'low'
    },
    {
      id: 'workplace-method', name: '職場 · 效率 · 方法論',
      keywords: ['職場', '效率', '方法論', '工作流', '筆記', '管理', '溝通', '框架', '複盤', '清單', '簡報', '生產力'],
      canvasStrategy: '清爽紙面／柔光拿鐵底，關鍵總結切換石墨高級暗場',
      primaryThemeId: 'catppuccin-latte',
      altThemeIds: ['editorial:apple-light', 'architect-white-model'],
      counterActThemeId: 'look:graphite',
      typography: '俐落無襯線，層級清晰、數字對齊',
      cardStyle: '清單卡、便籤條、步驟編號與勾選動效',
      chartLanguage: '流程圖、步驟推進軸、決策矩陣',
      defaultBackdrop: 'paper-grain',
      darkBackdrop: 'beams-grid',
      defaultFrame: 'blueprint',
      energy: 'medium'
    },
    {
      id: 'entertainment-gaming', name: '娛樂 · 遊戲 · 潮流泛資訊',
      keywords: ['娛樂', '遊戲', '電競', '綜藝', '動漫', '音樂', '短影音', '潮牌', '排行', '熱點', '盤點', '反轉'],
      canvasStrategy: '石墨酸檸或合成波高飽和暗場主導，節奏切點用硬切／撞色',
      primaryThemeId: 'look:lime',
      altThemeIds: ['mg:synthwave-neon', 'mg:pixel-pico8', 'mg:flat-pop', 'look:ember'],
      counterActThemeId: 'mg:flat-pop',
      typography: '超粗無襯線／斜體展示字＋大數字砸入',
      cardStyle: '硬邊色塊卡、粗描邊貼紙、霓虹高能焦點',
      chartLanguage: '動態排行榜、衝破座標軸、大字計數器',
      defaultBackdrop: 'orbs-dark',
      darkBackdrop: 'aurora-veil',
      defaultFrame: 'film',
      energy: 'high'
    }
  ];

  function recommendDomainProfile(queryText = '') {
    const q = String(queryText || '').toLowerCase();
    const scored = DOMAIN_PROFILES.map((p) => {
      let score = 0;
      for (const kw of p.keywords) if (q.includes(kw.toLowerCase())) score += 3;
      if (q.includes(p.id) || q.includes(p.name.toLowerCase())) score += 5;
      return { profile: p, score };
    }).sort((a, b) => b.score - a.score);
    const best = scored[0] || { profile: DOMAIN_PROFILES[0], score: 0 };
    const p = best.profile;
    const primaryTheme = getTheme(p.primaryThemeId);
    const counterActTheme = getTheme(p.counterActThemeId);
    return {
      ...p,
      matchScore: best.score,
      primaryTheme: exportThemeForPipeline(primaryTheme),
      counterActTheme: exportThemeForPipeline(counterActTheme),
      chapterSwatches: generateChapterSwatches(primaryTheme, 4),
      lightModeRedLines: [
        '淺底轉場禁止白閃（基線亮度過高無峰），改用 6–10% 全場暗壓閃（dark-dip）3–4 幀回彈',
        '淺底次要字（inkMuted / ink3）禁止再疊加 opacity，一律使用 WCAG 達標實色'
      ]
    };
  }

  function recommendPalette(queryText = '', options = {}) {
    const q = String(queryText || '').toLowerCase();
    const toneFilter = options.tone || null;
    const groupFilter = options.group || null;
    const scored = CURATED_THEMES
      .filter((t) => (!toneFilter || t.tone === toneFilter) && (!groupFilter || t.group === groupFilter))
      .map((t) => {
        let score = 0;
        for (const kw of t.keywords) if (q.includes(kw.toLowerCase())) score += 3;
        if (q.includes(t.id.toLowerCase())) score += 6;
        if (q.includes(t.name.toLowerCase())) score += 4;
        return { ...t, score };
      })
      .sort((a, b) => b.score - a.score);
    return scored[0] || CURATED_THEMES[0];
  }

  // ---- 9. 多目標匯出器（MG Kit / CSS / 14-Token Stage / WebGL2 Shader / Beer-Lambert）----
  function toShaderVec3(hex) {
    const [r, g, b] = hexToRgb(hex);
    return [Number((r / 255).toFixed(4)), Number((g / 255).toFixed(4)), Number((b / 255).toFixed(4))];
  }

  /** 將顏色轉為水墨/水彩 Beer-Lambert 吸光度（-ln(rgb) 歸一化） */
  function toBeerLambertAbsorbance(hex) {
    const [r, g, b] = hexToRgb(hex).map((v) => Math.max(v / 255, 0.02));
    const A = [-Math.log(r), -Math.log(g), -Math.log(b)];
    const m = Math.max(A[0], A[1], A[2], 0.25);
    return A.map((v) => Number((v / m).toFixed(4)));
  }

  /** 專供 MGDiagramKit / MGCardsUIKit / MGFxTransitionsKit / MGStageKit 直接套用的舞台色票物件 */
  function toMGTheme(themeOrId) {
    const t = getTheme(themeOrId) || CURATED_THEMES[0];
    return {
      id: t.id,
      name: t.name,
      group: t.group,
      dark: t.dark,
      bg: t.canvas,
      bgGradient: t.bgGradient,
      canvasAlt: t.canvasAlt,
      cardBg: t.surface,
      fill: t.surface,
      surface2: t.surface2,
      botBg: t.surface2,
      light: t.light,
      line: t.line,
      ink: t.textPrimary,
      muted: t.textSecondary,
      ink3: t.ink3,
      accent: t.accent,
      accent2: t.accent2,
      onAccent: t.onAccent,
      shadow: t.shadow,
      positive: t.positive,
      negative: t.negative,
      marker: t.marker,
      dataSeries: t.dataSeries,
      counterAct: t.counterAct,
      defaultBackdrop: t.defaultBackdrop,
      defaultFrame: t.defaultFrame,
      lightSafety: t.lightSafety
    };
  }

  function exportThemeForPipeline(rawTheme) {
    const theme = getTheme(rawTheme) || normalizeTheme(rawTheme);
    return {
      id: theme.id,
      name: theme.name,
      group: theme.group,
      tone: theme.tone,
      dark: theme.dark,
      counterAct: theme.counterAct,
      defaultBackdrop: theme.defaultBackdrop,
      defaultFrame: theme.defaultFrame,
      lightSafety: theme.lightSafety,
      tokens: {
        bg: theme.canvas,
        bgGradient: theme.bgGradient,
        canvasAlt: theme.canvasAlt,
        surface: theme.surface,
        surface2: theme.surface2,
        light: theme.light,
        line: theme.line,
        ink: theme.textPrimary,
        ink2: theme.textSecondary,
        ink3: theme.ink3,
        accent: theme.accent,
        accent2: theme.accent2,
        onAccent: theme.onAccent,
        shadow: theme.shadow,
        positive: theme.positive,
        negative: theme.negative,
        marker: theme.marker
      },
      dataSeries: theme.dataSeries,
      cssVars: {
        '--bg-canvas': theme.canvas,
        '--bg-canvas-alt': theme.canvasAlt,
        '--bg-stage-top': theme.bgGradient[0],
        '--bg-stage-mid': theme.bgGradient[1],
        '--bg-stage-bottom': theme.bgGradient[2],
        '--bg-surface': theme.surface,
        '--bg-surface-2': theme.surface2,
        '--stage-light': theme.light,
        '--border-line': theme.line,
        '--ink-primary': theme.textPrimary,
        '--ink-secondary': theme.textSecondary,
        '--ink-dim': theme.ink3,
        '--accent': theme.accent,
        '--accent-2': theme.accent2,
        '--on-accent': theme.onAccent,
        '--shadow-tint': theme.shadow,
        '--semantic-positive': theme.positive,
        '--semantic-negative': theme.negative,
        '--marker-highlight': theme.marker
      },
      shaderUniforms: {
        uCanvas: toShaderVec3(theme.canvas),
        uSurface: toShaderVec3(theme.surface),
        uInk: toShaderVec3(theme.textPrimary),
        uAccent: toShaderVec3(theme.accent),
        uAccent2: toShaderVec3(theme.accent2),
        uLight: toShaderVec3(theme.light),
        uInkAbsorbance: toBeerLambertAbsorbance(theme.accent)
      },
      wcag: {
        primaryTextRatio: Number(contrastRatio(theme.textPrimary, theme.canvas).toFixed(2)),
        secondaryTextRatio: Number(contrastRatio(theme.textSecondary, theme.canvas).toFixed(2)),
        accentRatio: Number(contrastRatio(theme.accent, theme.canvas).toFixed(2)),
        onAccentRatio: Number(contrastRatio(theme.onAccent, theme.accent).toFixed(2))
      }
    };
  }

  const api = {
    version: '6.2.0',
    hexToRgb, rgbToHex, alpha, hexToOklch, oklchToHex, shiftOklch,
    relativeLuminance, contrastRatio, ensureContrast, pickOnAccent,
    generateTonalScale, generateHarmony, generateChapterSwatches,
    normalizeTheme,
    CURATED_THEMES,
    DOMAIN_PROFILES,
    getTheme,
    listThemes,
    getCounterActTheme,
    recommendPalette,
    recommendDomainProfile,
    toMGTheme,
    toShaderVec3, toBeerLambertAbsorbance, exportThemeForPipeline
  };

  root.ColorSystem = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
