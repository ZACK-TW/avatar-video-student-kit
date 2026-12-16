#!/usr/bin/env node
/**
 * audio_events_cli.mjs
 * 零外部依賴事件匯出（window.EV -> events.json）與人文原聲／紙張擬音離線 48kHz WAV 合成工具
 *
 * 子命令：
 *   export <htmlOrDir> --out events.json [--query "k=v"] [--json]
 *   synth [<events.json>] --out soundtrack.wav [--duration 8] [--default-score]
 *                         [--paper-gain -16] [--music-gain 0] [--hall-mix 0.25] [--seed 7] [--json]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const AcousticSynth = require(path.join(rootDir, 'assets', 'lib', 'acoustic-synth.js'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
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
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('找不到本機 Chrome 或 Edge 瀏覽器，請設定 CHROME_PATH。');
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
  throw new Error(`無法連線至無頭 Chrome CDP (port ${port})`);
}

async function cmdExport(args) {
  let input = null, outPath = null, query = '', asJson = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') outPath = args[++i];
    else if (a === '--query') query = args[++i] || '';
    else if (a === '--json') asJson = true;
    else if (!input) input = a;
  }
  if (!input || !outPath) {
    console.error('用法: node scripts/audio_events_cli.mjs export <htmlOrDir> --out events.json [--query "k=v"] [--json]');
    process.exit(1);
  }

  const resolved = path.resolve(input);
  const htmlFile = fs.statSync(resolved).isDirectory() ? path.join(resolved, 'index.html') : resolved;
  let serveDir = path.dirname(htmlFile);
  // If HTML references ../lib/ or sits in assets/examples/, serve from parent root so relative ../ assets resolve cleanly
  const parentDir = path.dirname(serveDir);
  const grandDir = path.dirname(parentDir);
  if (fs.existsSync(path.join(parentDir, 'lib'))) serveDir = parentDir;
  else if (fs.existsSync(path.join(grandDir, 'assets', 'lib'))) serveDir = grandDir;
  const relHtml = path.relative(serveDir, htmlFile).replace(/\\/g, '/');
  const { server, port: httpPort } = await startStaticServer(serveDir);
  const dbgPort = 9350 + Math.floor(Math.random() * 400);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-events-'));
  let proc = null;
  let ws = null;

  try {
    proc = spawn(findBrowser(), [
      '--headless=new',
      `--remote-debugging-port=${dbgPort}`,
      `--user-data-dir=${userDataDir}`,
      '--window-size=1280,720',
      '--no-first-run',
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
    const evalJs = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result?.value;
    };

    await send('Page.enable');
    const qSuffix = query ? `?${query.replace(/^\?/, '')}` : '';
    const encodedRel = relHtml.split('/').map(encodeURIComponent).join('/');
    await send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/${encodedRel}${qSuffix}` });

    await evalJs(`new Promise((resolve) => {
      const dl = Date.now() + 20000;
      const poll = () => {
        if (window.__VIDEO_READY__ === true || window.READY === true || (document.readyState === 'complete' && Date.now() > dl - 16000)) return resolve(true);
        if (Date.now() > dl) return resolve(false);
        setTimeout(poll, 100);
      };
      poll();
    })`);

    const extracted = await evalJs(`(() => {
      const ev = typeof window.getAudioEvents === 'function' ? window.getAudioEvents() : (Array.isArray(window.EV) ? window.EV : []);
      const meta = window.__VIDEO_META__ || {};
      const dur = Number(window.DUR || meta.durationSec || (meta.durationFrames && meta.fps ? meta.durationFrames / meta.fps : 0) || 0);
      return { durationSec: dur, events: ev };
    })()`);

    const outResolved = path.resolve(outPath);
    fs.mkdirSync(path.dirname(outResolved), { recursive: true });
    fs.writeFileSync(outResolved, JSON.stringify(extracted, null, 2), 'utf-8');

    const summary = { out: outResolved, durationSec: extracted.durationSec, count: (extracted.events || []).length };
    if (asJson) console.log(JSON.stringify(summary));
    else console.log(`[export-events] 已匯出 ${summary.count} 筆音畫事件 (dur=${summary.durationSec}s) -> ${outResolved}`);
  } finally {
    if (ws) {
      try { ws.send(JSON.stringify({ id: 999999, method: 'Browser.close', params: {} })); } catch {}
      try { ws.close(); } catch {}
    }
    if (proc && proc.exitCode === null) {
      await new Promise((resolve) => {
        let done = false;
        const fin = () => { if (!done) { done = true; resolve(); } };
        proc.once('exit', fin);
        try { proc.kill(); } catch {}
        setTimeout(() => {
          if (!done && proc.pid && process.platform === 'win32') {
            try { spawn('taskkill.exe', ['/pid', String(proc.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); } catch {}
          }
          setTimeout(fin, 250);
        }, 450);
      });
    }
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch {}
  }
}

function cmdSynth(args) {
  let eventsFile = null, outPath = null, duration = null, defaultScore = false;
  let paperGainDb = -22, musicGainDb = 0, hallMix = 0.25, seed = 7, asJson = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') outPath = args[++i];
    else if (a === '--duration') duration = Number(args[++i]);
    else if (a === '--default-score') defaultScore = true;
    else if (a === '--paper-gain') paperGainDb = Number(args[++i]);
    else if (a === '--music-gain') musicGainDb = Number(args[++i]);
    else if (a === '--hall-mix') hallMix = Number(args[++i]);
    else if (a === '--seed') seed = Number(args[++i]);
    else if (a === '--json') asJson = true;
    else if (!eventsFile) eventsFile = a;
  }

  if (!outPath) {
    console.error('用法: node scripts/audio_events_cli.mjs synth [events.json] --out soundtrack.wav [--duration 8] [--default-score] [--paper-gain -16] [--json]');
    process.exit(1);
  }

  let events = [];
  if (eventsFile) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(eventsFile), 'utf-8'));
    if (Array.isArray(raw)) {
      events = raw;
    } else {
      events = Array.isArray(raw.events) ? raw.events : [];
      if (duration == null && raw.durationSec > 0) duration = Number(raw.durationSec);
    }
  } else {
    defaultScore = true;
  }

  const finalDur = duration && duration > 0 ? duration : 8.0;
  const rendered = AcousticSynth.renderEventsToStereo(events, {
    duration: finalDur,
    includeDefaultScore: defaultScore,
    paperGainDb,
    musicGainDb,
    hallMix,
    seed,
  });
  const wav = AcousticSynth.encodeWav16Stereo(rendered.left, rendered.right, rendered.sampleRate);
  const outResolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(outResolved), { recursive: true });
  fs.writeFileSync(outResolved, wav);

  const report = {
    out: outResolved,
    bytes: wav.length,
    sampleRate: rendered.sampleRate,
    durationSec: rendered.durationSec,
    qa: rendered.qa,
  };
  if (asJson) {
    console.log(JSON.stringify(report));
  } else {
    console.log(`[synth-audio] 已合成 48kHz 立體聲 WAV (${rendered.durationSec}s, ${wav.length}B) -> ${outResolved}`);
    console.log(
      `  QA: peak=${rendered.qa.peakDb}dB rms=${rendered.qa.rmsDb}dB | ` +
      `music=${rendered.qa.musicEvents}ev paper=${rendered.qa.paperEvents}ev ` +
      `(paperBelowMusic=${rendered.qa.paperBelowMusicDb}dB, warmth<1.5kHz=${rendered.qa.paperWarmthUnder1500HzPct}%)`
    );
  }
}

const [sub, ...rest] = process.argv.slice(2);
if (sub === 'export') {
  cmdExport(rest).catch((e) => { console.error('[export-events] ERROR:', e.message); process.exit(1); });
} else if (sub === 'synth') {
  cmdSynth(rest);
} else {
  console.log('用法: node scripts/audio_events_cli.mjs <export|synth> [選項]');
  process.exit(sub ? 1 : 0);
}
