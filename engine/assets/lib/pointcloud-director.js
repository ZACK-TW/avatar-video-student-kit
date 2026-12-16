/**
 * pointcloud-director.js
 * 零依賴多幕編程式電影導演（FilmTimeline）與純程式碼立體聲配樂／音效合成器（SoundSynth）
 *
 * 吸收 yaseerairfan/kinograph、sunjiali/motion-primitives 與 Da7-Tech/da7em 之設計理念：
 *  1. FilmTimeline：以純宣告式分鏡腳本（Storyboard）串接多個點雲／3DGS 預設，支援幀精準無狀態跳幀、
 *     跨幕解構溶解轉場（scatter-dissolve / crossfade）與每個鏡頭專屬色票與標題卡。
 *  2. SoundSynth：零外部音檔、100% 確定性種子雜訊，依分鏡與預設氛圍即時合成 48kHz 16-bit 立體聲 WAV：
 *     - 東方五聲古箏與竹風共鳴（ink-shanshui-cloud）
 *     - 溫暖類比銅管／大提琴底層長音（sunset-harbor-city / morph-sculpture）
 *     - 隨 LiDAR 掃描光帶同步的精密聲納脈衝（lidar-topography）
 *     - 薰香微風泛音（incense-smoke-wisps）與鏡頭轉場水滴／晶瑩過場音效
 *  3. 同時支援瀏覽器 Web Audio API 即時預覽，與 Node CLI 直接輸出標準 RIFF WAV 給 FFmpeg 混音成片。
 */
(function (root) {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function createRng(seed = 1337) {
    let a = (seed >>> 0) || 1;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- 預設多幕示範短片腳本（16 秒 / 480 幀 @ 30fps，展現 4 種截然不同美學宇宙）----
  const DEFAULT_FILM_STORYBOARD = {
    title: '光影微塵・點雲電影詩',
    fps: 30,
    seed: 2026,
    shots: [
      {
        preset: 'typo-point-morph',
        palette: 'native',
        renderMode: 'points',
        frames: 105,
        transitionFrames: 18,
        mood: 'title',
        caption: { title: '光影成詩', sub: 'POINT CLOUD & 3DGS CINEMA' },
        customText: { title: '光影成詩', subtitle: 'POINT CLOUD CINEMA' }
      },
      {
        preset: 'sunset-harbor-city',
        palette: 'native',
        renderMode: 'points',
        frames: 125,
        transitionFrames: 18,
        mood: 'warm-cinematic',
        caption: { title: '暮光水岸', sub: '85,000 微粒 · 濱海天際線與落日倒影' }
      },
      {
        preset: 'incense-smoke-wisps',
        palette: 'native',
        renderMode: 'points',
        frames: 120,
        transitionFrames: 18,
        mood: 'ethereal',
        caption: { title: '沉香入微', sub: '100,000 層流捲曲微粒 · 空氣動力光塵' }
      },
      {
        preset: 'ink-shanshui-cloud',
        palette: 'native',
        renderMode: 'splats',
        frames: 130,
        transitionFrames: 0,
        mood: 'eastern-ink',
        caption: { title: '宣紙遠山', sub: '各向異性皴法墨點 · 宣紙纖維融合' }
      }
    ]
  };

  // ---- 多幕時間軸求值器（純函數：給定 globalFrame 回傳精準鏡頭與轉場參數）----
  class FilmTimeline {
    constructor(storyboard = DEFAULT_FILM_STORYBOARD) {
      this.storyboard = storyboard;
      this.isV4 = storyboard && storyboard.version === '4.0' && storyboard.mode === 'pointcloud-opt-in';
      this.fps = (storyboard.output && storyboard.output.fps) || storyboard.fps || 30;
      this.stylePresetId = storyboard.stylePreset || 'cinematic-warm';
      this.shotAssets = new Map();
      this.shotClouds = new Map();
      this.activeShotKey = null;
      this.shots = [];
      let cursor = 0;
      for (let i = 0; i < storyboard.shots.length; i++) {
        const s = storyboard.shots[i];
        const len = Math.max(1, Math.round(s.frames || (s.durationSec || 4) * this.fps));
        const rawTrans = s.transition ? (s.transition.frames ?? 20) : (s.transitionFrames ?? 15);
        const transType = s.transition ? (s.transition.type || 'curl-morph') : 'scatter';
        const trans = Math.min(Math.floor(len * 0.4), Math.round(rawTrans));
        this.shots.push({
          ...s,
          index: i,
          startFrame: cursor,
          endFrame: cursor + len,
          frames: len,
          transitionType: transType,
          transitionFrames: i < storyboard.shots.length - 1 ? trans : 0
        });
        cursor += len;
      }
      this.totalFrames = cursor;
      this.durationSec = this.totalFrames / this.fps;
    }

    /** 預載 v4 storyboard.json 內所有分鏡靜圖、16-bit 深度圖、外部 .splat/.ply 與隨包 OFL 字型 */
    async preloadAssets(baseUrl = '', textOverlay = null, fontBaseUrl = '../fonts') {
      const resolveUrl = (rel) => {
        if (!rel) return null;
        if (/^(https?:|data:|blob:|\/)/i.test(rel)) return rel;
        return baseUrl ? `${baseUrl.replace(/\/+$/, '')}/${rel.replace(/^\/+/, '')}` : rel;
      };
      const loadImg = (url) => new Promise((resolve) => {
        if (!url || typeof Image === 'undefined') return resolve(null);
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = url;
      });
      const loadBin = async (url) => {
        if (!url || typeof fetch === 'undefined') return null;
        try {
          const r = await fetch(url);
          if (!r.ok) return null;
          return await r.arrayBuffer();
        } catch {
          return null;
        }
      };

      const styleApi = root.PointCloudStylePresets;
      const usedStyles = new Set([this.stylePresetId]);
      for (const s of this.shots) if (s.stylePreset) usedStyles.add(s.stylePreset);
      if (textOverlay && styleApi) {
        for (const sid of usedStyles) {
          await textOverlay.ensureFontsForStyle(styleApi.getStylePreset(sid), fontBaseUrl);
        }
      }

      for (const s of this.shots) {
        const [colorImg, depthImg, splatBuf] = await Promise.all([
          loadImg(resolveUrl(s.imagePath)),
          loadImg(resolveUrl(s.depthPath)),
          s.splatPath ? loadBin(resolveUrl(s.splatPath)) : Promise.resolve(null)
        ]);
        this.shotAssets.set(s.index, { colorImg, depthImg, splatBuf, splatName: s.splatPath || '' });
      }
    }

    /** 純函數：依據全域影格編號取得當下鏡頭狀態、進度與入出轉場權重 */
    evaluate(globalFrame) {
      const f = clamp(Math.round(globalFrame), 0, Math.max(0, this.totalFrames - 1));
      let shot = this.shots[this.shots.length - 1];
      for (const s of this.shots) {
        if (f >= s.startFrame && f < s.endFrame) {
          shot = s;
          break;
        }
      }
      const localFrame = f - shot.startFrame;
      const localProg = localFrame / Math.max(1, shot.frames - 1);

      const prevShot = shot.index > 0 ? this.shots[shot.index - 1] : null;
      const prevTrans = prevShot ? prevShot.transitionFrames : (this.isV4 ? 10 : 12);
      const prevType = prevShot ? prevShot.transitionType : 'clean-cut';
      const inAmt = prevTrans > 0 ? smoothstep(0, prevTrans, localFrame) : 1.0;

      const outTrans = shot.transitionFrames || (shot.index === this.shots.length - 1 ? 14 : 0);
      const outType = shot.transitionType || 'curl-morph';
      const outAmt = outTrans > 0 ? smoothstep(shot.frames - 1, shot.frames - 1 - outTrans, localFrame) : 1.0;

      const visibility = (outType === 'clean-cut' && prevType === 'clean-cut')
        ? Math.min(inAmt, outAmt)
        : Math.min(inAmt, outAmt);

      const outProg = (shot.transitionFrames > 0 && localFrame > shot.frames - shot.transitionFrames)
        ? smoothstep(shot.frames - shot.transitionFrames, shot.frames - 1, localFrame)
        : 0.0;
      const inProg = (shot.index > 0 && prevTrans > 0 && localFrame < prevTrans)
        ? (1.0 - inAmt)
        : 0.0;

      const scatterOut = (outType === 'curl-morph' || outType === 'scatter') ? outProg * 0.65 : 0.0;
      const scatterIn = (prevType === 'curl-morph' || prevType === 'scatter') ? inProg * 0.55 : 0.0;
      const depthPush = (outType === 'depth-push' ? outProg : 0.0);
      let scanWipe = 0.0, scanDir = 0.0;
      if (outType === 'scanline-wipe' && outProg > 0.001) { scanWipe = outProg; scanDir = -1.0; }
      else if (prevType === 'scanline-wipe' && inProg > 0.001) { scanWipe = 1.0 - inProg; scanDir = 1.0; }

      return {
        globalFrame: f,
        shotIndex: shot.index,
        shot,
        localFrame,
        shotFrames: shot.frames,
        localDuration: shot.frames,
        localProg,
        visibility,
        exposureScale: outType === 'clean-cut' ? 1.0 : (0.14 + 0.86 * visibility),
        scatter: Math.max(scatterIn, scatterOut),
        depthPush,
        scanWipe,
        scanDir,
        textSafeZone: shot.textSafeZone,
        texts: shot.texts || []
      };
    }

    /** 驅動 PointCloudEngine 渲染多幕電影中的任意一幀（100% 確定性，含 v4 圖片+深度自適應筆觸與銳利文字疊層） */
    renderFilmFrame(engine, globalFrame, opts = {}) {
      const st = this.evaluate(globalFrame);
      const s = st.shot;
      const styleApi = root.PointCloudStylePresets;
      const stylePreset = styleApi ? styleApi.getStylePreset(s.stylePreset || this.stylePresetId) : null;

      if (this.isV4) {
        const asset = this.shotAssets.get(s.index) || {};
        const shotKey = `v4:${s.id || s.index}:${s.stylePreset || this.stylePresetId}`;
        if (this.activeShotKey !== shotKey) {
          this.activeShotKey = shotKey;
          if (asset.splatBuf) {
            engine.loadSplatFile(asset.splatBuf, asset.splatName || `${s.id}.splat`);
          } else if (asset.colorImg || !s.presetFallback) {
            const pcOpts = s.pointCloud || {};
            const outCfg = this.storyboard.output || {};
            engine.setRenderMode(outCfg.renderMode || (stylePreset ? stylePreset.renderMode : 'splats'));
            engine.setImageDepthShot(asset.colorImg || null, asset.depthImg || null, stylePreset, {
              targetPoints: pcOpts.targetPoints || outCfg.targetPointCount || (stylePreset ? stylePreset.targetPointCount : 220000),
              depthScale: pcOpts.depthScale ?? 1.65,
              brushStrength: pcOpts.brushStrength ?? 1.0,
              seed: (this.storyboard.seed || 2026) + s.index * 31
            });
          } else {
            engine.setPreset(s.presetFallback);
            if (stylePreset) engine.setRenderMode(stylePreset.renderMode || 'splats');
          }
        }
      } else {
        if (s.customText && s.preset === 'typo-point-morph') {
          if (engine.customText.title !== s.customText.title || engine.customText.subtitle !== (s.customText.subtitle || '')) {
            engine.setCustomText(s.customText.title, s.customText.subtitle || '');
          }
        }
        if (engine.presetId !== s.preset) engine.setPreset(s.preset);
        if (s.palette && engine.paletteId !== s.palette) engine.setPalette(s.palette);
        if (s.renderMode && engine.renderMode !== s.renderMode && typeof engine.setRenderMode === 'function') {
          engine.setRenderMode(s.renderMode);
        }
      }

      // 依鏡頭設定微調緩慢推拉／微擺運鏡（v4 安全視差範圍）
      const camCfg = s.camera || null;
      let orbitYaw = engine.userOverrides.orbitYawOffset;
      let orbitPitch = engine.userOverrides.orbitPitchOffset;
      let zoomMul = engine.userOverrides.zoomMul;
      const saved = {
        exposureMul: engine.userOverrides.exposureMul,
        scatter: engine.userOverrides.scatter || 0,
        depthPush: engine.userOverrides.depthPush || 0,
        scanWipe: engine.userOverrides.scanWipe || 0,
        scanDir: engine.userOverrides.scanDir || 0,
        orbitYawOffset: orbitYaw,
        orbitPitchOffset: orbitPitch,
        zoomMul
      };

      if (this.isV4 && camCfg) {
        const amp = clamp(camCfg.amplitude ?? 0.42, 0, 1.5);
        const p = st.localProg - 0.5;
        if (camCfg.motion === 'push-in') zoomMul = 1.08 - st.localProg * 0.16 * amp;
        else if (camCfg.motion === 'pull-out') zoomMul = 0.92 + st.localProg * 0.16 * amp;
        else if (camCfg.motion === 'drift-right') orbitYaw = p * 0.24 * amp;
        else if (camCfg.motion === 'drift-left') orbitYaw = -p * 0.24 * amp;
        else if (camCfg.motion === 'orbit-gentle') { orbitYaw = p * 0.28 * amp; orbitPitch = Math.sin(st.localProg * Math.PI) * 0.06 * amp; }
        else if (camCfg.motion === 'crane-rise') orbitPitch = p * 0.16 * amp;
      }

      engine.setOverrides({
        exposureMul: saved.exposureMul * st.exposureScale,
        scatter: st.scatter,
        depthPush: st.depthPush,
        scanWipe: st.scanWipe,
        scanDir: st.scanDir,
        orbitYawOffset: orbitYaw,
        orbitPitchOffset: orbitPitch,
        zoomMul
      });

      const info = engine.renderFrame(st.localFrame, st.localDuration, this.fps, opts);
      engine.setOverrides(saved);

      // 疊加同風格高解析 2D/WebGL 文字層（於點雲後製之後合成，確保文字 100% 銳利且進入 FFmpeg 串流）
      if (opts.textOverlay && stylePreset) {
        const hasText = opts.textOverlay.renderFrame(st, stylePreset, this.fps);
        if (hasText && typeof engine.compositeOverlay === 'function') {
          engine.compositeOverlay(opts.textOverlay.canvas, Boolean(opts.toOffscreen));
        }
      }

      return { ...info, filmState: st };
    }
  }

  // ---- 純程式碼立體聲原聲帶與 SFX 合成器（零外部音檔，48kHz 16-bit Stereo WAV）----
  const MOOD_PROFILES = {
    'warm-cinematic': { rootHz: 110.0, chord: [1, 1.5, 2.0, 2.25, 3.0], brightness: 0.55, wind: 0.08, pluck: 'cello' },
    'eastern-ink':    { rootHz: 146.83, chord: [1, 1.125, 1.5, 1.6875, 2.0, 2.25], brightness: 0.42, wind: 0.12, pluck: 'guzheng' },
    'ethereal':       { rootHz: 130.81, chord: [1, 1.5, 1.875, 2.25, 3.0], brightness: 0.65, wind: 0.16, pluck: 'bell' },
    'sonar-tech':     { rootHz: 98.0, chord: [1, 1.5, 2.0, 2.667], brightness: 0.48, wind: 0.05, pluck: 'sonar' },
    'title':          { rootHz: 123.47, chord: [1, 1.5, 2.0, 2.5, 3.0], brightness: 0.60, wind: 0.09, pluck: 'bell' }
  };

  function presetToMood(presetId) {
    if (presetId === 'ink-shanshui-cloud' || presetId === 'architect-pavilion') return 'eastern-ink';
    if (presetId === 'lidar-topography') return 'sonar-tech';
    if (presetId === 'incense-smoke-wisps' || presetId === 'attractor-nebula') return 'ethereal';
    if (presetId === 'typo-point-morph') return 'title';
    return 'warm-cinematic';
  }

  function addPluckNote(L, R, sr, startSec, freqHz, durSec, amp, pan, style = 'bell') {
    const start = Math.max(0, Math.floor(startSec * sr));
    const len = Math.floor(durSec * sr);
    const end = Math.min(L.length, start + len);
    const panL = Math.cos((pan * 0.5 + 0.5) * Math.PI * 0.5);
    const panR = Math.sin((pan * 0.5 + 0.5) * Math.PI * 0.5);

    for (let i = start; i < end; i++) {
      const t = (i - start) / sr;
      const attack = Math.min(1, t / (style === 'cello' ? 0.14 : 0.008));
      const decayRate = style === 'guzheng' ? 3.2 : (style === 'sonar' ? 6.5 : (style === 'cello' ? 1.2 : 2.4));
      const env = attack * Math.exp(-t * decayRate);

      let sig = Math.sin(2 * Math.PI * freqHz * t);
      if (style === 'guzheng') {
        sig += 0.42 * Math.sin(2 * Math.PI * freqHz * 2.0 * t) * Math.exp(-t * 5.0);
        sig += 0.18 * Math.sin(2 * Math.PI * freqHz * 3.01 * t) * Math.exp(-t * 7.5);
      } else if (style === 'bell') {
        sig += 0.32 * Math.sin(2 * Math.PI * freqHz * 2.756 * t) * Math.exp(-t * 4.5);
        sig += 0.14 * Math.sin(2 * Math.PI * freqHz * 5.404 * t) * Math.exp(-t * 8.0);
      } else if (style === 'sonar') {
        const sweep = freqHz * (1.0 + 0.04 * Math.exp(-t * 14.0));
        sig = Math.sin(2 * Math.PI * sweep * t) + 0.25 * Math.sin(2 * Math.PI * sweep * 2.0 * t);
      } else {
        sig += 0.35 * Math.sin(2 * Math.PI * freqHz * 2.0 * t) + 0.15 * Math.sin(2 * Math.PI * freqHz * 3.0 * t);
      }
      const v = sig * env * amp;
      L[i] += v * panL;
      R[i] += v * panR;
    }
  }

  function addWhoosh(L, R, sr, centerSec, durSec, amp, rng) {
    const half = durSec * 0.5;
    const start = Math.max(0, Math.floor((centerSec - half) * sr));
    const end = Math.min(L.length, Math.floor((centerSec + half) * sr));
    let lpL = 0, lpR = 0;
    for (let i = start; i < end; i++) {
      const u = (i - start) / Math.max(1, end - start);
      const env = Math.sin(u * Math.PI);
      const cutoff = 0.015 + 0.16 * env * env;
      const nL = rng() * 2 - 1;
      const nR = rng() * 2 - 1;
      lpL += (nL - lpL) * cutoff;
      lpR += (nR - lpR) * cutoff;
      const sub = Math.sin(2 * Math.PI * (52 + 28 * env) * (i / sr)) * 0.28;
      L[i] += (lpL * 0.9 + sub) * env * amp;
      R[i] += (lpR * 0.9 + sub) * env * amp;
    }
  }

  /**
   * 依單一預設或完整多幕腳本合成 48kHz 立體聲浮點 PCM 音訊
   * @returns {{ sampleRate, left: Float32Array, right: Float32Array, durationSec }}
   */
  function synthesizeSoundtrack({ durationSec = 8.0, sampleRate = 48000, preset = 'sunset-harbor-city', storyboard = null, seed = 2026 } = {}) {
    const rng = createRng(seed);
    let segments;
    let totalSec = durationSec;

    if (storyboard && Array.isArray(storyboard.shots) && storyboard.shots.length) {
      const tl = new FilmTimeline(storyboard);
      totalSec = tl.durationSec;
      segments = tl.shots.map((s) => ({
        startSec: s.startFrame / tl.fps,
        endSec: s.endFrame / tl.fps,
        mood: s.mood || presetToMood(s.preset)
      }));
    } else {
      segments = [{ startSec: 0, endSec: durationSec, mood: presetToMood(preset) }];
    }

    const numSamples = Math.max(1, Math.round(totalSec * sampleRate));
    const L = new Float32Array(numSamples);
    const R = new Float32Array(numSamples);

    // 1. 連貫電影底層溫潤和弦 Pad + 細緻空氣噪聲（隨段落自然呼吸）
    let pinkL = 0, pinkR = 0;
    for (const seg of segments) {
      const prof = MOOD_PROFILES[seg.mood] || MOOD_PROFILES['warm-cinematic'];
      const s0 = Math.max(0, Math.floor(seg.startSec * sampleRate));
      const s1 = Math.min(numSamples, Math.floor(seg.endSec * sampleRate));
      const segDur = Math.max(0.5, seg.endSec - seg.startSec);

      for (let i = s0; i < s1; i++) {
        const t = i / sampleRate;
        const localT = t - seg.startSec;
        const fadeIn = smoothstep(0, Math.min(0.8, segDur * 0.25), localT);
        const fadeOut = smoothstep(segDur, Math.max(0, segDur - Math.min(0.8, segDur * 0.25)), localT);
        const env = fadeIn * fadeOut;

        // 微失諧雙聲道溫暖墊音（立體聲寬度）
        let padL = 0, padR = 0;
        for (let k = 0; k < Math.min(4, prof.chord.length); k++) {
          const f = prof.rootHz * prof.chord[k];
          const breath = 0.72 + 0.28 * Math.sin(2 * Math.PI * (0.14 + k * 0.05) * t + k);
          const w = (0.34 / (1 + k * 0.55)) * breath;
          padL += Math.sin(2 * Math.PI * (f * 0.9985) * t + k * 0.7) * w;
          padR += Math.sin(2 * Math.PI * (f * 1.0015) * t + k * 1.3) * w;
        }

        // 極柔空氣氣息聲（低通粉紅噪）
        pinkL = pinkL * 0.96 + (rng() * 2 - 1) * 0.04;
        pinkR = pinkR * 0.96 + (rng() * 2 - 1) * 0.04;

        L[i] += (padL * 0.34 + pinkL * prof.wind) * env;
        R[i] += (padR * 0.34 + pinkR * prof.wind) * env;
      }

      // 2. 依場景情緒編排音樂泛音點綴（古箏／晶瑩風鈴／聲納掃描）
      const interval = prof.pluck === 'sonar' ? 1.15 : (prof.pluck === 'guzheng' ? 0.95 : 1.35);
      for (let nt = seg.startSec + 0.35; nt < seg.endSec - 0.5; nt += interval) {
        const deg = prof.chord[Math.floor(rng() * prof.chord.length)];
        const oct = rng() > 0.4 ? 2 : 4;
        const pan = (rng() * 2 - 1) * 0.55;
        addPluckNote(L, R, sampleRate, nt, prof.rootHz * deg * oct, 2.2, 0.14, pan, prof.pluck);
      }

      // 3. 轉場空氣柔推音效（Whoosh）
      if (seg.startSec > 0.1) {
        addWhoosh(L, R, sampleRate, seg.startSec, 0.75, 0.20, rng);
      }
    }

    // 4. 簡易立體聲雙延遲混響（讓點綴音色擁有寬廣劇院空間感）
    const d1 = Math.floor(sampleRate * 0.173);
    const d2 = Math.floor(sampleRate * 0.281);
    for (let i = d2; i < numSamples; i++) {
      L[i] += R[i - d1] * 0.24 + L[i - d2] * 0.14;
      R[i] += L[i - d1] * 0.24 + R[i - d2] * 0.14;
    }

    // 5. 全片頭尾淡入淡出＋軟限幅器（Soft Clipper，絕不破音）
    const fadeN = Math.min(Math.floor(sampleRate * 0.35), Math.floor(numSamples * 0.25));
    for (let i = 0; i < numSamples; i++) {
      let g = 1.0;
      if (i < fadeN) g *= i / fadeN;
      if (i > numSamples - fadeN) g *= (numSamples - i) / fadeN;
      L[i] = Math.tanh(L[i] * g * 1.15) * 0.88;
      R[i] = Math.tanh(R[i] * g * 1.15) * 0.88;
    }

    return { sampleRate, left: L, right: R, durationSec: totalSec };
  }

  /** 將立體聲浮點 PCM 編碼為標準 16-bit RIFF/WAVE Uint8Array（可供瀏覽器下載或 Node 寫入暫存檔給 FFmpeg） */
  function encodeWav16(pcm) {
    const { sampleRate, left, right } = pcm;
    const n = left.length;
    const dataBytes = n * 4; // 2ch * 2bytes
    const buf = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buf);
    const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);           // PCM
    view.setUint16(22, 2, true);           // Stereo
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 4, true);
    view.setUint16(32, 4, true);           // BlockAlign
    view.setUint16(34, 16, true);          // BitsPerSample
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let o = 44;
    for (let i = 0; i < n; i++) {
      view.setInt16(o, clamp(Math.round(left[i] * 32767), -32768, 32767), true);
      view.setInt16(o + 2, clamp(Math.round(right[i] * 32767), -32768, 32767), true);
      o += 4;
    }
    return new Uint8Array(buf);
  }

  /** 瀏覽器 Web Audio 即時預覽播放器（同步點雲工作台播放／暫停） */
  class BrowserSoundPlayer {
    constructor() {
      this.ctx = null;
      this.buffer = null;
      this.source = null;
      this.playing = false;
    }
    load(pcm) {
      this.stop();
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return false;
      if (!this.ctx) this.ctx = new AC();
      const buf = this.ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
      buf.copyToChannel(pcm.left, 0);
      buf.copyToChannel(pcm.right, 1);
      this.buffer = buf;
      return true;
    }
    playFrom(offsetSec = 0, loop = true) {
      if (!this.ctx || !this.buffer) return;
      this.stop();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffer;
      src.loop = loop;
      src.connect(this.ctx.destination);
      src.start(0, Math.max(0, offsetSec % this.buffer.duration));
      this.source = src;
      this.playing = true;
    }
    stop() {
      if (this.source) {
        try { this.source.stop(); } catch {}
        this.source.disconnect();
        this.source = null;
      }
      this.playing = false;
    }
  }

  const api = {
    DEFAULT_FILM_STORYBOARD,
    FilmTimeline,
    SoundSynth: {
      synthesizeSoundtrack,
      encodeWav16,
      presetToMood,
      BrowserSoundPlayer
    }
  };

  root.PointCloudDirector = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
