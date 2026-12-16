/**
 * webcodecs-mp4-exporter.js
 * 零依賴瀏覽器原生硬體 MP4 匯出器（WebCodecs VideoEncoder + 純 JS ISO-BMFF BT.709 MP4 封裝）
 *
 * 綜合吸收 superhq-ai/webmotion 與 dfadify-web/turbo-render 之瀏覽器端硬體編碼思路：
 *  - 無需啟動本機伺服器、無需 Headless Chrome、無需 FFmpeg，直接在瀏覽器完成確定性逐幀 H.264 硬體編碼並下載 MP4
 *  - 封裝標準 ISO-BMFF（+faststart moov 前置 + colr BT.709 色彩標記），支援 Chrome / QuickTime / Windows / VLC
 *  - 純 JS MP4 Muxer 亦可於 Node 端獨立單元驗證（zero external dependencies）
 */
(function (root) {
  'use strict';

  function u32be(v) {
    return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
  }
  function u16be(v) {
    return new Uint8Array([(v >>> 8) & 0xff, v & 0xff]);
  }
  function ascii(s) {
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function concat(...arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }
  function box(type, ...parts) {
    const payload = concat(...parts);
    return concat(u32be(8 + payload.length), ascii(type), payload);
  }
  function fullBox(type, version, flags, ...parts) {
    const vf = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
    return box(type, vf, ...parts);
  }

  /**
   * 將 WebCodecs 產出的 H.264 AVCC 影格陣列封裝成標準 +faststart BT.709 MP4（Uint8Array）
   * @param {{ width: number, height: number, fps: number, avcC: Uint8Array, samples: Array<{ data: Uint8Array, isKey: boolean }> }} cfg
   */
  function muxH264ToMp4({ width, height, fps = 30, avcC, samples }) {
    if (!samples || !samples.length) throw new Error('muxH264ToMp4: 沒有任何編碼影格');
    if (!avcC || !avcC.length) throw new Error('muxH264ToMp4: 缺少 avcC 解碼器組態（decoderConfig.description）');

    const timescale = 90000;
    const sampleDelta = Math.round(timescale / fps);
    const totalDuration = sampleDelta * samples.length;

    const ftyp = box('ftyp', ascii('isom'), u32be(0x200), ascii('isom'), ascii('iso2'), ascii('avc1'), ascii('mp41'));

    const matrix = concat(
      u32be(0x00010000), u32be(0), u32be(0),
      u32be(0), u32be(0x00010000), u32be(0),
      u32be(0), u32be(0), u32be(0x40000000)
    );

    const mvhd = fullBox('mvhd', 0, 0,
      u32be(0), u32be(0),           // creation / modification time
      u32be(timescale),
      u32be(totalDuration),
      u32be(0x00010000),            // rate 1.0
      u16be(0x0100),                // volume 1.0
      new Uint8Array(10),           // reserved
      matrix,
      new Uint8Array(24),           // pre_defined
      u32be(2)                      // next_track_ID
    );

    const tkhd = fullBox('tkhd', 0, 3, // flags: enabled | in_movie
      u32be(0), u32be(0),
      u32be(1),                     // track_ID
      u32be(0),                     // reserved
      u32be(totalDuration),
      new Uint8Array(8),            // reserved
      u16be(0), u16be(0),           // layer, alternate_group
      u16be(0), u16be(0),           // volume, reserved
      matrix,
      u32be(width << 16),
      u32be(height << 16)
    );

    const mdhd = fullBox('mdhd', 0, 0,
      u32be(0), u32be(0),
      u32be(timescale),
      u32be(totalDuration),
      u16be(0x55c4),                // und language
      u16be(0)
    );

    const hdlr = fullBox('hdlr', 0, 0,
      u32be(0),
      ascii('vide'),
      new Uint8Array(12),
      ascii('VideoHandler\0')
    );

    const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
    const urlBox = fullBox('url ', 0, 1);
    const dref = fullBox('dref', 0, 0, u32be(1), urlBox);
    const dinf = box('dinf', dref);

    // BT.709 色彩標記 Box（colr nclx: primaries=1, transfer=1, matrix=1, fullRange=0）
    const colr = box('colr', ascii('nclx'), u16be(1), u16be(1), u16be(1), new Uint8Array([0]));
    const avcCBox = box('avcC', avcC);
    const avc1 = box('avc1',
      new Uint8Array(6),            // reserved
      u16be(1),                     // data_reference_index
      new Uint8Array(16),           // pre_defined + reserved
      u16be(width),
      u16be(height),
      u32be(0x00480000),            // horizresolution 72 dpi
      u32be(0x00480000),            // vertresolution 72 dpi
      u32be(0),                     // reserved
      u16be(1),                     // frame_count
      new Uint8Array(32),           // compressorname
      u16be(0x0018),                // depth 24
      u16be(0xffff),                // pre_defined -1
      avcCBox,
      colr
    );
    const stsd = fullBox('stsd', 0, 0, u32be(1), avc1);

    const stts = fullBox('stts', 0, 0, u32be(1), u32be(samples.length), u32be(sampleDelta));

    const keyIndices = [];
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].isKey) keyIndices.push(i + 1);
    }
    const stssParts = [u32be(keyIndices.length)];
    for (const k of keyIndices) stssParts.push(u32be(k));
    const stss = fullBox('stss', 0, 0, ...stssParts);

    // 單一連續 Chunk 容納全部 N 個 Sample（結構極簡且完全符合 ISO 14496-12）
    const stsc = fullBox('stsc', 0, 0, u32be(1), u32be(1), u32be(samples.length), u32be(1));

    const stszParts = [u32be(0), u32be(samples.length)];
    let mdatPayloadSize = 0;
    for (const s of samples) {
      stszParts.push(u32be(s.data.length));
      mdatPayloadSize += s.data.length;
    }
    const stsz = fullBox('stsz', 0, 0, ...stszParts);

    const buildMoov = (chunkOffset) => {
      const stco = fullBox('stco', 0, 0, u32be(1), u32be(chunkOffset));
      const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
      const minf = box('minf', vmhd, dinf, stbl);
      const mdia = box('mdia', mdhd, hdlr, minf);
      const trak = box('trak', tkhd, mdia);
      return box('moov', mvhd, trak);
    };

    // 先以假 offset 算出精準 moov 長度，再回填正確的 mdat 起始偏移達成 +faststart
    const dummyMoov = buildMoov(0);
    const mdatPayloadOffset = ftyp.length + dummyMoov.length + 8;
    const moov = buildMoov(mdatPayloadOffset);

    const mdatHeader = concat(u32be(8 + mdatPayloadSize), ascii('mdat'));
    const out = new Uint8Array(ftyp.length + moov.length + 8 + mdatPayloadSize);
    let p = 0;
    out.set(ftyp, p); p += ftyp.length;
    out.set(moov, p); p += moov.length;
    out.set(mdatHeader, p); p += 8;
    for (const s of samples) {
      out.set(s.data, p);
      p += s.data.length;
    }
    return out;
  }

  function isSupported() {
    return typeof root.VideoEncoder === 'function' && typeof root.VideoFrame === 'function';
  }

  /**
   * 瀏覽器端一鍵確定性逐幀硬體編碼 MP4（免 FFmpeg / 免伺服器）
   * @param {{ canvas: HTMLCanvasElement, totalFrames: number, fps?: number, bitrate?: number, renderFrame: (f: number) => void, onProgress?: (f: number, total: number) => void }} opts
   * @returns {Promise<Blob>}
   */
  async function exportCanvasToMp4({ canvas, totalFrames, fps = 30, bitrate = 12_000_000, renderFrame, onProgress }) {
    if (!isSupported()) {
      throw new Error('此瀏覽器尚未啟用 WebCodecs VideoEncoder（請使用新版 Chrome / Edge，或改用 CLI 算片）');
    }
    const width = canvas.width & ~1;
    const height = canvas.height & ~1;

    // 依序嘗試 High / Main / Baseline Profile
    const codecs = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f'];
    let chosenConfig = null;
    for (const codec of codecs) {
      const cfg = {
        codec,
        width,
        height,
        bitrate,
        framerate: fps,
        avc: { format: 'avc' },
        hardwareAcceleration: 'prefer-hardware'
      };
      try {
        const sup = await root.VideoEncoder.isConfigSupported(cfg);
        if (sup && sup.supported) { chosenConfig = cfg; break; }
      } catch {}
    }
    if (!chosenConfig) {
      throw new Error('此瀏覽器無法硬體或軟體初始化 H.264 VideoEncoder');
    }

    const samples = [];
    let avcC = null;
    let encodeError = null;

    const encoder = new root.VideoEncoder({
      output(chunk, meta) {
        if (!avcC && meta && meta.decoderConfig && meta.decoderConfig.description) {
          const desc = meta.decoderConfig.description;
          avcC = desc instanceof Uint8Array ? desc.slice() : new Uint8Array(desc).slice();
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({ data, isKey: chunk.type === 'key' });
      },
      error(e) {
        encodeError = e;
      }
    });

    encoder.configure(chosenConfig);

    const frameDurUs = Math.round(1_000_000 / fps);
    for (let f = 0; f < totalFrames; f++) {
      if (encodeError) throw encodeError;
      renderFrame(f);
      const vf = new root.VideoFrame(canvas, {
        timestamp: f * frameDurUs,
        duration: frameDurUs
      });
      encoder.encode(vf, { keyFrame: f % Math.max(15, fps) === 0 });
      vf.close();

      // 適度背壓控制避免編碼佇列塞爆記憶體，同時保持 UI 進度回報流暢
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 4));
      }
      if (onProgress && (f === 0 || f % 4 === 0 || f === totalFrames - 1)) {
        onProgress(f + 1, totalFrames);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await encoder.flush();
    encoder.close();
    if (encodeError) throw encodeError;

    const mp4Bytes = muxH264ToMp4({ width, height, fps, avcC, samples });
    return new Blob([mp4Bytes], { type: 'video/mp4' });
  }

  const api = {
    isSupported,
    muxH264ToMp4,
    exportCanvasToMp4
  };

  root.WebCodecsMp4Exporter = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
