#!/usr/bin/env node
/**
 * extract_brand_colors.mjs (v6.2)
 * 透過本機無頭 Chrome / Edge CDP 載入目標網頁或本機 HTML，實測 DOM `getComputedStyle()` 與 `:root` CSS 變數，
 * 依 OKLCH 彩度與面積權重自動萃取主底色（canvas）、卡片面（surface）、文字色（ink）與高彩品牌強調色（accent / accent2），
 * 並以 `color-system.js` 進行 WCAG 2.1 自動校準，輸出可直接套入影片與 120 款 MG 的 14-Token 品牌色票 JSON。
 *
 * 用法：
 *   node scripts/extract_brand_colors.mjs <urlOrHtmlPath> [--out brand_theme.json] [--id brand:custom] [--name "品牌色"] [--wait-ms 1200] [--compact]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const ColorSystem = require(path.join(rootDir, 'assets', 'lib', 'color-system.js'));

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
  const opts = { out: null, id: null, name: null, waitMs: 1200, width: 1280, compact: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out') opts.out = argv[++i];
    else if (a === '--id') opts.id = argv[++i];
    else if (a === '--name') opts.name = argv[++i];
    else if (a === '--wait-ms') opts.waitMs = Number(argv[++i]);
    else if (a === '--width') opts.width = Number(argv[++i]);
    else if (a === '--compact') opts.compact = true;
    else pos.push(a);
  }
  if (!pos[0]) {
    console.error('用法: node scripts/extract_brand_colors.mjs <urlOrHtmlPath> [--out brand_theme.json] [--id brand:site] [--name "品牌名稱"] [--compact]');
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

function parseCssColorToHex(str) {
  if (!str) return null;
  const s = String(str).trim();
  if (/^#[0-9a-f]{3,6}$/i.test(s)) {
    const [r, g, b] = ColorSystem.hexToRgb(s);
    return ColorSystem.rgbToHex(r, g, b);
  }
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  if (a < 0.25) return null;
  return ColorSystem.rgbToHex(Number(m[1]), Number(m[2]), Number(m[3]));
}

function quantizeHex(hex) {
  const [r, g, b] = ColorSystem.hexToRgb(hex);
  const q = (v) => Math.min(255, Math.round(v / 8) * 8);
  return ColorSystem.rgbToHex(q(r), q(g), q(b));
}

function colorDistOklch(hexA, hexB) {
  const a = ColorSystem.hexToOklch(hexA);
  const b = ColorSystem.hexToOklch(hexB);
  const dh = Math.min(Math.abs(a.H - b.H), 360 - Math.abs(a.H - b.H)) / 180;
  return Math.hypot((a.L - b.L) * 2.2, (a.C - b.C) * 4.0, dh * (a.C + b.C) * 2.5);
}

function rankBuckets(entries, scorer) {
  const map = new Map();
  for (const it of entries) {
    const hex = parseCssColorToHex(it.color);
    if (!hex) continue;
    const key = quantizeHex(hex);
    const cur = map.get(key) || { hex, weight: 0, count: 0 };
    cur.weight += it.weight || 1;
    cur.count += 1;
    map.set(key, cur);
  }
  return Array.from(map.values())
    .map((b) => ({ ...b, oklch: ColorSystem.hexToOklch(b.hex), score: scorer ? scorer(b) : b.weight }))
    .sort((a, b) => b.score - a.score);
}

function synthesizeBrandTheme(rawSample, opts) {
  const canvasCandidates = rankBuckets(rawSample.backgrounds, (b) => b.weight);
  const canvas = (canvasCandidates[0] && canvasCandidates[0].hex) || '#f5f5f7';
  const dark = ColorSystem.relativeLuminance(canvas) < 0.26;

  const surfaceCandidates = rankBuckets(rawSample.surfaces, (b) => {
    const dist = colorDistOklch(b.hex, canvas);
    if (dist < 0.04 || dist > 0.65) return 0;
    return b.weight * (1 + dist);
  }).filter((b) => b.score > 0);
  const surface = (surfaceCandidates[0] && surfaceCandidates[0].hex) || ColorSystem.shiftOklch(canvas, dark ? 0.065 : -0.04, 1.05);

  const inkCandidates = rankBuckets(rawSample.texts, (b) => {
    const cr = ColorSystem.contrastRatio(b.hex, canvas);
    return cr >= 4.0 ? b.weight * (1 + Math.min(cr, 15) * 0.1) : b.weight * 0.05;
  });
  const rawInk = (inkCandidates[0] && inkCandidates[0].hex) || (dark ? '#f2f4f8' : '#1d1d1f');
  const textPrimary = ColorSystem.ensureContrast(rawInk, canvas, 7.0);

  const secondaryCand = inkCandidates.find((b) => colorDistOklch(b.hex, textPrimary) > 0.14 && ColorSystem.contrastRatio(b.hex, canvas) >= 3.2);
  const rawInk2 = (secondaryCand && secondaryCand.hex) || ColorSystem.shiftOklch(textPrimary, dark ? -0.22 : 0.24, 0.85);
  const textSecondary = ColorSystem.ensureContrast(rawInk2, canvas, 4.5);

  const accentCandidates = rankBuckets(rawSample.accents, (b) => {
    const lch = ColorSystem.hexToOklch(b.hex);
    if (lch.C < 0.045) return 0;
    if (colorDistOklch(b.hex, canvas) < 0.12) return 0;
    return b.weight * (0.5 + lch.C * 6.0);
  }).filter((b) => b.score > 0);

  const rawAccent = (accentCandidates[0] && accentCandidates[0].hex) || (dark ? '#5b8cff' : '#0066cc');
  const accent = ColorSystem.ensureContrast(rawAccent, canvas, 3.2);

  const accent2Cand = accentCandidates.find((b) => {
    const hA = ColorSystem.hexToOklch(accent).H;
    const hB = b.oklch.H;
    const dh = Math.min(Math.abs(hA - hB), 360 - Math.abs(hA - hB));
    return dh >= 35 && colorDistOklch(b.hex, accent) > 0.2;
  });
  const harmony = ColorSystem.generateHarmony(accent, 'split-complementary', dark);
  const accent2 = (accent2Cand && ColorSystem.ensureContrast(accent2Cand.hex, canvas, 3.0)) || harmony.counterpart;

  const dataSeries = [
    accent,
    accent2,
    ...accentCandidates.slice(1, 5).map((x) => x.hex).filter((h) => h !== accent && h !== accent2),
    ...harmony.swatches,
  ].filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 5);

  let hostSlug = 'custom';
  try {
    const u = new URL(rawSample.url);
    hostSlug = (u.hostname || path.basename(u.pathname, path.extname(u.pathname)) || 'custom').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  } catch {}

  const themeRaw = {
    id: opts.id || `brand:${hostSlug}`,
    name: opts.name || `品牌萃取 · ${rawSample.title || hostSlug}`,
    group: 'brand',
    tone: dark ? 'dark' : 'light',
    keywords: ['brand', 'extracted', hostSlug],
    canvas,
    surface,
    textPrimary,
    textSecondary,
    accent,
    accent2,
    counterAct: dark ? 'editorial:apple-light' : 'editorial:apple-dark',
    defaultBackdrop: dark ? 'mesh-flow-dark' : 'pastel-mesh-flow',
    defaultFrame: dark ? 'browser-retro' : 'hairline',
    dataSeries,
  };

  const normalized = ColorSystem.normalizeTheme(themeRaw);
  const exported = ColorSystem.exportThemeForPipeline(normalized);
  return {
    sourceUrl: rawSample.url,
    pageTitle: rawSample.title,
    extractedPaletteCount: {
      backgrounds: canvasCandidates.length,
      surfaces: surfaceCandidates.length,
      texts: inkCandidates.length,
      accents: accentCandidates.length,
    },
    cssCustomPropsFound: rawSample.cssVars.slice(0, 12),
    theme: exported,
    mgTheme: ColorSystem.toMGTheme(normalized),
    chapterSwatches: ColorSystem.generateChapterSwatches(normalized, 4),
    tonalScale: ColorSystem.generateTonalScale(accent),
  };
}

async function main() {
  const opts = parseArgs(process.argv);
  let targetUrl = opts.input;
  if (!/^https?:|^file:/i.test(targetUrl)) {
    targetUrl = pathToFileURL(path.resolve(targetUrl)).href;
  }

  const dbgPort = 9650 + Math.floor(Math.random() * 280);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-brand-'));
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
    await send('Page.navigate', { url: targetUrl });
    await new Promise((r) => setTimeout(r, opts.waitMs));

    const evalRes = await send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const backgrounds = [];
        const surfaces = [];
        const texts = [];
        const accents = [];
        const cssVars = [];

        const pushColor = (arr, color, weight) => {
          if (!color || color === 'transparent' || color === 'rgba(0, 0, 0, 0)') return;
          arr.push({ color, weight });
        };

        // 1. Inspect :root CSS custom properties
        try {
          const rootStyle = getComputedStyle(document.documentElement);
          for (const sheet of Array.from(document.styleSheets || [])) {
            let rules = [];
            try { rules = Array.from(sheet.cssRules || []); } catch {}
            for (const r of rules) {
              if (r.selectorText && /:root|html|body/i.test(r.selectorText) && r.style) {
                for (let i = 0; i < r.style.length; i++) {
                  const prop = r.style[i];
                  if (!prop || !prop.startsWith('--')) continue;
                  const val = rootStyle.getPropertyValue(prop).trim();
                  const vl = val.toLowerCase();
                  if (vl.startsWith('#') || vl.startsWith('rgb(') || vl.startsWith('rgba(')) {
                    cssVars.push({ prop, val });
                    if (/accent|brand|primary|highlight|cta/i.test(prop)) pushColor(accents, val, 18);
                    else if (/bg|canvas|ground/i.test(prop)) pushColor(backgrounds, val, 14);
                    else if (/surface|panel|card/i.test(prop)) pushColor(surfaces, val, 12);
                    else if (/ink|text|fg/i.test(prop)) pushColor(texts, val, 10);
                  }
                }
              }
            }
          }
        } catch {}

        // 2. Body / html background
        if (document.body) {
          const bs = getComputedStyle(document.body);
          pushColor(backgrounds, bs.backgroundColor, 50);
          pushColor(texts, bs.color, 20);
        }
        const hs = getComputedStyle(document.documentElement);
        pushColor(backgrounds, hs.backgroundColor, 30);

        // 3. Structural containers, cards, headings, buttons, links
        const els = Array.from(document.querySelectorAll('header,nav,main,section,article,aside,div,h1,h2,h3,p,a,button,span,input,select')).slice(0, 320);
        for (const el of els) {
          const rect = el.getBoundingClientRect();
          if (rect.width < 4 || rect.height < 4) continue;
          const st = getComputedStyle(el);
          if (st.visibility === 'hidden' || st.display === 'none' || Number(st.opacity) < 0.2) continue;
          const area = Math.min(rect.width * rect.height, 400000) / 10000;
          const tag = el.tagName.toLowerCase();
          const cls = String(el.className || '').toLowerCase();

          if (tag === 'main' || tag === 'section') {
            pushColor(backgrounds, st.backgroundColor, Math.max(2, area * 0.4));
          }
          if (tag === 'header' || tag === 'nav' || tag === 'article' || tag === 'aside' || /card|panel|box|modal|surface/.test(cls)) {
            pushColor(surfaces, st.backgroundColor, Math.max(2, area * 0.6));
          }
          if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'p') {
            const w = tag === 'h1' ? 14 : tag === 'h2' ? 10 : 6;
            pushColor(texts, st.color, w);
          }
          if (tag === 'button' || tag === 'a' || /btn|primary|accent|badge|cta|active|selected/.test(cls)) {
            const w = /primary|accent|cta|active|selected/.test(cls) ? 22 : 10;
            pushColor(accents, st.backgroundColor, w);
            pushColor(accents, st.borderTopColor, w * 0.5);
            pushColor(accents, st.color, w * 0.7);
          }
        }

        return {
          url: location.href,
          title: document.title || '',
          backgrounds,
          surfaces,
          texts,
          accents,
          cssVars,
        };
      })()`,
    });

    const rawSample = evalRes.result && evalRes.result.value;
    if (!rawSample) {
      const detail = evalRes.exceptionDetails ? JSON.stringify(evalRes.exceptionDetails) : '';
      throw new Error(`無法讀取頁面樣式資料 ${detail}`);
    }

    const output = synthesizeBrandTheme(rawSample, opts);
    if (opts.out) {
      const outPath = path.resolve(opts.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(output, null, 2), 'utf8');
    }
    console.log(opts.compact ? JSON.stringify(output) : JSON.stringify(output, null, 2));
  } finally {
    try { if (ws) ws.close(); } catch {}
    try { if (proc) proc.kill(); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error(err.stack || err.message || String(err));
  process.exit(1);
});
