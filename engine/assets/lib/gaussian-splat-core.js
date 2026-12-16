/**
 * gaussian-splat-core.js
 * 零依賴 WebGL2 各向異性 3D 高斯潑濺（3D Gaussian Splatting / EWA Splatting）與動態排序核心
 *
 * 綜合融合 antimatter15/splat 與 lucatrevisanii/splat-viewer 的最佳工程實踐，並進一步增強：
 *  1. 32-byte 超緊湊 GPU 紋理封裝（RGBA32UI + packHalf2x16 + 場景動態共變異數縮放係數，VRAM 減半且防 FP16 下溢）
 *  2. 精準 Zwicker EWA 2D 橢圓投影（含 +0.3 低通抗閃爍濾波、退化圓防 NaN 保護、正確 transpose(mat3(uView)) 座標變換）
 *  3. 由遠到近 Premultiplied Alpha Over 混合（原生相容大氣天球、宣紙淺底與 3D 結構線）
 *  4. 零分配同步 16-bit Counting Sort（O(n) 時間、重用緩衝零 GC、100% 確定性位元一致，附視角閾值快取）
 *  5. 完整匯入支援：INRIA 3DGS 二進位 .ply、標準彩色點雲 .ply（Binary & ASCII）、antimatter15 32B .splat（含 COLMAP +Y 反射保正定）
 *  6. 程式化各向異性筆觸轉換（將任意點雲依方向向量轉成水墨皴法筆觸、絲綢流線或表面貼片 Surfel）
 */
(function (root) {
  'use strict';

  const SH_C0 = 0.28209479177387814;
  const DEPTH_BINS = 65536;
  const SPLAT_RECORD_SIZE = 32;
  const TEX_WIDTH = 2048; // 每顆 splat 佔 2 個 RGBA32UI texel → 每列 1024 顆（對齊位元遮罩 0x3ffu）

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clamp01 = (v) => clamp(v, 0, 1);
  const sigmoid = (x) => 1 / (1 + Math.exp(-clamp(x, -30, 30)));

  // ---- IEEE-754 Float32 → Float16 & packHalf2x16 ----
  const _f32 = new Float32Array(1);
  const _u32 = new Uint32Array(_f32.buffer);

  function floatToHalf(val) {
    if (!Number.isFinite(val)) return 0;
    const clamped = clamp(val, -65504, 65504);
    _f32[0] = clamped;
    const x = _u32[0];
    const sign = (x >> 16) & 0x8000;
    let exp = ((x >> 23) & 0xff) - 127 + 15;
    let mant = x & 0x007fffff;

    if (exp <= 0) {
      if (exp < -10) return sign;
      mant = (mant | 0x00800000) >> (1 - exp);
      if (mant & 0x00001000) mant += 0x00002000;
      return sign | (mant >> 13);
    }
    if (exp >= 31) return sign | 0x7bff; // max finite half
    if (mant & 0x00001000) {
      mant += 0x00002000;
      if (mant & 0x00800000) {
        mant = 0;
        exp += 1;
        if (exp >= 31) return sign | 0x7bff;
      }
    }
    return sign | (exp << 10) | (mant >> 13);
  }

  function packHalf2x16(a, b) {
    return (floatToHalf(a) | (floatToHalf(b) << 16)) >>> 0;
  }

  function floatToUint32(val) {
    _f32[0] = val;
    return _u32[0];
  }

  // ---- 3D 共變異數矩陣 Σ = R S Sᵀ Rᵀ（輸出 6 個對稱上三角分量 [s00, s01, s02, s11, s12, s22]）----
  function covarianceFromQuatScale(qw, qx, qy, qz, sx, sy, sz, out, offset = 0) {
    const qn = Math.hypot(qw, qx, qy, qz) || 1;
    const w = qw / qn, x = qx / qn, y = qy / qn, z = qz / qn;

    const r00 = 1 - 2 * (y * y + z * z);
    const r01 = 2 * (x * y - w * z);
    const r02 = 2 * (x * z + w * y);
    const r10 = 2 * (x * y + w * z);
    const r11 = 1 - 2 * (x * x + z * z);
    const r12 = 2 * (y * z - w * x);
    const r20 = 2 * (x * z - w * y);
    const r21 = 2 * (y * z + w * x);
    const r22 = 1 - 2 * (x * x + y * y);

    // M = R * diag(sx, sy, sz)
    const m00 = r00 * sx, m01 = r01 * sy, m02 = r02 * sz;
    const m10 = r10 * sx, m11 = r11 * sy, m12 = r12 * sz;
    const m20 = r20 * sx, m21 = r21 * sy, m22 = r22 * sz;

    const dst = out || new Float32Array(6);
    dst[offset + 0] = m00 * m00 + m01 * m01 + m02 * m02; // s00
    dst[offset + 1] = m00 * m10 + m01 * m11 + m02 * m12; // s01
    dst[offset + 2] = m00 * m20 + m01 * m21 + m02 * m22; // s02
    dst[offset + 3] = m10 * m10 + m11 * m11 + m12 * m12; // s11
    dst[offset + 4] = m10 * m20 + m11 * m21 + m12 * m22; // s12
    dst[offset + 5] = m20 * m20 + m21 * m21 + m22 * m22; // s22
    return dst;
  }

  /** 由單位正交基底 (t, b, n) 建立四元數 (w, x, y, z) */
  function frameToQuat(c0, c1, c2) {
    const m00 = c0[0], m10 = c0[1], m20 = c0[2];
    const m01 = c1[0], m11 = c1[1], m21 = c1[2];
    const m02 = c2[0], m12 = c2[1], m22 = c2[2];
    const tr = m00 + m11 + m22;
    if (tr > 0) {
      const s = Math.sqrt(tr + 1) * 2;
      return [0.25 * s, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s];
    } else if (m00 > m11 && m00 > m22) {
      const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
      return [(m21 - m12) / s, 0.25 * s, (m01 + m10) / s, (m02 + m20) / s];
    } else if (m11 > m22) {
      const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
      return [(m02 - m20) / s, (m01 + m10) / s, 0.25 * s, (m12 + m21) / s];
    } else {
      const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
      return [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, 0.25 * s];
    }
  }

  function norm3(x, y, z) {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }

  function orthoBasisFromNormal(nx, ny, nz) {
    const n = norm3(nx, ny, nz);
    const up = Math.abs(n[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
    const t = norm3(
      up[1] * n[2] - up[2] * n[1],
      up[2] * n[0] - up[0] * n[2],
      up[0] * n[1] - up[1] * n[0]
    );
    const b = [
      n[1] * t[2] - n[2] * t[1],
      n[2] * t[0] - n[0] * t[2],
      n[0] * t[1] - n[1] * t[0]
    ];
    return [t, b, n];
  }

  // ---- 零分配同步 16-bit Counting Sort（由遠到近 Painter's Order，O(n) 100% 確定性）----
  function createSortScratch(count) {
    return {
      count,
      depths: new Float32Array(count),
      bins: new Uint16Array(count),
      counts: new Uint32Array(DEPTH_BINS),
      order: new Uint32Array(count)
    };
  }

  /**
   * 依據相機 View 矩陣對 3D 點進行由遠到近（cam.z 由負極大到負極小）16-bit 計數排序
   * @param {Float32Array} positions length = count * 3
   * @param {number} count
   * @param {Float32Array|number[]} view 欄主序 4x4 View 矩陣
   * @param {object} [scratch] 重用緩衝（免 GC）
   */
  function depthSortOrder(positions, count, view, scratch) {
    const sc = (scratch && scratch.count >= count) ? scratch : createSortScratch(count);
    const { depths, bins, counts, order } = sc;
    counts.fill(0);

    const v2 = view[2], v6 = view[6], v10 = view[10], v14 = view[14];
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const i3 = i * 3;
      const z = v2 * positions[i3] + v6 * positions[i3 + 1] + v10 * positions[i3 + 2] + v14;
      depths[i] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const range = maxZ - minZ;
    const scale = range > 1e-9 ? (DEPTH_BINS - 1) / range : 0;
    for (let i = 0; i < count; i++) {
      const b = ((depths[i] - minZ) * scale) | 0; // 最遠（z 最負）→ bin 0，最先繪製
      bins[i] = b;
      counts[b]++;
    }

    let sum = 0;
    for (let b = 0; b < DEPTH_BINS; b++) {
      const c = counts[b];
      counts[b] = sum;
      sum += c;
    }

    for (let i = 0; i < count; i++) {
      order[counts[bins[i]]++] = i;
    }
    return count === order.length ? order : order.subarray(0, count);
  }

  // ---- 自動正規化外部 3DGS / PLY 場景至攝影棚標準尺度（自動剔除 5% 離群飛點）----
  function normalizeSplatData(data, targetRadius = 2.4) {
    const n = data.count;
    if (n === 0) return data;
    // 取樣最多 8192 點算 5%–95% 分位數，避免 3DGS 遠處飛點拉偏重心與尺度
    const step = Math.max(1, Math.floor(n / 8192));
    const xs = [], ys = [], zs = [];
    for (let i = 0; i < n; i += step) {
      xs.push(data.positions[i * 3]);
      ys.push(data.positions[i * 3 + 1]);
      zs.push(data.positions[i * 3 + 2]);
    }
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);
    const lo = Math.floor(xs.length * 0.05);
    const hi = Math.min(xs.length - 1, Math.floor(xs.length * 0.95));
    const cx = 0.5 * (xs[lo] + xs[hi]);
    const cy = 0.5 * (ys[lo] + ys[hi]);
    const cz = 0.5 * (zs[lo] + zs[hi]);
    const span = Math.max(1e-4, Math.hypot(xs[hi] - xs[lo], ys[hi] - ys[lo], zs[hi] - zs[lo]) * 0.5);
    const scale = targetRadius / span;
    const scale2 = scale * scale;

    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      data.positions[i3] = (data.positions[i3] - cx) * scale;
      data.positions[i3 + 1] = (data.positions[i3 + 1] - cy) * scale;
      data.positions[i3 + 2] = (data.positions[i3 + 2] - cz) * scale;
      const i6 = i * 6;
      data.cov3d[i6 + 0] *= scale2;
      data.cov3d[i6 + 1] *= scale2;
      data.cov3d[i6 + 2] *= scale2;
      data.cov3d[i6 + 3] *= scale2;
      data.cov3d[i6 + 4] *= scale2;
      data.cov3d[i6 + 5] *= scale2;
    }
    data.normalized = { center: [cx, cy, cz], scale };
    return data;
  }

  // ---- .splat 解析器（antimatter15 32-byte 格式，含 COLMAP +Y 反射保正定）----
  function parseSplat(arrayBuffer, { flipY = true, normalize = true } = {}) {
    if (!arrayBuffer || arrayBuffer.byteLength === 0 || arrayBuffer.byteLength % SPLAT_RECORD_SIZE !== 0) {
      throw new Error(`.splat 位元組長度 (${arrayBuffer ? arrayBuffer.byteLength : 0}) 須為 32 的正整數倍`);
    }
    const count = arrayBuffer.byteLength / SPLAT_RECORD_SIZE;
    const view = new DataView(arrayBuffer);
    const u8 = new Uint8Array(arrayBuffer);

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 4);
    const cov3d = new Float32Array(count * 6);

    for (let i = 0; i < count; i++) {
      const base = i * SPLAT_RECORD_SIZE;
      positions[i * 3] = view.getFloat32(base, true);
      positions[i * 3 + 1] = flipY ? -view.getFloat32(base + 4, true) : view.getFloat32(base + 4, true);
      positions[i * 3 + 2] = view.getFloat32(base + 8, true);

      const sx = view.getFloat32(base + 12, true);
      const sy = view.getFloat32(base + 16, true);
      const sz = view.getFloat32(base + 20, true);

      colors[i * 4] = u8[base + 24] / 255;
      colors[i * 4 + 1] = u8[base + 25] / 255;
      colors[i * 4 + 2] = u8[base + 26] / 255;
      colors[i * 4 + 3] = u8[base + 27] / 255;

      const qw = (u8[base + 28] - 128) / 128;
      const qx = (u8[base + 29] - 128) / 128;
      const qy = (u8[base + 30] - 128) / 128;
      const qz = (u8[base + 31] - 128) / 128;

      covarianceFromQuatScale(qw, qx, qy, qz, sx, sy, sz, cov3d, i * 6);
      if (flipY) {
        // 精確 Y 平面反射（僅變號 xy 與 yz 分量，嚴格保持正定性）
        cov3d[i * 6 + 1] = -cov3d[i * 6 + 1];
        cov3d[i * 6 + 4] = -cov3d[i * 6 + 4];
      }
    }

    const res = { count, positions, colors, cov3d, sourceFormat: 'splat' };
    return normalize ? normalizeSplatData(res) : res;
  }

  function writeSplat(records) {
    const buffer = new ArrayBuffer(records.length * SPLAT_RECORD_SIZE);
    const view = new DataView(buffer);
    const u8 = new Uint8Array(buffer);
    for (let i = 0; i < records.length; i++) {
      const s = records[i];
      const base = i * SPLAT_RECORD_SIZE;
      view.setFloat32(base, s.x, true);
      view.setFloat32(base + 4, s.y, true);
      view.setFloat32(base + 8, s.z, true);
      view.setFloat32(base + 12, s.scale[0], true);
      view.setFloat32(base + 16, s.scale[1], true);
      view.setFloat32(base + 20, s.scale[2], true);
      u8[base + 24] = clamp(Math.round(s.rgba[0]), 0, 255);
      u8[base + 25] = clamp(Math.round(s.rgba[1]), 0, 255);
      u8[base + 26] = clamp(Math.round(s.rgba[2]), 0, 255);
      u8[base + 27] = clamp(Math.round(s.rgba[3]), 0, 255);
      const qn = Math.hypot(s.rot[0], s.rot[1], s.rot[2], s.rot[3]) || 1;
      for (let k = 0; k < 4; k++) u8[base + 28 + k] = clamp(Math.round((s.rot[k] / qn) * 128 + 128), 0, 255);
    }
    return buffer;
  }

  // ---- .ply 解析器（同時支援 INRIA 3DGS Binary .ply 與一般彩色點雲 Binary / ASCII .ply）----
  const PLY_TYPE_SIZE = {
    char: 1, int8: 1, uchar: 1, uint8: 1,
    short: 2, int16: 2, ushort: 2, uint16: 2,
    int: 4, int32: 4, uint: 4, uint32: 4,
    float: 4, float32: 4, double: 8, float64: 8
  };

  function findHeaderEnd(bytes) {
    const marker = 'end_header';
    const maxScan = Math.min(bytes.length, 65536);
    for (let i = 0; i + marker.length < maxScan; i++) {
      let ok = true;
      for (let j = 0; j < marker.length; j++) {
        if (bytes[i + j] !== marker.charCodeAt(j)) { ok = false; break; }
      }
      if (ok) {
        let p = i + marker.length;
        if (bytes[p] === 13) p++; // \r
        if (bytes[p] === 10) p++; // \n
        return p;
      }
    }
    return -1;
  }

  function parsePLY(arrayBuffer, { flipY = 'auto', normalize = true } = {}) {
    const bytes = new Uint8Array(arrayBuffer);
    const headerEnd = findHeaderEnd(bytes);
    if (headerEnd < 0) throw new Error('PLY 標頭損毀：找不到 end_header');

    const headerStr = new TextDecoder('ascii').decode(bytes.subarray(0, headerEnd));
    const lines = headerStr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const isAscii = lines.some((l) => l.startsWith('format ascii'));
    const isBinaryLE = lines.some((l) => l.startsWith('format binary_little_endian'));
    if (!isAscii && !isBinaryLE) {
      throw new Error('僅支援 binary_little_endian 或 ascii 格式之 .ply 檔案');
    }

    let count = 0;
    let inVertex = false;
    let stride = 0;
    const props = [];
    for (const line of lines) {
      if (line.startsWith('element ')) {
        const [, name, n] = line.split(/\s+/);
        inVertex = name === 'vertex';
        if (inVertex) count = parseInt(n, 10);
      } else if (line.startsWith('property ') && inVertex) {
        const parts = line.split(/\s+/);
        if (parts[1] === 'list') continue;
        const type = parts[1], name = parts[2];
        const size = PLY_TYPE_SIZE[type];
        if (size === undefined) throw new Error(`未知的 PLY 屬性型別：${type}`);
        props.push({ name, type, offset: stride, colIdx: props.length });
        stride += size;
      }
    }
    if (count <= 0) throw new Error('PLY 檔案沒有頂點資料');

    const findProp = (...names) => props.find((p) => names.includes(p.name));
    const px = findProp('x'), py = findProp('y'), pz = findProp('z');
    if (!px || !py || !pz) throw new Error('PLY 檔案缺少 x / y / z 座標欄位');

    const fdc0 = findProp('f_dc_0'), fdc1 = findProp('f_dc_1'), fdc2 = findProp('f_dc_2');
    const redP = findProp('red', 'r'), grnP = findProp('green', 'g'), bluP = findProp('blue', 'b');
    const opP = findProp('opacity', 'alpha');
    const sc0 = findProp('scale_0'), sc1 = findProp('scale_1'), sc2 = findProp('scale_2');
    const r0 = findProp('rot_0'), r1 = findProp('rot_1'), r2 = findProp('rot_2'), r3 = findProp('rot_3');
    const nxP = findProp('nx'), nyP = findProp('ny'), nzP = findProp('nz');

    const is3DGS = Boolean(sc0 && sc1 && sc2 && r0 && r1 && r2 && r3);
    const doFlipY = flipY === 'auto' ? is3DGS : Boolean(flipY);

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 4);
    const cov3d = new Float32Array(count * 6);

    const readBin = (view, p, base) => {
      const at = base + p.offset;
      switch (p.type) {
        case 'float': case 'float32': return view.getFloat32(at, true);
        case 'double': case 'float64': return view.getFloat64(at, true);
        case 'uchar': case 'uint8': return view.getUint8(at);
        case 'char': case 'int8': return view.getInt8(at);
        case 'ushort': case 'uint16': return view.getUint16(at, true);
        case 'short': case 'int16': return view.getInt16(at, true);
        case 'uint': case 'uint32': return view.getUint32(at, true);
        default: return view.getInt32(at, true);
      }
    };

    const asciiLines = isAscii
      ? new TextDecoder('utf-8').decode(bytes.subarray(headerEnd)).split(/\r?\n/)
      : null;
    const binView = isAscii ? null : new DataView(arrayBuffer, headerEnd);

    let linePtr = 0;
    for (let i = 0; i < count; i++) {
      let cols = null;
      const base = i * stride;
      if (isAscii) {
        while (linePtr < asciiLines.length && !asciiLines[linePtr].trim()) linePtr++;
        if (linePtr >= asciiLines.length) break;
        cols = asciiLines[linePtr++].trim().split(/\s+/).map(Number);
      }
      const getVal = (p) => (isAscii ? cols[p.colIdx] : readBin(binView, p, base));

      const x = getVal(px);
      const y = getVal(py);
      const z = getVal(pz);
      positions[i * 3] = x;
      positions[i * 3 + 1] = doFlipY ? -y : y;
      positions[i * 3 + 2] = z;

      if (fdc0 && fdc1 && fdc2) {
        colors[i * 4] = clamp01(0.5 + SH_C0 * getVal(fdc0));
        colors[i * 4 + 1] = clamp01(0.5 + SH_C0 * getVal(fdc1));
        colors[i * 4 + 2] = clamp01(0.5 + SH_C0 * getVal(fdc2));
      } else if (redP && grnP && bluP) {
        const div = (redP.type === 'uchar' || redP.type === 'uint8') ? 255 : 1;
        colors[i * 4] = clamp01(getVal(redP) / div);
        colors[i * 4 + 1] = clamp01(getVal(grnP) / div);
        colors[i * 4 + 2] = clamp01(getVal(bluP) / div);
      } else {
        colors[i * 4] = 0.82;
        colors[i * 4 + 1] = 0.86;
        colors[i * 4 + 2] = 0.90;
      }
      colors[i * 4 + 3] = opP
        ? (is3DGS ? sigmoid(getVal(opP)) : clamp01(getVal(opP) / ((opP.type === 'uchar' || opP.type === 'uint8') ? 255 : 1)))
        : 0.92;

      if (is3DGS) {
        const sx = Math.exp(clamp(getVal(sc0), -12, 6));
        const sy = Math.exp(clamp(getVal(sc1), -12, 6));
        const sz = Math.exp(clamp(getVal(sc2), -12, 6));
        covarianceFromQuatScale(getVal(r0), getVal(r1), getVal(r2), getVal(r3), sx, sy, sz, cov3d, i * 6);
        if (doFlipY) {
          cov3d[i * 6 + 1] = -cov3d[i * 6 + 1];
          cov3d[i * 6 + 4] = -cov3d[i * 6 + 4];
        }
      } else if (nxP && nyP && nzP) {
        // 標準帶法線點雲 → 自動轉為貼合表面的扁平 Surfel 橢圓高斯
        const [t, b, n] = orthoBasisFromNormal(getVal(nxP), getVal(nyP), getVal(nzP));
        const q = frameToQuat(t, b, n);
        covarianceFromQuatScale(q[0], q[1], q[2], q[3], 0.022, 0.022, 0.006, cov3d, i * 6);
      } else {
        const s = 0.018;
        cov3d[i * 6 + 0] = s * s;
        cov3d[i * 6 + 3] = s * s;
        cov3d[i * 6 + 5] = s * s;
      }
    }

    const res = { count, positions, colors, cov3d, sourceFormat: is3DGS ? '3dgs-ply' : 'pointcloud-ply' };
    return normalize ? normalizeSplatData(res) : res;
  }

  /** 將點雲陣列轉寫為 INRIA 3DGS Binary PLY（供測試與匯出） */
  function writePLY(splats) {
    const names = [
      'x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity',
      'scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3'
    ];
    const header =
      'ply\nformat binary_little_endian 1.0\n' +
      `element vertex ${splats.length}\n` +
      names.map((n) => `property float ${n}`).join('\n') +
      '\nend_header\n';
    const headerBytes = new TextEncoder().encode(header);
    const stride = names.length * 4;
    const buffer = new ArrayBuffer(headerBytes.length + splats.length * stride);
    new Uint8Array(buffer).set(headerBytes, 0);
    const view = new DataView(buffer, headerBytes.length);
    let o = 0;
    const put = (v) => { view.setFloat32(o, v, true); o += 4; };
    for (const s of splats) {
      put(s.x); put(s.y); put(s.z);
      put(s.fdc[0]); put(s.fdc[1]); put(s.fdc[2]);
      put(s.opacity);
      put(s.scale[0]); put(s.scale[1]); put(s.scale[2]);
      put(s.rot[0]); put(s.rot[1]); put(s.rot[2]); put(s.rot[3]);
    }
    return buffer;
  }

  // ---- 程式化各向異性 3D 高斯預設場景（離線即開即用，展現橢球筆觸與精準遮擋）----
  function buildAnisotropicSculptureSplats(seed = 42) {
    let a = (seed >>> 0) || 1;
    const rng = () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const rings = [
      // 環 A：鍛金光環（沿切線拉長的絲綢橢球）
      { R: 1.38, r: 0.34, nu: 260, nv: 48, shift: [-0.56, 0.04, 0], rotX: 0.26, rotY: 0.16, palA: [0.96, 0.72, 0.32], palB: [0.58, 0.28, 0.14], elong: 2.75 },
      // 環 B：鈷青陶釉環（與環 A 空間互鎖，考驗由遠到近精準排序）
      { R: 1.38, r: 0.33, nu: 260, nv: 48, shift: [0.56, -0.04, 0], rotX: Math.PI * 0.52, rotY: -0.22, palA: [0.22, 0.58, 0.82], palB: [0.76, 0.88, 0.96], elong: 2.75 },
      // 環 C：細長赤金內軌環（增加精緻層次對比）
      { R: 1.02, r: 0.11, nu: 200, nv: 24, shift: [0.0, 0.0, 0.0], rotX: 0.92, rotY: 0.85, palA: [0.98, 0.82, 0.48], palB: [0.85, 0.38, 0.20], elong: 3.1 }
    ];
    const dustN = 1400;
    let total = dustN;
    for (const rg of rings) total += rg.nu * rg.nv;

    const positions = new Float32Array(total * 3);
    const colors = new Float32Array(total * 4);
    const cov3d = new Float32Array(total * 6);
    const phases = new Float32Array(total);
    let idx = 0;

    for (const rg of rings) {
      const cx = Math.cos(rg.rotX), sx = Math.sin(rg.rotX);
      const cy = Math.cos(rg.rotY), sy = Math.sin(rg.rotY);
      const xformDir = (d) => {
        // 先繞 X 再繞 Y
        const y1 = d[1] * cx - d[2] * sx;
        const z1 = d[1] * sx + d[2] * cx;
        return [d[0] * cy + z1 * sy, y1, -d[0] * sy + z1 * cy];
      };

      for (let iu = 0; iu < rg.nu; iu++) {
        const u = (iu / rg.nu) * Math.PI * 2;
        const cu = Math.cos(u), su = Math.sin(u);
        for (let iv = 0; iv < rg.nv; iv++) {
          const v = (iv / rg.nv) * Math.PI * 2;
          const cv = Math.cos(v), sv = Math.sin(v);
          // 加入微微有機螺旋起伏，破除純幾何塑膠感
          const ripple = 1.0 + 0.07 * Math.sin(u * 6 + v * 2);
          const rad = rg.R + rg.r * ripple * cv;
          const local = [cu * rad, su * rad, rg.r * ripple * sv];
          const ringCenter = [cu * rg.R, su * rg.R, 0];

          const tan = norm3(-su, cu, 0);
          const outN = norm3(local[0] - ringCenter[0], local[1] - ringCenter[1], local[2] - ringCenter[2]);
          const bino = norm3(
            tan[1] * outN[2] - tan[2] * outN[1],
            tan[2] * outN[0] - tan[0] * outN[2],
            tan[0] * outN[1] - tan[1] * outN[0]
          );

          const pW = xformDir(local);
          const tW = norm3(...xformDir(tan));
          const bW = norm3(...xformDir(bino));
          const nW = norm3(...xformDir(outN));

          positions[idx * 3 + 0] = pW[0] + rg.shift[0];
          positions[idx * 3 + 1] = pW[1] + rg.shift[1];
          positions[idx * 3 + 2] = pW[2] + rg.shift[2];

          // 電影定向光＋金屬高光微紋理（讓每一片各向異性絲綢橢球立體分明）
          const mixT = 0.5 + 0.5 * Math.sin(u * 3.0 + cv * 1.8);
          const lDot = clamp01(nW[0] * 0.55 + nW[1] * 0.68 + nW[2] * 0.48);
          const ndl = 0.22 + 0.78 * Math.pow(lDot, 1.15);
          const spec = Math.pow(clamp01(nW[0] * 0.35 + nW[1] * 0.52 + nW[2] * 0.78), 12.0) * 0.48;
          const rim = Math.pow(1 - Math.abs(nW[2]), 2.6) * 0.30;
          const grain = 0.88 + 0.24 * ((iu + iv * 3) % 2);
          colors[idx * 4 + 0] = clamp01(((rg.palA[0] * (1 - mixT) + rg.palB[0] * mixT) * ndl * grain) + rim * rg.palA[0] + spec);
          colors[idx * 4 + 1] = clamp01(((rg.palA[1] * (1 - mixT) + rg.palB[1] * mixT) * ndl * grain) + rim * rg.palA[1] + spec * 0.92);
          colors[idx * 4 + 2] = clamp01(((rg.palA[2] * (1 - mixT) + rg.palB[2] * mixT) * ndl * grain) + rim * rg.palA[2] + spec * 0.82);
          colors[idx * 4 + 3] = 0.92;

          const baseS = (rg.r < 0.2 ? 0.011 : 0.0155) + 0.004 * rng();
          const q = frameToQuat(tW, bW, nW);
          // 沿切線方向拉長、沿法線壓薄 → 銳利絲綢貼片高斯
          covarianceFromQuatScale(q[0], q[1], q[2], q[3], baseS * rg.elong, baseS * 0.88, baseS * 0.26, cov3d, idx * 6);
          phases[idx] = (iu / rg.nu + iv / rg.nv * 0.35) % 1;
          idx++;
        }
      }
    }

    // 細膩背景光塵（置於外圍深處，不遮擋主雕塑）
    for (let i = 0; i < dustN; i++) {
      const th = rng() * Math.PI * 2;
      const ph = Math.acos(2 * rng() - 1);
      const r = 3.0 + rng() * 4.2;
      positions[idx * 3 + 0] = r * Math.sin(ph) * Math.cos(th);
      positions[idx * 3 + 1] = r * Math.cos(ph) * 0.65;
      positions[idx * 3 + 2] = r * Math.sin(ph) * Math.sin(th) - 1.2;
      const warm = rng() > 0.45;
      colors[idx * 4 + 0] = warm ? 0.92 : 0.42;
      colors[idx * 4 + 1] = warm ? 0.72 : 0.68;
      colors[idx * 4 + 2] = warm ? 0.42 : 0.90;
      colors[idx * 4 + 3] = 0.14 + 0.18 * rng();
      const s = 0.011 + 0.016 * rng();
      cov3d[idx * 6 + 0] = s * s;
      cov3d[idx * 6 + 3] = s * s;
      cov3d[idx * 6 + 5] = s * s;
      phases[idx] = rng();
      idx++;
    }

    return { count: idx, positions, colors, cov3d, phases, sourceFormat: 'procedural-anisotropic' };
  }

  /**
   * 將 PointCloudEngine 的任意點雲緩衝轉成「各向異性 3D 高斯筆觸」：
   *  - 'brush'（水墨山水）：沿水平切線與山脊拉長成毛筆皴法橢圓墨點
   *  - 'fiber'（流場／星雲）：沿 posA→posB 流動方向拉長成絲綢光纖
   *  - 'surfel'（建築／城市／地形）：沿點法線壓薄為貼合表面的無縫微圓盤
   */
  function buildAnisotropicFromPointCloud(cloud, style = 'surfel', sizeMul = 1.0) {
    const n = cloud.cursor || cloud.count;
    const positions = new Float32Array(n * 3);
    const colors = new Float32Array(n * 4);
    const cov3d = new Float32Array(n * 6);
    const phases = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const i3 = i * 3, i4 = i * 4;
      const x = cloud.posB[i3], y = cloud.posB[i3 + 1], z = cloud.posB[i3 + 2];
      positions[i3] = x; positions[i3 + 1] = y; positions[i3 + 2] = z;

      // 適度映射線性色與透明度至 splat 空間
      colors[i4 + 0] = clamp01(cloud.col[i4 + 0]);
      colors[i4 + 1] = clamp01(cloud.col[i4 + 1]);
      colors[i4 + 2] = clamp01(cloud.col[i4 + 2]);
      colors[i4 + 3] = clamp01(cloud.col[i4 + 3]);
      phases[i] = cloud.meta[i4 + 0];

      const base = Math.max(0.006, cloud.meta[i4 + 1] * 0.95 * sizeMul);
      const groupId = cloud.meta[i4 + 3];

      if (cloud.tangentX && cloud.tangentY && cloud.brushAspect && groupId < 1.5) {
        // 結構張量自適應筆觸模式：平坦區順著線條長成風格筆觸，高頻細節區自動收緊為 1080p 細銳微貼片
        const n = norm3(cloud.normB[i3], cloud.normB[i3 + 1], cloud.normB[i3 + 2]);
        const tx = cloud.tangentX[i], ty = cloud.tangentY[i];
        // 將 2D 結構切線投影到法線切平面並正規化
        const dotTN = tx * n[0] + ty * n[1];
        const t = norm3(tx - dotTN * n[0], ty - dotTN * n[1], -dotTN * n[2]);
        const b = norm3(
          n[1] * t[2] - n[2] * t[1],
          n[2] * t[0] - n[0] * t[2],
          n[0] * t[1] - n[1] * t[0]
        );
        const q = frameToQuat(t, b, n);
        const asp = clamp(cloud.brushAspect[i] || 1.0, 1.0, 4.5);
        const sMaj = base * Math.sqrt(asp) * 1.18;
        const sMin = base / Math.sqrt(asp) * 1.02;
        covarianceFromQuatScale(q[0], q[1], q[2], q[3], sMaj, sMin, base * 0.24, cov3d, i * 6);
      } else if (style === 'fiber' && groupId < 1.5) {
        const dx = cloud.posB[i3] - cloud.posA[i3];
        const dy = cloud.posB[i3 + 1] - cloud.posA[i3 + 1];
        const dz = cloud.posB[i3 + 2] - cloud.posA[i3 + 2];
        const [t, b, nrm] = orthoBasisFromNormal(dx, dy, dz);
        // nrm 其實是切線方向，將 z 軸拉長
        const q = frameToQuat(t, b, nrm);
        covarianceFromQuatScale(q[0], q[1], q[2], q[3], base * 0.45, base * 0.45, base * 3.2, cov3d, i * 6);
      } else if (style === 'brush') {
        const [t, b, nrm] = orthoBasisFromNormal(cloud.normB[i3], cloud.normB[i3 + 1], cloud.normB[i3 + 2]);
        const q = frameToQuat(t, b, nrm);
        // 辨識朱紅亭柱等細緻高飽和建築筆觸，保持俐落纖細；山體與松針則施以橫向毛筆皴法
        const isAccent = (colors[i4 + 0] - colors[i4 + 1]) > 0.16;
        if (isAccent) {
          covarianceFromQuatScale(q[0], q[1], q[2], q[3], base * 0.44, base * 0.44, base * 0.44, cov3d, i * 6);
        } else {
          const bsz = base * 0.56;
          const elong = groupId > 1.5 ? 1.45 : 2.25;
          covarianceFromQuatScale(q[0], q[1], q[2], q[3], bsz * elong, bsz * 0.72, bsz * 0.34, cov3d, i * 6);
        }
      } else {
        // Surfel 貼片：貼合建築／地形切平面
        const [t, b, nrm] = orthoBasisFromNormal(cloud.normB[i3], cloud.normB[i3 + 1], cloud.normB[i3 + 2]);
        const q = frameToQuat(t, b, nrm);
        covarianceFromQuatScale(q[0], q[1], q[2], q[3], base * 1.45, base * 1.45, base * 0.36, cov3d, i * 6);
      }
    }

    return { count: n, positions, colors, cov3d, phases, sourceFormat: `cloud-${style}` };
  }

  // ---- WebGL2 EWA 3D Gaussian Splatting 渲染器（32-byte RGBA32UI 紋理 + 動態排序 + 電影霧/移焦/解構轉場）----
  const SPLAT_VS = `#version 300 es
precision highp float;
precision highp int;

uniform highp usampler2D uDataTex;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCamPos;
uniform vec2 uFocal;
uniform vec2 uViewport;
uniform float uCovScaleInv;
uniform float uSizeScale;
uniform float uFocusDist, uDofStrength, uFocusDeadzone, uCrispMode;
uniform float uScatter;        // 0 = 完整實景，>0 = 電影粒子解構飛散轉場
uniform float uDepthPush;      // >0 = 穿雲推鏡過渡（前景向鏡頭展開淡出）
uniform float uScanWipe;       // 0 = 關閉，>0 = 光帶掃描過渡進度（-1..1）
uniform float uScanDir;        // 1 = 掃描揭露，-1 = 掃描溶解
uniform float uTime;
uniform vec3 uFogCol, uSunDir, uSunGlowCol;
uniform float uFogGround, uFogAir, uFogHeight, uMieG;
uniform vec3 uTintA, uTintB;
uniform float uTintMix;
uniform float uLinearizeColor; // 1.0 = .splat/.ply sRGB → 線性 HDR 轉換

layout(location=0) in vec2 aCorner;
layout(location=1) in uint aIndex;

out vec4 vColor;
out vec2 vCorner;

vec3 hashCurl(vec3 p, float t) {
  float a = sin(p.y * 1.6 + t * 0.7) + cos(p.z * 1.3 - t * 0.6);
  float b = sin(p.z * 1.8 + t * 0.65) + cos(p.x * 1.5 + t * 0.55);
  float c = sin(p.x * 1.4 - t * 0.72) + cos(p.y * 1.7 + t * 0.52);
  return vec3(a - c, b - a, c - b) * 0.45;
}

void main() {
  uint tx = (aIndex & 0x3ffu) << 1u;
  uint ty = aIndex >> 10u;
  uvec4 cen = texelFetch(uDataTex, ivec2(tx, ty), 0);
  uvec4 covP = texelFetch(uDataTex, ivec2(tx | 1u, ty), 0);

  vec3 center = uintBitsToFloat(cen.xyz);
  float phase = float(cen.w & 0xffffu) / 65535.0;

  // 選配解構飛散轉場（供 3DGS 片頭凝聚或跨幕轉場使用）
  if (uScatter > 0.0005) {
    float localS = smoothstep(0.0, 1.0, clamp((uScatter * 1.45 - phase * 0.45), 0.0, 1.0));
    center += hashCurl(center * 1.15 + phase * 5.0, uTime) * (localS * 2.2) + vec3(0.0, localS * localS * 0.65, 0.0);
  }
  // 選配穿雲推鏡過渡（前景加速往鏡頭兩側展開，後方自然退散）
  if (uDepthPush > 0.0005) {
    float pAmt = smoothstep(0.0, 1.0, clamp(uDepthPush * 1.35 - phase * 0.35, 0.0, 1.0));
    center.z += pAmt * 2.6;
    center.xy *= 1.0 + pAmt * 0.42;
  }

  vec4 cam = uView * vec4(center, 1.0);
  if (cam.z > -0.15) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec4 clip = uProj * cam;
  float lim = 1.35 * clip.w;
  if (clip.z < -lim || clip.x < -lim || clip.x > lim || clip.y < -lim || clip.y > lim) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  vec2 u1 = unpackHalf2x16(covP.x);
  vec2 u2 = unpackHalf2x16(covP.y);
  vec2 u3 = unpackHalf2x16(covP.z);
  float sc = uCovScaleInv * (uSizeScale * uSizeScale);
  mat3 Vrk = mat3(
    u1.x, u1.y, u2.x,
    u1.y, u2.y, u3.x,
    u2.x, u3.x, u3.y
  ) * sc;

  // 右手系 +Y 朝上之透視投影 Jacobian（精準對齊 CinematicCamera）
  mat3 J = mat3(
    uFocal.x / cam.z, 0.0, -(uFocal.x * cam.x) / (cam.z * cam.z),
    0.0, uFocal.y / cam.z, -(uFocal.y * cam.y) / (cam.z * cam.z),
    0.0, 0.0, 0.0
  );
  mat3 T = transpose(mat3(uView)) * J;
  mat3 cov2d = transpose(T) * Vrk * T;

  // Zwicker EWA 低通濾波（防止次像素 splat 閃爍或消失）＋焦平面死區保護（Focal Deadzone）
  float dist = -cam.z;
  float dofDelta = max(0.0, abs(dist - uFocusDist) - max(0.0, uFocusDeadzone));
  float coc = clamp(dofDelta * uDofStrength / (0.65 + uFocusDist * 0.22), 0.0, 1.0);
  float lowPass = uCrispMode > 0.5 ? 0.18 : 0.30;
  float blurVar = lowPass + coc * coc * 4.5 + uDepthPush * uDepthPush * 6.0;
  cov2d[0][0] += blurVar;
  cov2d[1][1] += blurVar;

  float a = cov2d[0][0], b = cov2d[0][1], c = cov2d[1][1];
  float mid = 0.5 * (a + c);
  float rad = sqrt(max(0.0, (a - c) * (a - c) * 0.25 + b * b));
  float lambda1 = mid + rad;
  float lambda2 = mid - rad;
  if (lambda2 <= 0.0) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }

  // 防正圓退化 NaN 保護（來自 lucatrevisanii/splat-viewer）
  vec2 e = vec2(b, lambda1 - a);
  vec2 dir1 = (dot(e, e) < 1e-12) ? vec2(1.0, 0.0) : normalize(e);
  vec2 majorAxis = min(sqrt(2.0 * lambda1), 1024.0) * dir1;
  vec2 minorAxis = min(sqrt(2.0 * lambda2), 1024.0) * vec2(dir1.y, -dir1.x);

  // 解碼顏色並轉換至線性 HDR 空間
  vec4 rawCol = vec4(
    float(covP.w & 0xffu),
    float((covP.w >> 8u) & 0xffu),
    float((covP.w >> 16u) & 0xffu),
    float((covP.w >> 24u) & 0xffu)
  ) / 255.0;
  vec3 rgb = uLinearizeColor > 0.5 ? pow(max(rawCol.rgb, vec3(0.0)), vec3(2.2)) : rawCol.rgb;

  if (uTintMix > 0.001) {
    float l = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 themed = mix(uTintA, uTintB, clamp(phase * 0.6 + l * 0.4, 0.0, 1.0));
    rgb = mix(rgb, themed * (0.45 + 1.15 * l), uTintMix);
  }

  // 整合 Henyey-Greenstein 大氣透視霧
  if (uFogAir + uFogGround > 0.0001) {
    vec3 rayV = center - uCamPos;
    float rDist = length(rayV);
    vec3 rDir = rayV / max(rDist, 1e-4);
    float H = max(uFogHeight, 0.5);
    float y0 = max(uCamPos.y, -2.0);
    float y1 = max(center.y, -2.0);
    float dy = y1 - y0;
    float hfac = abs(dy) > 0.01 ? (exp(-y0 / H) - exp(-y1 / H)) * H / dy : exp(-y0 / H);
    float T = exp(-(uFogGround * hfac + uFogAir) * rDist);
    float mu = dot(rDir, normalize(uSunDir));
    float g = clamp(uMieG, 0.0, 0.94);
    float hg = (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-3), 1.5) / 12.566;
    vec3 inscatter = uFogCol + uSunGlowCol * min(hg * 2.2, 1.2);
    rgb = rgb * T + inscatter * (1.0 - T);
  }

  // 散景膨脹能量守恆（避免失焦時亮度爆增）＋轉場淡出／掃描光帶
  float alpha = rawCol.a / (1.0 + coc * coc * 0.85);
  if (uScatter > 0.0005) alpha *= (1.0 - uScatter * 0.65);
  if (uDepthPush > 0.0005) alpha *= clamp(1.0 - uDepthPush * 0.92, 0.0, 1.0);
  if (abs(uScanDir) > 0.5) {
    float front = mix(-3.2, 3.2, clamp(uScanWipe, 0.0, 1.0));
    float dScan = (center.x - front) * uScanDir;
    float vis = smoothstep(-0.32, 0.18, -dScan);
    float band = exp(-pow((center.x - front) / 0.16, 2.0));
    rgb += vec3(0.45, 0.78, 0.98) * band * 0.85;
    alpha *= vis;
  }

  vColor = vec4(max(rgb, vec3(0.0)), clamp(alpha, 0.0, 1.0));
  vCorner = aCorner;

  vec2 centerNdc = clip.xy / clip.w;
  vec2 offset = (aCorner.x * majorAxis + aCorner.y * minorAxis) * 2.0 / uViewport;
  gl_Position = vec4(centerNdc + offset, clip.z / clip.w, 1.0);
}`;

  const SPLAT_FS = `#version 300 es
precision highp float;
in vec4 vColor;
in vec2 vCorner;
out vec4 fragColor;
void main() {
  float A = -dot(vCorner, vCorner);
  if (A < -4.0) discard;
  float B = exp(A) * vColor.a;
  if (B < 0.004) discard;
  fragColor = vec4(vColor.rgb * B, B);
}`;

  function compileShader(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error('GaussianSplat GLSL Compile Error:\n' + gl.getShaderInfoLog(s));
    }
    return s;
  }

  function createProgram(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('GaussianSplat GLSL Link Error:\n' + gl.getProgramInfoLog(p));
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u, bind() { gl.useProgram(p); } };
  }

  class GaussianSplatRenderer {
    constructor(gl) {
      this.gl = gl;
      this.prog = createProgram(gl, SPLAT_VS, SPLAT_FS);

      this.vao = gl.createVertexArray();
      gl.bindVertexArray(this.vao);

      // 單位 Quad 角點（位於 ±2σ 空間，Triangle Strip）
      this.cornerBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cornerBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-2, -2, 2, -2, -2, 2, 2, 2]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      // 每實例的已排序 splat 索引
      this.indexBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuf);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 0, 0);
      gl.vertexAttribDivisor(1, 1);

      this.dataTex = gl.createTexture();
      gl.bindVertexArray(null);

      this.count = 0;
      this.positions = null;
      this.scratch = null;
      this.covScale = 64.0;
      this.linearizeColor = false;
      this.lastViewDir = null;
      this.sortDirty = true;
    }

    /**
     * 上傳 SplatData 到 32-byte RGBA32UI GPU 紋理
     * 自動計算最佳 covScale，兼顧極小與極大場景尺度下的 FP16 精度
     */
    upload(data, { linearizeColor = false } = {}) {
      const gl = this.gl;
      const n = data.count;
      this.count = n;
      this.positions = data.positions;
      this.linearizeColor = linearizeColor;

      // 計算最大共變異數分量以決定最佳 FP16 縮放係數（目標將最大值落在 ~4096 避免下溢與溢位）
      let maxCov = 1e-6;
      for (let i = 0; i < n * 6; i++) {
        const v = Math.abs(data.cov3d[i]);
        if (v > maxCov) maxCov = v;
      }
      this.covScale = clamp(4096 / maxCov, 0.25, 4096);

      const texHeight = Math.max(1, Math.ceil((2 * n) / TEX_WIDTH));
      const texData = new Uint32Array(TEX_WIDTH * texHeight * 4);
      const phases = data.phases;

      for (let i = 0; i < n; i++) {
        const base = i * 8;
        const i3 = i * 3;
        const i4 = i * 4;
        const i6 = i * 6;

        // Texel 0: xyz (floatBitsToUint) + phase (16-bit)
        texData[base + 0] = floatToUint32(data.positions[i3 + 0]);
        texData[base + 1] = floatToUint32(data.positions[i3 + 1]);
        texData[base + 2] = floatToUint32(data.positions[i3 + 2]);
        texData[base + 3] = Math.round(clamp01(phases ? phases[i] : (i / Math.max(1, n))) * 65535) >>> 0;

        // Texel 1: 6 個對稱共變異數打包進 3 個 uint32（packHalf2x16）+ RGBA8 打包進 uint32
        const sc = this.covScale;
        texData[base + 4] = packHalf2x16(data.cov3d[i6 + 0] * sc, data.cov3d[i6 + 1] * sc);
        texData[base + 5] = packHalf2x16(data.cov3d[i6 + 2] * sc, data.cov3d[i6 + 3] * sc);
        texData[base + 6] = packHalf2x16(data.cov3d[i6 + 4] * sc, data.cov3d[i6 + 5] * sc);

        const r = clamp(Math.round(data.colors[i4 + 0] * 255), 0, 255);
        const g = clamp(Math.round(data.colors[i4 + 1] * 255), 0, 255);
        const b = clamp(Math.round(data.colors[i4 + 2] * 255), 0, 255);
        const a = clamp(Math.round(data.colors[i4 + 3] * 255), 0, 255);
        texData[base + 7] = (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
      }

      gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, TEX_WIDTH, texHeight, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, texData);

      if (!this.scratch || this.scratch.count < n) {
        this.scratch = createSortScratch(n);
      }
      this.lastViewDir = null;
      this.sortDirty = true;
    }

    /** 依當前相機 View 矩陣執行零分配 16-bit 排序（視角變化極小時自動跳過以省 CPU） */
    ensureSorted(view, forceSort = false) {
      if (this.count === 0) return;
      const fx = view[2], fy = view[6], fz = view[10];
      if (!forceSort && !this.sortDirty && this.lastViewDir) {
        const dot = fx * this.lastViewDir[0] + fy * this.lastViewDir[1] + fz * this.lastViewDir[2];
        if (Math.abs(dot - 1) < 0.002) return;
      }
      const order = depthSortOrder(this.positions, this.count, view, this.scratch);
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.indexBuf);
      gl.bufferData(gl.ARRAY_BUFFER, order, gl.DYNAMIC_DRAW);
      this.lastViewDir = [fx, fy, fz];
      this.sortDirty = false;
    }

    /** 繪製全部各向異性 3D 高斯（使用由遠到近 Premultiplied Alpha Over 混合） */
    draw(params) {
      if (this.count === 0) return;
      const gl = this.gl;
      this.ensureSorted(params.view, Boolean(params.forceSort));

      // 由遠到近 Premultiplied Alpha Over：完美相容天空穹頂、宣紙淺底與 3D 結構線
      if (params.writeDepth) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
      } else {
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
      }
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      this.prog.bind();
      gl.bindVertexArray(this.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.dataTex);
      const u = this.prog.u;
      gl.uniform1i(u.uDataTex, 0);
      gl.uniformMatrix4fv(u.uView, false, params.view);
      gl.uniformMatrix4fv(u.uProj, false, params.proj);
      gl.uniform3fv(u.uCamPos, params.eye);
      gl.uniform2f(u.uFocal, params.focalX, params.focalY);
      gl.uniform2f(u.uViewport, params.width, params.height);
      gl.uniform1f(u.uCovScaleInv, 1.0 / this.covScale);
      gl.uniform1f(u.uSizeScale, params.sizeScale ?? 1.0);
      gl.uniform1f(u.uFocusDist, params.focusDist ?? 5.0);
      gl.uniform1f(u.uDofStrength, params.dofStrength ?? 0.25);
      gl.uniform1f(u.uFocusDeadzone, params.focusDeadzone ?? 0.0);
      gl.uniform1f(u.uCrispMode, params.crispMode ? 1.0 : 0.0);
      gl.uniform1f(u.uScatter, params.scatter ?? 0.0);
      gl.uniform1f(u.uDepthPush, params.depthPush ?? 0.0);
      gl.uniform1f(u.uScanWipe, params.scanWipe ?? 0.0);
      gl.uniform1f(u.uScanDir, params.scanDir ?? 0.0);
      gl.uniform1f(u.uTime, params.time ?? 0.0);
      gl.uniform3fv(u.uFogCol, params.fogCol || [0, 0, 0]);
      gl.uniform3fv(u.uSunDir, params.sunDir || [0.5, 0.7, 0.5]);
      gl.uniform3fv(u.uSunGlowCol, params.sunGlowCol || [1, 0.8, 0.6]);
      gl.uniform1f(u.uFogGround, params.fogGround ?? 0.0);
      gl.uniform1f(u.uFogAir, params.fogAir ?? 0.0);
      gl.uniform1f(u.uFogHeight, params.fogHeight ?? 4.0);
      gl.uniform1f(u.uMieG, params.mieG ?? 0.65);
      gl.uniform3fv(u.uTintA, params.tintA || [1, 1, 1]);
      gl.uniform3fv(u.uTintB, params.tintB || [1, 1, 1]);
      gl.uniform1f(u.uTintMix, params.tintMix ?? 0.0);
      gl.uniform1f(u.uLinearizeColor, this.linearizeColor ? 1.0 : 0.0);

      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
      gl.bindVertexArray(null);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    dispose() {
      const gl = this.gl;
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.cornerBuf) gl.deleteBuffer(this.cornerBuf);
      if (this.indexBuf) gl.deleteBuffer(this.indexBuf);
      if (this.dataTex) gl.deleteTexture(this.dataTex);
    }
  }

  // ---- 純 CPU 數學自檢（借鏡 lucatrevisanii/selfcheck.ts，無需 GPU 即可驗證核心數學不變量）----
  function runMathSelfCheck() {
    const assert = (cond, msg) => { if (!cond) throw new Error('GaussianSplat SelfCheck FAIL: ' + msg); };

    // 1. 正定性檢查（Sylvester 判準：s00>0, det2>0, det3>0）
    const cov = covarianceFromQuatScale(0.7, 0.3, -0.5, 0.4, 0.12, 0.04, 0.015);
    const det2 = cov[0] * cov[3] - cov[1] * cov[1];
    const det3 = cov[0] * (cov[3] * cov[5] - cov[4] * cov[4])
               - cov[1] * (cov[1] * cov[5] - cov[4] * cov[2])
               + cov[2] * (cov[1] * cov[4] - cov[3] * cov[2]);
    assert(cov[0] > 0 && det2 > 0 && det3 > 0, 'Covariance not positive-definite');

    // 2. Y 平面反射保持正定性
    const rCov = Float32Array.from(cov);
    rCov[1] = -rCov[1]; rCov[4] = -rCov[4];
    const rDet3 = rCov[0] * (rCov[3] * rCov[5] - rCov[4] * rCov[4])
                - rCov[1] * (rCov[1] * rCov[5] - rCov[4] * rCov[2])
                + rCov[2] * (rCov[1] * rCov[4] - rCov[3] * rCov[2]);
    assert(Math.abs(rDet3 - det3) < 1e-10, 'Y-reflection changed covariance determinant');

    // 3. PLY 與 SPLAT 往返序列化驗證
    const plyBuf = writePLY([{
      x: 1.25, y: -0.5, z: 2.0,
      fdc: [0.5, -0.25, 0.1], opacity: 1.2,
      scale: [Math.log(0.08), Math.log(0.03), Math.log(0.02)],
      rot: [1, 0.2, -0.3, 0.1]
    }]);
    const parsedPly = parsePLY(plyBuf, { flipY: false, normalize: false });
    assert(parsedPly.count === 1 && Math.abs(parsedPly.positions[0] - 1.25) < 1e-5, 'PLY round-trip failed');

    const splatBuf = writeSplat([{
      x: -1.0, y: 0.75, z: 0.5,
      scale: [0.09, 0.04, 0.02], rgba: [220, 140, 80, 240], rot: [0.8, 0.2, 0.5, -0.2]
    }]);
    const parsedSplat = parseSplat(splatBuf, { flipY: true, normalize: false });
    assert(parsedSplat.count === 1 && Math.abs(parsedSplat.positions[1] + 0.75) < 1e-5, 'SPLAT round-trip failed');

    // 4. 16-bit 深度排序由遠到近驗證（z 最負最先畫）
    const pts = new Float32Array([0, 0, -2, 0, 0, -10, 0, 0, -5, 0, 0, -1]);
    const idView = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const ord = depthSortOrder(pts, 4, idView);
    assert(ord[0] === 1 && ord[1] === 2 && ord[2] === 0 && ord[3] === 3, `Depth sort order wrong: ${Array.from(ord)}`);

    // 5. packHalf2x16 動態範圍檢查
    const packed = packHalf2x16(0.5, -2.0);
    assert(packed !== 0, 'packHalf2x16 returned zero');

    return { ok: true, det3, sortedOrder: Array.from(ord) };
  }

  const api = {
    GaussianSplatRenderer,
    covarianceFromQuatScale,
    frameToQuat,
    orthoBasisFromNormal,
    createSortScratch,
    depthSortOrder,
    normalizeSplatData,
    parseSplat,
    writeSplat,
    parsePLY,
    writePLY,
    buildAnisotropicSculptureSplats,
    buildAnisotropicFromPointCloud,
    floatToHalf,
    packHalf2x16,
    runMathSelfCheck
  };

  root.GaussianSplatCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
