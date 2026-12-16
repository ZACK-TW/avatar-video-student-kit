#!/usr/bin/env node
/**
 * pointcloud_render_qa.mjs (v3)
 * 零第三方依賴（純 Node 22/24 內建 API + 本機 Chrome/Edge + FFmpeg）的點雲與 3DGS 離線 GPU 渲染與自動化品質檢驗工具
 *
 * 綜合整合 golden-temple / shanshui / cook / turbo-render / web2mp4 / kinograph / spacebunny / lucatrevisanii 最佳實踐：
 *  1. snap        : 單張／全 10 預設靜圖（5×2 聯絡表）＋確定性 SHA-256 跳幀檢驗＋支援 --render-mode splats
 *  2. render      : GPU BT.709 YUV 4:2:0 Triple-PBO 非阻塞串流算片＋支援 --workers N 多實例並行＋--with-audio 程式合成原聲混音
 *  3. render-film : 單指令輸出完整多幕編程式短片（FilmTimeline 跨鏡頭解構轉場＋同步立體聲原聲配樂）
 *  4. qa          : 影片四合一自動取證（pops / jumps / holds / 4x4 Luma Flicker / 光流 MC Shimmer / HSV 飽和度）
 *  5. camcheck    : 純 CPU 檢查全部 10 預設運鏡速度、加速度與角加速度平順度
 *  6. audit       : 無 GPU 靜態與數學自檢（3DGS 正定性/PLY/SPLAT/CountingSort + MP4 Muxer + 禁止 Math.random/CDN 掃描）
 *  7. side-by-side: 左右並排視覺對照圖（例如 Points vs 3DGS Splats 或 Round 前後對照）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { runFullCheck as runGlslAudit } from './glsl_tools.mjs';
import { runEvalCheck } from './check_evals.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const LIB_REL = fs.existsSync(path.join(ROOT, 'assets', 'lib')) ? path.join('assets', 'lib') : 'lib';
const LIB_DIR = path.join(ROOT, LIB_REL);
const STUDIO_REL = fs.existsSync(path.join(ROOT, 'assets', 'examples', '05-cinematic-pointcloud-studio.html'))
  ? 'assets/examples/05-cinematic-pointcloud-studio.html'
  : 'prototypes/05-cinematic-pointcloud-studio.html';
const DIORAMA_REL = 'assets/examples/06-paper-diorama-3d-studio.html';
const GALLERY_REL = fs.existsSync(path.join(ROOT, 'assets', 'examples', 'artistic-gallery.html'))
  ? 'assets/examples/artistic-gallery.html'
  : 'prototypes/04-unified-studio-showcase.html';

function parseCli(argv) {
  const cmd = argv[0] || 'help';
  const opts = { _: [] };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const nxt = argv[i + 1];
      if (!nxt || nxt.startsWith('--')) opts[k] = true;
      else { opts[k] = nxt; i++; }
    } else {
      opts._.push(a);
    }
  }
  return { cmd, opts };
}

function findBrowser() {
  if (process.env.CHROME && fs.existsSync(process.env.CHROME)) return process.env.CHROME;
  const list = [];
  if (process.platform === 'win32') {
    for (const r of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA, 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean)) {
      list.push(
        path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(r, 'Chromium', 'Application', 'chrome.exe')
      );
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  const hit = list.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } });
  if (!hit) throw new Error('找不到 Chrome / Edge，請設定環境變數 CHROME');
  return hit;
}

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

function startLocalServer(rootDir, handlers = {}, extraMounts = {}) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.ttc': 'font/collection',
    '.splat': 'application/octet-stream',
    '.ply': 'application/octet-stream'
  };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      const u = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && handlers[u.pathname]) {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => handlers[u.pathname](Buffer.concat(chunks), u, res));
        return;
      }
      const pathname = decodeURIComponent(u.pathname);
      let baseDir = rootDir;
      let rel = pathname.replace(/^\/+/, '');
      for (const [prefix, dir] of Object.entries(extraMounts || {})) {
        if (pathname.startsWith(prefix)) {
          baseDir = path.resolve(dir);
          rel = pathname.slice(prefix.length).replace(/^\/+/, '');
          break;
        }
      }
      const full = path.resolve(baseDir, rel);
      if (!full.startsWith(baseDir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); return res.end('Not found');
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(full).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

async function launchCDP({ width, height, profileDir }) {
  const chromeBin = findBrowser();
  const dbgPort = await freePort();
  fs.mkdirSync(profileDir, { recursive: true });
  const angle = process.env.ANGLE || (process.platform === 'win32' ? 'd3d11' : '');
  const args = [
    '--headless=new',
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${width},${height}`,
    '--force-device-scale-factor=1',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--disable-gpu-watchdog',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--no-first-run',
    '--no-default-browser-check',
    ...(angle ? [`--use-angle=${angle}`] : []),
    'about:blank'
  ];

  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderrTail = '';
  proc.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString()).slice(-2000); });

  let target = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!target) {
    proc.kill();
    throw new Error('無法連線至 Headless Chrome CDP:\n' + stderrTail);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let seq = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  };

  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = seq++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const errors = [];
  on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    errors.push(d.exception?.description || d.text || JSON.stringify(p));
  });
  on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') errors.push((p.args || []).map((a) => a.value || a.description || '').join(' '));
  });

  const evaluate = async (expression, awaitPromise = true) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) {
      throw new Error('Page Eval Error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result?.value;
  };

  const navigateAndWait = async (url) => {
    await send('Page.navigate', { url });
    for (let i = 0; i < 120; i++) {
      const ready = await evaluate('Boolean(window.__VIDEO_READY__)').catch(() => false);
      if (ready) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('頁面載入逾時，未偵測到 window.__VIDEO_READY__。錯誤：' + errors.join('; '));
  };

  const capturePng = async () => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(data, 'base64');
  };

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill(); } catch {}
    await new Promise((r) => setTimeout(r, 120));
  };

  return { send, evaluate, navigateAndWait, capturePng, errors, close };
}

// =========================================================================
// 子命令 1：snap（靜圖輸出＋5x2/4x2 聯絡表＋確定性檢驗＋支援 --render-mode）
// =========================================================================
async function cmdSnap(opts) {
  const w = Number(opts.w || 1280);
  const h = Number(opts.h || 720);
  const spp = Number(opts.spp || 4);
  const frame = Number(opts.frame ?? 120);
  const frames = Number(opts.frames || 240);
  const palette = opts.palette || 'native';
  const renderMode = opts['render-mode'] || '';
  const profileDir = path.join(os.tmpdir(), `artistic-video-pc-snap-${process.pid}`);

  const { srv, port } = await startLocalServer(ROOT);
  const cdp = await launchCDP({ width: w, height: h, profileDir });

  try {
    const firstPreset = opts.preset || 'sunset-harbor-city';
    const modeParam = renderMode ? `&renderMode=${encodeURIComponent(renderMode)}` : '';
    const url = `http://127.0.0.1:${port}/${STUDIO_REL}?preset=${encodeURIComponent(firstPreset)}&palette=${encodeURIComponent(palette)}${modeParam}&frame=${frame}&frames=${frames}&spp=${spp}&w=${w}&h=${h}&hud=0`;
    await cdp.navigateAndWait(url);

    const presets = opts.all
      ? await cdp.evaluate('Object.keys(window.POINTCLOUD_PRESETS)')
      : [firstPreset];

    const outPaths = [];
    const outArg = opts.out || (opts.all ? 'out/pointcloud_stills' : `out/${firstPreset}_f${frame}.png`);

    for (const p of presets) {
      const modeExpr = renderMode ? `window.setRenderMode(${JSON.stringify(renderMode)}); ` : '';
      const info = await cdp.evaluate(`window.setPreset(${JSON.stringify(p)}); ${modeExpr}window.renderFrame(${frame}, { spp: ${spp} });`);
      const png = await cdp.capturePng();
      const targetFile = opts.all
        ? path.resolve(ROOT, outArg, `${p}.png`)
        : path.resolve(ROOT, outArg);
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, png);
      outPaths.push(targetFile);
      console.log(`[SNAP] ${p.padEnd(22)} | ${info.renderMode.padEnd(6)} | ${w}x${h} | SPP ${info.spp} | HDR=${info.hdrFloat} | EDL=${Number(info.edlStrength || 0).toFixed(2)} | ${info.pointCount} pts -> ${targetFile}`);
    }

    if (opts['check-determinism']) {
      const modeExpr = renderMode ? `window.setRenderMode(${JSON.stringify(renderMode)}); ` : '';
      await cdp.evaluate(`window.setPreset(${JSON.stringify(presets[0])}); ${modeExpr}window.renderFrame(0, { spp: ${spp} }); window.renderFrame(${frame}, { spp: ${spp} });`);
      const a = await cdp.capturePng();
      await cdp.evaluate(`window.renderFrame(30, { spp: ${spp} }); window.renderFrame(${frame}, { spp: ${spp} });`);
      const b = await cdp.capturePng();
      const ha = crypto.createHash('sha256').update(a).digest('hex');
      const hb = crypto.createHash('sha256').update(b).digest('hex');
      const ok = ha === hb;
      console.log(`[DETERMINISM] ${presets[0]} F0->F${frame}->F30->F${frame}: ${ok ? 'PASS (bit-identical)' : 'FAIL'} (${ha.slice(0, 12)} vs ${hb.slice(0, 12)})`);
      if (!ok) process.exitCode = 1;
    }

    if (opts.sheet && outPaths.length > 1) {
      const sheetOut = path.resolve(ROOT, typeof opts.sheet === 'string' ? opts.sheet : path.join(outArg, 'contact_sheet.jpg'));
      fs.mkdirSync(path.dirname(sheetOut), { recursive: true });
      const cols = outPaths.length === 10 ? 5 : Math.min(4, outPaths.length);
      const rows = Math.ceil(outPaths.length / cols);
      const tileW = cols === 5 ? 512 : 640;
      const tileH = cols === 5 ? 288 : 360;
      const ffArgs = ['-hide_banner', '-loglevel', 'error', '-y'];
      for (const p of outPaths) ffArgs.push('-i', p);
      const fc = outPaths.map((_, i) => `[${i}:v]scale=${tileW}:${tileH}[v${i}]`).join(';')
        + ';' + outPaths.map((_, i) => `[v${i}]`).join('')
        + `xstack=inputs=${outPaths.length}:fill=0x0c0e13:layout=`
        + outPaths.map((_, i) => `${(i % cols) * tileW}_${Math.floor(i / cols) * tileH}`).join('|')
        + '[out]';
      ffArgs.push('-filter_complex', fc, '-map', '[out]', '-frames:v', '1', '-q:v', '2', sheetOut);
      const r = spawnSync('ffmpeg', ffArgs, { encoding: 'utf8' });
      if (r.status === 0) console.log(`[SHEET] ${cols}x${rows} contact sheet -> ${sheetOut}`);
      else console.error('[SHEET ERR]', r.stderr);
    }

    if (cdp.errors.length) {
      console.error('[PAGE ERRORS]', cdp.errors);
      process.exitCode = 1;
    }
  } finally {
    await cdp.close();
    srv.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }); } catch {}
  }
}

// 單一 Chrome Worker 算片片段（支援 Triple-PBO 非阻塞回讀＋單鏡、多幕或 v4 Storyboard 一次成片）
async function renderChunkWorker({ workerIdx, w, h, fps, spp, frames, from, to, crf, fast, preset, palette, renderMode, filmMode, storyboardPath, usePbo, outPath, audioWavPath }) {
  const ffArgs = [
    '-hide_banner', '-loglevel', 'warning', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-s', `${w}x${h}`, '-r', String(fps), '-i', '-'
  ];
  if (audioWavPath) ffArgs.push('-i', audioWavPath);
  ffArgs.push(
    '-c:v', 'libx264', '-preset', fast ? 'veryfast' : 'slow', '-crf', String(crf), '-tune', 'film',
    '-profile:v', 'high', '-x264-params', 'open-gop=0',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1'
  );
  if (audioWavPath) ffArgs.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
  ffArgs.push('-movflags', '+faststart', outPath);

  const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });

  let received = 0;
  let doneResolve;
  const donePromise = new Promise((r) => { doneResolve = r; });

  const extraMounts = storyboardPath ? { '/__story__/': path.dirname(path.resolve(storyboardPath)) } : {};
  const { srv, port } = await startLocalServer(ROOT, {
    '/frame': (buf, u, res) => {
      received++;
      if (received === 1 || received % 20 === 0 || received === (to - from)) {
        console.log(`[RENDER W${workerIdx}] frame ${received}/${to - from} (index ${u.searchParams.get('i')})`);
      }
      if (ff.stdin.write(buf)) { res.writeHead(200); res.end('ok'); }
      else ff.stdin.once('drain', () => { res.writeHead(200); res.end('ok'); });
    },
    '/done': (_buf, _u, res) => {
      res.writeHead(200); res.end('ok');
      doneResolve();
    }
  }, extraMounts);

  const profileDir = path.join(os.tmpdir(), `artistic-video-pc-w${workerIdx}-${process.pid}-${Date.now()}`);
  const cdp = await launchCDP({ width: w, height: h, profileDir });
  try {
    const modeParam = renderMode ? `&renderMode=${encodeURIComponent(renderMode)}` : '';
    const filmParam = filmMode ? '&film=1' : '';
    const storyParam = storyboardPath ? `&storyboard=${encodeURIComponent('/__story__/' + path.basename(storyboardPath))}` : '';
    const url = `http://127.0.0.1:${port}/${STUDIO_REL}?preset=${encodeURIComponent(preset)}&palette=${encodeURIComponent(palette)}${modeParam}${filmParam}${storyParam}&frame=${from}&frames=${frames}&fps=${fps}&spp=${spp}&w=${w}&h=${h}&hud=0`;
    await cdp.navigateAndWait(url);
    const ms = await cdp.evaluate(
      `window.streamFramesToServer({ port: ${port}, from: ${from}, to: ${to}, spp: ${spp}, usePbo: ${Boolean(usePbo)}, filmMode: ${Boolean(filmMode)} })`,
      true
    );
    await donePromise;
    ff.stdin.end();
    const rc = await new Promise((r) => ff.on('close', r));
    if (rc !== 0) throw new Error(`Worker ${workerIdx} ffmpeg exit=${rc}`);
    if (cdp.errors.length) throw new Error(`Worker ${workerIdx} page errors: ${cdp.errors.join('; ')}`);
    return ms;
  } finally {
    await cdp.close();
    srv.close();
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }); } catch {}
  }
}

// =========================================================================
// 子命令 2 & 3：render / render-film（Triple-PBO + 多 Worker 並行 + 程式原聲混音）
// =========================================================================
async function cmdRender(opts, forceFilm = false) {
  const Director = require(path.join(LIB_DIR, 'pointcloud-director.js'));
  const filmMode = Boolean(forceFilm || opts.film);
  const w = Number(opts.w || 1280);
  const h = Number(opts.h || 720);
  const fps = Number(opts.fps || (filmMode ? Director.DEFAULT_FILM_STORYBOARD.fps : 30));
  const spp = Number(opts.spp || 4);
  const defaultTotal = filmMode ? new Director.FilmTimeline(Director.DEFAULT_FILM_STORYBOARD).totalFrames : 180;
  const frames = Number(opts.frames || defaultTotal);
  const from = Number(opts.from || 0);
  const to = Math.min(frames, Number(opts.to || frames));
  const crf = Number(opts.crf || 16);
  const workers = Math.max(1, Math.min(4, Number(opts.workers || 1)));
  const preset = opts.preset || 'sunset-harbor-city';
  const palette = opts.palette || 'native';
  const renderMode = opts['render-mode'] || '';
  const usePbo = !opts['no-pbo'];
  const withAudio = Boolean(opts['with-audio'] || filmMode);
  const outPath = path.resolve(ROOT, opts.out || `out/${filmMode ? 'pointcloud_film' : preset}.mp4`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // 若啟用程式原聲配樂，直接用純 JS 合成 48kHz 立體聲 WAV（零外掛音檔）
  let wavPath = null;
  if (withAudio) {
    const durSec = (to - from) / fps;
    const pcm = filmMode
      ? Director.SoundSynth.synthesizeSoundtrack({ storyboard: Director.DEFAULT_FILM_STORYBOARD, seed: Number(opts.seed || 2026) })
      : Director.SoundSynth.synthesizeSoundtrack({ durationSec: durSec, preset, seed: Number(opts.seed || 2026) });
    const wavBytes = Director.SoundSynth.encodeWav16(pcm);
    wavPath = path.join(os.tmpdir(), `artistic-video-pc-audio-${process.pid}-${Date.now()}.wav`);
    fs.writeFileSync(wavPath, wavBytes);
    console.log(`[AUDIO] synthesized ${(wavBytes.length / 1048576).toFixed(2)} MB stereo 48kHz WAV (${pcm.durationSec.toFixed(1)}s)`);
  }

  const tStart = Date.now();
  const totalCount = Math.max(1, to - from);
  console.log(`[RENDER] ${filmMode ? 'MULTI-ACT FILM' : preset} | ${w}x${h}@${fps}fps | SPP=${spp} | workers=${workers} | PBO=${usePbo} | audio=${withAudio} | frames ${from}..${to} -> ${outPath}`);

  try {
    if (workers === 1 || totalCount < 24) {
      await renderChunkWorker({
        workerIdx: 0, w, h, fps, spp, frames, from, to, crf, fast: Boolean(opts.fast),
        preset, palette, renderMode, filmMode, usePbo, outPath, audioWavPath: wavPath
      });
    } else {
      // 多 Worker 分段並行算圖 + ffmpeg -c copy 無損極速合併（借鏡 turbo-render）
      const tmpDir = path.join(os.tmpdir(), `artistic-video-pc-chunks-${process.pid}-${Date.now()}`);
      fs.mkdirSync(tmpDir, { recursive: true });
      const step = Math.ceil(totalCount / workers);
      const jobs = [];
      const chunkPaths = [];
      for (let wi = 0; wi < workers; wi++) {
        const cFrom = from + wi * step;
        const cTo = Math.min(to, cFrom + step);
        if (cFrom >= cTo) break;
        const cPath = path.join(tmpDir, `chunk_${wi}.mp4`);
        chunkPaths.push(cPath);
        jobs.push(renderChunkWorker({
          workerIdx: wi, w, h, fps, spp, frames, from: cFrom, to: cTo, crf, fast: Boolean(opts.fast),
          preset, palette, renderMode, filmMode, usePbo, outPath: cPath, audioWavPath: null
        }));
      }
      await Promise.all(jobs);

      const listFile = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(listFile, chunkPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
      const concatArgs = ['-hide_banner', '-loglevel', 'warning', '-y', '-f', 'concat', '-safe', '0', '-i', listFile];
      if (wavPath) concatArgs.push('-i', wavPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest');
      else concatArgs.push('-c', 'copy');
      concatArgs.push('-movflags', '+faststart', outPath);
      const r = spawnSync('ffmpeg', concatArgs, { encoding: 'utf8' });
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (r.status !== 0) throw new Error('ffmpeg concat failed:\n' + r.stderr);
    }
    const wallMs = Date.now() - tStart;
    console.log(`[RENDER DONE] ${(wallMs / 1000).toFixed(1)}s wall (${(wallMs / totalCount).toFixed(0)} ms/frame) -> ${outPath}`);
  } finally {
    if (wavPath && fs.existsSync(wavPath)) fs.rmSync(wavPath, { force: true });
  }
}

// =========================================================================
// 子命令 4：qa（影片四合一自動取證）
// =========================================================================
function cmdQa(opts) {
  const file = path.resolve(ROOT, opts.video || opts._[0] || '');
  if (!file || !fs.existsSync(file)) throw new Error('請指定存在的影片路徑：--video <file.mp4>');

  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,color_space,color_primaries,sample_rate,channels:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  const meta = JSON.parse(probe.stdout || '{}');
  const vStream = (meta.streams || []).find((s) => s.codec_type === 'video') || (meta.streams || [])[0] || {};
  const aStream = (meta.streams || []).find((s) => s.codec_type === 'audio') || null;
  const [rn, rd] = String(vStream.r_frame_rate || '30/1').split('/').map(Number);
  const fps = rn / (rd || 1);

  const W = 320, H = 180, N = W * H, G = 4;
  const raw = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
  const buf = raw.stdout;
  const nFrames = Math.floor(buf.length / N);
  const frames = [];
  const gridLuma = [];
  for (let f = 0; f < nFrames; f++) {
    const view = buf.subarray(f * N, (f + 1) * N);
    frames.push(view);
    const cell = new Float64Array(G * G);
    for (let y = 0; y < H; y++) {
      const gy = ((y * G) / H) | 0;
      for (let x = 0; x < W; x++) cell[gy * G + (((x * G) / W) | 0)] += view[y * W + x];
    }
    for (let i = 0; i < G * G; i++) cell[i] /= N / (G * G);
    gridLuma.push(cell);
  }

  const mad = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
  const diffs = [0];
  for (let i = 1; i < nFrames; i++) diffs.push(mad(frames[i], frames[i - 1]));
  const med = (arr) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };

  let pops = 0, jumps = 0, holds = 0, run = 0;
  for (let i = 1; i < nFrames - 1; i++) {
    const around = mad(frames[i - 1], frames[i + 1]);
    const spike = Math.min(diffs[i], diffs[i + 1]);
    if (spike > 1.5 && spike > 3 * around + 0.6) pops++;
  }
  for (let i = 3; i < nFrames - 3; i++) {
    const local = med(diffs.slice(Math.max(1, i - 10), i + 10));
    if (diffs[i] > Math.max(1.2, local * 4.0)) jumps++;
  }
  for (let i = 1; i < nFrames; i++) {
    if (diffs[i] < 0.02) run++;
    else { if (run > fps * 0.8) holds++; run = 0; }
  }

  let lumaSum = 0, lumaWorst = 0;
  for (let t = 1; t < nFrames - 1; t++) {
    let e = 0;
    for (let i = 0; i < G * G; i++) e += Math.abs(gridLuma[t][i] - (gridLuma[t - 1][i] + gridLuma[t + 1][i]) * 0.5);
    e /= G * G;
    lumaSum += e;
    if (e > lumaWorst) lumaWorst = e;
  }
  const meanLumaFlicker = lumaSum / Math.max(1, nFrames - 2);

  const MW = 480, MH = 270, MN = MW * MH;
  const grabGray = (vf) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', vf, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 }).stdout;
  const orig = grabGray(`scale=${MW}:${MH},format=gray`);
  const pred = grabGray(`scale=${MW}:${MH},select='not(mod(n\\,2))',minterpolate=fps=${Math.round(fps)}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,format=gray`);
  const mCount = Math.floor(Math.min(orig.length, pred.length) / MN);
  let mcSum = 0, mcHi = 0, mcN = 0;
  const mx = Math.round(MW * 0.12), my = Math.round(MH * 0.12);
  for (let f = 1; f < mCount - 1; f += 2) {
    const o = orig.subarray(f * MN, (f + 1) * MN), p = pred.subarray(f * MN, (f + 1) * MN);
    let e = 0, big = 0, cnt = 0;
    for (let y = my; y < MH - my; y++) {
      for (let x = mx; x < MW - mx; x++) {
        const d = Math.abs(o[y * MW + x] - p[y * MW + x]);
        e += d; if (d > 12) big++; cnt++;
      }
    }
    mcSum += e / cnt; mcHi += big / cnt; mcN++;
  }

  const midRgb = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'select=eq(n\\,' + Math.floor(nFrames / 2) + '),scale=256:144,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']).stdout;
  let satSum = 0, valSum = 0, pxCount = Math.floor(midRgb.length / 3);
  for (let i = 0; i < pxCount; i++) {
    const r = midRgb[i * 3] / 255, g = midRgb[i * 3 + 1] / 255, b = midRgb[i * 3 + 2] / 255;
    const mxC = Math.max(r, g, b), mnC = Math.min(r, g, b);
    valSum += mxC;
    satSum += mxC > 1e-5 ? (mxC - mnC) / mxC : 0;
  }

  console.log('=== POINT CLOUD VIDEO QA REPORT ===');
  console.log(`File          : ${path.basename(file)} (${vStream.width}x${vStream.height} @ ${fps.toFixed(2)}fps, ${Number(meta.format?.duration || 0).toFixed(2)}s, ${vStream.color_space || 'n/a'})`);
  console.log(`Audio         : ${aStream ? `${aStream.codec_name} ${aStream.sample_rate}Hz ${aStream.channels}ch` : 'none'}`);
  console.log(`Forensics     : pops=${pops}, motion_jumps=${jumps}, frozen_holds=${holds}, median_step=${med(diffs).toFixed(3)}`);
  console.log(`Luma Flicker  : mean=${meanLumaFlicker.toFixed(4)} /255, worst=${lumaWorst.toFixed(3)} /255`);
  console.log(`MC Shimmer    : residual=${(mcSum / Math.max(1, mcN)).toFixed(3)} /255, pixels>12=${(100 * mcHi / Math.max(1, mcN)).toFixed(2)}%`);
  console.log(`Mid-Frame HSV : mean_saturation=${(satSum / Math.max(1, pxCount)).toFixed(3)}, mean_brightness=${(valSum / Math.max(1, pxCount)).toFixed(3)}`);
}

// =========================================================================
// 子命令 5：camcheck（純 CPU 檢查全部 10 預設運鏡加速度與角速度平順度）
// =========================================================================
function cmdCamcheck() {
  const Cam = require(path.join(LIB_DIR, 'cinematic-camera.js'));
  globalThis.CinematicCamera = Cam;
  globalThis.CinematicPostPipeline = function () {};
  const { POINTCLOUD_PRESETS } = require(path.join(LIB_DIR, 'pointcloud-engine.js'));

  console.log('=== CINEMATIC CAMERA MOTION CHECK (8s @ 30fps) ===');
  for (const [id, cfg] of Object.entries(POINTCLOUD_PRESETS)) {
    const m = Cam.analyzeShotMotion(cfg.shot, 8.0, 30);
    console.log(
      `${id.padEnd(22)} | ease=${(cfg.shot.ease || 'inout').padEnd(6)} | vMax=${String(m.maxSpeed).padStart(5)} | ` +
      `turnMax=${String(m.maxTurnDegPerSec).padStart(5)} deg/s | accelMax=${String(m.maxAccel).padStart(5)} @${m.maxAccelAtSec}s | ` +
      `turnAccelMax=${String(m.maxTurnAccel).padStart(5)} deg/s2 | focal ${m.focalRange[0]}->${m.focalRange[1]}mm`
    );
  }
}

// =========================================================================
// 子命令 6：audit（無 GPU 靜態確定性審計＋3DGS/Director/MP4 數學自檢，借鏡 spacebunny & splat-viewer）
// =========================================================================
function cmdAudit() {
  console.log('=== POINT CLOUD v3 STATIC & MATH AUDIT ===');
  const pcModules = [
    'glsl-snippets.js',
    'stateless-art-engine.js',
    'deterministic-fluid-engine.js',
    'cinematic-camera.js',
    'cinematic-post-pipeline.js',
    'gaussian-splat-core.js',
    'pointcloud-engine.js',
    'pointcloud-director.js',
    'webcodecs-mp4-exporter.js',
    'style-director.js',
    'color-system.js',
    'motion-physics.js',
    'acoustic-synth.js',
    'paper-craft-2d.js',
    'paper-diorama-3d.js'
  ].map((f) => path.join(LIB_REL, f));

  // 1. 靜態審計：確認無外部 CDN 連線、無非確定性 Math.random()、語法正確
  let staticErrors = 0;
  for (const rel of pcModules) {
    const full = path.join(ROOT, rel);
    const src = fs.readFileSync(full, 'utf8');
    new vm.Script(src, { filename: rel });
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    if (/\bMath\.random\s*\(/.test(stripped)) {
      console.error(`[FAIL] ${rel} contains non-deterministic Math.random()`);
      staticErrors++;
    }
    if (/https?:\/\/(cdn\.|unpkg\.|esm\.sh|cdnjs\.)/i.test(stripped)) {
      console.error(`[FAIL] ${rel} contains external CDN reference`);
      staticErrors++;
    }
  }
  for (const htmlRel of [GALLERY_REL, STUDIO_REL, DIORAMA_REL].filter((r) => fs.existsSync(path.join(ROOT, r)))) {
    const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((m, idx) => new vm.Script(m[1], { filename: `${htmlRel}#script${idx}` }));
    if (/\bMath\.random\s*\(/.test(html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))) {
      console.error(`[FAIL] ${htmlRel} contains Math.random()`);
      staticErrors++;
    }
  }
  console.log(`[1/8] Static Audit (syntax, zero Math.random, zero CDN): ${staticErrors === 0 ? 'PASS' : 'FAIL'}`);

  // 2. 3DGS 數學不變量自檢（正定共變異數、Y 反射、PLY/SPLAT 往返、16-bit 排序、FP16）
  const Splat = require(path.join(LIB_DIR, 'gaussian-splat-core.js'));
  const splatCheck = Splat.runMathSelfCheck();
  console.log(`[2/8] GaussianSplatCore Math Self-Check: PASS (det3=${splatCheck.det3.toExponential(2)}, sort=[${splatCheck.sortedOrder.join(',')}])`);

  // 3. 多幕導演時間軸 + 程式立體聲音訊確定性自檢
  const Director = require(path.join(LIB_DIR, 'pointcloud-director.js'));
  const tl = new Director.FilmTimeline(Director.DEFAULT_FILM_STORYBOARD);
  const stMid = tl.evaluate(Math.floor(tl.totalFrames / 2));
  const pcmA = Director.SoundSynth.synthesizeSoundtrack({ durationSec: 1.0, preset: 'ink-shanshui-cloud', seed: 99 });
  const pcmB = Director.SoundSynth.synthesizeSoundtrack({ durationSec: 1.0, preset: 'ink-shanshui-cloud', seed: 99 });
  const wavA = Director.SoundSynth.encodeWav16(pcmA);
  const wavB = Director.SoundSynth.encodeWav16(pcmB);
  const hA = crypto.createHash('sha256').update(wavA).digest('hex');
  const hB = crypto.createHash('sha256').update(wavB).digest('hex');
  if (hA !== hB || wavA[0] !== 0x52 || wavA[1] !== 0x49) throw new Error('SoundSynth determinism/header check failed');
  console.log(`[3/8] FilmTimeline (${tl.shots.length} shots, ${tl.totalFrames}f) & SoundSynth WAV Determinism: PASS (${hA.slice(0, 12)}, mid=${stMid.shot.preset})`);

  // 4. WebCodecs ISO-BMFF MP4 Muxer 封裝結構自檢（ftyp + moov + colr BT.709 + mdat）
  const Mp4 = require(path.join(LIB_DIR, 'webcodecs-mp4-exporter.js'));
  const dummyAvcC = new Uint8Array([1, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x04, 0x68, 0xee, 0x3c, 0x80]);
  const mp4Bytes = Mp4.muxH264ToMp4({
    width: 1280, height: 720, fps: 30, avcC: dummyAvcC,
    samples: [{ data: new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), isKey: true }, { data: new Uint8Array([0, 0, 0, 2, 0x41, 0x9a]), isKey: false }]
  });
  const tag = Buffer.from(mp4Bytes.subarray(4, 8)).toString('ascii');
  if (tag !== 'ftyp' || !Buffer.from(mp4Bytes).includes('nclx')) throw new Error('MP4 muxer box verification failed');
  console.log(`[4/8] WebCodecs ISO-BMFF MP4 Muxer (+faststart & BT.709 colr): PASS (${mp4Bytes.length} bytes)`);

  // 5. StyleDirector 目錄與 PointCloudEngine 預設完整性
  const sd = require(path.join(LIB_DIR, 'style-director.js'));
  globalThis.CinematicCamera = require(path.join(LIB_DIR, 'cinematic-camera.js'));
  globalThis.CinematicPostPipeline = function () {};
  const pc = require(path.join(LIB_DIR, 'pointcloud-engine.js'));
  const pcStyles = sd.CATALOG.filter((s) => s.id.startsWith('pc:'));
  const presetCount = Object.keys(pc.POINTCLOUD_PRESETS).length;
  if (sd.CATALOG.length < 34 || pcStyles.length !== 10 || presetCount !== 10) {
    throw new Error(`Catalog mismatch: total=${sd.CATALOG.length}, pc=${pcStyles.length}, presets=${presetCount}`);
  }
  console.log(`[5/8] StyleDirector (${sd.CATALOG.length} styles, ${pcStyles.length} pc:*) & Presets (${presetCount}): PASS`);

  // 6. Phase 3–4 確定性彈簧 / 人文原聲 WAV / 2D 和紙陰陽刻 / 3D 立體書防穿模自檢
  const mp = require(path.join(LIB_DIR, 'motion-physics.js')).runSelfCheck();
  const ac = require(path.join(LIB_DIR, 'acoustic-synth.js')).runSelfCheck();
  const p2 = require(path.join(LIB_DIR, 'paper-craft-2d.js')).runSelfCheck();
  const p3 = require(path.join(LIB_DIR, 'paper-diorama-3d.js')).runSelfCheck();
  console.log(`[6/8] Phase 3-4 Modules (MotionPhysics sMid=${mp.sMid}, AcousticSynth warmth=${ac.qa.paperWarmthUnder1500HzPct}%, PaperCraft2D area=${p2.area}, Diorama3D presets=${p3.presets} clips=${p3.clips}): PASS`);

  // 7. Phase 1–2 GLSL v5 模組 DAG、嵌入式 Shader 靜態檢查、文件防漂移與 glslang 編譯驗證
  const glslRes = runGlslAudit();
  for (const f of glslRes.errors) {
    console.error(`[FAIL] ${f.where}: ${f.message}`);
    staticErrors++;
  }
  console.log(`[7/8] GLSL v5 Library & Drift Audit (${glslRes.modules} modules, ${glslRes.functions} fns, ${glslRes.embeddedJsShaders} JS shaders, hash=${glslRes.sourceHash}, glslang=${glslRes.glslangAvailable ? glslRes.glslangCompiled : 'n/a'}): ${glslRes.ok ? 'PASS' : 'FAIL'}`);

  // 8. Phase 5 Agent Evals 雙臂評測套件靜態與計分紀律校驗（零 API 費用）
  const evalRes = runEvalCheck();
  for (const e of evalRes.errors) {
    console.error(`[FAIL] evals: ${e}`);
    staticErrors++;
  }
  console.log(`[8/8] Agent Evals Suite (${evalRes.cases} cases: ${evalRes.positiveCount} pos / ${evalRes.negativeCount} neg, ${evalRes.graderCount} graders, ${evalRes.sampleAssertions} assertions): ${evalRes.ok ? 'PASS' : 'FAIL'}`);

  if (staticErrors > 0) process.exitCode = 1;
}

// =========================================================================
// 子命令 7：side-by-side（左右並排視覺對照圖）
// =========================================================================
function cmdSideBySide(opts) {
  const out = path.resolve(ROOT, opts.out || 'out/compare.jpg');
  const h = Number(opts.height || 540);
  const w = Math.round((h * 16) / 9 / 2) * 2;
  const inputs = opts._.map((p) => path.resolve(ROOT, p));
  if (inputs.length < 2 || inputs.length % 2 !== 0) {
    throw new Error('side-by-side 需要成對圖片輸入：--out compare.jpg imgA1.png imgB1.png [...]');
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const rows = inputs.length / 2;
  const graph = [];
  for (let i = 0; i < inputs.length; i++) {
    graph.push(`[${i}:v]scale=w=${w}:h=${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[c${i}]`);
  }
  for (let r = 0; r < rows; r++) graph.push(`[c${2 * r}][c${2 * r + 1}]hstack=inputs=2[row${r}]`);
  graph.push(rows === 1 ? '[row0]null[outv]' : `${Array.from({ length: rows }, (_, r) => `[row${r}]`).join('')}vstack=inputs=${rows}[outv]`);
  const ffArgs = ['-hide_banner', '-loglevel', 'error', '-y', ...inputs.flatMap((f) => ['-i', f]), '-filter_complex', graph.join(';'), '-map', '[outv]', '-frames:v', '1', '-q:v', '2', out];
  const r = spawnSync('ffmpeg', ffArgs, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg side-by-side failed:\n' + r.stderr);
  console.log(`[SIDE-BY-SIDE] wrote ${out} (${rows} rows of ${w}x${h})`);
}

// =========================================================================
// 子命令 8：render-story（v4 Opt-In 點雲分鏡＋同風格銳利文字＋音軌一次出 1080p 成片）
// =========================================================================
async function cmdRenderStory(opts) {
  if (!opts.storyboard) throw new Error('請提供 --storyboard <path/to/storyboard.json>');
  const sbPath = path.resolve(opts.storyboard);
  const sb = JSON.parse(fs.readFileSync(sbPath, 'utf8'));
  if (sb.mode !== 'pointcloud-opt-in') {
    throw new Error(`此腳本 mode="${sb.mode}" 非 "pointcloud-opt-in"，依約定僅於明確指定點雲式時才啟用點雲管線。`);
  }
  const Director = require(path.join(LIB_DIR, 'pointcloud-director.js'));
  const tl = new Director.FilmTimeline(sb);
  const outCfg = sb.output || {};
  const w = Number(opts.w || outCfg.width || 1920);
  const h = Number(opts.h || outCfg.height || 1080);
  const fps = Number(opts.fps || outCfg.fps || tl.fps || 30);
  const spp = Number(opts.spp || outCfg.spp || 6);
  const crf = Number(opts.crf || outCfg.crf || 13);
  // 針對 4GB VRAM 安全上限：預設最多 2 個並行 Chrome Worker
  const workers = Math.max(1, Math.min(2, Number(opts.workers || outCfg.workers || 2)));
  const frames = Number(opts.frames || tl.totalFrames);
  const from = Number(opts.from || 0);
  const to = Math.min(frames, Number(opts.to || frames));
  const usePbo = !opts['no-pbo'];
  const outPath = path.resolve(opts.out || path.join(path.dirname(sbPath), `${path.basename(sbPath, '.json')}_1080p.mp4`));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  // 音軌解析：優先使用 --audio 或 storyboard.audio.primaryPath；僅於 synthFallback=true 時合成
  let audioPath = null;
  let tempWav = null;
  const rawAudio = opts.audio || (sb.audio && sb.audio.primaryPath);
  if (rawAudio) {
    const candidate = path.isAbsolute(rawAudio) ? rawAudio : path.resolve(path.dirname(sbPath), rawAudio);
    if (fs.existsSync(candidate)) audioPath = candidate;
  }
  if (!audioPath && sb.audio && sb.audio.synthFallback) {
    const pcm = Director.SoundSynth.synthesizeSoundtrack({ durationSec: (to - from) / fps, preset: 'sunset-harbor-city', seed: sb.seed || 2026 });
    const wavBytes = Director.SoundSynth.encodeWav16(pcm);
    tempWav = path.join(os.tmpdir(), `pc-story-audio-${process.pid}-${Date.now()}.wav`);
    fs.writeFileSync(tempWav, wavBytes);
    audioPath = tempWav;
  }

  const tStart = Date.now();
  const totalCount = Math.max(1, to - from);
  console.log(`[RENDER-STORY] ${sb.title} (${sb.stylePreset}) | ${w}x${h}@${fps}fps | SPP=${spp} | CRF=${crf} | workers=${workers} | frames ${from}..${to} | audio=${audioPath || 'none'} -> ${outPath}`);

  try {
    if (workers === 1 || totalCount < 24) {
      await renderChunkWorker({
        workerIdx: 0, w, h, fps, spp, frames, from, to, crf, fast: Boolean(opts.fast),
        preset: 'image-depth-cloud', palette: 'native', renderMode: outCfg.renderMode || 'splats',
        filmMode: true, storyboardPath: sbPath, usePbo, outPath, audioWavPath: audioPath
      });
    } else {
      const tmpDir = path.join(os.tmpdir(), `pc-story-chunks-${process.pid}-${Date.now()}`);
      fs.mkdirSync(tmpDir, { recursive: true });
      const step = Math.ceil(totalCount / workers);
      const jobs = [];
      const chunkPaths = [];
      for (let wi = 0; wi < workers; wi++) {
        const cFrom = from + wi * step;
        const cTo = Math.min(to, cFrom + step);
        if (cFrom >= cTo) break;
        const cPath = path.join(tmpDir, `chunk_${wi}.mp4`);
        chunkPaths.push(cPath);
        jobs.push(renderChunkWorker({
          workerIdx: wi, w, h, fps, spp, frames, from: cFrom, to: cTo, crf, fast: Boolean(opts.fast),
          preset: 'image-depth-cloud', palette: 'native', renderMode: outCfg.renderMode || 'splats',
          filmMode: true, storyboardPath: sbPath, usePbo, outPath: cPath, audioWavPath: null
        }));
      }
      await Promise.all(jobs);
      const listFile = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(listFile, chunkPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
      const concatArgs = ['-hide_banner', '-loglevel', 'warning', '-y', '-f', 'concat', '-safe', '0', '-i', listFile];
      if (audioPath) concatArgs.push('-i', audioPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest');
      else concatArgs.push('-c', 'copy');
      concatArgs.push('-movflags', '+faststart', outPath);
      const r = spawnSync('ffmpeg', concatArgs, { encoding: 'utf8' });
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (r.status !== 0) throw new Error('ffmpeg concat failed:\n' + r.stderr);
    }
    const sec = ((Date.now() - tStart) / 1000).toFixed(2);
    const mb = (fs.statSync(outPath).size / 1048576).toFixed(2);
    console.log(`[RENDER-STORY DONE] ${outPath} (${mb} MB, ${totalCount} frames in ${sec}s)`);
  } finally {
    if (tempWav && fs.existsSync(tempWav)) try { fs.unlinkSync(tempWav); } catch {}
  }
}

const { cmd, opts } = parseCli(process.argv.slice(2));
if (cmd === 'snap') await cmdSnap(opts);
else if (cmd === 'render') await cmdRender(opts, false);
else if (cmd === 'render-film') await cmdRender(opts, true);
else if (cmd === 'render-story') await cmdRenderStory(opts);
else if (cmd === 'qa') cmdQa(opts);
else if (cmd === 'camcheck') cmdCamcheck();
else if (cmd === 'audit') cmdAudit();
else if (cmd === 'side-by-side') cmdSideBySide(opts);
else {
  console.log('Usage: node scripts/pointcloud_render_qa.mjs <snap|render|render-film|render-story|qa|camcheck|audit|side-by-side> [options]');
}
