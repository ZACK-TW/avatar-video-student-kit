#!/usr/bin/env node
/**
 * final_qc_gate.mjs (v6 Phase 1 全風格通用總閘)
 * 適用所有編程式影片類型：editorial | explainer | diorama | pointcloud | promo（預設 editorial）。
 *
 * 串聯本機零依賴工具產出統一 final_qc_report.json（滿分 100，預設門檻 >= 92 分 ＋ 紅線一票否決）：
 *  1. 主體清晰度／創意評審分（25 分，支援 --visual-clarity 或 7 維 Jury 平均分 --jury-score 0..10）
 *  2. 動態穩定與節奏流暢度（20 分：pointcloud 跑 pointcloud_render_qa.mjs qa；其餘模式跑 motion_check.py 防死屏＋末拍停留）
 *  3. 文字可讀性與音畫對拍（20 分：驗證 storyboard / project 文字 Hold 幀數與 cue/timing 誤差 <= ±2 幀）
 *  4. 色票、光影與風格一致性（20 分：呼叫 v2_cli.mjs look-qa 檢核 CIEDE2000／純黑純白／紙齒）
 *  5. 編碼與音訊交付品質（15 分：ffprobe 驗證畫幅、BT.709、碼率與音畫同步；支援 1080p / 720p / 9:16）
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MODE_CONFIG = {
  editorial: { minWidth: 1280, minHeight: 720, minBitrateMbps: 2.5, defaultProfile: 'zandclass_01', usePointCloudQa: false },
  explainer: { minWidth: 1280, minHeight: 720, minBitrateMbps: 2.0, defaultProfile: 'flat', usePointCloudQa: false },
  diorama: { minWidth: 1280, minHeight: 720, minBitrateMbps: 2.5, defaultProfile: 'papercraft_storybook', usePointCloudQa: false },
  promo: { minWidth: 1280, minHeight: 720, minBitrateMbps: 3.0, defaultProfile: 'cinematic', usePointCloudQa: false },
  pointcloud: { minWidth: 1920, minHeight: 1080, minBitrateMbps: 4.0, defaultProfile: 'cinematic', usePointCloudQa: true },
};

function parseCli(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const nxt = argv[i + 1];
      if (!nxt || nxt.startsWith('--')) opts[k] = true;
      else { opts[k] = nxt; i++; }
    } else opts._.push(a);
  }
  return opts;
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function resolvePython() {
  for (const bin of [process.env.PYTHON_BIN, 'python', 'python3'].filter(Boolean)) {
    const r = spawnSync(bin, ['--version'], { stdio: 'ignore' });
    if (r.status === 0) return bin;
  }
  return 'python';
}

function probeVideo(videoPath) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-show_format', '-show_streams', '-of', 'json', videoPath,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe failed: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

function runPointCloudQa(videoPath) {
  const qaScript = path.join(__dirname, 'pointcloud_render_qa.mjs');
  const r = spawnSync(process.execPath, [qaScript, 'qa', '--video', videoPath], { encoding: 'utf8' });
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const grab = (re, fallback = null) => {
    const m = text.match(re);
    return m ? Number(m[1]) : fallback;
  };
  return {
    engine: 'pointcloud_render_qa',
    exitCode: r.status,
    raw: text.trim().slice(-1500),
    pops: grab(/pops\s*=\s*(\d+)/i, 0),
    jumps: grab(/motion_jumps\s*=\s*(\d+)/i, 0),
    holds: grab(/frozen_holds\s*=\s*(\d+)/i, 0),
    lumaFlicker: grab(/Luma Flicker mean\s*=\s*([\d.]+)/i, 0.2),
    shimmer: grab(/MC Shimmer residual\s*=\s*([\d.]+)/i, 0.5),
  };
}

function runMotionCheck(videoPath, projectPath) {
  const script = path.join(__dirname, 'motion_check.py');
  const args = [script, '--video', videoPath, '--json'];
  if (projectPath && fs.existsSync(projectPath)) args.push('--project', projectPath);
  const r = spawnSync(resolvePython(), args, { encoding: 'utf8' });
  try {
    const data = JSON.parse(r.stdout || '{}');
    return { engine: 'motion_check', exitCode: r.status, ...data };
  } catch {
    return { engine: 'motion_check', exitCode: r.status, ok: r.status === 0, raw: (r.stdout || r.stderr || '').slice(-800) };
  }
}

function runLookQa(videoPath, profile, durationSec) {
  const v2Cli = path.join(__dirname, 'v2_cli.mjs');
  if (!fs.existsSync(v2Cli)) return { ok: true, skipped: true, failCount: 0, warnCount: 0 };
  const t1 = Math.max(0.2, durationSec * 0.18).toFixed(2);
  const t2 = Math.max(0.4, durationSec * 0.50).toFixed(2);
  const t3 = Math.max(0.6, durationSec * 0.82).toFixed(2);
  const r = spawnSync(process.execPath, [v2Cli, 'look-qa', videoPath, '--at', `${t1},${t2},${t3}`, '--profile', profile, '--compact'], { encoding: 'utf8' });
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const failMatches = (text.match(/\bFAIL\b/g) || []).length;
  const warnMatches = (text.match(/\bWARN\b/g) || []).length;
  return {
    exitCode: r.status,
    failCount: failMatches,
    warnCount: warnMatches,
    raw: text.trim().slice(-1200),
  };
}

function checkTextAndCueSync(storyboardPath, cuesPath, fps) {
  if (!storyboardPath || !fs.existsSync(storyboardPath)) {
    return { score_20: 18.0, notes: ['未提供 storyboard/project 檔案，採基準分 18/20'], hardFails: [] };
  }
  const sb = JSON.parse(fs.readFileSync(storyboardPath, 'utf8').replace(/^\uFEFF/, ''));
  const hardFails = [];
  const notes = [];
  let totalItems = 0;
  let holdOk = 0;

  const shots = sb.shots || sb.scenes || [];
  for (const s of shots) {
    const sFrames = s.frames || s.durationFrames || 90;
    for (const t of s.texts || []) {
      totalItems++;
      const durF = Math.max(0, (t.localEndFrame ?? sFrames) - (t.localStartFrame ?? 0));
      const chars = String(t.text || '').replace(/\s+/g, '').length;
      const minF = Math.ceil((chars / 4.5 + 1.2) * fps);
      if (durF >= minF) holdOk++;
      else notes.push(`Shot ${s.id} 文字「${t.text}」停留 ${durF}f 短於建議 ${minF}f`);
      if (durF < 8) hardFails.push(`Shot ${s.id} 文字停留不足 8 幀，觀眾無法閱讀`);
    }
  }

  let syncRatio = 1.0;
  if (cuesPath && fs.existsSync(cuesPath)) {
    const cueData = JSON.parse(fs.readFileSync(cuesPath, 'utf8').replace(/^\uFEFF/, ''));
    const cueMap = new Map((cueData.cues || []).map((c) => [`cue_${String(c.id).padStart(2, '0')}`, c]));
    let checked = 0;
    let aligned = 0;
    let cursor = 0;
    for (const s of shots) {
      for (const t of s.texts || []) {
        const c = cueMap.get(t.id);
        if (c) {
          checked++;
          const gStart = cursor + (t.localStartFrame || 0);
          if (Math.abs(gStart - c.first) <= 2) aligned++;
          else notes.push(`文字 ${t.id} 進場幀 ${gStart} 與時間碼 ${c.first} 差 ${Math.abs(gStart - c.first)} 幀`);
        }
      }
      cursor += s.frames || s.durationFrames || 0;
    }
    if (checked > 0) syncRatio = aligned / checked;
  }

  const holdRatio = totalItems > 0 ? holdOk / totalItems : 1.0;
  const score = Number((20.0 * (0.65 * holdRatio + 0.35 * syncRatio)).toFixed(2));
  return { score_20: score, totalItems, holdOk, syncRatio: Number(syncRatio.toFixed(3)), notes, hardFails };
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  if (!opts.video) {
    console.log('Usage: node scripts/final_qc_gate.mjs --video <out.mp4> [--mode editorial|explainer|diorama|promo|pointcloud] [--storyboard <sb.json>] [--cues <cues.json>] [--profile zandclass_01] [--min-score 92] [--visual-clarity 23 | --jury-score 8.5] [--out final_qc_report.json] [--compact]');
    process.exit(1);
  }

  const mode = MODE_CONFIG[opts.mode] ? opts.mode : 'editorial';
  const cfg = MODE_CONFIG[mode];
  const videoPath = path.resolve(opts.video);
  const minScore = Number(opts['min-score'] || 92);
  const profile = opts.profile || cfg.defaultProfile;
  const sbPath = (opts.storyboard || opts.project) ? path.resolve(opts.storyboard || opts.project) : null;
  const cuesPath = opts.cues ? path.resolve(opts.cues) : null;

  const probe = probeVideo(videoPath);
  const vStream = (probe.streams || []).find((s) => s.codec_type === 'video');
  const aStream = (probe.streams || []).find((s) => s.codec_type === 'audio');
  if (!vStream) throw new Error('影片缺少視訊串流');

  const width = Number(vStream.width || 0);
  const height = Number(vStream.height || 0);
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  const durSec = Number(probe.format?.duration || vStream.duration || 0);
  const [fpsNum, fpsDen] = String(vStream.r_frame_rate || '30/1').split('/').map(Number);
  const fps = Math.round(fpsNum / (fpsDen || 1));
  const isBt709 = String(vStream.color_space || '').includes('bt709');
  const bitRateMbps = Number(probe.format?.bit_rate || 0) / 1e6;

  // 1. 編碼與交付品質（15 分，支援橫屏與 9:16 豎屏）
  const hardFails = [];
  let scoreDelivery = 15.0;
  if (longEdge < cfg.minWidth || shortEdge < cfg.minHeight) scoreDelivery -= 5.0;
  if (!isBt709) scoreDelivery -= 2.0;
  if (bitRateMbps > 0 && bitRateMbps < cfg.minBitrateMbps) scoreDelivery -= 1.5;
  if (aStream) {
    const aDur = Number(aStream.duration || durSec);
    if (Math.abs(aDur - durSec) > 0.35) {
      hardFails.push(`音畫時長差異過大（video=${durSec.toFixed(2)}s vs audio=${aDur.toFixed(2)}s）`);
    }
  }
  scoreDelivery = Number(clamp(scoreDelivery, 0, 15).toFixed(2));

  // 2. 動態穩定與節奏流暢度（20 分）
  let motionDetail;
  let scoreMotion = 20.0;
  if (cfg.usePointCloudQa) {
    motionDetail = runPointCloudQa(videoPath);
    if (motionDetail.pops > 0) scoreMotion -= Math.min(8, motionDetail.pops * 3);
    if (motionDetail.jumps > 0) scoreMotion -= Math.min(8, motionDetail.jumps * 3);
    if (motionDetail.holds > 0) scoreMotion -= Math.min(6, motionDetail.holds * 2);
    if (motionDetail.lumaFlicker > 1.2) scoreMotion -= clamp((motionDetail.lumaFlicker - 1.2) * 3.0, 0, 5);
    if (motionDetail.shimmer > 1.8) scoreMotion -= clamp((motionDetail.shimmer - 1.8) * 2.5, 0, 5);
  } else {
    motionDetail = runMotionCheck(videoPath, sbPath);
    const failCount = (motionDetail.failSpans || []).length;
    const holdWarns = (motionDetail.endHoldIssues || []).length;
    if (failCount > 0) {
      scoreMotion -= Math.min(12, failCount * 5);
      hardFails.push(`偵測到 ${failCount} 處死屏靜止超過門檻（最長 ${motionDetail.longestFreezeSec}s）`);
    }
    if (holdWarns > 0) scoreMotion -= Math.min(5, holdWarns * 1.5);
  }
  scoreMotion = Number(clamp(scoreMotion, 0, 20).toFixed(2));

  // 3. 文字可讀性與音畫對拍（20 分）
  const textQa = checkTextAndCueSync(sbPath, cuesPath, fps);
  hardFails.push(...textQa.hardFails);

  // 4. 色票光影與風格一致性（20 分）
  const lookQa = runLookQa(videoPath, profile, durSec);
  const scoreLook = Number(clamp(20.0 - (lookQa.failCount || 0) * 4.5 - (lookQa.warnCount || 0) * 1.2, 0, 20).toFixed(2));

  // 5. 視覺清晰度／7 維評審團分數（25 分）
  let scoreVisual = null;
  if (opts['visual-clarity'] !== undefined) {
    scoreVisual = Number(clamp(Number(opts['visual-clarity']), 0, 25).toFixed(2));
  } else if (opts['jury-score'] !== undefined) {
    scoreVisual = Number(clamp((Number(opts['jury-score']) / 10) * 25, 0, 25).toFixed(2));
  }

  const obj75 = Number((scoreDelivery + scoreMotion + textQa.score_20 + scoreLook).toFixed(2));
  const total100 = hardFails.length > 0 ? 0.0 : (scoreVisual !== null ? Number((obj75 + scoreVisual).toFixed(2)) : null);
  const verdict = hardFails.length > 0
    ? 'HARD_FAIL'
    : (total100 === null ? 'AWAITING_JURY_VISUAL_REVIEW' : (total100 >= minScore ? 'PASS' : 'REVISION_NEEDED'));

  const report = {
    gate: `v6-Final-QC-${mode}`,
    mode,
    profile,
    video: videoPath,
    minScore,
    verdict,
    totalScore_100: total100,
    objectiveScore_75: obj75,
    scores: {
      visualJury_25: scoreVisual,
      motionStability_20: scoreMotion,
      textReadabilitySync_20: textQa.score_20,
      colorLookConsistency_20: scoreLook,
      encodingDelivery_15: scoreDelivery,
    },
    hardFails,
    media: { width, height, fps, durationSec: Number(durSec.toFixed(2)), bt709: isBt709, bitRateMbps: Number(bitRateMbps.toFixed(2)), hasAudio: Boolean(aStream) },
    details: { motionDetail, lookQa, textQa },
  };

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
  }
  if (opts.compact) {
    console.log(`[final-qc] ${verdict} | mode=${mode} | obj75=${obj75} | total=${total100 ?? 'PENDING'} | hardFails=${hardFails.length}`);
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  if (verdict === 'HARD_FAIL' || verdict === 'REVISION_NEEDED') process.exitCode = 1;
}

main();
