#!/usr/bin/env node
/**
 * capture_page_evidence.mjs (v6 Phase 2)
 * 透過本機無頭 Chrome / Edge CDP 擷取目標網頁的 2x 全頁長截圖，並於同一工作階段以 DOM getBoundingClientRect()
 * 實測指定 CSS 選擇器之精準座標表（輸出 layout.json），供 PageCam 放大鏡／螢光筆／巡游直接引用，杜絕目測偏移。
 *
 * 用法：
 *   node scripts/capture_page_evidence.mjs <urlOrHtmlPath> --out-dir assets/evidence [--selectors "h1,main,.hero"] [--width 1280] [--dpr 2] [--json]
 */

import { spawn } from 'node:child_process';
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
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  throw new Error('找不到本機 Chrome 或 Edge 瀏覽器，請設定 CHROME_PATH。');
}

function parseArgs(argv) {
  const pos = [];
  const opts = { outDir: 'out/evidence', selectors: 'h1,h2,main,article,section,button,a', width: 1280, dpr: 2, waitMs: 1200, json: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out-dir') opts.outDir = argv[++i];
    else if (a === '--selectors') opts.selectors = argv[++i];
    else if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--dpr') opts.dpr = Number(argv[++i]);
    else if (a === '--wait-ms') opts.waitMs = Number(argv[++i]);
    else if (a === '--json') opts.json = true;
    else pos.push(a);
  }
  if (!pos[0]) {
    console.error('用法: node scripts/capture_page_evidence.mjs <urlOrHtmlPath> --out-dir <dir> [--selectors "h1,h2,.card"] [--width 1280] [--dpr 2]');
    process.exit(1);
  }
  return { input: pos[0], ...opts };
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

async function main() {
  const opts = parseArgs(process.argv);
  let targetUrl = opts.input;
  if (!/^https?:|^file:/i.test(targetUrl)) {
    targetUrl = pathToFileURL(path.resolve(targetUrl)).href;
  }
  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const dbgPort = 9550 + Math.floor(Math.random() * 300);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-evidence-'));
  let proc = null;
  let ws = null;
  try {
    proc = spawn(findBrowser(), [
      '--headless=new',
      `--remote-debugging-port=${dbgPort}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${opts.width},900`,
      '--hide-scrollbars',
      '--mute-audio',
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

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', {
      width: opts.width, height: 900, deviceScaleFactor: opts.dpr, mobile: false,
    });
    await send('Page.navigate', { url: targetUrl });
    await new Promise((r) => setTimeout(r, opts.waitMs));

    const selectorList = opts.selectors.split(',').map((s) => s.trim()).filter(Boolean);
    const evalRes = await send('Runtime.evaluate', {
      expression: `(() => {
        const docH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 900);
        const docW = Math.max(document.documentElement.scrollWidth, ${opts.width});
        const selectors = ${JSON.stringify(selectorList)};
        const boxes = [];
        for (const sel of selectors) {
          let els = [];
          try { els = Array.from(document.querySelectorAll(sel)); } catch {}
          els.slice(0, 20).forEach((el, idx) => {
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) return;
            const x = r.left + window.scrollX;
            const y = r.top + window.scrollY;
            boxes.push({
              selector: sel,
              index: idx,
              text: (el.innerText || '').trim().slice(0, 80),
              px: { x: Math.round(x), y: Math.round(y), w: Math.round(r.width), h: Math.round(r.height) },
              norm: {
                x: Number((x / docW).toFixed(4)),
                y: Number((y / docH).toFixed(4)),
                w: Number((r.width / docW).toFixed(4)),
                h: Number((r.height / docH).toFixed(4)),
                cx: Number(((x + r.width * 0.5) / docW).toFixed(4)),
                cy: Number(((y + r.height * 0.5) / docH).toFixed(4)),
              },
            });
          });
        }
        return { title: document.title || '', docW, docH, dpr: ${opts.dpr}, boxes };
      })()`,
      returnByValue: true,
    });
    const layout = evalRes.result?.value || { docW: opts.width, docH: 900, dpr: opts.dpr, boxes: [] };
    const fullH = Math.min(12000, Math.max(900, layout.docH));
    await send('Emulation.setDeviceMetricsOverride', {
      width: opts.width, height: fullH, deviceScaleFactor: opts.dpr, mobile: false,
    });
    await new Promise((r) => setTimeout(r, 250));
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });

    const pngPath = path.join(outDir, 'page_full_2x.png');
    const jsonPath = path.join(outDir, 'layout.json');
    fs.writeFileSync(pngPath, Buffer.from(shot.data, 'base64'));
    fs.writeFileSync(jsonPath, JSON.stringify({ url: targetUrl, screenshot: 'page_full_2x.png', ...layout }, null, 2), 'utf8');

    const summary = { ok: true, screenshot: pngPath, layout: jsonPath, width: opts.width, height: fullH, dpr: opts.dpr, boxes: layout.boxes.length };
    if (opts.json) console.log(JSON.stringify(summary, null, 2));
    else console.log(`[capture-page] OK: ${pngPath} (${opts.width}x${fullH} @${opts.dpr}x, ${layout.boxes.length} boxes)`);
  } finally {
    try { ws?.close(); } catch {}
    try { proc?.kill(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((e) => {
  console.error('[capture-page] ERROR:', e.message);
  process.exit(1);
});
