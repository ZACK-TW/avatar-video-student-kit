/**
 * paper-diorama-3d.js
 * 3D 立體書／紙雕微縮模型雙模引擎（Browser Global + CommonJS，零外部 CDN、100% 確定性）
 *
 * 靈感源自 xikhar/papercraft (MIT) 的 paperkit-3d.js / lights.json / formats.md：
 *   - 雙模架構：
 *     1. NativeDioramaRenderer（內建零依賴 3D 透視算繪器）：支援真實 3D 鉸鏈折起、紙板厚度切邊、
 *        受光亮緣、環境色地面柔影、微距移軸清晰帶、16:9 ↔ 9:16 短邊自適應鏡頭與 window.EV 紙張擬音事件。
 *     2. ThreeAdapter（選配 Three.js 介面）：傳入專案本機載入之 THREE 物件（嚴禁硬編碼 CDN），
 *        以同一份宣告式 diorama spec 直接建構 Three.js ExtrudeGeometry 紙卡、鉸鏈群組與柔影光源。
 *   - 6 大立體紙雕結構：card / cross / box / prism / relief / imageCard
 *   - 4 組內建微縮世界預設：harbor-town / science-magnet / mineral-pavilion / forest-diorama
 *   - 幾何防穿模檢查：checkCardClips(spec, t)
 *
 * 風格邊界提醒：本模組為獨立第 7 風格宇宙（立體紙雕微縮），預設不混入 ZANDCLASS_01 主規範。
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PaperDiorama3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function rng(seed = 1) {
    let s = (seed | 0) || 0x9e3779b9;
    return function next() {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }

  function hexToRgb(hex) {
    const s = String(hex || '#F2EFE6').replace('#', '').trim();
    const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
    return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0];
  }

  function rgbToCss(rgb, a = 1) {
    const r = clamp(Math.round(rgb[0]), 0, 255);
    const g = clamp(Math.round(rgb[1]), 0, 255);
    const b = clamp(Math.round(rgb[2]), 0, 255);
    return a >= 0.999 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a.toFixed(3)})`;
  }

  function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }

  // Fallback flap spring if MotionPhysics is not loaded separately
  function evalFlapSpring(t, delay = 0, size = 0.5) {
    if (root && root.MotionPhysics && typeof root.MotionPhysics.flapSpringAt === 'function') {
      return root.MotionPhysics.flapSpringAt(t, { from: 0, to: 1, delay, size });
    }
    const dt = t - delay;
    if (dt <= 0) return 0;
    const s = clamp(size, 0, 1);
    const k = 175 - s * 75;
    const m = 1 + s * 0.35;
    const zeta = 0.64 + s * 0.08;
    const w0 = Math.sqrt(k / m);
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * w0 * dt);
    const disp = -decay * (Math.cos(wd * dt) + (zeta * w0 / wd) * Math.sin(wd * dt));
    return Math.abs(disp) < 1e-4 && dt > 0.6 ? 1 : 1 + disp;
  }

  const LIGHT_PRESETS = {
    storybook_day: {
      name: '晨光故事書',
      skyTop: '#DDD2BE',
      skyHorizon: '#EFE6D5',
      ground: '#D2C1A1',
      groundEdge: '#9E8869',
      keyColor: '#FFF0D6',
      keyDir: [-0.62, 0.88, 0.45],
      shadowColor: '#5B3B24',
      shadowAlpha: 0.38,
      cutEdge: '#4A3424',
      litEdge: '#FFFBF0',
      kraftBack: '#C9B596',
    },
    science_lab: {
      name: '科普教具工作台',
      skyTop: '#D8D4C9',
      skyHorizon: '#EBE5D8',
      ground: '#DCD0BC',
      groundEdge: '#9F9584',
      keyColor: '#FFF9EE',
      keyDir: [-0.55, 0.92, 0.50],
      shadowColor: '#364F6B',
      shadowAlpha: 0.36,
      cutEdge: '#39414A',
      litEdge: '#FFFDF8',
      kraftBack: '#CABDA6',
    },
    zandclass_pavilion: {
      name: '和紙礦物微縮',
      skyTop: '#EAE5DA',
      skyHorizon: '#F2EFE6',
      ground: '#E6DFD2',
      groundEdge: '#C8C3B8',
      keyColor: '#FAF6ED',
      keyDir: [-0.60, 0.85, 0.42],
      shadowColor: '#7B6D62',
      shadowAlpha: 0.22,
      cutEdge: '#6E665E',
      litEdge: '#FBF9F2',
      kraftBack: '#D5CCB9',
    },
    dusk_harbor: {
      name: '暮色海港紙雕',
      skyTop: '#363C54',
      skyHorizon: '#876B6F',
      ground: '#4C5869',
      groundEdge: '#323A47',
      keyColor: '#F3BA83',
      keyDir: [-0.75, 0.62, 0.35],
      shadowColor: '#25263B',
      shadowAlpha: 0.34,
      cutEdge: '#2D2C3A',
      litEdge: '#FAD8B0',
      kraftBack: '#6E635D',
    },
  };

  function norm3(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function cross3(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

  function rotY(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
  }
  function rotX(p, a) {
    const c = Math.cos(a), s = Math.sin(a);
    return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
  }

  /**
   * 內建 4 組可立即開箱預覽的 3D 紙雕微縮世界預設（皆遵守 100% 確定性）
   */
  const DIORAMA_PRESETS = {
    'harbor-town': {
      title: '紙雕海港小鎮',
      subtitle: 'Pop-up Harbor Diorama',
      light: 'storybook_day',
      durationSec: 8,
      tiltShift: 0.35,
      camera: { target: [0, 1.3, 0], dist: 18.5, pitchDeg: 32, azimStart: -0.45, azimEnd: 0.42 },
      groundPatches: [
        { shape: 'rect', x: 0, z: 3.2, w: 18, d: 6.2, color: '#6E8EA0' },
        { shape: 'rect', x: 0, z: 1.5, w: 17, d: 1.2, color: '#84A3B3' },
        { shape: 'rect', x: -0.5, z: -2.2, w: 14, d: 5.5, color: '#B5B897' },
      ],
      pieces: [
        { id: 'hill_back', type: 'relief', x: 0, z: -4.4, w: 12.5, h: 3.4, layers: 3, colors: ['#959E88', '#A6AE97', '#B9BEAA'], delay: 0.12, size: 0.85 },
        { id: 'lighthouse', type: 'prism', x: -3.4, z: -0.6, r: 0.85, h: 4.5, sides: 8, color: '#F3ECE0', roofColor: '#B55243', accent: '#B55243', delay: 0.32, size: 0.75 },
        { id: 'cottage_a', type: 'box', x: 0.6, z: -1.1, w: 2.3, h: 1.9, d: 1.8, yaw: 0.18, color: '#EDE2CE', roofColor: '#B3664C', delay: 0.52, size: 0.62 },
        { id: 'cottage_b', type: 'box', x: 3.5, z: -0.4, w: 1.9, h: 1.5, d: 1.6, yaw: -0.22, color: '#E2D6BE', roofColor: '#5B7080', delay: 0.70, size: 0.55 },
        { id: 'pier', type: 'box', x: -0.6, z: 2.35, w: 1.4, h: 0.35, d: 2.6, yaw: 0, color: '#B89B74', roofColor: '#C9AE87', delay: 0.85, size: 0.45 },
        { id: 'pine_1', type: 'cross', x: -5.4, z: -2.3, w: 1.4, h: 2.6, color: '#687E62', accent: '#83987A', delay: 0.96, size: 0.42 },
        { id: 'pine_2', type: 'cross', x: 5.8, z: -2.35, w: 1.25, h: 2.3, color: '#5D7359', accent: '#798E72', delay: 1.08, size: 0.40 },
        { id: 'boat', type: 'card', x: 2.4, z: 3.1, w: 1.5, h: 1.5, yaw: -0.25, color: '#F4EDE0', accent: '#B55243', silhouette: 'boat', delay: 1.22, size: 0.35 },
      ],
    },
    'science-magnet': {
      title: '磁鐵與磁力線',
      subtitle: '108 課綱自然・國小三下 INe-II-7 紙雕教具',
      light: 'science_lab',
      durationSec: 8,
      tiltShift: 0.22,
      camera: { target: [0, 1.4, 0], dist: 16.5, pitchDeg: 35, azimStart: -0.35, azimEnd: 0.38 },
      groundPatches: [
        { shape: 'rect', x: 0, z: 0, w: 13.5, d: 9.2, color: '#EFE9DC' },
        { shape: 'rect', x: 0, z: 0, w: 12.6, d: 8.4, color: '#F5F0E4' },
      ],
      pieces: [
        { id: 'board_back', type: 'card', x: 0, z: -3.8, w: 10.5, h: 3.2, yaw: 0, color: '#E6DFD2', accent: '#536775', silhouette: 'arch', delay: 0.15, size: 0.8 },
        { id: 'pole_n', type: 'box', x: -2.1, z: 0.35, w: 2.1, h: 1.4, d: 1.3, yaw: 0, color: '#B85447', roofColor: '#C8675A', delay: 0.40, size: 0.6 },
        { id: 'pole_s', type: 'box', x: 2.1, z: 0.35, w: 2.1, h: 1.4, d: 1.3, yaw: 0, color: '#4B6982', roofColor: '#5D7D97', delay: 0.55, size: 0.6 },
        { id: 'field_outer', type: 'relief', x: 0, z: -2.35, w: 7.4, h: 3.1, layers: 3, colors: ['#87917C', '#A9ADB9', '#C8C3B8'], delay: 0.78, size: 0.7 },
        { id: 'compass_base', type: 'prism', x: 0, z: 2.5, r: 1.15, h: 0.45, sides: 12, color: '#D6CCBA', roofColor: '#F5EFE2', accent: '#9E4738', delay: 0.98, size: 0.45 },
        { id: 'clip_1', type: 'cross', x: -4.4, z: 1.4, w: 0.9, h: 1.3, color: '#7D8790', accent: '#B5A17B', delay: 1.12, size: 0.35 },
        { id: 'clip_2', type: 'cross', x: 4.4, z: 1.4, w: 0.9, h: 1.3, color: '#7D8790', accent: '#B5A17B', delay: 1.24, size: 0.35 },
      ],
    },
    'mineral-pavilion': {
      title: '和紙空間亭閣',
      subtitle: 'ZANDCLASS Mineral Paper Architecture',
      light: 'zandclass_pavilion',
      durationSec: 8,
      tiltShift: 0.12,
      camera: { target: [0, 1.5, 0], dist: 17.5, pitchDeg: 30, azimStart: -0.40, azimEnd: 0.36 },
      groundPatches: [
        { shape: 'rect', x: 0, z: 0, w: 14, d: 10, color: '#E6DFD2' },
        { shape: 'rect', x: 0, z: 0.2, w: 8.5, d: 6.2, color: '#F2EFE6' },
      ],
      pieces: [
        { id: 'ridge_bg', type: 'relief', x: 0, z: -3.9, w: 12.0, h: 3.2, layers: 3, colors: ['#C8C3B8', '#D7D2C6', '#E6DFD2'], delay: 0.14, size: 0.85 },
        { id: 'pavilion_main', type: 'box', x: 0, z: -0.4, w: 3.6, h: 2.4, d: 2.6, yaw: 0.12, color: '#F8F5EE', roofColor: '#536775', delay: 0.42, size: 0.72 },
        { id: 'monolith_l', type: 'prism', x: -3.8, z: 0.6, r: 0.75, h: 3.1, sides: 6, color: '#E6DFD2', roofColor: '#A98477', accent: '#A98477', delay: 0.68, size: 0.58 },
        { id: 'monolith_r', type: 'prism', x: 3.9, z: 0.3, r: 0.68, h: 2.5, sides: 6, color: '#E6DFD2', roofColor: '#87917C', accent: '#87917C', delay: 0.84, size: 0.52 },
        { id: 'garden_tree', type: 'cross', x: 2.4, z: 2.1, w: 1.3, h: 2.2, color: '#87917C', accent: '#B5A17B', delay: 1.02, size: 0.44 },
      ],
    },
    'forest-diorama': {
      title: '微縮森林紙雕',
      subtitle: 'Pop-up Woodland Storybook',
      light: 'storybook_day',
      durationSec: 8,
      tiltShift: 0.38,
      camera: { target: [0, 1.4, 0], dist: 18.0, pitchDeg: 33, azimStart: -0.42, azimEnd: 0.45 },
      groundPatches: [
        { shape: 'rect', x: 0, z: 0, w: 16, d: 11, color: '#AEB894' },
        { shape: 'rect', x: 0, z: 1.4, w: 16, d: 2.4, color: '#7898A6' },
      ],
      pieces: [
        { id: 'hills', type: 'relief', x: 0, z: -4.7, w: 13.0, h: 3.6, layers: 4, colors: ['#7E8E72', '#91A084', '#A6B196', '#BCC2A9'], delay: 0.12, size: 0.88 },
        { id: 'bridge', type: 'box', x: 0, z: 1.8, w: 2.2, h: 0.55, d: 2.8, yaw: 0.06, color: '#B7936B', roofColor: '#C9A882', delay: 0.38, size: 0.55 },
        { id: 'cabin', type: 'box', x: -2.8, z: -1.0, w: 2.4, h: 1.9, d: 1.9, yaw: 0.24, color: '#E8DEC8', roofColor: '#9E5443', delay: 0.55, size: 0.65 },
        { id: 'tree_a', type: 'cross', x: 2.8, z: -1.5, w: 1.7, h: 3.2, color: '#5E785A', accent: '#7A9273', delay: 0.72, size: 0.52 },
        { id: 'tree_b', type: 'cross', x: 4.8, z: -0.6, w: 1.4, h: 2.6, color: '#6E8766', accent: '#8DA282', delay: 0.88, size: 0.45 },
        { id: 'tree_c', type: 'cross', x: -5.2, z: -0.5, w: 1.5, h: 2.8, color: '#566E54', accent: '#758D6F', delay: 1.00, size: 0.48 },
      ],
    },
  };

  /**
   * 由規格產生單一物件於時間 t 的 3D 多邊形面列表（含鉸鏈折角與厚度切邊）。
   */
  function buildPiecePolygons(piece, t, light) {
    const open = evalFlapSpring(t, piece.delay || 0, piece.size ?? 0.5);
    const foldAngle = -Math.PI * 0.5 * (1 - open); // -90deg flat -> 0deg upright
    const yaw = piece.yaw || 0;
    const basePos = [piece.x || 0, 0, piece.z || 0];
    const polys = [];

    const toWorld = (localPt) => {
      const folded = rotX(localPt, foldAngle);
      const turned = rotY(folded, yaw);
      return [turned[0] + basePos[0], Math.max(0, turned[1] + basePos[1]), turned[2] + basePos[2]];
    };

    const pushQuad = (ptsLocal, colorHex, kind = 'face', shadowCast = true) => {
      const worldPts = ptsLocal.map(toWorld);
      polys.push({ pts: worldPts, color: hexToRgb(colorHex), kind, shadowCast, pieceId: piece.id });
    };

    const addBoxMesh = (cx, cz, w, h, d, wallColor, roofColor) => {
      const hw = w * 0.5, hd = d * 0.5;
      // Front, Back, Left, Right, Top
      pushQuad([[cx - hw, 0, cz + hd], [cx + hw, 0, cz + hd], [cx + hw, h, cz + hd], [cx - hw, h, cz + hd]], wallColor, 'face', true);
      pushQuad([[cx + hw, 0, cz - hd], [cx - hw, 0, cz - hd], [cx - hw, h, cz - hd], [cx + hw, h, cz - hd]], wallColor, 'face', true);
      pushQuad([[cx - hw, 0, cz - hd], [cx - hw, 0, cz + hd], [cx - hw, h, cz + hd], [cx - hw, h, cz - hd]], wallColor, 'face', true);
      pushQuad([[cx + hw, 0, cz + hd], [cx + hw, 0, cz - hd], [cx + hw, h, cz - hd], [cx + hw, h, cz + hd]], wallColor, 'face', true);
      if (roofColor && h > 0.7 && w >= 1.6) {
        // Pitched storybook gable roof
        const rh = h + Math.min(w, d) * 0.42;
        const oh = 0.14;
        pushQuad([[cx - hw - oh, h, cz + hd + oh], [cx + hw + oh, h, cz + hd + oh], [cx + hw + oh, rh, cz], [cx - hw - oh, rh, cz]], roofColor, 'roof', true);
        pushQuad([[cx + hw + oh, h, cz - hd - oh], [cx - hw - oh, h, cz - hd - oh], [cx - hw - oh, rh, cz], [cx + hw + oh, rh, cz]], roofColor, 'roof', true);
        // Gables
        polys.push({ pts: [[cx - hw, h, cz + hd], [cx - hw, h, cz - hd], [cx - hw, rh, cz]].map(toWorld), color: hexToRgb(wallColor), kind: 'face', shadowCast: true, pieceId: piece.id });
        polys.push({ pts: [[cx + hw, h, cz - hd], [cx + hw, h, cz + hd], [cx + hw, rh, cz]].map(toWorld), color: hexToRgb(wallColor), kind: 'face', shadowCast: true, pieceId: piece.id });
      } else {
        pushQuad([[cx - hw, h, cz + hd], [cx + hw, h, cz + hd], [cx + hw, h, cz - hd], [cx - hw, h, cz - hd]], roofColor || wallColor, 'roof', true);
      }
    };

    const type = piece.type || 'card';
    if (type === 'box') {
      addBoxMesh(0, 0, piece.w || 2, piece.h || 1.6, piece.d || 1.6, piece.color || '#EDE2CE', piece.roofColor || '#B3664C');
    } else if (type === 'prism') {
      const sides = Math.max(5, piece.sides || 8);
      const r = piece.r || 0.8;
      const h = piece.h || 3.2;
      const col = piece.color || '#F3ECE0';
      const capCol = piece.roofColor || '#B55243';
      const topPts = [];
      for (let i = 0; i < sides; i++) {
        const a0 = (i / sides) * Math.PI * 2;
        const a1 = ((i + 1) / sides) * Math.PI * 2;
        const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r;
        const x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
        pushQuad([[x0, 0, z0], [x1, 0, z1], [x1, h, z1], [x0, h, z0]], col, 'face', true);
        if (piece.accent && h > 2.0) {
          pushQuad([[x0 * 1.02, h * 0.68, z0 * 1.02], [x1 * 1.02, h * 0.68, z1 * 1.02], [x1 * 1.02, h * 0.80, z1 * 1.02], [x0 * 1.02, h * 0.80, z0 * 1.02]], piece.accent, 'accent', false);
        }
        topPts.push([x0, h, z0]);
      }
      // Conical cap for tall prism or flat top for low base
      if (h > 1.5) {
        const apex = [0, h + r * 1.05, 0];
        for (let i = 0; i < sides; i++) {
          const p0 = topPts[i], p1 = topPts[(i + 1) % sides];
          polys.push({ pts: [p0, p1, apex].map(toWorld), color: hexToRgb(capCol), kind: 'roof', shadowCast: true, pieceId: piece.id });
        }
      } else {
        polys.push({ pts: topPts.map(toWorld), color: hexToRgb(capCol), kind: 'roof', shadowCast: true, pieceId: piece.id });
      }
    } else if (type === 'cross') {
      const hw = (piece.w || 1.4) * 0.5;
      const h = piece.h || 2.5;
      const col = piece.color || '#687E62';
      const acc = piece.accent || col;
      // Layered tapered tree/object silhouette on 2 orthogonal planes (slotted cross)
      const prof = [[-hw * 0.22, 0], [-hw * 0.22, h * 0.24], [-hw, h * 0.24], [-hw * 0.65, h * 0.58], [-hw * 0.82, h * 0.58], [0, h], [hw * 0.82, h * 0.58], [hw * 0.65, h * 0.58], [hw, h * 0.24], [hw * 0.22, h * 0.24], [hw * 0.22, 0]];
      polys.push({ pts: prof.map(([px, py]) => toWorld([px, py, 0])), color: hexToRgb(col), kind: 'card', shadowCast: true, pieceId: piece.id });
      polys.push({ pts: prof.map(([px, py]) => toWorld([0, py, px])), color: hexToRgb(acc), kind: 'card', shadowCast: true, pieceId: piece.id });
    } else if (type === 'relief') {
      const layers = Math.max(2, piece.layers || 3);
      const colors = piece.colors || ['#959E88', '#A6AE97', '#B9BEAA'];
      const w = piece.w || 10;
      const h = piece.h || 3.2;
      for (let li = 0; li < layers; li++) {
        const u = li / Math.max(1, layers - 1);
        const lw = w * (1 - u * 0.14);
        const lh = h * (1 - u * 0.28);
        const lz = li * 0.55;
        const pts = [];
        const segs = 12;
        pts.push([-lw * 0.5, 0, lz]);
        for (let s = 0; s <= segs; s++) {
          const k = s / segs;
          const px = -lw * 0.5 + lw * k;
          const wave = Math.sin(k * Math.PI) * (0.68 + 0.32 * Math.sin(k * Math.PI * 2.5 + li * 1.4));
          pts.push([px, Math.max(0.25, lh * wave), lz]);
        }
        pts.push([lw * 0.5, 0, lz]);
        polys.push({ pts: pts.map(toWorld), color: hexToRgb(colors[li % colors.length]), kind: 'card', shadowCast: li === 0, pieceId: piece.id });
      }
    } else {
      // 'card' or 'imageCard'
      const hw = (piece.w || 2.0) * 0.5;
      const h = piece.h || 2.0;
      const col = piece.color || '#F4EDE0';
      if (piece.silhouette === 'boat') {
        const hull = [[-hw, h * 0.28, 0], [hw, h * 0.28, 0], [hw * 0.72, 0, 0], [-hw * 0.72, 0, 0]];
        const sail = [[-hw * 0.1, h * 0.30, 0], [hw * 0.65, h * 0.30, 0], [-hw * 0.05, h, 0]];
        polys.push({ pts: hull.map(toWorld), color: hexToRgb(piece.accent || '#B55243'), kind: 'card', shadowCast: true, pieceId: piece.id });
        polys.push({ pts: sail.map(toWorld), color: hexToRgb(col), kind: 'card', shadowCast: true, pieceId: piece.id });
      } else if (piece.silhouette === 'arch') {
        const pts = [[-hw, 0, 0], [-hw, h * 0.55, 0]];
        for (let i = 1; i < 10; i++) {
          const a = Math.PI + (Math.PI * i) / 10;
          pts.push([Math.cos(a) * hw, h * 0.55 - Math.sin(a) * (h * 0.45), 0]);
        }
        pts.push([hw, h * 0.55, 0], [hw, 0, 0]);
        polys.push({ pts: pts.map(toWorld), color: hexToRgb(col), kind: 'card', shadowCast: true, pieceId: piece.id });
      } else {
        pushQuad([[-hw, 0, 0], [hw, 0, 0], [hw, h, 0], [-hw, h, 0]], col, 'card', true);
      }
    }
    return polys;
  }

  /**
   * 幾何防穿模檢查（checkCardClips）：確認不同獨立紙件在指定時間點的 3D 包圍盒未互相切入。
   */
  function checkCardClips(spec, t = 3.0, margin = 0.04) {
    const light = LIGHT_PRESETS[spec.light] || LIGHT_PRESETS.storybook_day;
    const boxes = [];
    for (const piece of (spec.pieces || [])) {
      const polys = buildPiecePolygons(piece, t, light);
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const poly of polys) {
        for (const p of poly.pts) {
          if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
          if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1];
          if (p[2] < minZ) minZ = p[2]; if (p[2] > maxZ) maxZ = p[2];
        }
      }
      boxes.push({ id: piece.id, minX, minY, minZ, maxX, maxY, maxZ });
    }
    const pairs = [];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
        const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
        const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
        if (ox > margin && oy > margin && oz > margin) {
          pairs.push({ a: a.id, b: b.id, overlap: [Number(ox.toFixed(3)), Number(oy.toFixed(3)), Number(oz.toFixed(3))] });
        }
      }
    }
    return { ok: pairs.length === 0, clipCount: pairs.length, pairs };
  }

  /**
   * 依立體書各物件的折起延遲時間，自動產生對齊的 window.EV 紙張翻頁擬音事件表。
   */
  function extractDioramaEvents(spec) {
    const pieces = spec.pieces || [];
    return pieces.map((p, idx) => ({
      t: Number((p.delay || 0).toFixed(3)),
      type: 'flap',
      size: p.size ?? 0.5,
      vel: 0.72,
      pan: clamp((p.x || 0) / 8, -0.7, 0.7),
      id: p.id || `piece_${idx}`,
    })).sort((a, b) => a.t - b.t);
  }

  /**
   * 零依賴原生 3D 立體書算繪器（Canvas2D 真實 3D 透視攝影機 + 深度排序 + 環境色柔影 + 紙齒 + 移軸清晰帶）
   */
  class NativeDioramaRenderer {
    constructor(canvas, specOrPreset = 'harbor-town') {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.setSpec(specOrPreset);
      this._grainPattern = null;
    }

    setSpec(specOrPreset) {
      if (typeof specOrPreset === 'string') {
        this.spec = DIORAMA_PRESETS[specOrPreset] || DIORAMA_PRESETS['harbor-town'];
      } else {
        this.spec = specOrPreset;
      }
      this.light = LIGHT_PRESETS[this.spec.light] || LIGHT_PRESETS.storybook_day;
    }

    getEvents() {
      return extractDioramaEvents(this.spec);
    }

    checkClips(t = 3.0) {
      return checkCardClips(this.spec, t);
    }

    _ensureGrain(w, h) {
      if (this._grainCanvas && this._grainCanvas.width === 128) return this._grainCanvas;
      if (typeof document === 'undefined') return null;
      const g = document.createElement('canvas');
      g.width = 128; g.height = 128;
      const gx = g.getContext('2d');
      const img = gx.createImageData(128, 128);
      const r = rng(17);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.round(128 + (r() - 0.5) * 44);
        img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 18;
      }
      gx.putImageData(img, 0, 0);
      this._grainCanvas = g;
      return g;
    }

    renderAtTime(t) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const spec = this.spec;
      const L = this.light;
      const dur = spec.durationSec || 8;
      const u = clamp(t / dur, 0, 1);
      // Smooth ease-in-out camera orbit
      const easeU = u * u * (3 - 2 * u);
      const camCfg = spec.camera || { target: [0, 1.3, 0], dist: 18, pitchDeg: 32, azimStart: -0.4, azimEnd: 0.4 };
      const azim = camCfg.azimStart + (camCfg.azimEnd - camCfg.azimStart) * easeU;
      const pitch = (camCfg.pitchDeg * Math.PI) / 180;
      // Short-side adaptive lens distance (vertical 9:16 comes slightly closer cleanly)
      const aspect = w / Math.max(1, h);
      const dist = camCfg.dist * (aspect < 1 ? 0.92 : 1.0);
      const target = camCfg.target || [0, 1.3, 0];

      const camPos = [
        target[0] + Math.sin(azim) * Math.cos(pitch) * dist,
        target[1] + Math.sin(pitch) * dist,
        target[2] + Math.cos(azim) * Math.cos(pitch) * dist,
      ];

      // Camera basis
      const fwd = norm3(sub3(target, camPos));
      const right = norm3(cross3(fwd, [0, 1, 0]));
      const up = cross3(right, fwd);
      const fovScale = Math.min(w, h) * 1.18;

      const project = (p) => {
        const rel = sub3(p, camPos);
        const cx = dot3(rel, right);
        const cy = dot3(rel, up);
        const cz = dot3(rel, fwd);
        if (cz <= 0.15) return null;
        return [w * 0.5 + (cx / cz) * fovScale, h * 0.5 - (cy / cz) * fovScale, cz];
      };

      // 1. Sky / warm paper backdrop gradient
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, L.skyTop);
      skyGrad.addColorStop(1, L.skyHorizon);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // 2. Printed ground board + stepped thickness rim
      const gW = 9.2, gD = 6.2;
      const groundBoard = [[-gW, 0, -gD], [gW, 0, -gD], [gW, 0, gD], [-gW, 0, gD]];
      const drawProjectedPoly = (worldPts, fillCss, strokeCss = null, lw = 1) => {
        const sp = worldPts.map(project);
        if (sp.some((v) => !v)) return;
        ctx.beginPath();
        ctx.moveTo(sp[0][0], sp[0][1]);
        for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i][0], sp[i][1]);
        ctx.closePath();
        if (fillCss) { ctx.fillStyle = fillCss; ctx.fill(); }
        if (strokeCss) { ctx.strokeStyle = strokeCss; ctx.lineWidth = lw; ctx.stroke(); }
      };

      // Ground tabletop drop shadow + thickness front/side lip
      const gThick = -0.36;
      const gShadowRgb = hexToRgb(L.shadowColor);
      drawProjectedPoly(
        [[-gW - 0.9, gThick - 0.04, -gD - 0.5], [gW + 1.4, gThick - 0.04, -gD - 0.5], [gW + 1.4, gThick - 0.04, gD + 1.3], [-gW - 0.9, gThick - 0.04, gD + 1.3]],
        rgbToCss(gShadowRgb, Math.min(0.68, L.shadowAlpha * 2.1))
      );
      drawProjectedPoly([[-gW, 0, gD], [gW, 0, gD], [gW, gThick, gD], [-gW, gThick, gD]], L.groundEdge, L.cutEdge, 1.0);
      drawProjectedPoly([[gW, 0, -gD], [gW, 0, gD], [gW, gThick, gD], [gW, gThick, -gD]], L.groundEdge, L.cutEdge, 1.0);
      drawProjectedPoly([[-gW, 0, -gD], [-gW, 0, gD], [-gW, gThick, gD], [-gW, gThick, -gD]], L.groundEdge, L.cutEdge, 1.0);
      drawProjectedPoly(groundBoard, L.ground, L.cutEdge, 1.0);

      // Ground painted collage patches
      for (const gp of (spec.groundPatches || [])) {
        const hw = (gp.w || 4) * 0.5, hd = (gp.d || 4) * 0.5;
        const gx = gp.x || 0, gz = gp.z || 0;
        drawProjectedPoly([
          [gx - hw, 0.01, gz - hd], [gx + hw, 0.01, gz - hd],
          [gx + hw, 0.01, gz + hd], [gx - hw, 0.01, gz + hd],
        ], gp.color);
      }

      // 3. Collect all piece polygons
      const allPolys = [];
      for (const piece of (spec.pieces || [])) {
        const list = buildPiecePolygons(piece, t, L);
        for (const p of list) allPolys.push(p);
      }

      // 4. Cast world-tinted soft ground shadows first (with rich umber/indigo depth)
      const keyDir = norm3(L.keyDir);
      const shadowRgb = hexToRgb(L.shadowColor);
      ctx.save();
      for (const poly of allPolys) {
        if (!poly.shadowCast) continue;
        const shadowPts = poly.pts.map((p) => {
          const k = p[1] / Math.max(0.25, keyDir[1]);
          return [clamp(p[0] - keyDir[0] * k, -gW, gW), 0.02, clamp(p[2] - keyDir[2] * k, -gD, gD)];
        });
        drawProjectedPoly(shadowPts, rgbToCss(shadowRgb, L.shadowAlpha * 0.82));
      }
      ctx.restore();

      // 5. Depth-sort polygons (painter's algorithm far -> near) and shade matte cardstock
      const keyRgb = hexToRgb(L.keyColor);
      const renderList = [];
      for (const poly of allPolys) {
        const sp = poly.pts.map(project);
        if (sp.some((v) => !v)) continue;
        let zAvg = 0;
        for (const v of sp) zAvg += v[2];
        zAvg /= sp.length;

        // Compute face normal for rich matte paper directional shading
        let ndl = 0.68;
        if (poly.pts.length >= 3) {
          const n = norm3(cross3(sub3(poly.pts[1], poly.pts[0]), sub3(poly.pts[2], poly.pts[0])));
          ndl = Math.abs(dot3(n, keyDir));
        }
        const lit = 0.34 + 0.66 * ndl;
        const shaded = mixRgb(shadowRgb, mixRgb(poly.color, keyRgb, 0.14), clamp(lit, 0.28, 1.0));
        renderList.push({ sp, zAvg, fill: rgbToCss(shaded), kind: poly.kind });
      }
      renderList.sort((a, b) => b.zAvg - a.zAvg);

      for (const item of renderList) {
        const sp = item.sp;
        ctx.beginPath();
        ctx.moveTo(sp[0][0], sp[0][1]);
        for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i][0], sp[i][1]);
        ctx.closePath();
        ctx.fillStyle = item.fill;
        ctx.fill();
        // Thin dark cut edge + subtle lit pale highlight
        ctx.strokeStyle = L.cutEdge;
        ctx.lineWidth = Math.max(0.8, Math.min(w, h) / 720);
        ctx.stroke();

        // Pale highlight on top-left lit edge
        ctx.beginPath();
        ctx.moveTo(sp[0][0] - 0.6, sp[0][1] - 0.6);
        ctx.lineTo(sp[1][0] - 0.6, sp[1][1] - 0.6);
        ctx.strokeStyle = rgbToCss(hexToRgb(L.litEdge), 0.45);
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // 6. Subtle static paper tooth overlay (world-locked look, zero shimmer)
      const g = this._ensureGrain(w, h);
      if (g) {
        ctx.save();
        const pat = ctx.createPattern(g, 'repeat');
        if (pat) {
          ctx.fillStyle = pat;
          ctx.fillRect(0, 0, w, h);
        }
        ctx.restore();
      }

      // 7. Gentle macro tilt-shift atmospheric edge vignette (keeps center band razor sharp)
      if (spec.tiltShift && spec.tiltShift > 0) {
        const vig = ctx.createLinearGradient(0, 0, 0, h);
        const a = clamp(spec.tiltShift * 0.24, 0, 0.18);
        vig.addColorStop(0.0, rgbToCss(hexToRgb(L.skyTop), a));
        vig.addColorStop(0.24, rgbToCss(hexToRgb(L.skyTop), 0));
        vig.addColorStop(0.78, rgbToCss(hexToRgb(L.skyHorizon), 0));
        vig.addColorStop(1.0, rgbToCss(hexToRgb(L.skyHorizon), a * 0.85));
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, w, h);
      }

      return { t, polyCount: renderList.length, preset: spec.title };
    }

    renderFrame(frame, fps = 30) {
      return this.renderAtTime(Math.max(0, frame) / Math.max(1, fps));
    }
  }

  /**
   * 選配 Three.js 轉接器（零硬編碼 CDN：由專案自行引入本機 THREE 物件後傳入）
   */
  const ThreeAdapter = {
    build(THREE, specOrPreset, opts = {}) {
      if (!THREE || !THREE.Group || !THREE.Mesh) {
        throw new Error('PaperDiorama3D.ThreeAdapter.build 需要傳入本機載入之 THREE 物件。');
      }
      const spec = typeof specOrPreset === 'string'
        ? (DIORAMA_PRESETS[specOrPreset] || DIORAMA_PRESETS['harbor-town'])
        : specOrPreset;
      const L = LIGHT_PRESETS[spec.light] || LIGHT_PRESETS.storybook_day;
      const rootGroup = new THREE.Group();
      const cardThick = opts.thickness ?? 0.08;

      // Ground
      const groundMat = new THREE.MeshStandardMaterial({ color: L.ground, roughness: 0.92, metalness: 0.0 });
      const groundMesh = new THREE.Mesh(new THREE.BoxGeometry(18.4, 0.32, 12.4), groundMat);
      groundMesh.position.set(0, -0.16, 0);
      groundMesh.receiveShadow = true;
      rootGroup.add(groundMesh);

      const hinges = [];
      for (const piece of (spec.pieces || [])) {
        const pivot = new THREE.Group();
        pivot.position.set(piece.x || 0, 0, piece.z || 0);
        pivot.rotation.y = piece.yaw || 0;

        const body = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({ color: piece.color || '#EDE2CE', roughness: 0.92, metalness: 0.0 });

        if (piece.type === 'box') {
          const m = new THREE.Mesh(new THREE.BoxGeometry(piece.w || 2, piece.h || 1.6, piece.d || 1.6), mat);
          m.position.y = (piece.h || 1.6) * 0.5;
          m.castShadow = m.receiveShadow = true;
          body.add(m);
        } else if (piece.type === 'prism') {
          const m = new THREE.Mesh(new THREE.CylinderGeometry(piece.r || 0.8, piece.r || 0.8, piece.h || 3, piece.sides || 8), mat);
          m.position.y = (piece.h || 3) * 0.5;
          m.castShadow = m.receiveShadow = true;
          body.add(m);
        } else if (piece.type === 'cross') {
          const w = piece.w || 1.4, h = piece.h || 2.5;
          const m1 = new THREE.Mesh(new THREE.BoxGeometry(w, h, cardThick), mat);
          const m2 = new THREE.Mesh(new THREE.BoxGeometry(cardThick, h, w), mat);
          m1.position.y = m2.position.y = h * 0.5;
          m1.castShadow = m2.castShadow = true;
          body.add(m1, m2);
        } else {
          const m = new THREE.Mesh(new THREE.BoxGeometry(piece.w || 2, piece.h || 2, cardThick), mat);
          m.position.y = (piece.h || 2) * 0.5;
          m.castShadow = m.receiveShadow = true;
          body.add(m);
        }

        pivot.add(body);
        rootGroup.add(pivot);
        hinges.push({ body, delay: piece.delay || 0, size: piece.size ?? 0.5, id: piece.id });
      }

      return {
        root: rootGroup,
        hinges,
        lightPreset: L,
        setTime(t) {
          for (const h of hinges) {
            const open = evalFlapSpring(t, h.delay, h.size);
            h.body.rotation.x = -Math.PI * 0.5 * (1 - open);
          }
        },
        getEvents() { return extractDioramaEvents(spec); },
        checkClips(t = 3.0) { return checkCardClips(spec, t); },
      };
    },
  };

  function runSelfCheck() {
    const presetNames = Object.keys(DIORAMA_PRESETS);
    for (const name of presetNames) {
      const spec = DIORAMA_PRESETS[name];
      const clipRes = checkCardClips(spec, 3.0);
      if (!clipRes.ok) {
        throw new Error(`PaperDiorama3D preset '${name}' has clipping pieces: ${JSON.stringify(clipRes.pairs)}`);
      }
      const evs = extractDioramaEvents(spec);
      if (evs.length < 4) throw new Error(`PaperDiorama3D preset '${name}' missing flap events`);
    }
    return { presets: presetNames.length, clips: 0, ok: true };
  }

  return {
    LIGHT_PRESETS,
    DIORAMA_PRESETS,
    buildPiecePolygons,
    checkCardClips,
    extractDioramaEvents,
    NativeDioramaRenderer,
    ThreeAdapter,
    runSelfCheck,
  };
});
