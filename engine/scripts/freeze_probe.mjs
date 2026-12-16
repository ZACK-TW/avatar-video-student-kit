#!/usr/bin/env node
/**
 * freeze_probe.mjs (v6 Phase 1)
 * 渲染前快速靜止探針：正式全片算繪前，每鏡僅抽 3 組「相隔 0.8s 的雙幀」，
 * 以本機無頭 Chrome CDP 直接量測真實合成畫素的 Luma 平均變化率，約 1–2 分鐘內預警死屏。
 *
 * 用法：
 *   node scripts/freeze_probe.mjs <htmlPath> [--project video.project.json] [--duration 10] [--fps 30] [--gap-frames 24] [--threshold 0.003] [--json] [--compact]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('找不到本機 Chrome 或 Edge，請設定 CHROME_PATH。');
}

function parseArgs(argv) {
  const pos = [];
  const opts = {
    project: null,
    duration: 10,
    fps: 30,
    gapFrames: 24,
    threshold: 0.003,
    width: 640,
    height: 360,
    query: '',
    json: false,
    compact: false,
    strict: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--project') opts.project = argv[++i];
    else if (a === '--duration') opts.duration = Number(argv[++i]);
    else if (a === '--fps') opts.fps = Number(argv[++i]);
    else if (a === '--gap-frames') opts.gapFrames = Number(argv[++i]);
    else if (a === '--threshold') opts.threshold = Number(argv[++i]);
    else if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--height') opts.height = Number(argv[++i]);
    else if (a === '--query') opts.query = String(argv[++i] || '');
    else if (a === '--json') opts.json = true;
    else if (a === '--compact') opts.compact = true;
    else if (a === '--strict') opts.strict = true;
    else pos.push(a);
  }
  if (!pos[0]) {
    console.error('用法: node scripts/freeze_probe.mjs <htmlPath> [--project video.project.json] [--duration 10] [--fps 30] [--gap-frames 24] [--threshold 0.003] [--json] [--compact]');
    process.exit(1);
  }
  return { input: pos[0], ...opts };
}

function loadShots(projectPath, durationSec, fps) {
  const total = Math.max(2, Math.round(durationSec * fps));
  if (projectPath && fs.existsSync(projectPath)) {
    const data = JSON.parse(fs.readFileSync(projectPath, 'utf8').replace(/^\uFEFF/, ''));
    const f = Number(data.fps || fps);
    if (Array.isArray(data.shots) && data.shots.length > 0) {
      let cursor = 0;
      return {
        fps: f,
        shots: data.shots.map((s, i) => {
          const sf = Number(s.startFrame ?? cursor);
          const nf = Number(s.frames ?? Math.round((s.duration || 3) * f));
          cursor = sf + nf;
          return { id: s.id || `S${String(i + 1).padStart(2, '0')}`, start: sf, end: sf + Math.max(2, nf) };
        }),
      };
    }
    if (Array.isArray(data.scenes) && data.scenes.length > 0) {
      return {
        fps: f,
        shots: data.scenes.map((s, i) => {
          const sf = Number(s.startFrame ?? s.from ?? 0);
          const ef = Number(s.endFrame ?? (sf + Number(s.durationFrames || 90)));
          return { id: s.id || `SC${String(i + 1).padStart(2, '0')}`, start: sf, end: Math.max(sf + 2, ef) };
        }),
      };
    }
  }
  return { fps, shots: [{ id: 'FULL', start: 0, end: total }] };
}

function startStaticServer(serveDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = path.join(serveDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(serveDir)) { res.writeHead(403); return res.end('Forbidden'); }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
      if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('Not Found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

async function waitForTarget(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`無法連線無頭 Chrome CDP (port ${port})`);
}

function samplePngDiff(b64A, b64B) {
  const bufA = Buffer.from(b64A, 'base64');
  const bufB = Buffer.from(b64B, 'base64');
  if (bufA.equals(bufB)) return 0;
  return null; // compute exact pixel diff in browser canvas
}

async function main() {
  const opts = parseArgs(process.argv);
  const resolved = path.resolve(opts.input);
  const htmlFile = fs.statSync(resolved).isDirectory() ? path.join(resolved, 'index.html') : resolved;
  let serveDir = path.dirname(htmlFile);
  const parentDir = path.dirname(serveDir);
  const grandDir = path.dirname(parentDir);
  if (fs.existsSync(path.join(parentDir, 'lib'))) serveDir = parentDir;
  else if (fs.existsSync(path.join(grandDir, 'assets', 'lib'))) serveDir = grandDir;

  const relHtml = path.relative(serveDir, htmlFile).replace(/\\/g, '/');
  const { server, port: httpPort } = await startStaticServer(serveDir);
  const dbgPort = 9450 + Math.floor(Math.random() * 400);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-freeze-'));

  let proc = null;
  let ws = null;
  try {
    proc = spawn(findBrowser(), [
      '--headless=new',
      `--remote-debugging-port=${dbgPort}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${opts.width},${opts.height}`,
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      'about:blank',
    ], { stdio: 'ignore' });

    const wsUrl = await waitForTarget(dbgPort);
    ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message)); else res(m.result);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: opts.width, height: opts.height, deviceScaleFactor: 1, mobile: false,
    });

    const qs = opts.query ? `?${opts.query.replace(/^\?/, '')}` : '';
    await send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/${relHtml}${qs}` });

    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const r = await send('Runtime.evaluate', {
        expression: 'Boolean(window.__VIDEO_READY__ && typeof window.renderFrame === "function")',
        returnByValue: true,
      });
      if (r.result?.value === true) break;
      await new Promise((res) => setTimeout(res, 100));
    }

    const { fps, shots } = loadShots(opts.project, opts.duration, opts.fps);
    const probes = [];
    let staticCount = 0;

    async function captureFrame(f) {
      await send('Runtime.evaluate', {
        expression: `Promise.resolve(window.renderFrame(${f})).then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))`,
        awaitPromise: true,
      });
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      return shot.data;
    }

    async function computeMeanDiff(b64A, b64B) {
      const quick = samplePngDiff(b64A, b64B);
      if (quick === 0) return 0;
      const expr = `(async () => {
        const load = (b64) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'data:image/png;base64,' + b64; });
        const [a, b] = await Promise.all([load(${JSON.stringify(b64A)}), load(${JSON.stringify(b64B)})]);
        const w = 160, h = 90;
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(a, 0, 0, w, h); const da = ctx.getImageData(0, 0, w, h).data;
        ctx.drawImage(b, 0, 0, w, h); const db = ctx.getImageData(0, 0, w, h).data;
        let acc = 0;
        for (let i = 0; i < da.length; i += 4) {
          const la = 0.2126 * da[i] + 0.7152 * da[i + 1] + 0.0722 * da[i + 2];
          const lb = 0.2126 * db[i] + 0.7152 * db[i + 1] + 0.0722 * db[i + 2];
          acc += Math.abs(la - lb) / 255;
        }
        return acc / (w * h);
      })()`;
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      return Number(r.result?.value ?? 0);
    }

    for (const s of shots) {
      const span = Math.max(2, s.end - s.start);
      const gap = Math.min(opts.gapFrames, Math.max(1, Math.floor(span / 3)));
      const anchors = [0.18, 0.48, 0.75];
      for (const frac of anchors) {
        const fA = Math.min(s.end - gap - 1, Math.max(s.start, s.start + Math.floor(span * frac)));
        const fB = Math.min(s.end - 1, fA + gap);
        const pngA = await captureFrame(fA);
        const pngB = await captureFrame(fB);
        const diff = await computeMeanDiff(pngA, pngB);
        const isFrozen = diff < opts.threshold;
        if (isFrozen) staticCount++;
        probes.push({
          shot: s.id,
          frameA: fA,
          frameB: fB,
          gapSec: Number((gap / fps).toFixed(2)),
          meanLumaDiff: Number(diff.toFixed(5)),
          status: isFrozen ? 'FREEZE_WARN' : 'MOVING',
        });
      }
    }

    const ok = !opts.strict || staticCount === 0;
    const report = {
      ok,
      input: htmlFile,
      shotsChecked: shots.length,
      probePairs: probes.length,
      freezeWarnings: staticCount,
      threshold: opts.threshold,
      probes,
    };

    if (opts.compact) {
      console.log(`[freeze-probe] ${staticCount === 0 ? 'PASS' : 'WARN'} | shots=${shots.length} | pairs=${probes.length} | freeze_warns=${staticCount}`);
    } else {
      console.log(JSON.stringify(report, null, 2));
    }
    if (!ok) process.exitCode = 1;
  } finally {
    try { ws?.close(); } catch {}
    try { proc?.kill(); } catch {}
    try { server.close(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error('[freeze-probe] ERROR:', e.message);
  process.exit(1);
});
