#!/usr/bin/env node
/**
 * editorial_atlas.mjs (v6.10)
 * 12 大平面設計與動態美學風格原型（S01–S12）、48 套 16:9/9:16 構圖藍圖與 45 款 AtlasFX 配方檢索 CLI。
 * 資料來源：assets/data/editorial-atlas.json（同步自 CLAUDE/ART_STYLE_RESERCH）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const atlasPath = path.join(rootDir, 'assets', 'data', 'editorial-atlas.json');

function loadAtlas() {
  return JSON.parse(fs.readFileSync(atlasPath, 'utf8'));
}

function getFlag(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
}

const STYLE_KEYWORDS = {
  S01: ['瑞士', '包浩斯', '幾何', '系統', '架構', '產品', '方法論', '商業', 'swiss', 'bauhaus', 'grid'],
  S02: ['vhs', '80s', '復古', '工業', '標籤', '工具', '評測', '開箱', '極客', '技術', 'ai', '硬體', '規格'],
  S03: ['光影', '雕塑', '明體', '哲學', '深度', '觀點', '美學', '宣言', '留白', '人文', '評論'],
  S04: ['實驗', '立體字', '展示字', '倒數', '片頭', '音樂', '潮流', '關鍵字', 'kinetic', 'display'],
  S05: ['紅黑', '熱血', '日系', '海報', '強觀點', '預警', '金句', '榜單', '賽事', '衝擊', '痛點'],
  S06: ['漫畫', '破格', '動漫', '潮牌', 'ui', 'hud', 'zzz', 'p5', '遊戲', '鉤子', '實戰', '科普'],
  S07: ['時尚', '雜誌', '人物', '穿插', '焦點', '視窗', '專訪', 'ip', '口播', '主講人', 'vogue'],
  S08: ['展覽', '票券', '極簡', '編輯', '目錄', '章節', '課程', '知識', '整理', 'ticket'],
  S09: ['孔版', '印刷', 'risograph', '港式', '復古插畫', '故事', '文化', '歷程', '品牌', '棉紙'],
  S10: ['口播', '縮圖', 'youtube', '知識型', '封面', '步驟', '演示', '教學', '歸納'],
  S11: ['專題', '跨頁', 'brutus', '策展', '旅行', '生活', '比較', '標本', '索引'],
  S12: ['攝影', '剪貼', '拼貼', '物件', '隱喻', '歷史', '對照', '抽象', 'collage'],
};

function cmdList(atlas, rest) {
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');
  if (asJson) {
    console.log(JSON.stringify(atlas.styles.map((s) => ({
      id: s.id, name: s.name, use: s.use, colors: s.colors, font: s.font,
      mix: `C${String(s.mix).padStart(2, '0')}`, tex: `T${String(s.tex).padStart(2, '0')}`, tr: `TR${String(s.tr).padStart(2, '0')}`,
      layouts: (s.layouts || []).map((l) => l.id),
    })), null, compact ? 0 : 2));
    return;
  }
  for (const s of atlas.styles) {
    console.log(`${s.id} | ${s.name} | 題材:${s.use} | 色票:${s.colors.join(',')} | 字型:${s.font} | C${String(s.mix).padStart(2, '0')}/T${String(s.tex).padStart(2, '0')}/TR${String(s.tr).padStart(2, '0')}`);
  }
}

function cmdRecommend(atlas, rest) {
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');
  const aspect = getFlag(rest, '--aspect', '16:9');
  const limit = Number(getFlag(rest, '--limit', '3')) || 3;
  const query = rest.filter((a, idx) => !a.startsWith('--') && !['--aspect', '--limit'].includes(rest[idx - 1])).join(' ').toLowerCase();

  const scored = atlas.styles.map((s) => {
    let score = 0;
    const blob = `${s.id} ${s.name} ${s.use} ${s.study || ''} ${s.eye || ''} ${(STYLE_KEYWORDS[s.id] || []).join(' ')}`.toLowerCase();
    for (const token of query.split(/[\s,，、/+]+/).filter(Boolean)) {
      if (blob.includes(token)) score += 10;
      if ((STYLE_KEYWORDS[s.id] || []).some((k) => token.includes(k) || k.includes(token))) score += 8;
    }
    return { style: s, score };
  }).sort((a, b) => b.score - a.score).slice(0, limit);

  const preferredLayout = aspect === '9:16' ? 'V' : 'A';
  const out = scored.map(({ style: s, score }) => ({
    id: s.id,
    name: s.name,
    score,
    use: s.use,
    colors: s.colors,
    font: s.font,
    recipes: {
      mix: `C${String(s.mix).padStart(2, '0')}`,
      tex: `T${String(s.tex).padStart(2, '0')}`,
      tr: `TR${String(s.tr).padStart(2, '0')}`,
    },
    recommendedLayout: (s.layouts || []).find((l) => l.id === preferredLayout) || s.layouts?.[0],
    sound: s.sound,
  }));

  if (asJson) {
    console.log(JSON.stringify(out, null, compact ? 0 : 2));
    return;
  }
  for (const r of out) {
    console.log(`${r.id} (score=${r.score}) | ${r.name} | 題材:${r.use} | 版型:${r.recommendedLayout?.id}(${r.recommendedLayout?.role}) | ${r.recipes.mix}/${r.recipes.tex}/${r.recipes.tr} | 字型:${r.font} | 音效:${r.sound}`);
  }
}

function cmdSpec(atlas, rest) {
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');
  const layoutFilter = (getFlag(rest, '--layout', '') || '').toUpperCase();
  const sid = (rest.find((a) => /^S\d{2}$/i.test(a)) || '').toUpperCase();
  const s = atlas.styles.find((x) => x.id === sid);
  if (!s) {
    console.error('用法：v2_cli.mjs atlas-spec <S01..S12> [--layout A|B|C|V] [--compact] [--json]');
    process.exit(1);
  }
  const byCode = new Map(atlas.recipes.map((r) => [r.code, r]));
  const mixRec = byCode.get(`C${String(s.mix).padStart(2, '0')}`);
  const texRec = byCode.get(`T${String(s.tex).padStart(2, '0')}`);
  const trRec = byCode.get(`TR${String(s.tr).padStart(2, '0')}`);
  const layouts = layoutFilter ? (s.layouts || []).filter((l) => l.id === layoutFilter) : (s.layouts || []);

  if (asJson) {
    console.log(JSON.stringify({ ...s, layouts, resolvedRecipes: { mix: mixRec, tex: texRec, tr: trRec } }, null, compact ? 0 : 2));
    return;
  }
  console.log(`=== ${s.id} · ${s.name}（題材：${s.use}）===`);
  console.log(`色票：${s.colors.join(' / ')} | 主字型：${s.font} | 字級規格(主/副/行高/字距)：${(s.ty || []).join(' / ')}`);
  console.log(`節奏：總幀 ${s.N}f · 重拍第 ${s.hit}f · 曲線 cubic-bezier(${(s.curve || []).join(', ')}) · 音效：${s.sound}`);
  console.log(`視線誘導：${s.eye}`);
  console.log(`反模式／修正：❌ ${s.bad}  →  ✅ ${s.fix}`);
  console.log(`預設配方：`);
  if (mixRec) console.log(`  - [${mixRec.code}] ${mixRec.name}：${mixRec.spec}`);
  if (texRec) console.log(`  - [${texRec.code}] ${texRec.name}：${texRec.spec}`);
  if (trRec) console.log(`  - [${trRec.code}] ${trRec.name}：${trRec.spec}`);
  console.log(`構圖藍圖（${layouts.length} 套）：`);
  for (const l of layouts) {
    console.log(`  - ${s.id}-${l.id} [${l.role}] 關鍵詞「${l.word}」：${l.action} | 標題格 t=${JSON.stringify(l.t)} 證據格 e=${JSON.stringify(l.e)} 人物格 p=${JSON.stringify(l.p)}`);
  }
}

function cmdRecipes(atlas, rest) {
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');
  const kind = (getFlag(rest, '--kind', '') || '').toUpperCase();
  const list = kind ? atlas.recipes.filter((r) => r.kind === kind) : atlas.recipes;
  if (asJson) {
    console.log(JSON.stringify(list, null, compact ? 0 : 2));
    return;
  }
  for (const r of list) {
    if (compact) {
      console.log(`${r.code} [${r.kindLabel}] ${r.name} | ${r.spec}`);
    } else {
      console.log(`${r.code} [${r.kindLabel}] ${r.name}\n  做法：${r.spec}\n  避坑：${r.pitfall}`);
    }
  }
}

function cmdWorks(atlas, rest) {
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');
  const limit = Number(getFlag(rest, '--limit', '18')) || 18;
  const sid = (rest.find((a) => /^S\d{2}$/i.test(a)) || '').toUpperCase();
  const s = atlas.styles.find((x) => x.id === sid);
  if (!s) {
    console.error('用法：v2_cli.mjs atlas-works <S01..S12> [--limit 18] [--compact] [--json]');
    process.exit(1);
  }
  const works = (s.works || []).slice(0, limit);
  if (asJson) {
    console.log(JSON.stringify(works, null, compact ? 0 : 2));
    return;
  }
  console.log(`=== ${s.id} · ${s.name} 實證研究樣本（共 ${(s.works || []).length} 件，顯示 ${works.length} 件）===`);
  for (const w of works) {
    const sw = (w.sw || []).map((x) => `${x[0]}(${x[1]}%)`).join(' ');
    console.log(`${w.no || ''} | ${w.title || w.name || ''} (${w.by || w.author || ''} ${w.year || ''}) | 色樣:${sw} | 觀察:${w.note || w.obs || ''}`);
  }
}

function cmdChapters(atlas, rest) {
  const compact = rest.includes('--compact');
  const num = (rest.find((a) => /^\d{1,2}$/.test(a)) || '').padStart(2, '0');
  if (num && num !== '00') {
    const ch = (atlas.chapters || []).find((c) => c.num === num);
    if (!ch) {
      console.error(`找不到章節 ${num}（可用 01–10）`);
      process.exit(1);
    }
    const repoRoot = path.resolve(rootDir, '..');
    const full = path.join(repoRoot, ch.file);
    console.log(`=== ${ch.file} ===\n`);
    console.log(fs.readFileSync(full, 'utf8'));
    return;
  }
  for (const c of atlas.chapters || []) {
    console.log(compact ? `${c.num} | ${c.file} | ${c.title}` : `[${c.num}] ${c.title}\n    ${c.file}`);
  }
}

function main() {
  const [, , sub, ...rest] = process.argv;
  const atlas = loadAtlas();
  if (sub === 'list') cmdList(atlas, rest);
  else if (sub === 'recommend') cmdRecommend(atlas, rest);
  else if (sub === 'spec') cmdSpec(atlas, rest);
  else if (sub === 'recipes') cmdRecipes(atlas, rest);
  else if (sub === 'works') cmdWorks(atlas, rest);
  else if (sub === 'chapters') cmdChapters(atlas, rest);
  else {
    console.log(`Editorial Style Atlas CLI (${atlas.styleCount} 風格 / ${atlas.layoutCount} 藍圖 / ${atlas.recipeCount} 配方 / ${atlas.workCount} 樣本 / ${(atlas.chapters || []).length} 章節)
用法：node scripts/editorial_atlas.mjs <list|recommend|spec|recipes|works|chapters> [參數]`);
  }
}

main();
