#!/usr/bin/env node
/**
 * v2_cli.mjs
 * programmatic-video-studio 本機一站式 Agent-First 命令列工具（零外部依賴，純 Node.js + 本機 Python）
 *
 * 設計原則（借鏡 meta/astryx CLI 規範）：
 *   - 內建 `manifest --json` 自描述所有子命令與參數，方便 Codex / Antigravity 一次查明能力
 *   - 所有查詢子命令支援 `--compact` 單行精簡輸出，降低 Agent 讀取 Token 消耗
 *   - 完全向下相容既有子命令，並整合 Phase 1–2 的 QA 與素材前處理工具
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const StyleDirector = require(path.join(rootDir, 'assets', 'lib', 'style-director.js'));
const ColorSystem = require(path.join(rootDir, 'assets', 'lib', 'color-system.js'));

const CLI_MANIFEST = {
  name: 'programmatic-video-v2-cli',
  version: '6.10.0',
  zeroExternalDependencies: true,
  commands: {
    manifest: { summary: '輸出本 CLI 全部子命令與參數規格（供 Agent 自動探索）', flags: ['--json', '--compact'] },
    'list-styles': { summary: '列出全部內建視覺風格目錄', flags: ['--compact'] },
    'recommend-style': { summary: '依題材與語氣推薦最適合的視覺風格', args: ['<query>'], flags: ['--tone light|dark', '--limit N', '--compact'] },
    'list-themes': { summary: '列出全部 48 套 OKLCH 14-Token 策展色票（含品牌、8 Look、10 MG、3 科普編輯、15 美學研究 atlas:P01–P15）', flags: ['--group all|brand|look|mg|explainer|atlas', '--compact'] },
    'recommend-color': { summary: '依題材推薦 WCAG 達標色票並輸出多格式 14-Token', args: ['<query>'], flags: ['--tone light|dark', '--group brand|look|mg|explainer|atlas', '--compact'] },
    'domain-profile': { summary: '依題材自動匹配 8 大領域風格檔（底色策略、反差幕、幕底、外框、4 章節色、淺底紅線）', args: ['<query>'], flags: ['--compact'] },
    'chapter-colors': { summary: '依 OKLCH 等明度色相輪換產生多章節同族異色色盤（同族不同章）', args: ['<themeIdOrHex>'], flags: ['--count 4', '--compact'] },
    'extract-brand-colors': { summary: '無頭 CDP 實測目標網站／HTML 品牌色並輸出 WCAG 達標 14-Token 色票 JSON', args: ['<urlOrHtml>'], flags: ['--out <brand.json>', '--id <id>', '--name <name>', '--compact'] },
    harmony: { summary: '由基準 HEX 產生幾何配色和聲', args: ['<#HEX>'], flags: ['--scheme', '--dark', '--compact'] },
    'tonal-scale': { summary: '由基準 HEX 產生 OKLCH 10 階感知色尺', args: ['<#HEX>'], flags: ['--compact'] },
    'glsl-search': { summary: '依關鍵字與 @use 標籤檢索 GLSL v5 模組積木', args: ['<terms...>'], flags: ['--limit N', '--compact', '--json'] },
    'glsl-bundle': { summary: '自動解析傳遞依賴，將自訂 GLSL 鏡頭打包為單一檔案', args: ['<shader.glsl>'], flags: ['--out <file>', '--keep-docs'] },
    'glsl-check': { summary: '零 GPU 靜態檢查 GLSL 庫 DAG、嵌入式 Shader、文件防漂移與 glslang 編譯', args: ['[shader.glsl...]'], flags: ['--json', '--compact'] },
    'glsl-build-lib': { summary: '由 lib/glsl/*.glsl 重建 glsl-snippets.js 與 glsl-library-index.md', flags: ['--check'] },
    'glsl-test': { summary: '以無頭 Chrome CDP 執行 GPU 128x128 數值屬性測試與 WebGL2 ANGLE 全模組編譯驗證', flags: ['--json', '--compact', '--filter <name>'] },
    'eval-check': { summary: '零成本靜態驗證 evals/ 正負樣本與評分器格式、正則規則與雙臂計分紀律', flags: ['--json', '--compact'] },
    'render-shot': { summary: '無頭擷取單幀／逐幀 WebGL2 風格畫面（支援 DEBUG_MODE 診斷聯絡表與 QUALITY 檔位）', args: ['<sceneId>', '<outDirOrPng>'], flags: ['--frame N', '--start S', '--end E', '--width W', '--height H', '--title', '--subtitle', '--palette', '--spp', '--seed', '--debug 0..6', '--quality 1..3', '--cache 0|1', '--debug-sheet', '--check-determinism'] },
    'render-diorama': { summary: '無頭擷取 3D 立體書／紙雕微縮單幀或逐幀畫面（支援 16:9 / 9:16）', args: ['<preset>', '<outDirOrPng>'], flags: ['--frame N', '--start S', '--end E', '--width W', '--height H', '--title', '--subtitle'] },
    'look-qa': { summary: '單幀／成片美學量化閘門（CIEDE2000 色票／暗部色偏／紙齒／過曝）', args: ['<imageOrVideo...>'], flags: ['--profile zandclass_01|zandclass_01_dark|zs_001|papercraft_storybook|flat|cinematic', '--palette', '--target', '--ranges', '--at', '--json', '--compact', '--strict'] },
    'ab-sheet': { summary: '產生盲測 A/B/C 對比聯絡表與獨立答案 JSON（支援局部細節裁切）', args: ['<images...>'], flags: ['--ref', '--out', '--key', '--crop x,y,w,h', '--cols', '--seed', '--json'] },
    readcheck: { summary: '檢查頁面 window.TEXTS(t) 或 DOM 文字閱讀停留秒數與安全區', args: ['<htmlOrDir>'], flags: ['--fps', '--frames', '--duration', '--step', '--preset adult|elementary', '--cjk-cps', '--safe reels|tiktok|shorts', '--dom-fallback', '--json', '--compact', '--strict'] },
    cutout: { summary: '將靜態插畫 Sheet 自動去背、Despill 去毛邊並依閱讀順序切件為透明 PNG', args: ['<sheetImage>'], flags: ['--out', '--key auto|magenta|green|#HEX', '--tol', '--despill', '--names', '--punch-holes', '--sheet-preview', '--json'] },
    'matte-pose': { summary: '外緣 Flood-Fill 白底人物多姿態圖卡去背（100% 保留內部白衣與眼白，支援 live2d char/ 與 AI 姿態圖）', args: ['<imageOrDir>'], flags: ['--out <pngOrDir>', '--thresh 242', '--chroma-tol 16', '--no-feather', '--compact'] },
    'render-video': { summary: '高速多線程無頭 Chrome CDP -> FFmpeg 管線（預設 JPEG q=0.97 防重紋理卡死，自動 YouTube -14 LUFS / -1.0 dBTP 兩段式音量標準化，支援 snapshots/pilot/full 與 SHA-256 確定性檢查）', args: ['<snapshots|pilot|full>', '<index.html>'], flags: ['--out <path>', '--audio <wav>', '--frames <listOrCount>', '--start 0', '--end 385', '--workers 4', '--fps 30', '--width 1920', '--height 1080', '--crf 17', '--fmt jpeg|png', '--target-lufs -14', '--audio-gain <±dB>', '--true-peak -1.0', '--no-loudnorm', '--check-determinism'] },
    'paper-tex': { summary: '離線預烘焙無縫平鋪和紙／礦物紙 PBR 貼圖組（albedo/detail/height/normal/roughness/opacity）', args: [], flags: ['--preset zandclass_kinari|zandclass_torinoko|zandclass_ink_dark|zs_001_washi|cardstock', '--color', '--out', '--size', '--seed', '--maps', '--json'] },
    'export-events': { summary: '自頁面匯出 window.EV 音畫事件表至 events.json', args: ['<htmlOrDir>'], flags: ['--out', '--query', '--json'] },
    'synth-audio': { summary: '以零依賴 AcousticSynth（預設）或 mgaudio 多曲風真實採樣合成 48kHz 立體聲 WAV（-14 LUFS）', args: ['[events.json]'], flags: ['--out', '--genre chill|club|fun|retro|world', '--samples-dir', '--duration', '--default-score', '--paper-gain', '--music-gain', '--hall-mix', '--seed', '--json'] },
    'voice-trim': { summary: '真人錄音預剪（口水詞／長停頓 dry-run 報告、真實房間音保留、輸出同步 EDL cuts.json）', args: ['<audio>'], flags: ['--script', '--words', '--out', '--video', '--video-out', '--min-pause', '--target-pause', '--dry-run', '--json'] },
    'beat-sync': { summary: 'BGM 最小二乘節拍網格、三分類鼓點（Kick/Snare/Hihat）與渲後切點 <=3f 回測分析（輸出 beats.json）', args: ['<audioOrVideo>'], flags: ['--out', '--fps', '--meter', '--verify-cuts <project.json>', '--cut-frames 30,90', '--max-err 3', '--compact'] },
    'music-loops': { summary: '純 NumPy+FFmpeg 依小節頻譜相似度尋找可無縫重複／裁切之小節區間', args: ['<audio>', '<beats.json>'], flags: ['--len 4 8 12 16', '--from 2', '--to 0', '--top 4', '--json', '--compact'] },
    'music-cut': { summary: '依指定小節區間以 20ms 等功率 crossfade 無縫重組配樂 WAV（保持節拍網格精確）', args: ['<audio>', '<beats.json>'], flags: ['--bars 1-16 9-24 25-end', '-o <out.wav>', '--fade-ms 20', '--compact'] },
    'sfx-check': { summary: '音效在場能量與人聲遮蔽驗證（抓漏觸發靜音與壓過旁白）', args: [], flags: ['--mix', '--events', '--voice', '--min-db', '--compact', '--strict'] },
    'match-recipes': { summary: '依 26 詞封閉語意表與素材模式自動推薦 MG 動效配方', args: ['<query>'], flags: ['--input V|圖|網頁|文', '--limit N', '--compact'] },
    'motion-prompt-list': { summary: '離線列出 Motion Prompt 18 包／636 項標準動效、運鏡、作畫 VFX、UI、光影與畫風目錄', args: [], flags: ['--pack motion,camera,sakuga,...', '--compact', '--json'] },
    'motion-prompt-search': { summary: '離線雙語檢索 Motion Prompt 636 項標準語彙與規格（繁中／簡中／英文皆可）', args: ['<query...>'], flags: ['--pack <pack>', '--limit 12', '--compact', '--json'] },
    'motion-prompt-spec': { summary: '離線查閱指定編號（#1-001–#4-106 或舊編號 #001–#264）的精確規格與提示詞', args: ['<id...>'], flags: ['--prompt', '--subject "..."', '--style "..."', '--aspect 16:9', '--compact', '--json'] },
    'motion-prompt-fetch': { summary: '按需下載並快取 Motion Prompt 原始 MIT Canvas 2D 元素與 pack kit 程式碼', args: ['<id|kit:pack>'], flags: ['--out <dir>', '--refresh'] },
    'motion-prompt-pick': { summary: '啟動本機暫時伺服器開啟離線畫廊，點「送出給 AI」直接回傳所選編號、規格與備註', args: [], flags: ['--pack <pack>', '--timeout 900', '--port 0', '--no-open', '--json'] },
    preflight: { summary: '開工前 6 項分鏡前置閘（版式輪換、純文配圖、詞錨保護帶、掃光上限、素材實盤）', args: ['<project.json>'], flags: ['--compact'] },
    'overlay-lint': { summary: '口播動效卡時間軸檢查器（minDwell/maxQuietGap/minOffsetGap/佔位符，完整保護 lintOff 與 overrides.json）', args: ['<overlays.json>'], flags: ['--duration <sec>', '--compact'] },
    'sync-registry': { summary: '比對 5 大 MG 套件 CATALOG 與 references/mg-motion-kits.md，防止文件與程式碼漂移', args: [], flags: ['--check', '--compact'] },
    'atlas-list': { summary: '列出 12 大平面設計與動態美學原型（S01–S12，含色票、字型與預設 AtlasFX 配方）', args: [], flags: ['--compact', '--json'] },
    'atlas-recommend': { summary: '依題材與畫幅（16:9 / 9:16）推薦最適合的 S01–S12 風格原型與 48 套構圖藍圖', args: ['<query>'], flags: ['--aspect 16:9|9:16', '--limit 3', '--compact', '--json'] },
    'atlas-spec': { summary: '查閱指定風格原型（S01–S12）完整色票、字級、節奏曲線、避坑修正與 16:9/9:16 格圖藍圖', args: ['<S01..S12>'], flags: ['--layout A|B|C|V', '--compact', '--json'] },
    'atlas-recipes': { summary: '查閱 45 款確定性 AtlasFX 配方（C01–C18 合成 / G01–G06 展示字 / T01–T09 材質 / TR01–TR12 轉場）', args: [], flags: ['--kind C|G|T|TR', '--compact', '--json'] },
    'atlas-works': { summary: '查閱 S01–S12 對應之 216 件實證研究樣本（作者、取樣色群、觀察筆記與來源）', args: ['<S01..S12>'], flags: ['--limit 18', '--compact', '--json'] },
    'atlas-chapters': { summary: '列出或全文讀取 CLAUDE/ART_STYLE_RESERCH 全部 10 章設計美學理論與實作專冊（01–10）', args: ['[01..10]'], flags: ['--compact'] },
    'capture-page': { summary: '無頭 CDP 擷取目標網頁 2x 全頁長截圖＋DOM 實測座標 layout.json', args: ['<urlOrHtml>'], flags: ['--out-dir', '--selectors', '--width', '--dpr', '--json'] },
    'contact-sheet': { summary: '產出 3x4 審片聯絡表拼圖或轉場動作條（節省約 75% Subagent 視覺 Token）', args: [], flags: ['--video', '--frames', '--project', '--out', '--cols', '--rows', '--transition-strip', '--json'] },
    'motion-check': { summary: '成片節奏雙向體檢（freezedetect 最長靜止 <= 3s ＋ 末拍穩定停留 >= 30f）', args: [], flags: ['--video', '--project', '--max-freeze', '--min-end-hold', '--compact', '--strict'] },
    'freeze-probe': { summary: '渲染前快速死屏探針（每鏡抽 3 組雙幀計算真實畫素變化率）', args: ['<htmlPath>'], flags: ['--project', '--duration', '--fps', '--gap-frames', '--query', '--compact', '--strict'] },
    'final-qc': { summary: 'v6 全風格綜合 QA 總閘（editorial|explainer|diorama|promo|pointcloud，含 Jury 分數掛鉤）', args: [], flags: ['--video', '--mode', '--storyboard', '--cues', '--profile', '--jury-score', '--visual-clarity', '--out', '--compact'] },
    'export-alpha': { summary: '單鏡透明通道匯出（預設同時輸出 WebM VP9 yuva420p 與 MOV ProRes 4444）', args: ['<htmlPath>', '<framesDir>'], flags: ['--alpha-out <prefix>', '--alpha-format both|vp9|prores', '--start', '--end', '--width', '--height', '--fps', '--query'] },
    'presenter-prep': { summary: '人物／虛擬主播影片預處理（HeyGen 綠幕去背、抽取 voice.wav 與逐幀 rms.json、輸出透明 WebM/MOV 或確定性 PNG 序列）', args: ['<inputVideo>'], flags: ['--out-dir <dir>', '--key green|blue|#HEX', '--fps 30', '--to-frames', '--to-alpha vp9|prores|both', '--compact'] },
    'presenter-composite': { summary: 'FFmpeg 極速人物合成（圓形/圓角 PiP 頂層、人物底層疊透明 MG、36/64 左右分屏；自動 YouTube -14 LUFS / -1.0 dBTP 兩段式音量標準化）', args: [], flags: ['--mode pip-circle|pip-squircle|bg-host|split-left|split-right', '--presenter <video>', '--bg <video>', '--overlay <alpha>', '--out <out.mp4>', '--anchor br|bl|tr|tl', '--size 260', '--key green|#HEX', '--target-lufs -14', '--audio-gain <±dB>', '--true-peak -1.0', '--no-loudnorm', '--compact'] },
    'list-avatars': { summary: '列出已註冊之預設 2.5D 角色庫目錄（assets/avatars/catalog.json）', flags: ['--compact'] },
    'psd-to-rig': { summary: '零依賴二進位 PSD / PNG 圖層編譯為 2.5D 角色骨架並支援原畫差分與一鍵註冊預設角色庫', args: ['<character.psd|layersDir>'], flags: ['--out-dir <dir>', '--main-img <img>', '--close-eye-img <img>', '--open-mouth-img <img>', '--register', '--id <id>', '--name <name>', '--preview', '--compact'] },
    'avatar-track': { summary: '主軸音訊 → 確定性 Live2D / 2.5D 表演軌（FFT 5 元音嘴型、重點詞點頭、自然眨眼與預烘焙髮絲物理）', args: ['<audioOrVideo>'], flags: ['--out <track.json>', '--timing <timing.json>', '--expressions <cues.json>', '--expression neutral|happy|surprised|serious|wink|thinking', '--fps 30', '--seed 7', '--compact'] },
    workbench: { summary: '啟動通用零依賴本機多軌工作臺（overrides.json 人機雙寫解耦）', args: ['[projectDirOrHtml]'], flags: ['--port 5199', '--no-open'] },
    'color-calib': { summary: '4x2 ZANDCLASS_01 色塊 FFmpeg BT.709 編碼色域校準驗證', args: [], flags: ['--crf', '--max-drift', '--max-de', '--json', '--compact', '--strict'] },
    'safe-overlay': { summary: '於預覽圖疊加 9:16 Reels / TikTok / Shorts 平台 UI 安全區檢視線', args: ['<image>'], flags: ['--safe reels|tiktok|shorts|all', '--out', '--json'] },
  },
};

function flag(argv, name, fallback = null) {
  const idx = argv.indexOf(name);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : fallback;
}
function hasFlag(argv, name) {
  return argv.includes(name);
}
function printJson(obj, compact = false) {
  console.log(compact ? JSON.stringify(obj) : JSON.stringify(obj, null, 2));
}
function resolvePython() {
  for (const bin of [process.env.PYTHON_BIN, 'python', 'python3'].filter(Boolean)) {
    const r = spawnSync(bin, ['--version'], { stdio: 'ignore' });
    if (r.status === 0) return bin;
  }
  console.error('找不到本機 Python 執行環境，請確認 python 已加入 PATH 或設定 PYTHON_BIN。');
  process.exit(1);
}
function runPythonScript(scriptName, args) {
  const py = resolvePython();
  const scriptPath = path.join(__dirname, scriptName);
  const r = spawnSync(py, [scriptPath, ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
function runNodeScript(scriptName, args) {
  const scriptPath = path.join(__dirname, scriptName);
  const r = spawnSync(process.execPath, [scriptPath, ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const [, , cmd, ...rest] = process.argv;
const compact = hasFlag(rest, '--compact');

if (!cmd || cmd === '--help' || cmd === '-h') {
  console.log(`用法：node scripts/v2_cli.mjs <子命令> [參數]

【探索與設計決策】
  manifest [--json] [--compact]              自描述 CLI 能力表（供 Agent 使用）
  list-styles [--compact]                    列出全部視覺風格
  recommend-style "<題材>" [--tone] [--limit] [--compact]
  list-themes [--group all|brand|look|mg|explainer] [--compact]
  recommend-color "<題材>" [--tone light|dark] [--group ...] [--compact]
  domain-profile "<題材>" [--compact]
  chapter-colors <themeIdOrHex> [--count 4] [--compact]
  extract-brand-colors <urlOrHtml> [--out brand.json] [--compact]
  harmony "<#HEX>" [--scheme] [--dark] [--compact]
  tonal-scale "<#HEX>" [--compact]
  motion-prompt-list [--pack motion,camera,diagram] [--compact] [--json]
  motion-prompt-search <關鍵字...> [--pack <pack>] [--limit 12] [--compact]
  motion-prompt-spec <id...> [--prompt] [--subject "..."] [--style "..."] [--compact]
  motion-prompt-fetch <id|kit:pack> [--out <dir>] [--refresh]

【素材前處理、音訊與渲染】
  cutout <sheet.png> --out <dir> [--key auto] [--despill 2] [--sheet-preview] [--json]
  matte-pose <pose.jpg|dir> --out <out.png|dir> [--thresh 242] [--compact]
  render-video <snapshots|pilot|full> <index.html> --out <path> [--audio master.wav] [--workers 4] [--check-determinism]
  paper-tex --out <prefix> [--preset zandclass_kinari] [--size 512] [--json]
  export-events <htmlOrDir> --out events.json [--json]
  synth-audio [events.json] --out score.wav [--duration 8] [--default-score] [--json]
  render-shot <sceneId> <outDirOrPng> [--frame N | --start S --end E] [--width 1280] [--height 720]
  render-diorama <preset> <outDirOrPng> [--frame N | --start S --end E] [--width 1280] [--height 720]

【GLSL v5 積木庫、打包與 GPU 屬性測試】
  glsl-search <terms...> [--limit 20] [--compact] [--json]
  glsl-bundle <shader.glsl> [--out <out.glsl>] [--keep-docs]
  glsl-check [shader.glsl...] [--json] [--compact]
  glsl-build-lib [--check]
  glsl-test [--filter <name>] [--json] [--compact]

【自動化 QA、色校準、審片與工作臺（v6）】
  look-qa <imgOrMp4...> [--profile zandclass_01] [--at 1,5,12] [--json -] [--compact] [--strict]
  ab-sheet <imgA> <imgB...> --out <sheet.png> [--ref target.png] [--crop x,y,w,h] [--json]
  readcheck <htmlOrDir> [--preset adult|elementary] [--safe reels] [--dom-fallback] [--json] [--compact] [--strict]
  contact-sheet --video <out.mp4> --out <sheet.jpg> [--project video.project.json] [--transition-strip]
  motion-check --video <out.mp4> [--project video.project.json] [--max-freeze 3.0] [--compact]
  freeze-probe <htmlPath> [--project video.project.json] [--query "demo=..."] [--compact]
  final-qc --video <out.mp4> --mode editorial|explainer|diorama|promo|pointcloud [--jury-score 8.5] [--compact]
  match-recipes "<語意>" [--input V|圖|網頁|文] [--compact]
  preflight <video.project.json> [--compact]
  capture-page <urlOrHtml> --out-dir <dir> [--selectors "h1,main"]
  voice-trim <raw.wav> [--script txt] [--dry-run | --out trimmed.wav]
  beat-sync <bgm.mp3> --out beats.json [--compact]
  sfx-check --mix <mix.wav> --events events.json [--voice voice.wav] [--compact]
  export-alpha <htmlPath> <framesDir> --alpha-out <prefix> [--alpha-format both|vp9|prores] --start 0 --end 59
  presenter-prep <heygenOrLive2D.mp4> --out-dir <dir> [--key green] [--to-frames] [--to-alpha vp9|prores|both] [--compact]
  presenter-composite --mode pip-circle|pip-squircle|bg-host|split-left|split-right --presenter <avatar> [--bg <main.mp4> | --overlay <alpha.webm>] --out <out.mp4> [--compact]
  list-avatars [--compact]
  psd-to-rig <character.psd|layersDir> --out-dir <rigDir> [--main-img ...] [--close-eye-img ...] [--open-mouth-img ...] [--register --id <id> --name "<名>"] [--preview] [--compact]
  avatar-track <voice.wav|mp4> --out <avatar_track.json> [--timing timing.json] [--fps 30] [--expression neutral] [--compact]
  workbench [projectDirOrHtml] [--port 5199] [--no-open]
  color-calib [--crf 16] [--json] [--compact] [--strict]
  safe-overlay <preview.png> --safe reels|tiktok|shorts|all --out <out.png> [--json]`);
  process.exit(0);
}

if (cmd === 'manifest') {
  printJson(CLI_MANIFEST, compact);
} else if (cmd === 'list-styles') {
  const list = StyleDirector.CATALOG.map((s) => ({
    id: s.id, name: s.name, universe: s.universe, tone: s.tone, seekable: s.seekable, bestFor: s.bestFor,
  }));
  if (compact) {
    for (const s of list) console.log(`${s.id} | ${s.name} | ${s.universe} | ${s.tone} | seek=${s.seekable}`);
  } else {
    printJson(list, false);
  }
} else if (cmd === 'recommend-style') {
  const query = rest[0] || '';
  const tone = flag(rest, '--tone', null);
  const limit = Number(flag(rest, '--limit', '4'));
  const res = StyleDirector.recommendStyles(query, { tone, limit });
  if (compact) {
    for (const s of res) console.log(`${s.id} (${s.score ?? ''}) | ${s.name} | ${s.universe} | ${s.tone}`);
  } else {
    printJson(res, false);
  }
} else if (cmd === 'list-themes') {
  const group = flag(rest, '--group', 'all');
  const themes = ColorSystem.listThemes(group).map((t) => ColorSystem.exportThemeForPipeline(t));
  if (compact) {
    for (const t of themes) console.log(`${t.id} | ${t.group} | ${t.tone} | bg=${t.tokens.bg} | ink=${t.tokens.ink} | accent=${t.tokens.accent} | counter=${t.counterAct} | ${t.name}`);
  } else {
    printJson(themes, false);
  }
} else if (cmd === 'recommend-color') {
  const query = rest[0] || '';
  const tone = flag(rest, '--tone', null);
  const group = flag(rest, '--group', null);
  const theme = ColorSystem.recommendPalette(query, { tone, group });
  printJson(ColorSystem.exportThemeForPipeline(theme), compact);
} else if (cmd === 'domain-profile') {
  const query = rest[0] || '';
  printJson(ColorSystem.recommendDomainProfile(query), compact);
} else if (cmd === 'chapter-colors') {
  const target = rest[0] || 'zandclass-editorial-light';
  const count = Number(flag(rest, '--count', '4'));
  printJson(ColorSystem.generateChapterSwatches(target, count), compact);
} else if (cmd === 'extract-brand-colors') {
  runNodeScript('extract_brand_colors.mjs', rest);
} else if (cmd === 'harmony') {
  const hex = rest[0] || '#2c6e8a';
  const scheme = flag(rest, '--scheme', 'split-complementary');
  const dark = hasFlag(rest, '--dark');
  printJson(ColorSystem.generateHarmony(hex, scheme, dark), compact);
} else if (cmd === 'tonal-scale') {
  const hex = rest[0] || '#b02e22';
  printJson(ColorSystem.generateTonalScale(hex), compact);
} else if (cmd === 'render-shot') {
  const sceneId = rest[0];
  const outTarget = rest[1];
  if (!sceneId || !outTarget) {
    console.error('用法: node scripts/v2_cli.mjs render-shot <sceneId> <outDirOrPng> [--frame N | --start S --end E] [--title "主標"] [--subtitle "副標"] [--seed 7]');
    process.exit(1);
  }
  const qParams = new URLSearchParams({ scene: sceneId });
  const forwarded = [];
  for (let i = 2; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--title') qParams.set('title', rest[++i] || '');
    else if (a === '--subtitle') qParams.set('subtitle', rest[++i] || '');
    else if (a === '--seal') qParams.set('seal', rest[++i] || '');
    else if (a === '--palette') qParams.set('palette', rest[++i] || 'native');
    else if (a === '--spp') qParams.set('spp', rest[++i] || '1');
    else if (a === '--seed') qParams.set('seed', rest[++i] || '7');
    else if (a === '--debug') qParams.set('debug', rest[++i] || '0');
    else if (a === '--quality') qParams.set('quality', rest[++i] || '2');
    else if (a === '--cache') qParams.set('cache', rest[++i] || '1');
    else forwarded.push(a);
  }
  const gallery = path.join(rootDir, 'assets', 'examples', 'artistic-gallery.html');
  runNodeScript('capture_webgl_frames.mjs', [gallery, outTarget, '--query', qParams.toString(), ...forwarded]);
} else if (cmd === 'render-diorama') {
  const preset = rest[0];
  const outTarget = rest[1];
  if (!preset || !outTarget) {
    console.error('用法: node scripts/v2_cli.mjs render-diorama <harbor-town|science-magnet|mineral-pavilion|forest-diorama> <outDirOrPng> [--frame N | --start S --end E] [--width 1280] [--height 720]');
    process.exit(1);
  }
  const qParams = new URLSearchParams({ preset, hud: '0' });
  const forwarded = [];
  for (let i = 2; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--title') qParams.set('title', rest[++i] || '');
    else if (a === '--subtitle') qParams.set('subtitle', rest[++i] || '');
    else if (a === '--width') { const v = rest[++i]; qParams.set('w', v); forwarded.push('--width', v); }
    else if (a === '--height') { const v = rest[++i]; qParams.set('h', v); forwarded.push('--height', v); }
    else forwarded.push(a);
  }
  const studio = path.join(rootDir, 'assets', 'examples', '06-paper-diorama-3d-studio.html');
  runNodeScript('capture_webgl_frames.mjs', [studio, outTarget, '--query', qParams.toString(), ...forwarded]);
} else if (cmd === 'look-qa') {
  runPythonScript('look_qa.py', rest);
} else if (cmd === 'ab-sheet') {
  runPythonScript('ab_sheet.py', rest);
} else if (cmd === 'readcheck') {
  runNodeScript('readcheck.mjs', rest);
} else if (cmd === 'cutout') {
  runPythonScript('extract_cutouts.py', rest);
} else if (cmd === 'matte-pose') {
  runPythonScript('matte_white_pose.py', rest);
} else if (cmd === 'render-video') {
  runNodeScript('render_cdp_parallel.mjs', rest);
} else if (cmd === 'paper-tex') {
  runPythonScript('paper_textures.py', rest);
} else if (cmd === 'export-events') {
  runNodeScript('audio_events_cli.mjs', ['export', ...rest]);
} else if (cmd === 'synth-audio') {
  if (hasFlag(rest, '--genre')) {
    const py = resolvePython();
    const synthPy = path.join(rootDir, 'assets', 'lib', 'mgaudio', 'synth_engine.py');
    const r = spawnSync(py, [synthPy, ...rest], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
  }
  runNodeScript('audio_events_cli.mjs', ['synth', ...rest]);
} else if (cmd === 'voice-trim') {
  runPythonScript('voice_trim.py', rest);
} else if (cmd === 'beat-sync') {
  runPythonScript('beat_sync.py', rest);
} else if (cmd === 'music-loops') {
  runPythonScript('music_loops.py', rest);
} else if (cmd === 'music-cut') {
  runPythonScript('cut_music.py', rest);
} else if (cmd === 'sfx-check') {
  runPythonScript('sfx_check.py', rest);
} else if (cmd === 'match-recipes') {
  runNodeScript('preflight_storyboard.mjs', ['match', ...rest]);
} else if (cmd === 'motion-prompt-list') {
  runNodeScript('motion_prompt_bridge.mjs', ['list', ...rest]);
} else if (cmd === 'motion-prompt-search') {
  runNodeScript('motion_prompt_bridge.mjs', ['search', ...rest]);
} else if (cmd === 'motion-prompt-spec') {
  runNodeScript('motion_prompt_bridge.mjs', ['spec', ...rest]);
} else if (cmd === 'motion-prompt-fetch') {
  runNodeScript('motion_prompt_bridge.mjs', ['fetch', ...rest]);
} else if (cmd === 'motion-prompt-pick') {
  runNodeScript('motion_prompt_bridge.mjs', ['pick', ...rest]);
} else if (cmd === 'preflight') {
  runNodeScript('preflight_storyboard.mjs', ['check', ...rest]);
} else if (cmd === 'overlay-lint') {
  runNodeScript('preflight_storyboard.mjs', ['overlay-lint', ...rest]);
} else if (cmd === 'sync-registry') {
  runNodeScript('preflight_storyboard.mjs', ['sync-registry', ...rest]);
} else if (cmd === 'atlas-list') {
  runNodeScript('editorial_atlas.mjs', ['list', ...rest]);
} else if (cmd === 'atlas-recommend') {
  runNodeScript('editorial_atlas.mjs', ['recommend', ...rest]);
} else if (cmd === 'atlas-spec') {
  runNodeScript('editorial_atlas.mjs', ['spec', ...rest]);
} else if (cmd === 'atlas-recipes') {
  runNodeScript('editorial_atlas.mjs', ['recipes', ...rest]);
} else if (cmd === 'atlas-works') {
  runNodeScript('editorial_atlas.mjs', ['works', ...rest]);
} else if (cmd === 'atlas-chapters') {
  runNodeScript('editorial_atlas.mjs', ['chapters', ...rest]);
} else if (cmd === 'capture-page') {
  runNodeScript('capture_page_evidence.mjs', rest);
} else if (cmd === 'contact-sheet') {
  runPythonScript('contact_sheet.py', rest);
} else if (cmd === 'motion-check') {
  runPythonScript('motion_check.py', rest);
} else if (cmd === 'freeze-probe') {
  runNodeScript('freeze_probe.mjs', rest);
} else if (cmd === 'final-qc') {
  runNodeScript('final_qc_gate.mjs', rest);
} else if (cmd === 'export-alpha') {
  runNodeScript('capture_webgl_frames.mjs', [...rest, '--alpha']);
} else if (cmd === 'presenter-prep') {
  runNodeScript('presenter_prep.mjs', ['prep', ...rest]);
} else if (cmd === 'presenter-composite') {
  runNodeScript('presenter_prep.mjs', ['composite', ...rest]);
} else if (cmd === 'list-avatars') {
  const catPath = path.join(rootDir, 'assets', 'avatars', 'catalog.json');
  const list = fs.existsSync(catPath) ? JSON.parse(fs.readFileSync(catPath, 'utf8').replace(/^\uFEFF/, '')) : [];
  if (compact) {
    for (const a of list) console.log(`${a.id} | ${a.name} | ${a.width}x${a.height} | layers=${a.layerCount} | eyeClose=${a.hasRealEyeClose} | mouthOpen=${a.hasRealMouthOpen}`);
  } else {
    printJson(list, false);
  }
} else if (cmd === 'psd-to-rig') {
  runPythonScript('psd_to_rig.py', rest);
} else if (cmd === 'avatar-track') {
  runPythonScript('audio_to_avatar_track.py', rest);
} else if (cmd === 'workbench') {
  runNodeScript('open_workbench.mjs', rest);
} else if (cmd === 'color-calib') {
  runPythonScript('color_calib.py', ['check-ffmpeg', ...rest]);
} else if (cmd === 'glsl-search') {
  runNodeScript('glsl_tools.mjs', ['search', ...rest]);
} else if (cmd === 'glsl-bundle') {
  runNodeScript('glsl_tools.mjs', ['bundle', ...rest]);
} else if (cmd === 'glsl-check') {
  runNodeScript('glsl_tools.mjs', ['check', ...rest]);
} else if (cmd === 'glsl-build-lib') {
  runNodeScript('glsl_tools.mjs', ['build-lib', ...rest]);
} else if (cmd === 'glsl-test') {
  runNodeScript('glsl_property_test.mjs', rest);
} else if (cmd === 'eval-check') {
  runNodeScript('check_evals.mjs', rest);
} else if (cmd === 'safe-overlay') {
  runPythonScript('color_calib.py', ['safe-overlay', ...rest]);
} else {
  console.error(`未知子命令: ${cmd}（請執行 --help 或 manifest --json 查看所有命令）`);
  process.exit(1);
}
