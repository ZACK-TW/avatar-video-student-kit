#!/usr/bin/env node
/**
 * check_evals.mjs (Phase 5)
 * Zero-cost static validator for programmatic-video-studio/evals/.
 * Validates schema, dual-arm scoring hygiene (with-only indicators never inflate Δ),
 * regex compilation, and live samplePass / sampleFail assertions without making any LLM API calls.
 *
 * Usage:
 *   node programmatic-video/scripts/check_evals.mjs [--json] [--compact]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..', '..');
export const EVALS_DIR = path.join(REPO_ROOT, 'evals');

export function runEvalCheck() {
  const errors = [];
  const warnings = [];
  let positiveCount = 0;
  let negativeCount = 0;
  let graderCount = 0;
  let sampleAssertions = 0;

  if (!fs.existsSync(EVALS_DIR)) {
    return {
      ok: false,
      cases: 0,
      positiveCount: 0,
      negativeCount: 0,
      graderCount: 0,
      sampleAssertions: 0,
      errors: [`Missing evals/ directory at ${EVALS_DIR}`],
      warnings: [],
    };
  }

  const entries = fs
    .readdirSync(EVALS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  if (entries.length === 0) {
    errors.push('evals/ contains no case subdirectories');
  }

  for (const dirName of entries) {
    const caseDir = path.join(EVALS_DIR, dirName);
    const promptPath = path.join(caseDir, 'prompt.md');
    const gradersPath = path.join(caseDir, 'graders.json');

    if (!fs.existsSync(promptPath)) {
      errors.push(`${dirName}: missing prompt.md`);
      continue;
    }
    const prompt = fs.readFileSync(promptPath, 'utf8').trim();
    if (prompt.length < 30) {
      errors.push(`${dirName}/prompt.md: prompt too short (${prompt.length} chars)`);
    }

    if (!fs.existsSync(gradersPath)) {
      errors.push(`${dirName}: missing graders.json`);
      continue;
    }

    let spec;
    try {
      spec = JSON.parse(fs.readFileSync(gradersPath, 'utf8'));
    } catch (e) {
      errors.push(`${dirName}/graders.json: invalid JSON (${e.message})`);
      continue;
    }

    if (spec.id !== dirName) {
      errors.push(`${dirName}/graders.json: id '${spec.id}' must match folder name '${dirName}'`);
    }
    if (spec.kind !== 'positive' && spec.kind !== 'negative') {
      errors.push(`${dirName}/graders.json: kind must be 'positive' or 'negative'`);
    } else if (spec.kind === 'positive') {
      positiveCount++;
    } else {
      negativeCount++;
    }

    if (!Array.isArray(spec.graders) || spec.graders.length === 0) {
      errors.push(`${dirName}/graders.json: graders must be a non-empty array`);
      continue;
    }

    let scoredCount = 0;
    const seenNames = new Set();
    for (const g of spec.graders) {
      graderCount++;
      const where = `${dirName}:${g.name || '<unnamed>'}`;
      if (!g.name) errors.push(`${where}: missing name`);
      else if (seenNames.has(g.name)) errors.push(`${where}: duplicate grader name`);
      else seenNames.add(g.name);

      if (!['regex', 'regex-absent', 'tool-indicator'].includes(g.type)) {
        errors.push(`${where}: invalid type '${g.type}'`);
      }
      if (!['both', 'with-only'].includes(g.arm)) {
        errors.push(`${where}: invalid arm '${g.arm}'`);
      }
      if (typeof g.countsTowardDelta !== 'boolean') {
        errors.push(`${where}: countsTowardDelta must be boolean`);
      }
      // Dual-arm hygiene: with-only process indicators must NEVER count toward Δ
      if (g.arm === 'with-only' && g.countsTowardDelta === true) {
        errors.push(`${where}: arm='with-only' grader must have countsTowardDelta=false to avoid inflating Δ`);
      }
      if (g.arm === 'both' && g.countsTowardDelta === true) scoredCount++;

      // Compile regex and run self-test assertions against samplePass / sampleFail
      let re;
      try {
        re = new RegExp(g.pattern);
      } catch (e) {
        errors.push(`${where}: invalid regex (${e.message})`);
        continue;
      }

      if (g.type === 'regex') {
        if (typeof g.samplePass !== 'string' || typeof g.sampleFail !== 'string') {
          errors.push(`${where}: regex grader requires samplePass and sampleFail fixtures`);
        } else {
          sampleAssertions += 2;
          if (!re.test(g.samplePass)) errors.push(`${where}: regex failed to match samplePass`);
          if (re.test(g.sampleFail)) errors.push(`${where}: regex falsely matched sampleFail`);
        }
      } else if (g.type === 'regex-absent') {
        if (typeof g.samplePass !== 'string' || typeof g.sampleFail !== 'string') {
          errors.push(`${where}: regex-absent grader requires samplePass and sampleFail fixtures`);
        } else {
          sampleAssertions += 2;
          if (re.test(g.samplePass)) errors.push(`${where}: regex-absent falsely flagged samplePass`);
          if (!re.test(g.sampleFail)) errors.push(`${where}: regex-absent failed to catch sampleFail`);
        }
      }
    }

    if (spec.kind === 'positive' && scoredCount < 2) {
      errors.push(`${dirName}: positive case must have at least 2 dual-arm scored output graders (got ${scoredCount})`);
    }
    if (spec.kind === 'negative' && scoredCount < 1) {
      errors.push(`${dirName}: negative case must have at least 1 dual-arm scored grader (got ${scoredCount})`);
    }
  }

  if (positiveCount < 4) warnings.push(`Only ${positiveCount} positive eval case(s); recommend >= 6`);
  if (negativeCount < 2) warnings.push(`Only ${negativeCount} negative/red-line eval case(s); recommend >= 3`);

  return {
    ok: errors.length === 0,
    cases: entries.length,
    positiveCount,
    negativeCount,
    graderCount,
    sampleAssertions,
    errors,
    warnings,
  };
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const compact = args.includes('--compact');
  const res = runEvalCheck();

  if (asJson) {
    console.log(compact ? JSON.stringify(res) : JSON.stringify(res, null, 2));
  } else if (compact) {
    console.log(
      `ok=${res.ok} cases=${res.cases} (pos=${res.positiveCount}, neg=${res.negativeCount}) graders=${res.graderCount} assertions=${res.sampleAssertions} errors=${res.errors.length}`
    );
    for (const e of res.errors) console.log(`ERROR ${e}`);
  } else {
    console.log('=== AGENT EVALS STATIC VALIDATION (ZERO API COST) ===');
    console.log(`Cases      : ${res.cases} (${res.positiveCount} positive, ${res.negativeCount} negative/red-line)`);
    console.log(`Graders    : ${res.graderCount} (${res.sampleAssertions} fixture pass/fail assertions verified)`);
    for (const w of res.warnings) console.log(`  [WARN]  ${w}`);
    for (const e of res.errors) console.error(`  [ERROR] ${e}`);
    console.log(`Result     : ${res.ok ? 'PASS' : 'FAIL'}`);
  }

  if (!res.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
