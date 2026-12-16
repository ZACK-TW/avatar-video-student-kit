/**
 * acoustic-synth.js
 * 零外部依賴、100% 確定性人文原聲與紙張擬音離線 48kHz 立體聲 WAV 合成器（Browser Global + CommonJS）
 *
 * 靈感源自 xikhar/papercraft (MIT) 的 paper-sound.js / paper-music.js 與 lemo-opuscar 的 window.EV 事件解耦設計，
 * 專為 ZANDCLASS_01（人文、哲學、心理、知識分享）與和紙視覺打造：
 *   - 紙張翻頁／紙卡彈起擬音：synthFlap（warm / crisp / soft 三檔，能量自然集中在 1.5kHz 以下溫暖頻段）
 *   - 事件防爆音聚合器：createFlapCollector（將密集同時觸發的紙片事件自動收斂並衰減）
 *   - 人文原聲樂器：synthFeltPiano（氈音鋼琴）、synthHarpPluck（豎琴撥弦）、synthWarmBell（暖鐘）
 *   - 確定性木廳立體聲殘響：applyWoodenHallReverb
 *   - 統一事件驅動混音：renderEventsToStereo（讀取 window.EV 格式陣列與選配樂譜，回傳立體聲 PCM + 頻譜溫暖度 QA）
 *   - 標準 16-bit PCM WAV 編碼：encodeWav16Stereo（純 JS，無須 FFmpeg 或外部音檔）
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AcousticSynth = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function hashSeed(...parts) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < parts.length; i++) {
      const s = String(parts[i]);
      for (let j = 0; j < s.length; j++) {
        h ^= s.charCodeAt(j);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    return h || 0x2545f491;
  }

  function noiseGen(seed = 1) {
    let s = (seed | 0) || 0x2545f491;
    return function next() {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      return (s | 0) / 2147483648;
    };
  }

  function midiToHz(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  class Biquad {
    constructor(type, freq, q = 0.707, sr = 48000) {
      this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
      const w0 = (2 * Math.PI * Math.max(20, Math.min(sr * 0.45, freq))) / sr;
      const c = Math.cos(w0);
      const s = Math.sin(w0);
      const alpha = s / (2 * Math.max(0.05, q));
      let b0, b1, b2, a0, a1, a2;
      if (type === 'bandpass') {
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
      } else if (type === 'highpass') {
        b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2;
        a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
      } else {
        // lowpass default
        b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2;
        a0 = 1 + alpha; a1 = -2 * c; a2 = 1 - alpha;
      }
      this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
      this.a1 = a1 / a0; this.a2 = a2 / a0;
    }
    process(x) {
      const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
      this.x2 = this.x1; this.x1 = x;
      this.y2 = this.y1; this.y1 = y;
      return y;
    }
  }

  const FLAP_PRESETS = {
    warm: { bpHz: 620, bpQ: 1.15, lpHz: 1250, hpHz: 110, durScale: 1.0, bodyHz: 185, bodyAmt: 0.32 },
    soft: { bpHz: 480, bpQ: 0.95, lpHz: 1050, hpHz: 95, durScale: 1.18, bodyHz: 150, bodyAmt: 0.40 },
    crisp: { bpHz: 980, bpQ: 1.35, lpHz: 1750, hpHz: 160, durScale: 0.85, bodyHz: 230, bodyAmt: 0.22 },
  };

  /**
   * 合成溫暖紙張翻頁／紙卡立起擬音（預設 warm，能量 >85% 低於 1.5kHz）。
   */
  function synthFlap(opts = {}) {
    const sr = opts.sr || 48000;
    const size = Math.max(0.1, Math.min(1.5, opts.size ?? 0.5));
    const up = opts.up !== false;
    const preset = FLAP_PRESETS[opts.preset || 'warm'] || FLAP_PRESETS.warm;
    const dur = Math.max(0.06, (opts.dur ?? (0.11 + size * 0.08)) * preset.durScale);
    const n = Math.max(1, Math.round(dur * sr));
    const out = new Float32Array(n);
    const rng = noiseGen(hashSeed('flap', opts.seed ?? 1, size.toFixed(2), up ? 1 : 0));

    const pitchScale = (opts.pitch ?? 1.0) * (1.18 - size * 0.34) * (up ? 1.04 : 0.92);
    const bp = new Biquad('bandpass', preset.bpHz * pitchScale, preset.bpQ, sr);
    const lp = new Biquad('lowpass', preset.lpHz * pitchScale, 0.707, sr);
    const hp = new Biquad('highpass', preset.hpHz, 0.707, sr);

    const attack = Math.min(0.012, dur * 0.16);
    const bodyHz = preset.bodyHz * pitchScale;

    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const env = t < attack
        ? Math.sin((t / attack) * Math.PI * 0.5)
        : Math.exp(-((t - attack) / (dur * 0.34)));
      const tailFade = i > n - 120 ? (n - i) / 120 : 1;
      const white = rng();
      const filtered = lp.process(bp.process(hp.process(white)));
      const thump = Math.sin(2 * Math.PI * bodyHz * t * (1 - t * 1.4)) * Math.exp(-t * 28) * preset.bodyAmt;
      out[i] = (filtered * 2.4 + thump) * env * tailFade;
    }

    // Normalize peak to 0.75
    let peak = 1e-6;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(out[i]);
      if (a > peak) peak = a;
    }
    const norm = 0.75 / peak;
    for (let i = 0; i < n; i++) out[i] *= norm;
    return out;
  }

  /**
   * 紙片事件防爆音聚合器：把短時間窗內密集發生的紙音收斂衰減，維持沉靜克制。
   */
  function createFlapCollector(opts = {}) {
    const groupWindow = opts.groupWindow ?? 0.45;
    const minSpacing = opts.minSpacing ?? 0.08;
    const maxPerGroup = opts.maxPerGroup ?? 3;

    return function filterEvents(events) {
      const sorted = [...events].sort((a, b) => (a.t || 0) - (b.t || 0));
      const kept = [];
      let lastT = -999;
      let winStart = -999;
      let winCount = 0;

      for (const ev of sorted) {
        const t = Number(ev.t || 0);
        if (ev.type !== 'flap' && ev.type !== 'page' && ev.type !== 'paper') {
          kept.push(ev);
          continue;
        }
        if (t - winStart > groupWindow) {
          winStart = t;
          winCount = 0;
        }
        if (t - lastT < minSpacing || winCount >= maxPerGroup) continue;
        const atten = Math.pow(0.76, winCount);
        kept.push({ ...ev, vel: (ev.vel ?? 0.7) * atten });
        lastT = t;
        winCount++;
      }
      return kept;
    };
  }

  /**
   * 氈音鋼琴（Felt Piano）：溫暖柔和、極低刺耳泛音，極度契合 ZANDCLASS_01 人文沉靜氣質。
   */
  function synthFeltPiano(midi, opts = {}) {
    const sr = opts.sr || 48000;
    const f0 = midiToHz(midi);
    const warmth = Math.max(0.3, Math.min(1.8, opts.warmth ?? 1.0));
    const dur = opts.duration ?? Math.max(1.8, Math.min(5.2, 4.6 - (midi - 48) * 0.055));
    const n = Math.max(1, Math.round(dur * sr));
    const out = new Float32Array(n);
    const rng = noiseGen(hashSeed('felt', midi, opts.seed ?? 1));

    const partials = [
      { mult: 1.0, amp: 1.0, decay: 0.72 },
      { mult: 2.0012, amp: 0.34 / warmth, decay: 1.35 },
      { mult: 3.004, amp: 0.12 / (warmth * warmth), decay: 2.35 },
      { mult: 4.011, amp: 0.045 / (warmth * warmth), decay: 3.8 },
    ];

    const lp = new Biquad('lowpass', Math.min(2600, f0 * (4.2 / warmth) + 420), 0.707, sr);
    const feltLp = new Biquad('lowpass', 380, 0.707, sr);

    const attack = 0.014;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const envAtk = t < attack ? Math.sin((t / attack) * Math.PI * 0.5) : 1;
      let sig = 0;
      for (let p = 0; p < partials.length; p++) {
        const pt = partials[p];
        const freq = f0 * pt.mult;
        if (freq > sr * 0.42) continue;
        sig += Math.sin(2 * Math.PI * freq * t) * pt.amp * Math.exp(-t * pt.decay);
      }
      // Subtle felt hammer thump
      const hammer = t < 0.045 ? feltLp.process(rng()) * Math.exp(-t * 95) * 0.22 : 0;
      const tail = i > n - 600 ? (n - i) / 600 : 1;
      out[i] = (lp.process(sig) * 0.55 + hammer) * envAtk * tail;
    }
    return out;
  }

  /**
   * 輕柔豎琴撥弦（Harp Pluck）：清透但圓潤，適合思緒轉折與視覺隱喻點亮。
   */
  function synthHarpPluck(midi, opts = {}) {
    const sr = opts.sr || 48000;
    const f0 = midiToHz(midi);
    const dur = opts.duration ?? 1.9;
    const n = Math.max(1, Math.round(dur * sr));
    const out = new Float32Array(n);
    const rng = noiseGen(hashSeed('harp', midi, opts.seed ?? 1));

    const delayLen = Math.max(4, Math.round(sr / f0));
    const buf = new Float32Array(delayLen);
    const initLp = new Biquad('lowpass', Math.min(2400, f0 * 3.5), 0.707, sr);
    for (let i = 0; i < delayLen; i++) {
      buf[i] = initLp.process(rng() * 0.65);
    }

    let idx = 0;
    const damp = 0.9962;
    for (let i = 0; i < n; i++) {
      const cur = buf[idx];
      const next = buf[(idx + 1) % delayLen];
      const val = 0.5 * (cur + next) * damp;
      buf[idx] = val;
      idx = (idx + 1) % delayLen;
      const tail = i > n - 400 ? (n - i) / 400 : 1;
      out[i] = cur * 0.72 * tail;
    }
    return out;
  }

  /**
   * 溫暖靜謐鐘音（Warm Editorial Bell）：低泛音、長尾收束，適合章節開啟或金句停留。
   */
  function synthWarmBell(midi, opts = {}) {
    const sr = opts.sr || 48000;
    const f0 = midiToHz(midi);
    const dur = opts.duration ?? 2.8;
    const n = Math.max(1, Math.round(dur * sr));
    const out = new Float32Array(n);
    const ratios = [
      { r: 1.0, a: 0.75, d: 1.1 },
      { r: 2.0, a: 0.22, d: 2.0 },
      { r: 2.756, a: 0.08, d: 3.1 },
    ];
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const atk = t < 0.008 ? t / 0.008 : 1;
      let s = 0;
      for (const rt of ratios) {
        s += Math.sin(2 * Math.PI * f0 * rt.r * t) * rt.a * Math.exp(-t * rt.d);
      }
      const tail = i > n - 600 ? (n - i) / 600 : 1;
      out[i] = s * 0.48 * atk * tail;
    }
    return out;
  }

  /**
   * 輕量確定性木廳立體聲殘響（稀疏早期反射 + 暖色低通擴散尾音）。
   */
  function applyWoodenHallReverb(left, right, opts = {}) {
    const sr = opts.sr || 48000;
    const mix = opts.mix ?? 0.24;
    if (mix <= 0) return { left, right };
    const n = left.length;
    const outL = new Float32Array(n);
    const outR = new Float32Array(n);

    // Prime-ish delay taps in milliseconds (early reflections + warm hall tail)
    const tapsL = [
      { ms: 19, g: 0.34 }, { ms: 37, g: -0.26 }, { ms: 61, g: 0.22 },
      { ms: 103, g: -0.17 }, { ms: 167, g: 0.13 }, { ms: 251, g: -0.09 },
      { ms: 389, g: 0.06 }, { ms: 563, g: -0.04 },
    ];
    const tapsR = [
      { ms: 23, g: 0.33 }, { ms: 43, g: -0.25 }, { ms: 71, g: 0.21 },
      { ms: 113, g: -0.16 }, { ms: 181, g: 0.12 }, { ms: 277, g: -0.085 },
      { ms: 409, g: 0.055 }, { ms: 599, g: -0.038 },
    ];

    const wetL = new Float32Array(n);
    const wetR = new Float32Array(n);

    for (const tp of tapsL) {
      const off = Math.round((tp.ms / 1000) * sr);
      for (let i = off; i < n; i++) wetL[i] += left[i - off] * tp.g;
    }
    for (const tp of tapsR) {
      const off = Math.round((tp.ms / 1000) * sr);
      for (let i = off; i < n; i++) wetR[i] += right[i - off] * tp.g;
    }

    const lpL = new Biquad('lowpass', opts.lpHz ?? 2100, 0.707, sr);
    const lpR = new Biquad('lowpass', opts.lpHz ?? 2100, 0.707, sr);
    const dry = 1 - mix * 0.35;

    for (let i = 0; i < n; i++) {
      outL[i] = left[i] * dry + lpL.process(wetL[i]) * mix;
      outR[i] = right[i] * dry + lpR.process(wetR[i]) * mix;
    }
    return { left: outL, right: outR };
  }

  /**
   * 估算單聲道訊號在 1.5kHz 以下的能量比例（用於紙張擬音溫暖度 QA：建議 >= 80%）。
   */
  function estimateWarmthUnder1500Hz(buf, sr = 48000) {
    const lp = new Biquad('lowpass', 1500, 0.707, sr);
    let totalE = 0;
    let lowE = 0;
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      const y = lp.process(x);
      totalE += x * x;
      lowE += y * y;
    }
    if (totalE < 1e-12) return 100;
    return Number(Math.min(100, (lowE / totalE) * 100).toFixed(2));
  }

  function mixMonoIntoStereo(src, dstL, dstR, startSample, gain = 1, pan = 0) {
    const p = Math.max(-1, Math.min(1, pan));
    const gL = gain * Math.cos(((p + 1) * Math.PI) / 4);
    const gR = gain * Math.sin(((p + 1) * Math.PI) / 4);
    const end = Math.min(dstL.length, startSample + src.length);
    for (let i = Math.max(0, startSample); i < end; i++) {
      const s = src[i - startSample];
      dstL[i] += s * gL;
      dstR[i] += s * gR;
    }
  }

  function dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  function bufferRmsPeak(L, R) {
    let sum = 0;
    let peak = 1e-9;
    for (let i = 0; i < L.length; i++) {
      const aL = Math.abs(L[i]);
      const aR = Math.abs(R[i]);
      if (aL > peak) peak = aL;
      if (aR > peak) peak = aR;
      sum += L[i] * L[i] + R[i] * R[i];
    }
    const rms = Math.sqrt(sum / Math.max(1, L.length * 2));
    return {
      peakDb: Number((20 * Math.log10(peak)).toFixed(2)),
      rmsDb: Number((20 * Math.log10(Math.max(1e-9, rms))).toFixed(2)),
      peak,
    };
  }

  /**
   * 預設 ZANDCLASS_01 人文沉靜五聲／大調九和弦氈音鋼琴樂譜產生器（留有自然呼吸靜默）。
   */
  function defaultEditorialScore(durationSec = 10, seed = 7) {
    const scale = [57, 60, 62, 64, 67, 69, 72, 74, 76]; // A minor / C pentatonic warm voicing
    const events = [];
    const rng = noiseGen(hashSeed('score', seed));
    const bar = 2.4;
    let t = 0.25;
    let barIdx = 0;
    while (t < durationSec - 1.2) {
      // Reserve breathing silence around ~55% of film
      if (t > durationSec * 0.5 && t < durationSec * 0.62) {
        t += 0.9;
        continue;
      }
      const root = barIdx % 2 === 0 ? 48 : 45; // C3 / A2
      events.push({ t, type: 'felt', midi: root, vel: 0.30, pan: -0.15 });
      const idx1 = Math.floor(Math.abs(rng()) * scale.length) % scale.length;
      const idx2 = (idx1 + 2) % scale.length;
      events.push({ t: t + 0.08, type: 'felt', midi: scale[idx1], vel: 0.26, pan: 0.12 });
      if (t + bar * 0.5 < durationSec - 1.0) {
        events.push({ t: t + bar * 0.5, type: 'harp', midi: scale[idx2] + 12, vel: 0.14, pan: 0.28 });
      }
      if (barIdx === 0 || t + bar >= durationSec - 1.4) {
        events.push({ t: t + 0.35, type: 'bell', midi: 76, vel: 0.10, pan: -0.2 });
      }
      t += bar;
      barIdx++;
    }
    return events;
  }

  /**
   * 統一將 window.EV 事件表 + 選配樂譜離線算繪為 48kHz 立體聲緩衝區，並附帶音訊 QA 指標。
   * 預設讓紙張擬音低於配樂約 16–18 dB，避免搶戲。
   */
  function renderEventsToStereo(events = [], opts = {}) {
    const sr = opts.sr || 48000;
    const duration = Math.max(0.5, opts.duration ?? 8.0);
    const n = Math.round(duration * sr);
    const musicL = new Float32Array(n);
    const musicR = new Float32Array(n);
    const paperL = new Float32Array(n);
    const paperR = new Float32Array(n);

    const collector = createFlapCollector({
      groupWindow: opts.groupWindow ?? 0.45,
      minSpacing: opts.minSpacing ?? 0.08,
    });
    const allEvents = collector([
      ...(opts.includeDefaultScore ? defaultEditorialScore(duration, opts.seed ?? 7) : []),
      ...events,
    ]);

    const paperGain = dbToGain(opts.paperGainDb ?? -22);
    const musicGain = dbToGain(opts.musicGainDb ?? 0);

    let paperEventsCount = 0;
    let musicEventsCount = 0;

    for (let i = 0; i < allEvents.length; i++) {
      const ev = allEvents[i];
      const t = Number(ev.t || 0);
      if (t < 0 || t >= duration) continue;
      const start = Math.round(t * sr);
      const vel = ev.vel ?? 0.5;
      const pan = ev.pan ?? 0;

      if (ev.type === 'flap' || ev.type === 'page' || ev.type === 'paper') {
        const mono = synthFlap({
          size: ev.size ?? 0.5,
          up: ev.up !== false,
          pitch: ev.pitch ?? 1.0,
          preset: ev.preset || 'warm',
          seed: hashSeed(opts.seed ?? 7, i),
          sr,
        });
        mixMonoIntoStereo(mono, paperL, paperR, start, vel * paperGain, pan);
        paperEventsCount++;
      } else if (ev.type === 'felt' || ev.type === 'piano') {
        const mono = synthFeltPiano(ev.midi ?? 60, { duration: ev.dur, warmth: ev.warmth ?? 1.0, seed: i + 1, sr });
        mixMonoIntoStereo(mono, musicL, musicR, start, vel * musicGain, pan);
        musicEventsCount++;
      } else if (ev.type === 'harp' || ev.type === 'pluck') {
        const mono = synthHarpPluck(ev.midi ?? 72, { duration: ev.dur, seed: i + 1, sr });
        mixMonoIntoStereo(mono, musicL, musicR, start, vel * musicGain, pan);
        musicEventsCount++;
      } else if (ev.type === 'bell' || ev.type === 'chime') {
        const mono = synthWarmBell(ev.midi ?? 76, { duration: ev.dur, sr });
        mixMonoIntoStereo(mono, musicL, musicR, start, vel * musicGain, pan);
        musicEventsCount++;
      }
    }

    const revMusic = applyWoodenHallReverb(musicL, musicR, { sr, mix: opts.hallMix ?? 0.25 });
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Soft limiter tanh to guarantee zero digital clipping
      left[i] = Math.tanh((revMusic.left[i] + paperL[i]) * 0.92);
      right[i] = Math.tanh((revMusic.right[i] + paperR[i]) * 0.92);
    }

    const totalStats = bufferRmsPeak(left, right);
    const musicStats = bufferRmsPeak(revMusic.left, revMusic.right);
    const paperStats = bufferRmsPeak(paperL, paperR);
    const paperWarmthPct = paperEventsCount > 0 ? estimateWarmthUnder1500Hz(paperL, sr) : 100;

    return {
      left,
      right,
      sampleRate: sr,
      durationSec: duration,
      qa: {
        paperEvents: paperEventsCount,
        musicEvents: musicEventsCount,
        peakDb: totalStats.peakDb,
        rmsDb: totalStats.rmsDb,
        musicPeakDb: musicStats.peakDb,
        paperPeakDb: paperStats.peakDb,
        paperBelowMusicDb: Number((musicStats.peakDb - paperStats.peakDb).toFixed(2)),
        paperWarmthUnder1500HzPct: paperWarmthPct,
      },
    };
  }

  /**
   * 編碼 48kHz 16-bit 立體聲標準 PCM WAV（回傳 Uint8Array，可直接在 Node 寫檔或瀏覽器下載）。
   */
  function encodeWav16Stereo(left, right, sr = 48000) {
    const n = left.length;
    const dataBytes = n * 4;
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);

    const writeStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 2, true); // Stereo
    view.setUint32(24, sr, true);
    view.setUint32(28, sr * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let off = 44;
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, left[i]));
      const r = Math.max(-1, Math.min(1, right[i]));
      view.setInt16(off, l < 0 ? l * 0x8000 : l * 0x7fff, true);
      view.setInt16(off + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
      off += 4;
    }
    return new Uint8Array(buf);
  }

  function runSelfCheck() {
    const evs = [
      { t: 0.1, type: 'flap', size: 0.6, vel: 0.8 },
      { t: 0.12, type: 'flap', size: 0.5, vel: 0.8 }, // should be coalesced by collector
      { t: 0.6, type: 'flap', size: 0.4, vel: 0.7 },
    ];
    const a = renderEventsToStereo(evs, { duration: 2.0, includeDefaultScore: true, seed: 42 });
    const b = renderEventsToStereo(evs, { duration: 2.0, includeDefaultScore: true, seed: 42 });
    const wavA = encodeWav16Stereo(a.left, a.right, a.sampleRate);
    const wavB = encodeWav16Stereo(b.left, b.right, b.sampleRate);
    if (wavA.length !== wavB.length || wavA[0] !== 0x52 || wavA[1] !== 0x49) {
      throw new Error('AcousticSynth WAV header/length mismatch');
    }
    for (let i = 0; i < wavA.length; i += 97) {
      if (wavA[i] !== wavB[i]) throw new Error('AcousticSynth non-deterministic output');
    }
    if (a.qa.paperEvents !== 2 || a.qa.paperWarmthUnder1500HzPct < 75) {
      throw new Error(`AcousticSynth QA failed: ${JSON.stringify(a.qa)}`);
    }
    return { bytes: wavA.length, qa: a.qa };
  }

  return {
    hashSeed,
    noiseGen,
    midiToHz,
    Biquad,
    FLAP_PRESETS,
    synthFlap,
    createFlapCollector,
    synthFeltPiano,
    synthHarpPluck,
    synthWarmBell,
    applyWoodenHallReverb,
    estimateWarmthUnder1500Hz,
    defaultEditorialScore,
    renderEventsToStereo,
    encodeWav16Stereo,
    runSelfCheck,
  };
});
