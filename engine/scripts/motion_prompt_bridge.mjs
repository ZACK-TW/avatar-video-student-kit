#!/usr/bin/env node
/**
 * motion_prompt_bridge.mjs
 * Motion Prompt 636 項（18 包，MIT License）離線雙語索引與本機橋接 CLI
 * 上游：showheyohtaki/motion-prompt + sadjjk/motion-prompt-zh（完全向下相容 #001–#264 舊編號與 #1-001–#4-106 新編號）
 *
 * 預設 100% 離線讀取 assets/data/motion-prompt-catalog.json；
 * 新增 `pick` 子命令：啟動本機 127.0.0.1 暫時伺服器開啟離線畫廊，點「送出給 AI」直接回傳所選編號、規格與備註。
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const catalogPath = path.join(rootDir, 'assets', 'data', 'motion-prompt-catalog.json');

const DEFAULT_BASES = [
  'https://motion.sadjjk.cn/api/v1',
  'https://raw.githubusercontent.com/sadjjk/motion-prompt-zh/release/api/v1',
  'https://showheyohtaki.github.io/motion-prompt/api/v1',
];

function loadCatalog() {
  if (!fs.existsSync(catalogPath)) {
    console.error(`找不到離線目錄檔：${catalogPath}`);
    process.exit(1);
  }
  return JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
}

function getFlag(argv, name, fallback = null) {
  const idx = argv.indexOf(name);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
}

function hasFlag(argv, name) {
  return argv.includes(name);
}

function positionalArgs(argv, valueFlags) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valueFlags.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith('--')) continue;
    out.push(a);
  }
  return out;
}

function normalizeId(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const grpMatch = s.match(/#?([1-4])-(\d{1,3})\b/);
  if (grpMatch) return `${grpMatch[1]}-${grpMatch[2].padStart(3, '0')}`;
  const urlMatch = s.match(/#(\d{1,3})\b/);
  if (urlMatch) return urlMatch[1].padStart(3, '0');
  const numMatch = s.match(/^#?(\d{1,3})$/);
  if (numMatch) return numMatch[1].padStart(3, '0');
  return null;
}

function buildLookupMaps(catalog) {
  const byId = new Map();
  const byUpstream = new Map();
  for (const e of catalog.elements) {
    byId.set(e.id, e);
    if (e.upstream) byUpstream.set(String(e.upstream).padStart(3, '0'), e);
  }
  return { byId, byUpstream };
}

function resolveElement(maps, raw) {
  const nid = normalizeId(raw);
  if (!nid) return null;
  return maps.byId.get(nid) || maps.byUpstream.get(nid) || null;
}

function splitPacks(packFlag) {
  if (!packFlag) return null;
  return new Set(packFlag.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

function buildPromptText(el, packMeta, opts = {}) {
  const subject = opts.subject || '<SUBJECT>';
  const style = opts.style || '';
  const aspect = opts.aspect || '16:9';
  const mode = packMeta?.studioMapping?.mode || 'code-and-spec';

  if (el.pack === 'photo' || el.pack === 'artstyle') {
    const lines = el.specEn.filter((l) => !/diagonal wipe|sample|card/i.test(l));
    return [
      `Style / Look: ${el.nameEn} (${el.nameZhHant}) — ${el.meaningEn}.`,
      `Subject: ${subject}${style ? `. Visual direction: ${style}` : ''}.`,
      `Aspect ratio: ${aspect}.`,
      lines.length ? `Visual details:\n- ${lines.join('\n- ')}` : '',
      `Reference: https://showheyohtaki.github.io/motion-prompt/#${el.id}`,
    ].filter(Boolean).join('\n');
  }

  return [
    `Based on Motion Prompt #${el.id} (${el.nameEn} / ${el.nameZhHant}): ${el.meaningEn}.`,
    `Subject: ${subject}${style ? `. Style: ${style}` : ''}. Aspect ratio: ${aspect}.`,
    `Motion / Framing specification:`,
    ...el.specEn.map((s) => `- ${s}`),
    mode === 'code-and-prompt'
      ? `Note: Keep one clear move per shot; video-generation models (Google Flow / Veo) treat timings as guidance.`
      : `Note: For deterministic programmatic Canvas 2D rendering, preserve exact timings/easings and wrap via MotionPromptAdapter.`,
    `Reference: https://showheyohtaki.github.io/motion-prompt/#${el.id}`,
  ].join('\n');
}

function cmdList(catalog, rest) {
  const packFilter = splitPacks(getFlag(rest, '--pack', null));
  const compact = hasFlag(rest, '--compact');
  const asJson = hasFlag(rest, '--json');

  if (!packFilter) {
    if (asJson) {
      console.log(JSON.stringify(catalog.packs, null, compact ? 0 : 2));
      return;
    }
    if (compact) {
      for (const p of catalog.packs) {
        const skills = p.studioMapping?.skills?.join(',') || '';
        console.log(`${p.pack} (#${p.first}-#${p.last}, ${p.count}) | ${p.titleZhHant} (${p.titleEn}) | ${p.width}x${p.height} ${p.cycle}s | skills=${skills}`);
      }
      return;
    }
    console.log(`Motion Prompt 離線雙語目錄（${catalog.packs.length} 包 / ${catalog.count} 項｜${catalog.license}）\n`);
    for (const p of catalog.packs) {
      const cats = p.categories.map((c) => c.zhHant).join(' / ');
      console.log(`- ${p.pack} (#${p.first}–#${p.last}, ${p.count} 項) — ${p.titleZhHant} / ${p.titleEn}`);
      console.log(`  分類：${cats} | 卡片：${p.width}x${p.height} · 週期 ${p.cycle}s`);
      if (p.studioMapping) {
        console.log(`  本製程對應：${p.studioMapping.skills.join(', ')} → ${p.studioMapping.modules.join(', ')}`);
      }
    }
    return;
  }

  const items = catalog.elements.filter((e) => packFilter.has(e.pack));
  if (items.length === 0) {
    console.error(`找不到指定 pack：${[...packFilter].join(', ')}。可用 pack：${catalog.packs.map((p) => p.pack).join(', ')}`);
    process.exit(1);
  }
  if (asJson) {
    console.log(JSON.stringify(items, null, compact ? 0 : 2));
    return;
  }
  for (const e of items) {
    if (compact) {
      console.log(`#${e.id} [${e.pack}/${e.category}] ${e.nameZhHant} (${e.nameEn}) — ${e.meaningZhHant}`);
    } else {
      console.log(`#${e.id} ${e.nameZhHant} (${e.nameEn}) [${e.pack}]`);
      console.log(`  說明：${e.meaningZhHant}`);
      console.log(`  說法：${e.askZhHant}`);
    }
  }
}

function cmdSearch(catalog, rest) {
  const packFilter = splitPacks(getFlag(rest, '--pack', null));
  const limit = Math.max(1, Number(getFlag(rest, '--limit', '12')) || 12);
  const compact = hasFlag(rest, '--compact');
  const asJson = hasFlag(rest, '--json');
  const words = positionalArgs(rest, new Set(['--pack', '--limit']))
    .join(' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    console.error('用法：motion-prompt-search <關鍵字...> [--pack motion,camera] [--limit 12] [--compact]');
    process.exit(1);
  }

  const scored = [];
  for (const e of catalog.elements) {
    if (packFilter && !packFilter.has(e.pack)) continue;
    let score = 0;
    const fields = [
      { text: e.id, weight: 12 },
      { text: e.slug, weight: 8 },
      { text: e.nameZhHant, weight: 10 },
      { text: e.nameEn, weight: 10 },
      { text: (e.tags || []).join(' '), weight: 7 },
      { text: e.meaningZhHant, weight: 6 },
      { text: e.meaningEn, weight: 5 },
      { text: e.askZhHant, weight: 4 },
      { text: e.summaryEn, weight: 3 },
      { text: (e.specEn || []).join(' '), weight: 2 },
      { text: `${e.pack} ${e.category}`, weight: 3 },
    ];
    for (const w of words) {
      let matched = false;
      for (const f of fields) {
        if (f.text && String(f.text).toLowerCase().includes(w)) {
          score += f.weight;
          matched = true;
        }
      }
      if (matched) score += 2;
    }
    if (score > 0) scored.push({ score, item: e });
  }

  scored.sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
  const top = scored.slice(0, limit);

  if (asJson) {
    console.log(JSON.stringify(top.map((t) => ({ score: t.score, ...t.item })), null, compact ? 0 : 2));
    return;
  }
  if (top.length === 0) {
    console.log(`查無符合「${words.join(' ')}」的項目。`);
    return;
  }
  for (const { score, item: e } of top) {
    if (compact) {
      console.log(`#${e.id} [${e.pack}] ${e.nameZhHant} (${e.nameEn}) | ${e.meaningZhHant} | score=${score}`);
    } else {
      console.log(`#${e.id} ${e.nameZhHant} (${e.nameEn}) [${e.pack}/${e.category}] (score=${score})`);
      console.log(`  說明：${e.meaningZhHant} — ${e.summaryEn}`);
      console.log(`  說法：${e.askZhHant}`);
      console.log(`  範例：https://showheyohtaki.github.io/motion-prompt/#${e.id}`);
    }
  }
}

function cmdSpec(catalog, rest) {
  const compact = hasFlag(rest, '--compact');
  const asJson = hasFlag(rest, '--json');
  const wantPrompt = hasFlag(rest, '--prompt');
  const subject = getFlag(rest, '--subject', '<SUBJECT>');
  const style = getFlag(rest, '--style', '');
  const aspect = getFlag(rest, '--aspect', '16:9');
  const ids = positionalArgs(rest, new Set(['--subject', '--style', '--aspect']));

  if (ids.length === 0) {
    console.error('用法：motion-prompt-spec <id...> [--prompt] [--subject "..."] [--style "..."] [--aspect 16:9] [--compact]');
    process.exit(1);
  }
  if (ids.length > 8) {
    console.error('單次最多查詢 8 個 ID（避免過長輸出）。');
    process.exit(1);
  }

  const maps = buildLookupMaps(catalog);
  const packByName = new Map(catalog.packs.map((p) => [p.pack, p]));
  const results = [];

  for (const raw of ids) {
    const el = resolveElement(maps, raw);
    if (!el) {
      console.error(`找不到 ID：${raw}（支援新編號 #1-001–#4-106 或舊編號 #001–#264）`);
      process.exit(1);
    }
    const packMeta = packByName.get(el.pack);
    results.push({
      ...el,
      demoUrl: `https://motion.sadjjk.cn/#${el.id}`,
      kitUrl: `https://raw.githubusercontent.com/sadjjk/motion-prompt-zh/release/api/v1/kit/${el.pack}.js`,
      elementUrl: `https://raw.githubusercontent.com/sadjjk/motion-prompt-zh/release/api/v1/en/e/${el.id}.txt`,
      studioMapping: packMeta?.studioMapping || null,
      generatedPrompt: wantPrompt ? buildPromptText(el, packMeta, { subject, style, aspect }) : undefined,
    });
  }

  if (asJson) {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, compact ? 0 : 2));
    return;
  }

  for (const r of results) {
    if (wantPrompt && compact) {
      console.log(r.generatedPrompt);
      console.log('---');
      continue;
    }
    console.log(`=== Motion Prompt #${r.id} · ${r.nameZhHant} (${r.nameEn}) ===`);
    console.log(`Pack: ${r.pack} (${r.category}) | Card: ${r.width}x${r.height} px | Cycle: ${r.cycle} s`);
    console.log(`意義：${r.meaningZhHant} (${r.meaningEn})`);
    console.log(`摘要：${r.summaryEn}`);
    console.log(`適用：${r.useEn}`);
    console.log(`對 AI 說法：${r.askZhHant}`);
    console.log(`Tags: ${(r.tags || []).join(', ')}`);
    console.log(`規格（Spec）：`);
    for (const s of r.specEn || []) console.log(`  - ${s}`);
    if (r.studioMapping) {
      console.log(`本製程對應：`);
      console.log(`  - Skills: ${r.studioMapping.skills.join(', ')}`);
      console.log(`  - Modules: ${r.studioMapping.modules.join(', ')}`);
      console.log(`  - Usage: ${r.studioMapping.usage}`);
    }
    console.log(`Live Demo: ${r.demoUrl}`);
    console.log(`Attribution: // Motion Prompt #${r.id} · MIT License (c) 2026 Shohei Ohtaki · ${r.demoUrl}`);
    if (wantPrompt) {
      console.log(`\n[Prompt Template]\n${r.generatedPrompt}`);
    }
    console.log('');
  }
}

async function fetchTextWithFallback(relPath, refresh) {
  const cacheBase = process.env.MOTION_PROMPT_CACHE || path.join(os.homedir(), '.cache', 'motion-prompt');
  const cacheFile = path.join(cacheBase, relPath);
  if (!refresh && fs.existsSync(cacheFile)) {
    return { text: fs.readFileSync(cacheFile, 'utf8'), source: `cache:${cacheFile}` };
  }

  const bases = process.env.MOTION_PROMPT_BASE
    ? process.env.MOTION_PROMPT_BASE.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_BASES;

  const errors = [];
  for (const b of bases) {
    if (!/^https?:\/\//i.test(b)) {
      const localFile = path.join(b, relPath);
      if (fs.existsSync(localFile)) {
        return { text: fs.readFileSync(localFile, 'utf8'), source: `local:${localFile}` };
      }
      errors.push(`local missing: ${localFile}`);
      continue;
    }
    const url = `${b.replace(/\/+$/, '')}/${relPath}`;
    try {
      const res = await fetch(url);
      if (!res.ok) {
        errors.push(`${url} -> HTTP ${res.status}`);
        continue;
      }
      const text = await res.text();
      try {
        fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
        fs.writeFileSync(cacheFile, text, 'utf8');
      } catch {
        // ignore cache write errors on read-only fs
      }
      return { text, source: url };
    } catch (err) {
      errors.push(`${url} -> ${err.message}`);
    }
  }
  throw new Error(`無法取得 ${relPath}：\n${errors.join('\n')}`);
}

async function cmdFetch(catalog, rest) {
  const outDir = getFlag(rest, '--out', null);
  const refresh = hasFlag(rest, '--refresh');
  const targets = positionalArgs(rest, new Set(['--out']));
  if (targets.length === 0) {
    console.error('用法：motion-prompt-fetch <id|kit:pack> [...] [--out <dir>] [--refresh]');
    process.exit(1);
  }
  const maps = buildLookupMaps(catalog);
  const validPacks = new Set(catalog.packs.map((p) => p.pack));

  for (const t of targets) {
    let relPath;
    let fileName;
    if (t.startsWith('kit:')) {
      const pk = t.slice(4).trim().toLowerCase();
      if (!validPacks.has(pk)) {
        console.error(`未知 pack：${pk}`);
        process.exit(1);
      }
      relPath = `kit/${pk}.js`;
      fileName = `motion-prompt-kit-${pk}.js`;
    } else {
      const el = resolveElement(maps, t);
      if (!el) {
        console.error(`未知元素 ID：${t}`);
        process.exit(1);
      }
      relPath = `en/e/${el.id}.txt`;
      fileName = `motion-prompt-e-${el.id}.txt`;
    }

    const { text, source } = await fetchTextWithFallback(relPath, refresh);
    if (outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const dest = path.join(outDir, fileName);
      fs.writeFileSync(dest, text, 'utf8');
      console.log(`已儲存：${dest}（來源：${source}）`);
    } else {
      console.log(`// Source: ${source}\n${text}`);
    }
  }
}

function openInBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function cmdPick(catalog, rest) {
  const pack = getFlag(rest, '--pack', '');
  const timeoutSec = Number(getFlag(rest, '--timeout', '900')) || 900;
  const reqPort = Number(getFlag(rest, '--port', '0')) || 0;
  const noOpen = hasFlag(rest, '--no-open');
  const asJson = hasFlag(rest, '--json');
  const assetsDir = path.join(rootDir, 'assets');
  const maps = buildLookupMaps(catalog);

  const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
  };

  await new Promise((resolve, reject) => {
    let timer = null;
    const server = http.createServer((req, res) => {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
        return res.end();
      }
      if (req.method === 'POST' && urlObj.pathname === '/api/pick') {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
          try {
            const payload = JSON.parse(body || '{}');
            const picked = (payload.ids || []).map((id) => resolveElement(maps, id)).filter(Boolean);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: true, count: picked.length }));
            clearTimeout(timer);
            server.close(() => {
              if (asJson) {
                console.log(JSON.stringify({ ok: true, note: payload.note || '', count: picked.length, elements: picked }, null, 2));
              } else {
                console.log(`=== Motion Prompt Picked (${picked.length}) ===`);
                if (payload.note) console.log(`Note: ${payload.note}`);
                for (const e of picked) {
                  console.log(`- #${e.id} [${e.pack}] ${e.nameZhHant} (${e.nameEn}) — ${e.meaningZhHant}`);
                  for (const s of (e.specZh?.length ? e.specZh : e.specEn || []).slice(0, 3)) {
                    console.log(`    · ${s}`);
                  }
                }
              }
              resolve();
            });
          } catch (err) {
            res.writeHead(400, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
            res.end(JSON.stringify({ ok: false, error: err.message }));
          }
        });
        return;
      }
      const rel = decodeURIComponent(urlObj.pathname).replace(/^\/+/, '') || 'examples/motion-prompt-gallery.html';
      const filePath = path.resolve(assetsDir, rel);
      if (!filePath.startsWith(assetsDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(reqPort, '127.0.0.1', () => {
      const { port } = server.address();
      const pickUrl = `http://127.0.0.1:${port}/api/pick`;
      const q = new URLSearchParams({ pickUrl });
      if (pack) q.set('pack', pack);
      const galleryUrl = `http://127.0.0.1:${port}/examples/motion-prompt-gallery.html?${q.toString()}`;
      console.error(`[motion-prompt-pick] 畫廊已啟動：${galleryUrl}`);
      console.error(`[motion-prompt-pick] 請在瀏覽器挑卡後點「送出給 AI」（逾時 ${timeoutSec}s）...`);
      if (!noOpen) openInBrowser(galleryUrl);
      timer = setTimeout(() => {
        server.close(() => reject(new Error(`motion-prompt-pick 逾時（${timeoutSec}s）未收到選取結果`)));
      }, timeoutSec * 1000);
    });
  });
}

async function main() {
  const [, , sub, ...rest] = process.argv;
  const catalog = loadCatalog();
  if (!sub || sub === '--help' || sub === '-h') {
    console.log(`Motion Prompt 離線雙語橋接工具（${catalog.packs.length} 包 / ${catalog.count} 項）
用法：node scripts/motion_prompt_bridge.mjs <list|search|spec|fetch|pick> [參數]

  list [--pack motion,camera,sakuga] [--compact] [--json]
  search <關鍵字...> [--pack <pack>] [--limit 12] [--compact] [--json]
  spec <id...> [--prompt] [--subject "..."] [--style "..."] [--aspect 16:9] [--compact] [--json]
  fetch <id|kit:pack> [...] [--out <dir>] [--refresh]
  pick [--pack <pack>] [--timeout 900] [--port 0] [--no-open] [--json]`);
    return;
  }
  if (sub === 'list') cmdList(catalog, rest);
  else if (sub === 'search') cmdSearch(catalog, rest);
  else if (sub === 'spec') cmdSpec(catalog, rest);
  else if (sub === 'fetch') await cmdFetch(catalog, rest);
  else if (sub === 'pick') await cmdPick(catalog, rest);
  else {
    console.error(`未知子命令：${sub}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(3);
});
