#!/usr/bin/env node
/**
 * preflight_storyboard.mjs (v6 Phase 2)
 * 兩大功能：
 *  1. 語意選卡推薦（match）：依 26 詞封閉語意表＋素材模式，自 mg-stage-kit / mg-diagram-kit 推薦 Top N 候選配方。
 *  2. 分鏡前置守門（check）：開工寫碼前自動對 video.project.json / storyboard.json 檢查 6 項硬規：
 *     - 版式輪換：同一呈現招式不可連用 >= 3 鏡、全片占比 <= 1/3（>= 6 鏡時啟用）
 *     - 純文字防呆：純文字鏡是否配有陪襯圖解／視覺隱喻
 *     - 詞錨保護帶：關鍵動效落點距鏡尾 >= 0.5s
 *     - 高光節制：全片大掃光（light-sweep）<= 2 處
 *     - 素材實盤檢查：引用的圖片／影片／截圖路徑是否存在
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const MGStageKit = require(path.join(rootDir, 'assets', 'lib', 'mg-stage-kit.js'));
const MGDiagramKit = require(path.join(rootDir, 'assets', 'lib', 'mg-diagram-kit.js'));
const MGBackdrops = require(path.join(rootDir, 'assets', 'lib', 'mg-backdrops.js'));
const MGCardsUIKit = require(path.join(rootDir, 'assets', 'lib', 'mg-cards-ui-kit.js'));
const MGFxTransitionsKit = require(path.join(rootDir, 'assets', 'lib', 'mg-fx-transitions-kit.js'));

const SEMANTIC_VOCAB = [
  '開篇鉤子', '自我介紹', '定義', '核心概念', '原理', '流程', '步驟', '架構',
  '因果', '對比', '迷思翻轉', '數據衝擊', '比例', '趨勢', '統計', '時間軸',
  '證據', '引用', '示範', '細節', '列舉', '整合', '轉折', '金句', '總結', '收束',
];

const ALL_CARDS = [
  ...MGStageKit.CATALOG,
  ...MGDiagramKit.CATALOG,
  ...MGBackdrops.CATALOG,
  ...MGCardsUIKit.CATALOG,
  ...MGFxTransitionsKit.CATALOG,
];

function matchRecipes(query, inputFilter = null, limit = 5) {
  const q = String(query || '').toLowerCase();
  const scored = ALL_CARDS.map((card) => {
    let score = 0;
    if (inputFilter && !card.input.includes(inputFilter)) return { card, score: -1 };
    for (const s of card.semantics) {
      if (q.includes(s.toLowerCase()) || s.toLowerCase().includes(q)) score += 10;
    }
    if (card.name.toLowerCase().includes(q) || card.id.toLowerCase().includes(q)) score += 6;
    if (card.category.toLowerCase().includes(q)) score += 4;
    // Keyword heuristics
    if (/[0-9%倍億萬]/.test(q) && card.category === 'data') score += 5;
    if (/(但是|然而|其實|相反|翻轉|錯誤)/.test(q) && (card.semantics.includes('轉折') || card.semantics.includes('對比'))) score += 5;
    if (/(步驟|首先|其次|最後|第一|流程)/.test(q) && (card.semantics.includes('步驟') || card.semantics.includes('流程'))) score += 5;
    if (/(截圖|網頁|論文|來源|顯示)/.test(q) && card.category === 'evidence') score += 6;
    return { card, score };
  })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map((x) => ({
    id: x.card.id,
    name: x.card.name,
    category: x.card.category,
    score: x.score,
    semantics: x.card.semantics,
    input: x.card.input,
  }));
}

function checkStoryboard(projectPath) {
  const fullPath = path.resolve(projectPath);
  const baseDir = path.dirname(fullPath);
  const data = JSON.parse(fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, ''));
  const fps = Number(data.fps || data.output?.fps || 30);
  const shots = data.shots || data.scenes || [];
  const fails = [];
  const warns = [];

  const effectCounts = new Map();
  let runEffect = null;
  let runLen = 0;
  let sweepCount = 0;

  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const sid = s.id || `S${String(i + 1).padStart(2, '0')}`;
    const eff = s.effect || s.recipe || s.card || 'custom';
    const frames = Number(s.frames || s.durationFrames || Math.round((s.duration || 3) * fps));

    // 1. Consecutive same recipe check
    if (eff !== 'custom' && eff === runEffect) {
      runLen++;
      if (runLen >= 3) fails.push(`${sid}: 動效配方「${eff}」已連續使用 ${runLen} 鏡（上限 2 鏡）`);
    } else {
      runEffect = eff;
      runLen = 1;
    }
    if (eff !== 'custom') effectCounts.set(eff, (effectCounts.get(eff) || 0) + 1);

    // 2. LightSweep cap
    if (String(eff).includes('light-sweep') || s.lightSweep === true) sweepCount++;

    // 3. Pure-text companion check
    const mediaMode = s.mediaMode || (s.imagePath || s.videoPath || s.src ? 'media' : 'text');
    const isChapter = s.kind === 'chapter' || s.role === 'chapter';
    if (mediaMode === 'text' && !isChapter && !s.companion && !String(eff).startsWith('mg-diagram:')) {
      warns.push(`${sid}: 純文字鏡頭未指定陪襯線稿或數據圖解（companion / mg-diagram）`);
    }

    // 4. End-of-shot beat guard >= 0.5s
    const minTailFrames = Math.round(fps * 0.5);
    for (const b of s.beats || []) {
      const bf = Number(b.localFrame ?? Math.round((b.localSec ?? 0) * fps));
      if (frames - bf < minTailFrames) {
        fails.push(`${sid}: 詞錨「${b.anchor || b.id || ''}」距鏡尾僅 ${frames - bf}f（< ${minTailFrames}f 保護帶）`);
      }
    }

    // 5. Asset existence check
    for (const k of ['imagePath', 'videoPath', 'src', 'evidenceImage']) {
      if (s[k] && !/^https?:/.test(s[k])) {
        const assetFile = path.resolve(baseDir, s[k]);
        if (!fs.existsSync(assetFile)) {
          fails.push(`${sid}: 素材檔不存在 (${s[k]})`);
        }
      }
    }
  }

  // Share cap <= 1/3 when >= 6 shots
  if (shots.length >= 6) {
    for (const [eff, cnt] of effectCounts.entries()) {
      if (cnt / shots.length > 1 / 3 + 1e-6) {
        fails.push(`全片動效配方「${eff}」占比 ${cnt}/${shots.length} 超過 1/3 上限`);
      }
    }
  }
  if (sweepCount > 2) fails.push(`全片大掃光（LightSweep）出現 ${sweepCount} 次，超過上限 2 次`);

  return {
    ok: fails.length === 0,
    project: fullPath,
    shotCount: shots.length,
    failCount: fails.length,
    warnCount: warns.length,
    fails,
    warns,
  };
}

const OVERLAY_LINT_DEFAULTS = {
  minDwell: 2.0,
  maxQuietGap: 10.0,
  minOffsetGap: 90,
  maxStaticSec: 8.0,
  persistentKinds: ['chapter-bar', 'caption-track', 'host:chapter-hud-bar'],
};

function isLintOff(card, ruleName) {
  if (card.lintOff === true) return true;
  if (Array.isArray(card.lintOff) && card.lintOff.includes(ruleName)) return true;
  return false;
}

function lintOverlays(filePath, opts = {}) {
  const fullPath = path.resolve(filePath);
  const baseDir = path.dirname(fullPath);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, ''));
  const overridesPath = path.join(baseDir, 'overrides.json');
  const overrides = fs.existsSync(overridesPath)
    ? JSON.parse(fs.readFileSync(overridesPath, 'utf8').replace(/^\uFEFF/, ''))
    : {};

  const cfg = { ...OVERLAY_LINT_DEFAULTS, ...(opts.rules || {}) };
  const cards = (raw.cards || raw.overlays || []).map((c) => {
    const ov = overrides.cards?.[c.id] || {};
    return { ...c, ...ov, lintOff: ov.lintOff ?? c.lintOff };
  });

  const errors = [];
  const warns = [];
  const ignored = [];
  const persistent = new Set(cfg.persistentKinds);
  const contentCards = cards.filter((c) => !persistent.has(c.kind)).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const cid = c.id || `card-${i + 1}`;
    const start = Number(c.start);
    const end = Number(c.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      errors.push(`${cid}: 無效時間區間 (${c.start} -> ${c.end})`);
      continue;
    }
    const dur = end - start;
    if (opts.duration && end > opts.duration + 0.1) {
      errors.push(`${cid}: 結束時間 ${end}s 超過影片總長 ${opts.duration}s`);
    }
    const textBlob = JSON.stringify(c.params || c);
    if (/(TODO|TBD|Lorem ipsum|占位|佔位文案)/i.test(textBlob)) {
      if (isLintOff(c, 'placeholder')) ignored.push(`${cid}: placeholder (lintOff)`);
      else errors.push(`${cid}: 殘留佔位符文案`);
    }
    if (!persistent.has(c.kind) && dur < cfg.minDwell) {
      if (isLintOff(c, 'minDwell')) ignored.push(`${cid}: minDwell (lintOff)`);
      else warns.push(`${cid}: 停留僅 ${dur.toFixed(2)}s（建議 >= ${cfg.minDwell}s）`);
    }
    if (!persistent.has(c.kind) && dur > cfg.maxStaticSec) {
      const hasStep = c.stepMs || c.params?.stepMs || c.params?.staggerMs || c.params?.countMs || c.params?.drawMs;
      if (!hasStep) {
        if (isLintOff(c, 'staticLongCard')) ignored.push(`${cid}: staticLongCard (lintOff)`);
        else warns.push(`${cid}: 時長 ${dur.toFixed(1)}s > ${cfg.maxStaticSec}s 且未設定 stepMs/staggerMs，畫面可能乾等`);
      }
    }
  }

  for (let i = 1; i < contentCards.length; i++) {
    const prev = contentCards[i - 1];
    const cur = contentCards[i];
    const cid = cur.id || `card-${i + 1}`;
    if (cur.kind && cur.kind === prev.kind) {
      if (isLintOff(cur, 'adjacentKind')) ignored.push(`${cid}: adjacentKind (lintOff)`);
      else warns.push(`${cid}: 與前卡 ${prev.id || i} 同為「${cur.kind}」`);
    }
    const gap = Number(cur.start) - Number(prev.end);
    if (gap > cfg.maxQuietGap) {
      if (isLintOff(cur, 'maxQuietGap')) ignored.push(`${cid}: maxQuietGap (lintOff)`);
      else warns.push(`${cid}: 與前卡之間留白 ${gap.toFixed(1)}s > ${cfg.maxQuietGap}s`);
    }
    // Concurrent non-seg overlap check
    if (Number(cur.start) < Number(prev.end) && (!cur.seg || cur.seg !== prev.seg)) {
      const posA = prev.params?.position || prev.position || 'left';
      const posB = cur.params?.position || cur.position || 'left';
      if (posA === posB) {
        const dy = Math.abs((cur.offsetY ?? cur.params?.offsetY ?? 0) - (prev.offsetY ?? prev.params?.offsetY ?? 0));
        if (dy < cfg.minOffsetGap) {
          if (isLintOff(cur, 'minOffsetGap')) ignored.push(`${cid}: minOffsetGap (lintOff)`);
          else warns.push(`${cid}: 與同區同時段卡片 ${prev.id || i} 偏移間距僅 ${dy}px < ${cfg.minOffsetGap}px（建議改用同 seg 自動順排）`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    file: fullPath,
    cardCount: cards.length,
    errorCount: errors.length,
    warnCount: warns.length,
    ignoredCount: ignored.length,
    errors,
    warns,
    ignored,
  };
}

function syncRegistry(checkOnly = false) {
  const docPath = path.join(rootDir, 'references', 'mg-motion-kits.md');
  const docText = fs.existsSync(docPath) ? fs.readFileSync(docPath, 'utf8') : '';
  const kits = [
    { name: 'mg-stage-kit.js', items: MGStageKit.CATALOG },
    { name: 'mg-diagram-kit.js', items: MGDiagramKit.CATALOG },
    { name: 'mg-backdrops.js', items: MGBackdrops.CATALOG },
    { name: 'mg-cards-ui-kit.js', items: MGCardsUIKit.CATALOG },
    { name: 'mg-fx-transitions-kit.js', items: MGFxTransitionsKit.CATALOG },
  ];
  const missingInDoc = [];
  for (const k of kits) {
    for (const item of k.items) {
      if (!docText.includes(item.id)) missingInDoc.push({ kit: k.name, id: item.id, name: item.name });
    }
  }
  const summary = {
    ok: !checkOnly || missingInDoc.length === 0,
    totalCards: ALL_CARDS.length,
    byKit: kits.map((k) => ({ kit: k.name, count: k.items.length })),
    missingInDocCount: missingInDoc.length,
    missingInDoc,
  };
  return summary;
}

function main() {
  const [, , cmd, ...rest] = process.argv;
  const compact = rest.includes('--compact');
  const flag = (k, def = null) => {
    const idx = rest.indexOf(k);
    return idx >= 0 && idx + 1 < rest.length ? rest[idx + 1] : def;
  };

  if (cmd === 'vocab') {
    console.log(compact ? SEMANTIC_VOCAB.join(' / ') : JSON.stringify(SEMANTIC_VOCAB, null, 2));
    return;
  }

  if (cmd === 'match') {
    const query = rest[0] || '';
    const inputType = flag('--input', null);
    const limit = Number(flag('--limit', '5'));
    const res = matchRecipes(query, inputType, limit);
    if (compact) {
      for (const r of res) console.log(`${r.id} (score=${r.score}) | ${r.name} | ${r.category} | input=${r.input.join(',')}`);
    } else {
      console.log(JSON.stringify(res, null, 2));
    }
    return;
  }

  if (cmd === 'check') {
    const target = rest[0];
    if (!target) {
      console.error('用法: node scripts/preflight_storyboard.mjs check <video.project.json|storyboard.json> [--compact]');
      process.exit(1);
    }
    const report = checkStoryboard(target);
    if (compact) {
      console.log(`[preflight] ${report.ok ? 'PASS' : 'FAIL'} | shots=${report.shotCount} | fails=${report.failCount} | warns=${report.warnCount}`);
    } else {
      console.log(JSON.stringify(report, null, 2));
    }
    if (!report.ok) process.exit(1);
    return;
  }

  if (cmd === 'overlay-lint') {
    const target = rest[0];
    if (!target) {
      console.error('用法: node scripts/preflight_storyboard.mjs overlay-lint <overlays.json> [--duration 120] [--compact]');
      process.exit(1);
    }
    const dur = flag('--duration', null);
    const report = lintOverlays(target, { duration: dur ? Number(dur) : null });
    if (compact) {
      console.log(`[overlay-lint] ${report.ok ? 'PASS' : 'FAIL'} | cards=${report.cardCount} | errors=${report.errorCount} | warns=${report.warnCount} | ignored(lintOff)=${report.ignoredCount}`);
    } else {
      console.log(JSON.stringify(report, null, 2));
    }
    if (!report.ok) process.exit(1);
    return;
  }

  if (cmd === 'sync-registry') {
    const checkOnly = rest.includes('--check');
    const report = syncRegistry(checkOnly);
    if (compact) {
      console.log(`[sync-registry] ${report.ok ? 'OK' : 'DRIFT'} | total=${report.totalCards} | missingInDoc=${report.missingInDocCount}`);
    } else {
      console.log(JSON.stringify(report, null, 2));
    }
    if (checkOnly && !report.ok) process.exit(1);
    return;
  }

  console.log('用法:\n  node scripts/preflight_storyboard.mjs match "<語意或句意>" [--input V|圖|網頁|文] [--limit 5] [--compact]\n  node scripts/preflight_storyboard.mjs check <project.json> [--compact]\n  node scripts/preflight_storyboard.mjs overlay-lint <overlays.json> [--duration 120] [--compact]\n  node scripts/preflight_storyboard.mjs sync-registry [--check] [--compact]\n  node scripts/preflight_storyboard.mjs vocab [--compact]');
}

main();
