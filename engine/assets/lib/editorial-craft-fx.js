/**
 * editorial-craft-fx.js
 * programmatic-video-studio 核心視覺引擎 #29（零外部依賴、100% 確定性、支援任意跳幀）
 *
 * 將「美術館級動態平面落版 × Photoshop 等級合成 × 多筆毫書法筆刷 × 真 3D 幾何軌道 × 平面轉場」
 * 封裝為全製程可重用的標準函式庫：
 *   1. BrushFX              — 18 筆毫乾筆書法飛白（drawBrushSlash）、圓相印環（drawEnsoCircle）、手繪墨痕色帶（drawBrushSwath）
 *   2. SpaceFX              — 真 3D 透視投影多面體（icosa / cube）、前後分層 3D 彗星軌道（back / front / all）、視差遮罩插畫（drawArtMasked）
 *   3. PhotoshopFX          — source-in 文字簍空遮罩（drawTextKnockoutArt）、印刷雙重曝光疊影（drawAvatarEcho）、
 *                             multiply 孔版疊印（drawOverprintBlock）、difference 跨縫光學反白（drawDifferenceText）、
 *                             OSHI/FOCUS 裁切眼條與變形錨點框（drawPortraitSlice / drawFocusHandles）
 *   4. EditorialPrimitives  — 建築拱門（archClipPath / drawArch）、印刷網點（drawHalftone）、建築豎條紋（drawStripes）、
 *                             漫畫集中線（drawSpeedLines）、斜向跑馬燈絲帶（drawDiagonalRibbon）、條碼（drawBarcode）、
 *                             直排中文／旋轉展示字（drawVerticalText / drawVerticalRotated）、確定性棉紙微顆粒（createPaperGrainPattern）
 *   5. EditorialTransitions — 6 款時間性平面落版轉場（brush-sweep / manga-slash / block-slam / swiss-blinds / split-curtain / push-up）
 *   6. withCleanContext     — 強制重置 Canvas 狀態並包裹 try/finally，確保跨場景跳幀 100% SHA-256 位元一致
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.EditorialCraftFX = api;
    root.BrushFX = api.BrushFX;
    root.SpaceFX = api.SpaceFX;
    root.PhotoshopFX = api.PhotoshopFX;
    root.EditorialPrimitives = api.EditorialPrimitives;
    root.EditorialTransitions = api.EditorialTransitions;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;

  function hash(n, seed = 2026) {
    let x = ((n | 0) ^ (seed | 0) ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }

  // =========================================================================
  // 0. Canvas State Isolation Helper (guarantees zero cross-scene state leak)
  // =========================================================================
  function withCleanContext(ctx, width, height, drawFn) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.setLineDash([]);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (width > 0 && height > 0) ctx.clearRect(0, 0, width, height);
    try {
      return drawFn(ctx);
    } finally {
      ctx.restore();
    }
  }

  // =========================================================================
  // 1. BrushFX — Multi-Bristle Calligraphic Dry-Brush & Ink Splatter
  // =========================================================================
  const BrushFX = {
    drawBrushSlash(ctx, x1, y1, x2, y2, progress = 1, opts = {}) {
      const p = clamp01(progress);
      if (p <= 0.005) return;
      const color = opts.color || '#D0391B';
      const width = opts.width || 24;
      const bristles = opts.bristles || 16;
      const seed = opts.seed || 77;
      const curveAmp = opts.curveAmp ?? 26;

      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const mx = (x1 + x2) * 0.5 + nx * curveAmp;
      const my = (y1 + y2) * 0.5 + ny * curveAmp;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;

      const steps = 28;
      const maxStep = Math.max(2, Math.floor(steps * p));

      for (let b = 0; b < bristles; b++) {
        const frac = (b / Math.max(1, bristles - 1)) - 0.5;
        const r1 = hash(b * 17 + 1, seed);
        const r2 = hash(b * 31 + 7, seed);
        const bStart = Math.abs(frac) * 0.14 * r1;
        const bEnd = 1.0 - Math.abs(frac) * 0.36 * r2;
        if (p <= bStart) continue;

        ctx.globalAlpha = (opts.alpha ?? 0.92) * (0.42 + 0.58 * (1 - Math.abs(frac) * 1.45));
        ctx.lineWidth = Math.max(1.2, (width / bristles) * (1.4 + r1 * 1.6));
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= maxStep; s++) {
          const t = s / steps;
          if (t < bStart || t > bEnd) continue;
          const mt = 1 - t;
          const bx = mt * mt * x1 + 2 * mt * t * mx + t * t * x2;
          const by = mt * mt * y1 + 2 * mt * t * my + t * t * y2;
          const taper = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.85 + 0.22 * (1 - t);
          const jitter = (hash(b * 101 + s * 13, seed) - 0.5) * 3.5;
          const off = frac * width * taper + jitter;
          const px = bx + nx * off;
          const py = by + ny * off;
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
        if (started) ctx.stroke();
      }

      if (opts.splatter !== false && p > 0.45) {
        const spCount = opts.splatterCount || 9;
        ctx.fillStyle = color;
        for (let i = 0; i < spCount; i++) {
          const st = 0.35 + hash(i * 19, seed + 5) * 0.62;
          if (st > p) continue;
          const mt = 1 - st;
          const bx = mt * mt * x1 + 2 * mt * st * mx + st * st * x2;
          const by = mt * mt * y1 + 2 * mt * st * my + st * st * y2;
          const off = (hash(i * 43, seed + 9) - 0.5) * width * 2.4;
          const rad = Math.max(0.8, 1.5 + hash(i * 59, seed + 13) * 4.2);
          ctx.globalAlpha = 0.55 + hash(i * 71, seed) * 0.4;
          ctx.beginPath();
          ctx.arc(bx + nx * off, by + ny * off, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    },

    drawEnsoCircle(ctx, cx, cy, r, progress = 1, opts = {}) {
      const p = clamp01(progress);
      if (p <= 0.005 || r <= 2) return;
      const color = opts.color || '#D0391B';
      const thickness = opts.width || 22;
      const bristles = opts.bristles || 14;
      const seed = opts.seed || 409;
      const startAng = opts.startAngle ?? -Math.PI * 0.62;
      const totalSweep = opts.sweep ?? Math.PI * 1.88;

      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      const steps = 64;
      const maxS = Math.max(2, Math.floor(steps * p));

      for (let b = 0; b < bristles; b++) {
        const frac = (b / Math.max(1, bristles - 1)) - 0.5;
        const r1 = hash(b * 23, seed);
        const tailCut = 1.0 - Math.abs(frac) * 0.42 * r1;
        ctx.globalAlpha = (opts.alpha ?? 0.88) * (0.38 + 0.62 * (1 - Math.abs(frac) * 1.5));
        ctx.lineWidth = Math.max(1.2, (thickness / bristles) * (1.35 + r1 * 1.5));
        ctx.beginPath();
        let started = false;
        for (let s = 0; s <= maxS; s++) {
          const u = s / steps;
          if (u > tailCut) break;
          const ang = startAng + u * totalSweep;
          const press = 0.38 + 0.62 * Math.sin(Math.pow(u, 0.78) * Math.PI);
          const wobble = Math.sin(ang * 3 + seed) * 4.5 + (hash(b * 97 + s * 7, seed) - 0.5) * 2.5;
          const rr = Math.max(1, r + frac * thickness * press + wobble);
          const px = cx + Math.cos(ang) * rr;
          const py = cy + Math.sin(ang) * rr;
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
        if (started) ctx.stroke();
      }
      ctx.restore();
    },

    drawBrushSwath(ctx, x, y, w, h, progress = 1, opts = {}) {
      const p = clamp01(progress);
      if (p <= 0.01) return;
      const color = opts.color || '#121312';
      const seed = opts.seed || 88;
      const passes = opts.passes || 5;
      for (let i = 0; i < passes; i++) {
        const yy = y + (i + 0.5) * (h / passes);
        const dx1 = (hash(i * 11, seed) - 0.5) * 24;
        const dx2 = (hash(i * 29, seed) - 0.5) * 32;
        this.drawBrushSlash(ctx, x + dx1, yy, x + w + dx2, yy + (hash(i * 17, seed) - 0.5) * 8, p, {
          color,
          width: (h / passes) * 1.48,
          bristles: 8,
          curveAmp: (hash(i * 37, seed) - 0.5) * 10,
          splatter: i === passes - 1,
          splatterCount: 6,
          seed: seed + i * 101,
          alpha: opts.alpha ?? 0.94,
        });
      }
    },
  };

  // =========================================================================
  // 2. SpaceFX — True 3D Perspective Polyhedra, Parametric Orbits & Parallax Art
  // =========================================================================
  const PHI = (1 + Math.sqrt(5)) / 2;
  const ICOSA_VERTS = [
    [-1,  PHI, 0], [ 1,  PHI, 0], [-1, -PHI, 0], [ 1, -PHI, 0],
    [ 0, -1,  PHI], [ 0,  1,  PHI], [ 0, -1, -PHI], [ 0,  1, -PHI],
    [ PHI, 0, -1], [ PHI, 0,  1], [-PHI, 0, -1], [-PHI, 0,  1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  });
  const ICOSA_EDGES = [];
  for (let i = 0; i < ICOSA_VERTS.length; i++) {
    for (let j = i + 1; j < ICOSA_VERTS.length; j++) {
      const d = Math.hypot(
        ICOSA_VERTS[i][0] - ICOSA_VERTS[j][0],
        ICOSA_VERTS[i][1] - ICOSA_VERTS[j][1],
        ICOSA_VERTS[i][2] - ICOSA_VERTS[j][2]
      );
      if (d < 1.15) ICOSA_EDGES.push([i, j]);
    }
  }

  const CUBE_VERTS = [
    [-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],
    [-1,-1, 1],[1,-1, 1],[1,1, 1],[-1,1, 1],
  ];
  const CUBE_EDGES = [
    [0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7],
    [0,6],[1,7],[2,4],[3,5],
  ];

  function rotate3D(v, rx, ry, rz) {
    let [x, y, z] = v;
    const cx = Math.cos(rx), sx = Math.sin(rx);
    let y1 = y * cx - z * sx, z1 = y * sx + z * cx;
    y = y1; z = z1;
    const cy = Math.cos(ry), sy = Math.sin(ry);
    let x1 = x * cy + z * sy, z2 = -x * sy + z * cy;
    x = x1; z = z2;
    const cz = Math.cos(rz), sz = Math.sin(rz);
    let x2 = x * cz - y * sz, y2 = x * sz + y * cz;
    return [x2, y2, z];
  }

  const SpaceFX = {
    draw3DSculpture(ctx, cx, cy, radius, frame, opts = {}) {
      if (radius <= 1) return;
      const kind = opts.kind || 'icosa';
      const verts = kind === 'cube' ? CUBE_VERTS : ICOSA_VERTS;
      const edges = kind === 'cube' ? CUBE_EDGES : ICOSA_EDGES;
      const fps = opts.fps || 30;
      const t = frame / fps;
      const rx = (opts.rx ?? 0.45) + t * (opts.speedX ?? 0.35);
      const ry = (opts.ry ?? 0.20) + t * (opts.speedY ?? 0.52);
      const rz = (opts.rz ?? 0.12) + t * (opts.speedZ ?? 0.18);
      const fov = opts.fov ?? 3.6;
      const stroke = opts.color || '#121312';
      const accent = opts.accent || '#D0391B';

      const proj = verts.map((v) => {
        const r = rotate3D(v, rx, ry, rz);
        const s = fov / (fov - r[2]);
        return { x: cx + r[0] * radius * s, y: cy + r[1] * radius * s, z: r[2], s };
      });

      const sorted = edges.map(([a, b], idx) => ({
        a, b, idx, z: (proj[a].z + proj[b].z) * 0.5,
      })).sort((u, v) => u.z - v.z);

      ctx.save();
      sorted.forEach(({ a, b, idx, z }) => {
        const pa = proj[a], pb = proj[b];
        const depthAlpha = clamp01((z + 1.3) / 2.4);
        const isDiag = kind === 'cube' && idx >= 12;
        ctx.strokeStyle = isDiag ? accent : stroke;
        ctx.globalAlpha = (opts.alpha ?? 0.72) * (0.22 + 0.78 * depthAlpha) * (isDiag ? 0.65 : 1);
        ctx.lineWidth = (isDiag ? 1.2 : 1.8) + depthAlpha * 1.4;
        if (isDiag) ctx.setLineDash([6, 6]); else ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      });
      ctx.setLineDash([]);

      proj.forEach((pt, i) => {
        const depthAlpha = clamp01((pt.z + 1.3) / 2.4);
        ctx.fillStyle = i % 3 === 0 ? accent : stroke;
        ctx.globalAlpha = (opts.alpha ?? 0.85) * (0.3 + 0.7 * depthAlpha);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(1.5, 2.8 + depthAlpha * 3.8), 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    },

    draw3DOrbits(ctx, cx, cy, rx, ry, frame, opts = {}) {
      const count = opts.count || 3;
      const fps = opts.fps || 30;
      const t = frame / fps;
      const lineCol = opts.lineColor || 'rgba(18,19,18,0.28)';
      const cometCol = opts.cometColor || '#D0391B';
      const passFilter = opts.pass || 'all';

      ctx.save();
      for (let k = 0; k < count; k++) {
        const tiltX = (opts.tiltX ?? 0.55) + k * 0.42;
        const tiltY = (opts.tiltY ?? 0.25) - k * 0.35;
        const tiltZ = k * 0.68 + 0.22;
        const rScale = 1.0 + k * 0.16;
        const speed = (k % 2 === 0 ? 1 : -1) * (0.95 + k * 0.32);

        const segs = 90;
        ctx.strokeStyle = lineCol;
        ctx.lineWidth = k === 0 ? 2.2 : 1.4;
        ctx.beginPath();
        let pen = false;
        for (let s = 0; s <= segs; s++) {
          const ang = (s / segs) * Math.PI * 2;
          const p3 = rotate3D([Math.cos(ang) * rScale, Math.sin(ang) * rScale * 0.65, 0], tiltX, tiltY, tiltZ);
          const show = passFilter === 'all' || (passFilter === 'back' && p3[2] < 0) || (passFilter === 'front' && p3[2] >= 0);
          const sc = 3.8 / (3.8 - p3[2]);
          const px = cx + p3[0] * rx * sc;
          const py = cy + p3[1] * ry * sc;
          if (show) {
            if (!pen) { ctx.moveTo(px, py); pen = true; }
            else ctx.lineTo(px, py);
          } else {
            pen = false;
          }
        }
        ctx.stroke();

        const headAng = t * speed + k * 2.1;
        const trailLen = 14;
        for (let tr = trailLen; tr >= 0; tr--) {
          const a = headAng - tr * 0.045 * Math.sign(speed);
          const p3 = rotate3D([Math.cos(a) * rScale, Math.sin(a) * rScale * 0.65, 0], tiltX, tiltY, tiltZ);
          const show = passFilter === 'all' || (passFilter === 'back' && p3[2] < 0) || (passFilter === 'front' && p3[2] >= 0);
          if (!show) continue;
          const sc = 3.8 / (3.8 - p3[2]);
          const px = cx + p3[0] * rx * sc;
          const py = cy + p3[1] * ry * sc;
          const frac = 1 - tr / trailLen;
          ctx.fillStyle = tr === 0 ? '#FAF8F2' : cometCol;
          ctx.globalAlpha = frac * frac * (0.5 + 0.5 * clamp01((p3[2] + 1) / 2));
          ctx.beginPath();
          ctx.arc(px, py, Math.max(1.2, (tr === 0 ? 7.5 : 5.5) * frac * sc), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    },

    drawArtMasked(ctx, img, rect, frame, opts = {}) {
      if (!img || !img.complete || !img.naturalWidth) return;
      const { x, y, w, h } = rect;
      if (w <= 0.5 || h <= 0.5) return;
      const zoom = (opts.zoom ?? 1.06) + Math.sin(frame * 0.012) * 0.025;
      const panX = Math.sin(frame * 0.009) * (opts.panAmp ?? 18);
      const panY = Math.cos(frame * 0.007) * (opts.panAmp ?? 10);

      ctx.save();
      if (opts.clipPathFn) {
        opts.clipPathFn(ctx);
        ctx.clip();
      } else {
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      }

      const imgAR = img.naturalWidth / img.naturalHeight;
      const boxAR = w / h;
      let dw, dh;
      if (imgAR > boxAR) { dh = h * zoom; dw = dh * imgAR; }
      else { dw = w * zoom; dh = dw / imgAR; }
      const dx = x + (w - dw) * 0.5 + panX;
      const dy = y + (h - dh) * 0.5 + panY;

      ctx.globalAlpha = opts.alpha ?? 1.0;
      if (opts.filter) ctx.filter = opts.filter;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.filter = 'none';

      if (opts.glaze) {
        ctx.fillStyle = opts.glaze;
        ctx.fillRect(x, y, w, h);
      }
      ctx.restore();

      if (opts.borderColor) {
        ctx.save();
        ctx.strokeStyle = opts.borderColor;
        ctx.lineWidth = opts.borderWidth ?? 4;
        if (opts.clipPathFn) { opts.clipPathFn(ctx); ctx.stroke(); }
        else ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
    },
  };

  // =========================================================================
  // 3. PhotoshopFX — Knockout Text, Risograph Overprint, Difference & Echoes
  // =========================================================================
  let psScratch = null;
  let psCtx = null;
  let avTintCanvas = null;
  let avTintCtx = null;

  function ensureScratch(w, h) {
    if (typeof document === 'undefined') return null;
    if (!psScratch) {
      psScratch = document.createElement('canvas');
      psCtx = psScratch.getContext('2d');
    }
    if (psScratch.width !== w || psScratch.height !== h) {
      psScratch.width = w;
      psScratch.height = h;
    }
    return psCtx;
  }

  function ensureTint(size = 1024) {
    if (typeof document === 'undefined') return null;
    if (!avTintCanvas) {
      avTintCanvas = document.createElement('canvas');
      avTintCtx = avTintCanvas.getContext('2d');
    }
    if (avTintCanvas.width !== size || avTintCanvas.height !== size) {
      avTintCanvas.width = size;
      avTintCanvas.height = size;
    }
    return avTintCtx;
  }

  const PhotoshopFX = {
    drawTextKnockoutArt(ctx, text, x, y, font, img, frame, opts = {}) {
      const cw = ctx.canvas ? ctx.canvas.width : 1920;
      const ch = ctx.canvas ? ctx.canvas.height : 1080;
      const sc = ensureScratch(cw, ch);
      if (!sc) return;

      sc.clearRect(0, 0, cw, ch);
      sc.save();
      sc.font = font;
      sc.textAlign = opts.align || 'left';
      sc.textBaseline = opts.baseline || 'top';
      sc.fillStyle = '#000000';
      sc.fillText(text, x, y);

      sc.globalCompositeOperation = 'source-in';
      if (img && img.complete && img.naturalWidth) {
        const panX = Math.sin(frame * 0.015) * 40;
        const panY = Math.cos(frame * 0.012) * 20;
        sc.drawImage(img, -60 + panX, -40 + panY, cw + 120, ch + 80);
      } else {
        const g = sc.createLinearGradient(0, y, 0, y + 300);
        g.addColorStop(0, '#D0391B'); g.addColorStop(1, '#121312');
        sc.fillStyle = g; sc.fillRect(0, 0, cw, ch);
      }
      sc.restore();

      if (opts.echoColor) {
        ctx.save();
        ctx.font = font;
        ctx.textAlign = opts.align || 'left';
        ctx.textBaseline = opts.baseline || 'top';
        ctx.fillStyle = opts.echoColor;
        ctx.globalAlpha = opts.echoAlpha ?? 0.35;
        ctx.fillText(text, x + (opts.echoDx ?? 12), y + (opts.echoDy ?? 10));
        ctx.restore();
      }
      ctx.drawImage(psScratch, 0, 0);

      if (opts.strokeColor) {
        ctx.save();
        ctx.font = font;
        ctx.textAlign = opts.align || 'left';
        ctx.textBaseline = opts.baseline || 'top';
        ctx.strokeStyle = opts.strokeColor;
        ctx.lineWidth = opts.strokeWidth ?? 3;
        ctx.strokeText(text, x, y);
        ctx.restore();
      }
    },

    drawAvatarEcho(ctx, srcImageOrCanvas, x, y, size, opts = {}) {
      const tc = ensureTint(1024);
      if (!tc || !srcImageOrCanvas) return;
      const echoes = opts.echoes || [
        { dx: -36, dy: 8, color: '#D0391B', alpha: 0.48, blend: 'multiply' },
        { dx: 30,  dy: -6, color: '#324E44', alpha: 0.28, blend: 'multiply' },
      ];
      echoes.forEach((ec) => {
        tc.clearRect(0, 0, 1024, 1024);
        tc.save();
        tc.drawImage(srcImageOrCanvas, 0, 0, 1024, 1024);
        tc.globalCompositeOperation = 'source-in';
        tc.fillStyle = ec.color;
        tc.fillRect(0, 0, 1024, 1024);
        tc.restore();

        ctx.save();
        ctx.globalCompositeOperation = ec.blend || 'multiply';
        ctx.globalAlpha = ec.alpha ?? 0.42;
        ctx.drawImage(avTintCanvas, x + ec.dx, y + ec.dy, size, size);
        ctx.restore();
      });
    },

    drawOverprintBlock(ctx, x, y, w, h, color, alpha = 0.86, blend = 'multiply') {
      ctx.save();
      ctx.globalCompositeOperation = blend;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    },

    drawDifferenceText(ctx, text, x, y, font, color = '#FAF8F2', opts = {}) {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.font = font;
      ctx.fillStyle = color;
      ctx.textAlign = opts.align || 'center';
      ctx.textBaseline = opts.baseline || 'middle';
      ctx.fillText(text, x, y);
      ctx.restore();
    },

    drawPortraitSlice(ctx, srcCanvas, srcRect, dstRect, opts = {}) {
      if (!srcCanvas) return;
      const { sx, sy, sw, sh } = srcRect;
      const { x, y, w, h } = dstRect;
      ctx.save();
      if (opts.shadowColor) {
        ctx.fillStyle = opts.shadowColor;
        ctx.fillRect(x + 8, y + 8, w, h);
      }
      ctx.fillStyle = opts.bg || '#EFE8CB';
      ctx.fillRect(x, y, w, h);
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      if (opts.filter) ctx.filter = opts.filter;
      ctx.drawImage(srcCanvas, sx, sy, sw, sh, x, y, w, h);
      ctx.filter = 'none';
      ctx.restore();
      ctx.strokeStyle = opts.border || '#121312';
      ctx.lineWidth = opts.borderWidth ?? 4;
      ctx.strokeRect(x, y, w, h);
      if (opts.handles) {
        this.drawFocusHandles(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], opts.handleSize || 16);
      }
      ctx.restore();
    },

    drawFocusHandles(ctx, corners, size = 18, fill = '#FAF8F2', stroke = '#121312') {
      ctx.save();
      const half = size * 0.5;
      corners.forEach(([hx, hy]) => {
        ctx.fillStyle = fill;
        ctx.fillRect(hx - half, hy - half, size, size);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 3;
        ctx.strokeRect(hx - half, hy - half, size, size);
      });
      ctx.restore();
    },
  };

  // =========================================================================
  // 4. EditorialPrimitives — Print Textures, Arches, Ribbons, Barcodes & Type
  // =========================================================================
  const EditorialPrimitives = {
    createPaperGrainPattern(ctx, size = 256, alpha = 11, seed = 133791) {
      if (typeof document === 'undefined') return null;
      const c = document.createElement('canvas');
      c.width = size; c.height = size;
      const g = c.getContext('2d');
      const img = g.createImageData(size, size);
      let s = seed >>> 0;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const v = s >>> 24;
        img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = alpha;
      }
      g.putImageData(img, 0, 0);
      return ctx.createPattern(c, 'repeat');
    },

    drawHalftone(g, x, y, w, h, color, step = 16, r = 3.0) {
      g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = color;
      const rad = Math.max(0.5, r);
      for (let yy = y + step * 0.5; yy < y + h; yy += step) {
        const ro = (Math.floor((yy - y) / step) % 2) * (step * 0.5);
        for (let xx = x + ro; xx < x + w + step; xx += step) {
          g.beginPath(); g.arc(xx, yy, rad, 0, Math.PI * 2); g.fill();
        }
      }
      g.restore();
    },

    drawStripes(g, x, y, w, h, color, step = 14, lineW = 4.5, vertical = true) {
      g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fillStyle = color;
      if (vertical) { for (let xx = x; xx < x + w; xx += step) g.fillRect(xx, y, lineW, h); }
      else { for (let yy = y; yy < y + h; yy += step) g.fillRect(x, yy, w, lineW); }
      g.restore();
    },

    archClipPath(x, y, w, h) {
      const r = Math.max(1, w * 0.5);
      return (g) => {
        g.beginPath();
        g.moveTo(x, y + h); g.lineTo(x, y + r);
        g.arc(x + r, y + r, r, Math.PI, 0, false);
        g.lineTo(x + w, y + h); g.closePath();
      };
    },

    drawArch(g, x, y, w, h, fill, stripeCol = null) {
      g.save(); this.archClipPath(x, y, w, h)(g);
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stripeCol) { g.clip(); this.drawStripes(g, x, y, w, h, stripeCol, 13, 4.5, true); }
      g.restore();
    },

    drawSpeedLines(g, cx, cy, rIn, rOut, count, color, rot = 0) {
      g.save(); g.translate(cx, cy); g.rotate(rot); g.fillStyle = color;
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2;
        const spread = (i % 3 === 0 ? 0.015 : 0.008);
        const ri = rIn + ((i * 37) % 90);
        g.beginPath();
        g.moveTo(Math.cos(a) * ri, Math.sin(a) * ri);
        g.lineTo(Math.cos(a - spread) * rOut, Math.sin(a - spread) * rOut);
        g.lineTo(Math.cos(a + spread) * rOut, Math.sin(a + spread) * rOut);
        g.closePath(); g.fill();
      }
      g.restore();
    },

    drawDiagonalRibbon(g, cx, cy, angleDeg, height, bg, fg, text, scrollPx = 0, fontFamily = '"Impact", "Agency FB", sans-serif') {
      g.save(); g.translate(cx, cy); g.rotate((angleDeg * Math.PI) / 180);
      const span = 2600;
      g.fillStyle = bg; g.fillRect(-span * 0.5, -height * 0.5, span, height);
      g.fillStyle = fg;
      g.fillRect(-span * 0.5, -height * 0.5 + 3, span, 1.5);
      g.fillRect(-span * 0.5, height * 0.5 - 4.5, span, 1.5);
      g.font = `900 ${Math.round(height * 0.54)}px ${fontFamily}`;
      g.fillStyle = fg; g.textAlign = 'left'; g.textBaseline = 'middle';
      const unit = text + '   ✦   ';
      const uw = Math.max(80, g.measureText(unit).width);
      const startX = -span * 0.5 - ((scrollPx % uw) + uw) % uw;
      for (let x = startX; x < span * 0.5; x += uw) g.fillText(unit, x, 2);
      g.restore();
    },

    drawBarcode(g, x, y, w, h, color, seed = 2026) {
      g.save(); g.fillStyle = color; let cx = x; let s = seed >>> 0;
      while (cx < x + w) {
        s = (Math.imul(s, 1103515245) + 12345) >>> 0;
        const bw = 2 + (s % 5), gap = 2 + ((s >>> 8) % 4);
        if (cx + bw <= x + w) g.fillRect(cx, y, bw, h);
        cx += bw + gap;
      }
      g.restore();
    },

    drawVerticalText(g, text, x, y, fontSize, fontFamily, weight, color, tracking = 1.08) {
      g.save(); g.font = `${weight} ${fontSize}px ${fontFamily}`; g.fillStyle = color;
      g.textAlign = 'center'; g.textBaseline = 'top';
      Array.from(text).forEach((ch, i) => g.fillText(ch, x, y + i * fontSize * tracking));
      g.restore();
    },

    drawVerticalRotated(g, text, x, y, fontSize, fontFamily, weight, color, strokeOnly = false, lineW = 3, ccw = true) {
      g.save(); g.translate(x, y); g.rotate(ccw ? -Math.PI * 0.5 : Math.PI * 0.5);
      g.font = `${weight} ${fontSize}px ${fontFamily}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      if (strokeOnly) { g.strokeStyle = color; g.lineWidth = lineW; g.strokeText(text, 0, 0); }
      else { g.fillStyle = color; g.fillText(text, 0, 0); }
      g.restore();
    },
  };

  // =========================================================================
  // 5. EditorialTransitions — 6 Temporal Graphic Design Scene Transitions
  // =========================================================================
  const EditorialTransitions = {
    TYPES: ['brush-sweep', 'manga-slash', 'block-slam', 'swiss-blinds', 'split-curtain', 'push-up'],
    compose(ctx, prevCanvas, currCanvas, progress, type = 'brush-sweep', opts = {}) {
      const W = ctx.canvas.width;
      const H = ctx.canvas.height;
      const p = clamp01(progress);
      const accent = opts.accent || '#D0391B';
      const ink = opts.ink || '#121312';
      const seed = opts.seed || 900;

      ctx.clearRect(0, 0, W, H);
      if (type === 'brush-sweep') {
        const xEdge = lerp(-240, W + 240, p);
        ctx.drawImage(prevCanvas, 0, 0);
        ctx.save();
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(xEdge + 110, 0); ctx.lineTo(xEdge - 110, H); ctx.lineTo(0, H); ctx.closePath();
        ctx.clip(); ctx.drawImage(currCanvas, 0, 0); ctx.restore();
        BrushFX.drawBrushSlash(ctx, xEdge + 110, -40, xEdge - 110, H + 40, 1, { color: accent, width: 58, bristles: 16, curveAmp: 16, seed });
      } else if (type === 'manga-slash') {
        const xEdge = lerp(-420, W + 420, p);
        ctx.drawImage(prevCanvas, 0, 0);
        ctx.save();
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(xEdge + 240, 0); ctx.lineTo(xEdge - 240, H); ctx.lineTo(0, H); ctx.closePath();
        ctx.clip(); ctx.drawImage(currCanvas, 0, 0); ctx.restore();
        ctx.strokeStyle = accent; ctx.lineWidth = 20;
        ctx.beginPath(); ctx.moveTo(xEdge + 240, 0); ctx.lineTo(xEdge - 240, H); ctx.stroke();
      } else if (type === 'block-slam') {
        ctx.drawImage(p < 0.5 ? prevCanvas : currCanvas, 0, 0);
        const bw = Math.sin(p * Math.PI) * W;
        ctx.fillStyle = p < 0.5 ? ink : accent;
        ctx.fillRect((W - bw) * 0.5, 0, bw, H);
      } else if (type === 'swiss-blinds') {
        ctx.drawImage(prevCanvas, 0, 0);
        const blades = opts.blades || 8;
        const bw = W / blades;
        for (let i = 0; i < blades; i++) {
          const bp = clamp01((p * 1.45) - i * 0.06);
          const cw = bw * bp;
          if (cw > 0.5) {
            ctx.save(); ctx.beginPath(); ctx.rect(i * bw, 0, cw, H); ctx.clip(); ctx.drawImage(currCanvas, 0, 0); ctx.restore();
          }
        }
      } else if (type === 'split-curtain') {
        ctx.drawImage(currCanvas, 0, 0);
        const dy = (H * 0.5) * p;
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, Math.max(0, H * 0.5 - dy)); ctx.clip(); ctx.drawImage(prevCanvas, 0, -dy); ctx.restore();
        ctx.save(); ctx.beginPath(); ctx.rect(0, H * 0.5 + dy, W, Math.max(0, H * 0.5 - dy)); ctx.clip(); ctx.drawImage(prevCanvas, 0, dy); ctx.restore();
        ctx.fillStyle = accent;
        ctx.fillRect(0, H * 0.5 - dy - 4, W, 6);
        ctx.fillRect(0, H * 0.5 + dy - 2, W, 6);
      } else {
        const yOff = H * (1 - p);
        ctx.drawImage(prevCanvas, 0, -H * 0.25 * p);
        ctx.drawImage(currCanvas, 0, yOff);
        ctx.fillStyle = ink; ctx.fillRect(0, yOff - 8, W, 10);
      }
    },
  };

  return {
    version: '1.0.0',
    withCleanContext,
    BrushFX,
    SpaceFX,
    PhotoshopFX,
    EditorialPrimitives,
    EditorialTransitions,
  };
});
