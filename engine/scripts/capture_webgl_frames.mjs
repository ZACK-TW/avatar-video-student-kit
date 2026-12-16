#!/usr/bin/env node
/**
 * capture_webgl_frames.mjs
 * 零外部依賴（免 npm install）無頭 Chrome / Edge WebGL2 逐幀擷取器（使用 Node 24 原生 WebSocket + CDP）
 *
 * 用法：
 *   node scripts/capture_webgl_frames.mjs <htmlPathOrUrl> <outputDirOrPng> [options]
 * 範例：
 *   # 單幀預覽（輸出 PNG）
 *   node scripts/capture_webgl_frames.mjs assets/examples/artistic-gallery.html out/preview.png --query "scene=3d:point-morph" --frame 60
 *   # 逐幀輸出序列（供 render_cues.py kind:"artistic" 或 headless_pipeline.py 使用）
 *   node scripts/capture_webgl_frames.mjs assets/examples/artistic-gallery.html out/frames --query "scene=2d:ink-wash" --start 0 --end 89 --width 1280 --height 720
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('找不到本機 Chrome 或 Edge 瀏覽器，請設定環境變數 CHROME_PATH。');
}

function parseArgs(argv) {
  const pos = [];
  const opts = {
    width: 1280, height: 720, start: 0, end: 0, frame: null, query: '',
    debugSheet: false, checkDeterminism: false, alpha: false,
    alphaOut: null, alphaFormat: 'both', fps: 30,
    port: 9222 + Math.floor(Math.random() * 500)
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--height') opts.height = Number(argv[++i]);
    else if (a === '--start') opts.start = Number(argv[++i]);
    else if (a === '--end') opts.end = Number(argv[++i]);
    else if (a === '--frame') opts.frame = Number(argv[++i]);
    else if (a === '--query') opts.query = String(argv[++i] || '');
    else if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--debug-sheet') opts.debugSheet = true;
    else if (a === '--check-determinism') opts.checkDeterminism = true;
    else if (a === '--alpha') opts.alpha = true;
    else if (a === '--alpha-out') opts.alphaOut = String(argv[++i] || '');
    else if (a === '--alpha-format') opts.alphaFormat = String(argv[++i] || 'both');
    else if (a === '--fps') opts.fps = Number(argv[++i]);
    else pos.push(a);
  }
  if (pos.length < 2) {
    console.error('用法: node capture_webgl_frames.mjs <htmlPathOrUrl> <outDirOrPng> [--width 1280] [--height 720] [--frame N | --start S --end E] [--query "scene=2d:streamline-press"] [--debug-sheet] [--check-determinism]');
    process.exit(1);
  }
  return { input: pos[0], output: pos[1], ...opts };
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

async function waitForTarget(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`無法在 ${timeoutMs}ms 內連線至無頭瀏覽器 CDP (port ${port})`);
}

async function main() {
  const opts = parseArgs(process.argv);
  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv2-cdp-'));

  let targetUrl = opts.input;
  if (!/^https?:|^file:/i.test(targetUrl)) {
    targetUrl = pathToFileURL(path.resolve(targetUrl)).href;
  }
  if (opts.query) {
    targetUrl += (targetUrl.includes('?') ? '&' : '?') + opts.query.replace(/^\?/, '');
  }
  if (opts.alpha && !/(?:^|[?&])alpha=1(?:&|$)/.test(targetUrl)) {
    targetUrl += (targetUrl.includes('?') ? '&' : '?') + 'alpha=1';
  }

  const proc = spawn(browserPath, [
    '--headless=new',
    `--remote-debugging-port=${opts.port}`,
    `--user-data-dir=${userDataDir}`,
    `--window-size=${opts.width},${opts.height}`,
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--allow-file-access-from-files',
    'about:blank'
  ], { stdio: 'ignore' });

  let cdp = null;
  try {
    const wsUrl = await waitForTarget(opts.port);
    cdp = new CDPClient(wsUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false
    });
    if (opts.alpha) {
      await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 }
      });
    }

    await cdp.send('Page.navigate', { url: targetUrl });

    // 等待頁面宣告 window.__VIDEO_READY__ === true
    const readyDeadline = Date.now() + 20000;
    while (Date.now() < readyDeadline) {
      const r = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.__VIDEO_READY__ && typeof window.renderFrame === "function")',
        returnByValue: true
      });
      if (r.result && r.result.value === true) break;
      await new Promise((res) => setTimeout(res, 100));
    }

    // 隱藏預覽用 HUD（若有 #hud / #topBar / #infoTag，只保留純淨舞台畫面）
    await cdp.send('Runtime.evaluate', {
      expression: `(() => {
        for (const id of ['hud', 'topBar', 'infoTag']) {
          const el = document.getElementById(id);
          if (el) el.style.display = 'none';
        }
        const wrap = document.getElementById('wrap');
        if (wrap) { wrap.style.padding = '0'; }
        const box = document.getElementById('stageBox');
        if (box) { box.style.maxWidth = 'none'; box.style.maxHeight = 'none'; box.style.width = '100vw'; box.style.height = '100vh'; }
        const st = document.getElementById('stage');
        if (st && !box) { st.style.maxWidth = 'none'; st.style.maxHeight = 'none'; st.style.width = '100vw'; st.style.height = '100vh'; }
        if (${opts.alpha ? 'true' : 'false'}) {
          document.documentElement.style.background = 'transparent';
          if (document.body) document.body.style.background = 'transparent';
          document.querySelectorAll('.pv-backdrop, .wb-bed').forEach((el) => { el.style.display = 'none'; });
          document.querySelectorAll('canvas').forEach((c) => { c.style.background = 'transparent'; });
        }
      })()`
    });

    if (opts.debugSheet) {
      const targetF = opts.frame !== null ? opts.frame : opts.start;
      fs.mkdirSync(path.dirname(path.resolve(opts.output)), { recursive: true });
      const res = await cdp.send('Runtime.evaluate', {
        expression: `(() => {
          const eng = window.__ART_ENGINE__;
          const src = document.getElementById('cStateless2D');
          if (!eng || !src || typeof window.setDebugMode !== 'function') {
            return { error: 'DEBUG_MODE 僅支援 StatelessArtEngine (2d:*) 場景' };
          }
          const labels = (window.StatelessArtEngine && window.StatelessArtEngine.DEBUG_MODE_LABELS) || [
            '0: Final', '1: Distance', '2: Normals', '3: Layer IDs', '4: Step Heat', '5: Mask'
          ];
          const cols = 3, rows = 2;
          const tw = Math.round(src.width * 0.5), th = Math.round(src.height * 0.5);
          const pad = 10, barH = 26;
          const out = document.createElement('canvas');
          out.width = cols * tw + (cols + 1) * pad;
          out.height = rows * (th + barH) + (rows + 1) * pad;
          const ctx = out.getContext('2d');
          ctx.fillStyle = '#0e1015';
          ctx.fillRect(0, 0, out.width, out.height);
          for (let m = 0; m < 6; m++) {
            window.setDebugMode(m);
            window.renderFrame(${targetF});
            const c = m % cols, r = Math.floor(m / cols);
            const x = pad + c * (tw + pad);
            const y = pad + r * (th + barH + pad);
            ctx.fillStyle = '#181c24';
            ctx.fillRect(x, y, tw, barH);
            ctx.fillStyle = '#ece8df';
            ctx.font = '600 13px ui-monospace, Consolas, monospace';
            ctx.textBaseline = 'middle';
            ctx.fillText(labels[m] || ('Debug ' + m), x + 10, y + barH * 0.5);
            ctx.drawImage(src, x, y + barH, tw, th);
          }
          window.setDebugMode(0);
          return { dataUrl: out.toDataURL('image/png'), stats: eng.getStats() };
        })()`,
        returnByValue: true
      });
      const val = res.result && res.result.value;
      if (!val || val.error) throw new Error(val ? val.error : '無法產生 DEBUG_MODE 聯絡表');
      const b64 = val.dataUrl.replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(path.resolve(opts.output), Buffer.from(b64, 'base64'));
      console.log(`[DEBUG SHEET OK] 6 modes (0..5) @ F${targetF} -> ${path.resolve(opts.output)} (cacheBakes=${val.stats?.paperCacheBakes}, cacheHits=${val.stats?.paperCacheHits})`);
      return;
    }

    const isSingle = opts.frame !== null;
    const startF = isSingle ? opts.frame : opts.start;
    const endF = isSingle ? opts.frame : opts.end;

    if (isSingle) {
      fs.mkdirSync(path.dirname(path.resolve(opts.output)), { recursive: true });
    } else {
      fs.mkdirSync(path.resolve(opts.output), { recursive: true });
    }

    let firstBuf = null;
    for (let f = startF; f <= endF; f++) {
      await cdp.send('Runtime.evaluate', {
        expression: `window.renderFrame(${f})`,
        awaitPromise: true
      });
      // 等待下一個 compositor frame 穩定
      await cdp.send('Runtime.evaluate', {
        expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))',
        awaitPromise: true
      });
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(shot.data, 'base64');
      if (f === startF) firstBuf = buf;
      const outFile = isSingle
        ? path.resolve(opts.output)
        : path.join(path.resolve(opts.output), `frame_${String(f - startF).padStart(4, '0')}.png`);
      fs.writeFileSync(outFile, buf);
    }

    if (opts.checkDeterminism && isSingle && firstBuf) {
      // 跳幀確定性驗證：目標幀 -> F0 -> F15 -> 回到目標幀，檢查 PNG 位元完全一致
      await cdp.send('Runtime.evaluate', { expression: `window.renderFrame(0); window.renderFrame(15); window.renderFrame(${startF});`, awaitPromise: true });
      await cdp.send('Runtime.evaluate', { expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', awaitPromise: true });
      const shot2 = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const buf2 = Buffer.from(shot2.data, 'base64');
      if (!firstBuf.equals(buf2)) {
        throw new Error(`跳幀確定性失敗（F${startF} -> F0 -> F15 -> F${startF} 畫面不一致）`);
      }
      console.log(`[DETERMINISM OK] F${startF} -> F0 -> F15 -> F${startF}: bit-identical`);
    }

    console.log(`[CAPTURE OK] ${endF - startF + 1} frame(s) -> ${path.resolve(opts.output)}`);

    if (opts.alpha && !isSingle && opts.alphaOut) {
      const seqPattern = path.join(path.resolve(opts.output), 'frame_%04d.png');
      const basePrefix = path.resolve(opts.alphaOut).replace(/\.(webm|mov)$/i, '');
      fs.mkdirSync(path.dirname(basePrefix), { recursive: true });
      const fmt = String(opts.alphaFormat || 'both').toLowerCase();
      const outputs = [];
      if (fmt === 'vp9' || fmt === 'both') {
        const webmPath = `${basePrefix}.webm`;
        const r1 = spawnSync('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-framerate', String(opts.fps || 30), '-i', seqPattern,
          '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '24', '-auto-alt-ref', '0',
          webmPath,
        ], { encoding: 'utf8' });
        if (r1.status !== 0) throw new Error(`VP9 alpha 編碼失敗: ${r1.stderr}`);
        outputs.push(webmPath);
      }
      if (fmt === 'prores' || fmt === 'both') {
        const movPath = `${basePrefix}.mov`;
        const r2 = spawnSync('ffmpeg', [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-framerate', String(opts.fps || 30), '-i', seqPattern,
          '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16',
          movPath,
        ], { encoding: 'utf8' });
        if (r2.status !== 0) throw new Error(`ProRes 4444 alpha 編碼失敗: ${r2.stderr}`);
        outputs.push(movPath);
      }
      console.log(`[ALPHA EXPORT OK] ${outputs.join(' | ')}`);
    }
  } finally {
    if (cdp) cdp.close();
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('[CAPTURE ERROR]', err.message);
  process.exit(1);
});
