#!/usr/bin/env node
/**
 * readcheck.mjs
 * 零外部依賴（Node 24 原生 WebSocket + 本機 Chrome/Edge CDP）中文／英文閱讀停留時間自動 QA 工具。
 *
 * 契約：
 *   1. 優先呼叫頁面 window.TEXTS(t)（或 window.getVisibleTexts(frame)），預期回傳：
 *      [{ id, text, x0, y0, x1, y1, pass?: boolean }]
 *   2. 若頁面尚未實作 window.TEXTS，可啟用 --dom-fallback 自動讀取可見 DOM 文字節點與邊界框。
 *   3. 支援雙時間軸介面：
 *      - 既定專案契約：window.renderFrame(frame) + --fps / --frames（或自動讀 video.project.json）
 *      - 時間契約：window.render(t) + window.DUR
 *
 * 閱讀秒數公式（支援中英混排）：
 *   requiredSec = max(minHold, cjkChars / cjkCps + latinChars / latinCps + pad)
 *   預設：cjkCps=4.5（一般成人）；--preset elementary 時 cjkCps=3.2（國小教材如 doctor-spark）
 *
 * 用法：
 *   node scripts/readcheck.mjs <htmlOrDir> [--fps 30] [--frames 300] [--step 0.1]
 *                              [--cjk-cps 4.5] [--latin-cps 15] [--pad 1.5] [--min 1.5]
 *                              [--preset adult|elementary] [--safe reels|tiktok|shorts]
 *                              [--width 1280] [--height 720] [--dom-fallback] [--json] [--compact] [--strict]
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
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

const SAFE_AREAS = {
  reels: { top: 0.14, bottom: 0.22, left: 0.05, right: 0.15 },
  tiktok: { top: 0.12, bottom: 0.24, left: 0.05, right: 0.16 },
  shorts: { top: 0.13, bottom: 0.22, left: 0.05, right: 0.15 },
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

function parseArgs(argv) {
  const pos = [];
  const opts = {
    width: 1280,
    height: 720,
    fps: null,
    frames: null,
    duration: null,
    step: 0.1,
    cjkCps: 4.5,
    latinCps: 15.0,
    pad: 1.5,
    minHold: 1.5,
    preset: 'adult',
    safe: '',
    query: '',
    domFallback: false,
    json: false,
    compact: false,
    strict: false,
    port: 9300 + Math.floor(Math.random() * 400),
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--height') opts.height = Number(argv[++i]);
    else if (a === '--fps') opts.fps = Number(argv[++i]);
    else if (a === '--frames') opts.frames = Number(argv[++i]);
    else if (a === '--duration') opts.duration = Number(argv[++i]);
    else if (a === '--step') opts.step = Number(argv[++i]);
    else if (a === '--cjk-cps') opts.cjkCps = Number(argv[++i]);
    else if (a === '--latin-cps') opts.latinCps = Number(argv[++i]);
    else if (a === '--pad') opts.pad = Number(argv[++i]);
    else if (a === '--min') opts.minHold = Number(argv[++i]);
    else if (a === '--preset') opts.preset = String(argv[++i] || 'adult');
    else if (a === '--safe') opts.safe = String(argv[++i] || '').toLowerCase();
    else if (a === '--query') opts.query = String(argv[++i] || '');
    else if (a === '--dom-fallback') opts.domFallback = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--compact') opts.compact = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--help' || a === '-h') {
      console.log(`用法：node scripts/readcheck.mjs <htmlOrProjectDir> [選項]
選項：
  --width N --height N     視窗尺寸（預設 1280x720，或讀 video.project.json）
  --fps N --frames N       指定幀率與總幀數（未指定時讀 video.project.json 或 window.DUR）
  --step SEC               取樣間隔秒數（預設 0.1s）
  --preset adult|elementary  elementary 自動設 cjk-cps=3.2（適用國小教材）
  --cjk-cps N              中文每秒字數（預設 4.5）
  --latin-cps N            英文每秒字母數（預設 15）
  --pad SEC --min SEC      緩衝秒數與最短停留（預設 1.5 / 1.5）
  --safe reels|tiktok|shorts 檢查文字是否侵入短影音平台 UI 遮擋區
  --dom-fallback           頁面無 window.TEXTS 時改掃描可見 DOM 文字
  --json --compact --strict 輸出格式與嚴格失敗退出碼`);
      process.exit(0);
    } else pos.push(a);
  }
  if (opts.preset === 'elementary' && !argv.includes('--cjk-cps')) {
    opts.cjkCps = 3.2;
    opts.minHold = Math.max(opts.minHold, 2.0);
  }
  if (pos.length < 1) {
    console.error('請指定 HTML 檔案或專案資料夾。使用 --help 查看選項。');
    process.exit(1);
  }
  return { input: pos[0], ...opts };
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      let filePath = path.join(rootDir, urlPath === '/' ? 'index.html' : urlPath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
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
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result ? res.result.value : undefined;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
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

function countChars(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const cjk = (clean.match(/[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g) || []).length;
  const latin = (clean.match(/[A-Za-z0-9]/g) || []).length;
  return { clean, cjk, latin };
}

function requiredSeconds(text, opts) {
  const { cjk, latin } = countChars(text);
  if (cjk === 0 && latin === 0) return 0;
  return Math.max(opts.minHold, cjk / opts.cjkCps + latin / opts.latinCps + opts.pad);
}

function checkBoundsAndSafe(box, width, height, safeKey) {
  const issues = [];
  if (box.x0 < -1 || box.y0 < -1 || box.x1 > width + 1 || box.y1 > height + 1) {
    issues.push(`文字框超出畫幅 [${Math.round(box.x0)},${Math.round(box.y0)},${Math.round(box.x1)},${Math.round(box.y1)}]`);
  }
  if (safeKey && SAFE_AREAS[safeKey]) {
    const s = SAFE_AREAS[safeKey];
    const minX = width * s.left;
    const maxX = width * (1 - s.right);
    const minY = height * s.top;
    const maxY = height * (1 - s.bottom);
    if (box.x0 < minX || box.x1 > maxX || box.y0 < minY || box.y1 > maxY) {
      issues.push(`侵入 ${safeKey} 平台安全區`);
    }
  }
  return issues;
}

async function main() {
  const opts = parseArgs(process.argv);
  const resolved = path.resolve(opts.input);
  let htmlFile;
  if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
    htmlFile = path.join(resolved, 'index.html');
  } else if (fs.existsSync(resolved)) {
    htmlFile = resolved;
  } else {
    throw new Error(`找不到檔案或目錄: ${resolved}`);
  }
  const htmlDir = path.dirname(htmlFile);
  let rootDir = htmlDir;
  const parentDir = path.dirname(htmlDir);
  const grandDir = path.dirname(parentDir);
  if (fs.existsSync(path.join(parentDir, 'lib'))) rootDir = parentDir;
  else if (fs.existsSync(path.join(grandDir, 'assets', 'lib'))) rootDir = grandDir;
  const relHtml = path.relative(rootDir, htmlFile).replace(/\\/g, '/');

  // Optional auto-load from video.project.json
  const projPath = path.join(htmlDir, 'video.project.json');
  if (fs.existsSync(projPath)) {
    try {
      const pj = JSON.parse(fs.readFileSync(projPath, 'utf-8'));
      if (!process.argv.includes('--width') && pj.width) opts.width = Number(pj.width);
      if (!process.argv.includes('--height') && pj.height) opts.height = Number(pj.height);
      if (opts.fps == null && pj.fps) opts.fps = Number(pj.fps);
      if (opts.frames == null && pj.durationFrames) opts.frames = Number(pj.durationFrames);
    } catch {}
  }

  const { server, port: httpPort } = await startStaticServer(rootDir);
  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-readcheck-'));
  let proc = null;
  let cdp = null;

  try {
    proc = spawn(browserPath, [
      '--headless=new',
      `--remote-debugging-port=${opts.port}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${opts.width},${opts.height}`,
      '--hide-scrollbars',
      '--disable-gpu-sandbox',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ], { stdio: 'ignore' });

    const wsUrl = await waitForTarget(opts.port);
    cdp = new CDPClient(wsUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: opts.width,
      height: opts.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const querySuffix = opts.query ? `?${opts.query.replace(/^\?/, '')}` : '';
    const encodedRel = relHtml.split('/').map(encodeURIComponent).join('/');
    const url = `http://127.0.0.1:${httpPort}/${encodedRel}${querySuffix}`;
    await cdp.send('Page.navigate', { url });

    // Wait for page readiness (window.__VIDEO_READY__ || window.READY || document readyState)
    await cdp.eval(`new Promise((resolve) => {
      const deadline = Date.now() + 30000;
      const poll = () => {
        if (window.__VIDEO_READY__ === true || window.READY === true) return resolve(true);
        if (document.readyState === 'complete' && (typeof window.renderFrame === 'function' || typeof window.render === 'function' || Date.now() > deadline - 25000)) {
          return resolve(true);
        }
        if (Date.now() > deadline) return resolve(false);
        setTimeout(poll, 100);
      };
      poll();
    })`);

    const cap = await cdp.eval(`({
      hasRenderFrame: typeof window.renderFrame === 'function',
      hasRender: typeof window.render === 'function',
      hasTexts: typeof window.TEXTS === 'function',
      hasGetVisibleTexts: typeof window.getVisibleTexts === 'function',
      dur: Number(window.DUR || (window.__VIDEO_META__ && window.__VIDEO_META__.durationSec) || 0),
      fps: Number((window.__VIDEO_META__ && window.__VIDEO_META__.fps) || 0),
      totalFrames: Number((window.__VIDEO_META__ && window.__VIDEO_META__.durationFrames) || 0)
    })`);

    const fps = opts.fps || cap.fps || 30;
    let duration = opts.duration || (opts.frames ? opts.frames / fps : 0) || (cap.totalFrames ? cap.totalFrames / fps : 0) || cap.dur;
    if (!duration || duration <= 0) {
      throw new Error('無法自動推斷影片時長，請傳入 --frames N --fps 30 或 --duration SEC，或在頁面設定 window.DUR。');
    }

    if (!cap.hasTexts && !cap.hasGetVisibleTexts && !opts.domFallback) {
      throw new Error('頁面未實作 window.TEXTS(t) / window.getVisibleTexts(frame)。請在頁面實作該契約，或加上 --dom-fallback 掃描 DOM 文字。');
    }

    const totalSteps = Math.max(1, Math.floor(duration / opts.step));
    const active = new Map(); // key -> current open span
    const finishedSpans = [];

    const closeMissing = (seenKeys, prevT) => {
      for (const [key, span] of active.entries()) {
        if (!seenKeys.has(key)) {
          span.endT = prevT;
          finishedSpans.push(span);
          active.delete(key);
        }
      }
    };

    let prevT = 0;
    for (let s = 0; s <= totalSteps; s++) {
      const t = Math.min(duration, Number((s * opts.step).toFixed(4)));
      const frame = Math.min(Math.max(0, Math.round(t * fps)), Math.max(0, Math.round(duration * fps) - 1));

      const items = await cdp.eval(`(async () => {
        if (typeof window.renderFrame === 'function') await window.renderFrame(${frame});
        else if (typeof window.render === 'function') await window.render(${t});
        if (typeof window.TEXTS === 'function') return window.TEXTS(${t}) || [];
        if (typeof window.getVisibleTexts === 'function') return window.getVisibleTexts(${frame}) || [];
        const out = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node, idx = 0;
        while ((node = walker.nextNode())) {
          const txt = (node.nodeValue || '').trim();
          if (!txt) continue;
          const el = node.parentElement;
          if (!el) continue;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.15) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          out.push({ id: el.id || el.dataset.textId || ('dom_' + (++idx)), text: txt, x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
        }
        return out;
      })()`);

      const seen = new Set();
      for (const it of (items || [])) {
        const clean = String(it.text || '').replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const key = it.id ? String(it.id) : clean;
        seen.add(key);
        const boundsIssues = checkBoundsAndSafe(it, opts.width, opts.height, opts.safe);
        if (!active.has(key)) {
          active.set(key, {
            id: key,
            text: clean,
            startT: t,
            endT: t,
            pass: Boolean(it.pass),
            mutated: false,
            boundsIssues: new Set(boundsIssues),
          });
        } else {
          const sp = active.get(key);
          sp.endT = t;
          if (clean !== sp.text) {
            sp.mutated = true;
            if (clean.length > sp.text.length) sp.text = clean;
          }
          for (const bi of boundsIssues) sp.boundsIssues.add(bi);
        }
      }
      closeMissing(seen, prevT);
      prevT = t;
    }

    for (const span of active.values()) {
      span.endT = duration;
      finishedSpans.push(span);
    }

    const findings = finishedSpans.map((sp) => {
      const shownSec = Number((sp.endT - sp.startT + opts.step).toFixed(2));
      const reqSec = Number(requiredSeconds(sp.text, opts).toFixed(2));
      const { cjk, latin } = countChars(sp.text);
      const issues = [...sp.boundsIssues];
      if (!sp.pass && reqSec > 0 && shownSec + 0.05 < reqSec) {
        issues.push(`停留 ${shownSec}s 短於建議閱讀時間 ${reqSec}s（中文 ${cjk} 字 / 英數 ${latin} 字）`);
      }
      if (sp.mutated && !sp.pass) {
        issues.push('同一 id 文字內容中途變動（若為打字機效果，請於首幀回報完整字數或確保打完後停留足夠時間）');
      }
      return {
        id: sp.id,
        text: sp.text,
        startT: sp.startT,
        endT: sp.endT,
        shownSec,
        requiredSec: reqSec,
        passOverride: sp.pass,
        status: issues.length ? 'FAIL' : 'PASS',
        issues,
      };
    });

    const fails = findings.filter((f) => f.status === 'FAIL');
    const summary = {
      status: fails.length ? 'FAIL' : 'PASS',
      durationSec: Number(duration.toFixed(2)),
      fps,
      preset: opts.preset,
      cjkCps: opts.cjkCps,
      latinCps: opts.latinCps,
      totalItems: findings.length,
      failCount: fails.length,
      items: findings,
    };

    if (opts.json) {
      console.log(JSON.stringify(summary, null, opts.compact ? 0 : 2));
    } else if (opts.compact) {
      console.log(`${summary.status} | readcheck | items=${summary.totalItems} fails=${summary.failCount} dur=${summary.durationSec}s cjkCps=${opts.cjkCps}`);
      for (const f of fails) {
        console.log(`  FAIL [${f.startT.toFixed(1)}-${f.endT.toFixed(1)}s] "${f.text.slice(0, 28)}" -> ${f.issues.join('; ')}`);
      }
    } else {
      console.log(`=== readcheck [${summary.status}] dur=${summary.durationSec}s fps=${fps} (cjkCps=${opts.cjkCps}, latinCps=${opts.latinCps}) ===`);
      for (const f of findings) {
        const tag = f.passOverride ? 'SKIP' : f.status;
        const msg = f.issues.length ? ` -> ${f.issues.join(' | ')}` : '';
        console.log(`  [${tag.padEnd(4)}] ${f.startT.toFixed(2)}s–${f.endT.toFixed(2)}s (${f.shownSec}s / req ${f.requiredSec}s) "${f.text}"${msg}`);
      }
    }

    process.exitCode = (opts.strict && fails.length > 0) ? 1 : 0;
  } finally {
    if (cdp) {
      try { await cdp.send('Browser.close'); } catch {}
      cdp.close();
    }
    if (proc && proc.exitCode === null) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        proc.once('exit', finish);
        try { proc.kill(); } catch {}
        setTimeout(() => {
          if (!done && proc.pid) {
            if (process.platform === 'win32') {
              try { spawn('taskkill.exe', ['/pid', String(proc.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }); } catch {}
            } else {
              try { proc.kill('SIGKILL'); } catch {}
            }
          }
          setTimeout(finish, 250);
        }, 500);
      });
    }
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    } catch {}
  }
}

main().catch((err) => {
  console.error(`[readcheck] ERROR: ${err.message}`);
  process.exit(1);
});
