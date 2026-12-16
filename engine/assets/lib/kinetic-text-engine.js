/**
 * kinetic-text-engine.js
 * 全製程共用零依賴高解析文字設計與動效核心（Browser Global + CommonJS）
 *
 * 適用範圍：
 *  - 一般非點雲影片（和紙編輯、平面插畫、圖解、技術視覺、短影音字幕）可直接載入調用全部 60 款文字動效。
 *  - 點雲式影片（僅於使用者明確指定點雲式時啟用）的銳利文字疊層（pointcloud-text-overlay.js）亦直接委派本引擎並提供風格預設組合。
 *
 * 完整彙整歷次參考之 GitHub 開源專案文字語彙（100% 確定性、零 Math.random、零 CDN、支援任意 Seek 與 readcheck 框體回報）：
 *  - 既有 31 款文字模板（animtext / react-words / sakura-animate-text / Cool-CSS-Text-Effects / typexperiments / kinetic-studio / opus-motion-library）
 *  - alexmacarthur/typeit & opus-motion-library：delete-retype（句中游標移動回刪重打佇列）
 *  - hanks-zyh/HTextView：evaporate-replace、scale-replace、line-box-draw、rainbow-sweep、fall-fold
 *  - sakura-animate-text / animate-text：shimmer-sweep、kinetic-center-build、shared-axis-x/y/z、blur-out-up、per-word-crossfade
 *  - remotion / opus-motion-library：karaoke-pill（Whisper 詞級時間碼高亮膠囊）
 *  - heygen-com/hyperframes：code-morph（程式碼行間平滑增刪形變）、canopy-part-title（電影章節封面卡）
 *  - sunjiali/motion-primitives：letter-squash、arc-bend、pill-slide、dot-text、text-warp、letter-track、slice-wave、draw-text、counter-roll
 *  - httpstersk/kinetic-typography-playground：webgl-curved-text（搭配 webgl-curved-text.js 真 3D GPU 曲面文字）
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
  const easeInOutCubic = (t) => {
    const x = clamp01(t);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  };
  const easeOutExpo = (t) => (t >= 1 ? 1 : (t <= 0 ? 0 : 1 - Math.pow(2, -10 * t)));
  const easeOutBack = (t, s = 1.45) => {
    const x = clamp01(t) - 1;
    return 1 + (s + 1) * x * x * x + s * x * x;
  };

  /** 確定性解析解阻尼彈簧（優先委派 MotionPhysics.springAt，無外掛時使用同等解析式） */
  function springVal(tSec, { omega = 15, zeta = 0.72 } = {}) {
    if (root.MotionPhysics && typeof root.MotionPhysics.springAt === 'function') {
      const k = omega * omega;
      const c = 2 * zeta * omega;
      return root.MotionPhysics.springAt(tSec, { from: 0, to: 1, stiffness: k, damping: c, mass: 1 });
    }
    if (tSec <= 0) return 0;
    if (zeta < 0.999) {
      const wd = omega * Math.sqrt(1 - zeta * zeta);
      const decay = Math.exp(-zeta * omega * tSec);
      return 1 - decay * (Math.cos(wd * tSec) + (zeta * omega / wd) * Math.sin(wd * tSec));
    }
    const decay = Math.exp(-omega * tSec);
    return 1 - decay * (1 + omega * tSec);
  }

  /** 確定性 32-bit 雜湊（零 Math.random） */
  function hashInt(n, seed = 2026) {
    let x = ((n | 0) ^ (seed | 0) ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }

  // ---- 全製程 60 款統一文字動效目錄 ----
  const CATALOG = [
    // 1. 順序與落版進退（11 款）
    { id: 'word-rise',            family: 'sequence',  name: '逐詞由下歸位',       source: 'react-words' },
    { id: 'word-drop',            family: 'sequence',  name: '逐詞由上落版',       source: 'react-words' },
    { id: 'line-slide',           family: 'sequence',  name: '分行橫推',           source: 'sakura-animate-text' },
    { id: 'center-open',          family: 'sequence',  name: '中央向兩側揭題',     source: 'sakura-animate-text' },
    { id: 'edge-open',            family: 'sequence',  name: '兩側向中央聚焦',     source: 'sakura-animate-text' },
    { id: 'reverse-build',        family: 'sequence',  name: '句尾先顯現',         source: 'animtext' },
    { id: 'shuffle-build',        family: 'sequence',  name: '固定亂序組字',       source: 'animtext' },
    { id: 'ink-breathe',          family: 'sequence',  name: '微縮淡入呼吸',       source: 'studio-core' },
    { id: 'strip-lift',           family: 'sequence',  name: '行內遮罩向上揭字',   source: 'studio-core' },
    { id: 'ink-mask-reveal',      family: 'sequence',  name: '墨韻慢速遮罩揭露',   source: 'studio-editorial' },
    { id: 'clip-slide-reveal',    family: 'sequence',  name: '詞框裁切落版',       source: 'studio-editorial' },

    // 2. 力學、對焦與翻轉（12 款）
    { id: 'stamp',                family: 'physics',   name: '斜章重落',           source: 'opus-motion-library' },
    { id: 'spring-word',          family: 'physics',   name: '逐詞物理彈簧落位',   source: 'remotion' },
    { id: 'depth-word',           family: 'physics',   name: '由遠景合焦推入',     source: 'sakura-animate-text' },
    { id: 'soft-focus',           family: 'physics',   name: '柔焦轉銳顯字',       source: 'sakura-animate-text' },
    { id: 'slide-focus',          family: 'physics',   name: '帶焦側移接入',       source: 'sakura-animate-text' },
    { id: 'horizontal-pass',      family: 'physics',   name: '水平穿場滑入',       source: 'studio-core' },
    { id: 'compress',             family: 'physics',   name: '寬字橫向收回定稿',   source: 'studio-core' },
    { id: 'hinge',                family: 'physics',   name: '水平軸翻開展平',     source: 'studio-core' },
    { id: 'hinge-fall',           family: 'physics',   name: '字塊斜放回正翻落',   source: 'HTextView' },
    { id: 'row-pour',             family: 'physics',   name: '分批錯峰傾瀉',       source: 'typexperiments' },
    { id: 'blur-out-up',          family: 'physics',   name: '向上模糊消散退場',   source: 'animate-text' },
    { id: 'fall-fold',            family: 'physics',   name: '舊字繞底軸折落',     source: 'HTextView' },

    // 3. 跨句換詞與編輯修訂（7 款）
    { id: 'evaporate-replace',    family: 'replace',   name: '跨句共享字平移蒸散', source: 'HTextView' },
    { id: 'scale-replace',        family: 'replace',   name: '跨句共享字縮放替換', source: 'HTextView' },
    { id: 'delete-retype',        family: 'replace',   name: '句中游標回刪重打',   source: 'typeit/opus' },
    { id: 'per-word-crossfade',   family: 'replace',   name: '逐詞柔順交融換句',   source: 'animate-text' },
    { id: 'shared-axis-x',        family: 'replace',   name: '水平共軸換句',       source: 'animate-text' },
    { id: 'shared-axis-y',        family: 'replace',   name: '垂直共軸換句',       source: 'animate-text' },
    { id: 'shared-axis-z',        family: 'replace',   name: '景深共軸換句',       source: 'animate-text' },

    // 4. 路徑、波形與形變（10 款）
    { id: 'wave-land',            family: 'warp',      name: '波形基線回正',       source: 'typexperiments' },
    { id: 'spiral-land',          family: 'warp',      name: '旋入定稿詞位',       source: 'typexperiments' },
    { id: 'scatter-gather',       family: 'warp',      name: '散字放射聚合',       source: 'typexperiments' },
    { id: 'ripple-type',          family: 'warp',      name: '波面字幅收平',       source: 'kinetic-typography' },
    { id: 'letter-squash',        family: 'warp',      name: '逐字體積守恆擠壓波', source: 'motion-primitives' },
    { id: 'arc-bend',             family: 'warp',      name: '拋物線弧形彎折字幅', source: 'motion-primitives' },
    { id: 'text-warp',            family: 'warp',      name: '場域彎曲動態字',     source: 'motion-primitives' },
    { id: 'slice-wave',           family: 'warp',      name: '水平切片波包掃過',   source: 'motion-primitives' },
    { id: 'kinetic-center-build', family: 'warp',      name: '中心詞撐開兩側重排', source: 'animate-text' },
    { id: 'letter-track',         family: 'warp',      name: '字距動態收攏展開',   source: 'motion-primitives' },

    // 5. 印刷、機械、掃光與質感（14 款）
    { id: 'decode-lock',          family: 'material',  name: '亂碼逐槽鎖字',       source: 'opus-motion-library' },
    { id: 'flap-board',           family: 'material',  name: '機械上下翻牌',       source: 'opus-motion-library' },
    { id: 'relief-type',          family: 'material',  name: '斜向浮雕側壁生長',   source: 'Cool-CSS-Text-Effects' },
    { id: 'type-step',            family: 'material',  name: '游標逐單位鍵入',     source: 'typeit' },
    { id: 'echo-stack',           family: 'material',  name: '疊印殘影收束',       source: 'studio-core' },
    { id: 'outline-fill',         family: 'material',  name: '描邊輪廓轉實字',     source: 'studio-core' },
    { id: 'register',             family: 'material',  name: '紅藍分色套準',       source: 'opus-motion-library' },
    { id: 'scan-slices',          family: 'material',  name: '水平切片錯位拼字',   source: 'studio-core' },
    { id: 'shimmer-sweep',        family: 'material',  name: '高光金屬掃色掠過',   source: 'animate-text' },
    { id: 'rainbow-sweep',        family: 'material',  name: '流動漸層色譜掃字',   source: 'HTextView' },
    { id: 'line-box-draw',        family: 'material',  name: '四邊幾何線框勾勒',   source: 'HTextView' },
    { id: 'dot-text',             family: 'material',  name: '半色調網點填字',     source: 'motion-primitives' },
    { id: 'draw-text',            family: 'material',  name: '手寫筆畫輪廓繪字',   source: 'motion-primitives' },
    { id: 'scan-highlight',       family: 'material',  name: '掃描光帶同步落版',   source: 'studio-tech' },

    // 6. 字幕、數據、程式碼與章節卡（6 款）
    { id: 'karaoke-pill',         family: 'editorial', name: '卡拉OK逐詞高亮膠囊', source: 'remotion/opus' },
    { id: 'pill-slide',           family: 'editorial', name: '雙彈簧彈性滑動膠囊', source: 'motion-primitives' },
    { id: 'soft-word-glow',       family: 'editorial', name: '柔和上浮逐字微亮',   source: 'studio-editorial' },
    { id: 'counter-roll',         family: 'editorial', name: '里程表滾動數字計數', source: 'motion-primitives' },
    { id: 'code-morph',           family: 'editorial', name: '程式碼語法增刪形變', source: 'hyperframes' },
    { id: 'canopy-part-title',    family: 'editorial', name: '電影大章節封面卡',   source: 'hyperframes' },

    // 7. WebGL2 真 3D 曲面 Shader 文字（1 款，搭配 webgl-curved-text.js）
    { id: 'webgl-curved-text',    family: 'webgl3d',   name: 'WebGL2 3D 曲面扭曲字', source: 'kinetic-typography-playground' },

    // 8. 進階編輯、路徑、材質與空間合成（20 款新增，來自 React Bits / Magic UI / Aceternity / Codrops / Cavalry）
    { id: 'box-reveal',           family: 'editorial', name: '色塊推展揭字',         source: 'magicui' },
    { id: 'true-focus',           family: 'editorial', name: '取景角框逐詞合焦',     source: 'react-bits' },
    { id: 'kinetic-redaction',    family: 'editorial', name: '編輯批註遮黑／螢光劃線', source: 'editorial-cinema' },
    { id: 'layout-reflow-flip',   family: 'replace',   name: '容器動態伸縮換詞',     source: 'aceternity' },
    { id: 'variable-breath',      family: 'warp',      name: '可變字重字寬呼吸波',   source: 'cavalry/react-bits' },
    { id: 'pointer-highlight',    family: 'editorial', name: '游標劃框重點標註',     source: 'aceternity' },
    { id: 'line-shadow-hatch',    family: 'material',  name: '版畫斜線陰影字',       source: 'magicui' },
    { id: 'circular-stamp',       family: 'spatial',   name: '圓環旋轉印章字',       source: 'react-bits/magicui' },
    { id: 'curved-marquee',       family: 'spatial',   name: 'S形波浪曲線流動字帶',  source: 'react-bits' },
    { id: 'velocity-marquee',     family: 'spatial',   name: '雙向變速斜切跑馬燈',   source: 'magicui/react-bits' },
    { id: 'slot-reel-flip',       family: 'replace',   name: '3D垂直詞輪滾動切換',   source: 'magicui/aceternity' },
    { id: 'gooey-morph',          family: 'material',  name: '液態墨滴溶合變字',     source: 'magicui' },
    { id: 'hand-drawn-boil',      family: 'material',  name: '拍二12fps手繪沸騰字',  source: 'aceternity' },
    { id: 'aurora-clip',          family: 'material',  name: '字內極光流光絲帶遮罩', source: 'aceternity/magicui' },
    { id: 'ascii-matrix',         family: 'material',  name: 'ASCII字元矩陣組字',    source: 'react-bits' },
    { id: 'glitch-tear',          family: 'material',  name: '節拍故障撕裂與色偏',   source: 'react-bits' },
    { id: 'sparkles-accent',      family: 'material',  name: '星芒金塵點綴標題',     source: 'magicui' },
    { id: 'depth-masked-title',   family: 'spatial',   name: '2.5D前景深度遮擋夾心字', source: 'editorial-cinema' },
    { id: 'letter-zoom-through',  family: 'spatial',   name: '穿字筆畫無縫鏡頭轉場', source: 'codrops/c4d' },
    { id: 'gravity-pile',         family: 'physics',   name: '物理重力掉落堆疊字',   source: 'react-bits' }
  ];

  // 別名映射（相容舊命名）
  const ALIASES = {
    'center-lead-reveal': 'letter-track',
    'word-replace': 'evaporate-replace',
    'letterSquash': 'letter-squash',
    'bend': 'arc-bend',
    'pillSlide': 'pill-slide',
    'dotText': 'dot-text',
    'textWarp': 'text-warp',
    'letterTrack': 'letter-track',
    'sliceWave': 'slice-wave',
    'drawText': 'draw-text',
    'counterRoll': 'counter-roll'
  };

  const CATALOG_MAP = new Map(CATALOG.map((c) => [c.id, c]));

  function resolveEffectId(id) {
    const mapped = ALIASES[id] || id || 'word-rise';
    return CATALOG_MAP.has(mapped) ? mapped : 'word-rise';
  }

  function listEffects(family = null) {
    return family ? CATALOG.filter((c) => c.family === family) : CATALOG.slice();
  }

  function getEffectMeta(id) {
    return CATALOG_MAP.get(resolveEffectId(id)) || null;
  }

  /** 將字串拆成單位（中文預設逐字／英文依空白拆詞，亦可傳入自訂 runs 陣列） */
  function splitTokens(text, runs) {
    if (Array.isArray(runs) && runs.length > 0) return runs.map(String);
    const s = String(text || '');
    if (!s) return [];
    const hasCJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(s);
    if (hasCJK) return Array.from(s);
    const parts = s.match(/\S+\s*/g);
    return parts || Array.from(s);
  }

  function measureTokens(ctx, tokens, trackingPx) {
    const widths = tokens.map((tk) => ctx.measureText(tk).width);
    const totalW = widths.reduce((a, b) => a + b, 0) + Math.max(0, tokens.length - 1) * trackingPx;
    const offsets = [];
    let cur = 0;
    for (let i = 0; i < tokens.length; i++) {
      offsets.push(cur);
      cur += widths[i] + trackingPx;
    }
    return { widths, offsets, totalW };
  }

  /** HTextView CharacterUtils 演算法：配對新舊句共享字（重複字獨立配對不重疊） */
  function diffCharacters(oldStr, newStr) {
    const oldArr = Array.from(String(oldStr || ''));
    const newArr = Array.from(String(newStr || ''));
    const usedNew = new Set();
    const moves = []; // { fromIdx, toIdx, ch }
    const removed = [];
    for (let i = 0; i < oldArr.length; i++) {
      let match = -1;
      for (let j = 0; j < newArr.length; j++) {
        if (!usedNew.has(j) && newArr[j] === oldArr[i]) {
          match = j;
          usedNew.add(j);
          break;
        }
      }
      if (match >= 0) moves.push({ fromIdx: i, toIdx: match, ch: oldArr[i] });
      else removed.push({ fromIdx: i, ch: oldArr[i] });
    }
    const added = [];
    for (let j = 0; j < newArr.length; j++) {
      if (!usedNew.has(j)) added.push({ toIdx: j, ch: newArr[j] });
    }
    return { oldArr, newArr, moves, removed, added };
  }

  /** 依據進場順序產生每個 token 的延遲正規化值（0..1） */
  function tokenOrderDelay(idx, count, mode, seed = 2026) {
    if (count <= 1) return 0;
    const last = count - 1;
    if (mode === 'center') {
      const mid = last * 0.5;
      return Math.abs(idx - mid) / Math.max(1e-5, mid);
    }
    if (mode === 'edge') {
      const mid = last * 0.5;
      return 1 - Math.abs(idx - mid) / Math.max(1e-5, mid);
    }
    if (mode === 'reverse') return (last - idx) / last;
    if (mode === 'shuffle') {
      const order = Array.from({ length: count }, (_, i) => ({ i, k: hashInt(i, seed) }))
        .sort((a, b) => a.k - b.k)
        .map((x) => x.i);
      return order.indexOf(idx) / last;
    }
    return idx / last;
  }

  function resolveAnchor(zone, w, h) {
    const mx = Math.round(w * 0.062);
    const my = Math.round(h * 0.075);
    switch (zone) {
      case 'bottom-center':  return { x: w * 0.5, y: h - my, align: 'center', baseline: 'bottom', maxW: w * 0.78 };
      case 'top-left':       return { x: mx, y: my, align: 'left', baseline: 'top', maxW: w * 0.56 };
      case 'top-right':      return { x: w - mx, y: my, align: 'right', baseline: 'top', maxW: w * 0.56 };
      case 'center':         return { x: w * 0.5, y: h * 0.5, align: 'center', baseline: 'middle', maxW: w * 0.80 };
      case 'center-left':    return { x: mx, y: h * 0.5, align: 'left', baseline: 'middle', maxW: w * 0.54 };
      case 'right-vertical': return { x: w - mx * 1.15, y: my * 1.35, align: 'center', baseline: 'top', maxW: h * 0.72, vertical: true };
      case 'bottom-left':
      default:               return { x: mx, y: h - my, align: 'left', baseline: 'bottom', maxW: w * 0.62 };
    }
  }

  const SCRAMBLE_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=-:/';
  const SCRAMBLE_CJK = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥';

  class KineticTextEngine {
    constructor(width = 1920, height = 1080) {
      this.width = width;
      this.height = height;
      this.scratchCanvas = null;
      this.scratchCtx = null;
      this.webglRenderer = null;
      this.lastBoxes = [];
    }

    resize(w, h) {
      this.width = Math.max(4, Math.round(w));
      this.height = Math.max(4, Math.round(h));
      if (this.webglRenderer && typeof this.webglRenderer.resize === 'function') {
        this.webglRenderer.resize(this.width, this.height);
      }
    }

    _getScratch(w, h) {
      const rw = Math.max(8, Math.ceil(w));
      const rh = Math.max(8, Math.ceil(h));
      if (!this.scratchCanvas) {
        if (typeof document !== 'undefined') {
          this.scratchCanvas = document.createElement('canvas');
        } else if (typeof OffscreenCanvas !== 'undefined') {
          this.scratchCanvas = new OffscreenCanvas(rw, rh);
        } else {
          return null;
        }
        this.scratchCtx = this.scratchCanvas.getContext('2d');
      }
      if (this.scratchCanvas.width !== rw || this.scratchCanvas.height !== rh) {
        this.scratchCanvas.width = rw;
        this.scratchCanvas.height = rh;
      }
      this.scratchCtx.clearRect(0, 0, rw, rh);
      return { canvas: this.scratchCanvas, ctx: this.scratchCtx, w: rw, h: rh };
    }

    /**
     * 繪製單一文字動效項目至指定 2D Canvas（100% 確定性、支援任意跳幀）
     * @returns {{ x, y, w, h, text, id, role, effect } | null}
     */
    renderItem(ctx, spec = {}) {
      if (!ctx) return null;
      const W = spec.width || this.width;
      const H = spec.height || this.height;
      const fps = spec.fps || 30;
      const frame = Math.max(0, Math.round(spec.localFrame ?? spec.frame ?? 0));
      const duration = Math.max(1, Math.round(spec.durationFrames ?? 90));
      const inFrames = Math.max(2, Math.round(spec.inFrames ?? 22));
      const outFrames = Math.max(0, Math.round(spec.outFrames ?? 12));
      const effect = resolveEffectId(spec.effect || spec.motion || 'word-rise');
      const seed = spec.seed ?? 2026;

      // 進場／退場歸一化進度
      const pInRaw = clamp01(frame / inFrames);
      const pIn = easeOutCubic(pInRaw);
      const outStart = Math.max(inFrames, duration - outFrames);
      const pOutRaw = outFrames > 0 && frame > outStart ? clamp01((frame - outStart) / outFrames) : 0;
      const alphaEnv = clamp01((1 - pOutRaw) * (pInRaw > 0 || frame === 0 ? 1 : 0));
      if (alphaEnv < 0.004 && pOutRaw >= 1) return null;

      const fontSize = Math.max(18, Math.round(spec.fontSize || H * 0.052));
      const family = spec.fontFamily || 'SourceHanSerifTC';
      const subFamily = spec.subFontFamily || 'TaipeiSansTCBeta';
      const weight = spec.fontWeight || '600';
      const ink = spec.color || '#F3EFE6';
      const subColor = spec.subColor || '#C7BFB0';
      const accent = spec.accentColor || '#E0A45C';
      const trackingPx = Math.round(spec.trackingPx ?? fontSize * (spec.letterSpacingEm ?? 0.06));
      const zone = spec.zone || 'bottom-left';
      const anchor = resolveAnchor(zone, W, H);
      const text = String(spec.text || '');
      const prevText = spec.prevText !== undefined ? String(spec.prevText) : '';
      const subtext = spec.subtext ? String(spec.subtext) : '';

      ctx.save();
      ctx.font = `${weight} ${fontSize}px "${family}", "Noto Serif TC", "Noto Sans TC", sans-serif`;
      ctx.textBaseline = 'alphabetic';

      // --- 特殊版型 1：WebGL2 3D 曲面扭曲文字（kinetic-typography-playground） ---
      if (effect === 'webgl-curved-text') {
        const Ctor = root.WebGLCurvedTextRenderer;
        if (Ctor) {
          if (!this.webglRenderer) this.webglRenderer = new Ctor(W, H);
          this.webglRenderer.renderTo2D(ctx, {
            text, fontSize, fontFamily: family, fontWeight: weight,
            color: ink, accentColor: accent, frame, fps, durationFrames: duration,
            mode: spec.curveMode || 'wave',
            alpha: pIn * (1 - pOutRaw)
          });
          ctx.restore();
          return { id: spec.id || effect, role: spec.role || 'display', effect, text, x: Math.round(W * 0.1), y: Math.round(H * 0.28), w: Math.round(W * 0.8), h: Math.round(H * 0.44) };
        }
        // 無 WebGL 環境時優雅退化至 ripple-type
      }

      // --- 特殊版型 2：電影大章節封面卡（hyperframes canopy-part-title） ---
      if (effect === 'canopy-part-title') {
        const res = this._drawCanopyPartTitle(ctx, { W, H, frame, fps, inFrames, pIn, pOutRaw, text, subtext, chapter: spec.chapter || 'CHAPTER 01', fontSize, family, subFamily, ink, subColor, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'display', effect, text, ...res };
      }

      // --- 特殊版型 3：程式碼語法高亮行間形變（hyperframes code-morph） ---
      if (effect === 'code-morph') {
        const res = this._drawCodeMorph(ctx, { W, H, pIn, pOutRaw, beforeLines: spec.beforeLines || [prevText || 'const mode = "draft";'], afterLines: spec.afterLines || text.split('\n'), fontSize: Math.round(fontSize * 0.62), ink, accent, subColor });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'body', effect, text, ...res };
      }

      // --- 特殊版型 4：里程表滾動數字計數（motion-primitives counter-roll） ---
      if (effect === 'counter-roll') {
        const res = this._drawCounterRoll(ctx, { anchor, frame, inFrames, pIn, pOutRaw, fromVal: spec.from ?? 0, toVal: spec.to ?? (parseFloat(text) || 100), prefix: spec.prefix || '', suffix: spec.suffix || '', decimals: spec.decimals ?? 0, fontSize, family, ink, accent, trackingPx });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'numeric', effect, text: res.renderedText, x: res.x, y: res.y, w: res.w, h: res.h };
      }

      // --- 特殊版型 5：句中游標回刪重打佇列（typeit / opus typewriter-delete-retype） ---
      if (effect === 'delete-retype') {
        const res = this._drawDeleteRetype(ctx, { anchor, frame, duration, pOutRaw, fromText: prevText || spec.fromText || text, toText: text, fontSize, trackingPx, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'heading', effect, text: res.renderedText, x: res.x, y: res.y, w: res.w, h: res.h };
      }

      // --- 特殊版型 7：圓環旋轉印章／S形曲線字帶／雙向變速跑馬燈／容器伸縮換詞／垂直詞輪／2.5D深度夾心／穿字轉場 ---
      if (effect === 'circular-stamp') {
        const res = this._drawCircularStamp(ctx, { W, H, frame, fps, pIn, pOutRaw, text, subtext, fontSize, family, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'accent', effect, text, ...res };
      }
      if (effect === 'curved-marquee') {
        const res = this._drawCurvedMarquee(ctx, { W, H, frame, fps, pIn, pOutRaw, text, fontSize, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'display', effect, text, ...res };
      }
      if (effect === 'velocity-marquee') {
        const res = this._drawVelocityMarquee(ctx, { W, H, frame, duration, pIn, pOutRaw, text, prevText, fontSize, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'display', effect, text, ...res };
      }
      if (effect === 'layout-reflow-flip' || effect === 'slot-reel-flip') {
        const res = this._drawReflowOrReel(ctx, { effect, anchor, frame, fps, duration, pIn, pOutRaw, prefix: spec.prefix || (prevText ? prevText.slice(0, 2) : '讓畫面'), words: spec.words || [text, prevText || '更有張力', '極致清晰'], suffix: spec.suffix || '', fontSize, trackingPx, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'heading', effect, text, ...res };
      }
      if (effect === 'depth-masked-title') {
        const res = this._drawDepthMaskedTitle(ctx, { W, H, frame, duration, pIn, pOutRaw, text, fontSize, family, weight, ink, accent, colorImg: spec.colorImg, depthImg: spec.depthImg, depthThreshold: spec.depthThreshold ?? 0.56 });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'display', effect, text, ...res };
      }
      if (effect === 'letter-zoom-through') {
        const res = this._drawLetterZoomThrough(ctx, { W, H, frame, duration, pIn, text, fontSize, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'display', effect, text, ...res };
      }

      // --- 特殊版型 6：HTextView 跨句共享字平移（evaporate-replace / scale-replace / fall-fold） ---
      if (effect === 'evaporate-replace' || effect === 'scale-replace' || effect === 'fall-fold') {
        const res = this._drawReplaceEffect(ctx, { effect, anchor, pIn, pOutRaw, oldText: prevText || spec.fromText || text, newText: text, fontSize, trackingPx, ink, accent });
        ctx.restore();
        return { id: spec.id || effect, role: spec.role || 'heading', effect, text, ...res };
      }

      // --- 一般單句／多行文字排版計算 ---
      const tokens = splitTokens(text, spec.runs);
      const meas = measureTokens(ctx, tokens, trackingPx);
      const lineH = Math.round(fontSize * 1.32);
      const boxW = meas.totalW;
      const boxH = lineH + (subtext ? Math.round(fontSize * 0.72) : 0);

      let boxX = anchor.x;
      if (anchor.align === 'center') boxX = anchor.x - boxW * 0.5;
      else if (anchor.align === 'right') boxX = anchor.x - boxW;
      let boxY = anchor.y;
      if (anchor.baseline === 'bottom') boxY = anchor.y - boxH;
      else if (anchor.baseline === 'middle') boxY = anchor.y - boxH * 0.5;
      const baseY = boxY + Math.round(fontSize * 0.90);

      // 局部柔和保護托底（Scrim，若指定）
      if (spec.scrimRgba) {
        const padX = Math.round(fontSize * 0.85);
        const padY = Math.round(fontSize * 0.55);
        const cx = boxX + boxW * 0.5, cy = boxY + boxH * 0.5;
        const rad = Math.max(boxW * 0.7 + padX, boxH * 1.4 + padY);
        const g = ctx.createRadialGradient(cx, cy, rad * 0.12, cx, cy, rad);
        g.addColorStop(0, spec.scrimRgba);
        g.addColorStop(1, spec.scrimEdgeRgba || 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = pIn * (1 - pOutRaw) * 0.85;
        ctx.fillStyle = g;
        ctx.fillRect(Math.max(0, boxX - padX * 2), Math.max(0, boxY - padY * 2), boxW + padX * 4, boxH + padY * 4);
        ctx.restore();
      }

      // 退場效果（blur-out-up 專屬向上模糊淡出，其餘平滑淡出）
      let exitDy = 0;
      let exitBlur = 0;
      if (pOutRaw > 0) {
        if (effect === 'blur-out-up') {
          exitDy = -easeInOutCubic(pOutRaw) * fontSize * 0.55;
          exitBlur = pOutRaw * 12;
        }
      }

      ctx.save();
      if (spec.shadow && spec.shadow !== 'none') {
        ctx.shadowColor = 'rgba(0,0,0,0.46)';
        ctx.shadowBlur = Math.round(fontSize * 0.25);
        ctx.shadowOffsetY = Math.round(fontSize * 0.05);
      }
      if (exitBlur > 0.2) ctx.filter = `blur(${exitBlur.toFixed(1)}px)`;

      // --- 整幅切片／像素型動效（需要 scratch canvas） ---
      if (effect === 'ripple-type' || effect === 'slice-wave' || effect === 'scan-slices' || effect === 'arc-bend' || effect === 'dot-text') {
        this._drawCanvasFxText(ctx, { effect, text, tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, family, weight, trackingPx, ink, accent, frame, fps, pIn, pOutRaw, exitDy });
      } else if (effect === 'karaoke-pill' || effect === 'pill-slide') {
        this._drawKaraokeOrPill(ctx, { effect, tokens, meas, boxX, boxY, baseY, lineH, fontSize, ink, accent, frame, fps, duration, inFrames, pIn, pOutRaw, wordCues: spec.wordCues });
      } else if (effect === 'shimmer-sweep' || effect === 'rainbow-sweep') {
        this._drawSweepText(ctx, { effect, tokens, meas, boxX, baseY: baseY + exitDy, boxW, fontSize, ink, accent, frame, duration, pIn, pOutRaw });
      } else if (effect === 'line-box-draw') {
        this._drawLineBoxText(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'relief-type') {
        this._drawReliefText(ctx, { tokens, meas, boxX, baseY: baseY + exitDy, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'register') {
        this._drawRegisterText(ctx, { tokens, meas, boxX, baseY: baseY + exitDy, fontSize, ink, pIn, pOutRaw });
      } else if (effect === 'outline-fill' || effect === 'draw-text') {
        this._drawStrokeFillText(ctx, { effect, tokens, meas, boxX, baseY: baseY + exitDy, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'echo-stack') {
        this._drawEchoStackText(ctx, { tokens, meas, boxX, baseY: baseY + exitDy, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'ink-mask-reveal' || effect === 'clip-slide-reveal' || effect === 'scan-highlight') {
        this._drawMaskRevealText(ctx, { effect, tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'shared-axis-x' || effect === 'shared-axis-y' || effect === 'shared-axis-z') {
        this._drawSharedAxisText(ctx, { effect, tokens, meas, boxX, baseY: baseY + exitDy, boxW, fontSize, ink, pIn, pOutRaw });
      } else if (effect === 'box-reveal') {
        this._drawBoxReveal(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'true-focus') {
        this._drawTrueFocus(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, lineH, fontSize, ink, accent, frame, fps, duration, pIn, pOutRaw });
      } else if (effect === 'kinetic-redaction') {
        this._drawKineticRedaction(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw, mode: spec.redactionMode || 'redact' });
      } else if (effect === 'pointer-highlight') {
        this._drawPointerHighlight(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw });
      } else if (effect === 'line-shadow-hatch') {
        this._drawLineShadowHatch(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, family, weight, ink, accent, frame, pIn, pOutRaw });
      } else if (effect === 'gooey-morph') {
        this._drawGooeyMorph(ctx, { oldText: prevText || text, newText: text, anchor, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, family, weight, ink, pIn, pOutRaw });
      } else if (effect === 'hand-drawn-boil' || effect === 'ascii-matrix' || effect === 'glitch-tear' || effect === 'aurora-clip') {
        this._drawAdvancedMaterialText(ctx, { effect, tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, family, weight, ink, accent, frame, fps, pIn, pOutRaw, seed });
      } else if (effect === 'sparkles-accent') {
        this._drawSparklesAccent(ctx, { tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, boxW, lineH, fontSize, ink, accent, frame, pIn, pOutRaw, seed });
      } else if (effect === 'variable-breath' || effect === 'gravity-pile') {
        this._drawVariableOrGravity(ctx, { effect, tokens, meas, boxX, boxY: boxY + exitDy, baseY: baseY + exitDy, lineH, fontSize, ink, accent, frame, fps, inFrames, pIn, pOutRaw, seed });
      } else if (effect === 'letter-track') {
        const extraTrack = (1 - pIn) * fontSize * 0.34;
        const m2 = measureTokens(ctx, tokens, trackingPx + extraTrack);
        const startX = anchor.align === 'center' ? anchor.x - m2.totalW * 0.5 : (anchor.align === 'right' ? anchor.x - m2.totalW : anchor.x);
        ctx.globalAlpha = pIn * (1 - pOutRaw);
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) {
          ctx.fillText(tokens[i], startX + m2.offsets[i], baseY + exitDy + (1 - pIn) * fontSize * 0.08);
        }
      } else {
        // --- 逐詞／逐字變換家族（涵蓋 28+ 款模板與 motion-primitives 物理動效） ---
        this._drawPerTokenEffects(ctx, {
          effect, tokens, meas, boxX, boxY, baseY: baseY + exitDy, boxW, lineH, fontSize,
          trackingPx, ink, accent, frame, fps, duration, inFrames, pIn, pOutRaw, seed
        });
      }
      ctx.restore();

      // 副標／小字
      if (subtext) {
        const subP = easeOutCubic((frame - Math.round(inFrames * 0.3)) / Math.max(4, inFrames * 0.7));
        if (subP > 0.01) {
          const subSize = Math.max(15, Math.round(fontSize * 0.40));
          ctx.save();
          ctx.font = `400 ${subSize}px "${subFamily}", "Noto Sans TC", sans-serif`;
          ctx.fillStyle = subColor;
          ctx.globalAlpha = subP * (1 - pOutRaw) * 0.88;
          ctx.textAlign = anchor.align;
          const sx = anchor.align === 'center' ? boxX + boxW * 0.5 : (anchor.align === 'right' ? boxX + boxW : boxX);
          ctx.fillText(subtext, sx, baseY + Math.round(subSize * 1.45) + (1 - subP) * 8 + exitDy);
          ctx.restore();
        }
      }

      ctx.restore();
      return {
        id: spec.id || effect,
        role: spec.role || 'heading',
        effect,
        text: subtext ? `${text} ${subtext}` : text,
        x: Math.round(boxX),
        y: Math.round(boxY),
        w: Math.round(boxW),
        h: Math.round(boxH)
      };
    }

    _drawPerTokenEffects(ctx, p) {
      const { effect, tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, frame, fps, duration, inFrames, pIn, pOutRaw, seed } = p;
      const n = tokens.length;
      if (n === 0) return;

      const orderMode = effect === 'center-open' || effect === 'kinetic-center-build' ? 'center'
        : effect === 'edge-open' ? 'edge'
        : effect === 'reverse-build' ? 'reverse'
        : effect === 'shuffle-build' ? 'shuffle'
        : 'forward';

      const staggerSpan = inFrames * 0.55;
      const unitDur = Math.max(4, inFrames * 0.55);
      const tSecGlobal = frame / fps;

      for (let i = 0; i < n; i++) {
        const dNorm = tokenOrderDelay(i, n, orderMode, seed);
        const startF = dNorm * staggerSpan;
        const localRaw = clamp01((frame - startF) / unitDur);
        const lp = easeOutCubic(localRaw);
        const tLocalSec = Math.max(0, (frame - startF) / fps);

        if (effect === 'type-step') {
          const visibleCount = Math.floor(clamp01(frame / Math.max(1, inFrames)) * (n + 0.99));
          if (i >= visibleCount) continue;
          ctx.save();
          ctx.globalAlpha = 1 - pOutRaw;
          ctx.fillStyle = ink;
          ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
          if (i === visibleCount - 1 && (Math.floor(frame / 8) % 2 === 0 || visibleCount < n)) {
            ctx.fillStyle = accent;
            ctx.fillRect(boxX + meas.offsets[i] + meas.widths[i] + 3, boxY + fontSize * 0.14, Math.max(3, fontSize * 0.07), fontSize * 0.85);
          }
          ctx.restore();
          continue;
        }

        if (localRaw <= 0.001 && effect !== 'letter-squash' && effect !== 'text-warp') continue;

        let cx = boxX + meas.offsets[i] + meas.widths[i] * 0.5;
        let cy = baseY - fontSize * 0.34;
        let dx = 0, dy = 0, sx = 1, sy = 1, rot = 0, alpha = lp, blurPx = 0;
        let drawChar = tokens[i];

        if (effect === 'word-rise' || effect === 'strip-lift') {
          dy = (1 - lp) * fontSize * 0.88;
        } else if (effect === 'word-drop') {
          dy = -(1 - lp) * fontSize * 0.92;
        } else if (effect === 'line-slide' || effect === 'horizontal-pass') {
          dx = (1 - lp) * (effect === 'horizontal-pass' ? fontSize * 3.0 : fontSize * 1.4);
        } else if (effect === 'center-open' || effect === 'edge-open' || effect === 'reverse-build' || effect === 'shuffle-build') {
          dy = (1 - lp) * fontSize * 0.45;
          sx = sy = 0.86 + 0.14 * lp;
        } else if (effect === 'kinetic-center-build') {
          const mid = (n - 1) * 0.5;
          dx = (mid - i) * fontSize * 0.38 * (1 - lp);
          sx = sy = 0.72 + 0.28 * easeOutBack(localRaw, 1.1);
        } else if (effect === 'ink-breathe' || effect === 'per-word-crossfade') {
          sx = sy = 0.92 + 0.08 * lp;
        } else if (effect === 'stamp') {
          const sp = easeOutExpo(localRaw);
          sx = sy = 2.15 - 1.15 * sp;
          rot = (1 - sp) * (i % 2 === 0 ? -0.18 : 0.14);
        } else if (effect === 'spring-word') {
          const sp = springVal(tLocalSec, { omega: 16, zeta: 0.58 });
          sx = sy = Math.max(0.05, sp);
          dy = (1 - sp) * fontSize * 0.42;
          alpha = clamp01(localRaw * 2.2);
        } else if (effect === 'depth-word') {
          sx = sy = 0.55 + 0.45 * lp;
          dy = (1 - lp) * fontSize * 0.55;
          blurPx = (1 - lp) * 10;
        } else if (effect === 'soft-focus') {
          blurPx = (1 - lp) * 14;
        } else if (effect === 'slide-focus') {
          dx = (1 - lp) * fontSize * 1.5;
          blurPx = (1 - lp) * 9;
        } else if (effect === 'compress') {
          sx = 1.85 - 0.85 * lp;
        } else if (effect === 'hinge') {
          sy = Math.max(0.02, lp);
        } else if (effect === 'hinge-fall') {
          rot = (1 - lp) * -0.45 + pOutRaw * 0.55;
          dy = pOutRaw * pOutRaw * fontSize * 1.8;
        } else if (effect === 'row-pour') {
          dy = -(1 - easeOutBack(localRaw, 0.9)) * fontSize * (1.2 + (i % 3) * 0.45);
          rot = (1 - lp) * ((i % 2 === 0 ? 1 : -1) * 0.16);
        } else if (effect === 'wave-land') {
          const phase = i * 0.65 + (1 - lp) * Math.PI * 2.2;
          dy = Math.sin(phase) * fontSize * 0.52 * (1 - lp);
        } else if (effect === 'spiral-land') {
          const ang = (1 - lp) * Math.PI * 2.4 + i * 0.55;
          const r = (1 - lp) * fontSize * 1.35;
          dx = Math.cos(ang) * r;
          dy = Math.sin(ang) * r;
          rot = (1 - lp) * 0.9;
        } else if (effect === 'scatter-gather') {
          const ang = hashInt(i * 7 + 3, seed) * Math.PI * 2;
          const dist = (0.8 + hashInt(i * 11 + 5, seed) * 1.4) * fontSize * (1 - lp);
          dx = Math.cos(ang) * dist;
          dy = Math.sin(ang) * dist;
          rot = (hashInt(i * 13, seed) - 0.5) * 1.4 * (1 - lp);
        } else if (effect === 'decode-lock') {
          alpha = 1;
          if (localRaw < 0.96) {
            const isCjk = /[\u3400-\u9fff]/.test(tokens[i]);
            const pool = isCjk ? SCRAMBLE_CJK : SCRAMBLE_GLYPHS;
            const pick = Math.floor(hashInt(i * 31 + Math.floor(frame / 2) * 17, seed) * pool.length);
            drawChar = pool[pick];
          }
        } else if (effect === 'flap-board') {
          const flip = (localRaw * 2) % 1;
          sy = Math.max(0.05, Math.abs(Math.cos(flip * Math.PI)));
          alpha = 1;
          if (localRaw < 0.72) {
            const pick = Math.floor(hashInt(i * 19 + Math.floor(localRaw * 4), seed) * SCRAMBLE_GLYPHS.length);
            drawChar = SCRAMBLE_GLYPHS[pick];
          }
        } else if (effect === 'letter-squash') {
          // motion-primitives letterSquash：體積守恆逐字擠壓波 sx * sy = 1
          const phase = (2 * Math.PI * i) / 5.5 - frame * 0.14;
          const env = clamp01(pIn) * (1 - pOutRaw);
          sy = 1 + 0.28 * Math.sin(phase) * env;
          sx = 1 / Math.max(0.4, sy);
          alpha = env;
        } else if (effect === 'text-warp') {
          // motion-primitives textWarp：弧線場域位移＋微傾角
          const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
          const env = clamp01(pIn) * (1 - pOutRaw);
          const wave = Math.sin(u * Math.PI + tSecGlobal * 2.2) * 0.35 + (1 - u * u) * 0.55;
          dy = -wave * fontSize * 0.28 * env;
          rot = -u * 0.14 * env;
          alpha = env;
        } else if (effect === 'soft-word-glow') {
          const holdProg = clamp01(frame / Math.max(1, duration * 0.72));
          const frac = i / Math.max(1, n);
          const lit = clamp01((holdProg - frac * 0.65) / 0.25);
          dy = (1 - lp) * fontSize * 0.22;
          alpha = lp * (0.56 + 0.44 * lit);
        }

        ctx.save();
        if (effect === 'strip-lift') {
          ctx.beginPath();
          ctx.rect(boxX - 12, boxY - 6, boxW + 24, lineH + 12);
          ctx.clip();
        }
        ctx.globalAlpha = clamp01(alpha * (1 - pOutRaw));
        if (blurPx > 0.3) ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
        ctx.fillStyle = (effect === 'decode-lock' && localRaw < 0.96) ? accent : ink;
        ctx.translate(cx + dx, cy + dy);
        if (rot !== 0) ctx.rotate(rot);
        if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
        ctx.fillText(drawChar, -meas.widths[i] * 0.5, fontSize * 0.34);
        ctx.restore();
      }
    }

    _drawCanvasFxText(ctx, p) {
      const { effect, tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, family, weight, ink, accent, frame, pIn, pOutRaw, exitDy } = p;
      const pad = Math.round(fontSize * 0.6);
      const sc = this._getScratch(boxW + pad * 2, lineH + pad * 2);
      if (!sc) return;
      const sctx = sc.ctx;
      sctx.font = `${weight} ${fontSize}px "${family}", "Noto Serif TC", "Noto Sans TC", sans-serif`;
      sctx.textBaseline = 'alphabetic';
      sctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) {
        sctx.fillText(tokens[i], pad + meas.offsets[i], pad + (baseY - boxY));
      }

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      if (effect === 'dot-text') {
        // motion-primitives dotText：半色調網點填字
        const img = sctx.getImageData(0, 0, sc.w, sc.h).data;
        const step = Math.max(4, Math.round(fontSize * 0.085));
        ctx.fillStyle = ink;
        for (let y = 0; y < sc.h; y += step) {
          for (let x = 0; x < sc.w; x += step) {
            const a = img[(y * sc.w + x) * 4 + 3] / 255;
            if (a > 0.25) {
              const r = step * 0.44 * a * pIn;
              ctx.beginPath();
              ctx.arc(boxX - pad + x, boxY - pad + y + exitDy, r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      } else if (effect === 'arc-bend') {
        // motion-primitives bend：垂直切片拋物線彎折（amp 正微笑／負拱弧）
        const sliceW = 4;
        const amp = fontSize * 0.42 * pIn;
        for (let sx = 0; sx < sc.w; sx += sliceW) {
          const u = (sx / Math.max(1, sc.w)) * 2 - 1;
          const dy = -amp * (1 - u * u);
          ctx.drawImage(sc.canvas, sx, 0, sliceW, sc.h, boxX - pad + sx, boxY - pad + dy + exitDy, sliceW, sc.h);
        }
      } else if (effect === 'scan-slices') {
        // 水平切片奇偶交錯對合
        const bands = 10;
        const bh = Math.max(2, Math.ceil(sc.h / bands));
        for (let b = 0; b < bands; b++) {
          const sy = b * bh;
          const dir = b % 2 === 0 ? 1 : -1;
          const dx = dir * fontSize * 1.45 * (1 - pIn);
          ctx.drawImage(sc.canvas, 0, sy, sc.w, bh, boxX - pad + dx, boxY - pad + sy + exitDy, sc.w, bh);
        }
      } else {
        // ripple-type / slice-wave：正弦波包掃過水平切片
        const step = 3;
        const amp = effect === 'slice-wave' ? fontSize * 0.34 : fontSize * 0.38 * (1 - pIn);
        for (let sy = 0; sy < sc.h; sy += step) {
          const phase = sy * 0.11 - frame * 0.24;
          const env = effect === 'slice-wave' ? Math.exp(-Math.pow(((sy / sc.h) - ((frame % 60) / 60)) * 4.2, 2)) : 1.0;
          const dx = Math.sin(phase) * amp * env;
          ctx.drawImage(sc.canvas, 0, sy, sc.w, step, boxX - pad + dx, boxY - pad + sy + exitDy, sc.w, step);
        }
      }
      ctx.restore();
    }

    _drawKaraokeOrPill(ctx, p) {
      const { effect, tokens, meas, boxX, boxY, baseY, lineH, fontSize, ink, accent, frame, fps, duration, pIn, pOutRaw, wordCues } = p;
      const n = tokens.length;
      if (n === 0) return;

      // 依 Whisper wordCues 或均分時長計算當前高亮詞索引
      let activeIdx = Math.min(n - 1, Math.floor(clamp01(frame / Math.max(1, duration * 0.88)) * n));
      let segStartF = Math.floor((activeIdx / n) * duration * 0.88);
      if (Array.isArray(wordCues) && wordCues.length > 0) {
        for (let i = 0; i < Math.min(n, wordCues.length); i++) {
          if (frame >= (wordCues[i].first ?? 0)) {
            activeIdx = i;
            segStartF = wordCues[i].first ?? 0;
          }
        }
      }

      const prevIdx = Math.max(0, activeIdx - 1);
      const tHop = Math.max(0, (frame - segStartF) / fps);
      // motion-primitives pillSlide 雙彈簧：前緣 omegaF=19、後緣 omegaB=11 產生彈性拉伸膠囊
      const x0L = boxX + meas.offsets[prevIdx] - 10;
      const x0R = boxX + meas.offsets[prevIdx] + meas.widths[prevIdx] + 10;
      const x1L = boxX + meas.offsets[activeIdx] - 10;
      const x1R = boxX + meas.offsets[activeIdx] + meas.widths[activeIdx] + 10;
      const sFast = springVal(tHop, { omega: 19, zeta: 0.70 });
      const sSlow = springVal(tHop, { omega: 11, zeta: 0.70 });
      const movingRight = x1L >= x0L;
      const pillL = x0L + (x1L - x0L) * (movingRight ? sSlow : sFast);
      const pillR = x0R + (x1R - x0R) * (movingRight ? sFast : sSlow);
      const pillY = boxY + Math.round(fontSize * 0.08);
      const pillH = Math.round(lineH * 0.88);
      const rad = Math.min(pillH * 0.45, 16);

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.roundRect(pillL, pillY, Math.max(12, pillR - pillL), pillH, rad);
      ctx.fill();

      for (let i = 0; i < n; i++) {
        const isAct = i === activeIdx;
        const pop = (effect === 'karaoke-pill' && isAct) ? (1 + 0.08 * Math.sin(clamp01(tHop * 6) * Math.PI)) : 1;
        const cx = boxX + meas.offsets[i] + meas.widths[i] * 0.5;
        const cy = baseY - fontSize * 0.34;
        ctx.save();
        ctx.translate(cx, cy);
        if (pop !== 1) ctx.scale(pop, pop);
        ctx.fillStyle = isAct ? '#121418' : ink;
        ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw) * (isAct ? 1 : (i < activeIdx ? 0.88 : 0.48)));
        ctx.fillText(tokens[i], -meas.widths[i] * 0.5, fontSize * 0.34);
        ctx.restore();
      }
      ctx.restore();
    }

    _drawSweepText(ctx, p) {
      const { effect, tokens, meas, boxX, baseY, boxW, fontSize, ink, accent, frame, duration, pIn, pOutRaw } = p;
      const sweep = ((frame / Math.max(1, duration)) * 1.8) % 1.4 - 0.2;
      const g = ctx.createLinearGradient(boxX, 0, boxX + Math.max(40, boxW), 0);
      if (effect === 'rainbow-sweep') {
        const s = (frame * 0.025) % 1;
        const cols = ['#E88A6B', '#E8C56B', '#7DC49C', '#68B6E5', '#B78BE5', '#E88A6B'];
        for (let i = 0; i < cols.length; i++) g.addColorStop(clamp01((i / (cols.length - 1) + s) % 1), cols[i]);
      } else {
        // shimmer-sweep：高光掃色帶掠過字面
        g.addColorStop(0, ink);
        g.addColorStop(clamp01(sweep - 0.14), ink);
        g.addColorStop(clamp01(sweep), accent);
        g.addColorStop(clamp01(sweep + 0.14), ink);
        g.addColorStop(1, ink);
      }
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = g;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawLineBoxText(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw } = p;
      const padX = Math.round(fontSize * 0.42), padY = Math.round(fontSize * 0.24);
      const x = boxX - padX, y = boxY - padY, w = boxW + padX * 2, h = lineH + padY * 2;
      const perim = 2 * (w + h);
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(2, Math.round(fontSize * 0.045));
      ctx.setLineDash([perim * pIn, perim]);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawReliefText(ctx, p) {
      const { tokens, meas, boxX, baseY, fontSize, ink, accent, pIn, pOutRaw } = p;
      const depth = Math.max(2, Math.round(fontSize * 0.14 * pIn));
      ctx.save();
      ctx.globalAlpha = clamp01((1 - pOutRaw));
      for (let d = depth; d >= 1; d--) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.22 * (1 - d / (depth + 2)) * (1 - pOutRaw);
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i] + d, baseY + d);
      }
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawRegisterText(ctx, p) {
      const { tokens, meas, boxX, baseY, fontSize, ink, pIn, pOutRaw } = p;
      const off = fontSize * 0.14 * (1 - pIn);
      ctx.save();
      ctx.globalAlpha = clamp01((1 - pOutRaw) * (1 - pIn * 0.85));
      ctx.fillStyle = 'rgba(226, 76, 76, 0.85)';
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i] - off, baseY - off * 0.4);
      ctx.fillStyle = 'rgba(72, 168, 232, 0.85)';
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i] + off, baseY + off * 0.4);
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawStrokeFillText(ctx, p) {
      const { effect, tokens, meas, boxX, baseY, fontSize, ink, accent, pIn, pOutRaw } = p;
      const strokeP = clamp01(pIn * 1.45);
      const fillP = effect === 'draw-text' ? clamp01((pIn - 0.55) / 0.45) : clamp01((pIn - 0.40) / 0.60);
      ctx.save();
      ctx.strokeStyle = effect === 'draw-text' ? accent : ink;
      ctx.lineWidth = Math.max(1.5, fontSize * 0.032);
      ctx.setLineDash([fontSize * 3.5 * strokeP, fontSize * 4.0]);
      ctx.globalAlpha = clamp01((1 - pOutRaw) * (1 - fillP * 0.35));
      for (let i = 0; i < tokens.length; i++) ctx.strokeText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.setLineDash([]);
      if (fillP > 0.01) {
        ctx.globalAlpha = clamp01(fillP * (1 - pOutRaw));
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      }
      ctx.restore();
    }

    _drawEchoStackText(ctx, p) {
      const { tokens, meas, boxX, baseY, fontSize, ink, accent, pIn, pOutRaw } = p;
      ctx.save();
      for (let k = 3; k >= 1; k--) {
        const dy = k * fontSize * 0.28 * (1 - pIn);
        ctx.globalAlpha = clamp01((0.32 / k) * (1 - pIn * 0.7) * (1 - pOutRaw));
        ctx.fillStyle = k === 1 ? accent : ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY + dy);
      }
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawMaskRevealText(ctx, p) {
      const { effect, tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw } = p;
      ctx.save();
      ctx.globalAlpha = clamp01((1 - pOutRaw) * (effect === 'ink-mask-reveal' ? pIn : 1));
      ctx.beginPath();
      if (effect === 'ink-mask-reveal') {
        ctx.rect(boxX - 16, boxY - 12, (boxW + fontSize) * pIn + 32, lineH + 24);
      } else {
        ctx.rect(boxX - 16, boxY - 6, boxW + 32, lineH + 12);
      }
      ctx.clip();
      const dy = effect === 'ink-mask-reveal' ? (1 - pIn) * fontSize * 0.16 : (1 - pIn) * lineH * 0.88;
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY + dy);
      if (effect === 'scan-highlight' && pIn < 0.98) {
        ctx.fillStyle = accent;
        ctx.fillRect(boxX + boxW * pIn, boxY + 4, 3, lineH - 8);
      }
      ctx.restore();
    }

    _drawSharedAxisText(ctx, p) {
      const { effect, tokens, meas, boxX, baseY, boxW, fontSize, ink, pIn, pOutRaw } = p;
      const cx = boxX + boxW * 0.5, cy = baseY - fontSize * 0.34;
      let dx = 0, dy = 0, sc = 1;
      if (effect === 'shared-axis-x') dx = (1 - pIn) * fontSize * 1.4 - pOutRaw * fontSize * 1.4;
      else if (effect === 'shared-axis-y') dy = (1 - pIn) * fontSize * 0.9 - pOutRaw * fontSize * 0.9;
      else sc = (0.82 + 0.18 * pIn) * (1 + 0.16 * pOutRaw);
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.translate(cx + dx, cy + dy);
      ctx.scale(sc, sc);
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], -boxW * 0.5 + meas.offsets[i], fontSize * 0.34);
      ctx.restore();
    }

    _drawReplaceEffect(ctx, p) {
      const { effect, anchor, pIn, pOutRaw, oldText, newText, fontSize, trackingPx, ink, accent } = p;
      const diff = diffCharacters(oldText, newText);
      const mOld = measureTokens(ctx, diff.oldArr, trackingPx);
      const mNew = measureTokens(ctx, diff.newArr, trackingPx);
      const lineH = Math.round(fontSize * 1.32);
      const startXOld = anchor.align === 'center' ? anchor.x - mOld.totalW * 0.5 : (anchor.align === 'right' ? anchor.x - mOld.totalW : anchor.x);
      const startXNew = anchor.align === 'center' ? anchor.x - mNew.totalW * 0.5 : (anchor.align === 'right' ? anchor.x - mNew.totalW : anchor.x);
      let boxY = anchor.y;
      if (anchor.baseline === 'bottom') boxY = anchor.y - lineH;
      else if (anchor.baseline === 'middle') boxY = anchor.y - lineH * 0.5;
      const baseY = boxY + Math.round(fontSize * 0.90);
      const t = easeInOutCubic(pIn);

      ctx.save();
      // 1. 保留共享字：平滑移動到新基線座標
      ctx.fillStyle = ink;
      ctx.globalAlpha = 1 - pOutRaw;
      for (const mv of diff.moves) {
        const x0 = startXOld + mOld.offsets[mv.fromIdx];
        const x1 = startXNew + mNew.offsets[mv.toIdx];
        ctx.fillText(mv.ch, x0 + (x1 - x0) * t, baseY);
      }
      // 2. 移除的舊字：evaporate 上飄 / scale 縮退 / fall-fold 繞底軸折落
      for (const rm of diff.removed) {
        const x = startXOld + mOld.offsets[rm.fromIdx];
        const w = mOld.widths[rm.fromIdx];
        ctx.save();
        ctx.globalAlpha = clamp01((1 - t * 1.25) * (1 - pOutRaw));
        ctx.fillStyle = ink;
        if (effect === 'scale-replace') {
          const s = Math.max(0.05, 1 - t);
          ctx.translate(x + w * 0.5, baseY - fontSize * 0.34);
          ctx.scale(s, s);
          ctx.fillText(rm.ch, -w * 0.5, fontSize * 0.34);
        } else if (effect === 'fall-fold') {
          ctx.translate(x + w * 0.5, baseY);
          ctx.rotate(t * 0.85);
          ctx.fillText(rm.ch, -w * 0.5, t * fontSize * 1.1);
        } else {
          ctx.fillText(rm.ch, x, baseY - t * fontSize * 0.85);
        }
        ctx.restore();
      }
      // 3. 新增的新字
      for (const ad of diff.added) {
        const x = startXNew + mNew.offsets[ad.toIdx];
        const w = mNew.widths[ad.toIdx];
        const nt = clamp01((t - 0.22) / 0.78);
        ctx.save();
        ctx.globalAlpha = clamp01(nt * (1 - pOutRaw));
        ctx.fillStyle = accent;
        if (effect === 'scale-replace') {
          const s = Math.max(0.05, easeOutBack(nt, 1.1));
          ctx.translate(x + w * 0.5, baseY - fontSize * 0.34);
          ctx.scale(s, s);
          ctx.fillText(ad.ch, -w * 0.5, fontSize * 0.34);
        } else {
          ctx.fillText(ad.ch, x, baseY + (1 - nt) * fontSize * 0.72);
        }
        ctx.restore();
      }
      ctx.restore();
      return { x: Math.round(startXNew), y: Math.round(boxY), w: Math.round(mNew.totalW), h: lineH };
    }

    _drawDeleteRetype(ctx, p) {
      const { anchor, frame, duration, pOutRaw, fromText, toText, fontSize, trackingPx, ink, accent } = p;
      const a = Array.from(fromText), b = Array.from(toText);
      // 尋找共同前綴，只刪除差異後綴再重打
      let pref = 0;
      while (pref < a.length && pref < b.length && a[pref] === b[pref]) pref++;
      const delCount = a.length - pref;
      const addCount = b.length - pref;
      const holdA = Math.max(8, Math.round(duration * 0.22));
      const delDur = Math.max(6, Math.round(duration * 0.22));
      const pauseMid = Math.max(4, Math.round(duration * 0.08));
      const addDur = Math.max(8, Math.round(duration * 0.28));

      let shown;
      if (frame < holdA) {
        shown = a;
      } else if (frame < holdA + delDur) {
        const k = Math.floor(clamp01((frame - holdA) / delDur) * (delCount + 0.99));
        shown = a.slice(0, Math.max(pref, a.length - k));
      } else if (frame < holdA + delDur + pauseMid) {
        shown = a.slice(0, pref);
      } else {
        const k = Math.floor(clamp01((frame - holdA - delDur - pauseMid) / addDur) * (addCount + 0.99));
        shown = b.slice(0, Math.min(b.length, pref + k));
      }
      const renderedText = shown.join('');
      const m = measureTokens(ctx, shown, trackingPx);
      const lineH = Math.round(fontSize * 1.32);
      const x = anchor.align === 'center' ? anchor.x - m.totalW * 0.5 : (anchor.align === 'right' ? anchor.x - m.totalW : anchor.x);
      let y = anchor.y;
      if (anchor.baseline === 'bottom') y = anchor.y - lineH;
      else if (anchor.baseline === 'middle') y = anchor.y - lineH * 0.5;
      const baseY = y + Math.round(fontSize * 0.90);

      ctx.save();
      ctx.globalAlpha = 1 - pOutRaw;
      ctx.fillStyle = ink;
      for (let i = 0; i < shown.length; i++) ctx.fillText(shown[i], x + m.offsets[i], baseY);
      if (Math.floor(frame / 7) % 2 === 0 || frame < holdA + delDur + pauseMid + addDur) {
        ctx.fillStyle = accent;
        ctx.fillRect(x + m.totalW + 4, y + fontSize * 0.14, Math.max(3, fontSize * 0.07), fontSize * 0.84);
      }
      ctx.restore();
      return { renderedText, x: Math.round(x), y: Math.round(y), w: Math.round(m.totalW), h: lineH };
    }

    _drawCounterRoll(ctx, p) {
      const { anchor, pIn, pOutRaw, fromVal, toVal, prefix, suffix, decimals, fontSize, ink, accent, trackingPx } = p;
      const val = fromVal + (toVal - fromVal) * easeOutExpo(pIn);
      const numStr = val.toFixed(decimals);
      const renderedText = `${prefix}${numStr}${suffix}`;
      const chars = Array.from(renderedText);
      const m = measureTokens(ctx, chars, trackingPx);
      const lineH = Math.round(fontSize * 1.25);
      const x = anchor.align === 'center' ? anchor.x - m.totalW * 0.5 : (anchor.align === 'right' ? anchor.x - m.totalW : anchor.x);
      let y = anchor.y;
      if (anchor.baseline === 'bottom') y = anchor.y - lineH;
      else if (anchor.baseline === 'middle') y = anchor.y - lineH * 0.5;
      const baseY = y + Math.round(fontSize * 0.90);

      ctx.save();
      ctx.globalAlpha = clamp01((1 - pOutRaw) * Math.min(1, pIn * 3));
      ctx.beginPath();
      ctx.rect(x - 8, y, m.totalW + 16, lineH);
      ctx.clip();
      for (let i = 0; i < chars.length; i++) {
        const isDigit = /\d/.test(chars[i]);
        const frac = (val * Math.pow(10, decimals)) % 1;
        const rollDy = (isDigit && pIn < 0.98) ? (frac - 0.5) * fontSize * 0.18 : 0;
        ctx.fillStyle = isDigit ? accent : ink;
        ctx.fillText(chars[i], x + m.offsets[i], baseY + rollDy);
      }
      ctx.restore();
      return { renderedText, x: Math.round(x), y: Math.round(y), w: Math.round(m.totalW), h: lineH };
    }

    _drawCodeMorph(ctx, p) {
      const { W, H, pIn, pOutRaw, beforeLines, afterLines, fontSize, ink, accent, subColor } = p;
      const t = easeInOutCubic(pIn);
      const pad = Math.round(fontSize * 1.1);
      const boxW = Math.round(W * 0.62);
      const lineH = Math.round(fontSize * 1.55);
      const maxLines = Math.max(beforeLines.length, afterLines.length);
      const boxH = maxLines * lineH + pad * 2;
      const boxX = Math.round((W - boxW) * 0.5);
      const boxY = Math.round((H - boxH) * 0.5);

      ctx.save();
      ctx.globalAlpha = clamp01((1 - pOutRaw) * Math.min(1, pIn * 2.5));
      ctx.fillStyle = 'rgba(13, 17, 24, 0.86)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = `400 ${fontSize}px Consolas, "Cascadia Code", monospace`;
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < maxLines; i++) {
        const bLn = beforeLines[i] || '';
        const aLn = afterLines[i] || '';
        const y = boxY + pad + i * lineH + Math.round(fontSize * 0.9);
        const same = bLn === aLn;
        if (same) {
          ctx.fillStyle = subColor;
          ctx.fillText(aLn, boxX + pad, y);
        } else {
          if (bLn && t < 0.75) {
            ctx.save();
            ctx.globalAlpha *= clamp01(1 - t * 1.45);
            ctx.fillStyle = '#E06C75';
            ctx.fillText(`- ${bLn}`, boxX + pad, y - t * 12);
            ctx.restore();
          }
          if (aLn && t > 0.25) {
            const at = clamp01((t - 0.25) / 0.75);
            ctx.save();
            ctx.globalAlpha *= at;
            ctx.fillStyle = accent;
            ctx.fillText(`+ ${aLn}`, boxX + pad, y + (1 - at) * 14);
            ctx.restore();
          }
        }
      }
      ctx.restore();
      return { x: boxX, y: boxY, w: boxW, h: boxH };
    }

    _drawCanopyPartTitle(ctx, p) {
      const { W, H, pIn, pOutRaw, text, subtext, chapter, fontSize, family, subFamily, ink, subColor, accent } = p;
      const cx = W * 0.5, cy = H * 0.5;
      const ruleW = Math.round(W * 0.22 * pIn);
      const a = clamp01(pIn * (1 - pOutRaw));

      ctx.save();
      ctx.textAlign = 'center';
      ctx.globalAlpha = a;
      // 章節標籤
      const chSize = Math.max(16, Math.round(fontSize * 0.30));
      ctx.font = `500 ${chSize}px "${subFamily}", sans-serif`;
      ctx.fillStyle = accent;
      ctx.fillText(chapter, cx, cy - fontSize * 0.95 + (1 - pIn) * 10);
      // 細長金屬／墨色水平線
      ctx.fillRect(cx - ruleW * 0.5, cy - fontSize * 0.62, ruleW, Math.max(2, Math.round(H * 0.002)));
      // 主章名
      ctx.font = `600 ${Math.round(fontSize * 1.25)}px "${family}", "Noto Serif TC", serif`;
      ctx.fillStyle = ink;
      ctx.fillText(text, cx, cy + fontSize * 0.38 + (1 - pIn) * 18);
      if (subtext) {
        const sSize = Math.max(18, Math.round(fontSize * 0.36));
        ctx.font = `400 ${sSize}px "${subFamily}", "Noto Sans TC", sans-serif`;
        ctx.fillStyle = subColor;
        ctx.globalAlpha = a * 0.82;
        ctx.fillText(subtext, cx, cy + fontSize * 1.05 + (1 - pIn) * 12);
      }
      ctx.restore();
      return { x: Math.round(W * 0.18), y: Math.round(cy - fontSize * 1.2), w: Math.round(W * 0.64), h: Math.round(fontSize * 2.6) };
    }

    // ---- 新增 20 款動效實作（React Bits / Magic UI / Aceternity / Codrops / Cavalry / 電影編輯）----

    _drawBoxReveal(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, ink, accent, pIn, pOutRaw } = p;
      const pad = 12;
      const fullW = boxW + pad * 2;
      ctx.save();
      ctx.globalAlpha = 1 - pOutRaw;
      // 前半拍色塊從左覆蓋，後半拍色塊從右側抽離並顯字
      if (pIn >= 0.45) {
        const rev = clamp01((pIn - 0.45) / 0.55);
        ctx.save();
        ctx.beginPath();
        ctx.rect(boxX - pad, boxY - 4, fullW * rev, lineH + 8);
        ctx.clip();
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
        ctx.restore();
      }
      let bx, bw;
      if (pIn < 0.5) {
        bx = boxX - pad;
        bw = fullW * easeOutCubic(pIn / 0.5);
      } else {
        const t = easeInOutCubic((pIn - 0.5) / 0.5);
        bx = boxX - pad + fullW * t;
        bw = fullW * (1 - t);
      }
      if (bw > 1) {
        ctx.fillStyle = accent;
        ctx.fillRect(bx, boxY - 2, bw, lineH + 4);
      }
      ctx.restore();
    }

    _drawTrueFocus(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, lineH, fontSize, ink, accent, frame, fps, duration, pIn, pOutRaw } = p;
      const n = tokens.length;
      if (n === 0) return;
      const seg = Math.max(12, Math.floor(duration / Math.max(1, n)));
      const activeIdx = Math.min(n - 1, Math.floor(frame / seg));
      const prevIdx = Math.max(0, activeIdx - 1);
      const tHop = (frame - activeIdx * seg) / fps;
      const sp = springVal(tHop, { omega: 18, zeta: 0.72 });

      const x0 = boxX + meas.offsets[prevIdx], w0 = meas.widths[prevIdx];
      const x1 = boxX + meas.offsets[activeIdx], w1 = meas.widths[activeIdx];
      const fx = x0 + (x1 - x0) * sp - 10;
      const fw = w0 + (w1 - w0) * sp + 20;
      const fy = boxY - 4, fh = lineH + 8;
      const corner = Math.max(10, Math.round(fontSize * 0.22));

      ctx.save();
      for (let i = 0; i < n; i++) {
        ctx.save();
        const isFoc = i === activeIdx;
        ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw) * (isFoc ? 1.0 : 0.45));
        if (!isFoc) ctx.filter = 'blur(4px)';
        ctx.fillStyle = ink;
        ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
        ctx.restore();
      }
      // 四角取景括號框
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(2.5, Math.round(fontSize * 0.045));
      const drawCorner = (cx, cy, dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(cx + dx * corner, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + dy * corner);
        ctx.stroke();
      };
      drawCorner(fx, fy, 1, 1);
      drawCorner(fx + fw, fy, -1, 1);
      drawCorner(fx, fy + fh, 1, -1);
      drawCorner(fx + fw, fy + fh, -1, -1);
      ctx.restore();
    }

    _drawKineticRedaction(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw, mode } = p;
      const pad = 10;
      ctx.save();
      ctx.globalAlpha = clamp01(1 - pOutRaw);
      if (mode === 'highlight') {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.36 * (1 - pOutRaw);
        ctx.fillRect(boxX - pad, boxY + fontSize * 0.12, (boxW + pad * 2) * pIn, fontSize * 0.92);
        ctx.globalAlpha = 1 - pOutRaw;
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      } else if (mode === 'strike') {
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
        ctx.strokeStyle = accent;
        ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.08));
        ctx.beginPath();
        ctx.moveTo(boxX - 6, boxY + lineH * 0.48);
        ctx.lineTo(boxX - 6 + (boxW + 12) * pIn, boxY + lineH * 0.44);
        ctx.stroke();
      } else {
        // redact：機密黑條蓋上後自右抽開揭示真相
        ctx.fillStyle = ink;
        for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
        const reveal = clamp01((pIn - 0.35) / 0.65);
        const barX = boxX - pad + (boxW + pad * 2) * reveal;
        const barW = (boxW + pad * 2) * (1 - reveal);
        if (barW > 1) {
          ctx.fillStyle = '#0D1016';
          ctx.fillRect(barX, boxY - 2, barW, lineH + 4);
          ctx.fillStyle = accent;
          ctx.fillRect(barX, boxY - 2, 4, lineH + 4);
        }
      }
      ctx.restore();
    }

    _drawPointerHighlight(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, pIn, pOutRaw } = p;
      const padX = 14, padY = 6;
      const rx = boxX - padX, ry = boxY - padY;
      const rw = (boxW + padX * 2) * pIn, rh = lineH + padY * 2;
      ctx.save();
      ctx.globalAlpha = 1 - pOutRaw;
      // 柔和強調框
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.16 * (1 - pOutRaw);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.globalAlpha = 0.85 * (1 - pOutRaw);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.strokeRect(rx, ry, rw, rh);
      // 繪製文字
      ctx.globalAlpha = 1 - pOutRaw;
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      // 精緻箭頭游標停在拉框右下角
      const px = rx + rw, py = ry + rh;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + 18, py + 7);
      ctx.lineTo(px + 10, py + 11);
      ctx.lineTo(px + 7, py + 19);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    _drawLineShadowHatch(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, family, weight, ink, accent, frame, pIn, pOutRaw } = p;
      const pad = Math.round(fontSize * 0.4);
      const sc = this._getScratch(boxW + pad * 2, lineH + pad * 2);
      if (!sc) return;
      const sctx = sc.ctx;
      sctx.font = `${weight} ${fontSize}px "${family}", "Noto Serif TC", sans-serif`;
      sctx.textBaseline = 'alphabetic';
      sctx.fillStyle = '#ffffff';
      for (let i = 0; i < tokens.length; i++) sctx.fillText(tokens[i], pad + meas.offsets[i], pad + (baseY - boxY));
      // 用 source-in 填入 45° 流動平行斜線陰影
      sctx.globalCompositeOperation = 'source-in';
      sctx.strokeStyle = accent;
      sctx.lineWidth = Math.max(2, fontSize * 0.032);
      const step = Math.max(6, Math.round(fontSize * 0.11));
      const shift = (frame * 1.2) % step;
      for (let x = -sc.h; x < sc.w + sc.h; x += step) {
        sctx.beginPath();
        sctx.moveTo(x + shift, 0);
        sctx.lineTo(x + shift - sc.h, sc.h);
        sctx.stroke();
      }
      sctx.globalCompositeOperation = 'source-over';

      const off = Math.round(fontSize * 0.11 * pIn);
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.drawImage(sc.canvas, boxX - pad + off, boxY - pad + off);
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      ctx.restore();
    }

    _drawCircularStamp(ctx, p) {
      const { W, H, frame, fps, pIn, pOutRaw, text, subtext, fontSize, ink, accent } = p;
      const cx = W * 0.5, cy = H * 0.5;
      const radius = Math.round(Math.min(W, H) * 0.25);
      const chars = Array.from(`${text} · ${text} · `);
      const rot = (frame / fps) * 0.55;
      const rSize = Math.max(18, Math.round(fontSize * 0.42));

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      // 內外細圓印章線
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx, cy, radius + rSize * 0.72, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, radius - rSize * 0.65, 0, Math.PI * 2); ctx.stroke();

      ctx.font = `600 ${rSize}px "SourceHanSerifTC", "Noto Serif TC", sans-serif`;
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < chars.length; i++) {
        const ang = (i / chars.length) * Math.PI * 2 + rot;
        ctx.save();
        ctx.translate(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
        ctx.rotate(ang + Math.PI * 0.5);
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      }
      // 中心印記文字
      ctx.fillStyle = accent;
      ctx.font = `600 ${Math.round(fontSize * 0.56)}px "GenRyuMinTW", "Noto Serif TC", serif`;
      ctx.fillText(Array.from(text).slice(0, 2).join('') || '印', cx, cy);
      ctx.restore();
      const d = (radius + rSize) * 2;
      return { x: Math.round(cx - d * 0.5), y: Math.round(cy - d * 0.5), w: Math.round(d), h: Math.round(d) };
    }

    _drawCurvedMarquee(ctx, p) {
      const { W, H, frame, fps, pIn, pOutRaw, text, fontSize, ink, accent } = p;
      const cy = H * 0.5;
      const amp = H * 0.14;
      const repeated = `${text}   ·   ${text}   ·   ${text}   ·   `;
      const chars = Array.from(repeated);
      const stepX = fontSize * 0.92;
      const loopW = Math.max(W + stepX * 2, chars.length * stepX);
      const scroll = (frame / fps) * 140;

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < chars.length; i++) {
        let x = ((i * stepX - scroll) % loopW + loopW) % loopW - stepX;
        if (x < -fontSize || x > W + fontSize) continue;
        const u = x / W;
        const y = cy + Math.sin(u * Math.PI * 2.0) * amp;
        const dydx = Math.cos(u * Math.PI * 2.0) * amp * (Math.PI * 2.0 / W);
        const ang = Math.atan(dydx);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(ang);
        ctx.fillStyle = chars[i] === '·' ? accent : ink;
        ctx.fillText(chars[i], 0, 0);
        ctx.restore();
      }
      ctx.restore();
      return { x: 0, y: Math.round(cy - amp - fontSize), w: W, h: Math.round((amp + fontSize) * 2) };
    }

    _drawVelocityMarquee(ctx, p) {
      const { W, H, frame, duration, pIn, pOutRaw, text, prevText, fontSize, ink, accent } = p;
      const t = frame / Math.max(1, duration);
      // 鐘形加速曲線（中段衝刺斜切，首尾煞車回正）
      const vel = 0.25 + 1.85 * Math.sin(t * Math.PI);
      const skew = clamp((vel - 0.35) * 0.18, 0, 0.32);
      const bigSize = Math.round(fontSize * 1.15);
      const lineA = `${text}  /  ${text}  /  ${text}  /  `;
      const lineB = `${prevText || text}  ·  ${prevText || text}  ·  `;

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.font = `700 ${bigSize}px "GenSekiGothicTW", "Noto Sans TC", sans-serif`;
      const drawRow = (str, y, dir, color) => {
        const w = Math.max(300, ctx.measureText(str).width);
        const off = ((frame * 11 * vel * dir) % w + w) % w;
        ctx.save();
        ctx.translate(0, y);
        ctx.transform(1, 0, -skew * dir, 1, 0, 0);
        ctx.fillStyle = color;
        for (let x = -w + off; x < W + w; x += w) ctx.fillText(str, x, 0);
        ctx.restore();
      };
      drawRow(lineA, H * 0.44, -1, ink);
      drawRow(lineB, H * 0.62, 1, accent);
      ctx.restore();
      return { x: 0, y: Math.round(H * 0.30), w: W, h: Math.round(H * 0.40) };
    }

    _drawReflowOrReel(ctx, p) {
      const { effect, anchor, frame, fps, duration, pIn, pOutRaw, prefix, words, suffix, fontSize, trackingPx, ink, accent } = p;
      const list = words.filter(Boolean);
      const seg = Math.max(18, Math.floor(duration / Math.max(1, list.length)));
      const idx = Math.min(list.length - 1, Math.floor(frame / seg));
      const prevIdx = Math.max(0, idx - 1);
      const tLocal = (frame - idx * seg) / fps;
      const sp = springVal(tLocal, { omega: 16, zeta: 0.72 });
      const curW = ctx.measureText(list[idx]).width;
      const prevW = ctx.measureText(list[prevIdx]).width;
      const boxInnerW = prevW + (curW - prevW) * sp;
      const prefW = prefix ? ctx.measureText(prefix).width + fontSize * 0.25 : 0;
      const suffW = suffix ? ctx.measureText(suffix).width + fontSize * 0.25 : 0;
      const padX = Math.round(fontSize * 0.35);
      const pillW = boxInnerW + padX * 2;
      const totalW = prefW + pillW + suffW;
      const lineH = Math.round(fontSize * 1.38);

      let x = anchor.x;
      if (anchor.align === 'center') x = anchor.x - totalW * 0.5;
      else if (anchor.align === 'right') x = anchor.x - totalW;
      let y = anchor.y;
      if (anchor.baseline === 'bottom') y = anchor.y - lineH;
      else if (anchor.baseline === 'middle') y = anchor.y - lineH * 0.5;
      const baseY = y + Math.round(fontSize * 0.94);

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = ink;
      if (prefix) ctx.fillText(prefix, x, baseY);

      const pillX = x + prefW;
      if (effect === 'layout-reflow-flip') {
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.22 * pIn * (1 - pOutRaw);
        ctx.beginPath(); ctx.roundRect(pillX, y, pillW, lineH, 12); ctx.fill();
        ctx.globalAlpha = pIn * (1 - pOutRaw);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // 裁切窗內立體垂直翻轉
      ctx.save();
      ctx.beginPath(); ctx.rect(pillX, y, pillW, lineH); ctx.clip();
      const flipP = clamp01(sp);
      if (idx !== prevIdx && flipP < 0.98) {
        ctx.save();
        ctx.globalAlpha = clamp01((1 - flipP) * (1 - pOutRaw));
        ctx.fillStyle = accent;
        ctx.fillText(list[prevIdx], pillX + (pillW - prevW) * 0.5, baseY - flipP * lineH);
        ctx.restore();
      }
      ctx.fillStyle = accent;
      ctx.fillText(list[idx], pillX + (pillW - curW) * 0.5, baseY + (idx === prevIdx ? 0 : (1 - flipP) * lineH));
      ctx.restore();

      if (suffix) {
        ctx.fillStyle = ink;
        ctx.fillText(suffix, pillX + pillW + fontSize * 0.25, baseY);
      }
      ctx.restore();
      return { x: Math.round(x), y: Math.round(y), w: Math.round(totalW), h: lineH };
    }

    _drawGooeyMorph(ctx, p) {
      const { oldText, newText, anchor, boxX, boxY, baseY, boxW, lineH, fontSize, family, weight, ink, pIn, pOutRaw } = p;
      const pad = Math.round(fontSize * 0.65);
      const wMax = Math.max(boxW, ctx.measureText(oldText).width, ctx.measureText(newText).width);
      const sc = this._getScratch(wMax + pad * 2, lineH + pad * 2);
      if (!sc) return;
      const sctx = sc.ctx;
      const t = easeInOutCubic(pIn);
      sctx.font = `${weight} ${fontSize}px "${family}", "Noto Serif TC", sans-serif`;
      sctx.textAlign = 'center';
      sctx.textBaseline = 'alphabetic';
      sctx.fillStyle = ink;

      // 舊字模糊漸隱 + 新字由糊凝聚，再以液態 Alpha 閾值濾波產生水銀／墨滴溶合
      const blurA = Math.min(18, t * 18);
      const blurB = Math.min(18, (1 - t) * 18);
      if (1 - t > 0.02) {
        sctx.save();
        sctx.globalAlpha = Math.pow(1 - t, 0.7);
        if (blurA > 0.3) sctx.filter = `blur(${blurA.toFixed(1)}px)`;
        sctx.fillText(oldText, sc.w * 0.5, pad + (baseY - boxY));
        sctx.restore();
      }
      if (t > 0.02) {
        sctx.save();
        sctx.globalAlpha = Math.pow(t, 0.7);
        if (blurB > 0.3) sctx.filter = `blur(${blurB.toFixed(1)}px)`;
        sctx.fillText(newText, sc.w * 0.5, pad + (baseY - boxY));
        sctx.restore();
      }

      // 高對比 Alpha 閾值（Gooey Threshold）
      const img = sctx.getImageData(0, 0, sc.w, sc.h);
      const d = img.data;
      for (let i = 3; i < d.length; i += 4) {
        const a = d[i];
        d[i] = a > 105 ? Math.min(255, Math.round((a - 105) * 2.6)) : 0;
      }
      sctx.putImageData(img, 0, 0);

      ctx.save();
      ctx.globalAlpha = 1 - pOutRaw;
      const drawX = anchor.align === 'center' ? anchor.x - sc.w * 0.5 : (boxX - pad);
      ctx.drawImage(sc.canvas, drawX, boxY - pad);
      ctx.restore();
    }

    _drawAdvancedMaterialText(ctx, p) {
      const { effect, tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, family, weight, ink, accent, frame, fps, pIn, pOutRaw, seed } = p;
      const pad = Math.round(fontSize * 0.5);
      const sc = this._getScratch(boxW + pad * 2, lineH + pad * 2);
      if (!sc) return;
      const sctx = sc.ctx;
      sctx.font = `${weight} ${fontSize}px "${family}", "Noto Serif TC", sans-serif`;
      sctx.textBaseline = 'alphabetic';
      sctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) sctx.fillText(tokens[i], pad + meas.offsets[i], pad + (baseY - boxY));

      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));

      if (effect === 'hand-drawn-boil') {
        // 拍二（12fps）手繪線條微抖沸騰感
        const stepF = Math.floor((frame / fps) * 12);
        const strip = 4;
        for (let sy = 0; sy < sc.h; sy += strip) {
          const jitter = (hashInt(sy * 13 + stepF * 29, seed) - 0.5) * 3.6;
          ctx.drawImage(sc.canvas, 0, sy, sc.w, strip, boxX - pad + jitter, boxY - pad + sy, sc.w, strip);
        }
      } else if (effect === 'aurora-clip') {
        // 字形遮罩內流動極光／水彩漸層絲帶
        sctx.globalCompositeOperation = 'source-in';
        const shift = (frame * 0.018) % 1;
        const g = sctx.createLinearGradient(0, 0, sc.w, sc.h);
        g.addColorStop(0, ink);
        g.addColorStop(clamp01(0.25 + 0.2 * Math.sin(shift * Math.PI * 2)), accent);
        g.addColorStop(clamp01(0.60 + 0.2 * Math.cos(shift * Math.PI * 2)), '#5AC8E8');
        g.addColorStop(1, ink);
        sctx.fillStyle = g;
        sctx.fillRect(0, 0, sc.w, sc.h);
        sctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(sc.canvas, boxX - pad, boxY - pad);
      } else if (effect === 'ascii-matrix') {
        // ASCII 字元矩陣拼字 → 漸進收斂為實字
        if (pIn < 0.82) {
          const img = sctx.getImageData(0, 0, sc.w, sc.h).data;
          const cell = Math.max(7, Math.round(fontSize * 0.12));
          const ramp = ' .:-+*#%@';
          ctx.font = `600 ${cell}px Consolas, monospace`;
          ctx.fillStyle = accent;
          for (let y = 0; y < sc.h; y += cell) {
            for (let x = 0; x < sc.w; x += cell) {
              const a = img[(y * sc.w + x) * 4 + 3] / 255;
              if (a > 0.22) {
                const idx = Math.min(ramp.length - 1, Math.floor(a * ramp.length));
                ctx.fillText(ramp[idx], boxX - pad + x, boxY - pad + y);
              }
            }
          }
        }
        if (pIn > 0.55) {
          ctx.globalAlpha = clamp01(((pIn - 0.55) / 0.45) * (1 - pOutRaw));
          ctx.drawImage(sc.canvas, boxX - pad, boxY - pad);
        }
      } else {
        // glitch-tear：確定性節拍橫向撕裂＋RGB微分離
        const burst = (frame % 24) < 6 ? 1 : 0.15;
        const bands = 12;
        const bh = Math.max(3, Math.ceil(sc.h / bands));
        for (let b = 0; b < bands; b++) {
          const sy = b * bh;
          const r = hashInt(b * 41 + Math.floor(frame / 2) * 19, seed);
          const dx = r > 0.72 ? (r - 0.85) * fontSize * 1.4 * burst : 0;
          ctx.drawImage(sc.canvas, 0, sy, sc.w, bh, boxX - pad + dx, boxY - pad + sy, sc.w, bh);
        }
        if (burst > 0.5) {
          ctx.globalAlpha = 0.35 * (1 - pOutRaw);
          ctx.fillStyle = '#4FC3E8';
          for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i] + 4, baseY);
          ctx.fillStyle = '#E85A71';
          for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i] - 4, baseY);
        }
      }
      ctx.restore();
    }

    _drawSparklesAccent(ctx, p) {
      const { tokens, meas, boxX, boxY, baseY, boxW, lineH, fontSize, ink, accent, frame, pIn, pOutRaw, seed } = p;
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.fillStyle = ink;
      for (let i = 0; i < tokens.length; i++) ctx.fillText(tokens[i], boxX + meas.offsets[i], baseY);
      // 10 顆確定性閃爍四角星芒
      for (let k = 0; k < 10; k++) {
        const sx = boxX - 18 + hashInt(k * 17 + 1, seed) * (boxW + 36);
        const sy = boxY - 14 + hashInt(k * 23 + 3, seed) * (lineH + 24);
        const phase = (frame * 0.12 + k * 1.3) % (Math.PI * 2);
        const tw = Math.pow(Math.max(0, Math.sin(phase)), 3);
        if (tw < 0.05) continue;
        const r = (4 + hashInt(k * 31, seed) * (fontSize * 0.16)) * tw;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.fillStyle = k % 3 === 0 ? ink : accent;
        ctx.globalAlpha = clamp01(tw * pIn * (1 - pOutRaw));
        ctx.beginPath();
        ctx.moveTo(0, -r); ctx.quadraticCurveTo(0, 0, r, 0);
        ctx.quadraticCurveTo(0, 0, 0, r); ctx.quadraticCurveTo(0, 0, -r, 0);
        ctx.quadraticCurveTo(0, 0, 0, -r);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    _drawVariableOrGravity(ctx, p) {
      const { effect, tokens, meas, boxX, baseY, fontSize, ink, accent, frame, fps, inFrames, pIn, pOutRaw, seed } = p;
      const n = tokens.length;
      for (let i = 0; i < n; i++) {
        const cx = boxX + meas.offsets[i] + meas.widths[i] * 0.5;
        const cy = baseY - fontSize * 0.34;
        ctx.save();
        if (effect === 'variable-breath') {
          const phase = i * 0.55 - (frame / fps) * 4.2;
          const wave = 0.5 + 0.5 * Math.sin(phase);
          const sx = 0.88 + 0.26 * wave;
          const sy = 0.94 + 0.14 * wave;
          ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
          ctx.translate(cx, cy);
          ctx.scale(sx, sy);
          ctx.fillStyle = wave > 0.78 ? accent : ink;
          ctx.fillText(tokens[i], -meas.widths[i] * 0.5, fontSize * 0.34);
          if (wave > 0.6) {
            ctx.strokeStyle = ctx.fillStyle;
            ctx.lineWidth = (wave - 0.6) * fontSize * 0.05;
            ctx.strokeText(tokens[i], -meas.widths[i] * 0.5, fontSize * 0.34);
          }
        } else {
          // gravity-pile：確定性重力掉落＋底線微彈堆疊
          const delay = i * 3;
          const t = Math.max(0, (frame - delay) / fps);
          const dropH = fontSize * 2.8;
          const g = dropH * 14.0;
          const tHit = Math.sqrt((2 * dropH) / g);
          let yOff;
          if (t < tHit) {
            yOff = -dropH + 0.5 * g * t * t;
          } else {
            const tb = t - tHit;
            const bounce = Math.exp(-tb * 7.5) * Math.abs(Math.sin(tb * 14.0)) * fontSize * 0.42;
            yOff = -bounce;
          }
          const tilt = (hashInt(i * 19, seed) - 0.5) * 0.14 * clamp01(t / Math.max(0.05, tHit));
          ctx.globalAlpha = clamp01((frame >= delay ? 1 : 0) * (1 - pOutRaw));
          ctx.translate(cx, cy + yOff);
          ctx.rotate(tilt);
          ctx.fillStyle = ink;
          ctx.fillText(tokens[i], -meas.widths[i] * 0.5, fontSize * 0.34);
        }
        ctx.restore();
      }
    }

    _drawDepthMaskedTitle(ctx, p) {
      const { W, H, frame, duration, pIn, pOutRaw, text, fontSize, family, weight, ink, accent, colorImg, depthImg, depthThreshold } = p;
      const bigSize = Math.round(fontSize * 1.45);
      const cy = H * 0.52 + (1 - pIn) * 32;
      ctx.save();
      ctx.globalAlpha = clamp01(pIn * (1 - pOutRaw));
      ctx.font = `${weight} ${bigSize}px "${family}", "Noto Serif TC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = ink;
      ctx.fillText(text, W * 0.5, cy);

      if (colorImg && depthImg) {
        // 使用真實 ONNX 深度圖提取前景（depth > depthThreshold）疊回大字前方形成真 2.5D 夾心
        const scC = this._getScratch(W, H);
        if (scC) {
          scC.ctx.drawImage(colorImg, 0, 0, W, H);
          const cData = scC.ctx.getImageData(0, 0, W, H);
          const dCv = (typeof document !== 'undefined') ? Object.assign(document.createElement('canvas'), { width: W, height: H }) : new OffscreenCanvas(W, H);
          const dCtx = dCv.getContext('2d');
          dCtx.drawImage(depthImg, 0, 0, W, H);
          const dPx = dCtx.getImageData(0, 0, W, H).data;
          const thresh = Math.round(depthThreshold * 255);
          for (let i = 0; i < cData.data.length; i += 4) {
            if (dPx[i] < thresh) cData.data[i + 3] = 0;
          }
          scC.ctx.putImageData(cData, 0, 0);
          ctx.drawImage(scC.canvas, 0, 0);
        }
      } else {
        // 獨立預覽模式：合成乾淨的前景山脊剪影展示 2.5D 遮擋夾心層次
        const drift = (frame / Math.max(1, duration)) * 28;
        ctx.fillStyle = 'rgba(22, 27, 36, 0.96)';
        ctx.beginPath();
        ctx.moveTo(0, H);
        ctx.lineTo(0, H * 0.66);
        ctx.lineTo(W * 0.28 + drift, H * 0.48);
        ctx.lineTo(W * 0.52 + drift * 0.6, H * 0.62);
        ctx.lineTo(W * 0.76 - drift * 0.5, H * 0.44);
        ctx.lineTo(W, H * 0.60);
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
      return { x: Math.round(W * 0.12), y: Math.round(cy - bigSize * 0.6), w: Math.round(W * 0.76), h: Math.round(bigSize * 1.2) };
    }

    _drawLetterZoomThrough(ctx, p) {
      const { W, H, frame, duration, pIn, text, fontSize, ink, accent } = p;
      const prog = clamp01(frame / Math.max(1, duration));
      // 前半拍停留閱讀，後半拍指數推鏡穿過文字中空轉場
      const zoomT = clamp01((prog - 0.35) / 0.65);
      const scale = 1.0 + Math.pow(zoomT, 3.0) * 28.0;
      const alpha = clamp01(pIn * (1 - clamp01((zoomT - 0.65) / 0.35)));
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5);
      ctx.scale(scale, scale);
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = zoomT > 0.3 ? accent : ink;
      ctx.fillText(text, 0, 0);
      ctx.restore();
      return { x: Math.round(W * 0.2), y: Math.round(H * 0.35), w: Math.round(W * 0.6), h: Math.round(H * 0.3) };
    }
  }

  /** 零 GPU 自檢：驗證 81 款目錄完整性、diffCharacters 配對與確定性 */
  function runSelfCheck() {
    const assert = (cond, msg) => { if (!cond) throw new Error('KineticTextEngine SelfCheck FAIL: ' + msg); };
    assert(CATALOG.length >= 81, `Expected >= 81 text effects, got ${CATALOG.length}`);
    const ids = new Set(CATALOG.map((c) => c.id));
    assert(ids.size === CATALOG.length, 'Duplicate effect ID found in CATALOG');
    const diff = diffCharacters('天亮霧散見山', '見山也見海');
    assert(diff.moves.length === 2 && diff.moves[0].ch === '見' && diff.moves[1].ch === '山', 'HTextView diffCharacters failed');
    const s1 = springVal(0.4, { omega: 16, zeta: 0.7 });
    const s2 = springVal(0.4, { omega: 16, zeta: 0.7 });
    assert(s1 === s2 && s1 > 0.5, 'Deterministic spring failed');
    const d1 = tokenOrderDelay(2, 6, 'shuffle', 2026);
    const d2 = tokenOrderDelay(2, 6, 'shuffle', 2026);
    assert(d1 === d2, 'Shuffle determinism failed');
    return { ok: true, totalEffects: CATALOG.length, families: [...new Set(CATALOG.map((c) => c.family))] };
  }

  const api = {
    CATALOG,
    ALIASES,
    resolveEffectId,
    listEffects,
    getEffectMeta,
    diffCharacters,
    KineticTextEngine,
    runSelfCheck
  };

  root.KineticTextEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
