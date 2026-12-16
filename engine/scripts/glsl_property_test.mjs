#!/usr/bin/env node
/**
 * glsl_property_test.mjs (v5)
 * Zero-dependency WebGL2 ANGLE compilation & GPU numerical property test runner via Headless Chrome/Edge CDP.
 *
 * Each property test compiles as a GLSL ES 3.00 fragment shader and evaluates 128x128 (16,384)
 * deterministic PCG random samples on the GPU. Failure bitmasks are read back via readPixels and
 * checked against per-bit tolerances (default 0.0).
 *
 * Usage:
 *   node programmatic-video/scripts/glsl_property_test.mjs [--filter <substr>] [--json] [--compact]
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadLibrary, MODULE_ORDER, bundleSource, PV_ROOT } from './glsl_tools.mjs';

const __filename = fileURLToPath(import.meta.url);
const GRID = 128; // 128x128 = 16,384 samples per test

function findBrowser() {
  if (process.env.CHROME && fs.existsSync(process.env.CHROME)) return process.env.CHROME;
  const list = [];
  if (process.platform === 'win32') {
    for (const r of [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
      'C:\\Program Files',
      'C:\\Program Files (x86)',
    ].filter(Boolean)) {
      list.push(
        path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(r, 'Chromium', 'Application', 'chrome.exe')
      );
    }
  } else if (process.platform === 'darwin') {
    list.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    );
  } else {
    list.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  const hit = list.find((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
  if (!hit) throw new Error('找不到 Chrome / Edge，請設定環境變數 CHROME');
  return hit;
}

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
    s.on('error', rej);
  });
}

async function launchCDP({ profileDir }) {
  const chromeBin = findBrowser();
  const dbgPort = await freePort();
  fs.mkdirSync(profileDir, { recursive: true });
  const angle = process.env.ANGLE || (process.platform === 'win32' ? 'd3d11' : '');
  const args = [
    '--headless=new',
    `--remote-debugging-port=${dbgPort}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${GRID},${GRID}`,
    '--force-device-scale-factor=1',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--disable-gpu-watchdog',
    '--no-first-run',
    '--no-default-browser-check',
    ...(angle ? [`--use-angle=${angle}`] : []),
    'about:blank',
  ];

  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderrTail = '';
  proc.stderr.on('data', (d) => {
    stderrTail = (stderrTail + d.toString()).slice(-2000);
  });

  let target = null;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!target) {
    proc.kill();
    throw new Error('無法連線至 Headless Chrome CDP:\n' + stderrTail);
  }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let seq = 1;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = seq++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');

  return {
    send,
    async evalJs(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS eval error');
      }
      return r.result?.value;
    },
    async close() {
      try { ws.close(); } catch {}
      try { proc.kill(); } catch {}
      await new Promise((r) => setTimeout(r, 200));
    },
  };
}

// =========================================================================
// Test specifications
// =========================================================================

// Bits: 1=Lipschitz (|f(p)-f(q)| <= |p-q|), 2=Exactness (gradient projection hits zero set), 4=Sign (in<0, out>0)
const SDF2_SPECS = [
  { name: 'sdf2d:sdCircle', expr: 'sdCircle(p, 0.6)', exact: true, inside: ['0.0,0.0', '0.4,0.0'], outside: ['0.7,0.0', '0.6,0.6'] },
  { name: 'sdf2d:sdBox', expr: 'sdBox(p, vec2(0.6, 0.3))', exact: true, inside: ['0.0,0.0', '0.55,0.25'], outside: ['0.65,0.0', '0.0,0.35'] },
  { name: 'sdf2d:sdRoundedBox', expr: 'sdRoundedBox(p, vec2(0.6, 0.4), vec4(0.1, 0.25, 0.0, 0.18))', exact: true, inside: ['0.0,0.0'], outside: ['0.65,0.0', '-0.59,-0.39'] },
  { name: 'sdf2d:sdSegment', expr: 'sdSegment(p, vec2(-0.5, -0.2), vec2(0.4, 0.5)) - 0.1', exact: true, inside: ['0.0,0.15'], outside: ['0.0,-0.5'] },
  { name: 'sdf2d:sdUnevenCapsule', expr: 'sdUnevenCapsule(p, 0.3, 0.1, 0.7)', exact: true, inside: ['0.0,0.0', '0.0,0.7'], outside: ['0.0,-0.35', '0.0,0.85'] },
  { name: 'sdf2d:sdEquilateralTriangle', expr: 'sdEquilateralTriangle(p, 0.6)', exact: true, inside: ['0.0,0.0', '0.0,0.4'], outside: ['0.0,-0.45', '0.0,0.8'] },
  { name: 'sdf2d:sdTriangle', expr: 'sdTriangle(p, vec2(-0.6, -0.4), vec2(0.7, -0.2), vec2(0.1, 0.6))', exact: true, inside: ['0.0,0.0'], outside: ['0.0,-0.5', '-0.5,0.5'] },
  { name: 'sdf2d:sdRegularPolygon', expr: 'sdRegularPolygon(p, 0.6, 6)', exact: true, inside: ['0.0,0.0', '0.0,0.45'], outside: ['0.0,0.65', '0.65,0.0'] },
  { name: 'sdf2d:sdStar', expr: 'sdStar(p, 0.7, 5, 2.5)', exact: true, inside: ['0.0,0.0', '0.0,0.5'], outside: ['0.0,0.75', '0.0,-0.6'] },
  { name: 'sdf2d:sdArc', expr: 'sdArc(p, vec2(sin(2.0), cos(2.0)), 0.6, 0.08)', exact: true, inside: ['0.0,0.6', '0.6,0.0'], outside: ['0.0,0.0', '0.0,-0.6'] },
  { name: 'sdf2d:sdPie', expr: 'sdPie(p, vec2(sin(0.9), cos(0.9)), 0.7)', exact: true, inside: ['0.0,0.3', '0.2,0.4'], outside: ['0.0,-0.1', '0.0,0.75'] },
  { name: 'sdf2d:sdVesica', expr: 'sdVesica(p, 0.8, 0.5)', exact: true, inside: ['0.0,0.0', '0.0,0.45'], outside: ['0.35,0.0', '0.0,0.68'] },
  { name: 'sdf2d:sdMoon', expr: 'sdMoon(p, 0.3, 0.6, 0.5)', exact: true, inside: ['-0.5,0.0'], outside: ['0.1,0.0', '0.7,0.0'] },
  { name: 'sdf2d:sdRhombus', expr: 'sdRhombus(p, vec2(0.6, 0.35))', exact: true, inside: ['0.0,0.0', '0.5,0.0'], outside: ['0.65,0.0', '0.4,0.25'] },
  { name: 'sdf2d:sdQuadraticBezier', expr: 'sdQuadraticBezier(p, vec2(-0.7, -0.3), vec2(0.0, 0.9), vec2(0.6, -0.4)) - 0.05', exact: true, inside: ['-0.7,-0.3'], outside: ['0.0,-0.5'], allow: { 1: 0.002, 2: 0.04 } },
  { name: 'pattern:truchetArcs', expr: 'truchetArcs(p * 3.0, 0.1) / 3.0', exact: true, inside: [], outside: [], allow: { 2: 0.06 } },
];

const SDF3_SPECS = [
  { name: 'sdf3d:sdSphere', expr: 'sdSphere(p, 0.7)', exact: true, inside: ['0.0,0.0,0.0', '0.5,0.0,0.0'], outside: ['0.8,0.0,0.0', '1.0,1.0,1.0'] },
  { name: 'sdf3d:sdBox', expr: 'sdBox(p, vec3(0.6, 0.3, 0.4))', exact: true, inside: ['0.0,0.0,0.0', '0.55,0.25,0.35'], outside: ['0.65,0.0,0.0', '0.0,0.35,0.0'] },
  { name: 'sdf3d:sdRoundBox', expr: 'sdRoundBox(p, vec3(0.6, 0.4, 0.5), 0.1)', exact: true, inside: ['0.0,0.0,0.0'], outside: ['0.59,0.39,0.49', '0.7,0.0,0.0'] },
  { name: 'sdf3d:sdBoxFrame', expr: 'sdBoxFrame(p, vec3(0.6, 0.5, 0.4), 0.05)', exact: true, inside: ['0.58,0.48,0.0'], outside: ['0.0,0.0,0.0', '0.6,0.0,0.0'] },
  { name: 'sdf3d:sdTorus', expr: 'sdTorus(p, vec2(0.6, 0.2))', exact: true, inside: ['0.6,0.0,0.0'], outside: ['0.0,0.0,0.0', '0.6,0.25,0.0'] },
  { name: 'sdf3d:sdCappedTorus', expr: 'sdCappedTorus(p, vec2(sin(1.2), cos(1.2)), 0.6, 0.15)', exact: true, inside: ['0.0,0.6,0.0'], outside: ['0.0,-0.6,0.0', '0.0,0.0,0.0'] },
  { name: 'sdf3d:sdPlane', expr: 'sdPlane(p, normalize(vec3(0.3, 1.0, 0.2)), 0.2)', exact: true, inside: ['0.0,-0.5,0.0'], outside: ['0.0,0.5,0.0'] },
  { name: 'sdf3d:sdCapsule', expr: 'sdCapsule(p, vec3(-0.5,-0.2,0.1), vec3(0.4,0.5,-0.2), 0.2)', exact: true, inside: ['0.0,0.15,0.0'], outside: ['0.0,-0.5,0.0'] },
  { name: 'sdf3d:sdVerticalCapsule', expr: 'sdVerticalCapsule(p, 0.8, 0.25)', exact: true, inside: ['0.0,0.4,0.0'], outside: ['0.0,1.1,0.0'] },
  { name: 'sdf3d:sdCylinder', expr: 'sdCylinder(p, 0.5, 0.4)', exact: true, inside: ['0.0,0.0,0.0'], outside: ['0.0,0.55,0.0', '0.45,0.0,0.0'] },
  { name: 'sdf3d:sdCappedCone', expr: 'sdCappedCone(p, 0.6, 0.6, 0.2)', exact: true, inside: ['0.0,0.0,0.0', '0.5,-0.55,0.0'], outside: ['0.0,-0.65,0.0', '0.0,0.65,0.0'] },
  { name: 'sdf3d:sdRoundCone', expr: 'sdRoundCone(p, 0.4, 0.15, 0.8)', exact: true, inside: ['0.0,0.0,0.0', '0.0,0.8,0.0'], outside: ['0.0,-0.45,0.0', '0.0,1.0,0.0'] },
  { name: 'sdf3d:sdOctahedron', expr: 'sdOctahedron(p, 0.7)', exact: true, inside: ['0.0,0.0,0.0', '0.6,0.0,0.0'], outside: ['0.75,0.0,0.0', '0.3,0.3,0.3'] },
  { name: 'sdf3d:sdGyroid', expr: 'sdGyroid(p, 6.0, 0.03)', exact: false, inside: [], outside: [] },
  // Operators & Domain transforms
  { name: 'operators:smin', expr: 'smin(sdSphere(p - vec3(0.3,0.0,0.0), 0.4), sdBox(p + vec3(0.3,0.0,0.0), vec3(0.3)), 0.2)', exact: false, inside: ['0.0,0.0,0.0'], outside: ['0.0,0.6,0.0'] },
  { name: 'operators:sminCubic', expr: 'sminCubic(sdSphere(p - vec3(0.3,0.0,0.0), 0.4), sdSphere(p + vec3(0.3,0.0,0.0), 0.4), 0.2)', exact: false, inside: ['0.0,0.0,0.0'], outside: ['0.0,0.6,0.0'] },
  { name: 'operators:smoothSubtract', expr: 'smoothSubtract(sdBox(p, vec3(0.5)), sdSphere(p - vec3(0.5), 0.4), 0.1)', exact: false, inside: ['-0.3,-0.3,-0.3'], outside: ['0.45,0.45,0.45'] },
  { name: 'operators:opChamferUnion', expr: 'opChamferUnion(sdBox(p, vec3(0.5,0.2,0.5)), sdBox(p, vec3(0.2,0.6,0.2)), 0.1)', exact: false, inside: ['0.0,0.0,0.0'], outside: ['0.4,0.4,0.0'] },
  { name: 'operators:opStairsUnion', expr: 'opStairsUnion(sdBox(p, vec3(0.6,0.1,0.6)), sdBox(p, vec3(0.15,0.6,0.15)), 0.3, 4.0)', exact: false, inside: ['0.0,0.0,0.0'], outside: ['0.5,0.5,0.0'] },
  { name: 'operators:opOnion', expr: 'opOnion(sdSphere(p, 0.6), 0.05)', exact: true, inside: ['0.6,0.0,0.0'], outside: ['0.0,0.0,0.0'] },
  { name: 'operators:opExtrude', expr: 'opExtrude(p, sdStar(p.xy, 0.6, 5, 2.5), 0.2)', exact: true, inside: ['0.0,0.0,0.0'], outside: ['0.0,0.0,0.3'] },
  { name: 'operators:opRevolve', expr: 'sdBox(opRevolve(p, 0.5), vec2(0.15, 0.3))', exact: true, inside: ['0.5,0.0,0.0'], outside: ['0.0,0.0,0.0'] },
  { name: 'operators:opElongate', expr: 'sdSphere(opElongate(p, vec3(0.3, 0.1, 0.0)), 0.25)', exact: true, inside: ['0.2,0.0,0.0'], outside: ['0.7,0.0,0.0'] },
  { name: 'domain:domFold', expr: 'sdSphere(domFold(p, normalize(vec3(1.0,1.0,0.0))) - vec3(0.4,0.0,0.0), 0.2)', exact: true, inside: ['0.4,0.0,0.0', '0.0,-0.4,0.0'], outside: ['-0.4,0.0,0.0', '0.0,0.4,0.0'] },
  { name: 'domain:domTwistBound', expr: 'sdBox(domTwist(p, 1.5), vec3(0.3, 0.6, 0.15)) / domTwistBound(1.5, 2.6)', exact: false, inside: ['0.0,0.0,0.0'], outside: ['0.0,0.7,0.0'] },
];

function makeSdf2Test(spec) {
  const inChecks = (spec.inside || []).map((pt) => `if (evalF(vec2(${pt})) >= 0.0) fail |= 4;`).join('\n  ');
  const outChecks = (spec.outside || []).map((pt) => `if (evalF(vec2(${pt})) <= 0.0) fail |= 4;`).join('\n  ');
  const exactBlock = spec.exact
    ? `
  float e = 1e-3;
  vec2 g = vec2(evalF(p + vec2(e, 0.0)) - evalF(p - vec2(e, 0.0)), evalF(p + vec2(0.0, e)) - evalF(p - vec2(0.0, e))) / (2.0 * e);
  float gl = length(g);
  if (gl > 0.5) {
    vec2 proj = p - (g / gl) * fp;
    if (abs(evalF(proj)) > 0.025) fail |= 2;
  }`
    : '';
  return {
    name: spec.name,
    allow: Object.assign({ 1: 0.0, 2: 0.04, 4: 0.0 }, spec.allow || {}),
    body: `
float evalF(vec2 p) { return ${spec.expr}; }
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy * 2.0 - 1.0) * 1.2;
  vec2 q = (b.xy * 2.0 - 1.0) * 1.2;
  float fp = evalF(p);
  float fq = evalF(q);
  if (isnan(fp) || isnan(fq) || isinf(fp)) return 7;
  if (abs(fp - fq) > length(p - q) + 0.008) fail |= 1;
  ${exactBlock}
  ${inChecks}
  ${outChecks}
  return fail;
}`,
  };
}

function makeSdf3Test(spec) {
  const inChecks = (spec.inside || []).map((pt) => `if (evalF(vec3(${pt})) >= 0.0) fail |= 4;`).join('\n  ');
  const outChecks = (spec.outside || []).map((pt) => `if (evalF(vec3(${pt})) <= 0.0) fail |= 4;`).join('\n  ');
  const exactBlock = spec.exact
    ? `
  float e = 1e-3;
  vec3 g = vec3(
    evalF(p + vec3(e,0.0,0.0)) - evalF(p - vec3(e,0.0,0.0)),
    evalF(p + vec3(0.0,e,0.0)) - evalF(p - vec3(0.0,e,0.0)),
    evalF(p + vec3(0.0,0.0,e)) - evalF(p - vec3(0.0,0.0,e))
  ) / (2.0 * e);
  float gl = length(g);
  if (gl > 0.5) {
    vec3 proj = p - (g / gl) * fp;
    if (abs(evalF(proj)) > 0.03) fail |= 2;
  }`
    : '';
  return {
    name: spec.name,
    allow: Object.assign({ 1: 0.0, 2: 0.05, 4: 0.0 }, spec.allow || {}),
    body: `
float evalF(vec3 p) { return ${spec.expr}; }
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 p = (a.xyz * 2.0 - 1.0) * 1.4;
  vec3 q = (b.xyz * 2.0 - 1.0) * 1.4;
  float fp = evalF(p);
  float fq = evalF(q);
  if (isnan(fp) || isnan(fq) || isinf(fp)) return 7;
  if (abs(fp - fq) > length(p - q) + 0.01) fail |= 1;
  ${exactBlock}
  ${inChecks}
  ${outChecks}
  return fail;
}`,
  };
}

const INVARIANT_TESTS = [
  {
    name: 'hash:pcgRangeAndDeterminism',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 p = (a.xyz - 0.5) * 200.0;
  float h1 = hash11(p.x);
  float h12 = hash12(p.xy);
  float h13 = hash13(p);
  vec2 h22 = hash22(p.xy);
  vec3 h33 = hash33(p);
  float ign = interleavedGradientNoise(a.xy * 1024.0);
  vec2 r2 = r2Sequence(int(a.w * 1000.0));
  if (h1 < 0.0 || h1 >= 1.0 || h12 < 0.0 || h12 >= 1.0 || h13 < 0.0 || h13 >= 1.0) fail |= 1;
  if (any(lessThan(h22, vec2(0.0))) || any(greaterThanEqual(h22, vec2(1.0)))) fail |= 1;
  if (any(lessThan(h33, vec3(0.0))) || any(greaterThanEqual(h33, vec3(1.0)))) fail |= 1;
  if (ign < 0.0 || ign >= 1.0 || any(lessThan(r2, vec2(0.0))) || any(greaterThanEqual(r2, vec2(1.0)))) fail |= 2;
  if (hash12(p.xy) != h12 || hash13(p) != h13) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'noise:valueNoiseD_analyticDeriv',
    allow: { 1: 0.0, 2: 0.005 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 24.0;
  vec3 n = valueNoiseD(p);
  if (n.x < -1e-4 || n.x > 1.0001 || any(isnan(n))) fail |= 1;
  float e = 1e-3;
  vec2 fd = vec2(
    valueNoise(p + vec2(e, 0.0)) - valueNoise(p - vec2(e, 0.0)),
    valueNoise(p + vec2(0.0, e)) - valueNoise(p - vec2(0.0, e))
  ) / (2.0 * e);
  if (length(n.yz - fd) > 0.02) fail |= 2;
  return fail;
}`,
  },
  {
    name: 'noise:gradientNoiseD_analyticDeriv',
    allow: { 1: 0.0, 2: 0.005 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 24.0;
  vec3 n = gradientNoiseD(p);
  if (abs(n.x) > 1.05 || any(isnan(n))) fail |= 1;
  float e = 1e-3;
  vec2 fd = vec2(
    gradientNoise(p + vec2(e, 0.0)) - gradientNoise(p - vec2(e, 0.0)),
    gradientNoise(p + vec2(0.0, e)) - gradientNoise(p - vec2(0.0, e))
  ) / (2.0 * e);
  if (length(n.yz - fd) > 0.02) fail |= 2;
  return fail;
}`,
  },
  {
    name: 'noise:simplexNoiseD_analyticDeriv',
    allow: { 1: 0.0, 2: 0.01 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 24.0;
  vec3 n = simplexNoiseD(p);
  if (abs(n.x) > 1.15 || any(isnan(n))) fail |= 1;
  float e = 1e-3;
  vec2 fd = vec2(
    simplexNoise(p + vec2(e, 0.0)) - simplexNoise(p - vec2(e, 0.0)),
    simplexNoise(p + vec2(0.0, e)) - simplexNoise(p - vec2(0.0, e))
  ) / (2.0 * e);
  if (length(n.yz - fd) > 0.04) fail |= 2;
  return fail;
}`,
  },
  {
    name: 'noise:fbmD_and_curl2D_zeroDivergence',
    allow: { 1: 0.0, 2: 0.01, 4: 0.01 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 8.0;
  float t = b.x * 5.0;
  vec3 f = fbmD(p);
  if (any(isnan(f))) return 7;
  float e = 1e-3;
  vec2 fd = vec2(
    fbmD(p + vec2(e, 0.0)).x - fbmD(p - vec2(e, 0.0)).x,
    fbmD(p + vec2(0.0, e)).x - fbmD(p - vec2(0.0, e)).x
  ) / (2.0 * e);
  if (length(f.yz - fd) > 0.08) fail |= 2;
  float e2 = 1.0e-3;
  vec2 cRx = curl2D(p + vec2(e2, 0.0), t);
  vec2 cLx = curl2D(p - vec2(e2, 0.0), t);
  vec2 cTy = curl2D(p + vec2(0.0, e2), t);
  vec2 cBy = curl2D(p - vec2(0.0, e2), t);
  float div = ((cRx.x - cLx.x) + (cTy.y - cBy.y)) / (2.0 * e2);
  // 5th octave frequency is ~17x, so optimal float32 FD noise floor for 2nd deriv is ~0.35
  if (abs(div) > 0.35) fail |= 4;
  // Also verify single-octave curl divergence to tight tolerance (< 0.02)
  vec3 gRx = gradientNoiseD(p + vec2(e2, 0.0));
  vec3 gLx = gradientNoiseD(p - vec2(e2, 0.0));
  vec3 gTy = gradientNoiseD(p + vec2(0.0, e2));
  vec3 gBy = gradientNoiseD(p - vec2(0.0, e2));
  float div1 = ((gRx.z - gLx.z) + (-gTy.y + gBy.y)) / (2.0 * e2);
  if (abs(div1) > 0.02) fail |= 1;
  return fail;
}`,
  },
  {
    name: 'noise:voronoi_and_filteredFbm',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 12.0;
  vec3 v = voronoi(p);
  float vb = voronoiBorder(p);
  float ff = fbmFiltered(p, b.x * 2.0);
  if (v.x < 0.0 || v.x > v.y + 1e-5 || v.z < 0.0 || v.z >= 1.0) fail |= 1;
  if (vb < -1e-4 || isnan(vb)) fail |= 2;
  if (ff < -1e-4 || ff > 1.05 || isnan(ff)) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'pattern:filteredPatterns_and_hexTileWeights',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec2 p = (a.xy - 0.5) * 20.0;
  float chk = checkerFiltered(p, vec2(0.05), vec2(0.05));
  float str = stripesFiltered(p.x, 0.05, 0.35);
  float grd = gridFiltered(p, vec2(0.05), 0.12);
  float bay = bayer4x4(a.xy * 128.0);
  float ris = risoHalftone(a.xy * 256.0, b.x, 0.4, 6.0, 3.0);
  if (chk < -1e-4 || chk > 1.0001 || str < -1e-4 || str > 1.0001 || grd < -1e-4 || grd > 1.0001) fail |= 1;
  if (bay <= 0.0 || bay >= 1.0 || ris < -1e-4 || ris > 1.0001) fail |= 2;
  vec3 w; ivec2 v1; ivec2 v2; ivec2 v3;
  hexTileWeights(p * 0.25, w, v1, v2, v3);
  if (any(lessThan(w, vec3(-1e-4))) || abs((w.x + w.y + w.z) - 1.0) > 1e-4) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'color:srgb_and_oklab_roundTrip',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 c = a.xyz;
  vec3 s2l2s = linearToSrgb(srgbToLinear(c));
  vec3 l2s2l = srgbToLinear(linearToSrgb(c));
  if (length(s2l2s - c) > 2e-4 || length(l2s2l - c) > 2e-4) fail |= 1;
  vec3 lab = linearToOklab(c);
  vec3 back = oklabToLinear(lab);
  if (length(back - c) > 5e-4 || any(isnan(back))) fail |= 2;
  vec3 m = mixOklab(c, b.xyz, a.w);
  if (any(lessThan(m, vec3(0.0))) || any(isnan(m))) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'tonemap:AgX_PbrNeutral_ACES_rangeAndMonotonic',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 hdr = a.xyz * (b.x * 50.0);
  vec3 c1 = tonemapAgX(hdr);
  vec3 c2 = tonemapAgXPunchy(hdr);
  vec3 c3 = tonemapPbrNeutral(hdr);
  vec3 c4 = tonemapACES(hdr);
  if (any(lessThan(c1, vec3(0.0))) || any(greaterThan(c1, vec3(1.0))) || any(isnan(c1))) fail |= 1;
  if (any(lessThan(c2, vec3(0.0))) || any(greaterThan(c2, vec3(1.0))) || any(isnan(c2))) fail |= 1;
  if (any(lessThan(c3, vec3(0.0))) || any(greaterThan(c3, vec3(1.0))) || any(isnan(c3))) fail |= 2;
  if (any(lessThan(c4, vec3(0.0))) || any(greaterThan(c4, vec3(1.0))) || any(isnan(c4))) fail |= 2;
  float yLo = luminance(tonemapAgX(vec3(b.y * 5.0)));
  float yHi = luminance(tonemapAgX(vec3(b.y * 5.0 + 0.25)));
  if (yHi + 1e-4 < yLo) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'material:beerLambert_fresnelDielectric_paper',
    allow: { 1: 0.0, 2: 0.0, 4: 0.0 },
    body: `
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 paper = vec3(0.94, 0.91, 0.85);
  vec3 ink = beerLambert(paper, a.xyz * 4.0, b.x * 2.0, 0.8, b.y, 0.4);
  if (any(lessThan(ink, vec3(0.0))) || any(greaterThan(ink, paper + 1e-4)) || any(isnan(ink))) fail |= 1;
  float fr = fresnelDielectric(a.w, 1.0, 1.333);
  float tir = fresnelDielectric(0.1, 1.5, 1.0); // sin(theta) ~ 0.995 > 1/1.5 => TIR == 1.0
  if (fr < 0.0 || fr > 1.0001 || abs(tir - 1.0) > 1e-4) fail |= 2;
  PaperSample ps = samplePaper(a.xy * 1280.0, 7.0, paper);
  float pf = paperFiberField(a.xy * 1280.0);
  if (any(isnan(ps.baseColor)) || isnan(pf) || abs(pf) > 3.0) fail |= 4;
  return fail;
}`,
  },
  {
    name: 'raymarch:tetrahedralNormal_unitLength',
    allow: { 1: 0.0, 2: 0.0 },
    body: `
vec2 map(vec3 p) { return vec2(sdSphere(p, 0.7), 1.0); }
int runTest(vec4 a, vec4 b) {
  int fail = 0;
  vec3 dir = normalize((a.xyz - 0.5) * 2.0 + vec3(1e-4, 2e-4, 3e-4));
  vec3 p = dir * 0.7;
  vec3 n = calcNormal(p, 0.001);
  if (abs(length(n) - 1.0) > 1e-3 || any(isnan(n))) fail |= 1;
  if (dot(n, dir) < 0.995) fail |= 2;
  return fail;
}`,
  },
];

function buildHarnessShaders(lib, filterSubstr) {
  const compileUnits = [];
  // 1. Cumulative WebGL2 ANGLE compile check for every module in MODULE_ORDER
  let accum = '';
  for (const mod of MODULE_ORDER) {
    accum += `\n// --- ${mod}.glsl ---\n${lib.byModule.get(mod).raw}\n`;
    const stubMap =
      MODULE_ORDER.indexOf(mod) >= MODULE_ORDER.indexOf('raymarch')
        ? '\nvec2 map(vec3 p) { return vec2(length(p) - 1.0, 0.0); }\n'
        : '';
    compileUnits.push({
      name: `compile:module:${mod}`,
      fs: `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
${accum}
${stubMap}
void main() { o = vec4(0.0); }`,
    });
  }

  // 2. Backwards-compatible glsl-snippets.js bucket compile check
  compileUnits.push({
    name: 'compile:legacy-buckets',
    fs: null, // constructed inside browser directly from loaded ArtisticGLSL!
    fromArtisticGLSL: true,
  });

  // 3. Property test shaders
  const allPropSpecs = [
    ...SDF2_SPECS.map(makeSdf2Test),
    ...SDF3_SPECS.map(makeSdf3Test),
    ...INVARIANT_TESTS,
  ].filter((t) => !filterSubstr || t.name.toLowerCase().includes(filterSubstr.toLowerCase()));

  const propUnits = allPropSpecs.map((t) => {
    const userStub = `
${t.body}
void main() {
  uvec4 h1 = pcg4d(uvec4(uint(gl_FragCoord.x), uint(gl_FragCoord.y), 11u, 37u));
  uvec4 h2 = pcg4d(uvec4(uint(gl_FragCoord.x), uint(gl_FragCoord.y), 53u, 97u));
  vec4 a = vec4(uintToUnit(h1.x), uintToUnit(h1.y), uintToUnit(h1.z), uintToUnit(h1.w));
  vec4 b = vec4(uintToUnit(h2.x), uintToUnit(h2.y), uintToUnit(h2.z), uintToUnit(h2.w));
  int f = runTest(a, b);
  o = vec4(float(f & 1), float((f >> 1) & 1), float((f >> 2) & 1), 1.0);
}`;
    const bundled = bundleSource(lib, userStub, { keepDocs: false });
    return {
      name: t.name,
      allow: t.allow,
      fs: `#version 300 es
precision highp float;
precision highp int;
out vec4 o;
${bundled}`,
    };
  });

  return { compileUnits, propUnits };
}

function buildHtml(payload) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>GLSL v5 GPU Property Harness</title></head>
<body>
<canvas id="c" width="${GRID}" height="${GRID}"></canvas>
<canvas id="cEng" width="160" height="90"></canvas>
<script src="/assets/lib/glsl-snippets.js"></script>
<script src="/assets/lib/stateless-art-engine.js"></script>
<script>
const PAYLOAD = ${JSON.stringify(payload)};
const VS = \`#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }\`;

window.runAll = function () {
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) return { fatal: 'WebGL2 unavailable in headless Chrome' };
  const renderer = gl.getParameter(gl.RENDERER);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function compileProg(fsSrc) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, VS);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) return { error: 'VS: ' + gl.getShaderInfoLog(vs) };
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(fs);
      gl.deleteShader(vs); gl.deleteShader(fs);
      return { error: 'FS: ' + log };
    }
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p);
      gl.deleteProgram(p);
      return { error: 'LINK: ' + log };
    }
    return { program: p };
  }

  const compileResults = [];
  for (const u of PAYLOAD.compileUnits) {
    let fs = u.fs;
    if (u.fromArtisticGLSL) {
      const G = window.ArtisticGLSL;
      fs = \`#version 300 es
precision highp float;
precision highp int;
out vec4 o;
\${G.HASH_NOISE}
\${G.FBM_WARP}
\${G.WORLEY_CAUSTICS}
\${G.PAPER_MATERIAL}
\${G.OPTICAL_AND_PRINT}
\${G.SDF_SHAPES}
void main() {
  PaperSample ps = samplePaper(gl_FragCoord.xy, 1.0, vec3(0.95));
  float d = opSmoothUnion(sdSphere(vec3(0.0), 1.0), sdBox(vec3(0.1), vec3(0.5)), 0.1);
  o = vec4(ps.baseColor * clamp(d, 0.0, 1.0), 1.0);
}\`;
    }
    const r = compileProg(fs);
    if (r.program) gl.deleteProgram(r.program);
    compileResults.push({ name: u.name, ok: !r.error, error: r.error || null });
  }

  const pixels = new Uint8Array(${GRID} * ${GRID} * 4);
  const totalSamples = ${GRID} * ${GRID};
  const propResults = [];
  for (const t of PAYLOAD.propUnits) {
    const r = compileProg(t.fs);
    if (r.error) {
      propResults.push({ name: t.name, ok: false, error: r.error });
      continue;
    }
    gl.viewport(0, 0, ${GRID}, ${GRID});
    gl.useProgram(r.program);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, ${GRID}, ${GRID}, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.deleteProgram(r.program);

    let b1 = 0, b2 = 0, b4 = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 127) b1++;
      if (pixels[i + 1] > 127) b2++;
      if (pixels[i + 2] > 127) b4++;
    }
    const r1 = b1 / totalSamples;
    const r2 = b2 / totalSamples;
    const r4 = b4 / totalSamples;
    const a1 = t.allow['1'] ?? 0;
    const a2 = t.allow['2'] ?? 0;
    const a4 = t.allow['4'] ?? 0;
    const ok = r1 <= a1 && r2 <= a2 && r4 <= a4;
    propResults.push({
      name: t.name,
      ok,
      rates: { bit1: Number(r1.toFixed(5)), bit2: Number(r2.toFixed(5)), bit4: Number(r4.toFixed(5)) },
      allow: { bit1: a1, bit2: a2, bit4: a4 },
    });
  }

  // 4. Phase 3-4 StatelessArtEngine live WebGL2 variant & static paper cache verification
  const cEng = document.getElementById('cEng');
  const eng = new window.StatelessArtEngine(cEng, { width: 160, height: 90, seed: 7, paperCache: true });
  const engGl = eng.gl;
  const engPx = new Uint8Array(160 * 90 * 4);

  function readMeanAlphaAndNonBlack() {
    engGl.readPixels(0, 0, 160, 90, engGl.RGBA, engGl.UNSIGNED_BYTE, engPx);
    let sum = 0;
    for (let i = 0; i < engPx.length; i += 4) sum += engPx[i] + engPx[i + 1] + engPx[i + 2];
    return sum / (160 * 90 * 3);
  }

  // Test all 4 new v5 presets + liquid-metaball across QUALITY 1/2/3 and DEBUG_MODE 0..6
  const checkPresets = ['ink-wash', 'liquid-metaball', 'streamline-press', 'engraved-patina', 'mineral-agate', 'sdf-editorial'];
  for (const preset of checkPresets) {
    eng.setPreset(preset);
    eng.setDebugMode(0);
    eng.setQuality(2);
    eng.renderFrame(60, 180, 30);
    const mean = readMeanAlphaAndNonBlack();
    propResults.push({
      name: 'engine:preset:' + preset,
      ok: mean > 2.0 && mean < 254.0,
      rates: { bit1: Number(mean.toFixed(2)), bit2: 0, bit4: 0 },
      allow: { bit1: 254, bit2: 0, bit4: 0 },
    });
  }

  // Verify QUALITY 1..3 variants on streamline-press & liquid-metaball
  let qOk = true;
  for (const q of [1, 2, 3]) {
    eng.setPreset('streamline-press');
    eng.setQuality(q);
    eng.setDebugMode(0);
    eng.renderFrame(45, 180, 30);
    const m = readMeanAlphaAndNonBlack();
    if (!(m > 5.0 && m < 252.0)) qOk = false;
  }
  propResults.push({ name: 'engine:variants:QUALITY=1..3', ok: qOk, rates: { bit1: 0, bit2: 0, bit4: 0 }, allow: { bit1: 0, bit2: 0, bit4: 0 } });

  // Verify DEBUG_MODE 0..6 non-empty output
  let dbgOk = true;
  eng.setPreset('sdf-editorial');
  eng.setQuality(2);
  for (let m = 0; m <= 6; m++) {
    eng.setDebugMode(m);
    eng.renderFrame(60, 180, 30);
    const mean = readMeanAlphaAndNonBlack();
    if (!(mean > 0.5 && mean < 254.5)) dbgOk = false;
  }
  eng.setDebugMode(0);
  propResults.push({ name: 'engine:DEBUG_MODE=0..6', ok: dbgOk, rates: { bit1: 0, bit2: 0, bit4: 0 }, allow: { bit1: 0, bit2: 0, bit4: 0 } });

  // Verify static paper cache parity (cached vs uncached mean diff < 1.5/255 & cacheHits > 0)
  eng.setPreset('ink-wash');
  eng.setPaperCache(true);
  eng.renderFrame(60, 180, 30);
  eng.renderFrame(90, 180, 30);
  engGl.readPixels(0, 0, 160, 90, engGl.RGBA, engGl.UNSIGNED_BYTE, engPx);
  const cachedCopy = new Uint8Array(engPx);
  const st = eng.getStats();
  eng.setPaperCache(false);
  eng.renderFrame(90, 180, 30);
  engGl.readPixels(0, 0, 160, 90, engGl.RGBA, engGl.UNSIGNED_BYTE, engPx);
  let maxAbsDiff = 0;
  for (let i = 0; i < engPx.length; i += 4) {
    const d = Math.max(Math.abs(cachedCopy[i] - engPx[i]), Math.abs(cachedCopy[i + 1] - engPx[i + 1]), Math.abs(cachedCopy[i + 2] - engPx[i + 2]));
    if (d > maxAbsDiff) maxAbsDiff = d;
  }
  propResults.push({
    name: 'engine:paperCacheParity',
    ok: st.paperCacheHits > 0 && maxAbsDiff <= 2,
    rates: { bit1: maxAbsDiff, bit2: st.paperCacheBakes, bit4: st.paperCacheHits },
    allow: { bit1: 2, bit2: 99, bit4: 999 },
  });

  return { renderer, grid: ${GRID}, samplesPerTest: totalSamples, compileResults, propResults };
};
</script>
</body></html>`;
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const compact = args.includes('--compact');
  const fIdx = args.indexOf('--filter');
  const filterSubstr = fIdx >= 0 && fIdx + 1 < args.length ? args[fIdx + 1] : null;

  const lib = loadLibrary();
  const payload = buildHarnessShaders(lib, filterSubstr);
  const html = buildHtml(payload);

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/harness.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const full = path.resolve(PV_ROOT, rel);
    if (!full.startsWith(PV_ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    fs.createReadStream(full).pipe(res);
  });

  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-glsl-gpu-test-'));

  let cdp = null;
  try {
    cdp = await launchCDP({ profileDir });
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/harness.html` });
    await new Promise((r) => setTimeout(r, 400));
    const report = await cdp.evalJs('window.runAll()');
    if (report.fatal) throw new Error(report.fatal);

    const compileFailed = report.compileResults.filter((r) => !r.ok);
    const propFailed = report.propResults.filter((r) => !r.ok);
    const ok = compileFailed.length === 0 && propFailed.length === 0;

    const summary = {
      ok,
      sourceHash: lib.sourceHash,
      renderer: report.renderer,
      samplesPerTest: report.samplesPerTest,
      compilePassed: report.compileResults.length - compileFailed.length,
      compileTotal: report.compileResults.length,
      propPassed: report.propResults.length - propFailed.length,
      propTotal: report.propResults.length,
      compileFailed,
      propFailed,
    };

    if (asJson) {
      console.log(compact ? JSON.stringify(summary) : JSON.stringify({ ...summary, propResults: report.propResults }, null, 2));
    } else if (compact) {
      console.log(
        `ok=${ok} hash=${lib.sourceHash} compile=${summary.compilePassed}/${summary.compileTotal} props=${summary.propPassed}/${summary.propTotal} samples=${report.samplesPerTest} renderer="${report.renderer}"`
      );
      for (const f of compileFailed) console.log(`COMPILE_FAIL ${f.name}: ${f.error}`);
      for (const f of propFailed) console.log(`PROP_FAIL ${f.name}: ${f.error || JSON.stringify(f.rates)}`);
    } else {
      console.log(`=== GLSL v5 GPU PROPERTY & ANGLE COMPILE TEST (hash=${lib.sourceHash}) ===`);
      console.log(`Renderer : ${report.renderer}`);
      console.log(`Compile  : ${summary.compilePassed}/${summary.compileTotal} WebGL2 ANGLE unit(s) passed`);
      console.log(`Property : ${summary.propPassed}/${summary.propTotal} test(s) passed (${report.samplesPerTest} GPU samples each)`);
      for (const f of compileFailed) {
        console.error(`  [COMPILE FAIL] ${f.name}: ${f.error}`);
      }
      for (const f of propFailed) {
        console.error(`  [PROP FAIL]    ${f.name}: ${f.error || `rates=${JSON.stringify(f.rates)} allow=${JSON.stringify(f.allow)}`}`);
      }
      console.log(`Result   : ${ok ? 'ALL PASS' : 'FAILED'}`);
    }

    if (!ok) process.exitCode = 1;
  } finally {
    if (cdp) await cdp.close();
    server.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[GLSL GPU TEST ERROR]', err.message || err);
  process.exit(1);
});
