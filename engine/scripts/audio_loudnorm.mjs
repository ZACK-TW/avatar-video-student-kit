#!/usr/bin/env node
/**
 * audio_loudnorm.mjs
 * YouTube 平台響度標準化共模組（零外部依賴，純 Node.js + 本機 FFmpeg EBU R128 loudnorm）
 *
 * 預設對齊 YouTube / Shorts / Reels / TikTok 規範：
 *   - 整合響度（I） : -14.0 LUFS（可用 --target-lufs 或 --audio-gain <±dB> 微調）
 *   - 真峰值上限（TP）: -1.0 dBTP（可用 --true-peak 調整，防 AAC 壓縮削波）
 *   - 響度範圍（LRA） : 11 LU（口播與教學影片自然動態）
 *
 * 採用兩段式線性標準化（Two-pass linear loudnorm）：
 *   1. Pass 1 量測原始音檔真實響度與峰值（若全靜音則自動跳過不報錯）
 *   2. Pass 2 帶入實測值做線性增益，精準鎖定目標 LUFS ±0.5 dB 且無單段抽吸感
 */

import { spawnSync } from 'node:child_process';

export const YOUTUBE_DEFAULTS = Object.freeze({
  targetLufs: -14.0,
  truePeak: -1.0,
  lra: 11.0,
});

function parseNum(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function getFlag(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  if (i === -1 || i + 1 >= argv.length) return fallback;
  return argv[i + 1];
}

/**
 * 解析命令列中的音量標準化參數：
 *   --target-lufs <num>  目標 LUFS（預設 -14）
 *   --audio-gain <±dB>   在目標 LUFS 上額外微調 ±dB（例如 +1 或 -1.5）
 *   --true-peak <num>    真峰值上限 dBTP（預設 -1.0）
 *   --lra <num>          響度範圍 LU（預設 11）
 *   --no-loudnorm        關閉自動響度標準化，保留原始音量
 */
export function parseLoudnormFlags(argv) {
  const disabled = argv.includes('--no-loudnorm');
  const baseLufs = parseNum(getFlag(argv, '--target-lufs', null), YOUTUBE_DEFAULTS.targetLufs);
  const gainDb = parseNum(getFlag(argv, '--audio-gain', null), 0);
  const targetLufs = clamp(Number((baseLufs + gainDb).toFixed(2)), -36, -5);
  const truePeak = clamp(parseNum(getFlag(argv, '--true-peak', null), YOUTUBE_DEFAULTS.truePeak), -9, 0);
  const lra = clamp(parseNum(getFlag(argv, '--lra', null), YOUTUBE_DEFAULTS.lra), 1, 20);
  return { enabled: !disabled, baseLufs, gainDb, targetLufs, truePeak, lra };
}

/**
 * Pass 1：量測指定音檔／影片音軌的真實 EBU R128 響度數據
 */
export function measureAudioLoudness(ffmpegBin, inputPath, opts = {}) {
  const targetLufs = opts.targetLufs ?? YOUTUBE_DEFAULTS.targetLufs;
  const truePeak = opts.truePeak ?? YOUTUBE_DEFAULTS.truePeak;
  const lra = opts.lra ?? YOUTUBE_DEFAULTS.lra;

  const args = ['-hide_banner', '-nostats'];
  if (opts.ss !== undefined && opts.ss !== null) args.push('-ss', String(opts.ss));
  args.push('-i', inputPath);
  if (opts.duration !== undefined && opts.duration !== null) args.push('-t', String(opts.duration));
  args.push(
    '-vn',
    '-af', `loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=${lra}:print_format=json`,
    '-f', 'null',
    '-',
  );

  const res = spawnSync(ffmpegBin || 'ffmpeg', args, { encoding: 'utf8' });
  const stderr = res.stderr || '';
  const matches = stderr.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  if (!matches || matches.length === 0) {
    return { ok: false, silent: false, reason: '無法解析 loudnorm 量測 JSON' };
  }

  try {
    const data = JSON.parse(matches[matches.length - 1]);
    const inputI = Number(data.input_i);
    if (!Number.isFinite(inputI) || inputI <= -70) {
      return { ok: true, silent: true, data };
    }
    return { ok: true, silent: false, data };
  } catch (err) {
    return { ok: false, silent: false, reason: String(err.message || err) };
  }
}

/**
 * 依 Pass 1 量測結果建立 FFmpeg loudnorm 濾鏡字串
 */
export function buildLoudnormFilter(ffmpegBin, inputPath, opts = {}) {
  if (opts.enabled === false) return { filter: null, mode: 'disabled' };

  const targetLufs = opts.targetLufs ?? YOUTUBE_DEFAULTS.targetLufs;
  const truePeak = opts.truePeak ?? YOUTUBE_DEFAULTS.truePeak;
  const lra = opts.lra ?? YOUTUBE_DEFAULTS.lra;

  if (!inputPath) {
    return {
      filter: `loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=${lra}`,
      mode: 'single-pass',
      targetLufs,
      truePeak,
    };
  }

  const m = measureAudioLoudness(ffmpegBin, inputPath, opts);
  if (m.ok && m.silent) {
    return { filter: null, mode: 'skipped-silent', targetLufs, truePeak };
  }
  if (m.ok && m.data) {
    const d = m.data;
    const filter = [
      `loudnorm=I=${targetLufs}`,
      `TP=${truePeak}`,
      `LRA=${lra}`,
      `measured_I=${d.input_i}`,
      `measured_TP=${d.input_tp}`,
      `measured_LRA=${d.input_lra}`,
      `measured_thresh=${d.input_thresh}`,
      `offset=${d.target_offset}`,
      'linear=true',
    ].join(':');
    return {
      filter,
      mode: 'two-pass-linear',
      measuredI: Number(d.input_i),
      measuredTP: Number(d.input_tp),
      targetLufs,
      truePeak,
    };
  }

  // Fallback to single-pass if pass 1 failed to parse
  return {
    filter: `loudnorm=I=${targetLufs}:TP=${truePeak}:LRA=${lra}`,
    mode: 'single-pass-fallback',
    targetLufs,
    truePeak,
  };
}
