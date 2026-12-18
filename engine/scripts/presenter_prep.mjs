#!/usr/bin/env node
/**
 * presenter_prep.mjs (v6.3)
 * 統一人物／虛擬主播素材預處理與 FFmpeg 極速合成工具（零外部依賴，純 Node.js + 本機 FFmpeg/ffprobe）
 *
 * 適用來源：
 *   - 路線 1：HeyGen 生成之真人講述 MP4（支援一般底色或綠幕／藍幕一鍵去背＋Despill）
 *   - 路線 2：Live2D / Anime2.5DRig 匯出之透明 WebM / ProRes MOV
 *
 * 子命令：
 *   1. prep      素材預處理：去背、抽取 16kHz voice.wav、計算確定性逐幀 rms.json、輸出透明 WebM/MOV 與確定性 PNG 序列
 *   2. composite FFmpeg 直接合成：
 *        - pip-circle / pip-squircle：人物置於成片上層之抗鋸齒圓形／圓角方框（含邊框與安全區避讓）
 *        - bg-host                  ：人物置於底層，上層疊加透明 MG WebM/MOV
 *        - split-left / split-right ：36/64 左右分屏（人物＋編程式影片）
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildLoudnormFilter, parseLoudnormFlags } from './audio_loudnorm.mjs';

function flag(argv, name, fallback = null) {
  const idx = argv.indexOf(name);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
}
function hasFlag(argv, name) {
  return argv.includes(name);
}

function runOrThrow(bin, args, label) {
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`${label} 失敗 (code=${r.status}):\n${(r.stderr || r.stdout || '').slice(-1500)}`);
  }
  return r;
}

function probeMedia(filePath) {
  const r = runOrThrow('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ], 'ffprobe');
  const info = JSON.parse(String(r.stdout || '{}').replace(/^\uFEFF/, ''));
  const v = (info.streams || []).find((s) => s.codec_type === 'video') || null;
  const a = (info.streams || []).find((s) => s.codec_type === 'audio') || null;
  let fps = 30;
  if (v && v.r_frame_rate && v.r_frame_rate.includes('/')) {
    const [num, den] = v.r_frame_rate.split('/').map(Number);
    if (num > 0 && den > 0) fps = num / den;
  }
  const pixFmt = (v && v.pix_fmt) || '';
  const hasAlpha = /yuva|rgba|bgra|argb|abgr|gbrap|ya8|ya16/i.test(pixFmt);
  const durationSec = Number((info.format && info.format.duration) || (v && v.duration) || 0);
  return {
    width: v ? Number(v.width) : 0,
    height: v ? Number(v.height) : 0,
    fps: Number(fps.toFixed(3)),
    pixFmt,
    hasAlpha,
    hasAudio: !!a,
    durationSec: Number(durationSec.toFixed(3)),
  };
}

function normalizeKeyHex(keyOpt) {
  if (!keyOpt || keyOpt === 'none') return null;
  const k = String(keyOpt).trim().toLowerCase();
  if (k === 'green') return { hex: '0x00b140', despill: 'green' };
  if (k === 'blue') return { hex: '0x0047bb', despill: 'blue' };
  const clean = k.replace(/^#|^0x/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    const despill = g >= r && g >= b ? 'green' : (b >= r && b >= g ? 'blue' : null);
    return { hex: '0x' + clean, despill };
  }
  throw new Error(`不支援的 --key 色碼格式: ${keyOpt}（請用 green、blue 或 #RRGGBB）`);
}

function buildKeyFilter(keyOpt, similarity = 0.14, blend = 0.08, useDespill = true) {
  const k = normalizeKeyHex(keyOpt);
  if (!k) return 'format=rgba';
  const parts = [`chromakey=color=${k.hex}:similarity=${similarity}:blend=${blend}`];
  if (useDespill && k.despill) {
    parts.push(`despill=type=${k.despill}:mix=0.5:expand=0`);
  }
  parts.push('format=rgba');
  return parts.join(',');
}

/** 從 16kHz 單聲道 16-bit PCM WAV 計算確定性逐幀 RMS 音量包絡（0..1），無需外部套件 */
function computeFrameRmsFromWav(wavPath, fps) {
  const buf = fs.readFileSync(wavPath);
  // Locate 'data' chunk robustly
  let offset = 12;
  let dataStart = 44;
  let dataSize = Math.max(0, buf.length - 44);
  let sampleRate = 16000;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const sz = buf.readUInt32LE(offset + 4);
    if (id === 'fmt ' && offset + 16 <= buf.length) {
      sampleRate = buf.readUInt32LE(offset + 12);
    } else if (id === 'data') {
      dataStart = offset + 8;
      dataSize = Math.min(sz, buf.length - dataStart);
      break;
    }
    offset += 8 + sz + (sz % 2);
  }
  const totalSamples = Math.floor(dataSize / 2);
  const samplesPerFrame = Math.max(1, Math.round(sampleRate / fps));
  const raw = [];
  let peak = 1e-4;
  for (let s = 0; s < totalSamples; s += samplesPerFrame) {
    const end = Math.min(totalSamples, s + samplesPerFrame);
    let sumSq = 0;
    for (let i = s; i < end; i++) {
      const v = buf.readInt16LE(dataStart + i * 2) / 32768;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - s));
    if (rms > peak) peak = rms;
    raw.push(rms);
  }
  // Smooth & normalize to 0..1 with slight noise floor
  const norm = raw.map((v) => {
    const n = Math.max(0, (v / peak) - 0.06) / 0.94;
    return Number(Math.min(1, n).toFixed(4));
  });
  return norm;
}

function inputArgsFor(filePath) {
  return String(filePath).toLowerCase().endsWith('.webm')
    ? ['-c:v', 'libvpx-vp9', '-i', filePath]
    : ['-i', filePath];
}

function cmdPrep(rest) {
  const input = rest[0];
  if (!input) {
    console.error('用法: node scripts/presenter_prep.mjs prep <inputVideo> --out-dir <dir> [--key green|blue|#HEX] [--similarity 0.14] [--blend 0.08] [--fps 30] [--max-height 720] [--to-frames] [--to-alpha vp9|prores|both] [--compact]');
    process.exit(1);
  }
  const inPath = path.resolve(input);
  if (!fs.existsSync(inPath)) throw new Error(`找不到輸入影片: ${inPath}`);

  const outDir = path.resolve(flag(rest, '--out-dir', 'out/presenter'));
  const keyOpt = flag(rest, '--key', null);
  const similarity = Number(flag(rest, '--similarity', '0.14'));
  const blend = Number(flag(rest, '--blend', '0.08'));
  const useDespill = flag(rest, '--despill', '1') !== '0';
  const fps = Number(flag(rest, '--fps', '30'));
  const maxHeight = Number(flag(rest, '--max-height', '720'));
  const toFrames = hasFlag(rest, '--to-frames');
  const toAlpha = flag(rest, '--to-alpha', toFrames ? 'none' : 'vp9');
  const compact = hasFlag(rest, '--compact');

  fs.mkdirSync(outDir, { recursive: true });
  const meta = probeMedia(inPath);
  const keyFilter = buildKeyFilter(keyOpt, similarity, blend, useDespill);
  const scaleFilter = maxHeight > 0 ? `,scale=-2:'min(ih,${maxHeight})'` : '';

  // 1. Extract 16kHz mono WAV for Whisper + compute deterministic RMS per frame
  let voiceWav = null;
  let rmsJson = null;
  let rmsByFrame = [];
  if (meta.hasAudio) {
    voiceWav = path.join(outDir, 'voice.wav');
    runOrThrow('ffmpeg', [
      '-y', '-i', inPath,
      '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le',
      voiceWav,
    ], 'ffmpeg 抽取語音 WAV');
    rmsByFrame = computeFrameRmsFromWav(voiceWav, fps);
    rmsJson = path.join(outDir, 'rms.json');
    fs.writeFileSync(rmsJson, JSON.stringify({ fps, frameCount: rmsByFrame.length, rmsByFrame }, null, 2), 'utf8');
  }

  // 2. Optional deterministic PNG sequence for headless Chrome CDP renderFrame(frame)
  let framesDir = null;
  let frameCount = Math.round(meta.durationSec * fps);
  if (toFrames) {
    framesDir = path.join(outDir, 'frames');
    fs.mkdirSync(framesDir, { recursive: true });
    runOrThrow('ffmpeg', [
      '-y', ...inputArgsFor(inPath),
      '-vf', `${keyFilter},fps=${fps}${scaleFilter}`,
      '-pix_fmt', 'rgba',
      path.join(framesDir, 'frame_%06d.png'),
    ], 'ffmpeg 輸出確定性透明 PNG 序列');
    frameCount = fs.readdirSync(framesDir).filter((f) => f.endsWith('.png')).length;
  }

  // 3. Optional transparent video export (VP9 WebM / ProRes 4444 MOV)
  let alphaWebm = null;
  let alphaMov = null;
  if (toAlpha === 'vp9' || toAlpha === 'both') {
    alphaWebm = path.join(outDir, 'presenter_alpha.webm');
    const args = [
      '-y', ...inputArgsFor(inPath),
      '-vf', `${keyFilter},fps=${fps}${scaleFilter}`,
      '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-crf', '24', '-b:v', '0',
    ];
    if (meta.hasAudio) args.push('-c:a', 'libopus', '-b:a', '128k');
    else args.push('-an');
    args.push(alphaWebm);
    runOrThrow('ffmpeg', args, 'ffmpeg 輸出 VP9 透明 WebM');
  }
  if (toAlpha === 'prores' || toAlpha === 'both') {
    alphaMov = path.join(outDir, 'presenter_alpha.mov');
    const args = [
      '-y', ...inputArgsFor(inPath),
      '-vf', `${keyFilter},fps=${fps}${scaleFilter}`,
      '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le',
    ];
    if (meta.hasAudio) args.push('-c:a', 'pcm_s16le', '-ar', '48000');
    else args.push('-an');
    args.push(alphaMov);
    runOrThrow('ffmpeg', args, 'ffmpeg 輸出 ProRes 4444 透明 MOV');
  }

  const manifest = {
    version: '6.3.0',
    source: inPath,
    sourceMeta: meta,
    fps,
    frameCount,
    hasAlphaOutput: !!(keyOpt || meta.hasAlpha),
    chromaKey: keyOpt || 'none',
    voiceWav,
    rmsJson,
    framesDir,
    alphaWebm,
    alphaMov,
  };
  const manifestPath = path.join(outDir, 'presenter_manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(compact ? JSON.stringify(manifest) : JSON.stringify(manifest, null, 2));
}

function parseHexToFFmpegColor(hex) {
  const clean = String(hex || '#5b8cff').trim().replace(/^#|^0x/, '');
  return '0x' + (clean.length === 6 ? clean : '5b8cff');
}

function cmdComposite(rest) {
  const mode = flag(rest, '--mode', 'pip-circle');
  const bgPath = flag(rest, '--bg', null);
  const presenterPath = flag(rest, '--presenter', null);
  const overlayPath = flag(rest, '--overlay', null);
  const outPath = flag(rest, '--out', null);
  const anchor = flag(rest, '--anchor', 'br');
  const pipSize = Number(flag(rest, '--size', '260'));
  const borderWidth = Number(flag(rest, '--border-width', '5'));
  const borderColor = parseHexToFFmpegColor(flag(rest, '--border-color', '#5b8cff'));
  const bgColor = parseHexToFFmpegColor(flag(rest, '--bg-color', '#0e1118'));
  const focusY = Number(flag(rest, '--focus-y', '0.20'));
  const keyOpt = flag(rest, '--key', null);
  const similarity = Number(flag(rest, '--similarity', '0.14'));
  const blend = Number(flag(rest, '--blend', '0.08'));
  const audioSrc = flag(rest, '--audio', 'auto');
  const crf = Number(flag(rest, '--crf', '18'));
  const compact = hasFlag(rest, '--compact');

  if (!outPath) {
    console.error('用法: node scripts/presenter_prep.mjs composite --mode pip-circle|pip-squircle|bg-host|split-left|split-right --presenter <avatar.mp4> [--bg <main.mp4> | --overlay <mg_alpha.webm>] --out <out.mp4>');
    process.exit(1);
  }
  const absOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });

  const commonEncode = [
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(crf), '-preset', 'medium',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-movflags', '+faststart',
  ];

  // Mode A: bg-host (HeyGen presenter on BOTTOM + transparent MG overlay on TOP)
  if (mode === 'bg-host') {
    if (!presenterPath || !overlayPath) {
      throw new Error('bg-host 模式必須提供 --presenter <人物影片> 與 --overlay <透明MG影片>');
    }
    const pAbs = path.resolve(presenterPath);
    const oAbs = path.resolve(overlayPath);
    const pMeta = probeMedia(pAbs);
    const oMeta = probeMedia(oAbs);
    const W = Number(flag(rest, '--width', String(oMeta.width || pMeta.width || 1280)));
    const H = Number(flag(rest, '--height', String(oMeta.height || pMeta.height || 720)));
    const scrim = flag(rest, '--scrim', '0') === '1';

    const pChain = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})/2:(ih-${H})*${focusY}${scrim ? ',eq=brightness=-0.06:saturation=0.92' : ''},setsar=1[base]`;
    const oChain = `[1:v]scale=${W}:${H},format=rgba[ov]`;
    const filter = `${pChain};${oChain};[base][ov]overlay=0:0:shortest=1:format=auto[vout]`;

    const lnOpts = parseLoudnormFlags(rest);
    const args = ['-y', ...inputArgsFor(pAbs), ...inputArgsFor(oAbs), '-filter_complex', filter, '-map', '[vout]'];
    let loudnormInfo = { mode: 'none' };
    if (pMeta.hasAudio && audioSrc !== 'overlay') {
      loudnormInfo = buildLoudnormFilter('ffmpeg', pAbs, lnOpts);
      args.push('-map', '0:a:0');
      if (loudnormInfo.filter) args.push('-af', loudnormInfo.filter);
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
    } else if (oMeta.hasAudio) {
      loudnormInfo = buildLoudnormFilter('ffmpeg', oAbs, lnOpts);
      args.push('-map', '1:a:0');
      if (loudnormInfo.filter) args.push('-af', loudnormInfo.filter);
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
    } else {
      args.push('-an');
    }
    args.push(...commonEncode, absOut);
    runOrThrow('ffmpeg', args, 'ffmpeg bg-host 合成');
    const outMeta = probeMedia(absOut);
    const res = { ok: true, mode, out: absOut, loudnorm: loudnormInfo, meta: outMeta };
    console.log(compact ? JSON.stringify(res) : JSON.stringify(res, null, 2));
    return;
  }

  // Modes requiring --bg and --presenter
  if (!bgPath || !presenterPath) {
    throw new Error(`${mode} 模式必須提供 --bg <主影片> 與 --presenter <人物影片>`);
  }
  const bAbs = path.resolve(bgPath);
  const pAbs = path.resolve(presenterPath);
  const bMeta = probeMedia(bAbs);
  const pMeta = probeMedia(pAbs);
  const W = bMeta.width || 1280;
  const H = bMeta.height || 720;
  const isVertical = H > W;
  const keyF = keyOpt ? `${buildKeyFilter(keyOpt, similarity, blend, true)},` : 'format=rgba,';

  let filter = '';
  if (mode === 'split-left' || mode === 'split-right') {
    const pad = Math.round(Math.min(W, H) * 0.025);
    const splitW = Math.round(W * 0.36) - Math.round(pad * 1.5);
    const splitH = H - pad * 2;
    const mgW = W - splitW - pad * 3;
    const mgH = splitH;
    const pX = mode === 'split-left' ? pad : pad * 2 + mgW;
    const mX = mode === 'split-left' ? pad * 2 + splitW : pad;
    filter = [
      `color=c=${bgColor}:s=${W}x${H}:r=${bMeta.fps || 30}[canvas]`,
      `[0:v]scale=${mgW}:${mgH}:force_original_aspect_ratio=decrease,pad=${mgW}:${mgH}:(ow-iw)/2:(oh-ih)/2:color=${bgColor},setsar=1[mg]`,
      `[1:v]${keyF}scale=${splitW}:${splitH}:force_original_aspect_ratio=increase,crop=${splitW}:${splitH}:(iw-${splitW})/2:(ih-${splitH})*${focusY},setsar=1[pres]`,
      `[canvas][mg]overlay=${mX}:${pad}:shortest=1[s1]`,
      `[s1][pres]overlay=${pX}:${pad}:shortest=1[vout]`,
    ].join(';');
  } else {
    // pip-circle or pip-squircle
    const S = Math.max(96, pipSize - (pipSize % 2));
    const B = Math.max(0, borderWidth);
    const inner = Math.max(64, S - B * 2);
    const defaultMx = isVertical ? Math.round(W * 0.16) : Math.round(W * 0.045);
    const defaultMy = isVertical ? Math.round(H * 0.22) : Math.round(H * 0.155);
    const mx = Number(flag(rest, '--margin-x', String(defaultMx)));
    const my = Number(flag(rest, '--margin-y', String(defaultMy)));
    const isLeft = anchor === 'tl' || anchor === 'bl';
    const isTop = anchor === 'tl' || anchor === 'tr';
    const ox = isLeft ? mx : W - mx - S;
    const oy = isTop ? my : H - my - S;

    const isCircle = mode === 'pip-circle';
    const rad = isCircle ? Math.round(inner / 2) : Math.round(inner * 0.18);
    const radOut = isCircle ? Math.round(S / 2) : Math.round(S * 0.18);

    const alphaExprInner = isCircle
      ? `if(lte(hypot(X-W/2\\,Y-H/2)\\,${rad - 1.5})\\,alpha(X\\,Y)\\,if(lt(hypot(X-W/2\\,Y-H/2)\\,${rad})\\,alpha(X\\,Y)*(${rad}-hypot(X-W/2\\,Y-H/2))/1.5\\,0))`
      : `if(lte(hypot(max(abs(X-W/2)-(W/2-${rad})\\,0)\\,max(abs(Y-H/2)-(H/2-${rad})\\,0))\\,${rad - 1.5})\\,alpha(X\\,Y)\\,if(lt(hypot(max(abs(X-W/2)-(W/2-${rad})\\,0)\\,max(abs(Y-H/2)-(H/2-${rad})\\,0))\\,${rad})\\,alpha(X\\,Y)*(${rad}-hypot(max(abs(X-W/2)-(W/2-${rad})\\,0)\\,max(abs(Y-H/2)-(H/2-${rad})\\,0)))/1.5\\,0))`;

    const alphaExprRing = isCircle
      ? `if(lte(hypot(X-W/2\\,Y-H/2)\\,${radOut - 1.5})\\,255\\,if(lt(hypot(X-W/2\\,Y-H/2)\\,${radOut})\\,255*(${radOut}-hypot(X-W/2\\,Y-H/2))/1.5\\,0))`
      : `if(lte(hypot(max(abs(X-W/2)-(W/2-${radOut})\\,0)\\,max(abs(Y-H/2)-(H/2-${radOut})\\,0))\\,${radOut - 1.5})\\,255\\,if(lt(hypot(max(abs(X-W/2)-(W/2-${radOut})\\,0)\\,max(abs(Y-H/2)-(H/2-${radOut})\\,0))\\,${radOut})\\,255*(${radOut}-hypot(max(abs(X-W/2)-(W/2-${radOut})\\,0)\\,max(abs(Y-H/2)-(H/2-${radOut})\\,0)))/1.5\\,0))`;

    filter = [
      `color=c=${borderColor}:s=${S}x${S}:r=${bMeta.fps || 30},format=rgba,geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':a='${alphaExprRing}'[ring]`,
      `[1:v]${keyF}scale=${inner}:${inner}:force_original_aspect_ratio=increase,crop=${inner}:${inner}:(iw-${inner})/2:(ih-${inner})*${focusY},geq=r='r(X\\,Y)':g='g(X\\,Y)':b='b(X\\,Y)':a='${alphaExprInner}'[face]`,
      `[ring][face]overlay=${B}:${B}:shortest=1[pip]`,
      `[0:v][pip]overlay=${ox}:${oy}:shortest=1[vout]`,
    ].join(';');
  }

  const lnOpts = parseLoudnormFlags(rest);
  const args = ['-y', ...inputArgsFor(bAbs), ...inputArgsFor(pAbs), '-filter_complex', filter, '-map', '[vout]'];
  let loudnormInfo = { mode: 'none' };
  if (audioSrc === 'mix' && bMeta.hasAudio && pMeta.hasAudio) {
    loudnormInfo = buildLoudnormFilter('ffmpeg', null, lnOpts);
    const mixSuffix = loudnormInfo.filter ? `,${loudnormInfo.filter}` : '';
    args[args.indexOf(filter)] = `${filter};[0:a][1:a]amix=inputs=2:duration=shortest:dropout_transition=2:normalize=0${mixSuffix}[aout]`;
    args.push('-map', '[aout]', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
  } else if ((audioSrc === 'presenter' || (audioSrc === 'auto' && pMeta.hasAudio)) && pMeta.hasAudio) {
    loudnormInfo = buildLoudnormFilter('ffmpeg', pAbs, lnOpts);
    args.push('-map', '1:a:0');
    if (loudnormInfo.filter) args.push('-af', loudnormInfo.filter);
    args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
  } else if (bMeta.hasAudio) {
    loudnormInfo = buildLoudnormFilter('ffmpeg', bAbs, lnOpts);
    args.push('-map', '0:a:0');
    if (loudnormInfo.filter) args.push('-af', loudnormInfo.filter);
    args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
  } else {
    args.push('-an');
  }
  args.push(...commonEncode, absOut);

  runOrThrow('ffmpeg', args, `ffmpeg ${mode} 合成`);
  const outMeta = probeMedia(absOut);
  const res = { ok: true, mode, out: absOut, loudnorm: loudnormInfo, meta: outMeta };
  console.log(compact ? JSON.stringify(res) : JSON.stringify(res, null, 2));
}

const [, , sub, ...rest] = process.argv;
try {
  if (sub === 'prep') cmdPrep(rest);
  else if (sub === 'composite') cmdComposite(rest);
  else {
    console.log(`用法：
  node scripts/presenter_prep.mjs prep <inputVideo> --out-dir <dir> [--key green|blue|#HEX] [--fps 30] [--to-frames] [--to-alpha vp9|prores|both] [--compact]
  node scripts/presenter_prep.mjs composite --mode pip-circle|pip-squircle|bg-host|split-left|split-right --presenter <avatar> [--bg <main.mp4> | --overlay <alpha.webm>] --out <out.mp4> [--compact]`);
    process.exit(sub ? 1 : 0);
  }
} catch (err) {
  console.error(err.message || String(err));
  process.exit(1);
}
