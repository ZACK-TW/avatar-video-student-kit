#!/usr/bin/env node
/**
 * open_workbench.mjs (v6 Phase 4)
 * 啟動通用零依賴本機多軌預覽與調參工作臺（免 Vite / 免 Remotion / 免 npm install）。
 *
 * 雙寫防衝突契約：
 *   - 人類在工作臺面板微調文案、色票、字級與偏移時，只寫入專案目錄下的 overrides.json。
 *   - Agent 永遠只修改原始碼預設值，絕不覆寫 overrides.json；最終算片自動疊合 overrides.json。
 *
 * 用法：
 *   node scripts/open_workbench.mjs <projectDirOrHtml> [--port 5199] [--no-open]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const workbenchHtmlPath = path.join(rootDir, 'assets', 'examples', 'workbench.html');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function parseArgs(argv) {
  const pos = [];
  const opts = { port: 5199, noOpen: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--no-open') opts.noOpen = true;
    else pos.push(a);
  }
  return { target: pos[0] || path.join(rootDir, 'assets', 'examples', 'mg-kit-gallery.html'), ...opts };
}

function readJsonSafe(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; }
}

function main() {
  const opts = parseArgs(process.argv);
  const resolved = path.resolve(opts.target);
  const isFile = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
  const projectDir = isFile ? path.dirname(resolved) : resolved;
  const entryFile = isFile ? path.basename(resolved) : (fs.existsSync(path.join(projectDir, 'index.html')) ? 'index.html' : '');
  const overridesPath = path.join(projectDir, 'overrides.json');
  const projectJsonPath = path.join(projectDir, 'video.project.json');
  const pipelineJsonPath = path.join(projectDir, 'pipeline.json');

  // Serve root: allow relative ../lib/ resolution cleanly
  let serveRoot = projectDir;
  if (fs.existsSync(path.join(path.dirname(projectDir), 'lib'))) serveRoot = path.dirname(projectDir);
  else if (fs.existsSync(path.join(path.dirname(path.dirname(projectDir)), 'assets', 'lib'))) serveRoot = path.dirname(path.dirname(projectDir));
  const entryRel = entryFile ? path.relative(serveRoot, path.join(projectDir, entryFile)).replace(/\\/g, '/') : '';

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${opts.port}`);
    const pathname = decodeURIComponent(urlObj.pathname);

    if (pathname === '/' || pathname === '/workbench') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(workbenchHtmlPath).pipe(res);
    }

    if (pathname === '/api/meta' && req.method === 'GET') {
      const project = readJsonSafe(projectJsonPath, {
        title: path.basename(projectDir),
        width: 1280,
        height: 720,
        fps: 30,
        durationFrames: 120,
        shots: [{ id: 'S01', startFrame: 0, frames: 120, effect: 'preview', status: 'implemented' }],
      });
      const pipeline = readJsonSafe(pipelineJsonPath, { stage: 'preview', issues: [] });
      const overrides = readJsonSafe(overridesPath, {});
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ projectDir, entryUrl: entryRel ? `/proj/${entryRel}` : '', project, pipeline, overrides }));
    }

    if (pathname === '/api/overrides' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        try {
          const parsed = JSON.parse(body || '{}');
          fs.writeFileSync(overridesPath, JSON.stringify(parsed, null, 2), 'utf8');
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, path: overridesPath }));
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: e.message }));
        }
      });
      return;
    }

    if (pathname.startsWith('/proj/')) {
      const rel = pathname.slice('/proj/'.length);
      const target = path.resolve(serveRoot, rel);
      if (!target.startsWith(serveRoot) || !fs.existsSync(target)) {
        res.writeHead(404);
        return res.end('Not Found');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return fs.createReadStream(target).pipe(res);
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  server.listen(opts.port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${opts.port}/`;
    console.log(`[workbench] Ready -> ${url} (project: ${projectDir})`);
    console.log(`[workbench] Overrides file (human-owned): ${overridesPath}`);
    if (!opts.noOpen) {
      if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
      else if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
    }
  });
}

main();
