#!/usr/bin/env node
/**
 * render_cdp_parallel.mjs
 * programmatic-video-studio 通用多線程無頭 Chrome CDP -> FFmpeg 高速確定性算片引擎（零依賴）
 *
 * 特色：
 *   - 預設採用高品質 JPEG (`image/jpeg`, q=0.97) 經 FFmpeg `-vcodec mjpeg` 管線直出 H.264，
 *     徹底根治豐富版畫／紙紋畫面在 Node 24 CDP WebSocket 傳輸多 MB PNG 時的卡死問題，同時提速 2–3×
 *   - 支援三種模式：
 *       snapshots : 批次擷取關鍵幀圖卡 ＋ 隨機跨段跳幀 SHA-256 位元一致性驗證
 *       pilot     : 快速渲染指定區段（預設 F0..F385）並混入音軌
 *       full      : 多 Worker 並行分段算繪 ＋ FFmpeg 無損 concat ＋ 48kHz 立體聲 AAC 封裝
 *   - 每次啟動無頭 Chrome 的臨時 `--user-data-dir` 一律建於系統 %TEMP% 並於 finally {} 自動清理
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildLoudnormFilter, parseLoudnormFlags } from './audio_loudnorm.mjs';

function findFfmpeg() {
  const candidates = [
    process.env.FFMPEG_BIN,
    'C:\\Users\\user\\ffmpeg\\bin\\ffmpeg.exe',
    'ffmpeg',
  ].filter(Boolean);
  for (const p of candidates) {
    if (p === 'ffmpeg' || fs.existsSync(p)) return p;
  }
  return 'ffmpeg';
}

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    // Windows
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('找不到本機 Chrome 或 Edge 瀏覽器，請安裝 Google Chrome 或設定環境變數 CHROME_PATH。');
}

const FFMPEG_BIN = findFfmpeg();

function flag(argv, name, fallback = null) {
  const idx = argv.indexOf(name);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
}
function hasFlag(argv, name) {
  return argv.includes(name);
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitForTarget(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`CDP target timeout on port ${port}`);
}

async function openChromeSession(htmlUrl, port, width = 1920, height = 1080, extraQuery = '') {
  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-cdp-'));
  const proc = spawn(browserPath, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--allow-file-access-from-files',
    'about:blank',
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    const wsUrl = await waitForTarget(port);
    cdp = new CDPClient(wsUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    const q = ['render=1', extraQuery].filter(Boolean).join('&');
    const sep = htmlUrl.includes('?') ? '&' : '?';
    await cdp.send('Page.navigate', { url: `${htmlUrl}${sep}${q}` });

    const deadline = Date.now() + 30000;
    let isReady = false;
    while (Date.now() < deadline) {
      const r = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.__VIDEO_READY__ && typeof window.renderFrame === "function")',
        returnByValue: true,
      });
      if (r.result && r.result.value === true) { isReady = true; break; }
      await new Promise((res) => setTimeout(res, 100));
    }
    if (!isReady) throw new Error('頁面未在時限內宣告 window.__VIDEO_READY__ = true');
    return { proc, cdp, userDataDir };
  } catch (err) {
    if (cdp) cdp.close();
    try { proc.kill(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    throw err;
  }
}

async function closeSession(sess) {
  if (!sess) return;
  try { sess.cdp.close(); } catch {}
  try { sess.proc.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 250));
  try { fs.rmSync(sess.userDataDir, { recursive: true, force: true }); } catch {}
}

async function grabCanvasFrame(cdp, frame, canvasId = 'stage', mime = 'image/jpeg', quality = 0.97) {
  const safeId = JSON.stringify(canvasId);
  const expr = mime === 'image/png'
    ? `(() => { window.renderFrame(${frame}); const c = document.getElementById(${safeId}) || document.querySelector('canvas'); return c.toDataURL('image/png'); })()`
    : `(() => { window.renderFrame(${frame}); const c = document.getElementById(${safeId}) || document.querySelector('canvas'); return c.toDataURL('image/jpeg', ${quality}); })()`;
  const res = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true });
  if (res.exceptionDetails) {
    throw new Error(`Frame ${frame} JS 錯誤: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
  }
  const dataUrl = res.result && res.result.value;
  if (!dataUrl) throw new Error(`Frame ${frame} 未取得 canvas 影像`);
  const prefix = `data:${mime};base64,`;
  return Buffer.from(dataUrl.slice(prefix.length), 'base64');
}

async function detectTotalFrames(cdp) {
  const r = await cdp.send('Runtime.evaluate', {
    expression: 'Number(window.TOTAL_FRAMES || (window.__VIDEO_META__ && window.__VIDEO_META__.totalFrames) || 0)',
    returnByValue: true,
  });
  return Number(r.result?.value || 0);
}

async function renderRangeToMp4(opts) {
  const { htmlUrl, startF, endF, outMp4, port, label, width, height, fps, canvasId, mime, quality, crf, query } = opts;
  const sess = await openChromeSession(htmlUrl, port, width, height, query);
  const vcodec = mime === 'image/png' ? 'png' : 'mjpeg';
  const ffArgs = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-vcodec', vcodec, '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf),
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    outMp4,
  ];
  const ff = spawn(FFMPEG_BIN, ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (d) => { ffErr += d.toString(); });

  const total = endF - startF + 1;
  const t0 = Date.now();
  try {
    for (let f = startF; f <= endF; f++) {
      const buf = await grabCanvasFrame(sess.cdp, f, canvasId, mime, quality);
      if (!ff.stdin.write(buf)) {
        await new Promise((r) => ff.stdin.once('drain', r));
      }
      const done = f - startF + 1;
      if (done % 150 === 0 || f === endF) {
        const dt = ((Date.now() - t0) / 1000).toFixed(1);
        const speed = (done / Math.max(0.1, (Date.now() - t0) / 1000)).toFixed(1);
        console.log(`[${label}] ${done}/${total} frames (F${f}) · ${dt}s (${speed} fps)`);
      }
    }
    ff.stdin.end();
    const exitCode = await new Promise((resolve) => ff.on('close', resolve));
    if (exitCode !== 0) throw new Error(`FFmpeg 退出碼 ${exitCode}: ${ffErr}`);
  } finally {
    await closeSession(sess);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2 || hasFlag(args, '--help') || hasFlag(args, '-h')) {
    console.log(`用法：node scripts/render_cdp_parallel.mjs <snapshots|pilot|full> <index.html> [參數]
  snapshots <htmlPath> --out <dir> --frames 22,54,300 [--fmt jpeg|png] [--check-determinism] [--canvas-id stage]
  pilot     <htmlPath> --out <pilot.mp4> [--audio master.wav] [--start 0] [--end 385] [--fps 30] [--width 1920] [--height 1080]
  full      <htmlPath> --out <final.mp4> [--audio master.wav] [--frames 4140] [--workers 4] [--fps 30] [--crf 17]`);
    process.exit(0);
  }

  const cmd = args[0];
  const htmlPath = path.resolve(args[1]);
  const htmlUrl = pathToFileURL(htmlPath).href;
  const width = Number(flag(args, '--width', '1920'));
  const height = Number(flag(args, '--height', '1080'));
  const fps = Number(flag(args, '--fps', '30'));
  const crf = Number(flag(args, '--crf', '17'));
  const canvasId = flag(args, '--canvas-id', 'stage');
  const query = flag(args, '--query', '');
  const fmt = flag(args, '--fmt', 'jpeg').toLowerCase();
  const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
  const quality = Number(flag(args, '--quality', '0.97'));
  const basePort = Number(flag(args, '--port', '9440'));

  if (cmd === 'snapshots') {
    const outDir = path.resolve(flag(args, '--out', args[2] || 'snapshots'));
    const framesArg = flag(args, '--frames', args[3] || '0,60,180');
    const frames = framesArg.split(',').map((s) => Number(s.trim())).filter((n) => !Number.isNaN(n));
    const checkDet = hasFlag(args, '--check-determinism') || !hasFlag(args, '--no-determinism');
    fs.mkdirSync(outDir, { recursive: true });

    const sess = await openChromeSession(htmlUrl, basePort, width, height, query);
    try {
      const ext = mime === 'image/png' ? 'png' : 'jpg';
      for (const f of frames) {
        const buf = await grabCanvasFrame(sess.cdp, f, canvasId, mime, quality);
        const p = path.join(outDir, `spot_F${String(f).padStart(4, '0')}.${ext}`);
        fs.writeFileSync(p, buf);
        console.log(`[SNAP OK] F${f} -> ${p}`);
      }
      if (checkDet && frames.length >= 2) {
        const targetF = frames[Math.floor(frames.length / 2)];
        const jumpA = frames[frames.length - 1];
        const jumpB = frames[0];
        const h1 = crypto.createHash('sha256').update(await grabCanvasFrame(sess.cdp, targetF, canvasId, mime, quality)).digest('hex');
        await grabCanvasFrame(sess.cdp, jumpA, canvasId, mime, quality);
        await grabCanvasFrame(sess.cdp, jumpB, canvasId, mime, quality);
        const h2 = crypto.createHash('sha256').update(await grabCanvasFrame(sess.cdp, targetF, canvasId, mime, quality)).digest('hex');
        console.log(`[DETERMINISM] F${targetF} sha256 match=${h1 === h2} (${h1.slice(0, 16)})`);
        if (h1 !== h2) process.exit(1);
      }
    } finally {
      await closeSession(sess);
    }
    return;
  }

  if (cmd === 'pilot') {
    const outMp4 = path.resolve(flag(args, '--out', args[2] || 'pilot.mp4'));
    const audioWav = flag(args, '--audio', null);
    const startF = Number(flag(args, '--start', '0'));
    const endF = Number(flag(args, '--end', '385'));
    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    const tmpVid = audioWav ? `${outMp4}.video_only.mp4` : outMp4;

    await renderRangeToMp4({ htmlUrl, startF, endF, outMp4: tmpVid, port: basePort, label: 'PILOT', width, height, fps, canvasId, mime, quality, crf, query });

    if (audioWav) {
      const durSec = ((endF - startF + 1) / fps).toFixed(3);
      const ssSec = (startF / fps).toFixed(3);
      const audioAbs = path.resolve(audioWav);
      const lnOpts = parseLoudnormFlags(args);
      const ln = buildLoudnormFilter(FFMPEG_BIN, audioAbs, { ...lnOpts, ss: ssSec, duration: durSec });
      if (ln.filter) console.log(`[AUDIO LOUDNORM] ${ln.mode} -> target ${ln.targetLufs} LUFS / ${ln.truePeak} dBTP`);
      const pilotMuxArgs = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', tmpVid, '-ss', ssSec, '-i', audioAbs,
        '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy',
      ];
      if (ln.filter) pilotMuxArgs.push('-af', ln.filter);
      pilotMuxArgs.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', durSec, '-movflags', '+faststart', outMp4);
      const mux = spawnSync(FFMPEG_BIN, pilotMuxArgs, { encoding: 'utf8' });
      fs.rmSync(tmpVid, { force: true });
      if (mux.status !== 0) throw new Error(`音畫封裝失敗: ${mux.stderr}`);
    }
    console.log(`[PILOT DONE] ${outMp4}`);
    return;
  }

  if (cmd === 'full') {
    const outMp4 = path.resolve(flag(args, '--out', args[2] || 'final.mp4'));
    const audioWav = flag(args, '--audio', null);
    const workers = Math.max(1, Number(flag(args, '--workers', '4')));
    let totalFrames = Number(flag(args, '--frames', '0'));

    if (totalFrames <= 0) {
      const probe = await openChromeSession(htmlUrl, basePort, width, height, query);
      try { totalFrames = await detectTotalFrames(probe.cdp); }
      finally { await closeSession(probe); }
    }
    if (totalFrames <= 0) throw new Error('請指定 --frames <總幀數> 或在頁面設定 window.TOTAL_FRAMES');

    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pvs-chunks-'));
    const chunkSize = Math.ceil(totalFrames / workers);

    try {
      const jobs = [];
      const chunkFiles = [];
      for (let i = 0; i < workers; i++) {
        const s = i * chunkSize;
        const e = Math.min(totalFrames - 1, (i + 1) * chunkSize - 1);
        if (s > e) break;
        const cf = path.join(tmpDir, `chunk_${i}.mp4`);
        chunkFiles.push(cf);
        jobs.push(renderRangeToMp4({
          htmlUrl, startF: s, endF: e, outMp4: cf,
          port: basePort + i * 2, label: `W${i}`,
          width, height, fps, canvasId, mime, quality, crf, query,
        }));
      }
      const tStart = Date.now();
      await Promise.all(jobs);
      console.log(`[ALL CHUNKS DONE] ${((Date.now() - tStart) / 1000).toFixed(1)}s`);

      const listTxt = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(listTxt, chunkFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'utf8');

      const muxArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listTxt];
      if (audioWav) {
        const audioAbs = path.resolve(audioWav);
        const lnOpts = parseLoudnormFlags(args);
        const ln = buildLoudnormFilter(FFMPEG_BIN, audioAbs, lnOpts);
        if (ln.filter) console.log(`[AUDIO LOUDNORM] ${ln.mode} -> target ${ln.targetLufs} LUFS / ${ln.truePeak} dBTP`);
        muxArgs.push('-i', audioAbs, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy');
        if (ln.filter) muxArgs.push('-af', ln.filter);
        muxArgs.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest');
      } else {
        muxArgs.push('-c:v', 'copy');
      }
      muxArgs.push('-movflags', '+faststart', outMp4);

      const mux = spawnSync(FFMPEG_BIN, muxArgs, { encoding: 'utf8' });
      if (mux.status !== 0) throw new Error(`最終合併封裝失敗: ${mux.stderr}`);
      console.log(`[FULL VIDEO DONE] ${outMp4}`);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
    return;
  }

  throw new Error(`不支援的模式: ${cmd}（請使用 snapshots | pilot | full）`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
