/**
 * paper-craft-2d.js
 * 零依賴純 Canvas2D 和紙陰陽刻、手繪撕紙毛邊、Logo 輪廓驗證與剪紙疊層柔影引擎（Browser Global + CommonJS）
 *
 * 靈感源自 xikhar/papercraft (MIT) 的 paperkit-2d.js，針對 ZANDCLASS_01 v2.0 規範打造：
 *   - 100% 無 Three.js / 無外部依賴 / 無 Math.random()（完全確定性）
 *   - shape 工具箱：rect / roundedRect / ngon / circle / arch / cloud
 *   - validateOutline(pts)：自動檢測自相交、零長度退化邊、過小面積，確保 Logo 與切卡輪廓不破圖
 *   - roughen(pts, seed, opts)：確定性手繪撕紙毛邊（Deckle Edge）
 *   - drawPaperEmbossCard(ctx, pts, opts)：實現 ZANDCLASS_01 的「柔和紙雕陽刻 / 陰刻 / 剪紙疊層」
 *     （預設對齊 --plane-light #F8F5EE / --plane-mid #E6DFD2 / --plane-dark #C8C3B8 礦物和紙色盤）
 *   - drawLayeredRelief(ctx, layers, opts)：多層紙雕景深疊層與接觸柔影
 *   - paintWashiBackground(ctx, w, h, opts)：零閃爍靜態和紙纖維與紙齒背景
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PaperCraft2D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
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

  function hexToRgb(hex) {
    const s = String(hex || '#F2EFE6').replace('#', '').trim();
    const full = s.length === 3 ? s.split('').map((c) => c + c).join('') : s;
    return [
      parseInt(full.slice(0, 2), 16) || 0,
      parseInt(full.slice(2, 4), 16) || 0,
      parseInt(full.slice(4, 6), 16) || 0,
    ];
  }

  function rgba(hex, alpha = 1) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function bbox(pts) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i];
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  const shape = {
    rect(x, y, w, h) {
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    },
    roundedRect(x, y, w, h, r = 12, segs = 6) {
      const cr = Math.min(r, w * 0.5, h * 0.5);
      const pts = [];
      const corners = [
        [x + w - cr, y + cr, -Math.PI / 2, 0],
        [x + w - cr, y + h - cr, 0, Math.PI / 2],
        [x + cr, y + h - cr, Math.PI / 2, Math.PI],
        [x + cr, y + cr, Math.PI, Math.PI * 1.5],
      ];
      for (const [cx, cy, a0, a1] of corners) {
        for (let i = 0; i <= segs; i++) {
          const a = a0 + ((a1 - a0) * i) / segs;
          pts.push([cx + Math.cos(a) * cr, cy + Math.sin(a) * cr]);
        }
      }
      return pts;
    },
    ngon(cx, cy, radius, sides = 6, rot = -Math.PI / 2) {
      const pts = [];
      for (let i = 0; i < sides; i++) {
        const a = rot + (i / sides) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
      }
      return pts;
    },
    circle(cx, cy, radius, segs = 36) {
      return shape.ngon(cx, cy, radius, segs, 0);
    },
    arch(cx, bottomY, w, h, segs = 20) {
      const hw = w * 0.5;
      const archR = Math.min(hw, h * 0.65);
      const springY = bottomY - h + archR;
      const pts = [[cx - hw, bottomY], [cx - hw, springY]];
      for (let i = 1; i < segs; i++) {
        const a = Math.PI + (Math.PI * i) / segs;
        pts.push([cx + Math.cos(a) * hw, springY + Math.sin(a) * archR]);
      }
      pts.push([cx + hw, springY], [cx + hw, bottomY]);
      return pts;
    },
  };

  function segIntersect(a, b, c, d) {
    const ccw = (p1, p2, p3) => (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0]);
    return (ccw(a, c, d) !== ccw(b, c, d)) && (ccw(a, b, c) !== ccw(a, b, d));
  }

  /**
   * 驗證多邊形切卡／Logo 輪廓是否幾何合法（無自相交、無退化邊、具正面積）。
   */
  function validateOutline(pts) {
    const errors = [];
    if (!Array.isArray(pts) || pts.length < 3) {
      return { ok: false, area: 0, errors: ['頂點數少於 3，無法構成封閉紙片'] };
    }
    let area2 = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if (!Number.isFinite(a[0]) || !Number.isFinite(a[1])) {
        errors.push(`頂點 #${i} 含非有限數值`);
        continue;
      }
      area2 += a[0] * b[1] - b[0] * a[1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-4) errors.push(`邊 #${i} 長度過短 (${len.toExponential(2)})`);
    }
    const area = Math.abs(area2) * 0.5;
    if (area < 1e-2) errors.push(`輪廓面積過小 (${area.toFixed(4)})`);

    // Check non-adjacent segment self-intersections
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        if (i === 0 && j === n - 1) continue;
        const c = pts[j], d = pts[(j + 1) % n];
        if (segIntersect(a, b, c, d)) {
          errors.push(`邊 #${i} 與邊 #${j} 發生自相交`);
          break;
        }
      }
      if (errors.length >= 5) break;
    }

    return {
      ok: errors.length === 0,
      area: Number(area.toFixed(2)),
      winding: area2 >= 0 ? 'cw' : 'ccw',
      errors,
    };
  }

  /**
   * 確定性手繪撕紙毛邊（Deckle Edge），把生硬數位直線轉為有機和紙切口。
   */
  function roughen(pts, seed = 7, opts = {}) {
    const r = rng(seed);
    const amp = opts.amp ?? 1.8;
    const step = Math.max(4, opts.step ?? 14);
    const keepBase = Boolean(opts.keepBase);
    const box = bbox(pts);
    const out = [];
    const n = pts.length;

    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      const nx = -dy / len;
      const ny = dx / len;
      const onBase = keepBase && Math.abs(a[1] - box.maxY) < 1 && Math.abs(b[1] - box.maxY) < 1;
      const segs = Math.max(1, Math.round(len / step));
      for (let s = 0; s < segs; s++) {
        const u = s / segs;
        const px = a[0] + dx * u;
        const py = a[1] + dy * u;
        const jitter = onBase ? 0 : (r() - 0.5) * 2 * amp * Math.sin(u * Math.PI);
        out.push([px + nx * jitter, py + ny * jitter]);
      }
    }
    return out;
  }

  function tracePath(ctx, pts) {
    if (!pts.length) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  /**
   * 繪製靜態確定性和紙底材（長纖維＋微細礦物紙齒，無閃爍）。
   */
  function paintWashiBackground(ctx, width, height, opts = {}) {
    const color = opts.color || '#F2EFE6';
    const seed = opts.seed ?? 7;
    const fibreCount = opts.fibres ?? Math.round((width * height) / 4200);
    const speckCount = opts.specks ?? Math.round((width * height) / 6500);
    const r = rng(seed);

    ctx.save();
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);

    // Subtle paper fibres
    ctx.lineCap = 'round';
    for (let i = 0; i < fibreCount; i++) {
      const x = r() * width;
      const y = r() * height;
      const len = 8 + r() * 26;
      const ang = (r() - 0.5) * 2.4;
      const isLight = r() > 0.45;
      ctx.strokeStyle = isLight ? 'rgba(255,253,247,0.22)' : 'rgba(133,117,107,0.065)';
      ctx.lineWidth = 0.6 + r() * 0.9;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(
        x + Math.cos(ang) * len * 0.5 + (r() - 0.5) * 5,
        y + Math.sin(ang) * len * 0.5 + (r() - 0.5) * 5,
        x + Math.cos(ang) * len,
        y + Math.sin(ang) * len
      );
      ctx.stroke();
    }

    // Fine mineral specks
    for (let i = 0; i < speckCount; i++) {
      const x = r() * width;
      const y = r() * height;
      const rad = 0.5 + r() * 1.1;
      ctx.fillStyle = r() > 0.3 ? 'rgba(154,155,144,0.08)' : 'rgba(133,117,107,0.11)';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 繪製 ZANDCLASS_01 柔和和紙紙雕卡片（支援陽刻 emboss / 陰刻 deboss / 獨立切卡 cutout）。
   * 含：薄紙受光切邊亮線 + 暗面微線 + 柔和環境色接觸投影（絕不使用純黑死影）。
   */
  function drawPaperEmbossCard(ctx, rawPts, opts = {}) {
    const mode = opts.mode || 'emboss'; // 'emboss' | 'deboss' | 'cutout'
    const fill = opts.fill || (mode === 'deboss' ? '#E6DFD2' : '#F8F5EE');
    const lightColor = opts.lightColor || '#FFFDF8';
    const shadowTint = opts.shadowTint || '#85756B'; // 枯茶暖灰柔影，禁純黑
    const cutEdgeColor = opts.cutEdgeColor || '#C8C3B8';
    const elevation = opts.elevation ?? (mode === 'cutout' ? 6 : 3.5);
    const lightDir = opts.lightDir || [-0.65, -0.75]; // 左上主光
    const pts = opts.deckle ? roughen(rawPts, opts.seed ?? 11, { amp: opts.deckleAmp ?? 1.4, step: 14 }) : rawPts;

    const lx = lightDir[0];
    const ly = lightDir[1];

    ctx.save();
    if (mode === 'deboss') {
      // 陰刻凹槽：底面略暗 + 內陰影（左上凹緣暗、右下受光緣亮）
      tracePath(ctx, pts);
      ctx.fillStyle = fill;
      ctx.fill();

      ctx.save();
      tracePath(ctx, pts);
      ctx.clip();
      ctx.shadowColor = rgba(shadowTint, 0.34);
      ctx.shadowBlur = elevation * 2.6;
      ctx.shadowOffsetX = -lx * elevation * 1.1;
      ctx.shadowOffsetY = -ly * elevation * 1.1;
      tracePath(ctx, pts);
      ctx.lineWidth = elevation * 1.4;
      ctx.strokeStyle = rgba(shadowTint, 0.45);
      ctx.stroke();
      ctx.restore();

      // Subtle rim highlight on opposite edge
      ctx.save();
      ctx.translate(-lx * 0.8, -ly * 0.8);
      tracePath(ctx, pts);
      ctx.lineWidth = 1.0;
      ctx.strokeStyle = rgba(lightColor, 0.65);
      ctx.stroke();
      ctx.restore();
    } else {
      // 陽刻／立體切卡：雙層柔影（遠距大擴散 + 近距接觸影）+ 薄紙厚度切邊 + 受光亮緣
      ctx.save();
      ctx.shadowColor = rgba(shadowTint, mode === 'cutout' ? 0.24 : 0.16);
      ctx.shadowBlur = elevation * 3.2;
      ctx.shadowOffsetX = -lx * elevation * 1.6;
      ctx.shadowOffsetY = -ly * elevation * 1.6;
      tracePath(ctx, pts);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();

      // Contact shadow
      ctx.save();
      ctx.shadowColor = rgba(shadowTint, mode === 'cutout' ? 0.30 : 0.18);
      ctx.shadowBlur = elevation * 0.9;
      ctx.shadowOffsetX = -lx * elevation * 0.45;
      ctx.shadowOffsetY = -ly * elevation * 0.45;
      tracePath(ctx, pts);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();

      // Lit pale highlight on light-facing edge
      ctx.save();
      ctx.translate(lx * 0.85, ly * 0.85);
      tracePath(ctx, pts);
      ctx.lineWidth = 1.15;
      ctx.strokeStyle = rgba(lightColor, 0.78);
      ctx.stroke();
      ctx.restore();

      // Thin cut edge line
      tracePath(ctx, pts);
      ctx.lineWidth = 0.9;
      ctx.strokeStyle = rgba(cutEdgeColor, 0.72);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 繪製多層剪紙浮雕（由底層至頂層依序疊加，每層自動拉開柔和層間距與接觸影）。
   */
  function drawLayeredRelief(ctx, layers, opts = {}) {
    const baseElevation = opts.baseElevation ?? 2.5;
    const stepElevation = opts.stepElevation ?? 2.2;
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      drawPaperEmbossCard(ctx, layer.pts, {
        mode: layer.mode || 'cutout',
        fill: layer.fill || '#F8F5EE',
        shadowTint: layer.shadowTint || opts.shadowTint || '#85756B',
        cutEdgeColor: layer.cutEdgeColor || opts.cutEdgeColor || '#C8C3B8',
        elevation: layer.elevation ?? (baseElevation + i * stepElevation),
        lightDir: opts.lightDir || [-0.65, -0.75],
        deckle: layer.deckle ?? opts.deckle ?? false,
        seed: (opts.seed ?? 17) + i * 31,
      });
    }
  }

  function runSelfCheck() {
    const rect = shape.roundedRect(10, 10, 120, 80, 12);
    const vGood = validateOutline(rect);
    const rough = roughen(rect, 7, { amp: 1.5, step: 12 });
    const vRough = validateOutline(rough);
    // Deliberate self-intersecting bowtie
    const vBad = validateOutline([[0, 0], [100, 100], [100, 0], [0, 100]]);
    if (!vGood.ok || !vRough.ok || vBad.ok) {
      throw new Error(`PaperCraft2D outline check failed: good=${vGood.ok}, rough=${vRough.ok}, bad=${vBad.ok}`);
    }
    return { area: vGood.area, roughVerts: rough.length, bowtieRejected: !vBad.ok };
  }

  return {
    rng,
    hexToRgb,
    rgba,
    bbox,
    shape,
    validateOutline,
    roughen,
    tracePath,
    paintWashiBackground,
    drawPaperEmbossCard,
    drawLayeredRelief,
    runSelfCheck,
  };
});
