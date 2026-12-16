#!/usr/bin/env node
/**
 * glsl_tools.mjs (v5)
 * Zero-dependency Node.js CLI & library for programmatic-video-studio's modular GLSL ES 3.00 library.
 *
 * Commands:
 *   search <term...> [--compact] [--json]        Find GLSL building blocks by name, summary, or @use tags
 *   bundle <shader.glsl> [--out <file>]          Inline transitive library dependencies in DAG order
 *   check [shader.glsl...] [--json] [--compact]  Lint shaders, library DAG, doc/code drift, and glslang compile
 *   build-lib [--check]                          Rebuild assets/lib/glsl-snippets.js & references/glsl-library-index.md
 *
 * Architecture inspired by gokayfem/shader-skills (MIT License), adapted for Node.js 22/24 + WebGL2 CDP pipeline.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PV_ROOT = path.resolve(__dirname, '..');
export const LIB_JS_DIR = path.join(PV_ROOT, 'assets', 'lib');
export const GLSL_DIR = path.join(LIB_JS_DIR, 'glsl');
export const REF_DIR = path.join(PV_ROOT, 'references');
export const SNIPPETS_JS_PATH = path.join(LIB_JS_DIR, 'glsl-snippets.js');
export const INDEX_MD_PATH = path.join(REF_DIR, 'glsl-library-index.md');

// Strict topological DAG order: a module may only depend on itself or earlier modules.
export const MODULE_ORDER = [
  'common',
  'hash',
  'noise',
  'pattern',
  'sdf2d',
  'sdf3d',
  'operators',
  'domain',
  'raymarch',
  'material',
  'color',
  'tonemap',
  'debug',
];

const QUALIFIERS = new Set(['in', 'out', 'inout', 'const', 'highp', 'mediump', 'lowp', 'flat', 'smooth']);
const GLSL_KEYWORDS = new Set([
  'float', 'int', 'uint', 'bool', 'void', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
  'uvec2', 'uvec3', 'uvec4', 'bvec2', 'bvec3', 'bvec4', 'mat2', 'mat3', 'mat4',
  'if', 'else', 'for', 'while', 'return', 'break', 'continue', 'struct', 'const',
  'in', 'out', 'inout', 'true', 'false', 'layout', 'uniform', 'precision', 'highp', 'mediump', 'lowp',
]);

const FN_RE = /^\s*((?:(?:highp|mediump|lowp)\s+)?\w+)\s+(\w+)\s*\(([^)]*)\)\s*(\{|;)/s;
const STRUCT_RE = /^\s*struct\s+(\w+)/;
const CONST_RE = /^\s*const\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+(\w+)\s*=/;
const DEFINE_RE = /^#\s*define\s+(\w+)/;
const IDENT_RE = /\b[A-Za-z_]\w*\b/g;

export function stripComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');
}

export function normalizeGlsl(code) {
  return stripComments(code).replace(/\s+/g, '');
}

/**
 * Parse `// @variant KEY=VAL` or `* @variant KEY=VAL` annotations from shader or engine source.
 */
export function extractVariants(src) {
  const out = [];
  const re = /(?:\/\/|\*)\s*@variant\s+([A-Z_][A-Z0-9_]*)\s*=\s*(-?\d+)/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out.push({ key: m[1], value: Number(m[2]) });
  }
  return out;
}

function paramTypes(params) {
  const out = [];
  for (const raw of params.split(',')) {
    const toks = raw.trim().split(/\s+/).filter((t) => t && !QUALIFIERS.has(t));
    if (toks.length === 0 || (toks.length === 1 && toks[0] === 'void')) continue;
    out.push(toks.length === 1 ? toks[0] : toks[toks.length - 2]);
  }
  return out;
}

/**
 * Parse top-level GLSL items (functions, prototypes, structs, consts, defines)
 * attaching contiguous `///` doc comment blocks to the following item.
 */
export function parseGlsl(src, moduleName = '') {
  const items = [];
  let doc = [];
  let i = 0;
  const n = src.length;

  const skipWs = () => {
    while (i < n && /[ \t\r\n]/.test(src[i])) i++;
  };

  while (i < n) {
    skipWs();
    if (i >= n) break;

    if (src.startsWith('///', i)) {
      const end = src.indexOf('\n', i);
      const lineEnd = end === -1 ? n : end;
      doc.push(src.slice(i + 3, lineEnd).trim());
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (src.startsWith('//', i)) {
      const end = src.indexOf('\n', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }

    const start = i;
    if (src[i] === '#') {
      let end = src.indexOf('\n', i);
      while (end !== -1 && src[end - 1] === '\\') {
        end = src.indexOf('\n', end + 1);
      }
      const lineEnd = end === -1 ? n : end;
      const text = src.slice(start, lineEnd).trim();
      const dm = text.match(DEFINE_RE);
      items.push({
        kind: dm ? 'define' : 'directive',
        name: dm ? dm[1] : '',
        text,
        doc,
        signature: '',
        key: dm ? `define:${dm[1]}` : '',
        module: moduleName,
        deps: new Set(),
      });
      doc = [];
      i = end === -1 ? n : end + 1;
      continue;
    }

    // Read until balanced closing brace or semicolon at depth 0
    let depth = 0;
    let sawBrace = false;
    while (i < n) {
      if (src.startsWith('//', i)) {
        const end = src.indexOf('\n', i);
        i = end === -1 ? n : end + 1;
        continue;
      }
      if (src.startsWith('/*', i)) {
        const end = src.indexOf('*/', i + 2);
        i = end === -1 ? n : end + 2;
        continue;
      }
      const ch = src[i];
      if (ch === '{') {
        depth++;
        sawBrace = true;
      } else if (ch === '}') {
        depth--;
        if (depth === 0 && sawBrace) {
          i++;
          // struct definitions end with `;`
          let j = i;
          while (j < n && /[ \t\r\n]/.test(src[j])) j++;
          if (j < n && src[j] === ';') i = j + 1;
          break;
        }
      } else if (ch === ';' && depth === 0) {
        i++;
        break;
      }
      i++;
    }

    const text = src.slice(start, i).trim();
    if (!text) {
      doc = [];
      continue;
    }

    let kind = 'other';
    let name = '';
    let signature = '';
    let key = '';

    const sm = text.match(STRUCT_RE);
    const cm = text.match(CONST_RE);
    const fm = text.match(FN_RE);

    if (sm) {
      kind = 'struct';
      name = sm[1];
      signature = `struct ${name}`;
      key = `struct:${name}`;
    } else if (cm) {
      kind = 'const';
      name = cm[1];
      signature = text.split('=')[0].trim();
      key = `const:${name}`;
    } else if (fm) {
      const [, ret, fnName, params, term] = fm;
      kind = term === '{' ? 'fn' : 'proto';
      name = fnName;
      const cleanParams = params.replace(/\s+/g, ' ').trim();
      signature = `${ret.replace(/\s+/g, ' ')} ${fnName}(${cleanParams})`;
      key = `${fnName}(${paramTypes(cleanParams).join(',')})`;
    }

    const tags = {};
    const summaryLines = [];
    for (const line of doc) {
      if (line.startsWith('@')) {
        const sp = line.indexOf(' ');
        if (sp === -1) tags[line.slice(1)] = '';
        else tags[line.slice(1, sp)] = line.slice(sp + 1).trim();
      } else if (line) {
        summaryLines.push(line);
      }
    }

    items.push({
      kind,
      name,
      text,
      doc,
      tags,
      summary: summaryLines.join(' ').trim(),
      signature,
      key,
      module: moduleName,
      deps: new Set(),
    });
    doc = [];
  }

  return items;
}

export function computeLibraryHash() {
  const h = crypto.createHash('sha256');
  for (const mod of MODULE_ORDER) {
    const fp = path.join(GLSL_DIR, `${mod}.glsl`);
    if (!fs.existsSync(fp)) continue;
    h.update(`-- ${mod}.glsl --\n`);
    h.update(fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n'));
    h.update('\n');
  }
  return h.digest('hex').slice(0, 16);
}

export function loadLibrary() {
  const items = [];
  const byName = new Map();
  const byModule = new Map();

  for (const mod of MODULE_ORDER) {
    const fp = path.join(GLSL_DIR, `${mod}.glsl`);
    if (!fs.existsSync(fp)) {
      throw new Error(`Missing GLSL module: ${fp}`);
    }
    const raw = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n');
    const modItems = parseGlsl(raw, mod);
    byModule.set(mod, { raw, items: modItems });
    for (const it of modItems) {
      items.push(it);
      if (it.name && it.kind !== 'proto') {
        if (!byName.has(it.name)) byName.set(it.name, []);
        byName.get(it.name).push(it);
      }
    }
  }

  // Resolve intra-library symbol dependencies
  for (const it of items) {
    const stripped = stripComments(it.text);
    const idents = stripped.match(IDENT_RE) || [];
    for (const id of idents) {
      if (id === it.name || GLSL_KEYWORDS.has(id)) continue;
      if (byName.has(id)) it.deps.add(id);
    }
  }

  return {
    items,
    byName,
    byModule,
    sourceHash: computeLibraryHash(),
  };
}

/**
 * Transitively collect library items needed by userSrc and emit them in declaration order.
 */
export function bundleSource(lib, userSrc, { keepDocs = false } = {}) {
  const userItems = parseGlsl(userSrc, '<user>');
  const userDefined = new Set(userItems.filter((it) => it.name && it.kind !== 'proto').map((it) => it.name));

  const neededNames = new Set();
  const queue = [];

  const idents = stripComments(userSrc).match(IDENT_RE) || [];
  for (const id of idents) {
    if (userDefined.has(id) || GLSL_KEYWORDS.has(id)) continue;
    if (lib.byName.has(id) && !neededNames.has(id)) {
      neededNames.add(id);
      queue.push(id);
    }
  }

  while (queue.length > 0) {
    const name = queue.shift();
    for (const it of lib.byName.get(name) || []) {
      for (const dep of it.deps) {
        if (userDefined.has(dep)) continue;
        if (!neededNames.has(dep)) {
          neededNames.add(dep);
          queue.push(dep);
        }
      }
    }
  }

  const neededModules = new Set();
  for (const it of lib.items) {
    if (it.name && it.kind !== 'proto' && neededNames.has(it.name)) {
      neededModules.add(it.module);
    }
  }

  const emitted = [];
  let lastMod = '';
  for (const it of lib.items) {
    if (!it.name) continue;
    const isNeededProto = it.kind === 'proto' && neededModules.has(it.module);
    const isNeededItem = it.kind !== 'proto' && neededNames.has(it.name);
    if (!isNeededProto && !isNeededItem) continue;
    if (it.module !== lastMod) {
      emitted.push(`// --- ${it.module}.glsl ---`);
      lastMod = it.module;
    }
    if (keepDocs && it.doc && it.doc.length > 0) {
      emitted.push(it.doc.map((l) => `/// ${l}`).join('\n'));
    }
    emitted.push(it.text);
  }

  const libBlock = emitted.length > 0
    ? `// === programmatic-video-studio GLSL v5 bundle (${neededNames.size} symbol(s), hash ${lib.sourceHash}) ===\n${emitted.join('\n\n')}\n// === end bundle ===\n`
    : '';

  if (!libBlock) return userSrc;

  // If userSrc starts with #version / precision / in / out / uniform preamble, inject right after it
  const lines = userSrc.replace(/\r\n/g, '\n').split('\n');
  let insertAt = 0;
  let hasVersion = false;
  for (let idx = 0; idx < lines.length; idx++) {
    const t = lines[idx].trim();
    if (t.startsWith('#version')) {
      hasVersion = true;
      insertAt = idx + 1;
      continue;
    }
    if (!hasVersion) break;
    if (
      t === '' ||
      t.startsWith('//') ||
      t.startsWith('precision ') ||
      t.startsWith('uniform ') ||
      t.startsWith('in ') ||
      t.startsWith('out ') ||
      t.startsWith('layout(')
    ) {
      insertAt = idx + 1;
    } else {
      break;
    }
  }

  if (hasVersion) {
    return [
      ...lines.slice(0, insertAt),
      '',
      libBlock,
      ...lines.slice(insertAt),
    ].join('\n');
  }
  return `${libBlock}\n${userSrc}`;
}

export const SHADER_RULES = [
  {
    re: /\bgl_FragColor\b/,
    level: 'error',
    msg: 'gl_FragColor is WebGL1; GLSL ES 3.00 uses an explicit `out vec4` fragment output',
  },
  {
    re: /\btexture2D\s*\(/,
    level: 'error',
    msg: 'texture2D() is WebGL1; use texture() in GLSL ES 3.00',
  },
  {
    re: /\biGlobalTime\b/,
    level: 'error',
    msg: 'iGlobalTime is legacy Shadertoy; use uTime or iTime',
  },
  {
    re: /^\s*#version\s+100\b/m,
    level: 'error',
    msg: '#version 100 is WebGL1; studio pipeline requires #version 300 es',
  },
  {
    re: /\bfract\s*\(\s*[-+]?\s*(?:[\d.]+(?:[eE][-+]?\d+)?\s*\*\s*)?sin\s*\(|43758\.5453/,
    level: 'error',
    msg: 'non-portable sine hash detected; use bit-exact PCG hash12/hash22/hash33 from lib/glsl/hash.glsl',
  },
  {
    re: /\bround\s*\(/,
    level: 'warning',
    msg: 'round() is implementation-defined at .5 and may return -0.0; prefer floor(x + 0.5)',
  },
];

export function lintShader(src, where, { requireVersion = false, forbidVersion = false } = {}) {
  const findings = [];
  const code = stripComments(src);

  for (const rule of SHADER_RULES) {
    if (rule.re.test(code)) {
      findings.push({ level: rule.level, where, message: rule.msg });
    }
  }

  if (requireVersion && !/^\s*#version\s+300\s+es\b/m.test(code)) {
    findings.push({ level: 'error', where, message: 'missing `#version 300 es` header' });
  }
  if (forbidVersion && /^\s*#version\b/m.test(code)) {
    findings.push({ level: 'error', where, message: 'library/module files must not contain `#version`' });
  }

  // Catch literal smoothstep(a, b, x) with a >= b (undefined behavior in GLSL ES 3.00)
  const lit = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)[fF]?';
  const smRe = new RegExp(`\\bsmoothstep\\s*\\(\\s*${lit}\\s*,\\s*${lit}\\s*,`, 'g');
  let m;
  while ((m = smRe.exec(code)) !== null) {
    if (Number(m[1]) >= Number(m[2])) {
      findings.push({
        level: 'error',
        where,
        message: `smoothstep literal edges (${m[1]}, ${m[2]}) must strictly increase (edge0 < edge1)`,
      });
    }
  }

  // Catch unbounded for-loops (dangerous in ANGLE / WebGL2)
  const forRe = /\bfor\s*\(([^;]*);([^;]*);/g;
  while ((m = forRe.exec(code)) !== null) {
    const cond = m[2].trim();
    if (!/[<>]/.test(cond)) {
      findings.push({ level: 'warning', where, message: `for-loop condition '${cond}' has no clear bound` });
    }
  }

  return findings;
}

export function lintLibrary(lib) {
  const findings = [];
  const seenKeys = new Map();

  for (const it of lib.items) {
    const where = `glsl/${it.module}.glsl:${it.name || it.kind}`;
    if (it.kind === 'fn') {
      if (seenKeys.has(it.key)) {
        findings.push({
          level: 'error',
          where,
          message: `duplicate function signature ${it.key} (already in glsl/${seenKeys.get(it.key)}.glsl)`,
        });
      }
      seenKeys.set(it.key, it.module);

      const overloads = lib.byName.get(it.name) || [];
      const hasDoc = (it.doc && it.doc.length > 0) || overloads.some((o) => o.doc && o.doc.length > 0);
      if (!hasDoc) {
        findings.push({ level: 'error', where, message: 'missing `///` doc comment' });
      }
      const mergedTags = Object.assign({}, ...overloads.map((o) => o.tags || {}));
      if (!('use' in mergedTags)) {
        findings.push({ level: 'warning', where, message: 'doc comment missing `@use` tag' });
      }
      if (/^sd[A-Z]/.test(it.name) && !('exact' in mergedTags || 'bound' in mergedTags || 'approx' in mergedTags)) {
        findings.push({ level: 'error', where, message: 'SDF function requires @exact, @bound, or @approx tag' });
      }
    }

    findings.push(...lintShader(it.text, where, { forbidVersion: true }));

    // Enforce strict DAG order
    const myOrder = MODULE_ORDER.indexOf(it.module);
    for (const dep of it.deps) {
      const targets = lib.byName.get(dep) || [];
      const bad = targets.filter((t) => MODULE_ORDER.indexOf(t.module) > myOrder);
      if (bad.length > 0) {
        findings.push({
          level: 'error',
          where,
          message: `DAG violation: depends on later module '${bad[0].module}' via symbol '${dep}'`,
        });
      }
    }
  }

  return findings;
}

/**
 * Extract `#version 300 es` template-literal shader blocks embedded in assets/lib/*.js
 * and lint them for WebGL1 leftovers, sine hashes, and smoothstep edge inversions.
 */
export function lintEmbeddedJsShaders() {
  const findings = [];
  const jsFiles = fs.readdirSync(LIB_JS_DIR).filter((f) => f.endsWith('.js') && f !== 'glsl-snippets.js');
  let shaderCount = 0;

  for (const fname of jsFiles) {
    const src = fs.readFileSync(path.join(LIB_JS_DIR, fname), 'utf8');
    // Match template literals containing `#version 300 es`
    const tplRe = /`([^`]*#version\s+300\s+es[\s\S]*?)`/g;
    let m;
    let idx = 0;
    while ((m = tplRe.exec(src)) !== null) {
      idx++;
      shaderCount++;
      // Replace JS interpolations `${...}` with harmless comment placeholders before linting
      const glsl = m[1].replace(/\$\{[^}]*\}/g, '/*js*/');
      findings.push(...lintShader(glsl, `lib/${fname}#shader${idx}`, { requireVersion: true }));
    }
  }
  return { findings, shaderCount };
}

/**
 * Check drift across:
 *   1. assets/lib/glsl-snippets.js vs assets/lib/glsl/*.glsl (SOURCE_HASH)
 *   2. references/glsl-library-index.md vs generated index
 *   3. Any ```glsl fenced blocks in references/*.md that redefine a library function verbatim
 */
export function checkDrift(lib) {
  const findings = [];

  // 1. glsl-snippets.js freshness
  if (!fs.existsSync(SNIPPETS_JS_PATH)) {
    findings.push({ level: 'error', where: 'assets/lib/glsl-snippets.js', message: 'missing generated file; run glsl-build-lib' });
  } else {
    const cur = fs.readFileSync(SNIPPETS_JS_PATH, 'utf8');
    const hm = cur.match(/SOURCE_HASH\s*=\s*'([0-9a-f]+)'/);
    if (!hm || hm[1] !== lib.sourceHash) {
      findings.push({
        level: 'error',
        where: 'assets/lib/glsl-snippets.js',
        message: `stale build (got ${hm ? hm[1] : 'none'}, expected ${lib.sourceHash}); run glsl-build-lib`,
      });
    }
  }

  // 2. glsl-library-index.md freshness
  if (!fs.existsSync(INDEX_MD_PATH)) {
    findings.push({ level: 'error', where: 'references/glsl-library-index.md', message: 'missing generated index; run glsl-build-lib' });
  } else {
    const curIdx = fs.readFileSync(INDEX_MD_PATH, 'utf8').replace(/\r\n/g, '\n');
    const expectedIdx = renderIndexMarkdown(lib).replace(/\r\n/g, '\n');
    if (curIdx !== expectedIdx) {
      findings.push({
        level: 'error',
        where: 'references/glsl-library-index.md',
        message: 'stale library index; run glsl-build-lib',
      });
    }
  }

  // 3. Fenced ```glsl snippets in references/*.md must not drift from library definitions
  const libByKey = new Map();
  for (const it of lib.items) {
    if (it.kind === 'fn' && it.key) libByKey.set(it.key, it);
  }
  if (fs.existsSync(REF_DIR)) {
    for (const md of fs.readdirSync(REF_DIR).filter((f) => f.endsWith('.md'))) {
      const content = fs.readFileSync(path.join(REF_DIR, md), 'utf8');
      const fenceRe = /```glsl[^\n]*\n([\s\S]*?)\n```/g;
      let m;
      let idx = 0;
      while ((m = fenceRe.exec(content)) !== null) {
        idx++;
        const snipItems = parseGlsl(m[1], `${md}#${idx}`);
        for (const sit of snipItems) {
          if (sit.kind === 'fn' && libByKey.has(sit.key)) {
            const lit = libByKey.get(sit.key);
            if (normalizeGlsl(sit.text) !== normalizeGlsl(lit.text)) {
              findings.push({
                level: 'error',
                where: `references/${md}#glsl${idx}:${sit.name}`,
                message: `drifted from assets/lib/glsl/${lit.module}.glsl (update snippet or rename deliberate variant)`,
              });
            }
          }
        }
      }
    }
  }

  return findings;
}

/**
 * Compile every GLSL module (with scene stubs for `map`) via glslangValidator if installed.
 */
export function runGlslangCheck(lib, extraShaders = []) {
  const probe = spawnSync('glslangValidator', ['--version'], { stdio: 'ignore' });
  if (probe.error || probe.status !== 0) {
    return { available: false, findings: [], compiled: 0 };
  }

  const findings = [];
  let compiled = 0;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-glsl-check-'));
  try {
    const units = [];
    // Compile cumulative DAG up to each module
    let accum = '';
    for (const mod of MODULE_ORDER) {
      let modSrc = lib.byModule.get(mod).raw;
      accum += `\n// --- ${mod}.glsl ---\n${modSrc}\n`;
      const stubMap = mod === 'raymarch' || MODULE_ORDER.indexOf(mod) > MODULE_ORDER.indexOf('raymarch')
        ? '\nvec2 map(vec3 p) { return vec2(length(p) - 1.0, 0.0); }\n'
        : '';
      units.push({
        name: `module_${mod}.frag`,
        code: `#version 300 es\nprecision highp float;\nprecision highp int;\nout vec4 pv_FragColor;\n${accum}${stubMap}\nvoid main() { pv_FragColor = vec4(0.0); }\n`,
      });
    }
    for (const ex of extraShaders) {
      units.push(ex);
    }

    for (const u of units) {
      const fp = path.join(tmpDir, u.name);
      fs.writeFileSync(fp, u.code, 'utf8');
      const r = spawnSync('glslangValidator', ['-S', 'frag', fp], { encoding: 'utf8' });
      compiled++;
      if (r.status !== 0) {
        const msg = (r.stdout || r.stderr || '').trim().split('\n').slice(0, 4).join(' | ');
        findings.push({ level: 'error', where: u.name, message: `glslangValidator failed: ${msg}` });
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { available: true, findings, compiled };
}

function stripLeadingComments(raw) {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => !l.trim().startsWith('///') && !l.trim().startsWith('// '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function pickItemsFromModule(lib, modName, names) {
  const want = new Set(names);
  return lib.byModule
    .get(modName)
    .items.filter((it) => want.has(it.name))
    .map((it) => it.text)
    .join('\n\n');
}

/**
 * Build backwards-compatible assets/lib/glsl-snippets.js from assets/lib/glsl/*.glsl.
 */
export function buildGlslSnippetsJs(lib) {
  const modulesObj = {};
  for (const mod of MODULE_ORDER) {
    modulesObj[mod] = stripLeadingComments(lib.byModule.get(mod).raw);
  }

  // Backwards-compatible legacy buckets constructed from the single GLSL source without symbol duplication:
  const HASH_NOISE = [
    modulesObj.common,
    modulesObj.hash,
    pickItemsFromModule(lib, 'noise', [
      'valueNoise', 'valueNoiseD', 'latticeGrad2', 'gradientNoiseD',
      'gradientNoise', 'simplexNoiseD', 'simplexNoise', 'vnoise',
    ]),
  ].join('\n\n');

  const FBM_WARP = pickItemsFromModule(lib, 'noise', [
    'fbm', 'fbmD', 'fbmFiltered', 'ridgedFbm', 'billowFbm', 'domainWarp', 'curl2D',
  ]);

  const WORLEY_CAUSTICS = pickItemsFromModule(lib, 'noise', [
    'voronoi', 'voronoiBorder', 'worley', 'waterCaustic',
  ]);

  const PAPER_MATERIAL = pickItemsFromModule(lib, 'material', [
    'PaperSample', 'samplePaper', 'paperFiberField',
  ]);

  const OPTICAL_AND_PRINT = [
    modulesObj.pattern,
    pickItemsFromModule(lib, 'material', [
      'beerLambert', 'fresnelSchlick', 'fresnelDielectric',
      'ggxD', 'smithVisGGX', 'shadePBR', 'streamlineCylinder',
    ]),
    modulesObj.color,
    modulesObj.tonemap,
    modulesObj.debug,
  ].join('\n\n');

  const SDF_SHAPES = [
    modulesObj.sdf2d,
    modulesObj.sdf3d,
    modulesObj.operators,
    modulesObj.domain,
  ].join('\n\n');

  return `/**
 * glsl-snippets.js (v5 — Auto-generated from assets/lib/glsl/*.glsl)
 * DO NOT EDIT BY HAND. Run: node programmatic-video/scripts/v2_cli.mjs glsl-build-lib
 *
 * 自包含 WebGL2 / GLSL ES 3.00 模組化著色器積木庫（零外部依賴，離線可用，100% 向下相容 v2 API）
 * - 位元精確 PCG 整數雜湊（hash.glsl，徹底取代浮點/sine hash）
 * - 解析導數噪聲／fBm／無閃爍 Curl2D／Footprint-aware fBm／Voronoi（noise.glsl）
 * - 無鋸齒盒濾波圖樣／六角隨機鋪貼／Truchet／Risograph／Bayer（pattern.glsl）
 * - 15 組 2D SDF + 14 組 3D SDF + 運算子／領域變換／Lipschitz 修正／四面體法線（sdf2d/sdf3d/operators/domain/raymarch）
 * - 宣紙／Beer-Lambert／精確菲涅耳／GGX PBR／Oklab／AgX／Khronos PBR Neutral／DEBUG_MODE（material/color/tonemap/debug）
 *
 * MIT Credits: adapted & inspired by gokayfem/shader-skills (MIT), Inigo Quilez, Jarzynski & Olano, Mikkelsen, Ottosson, Sobotka.
 */
(function (root) {
  'use strict';

  const VERSION = '5.0.0';
  const SOURCE_HASH = '${lib.sourceHash}';
  const MODULE_ORDER = ${JSON.stringify(MODULE_ORDER)};

  const FULLSCREEN_VS = \`#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}\`;

  const MODULES = ${JSON.stringify(modulesObj, null, 2)};

  const HASH_NOISE = ${JSON.stringify(HASH_NOISE)};
  const FBM_WARP = ${JSON.stringify(FBM_WARP)};
  const WORLEY_CAUSTICS = ${JSON.stringify(WORLEY_CAUSTICS)};
  const PAPER_MATERIAL = ${JSON.stringify(PAPER_MATERIAL)};
  const OPTICAL_AND_PRINT = ${JSON.stringify(OPTICAL_AND_PRINT)};
  const SDF_SHAPES = ${JSON.stringify(SDF_SHAPES)};

  function assemble(moduleNames) {
    const want = new Set(moduleNames || []);
    const out = [];
    for (const m of MODULE_ORDER) {
      if (want.has(m) && MODULES[m]) {
        out.push('// --- ' + m + '.glsl ---\\n' + MODULES[m]);
      }
    }
    return out.join('\\n\\n');
  }

  const api = {
    VERSION,
    SOURCE_HASH,
    MODULE_ORDER,
    MODULES,
    assemble,
    FULLSCREEN_VS,
    HASH_NOISE,
    FBM_WARP,
    WORLEY_CAUSTICS,
    PAPER_MATERIAL,
    OPTICAL_AND_PRINT,
    SDF_SHAPES,
    compileShader(gl, type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        throw new Error('GLSL Compile Error:\\n' + gl.getShaderInfoLog(s));
      }
      return s;
    },
    createProgram(gl, vsSrc, fsSrc) {
      const p = gl.createProgram();
      gl.attachShader(p, api.compileShader(gl, gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(p, api.compileShader(gl, gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error('GLSL Link Error:\\n' + gl.getProgramInfoLog(p));
      }
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(p, i);
        u[info.name] = gl.getUniformLocation(p, info.name);
      }
      return { p, u, bind() { gl.useProgram(p); } };
    },
    createFullscreenQuadVAO(gl) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      return vao;
    },
    createSeededRandom(seed) {
      let a = (seed >>> 0) || 1;
      return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
  };

  root.ArtisticGLSL = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
`;
}

/**
 * Render references/glsl-library-index.md from lib/glsl/*.glsl.
 */
export function renderIndexMarkdown(lib) {
  const fnItems = lib.items.filter((it) => it.kind === 'fn' || it.kind === 'struct' || it.kind === 'const');
  const fnNames = new Set(lib.items.filter((it) => it.kind === 'fn').map((it) => it.name));
  const lines = [
    '# GLSL v5 模組化積木索引（自動生成）',
    '',
    `> Source hash: \`${lib.sourceHash}\` · ${MODULE_ORDER.length} 個模組 · ${fnNames.size} 個函數名稱（共 ${lib.items.filter((it) => it.kind === 'fn').length} 個簽名）。`,
    '> 本文件由 `node programmatic-video/scripts/v2_cli.mjs glsl-build-lib` 自動生成，請勿手動編輯。',
    '',
    '## 快速指令',
    '',
    '```powershell',
    'node programmatic-video/scripts/v2_cli.mjs glsl-search <關鍵字> --compact',
    'node programmatic-video/scripts/v2_cli.mjs glsl-bundle <shot.glsl> --out <shot.bundled.glsl>',
    'node programmatic-video/scripts/v2_cli.mjs glsl-check',
    'node programmatic-video/scripts/v2_cli.mjs glsl-test',
    '```',
    '',
  ];

  for (const mod of MODULE_ORDER) {
    const modItems = fnItems.filter((it) => it.module === mod);
    lines.push(`## \`${mod}.glsl\` (${modItems.length})`);
    lines.push('');
    lines.push('| 簽名 | 類型 / 標籤 | 說明與適用場景 (`@use`) |');
    lines.push('|---|---|---|');
    for (const it of modItems) {
      const tagList = [];
      if (it.tags?.exact !== undefined) tagList.push('`@exact`');
      if (it.tags?.bound !== undefined) tagList.push('`@bound`');
      if (it.tags?.approx !== undefined) tagList.push('`@approx`');
      if (tagList.length === 0) tagList.push(`\`${it.kind}\``);
      const useStr = it.tags?.use ? ` — _${it.tags.use}_` : '';
      const desc = `${it.summary || ''}${useStr}`.replace(/\|/g, '\\|');
      lines.push(`| \`${it.signature.replace(/\|/g, '\\|')}\` | ${tagList.join(' ')} | ${desc} |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function searchLibrary(lib, terms) {
  const q = terms.map((t) => t.toLowerCase()).filter(Boolean);
  const scored = [];
  for (const it of lib.items) {
    if (it.kind !== 'fn' && it.kind !== 'struct' && it.kind !== 'const') continue;
    const nameL = it.name.toLowerCase();
    const modL = it.module.toLowerCase();
    const sumL = (it.summary || '').toLowerCase();
    const useL = (it.tags?.use || '').toLowerCase();
    let score = 0;
    for (const term of q) {
      if (nameL === term) score += 12;
      else if (nameL.includes(term)) score += 6;
      if (modL === term) score += 5;
      else if (modL.includes(term)) score += 3;
      if (useL.includes(term)) score += 4;
      if (sumL.includes(term)) score += 2;
    }
    if (q.length === 0 || score > 0) {
      scored.push({ score, item: it });
    }
  }
  scored.sort((a, b) => b.score - a.score || MODULE_ORDER.indexOf(a.item.module) - MODULE_ORDER.indexOf(b.item.module));
  return scored;
}

export function runFullCheck(shaderPaths = []) {
  const lib = loadLibrary();
  const findings = [];
  findings.push(...lintLibrary(lib));
  const emb = lintEmbeddedJsShaders();
  findings.push(...emb.findings);
  findings.push(...checkDrift(lib));

  const extraCompile = [];
  for (const sp of shaderPaths) {
    const abs = path.resolve(sp);
    const src = fs.readFileSync(abs, 'utf8');
    findings.push(...lintShader(src, sp, {}));
    const bundled = bundleSource(lib, src);
    const wrapped = /^\s*#version\b/m.test(bundled)
      ? bundled
      : `#version 300 es\nprecision highp float;\nprecision highp int;\nout vec4 pv_FragColor;\n${bundled}\n`;
    extraCompile.push({ name: `user_${path.basename(abs)}.frag`, code: wrapped });
  }

  const glslang = runGlslangCheck(lib, extraCompile);
  findings.push(...glslang.findings);

  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warning');
  const fnCount = new Set(lib.items.filter((it) => it.kind === 'fn').map((it) => it.name)).size;

  return {
    ok: errors.length === 0,
    sourceHash: lib.sourceHash,
    modules: MODULE_ORDER.length,
    functions: fnCount,
    embeddedJsShaders: emb.shaderCount,
    glslangAvailable: glslang.available,
    glslangCompiled: glslang.compiled,
    errors,
    warnings,
    findings,
  };
}

// =========================================================================
// CLI entrypoint
// =========================================================================
function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const rest = args.slice(1);
  const compact = rest.includes('--compact');
  const asJson = rest.includes('--json');

  const getFlag = (name) => {
    const idx = rest.indexOf(name);
    return idx >= 0 && idx + 1 < rest.length ? rest[idx + 1] : null;
  };
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      if (['--out', '-o', '--limit'].includes(rest[i])) i++;
      continue;
    }
    positional.push(rest[i]);
  }

  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log(`Usage: node scripts/glsl_tools.mjs <search|bundle|check|build-lib> [options]
  search <terms...> [--limit 15] [--compact] [--json]
  bundle <shader.glsl> [--out <out.glsl>] [--keep-docs]
  check [shader.glsl...] [--json] [--compact]
  build-lib [--check]`);
    process.exit(0);
  }

  if (cmd === 'search') {
    const lib = loadLibrary();
    const limit = Number(getFlag('--limit') || 20);
    const hits = searchLibrary(lib, positional).slice(0, limit);
    if (asJson) {
      const out = hits.map(({ score, item }) => ({
        score,
        module: item.module,
        name: item.name,
        signature: item.signature,
        tags: item.tags || {},
        summary: item.summary || '',
      }));
      console.log(compact ? JSON.stringify(out) : JSON.stringify(out, null, 2));
    } else if (compact) {
      for (const { item } of hits) {
        const qual = item.tags?.exact !== undefined ? '@exact' : item.tags?.bound !== undefined ? '@bound' : item.kind;
        console.log(`${item.module} | ${item.signature} | ${qual} | ${item.tags?.use || item.summary}`);
      }
    } else {
      console.log(`Found ${hits.length} match(es) across ${MODULE_ORDER.length} GLSL modules (hash ${lib.sourceHash}):`);
      for (const { item } of hits) {
        console.log(`  [${item.module}] ${item.signature}`);
        if (item.summary) console.log(`      ${item.summary}`);
        if (item.tags?.use) console.log(`      @use ${item.tags.use}`);
      }
    }
    return;
  }

  if (cmd === 'bundle') {
    const inFile = positional[0];
    if (!inFile) {
      console.error('Usage: glsl_tools.mjs bundle <shader.glsl> [--out <out.glsl>]');
      process.exit(1);
    }
    const lib = loadLibrary();
    const src = fs.readFileSync(path.resolve(inFile), 'utf8');
    const out = bundleSource(lib, src, { keepDocs: rest.includes('--keep-docs') });
    const outPath = getFlag('--out') || getFlag('-o');
    if (outPath) {
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
      fs.writeFileSync(path.resolve(outPath), out, 'utf8');
      console.log(`[GLSL BUNDLE] wrote ${outPath} (${out.length} bytes)`);
    } else {
      process.stdout.write(out);
    }
    return;
  }

  if (cmd === 'build-lib') {
    const lib = loadLibrary();
    const jsOut = buildGlslSnippetsJs(lib);
    const mdOut = renderIndexMarkdown(lib);
    if (rest.includes('--check')) {
      const curJs = fs.existsSync(SNIPPETS_JS_PATH) ? fs.readFileSync(SNIPPETS_JS_PATH, 'utf8') : '';
      const curMd = fs.existsSync(INDEX_MD_PATH) ? fs.readFileSync(INDEX_MD_PATH, 'utf8') : '';
      if (curJs.replace(/\r\n/g, '\n') !== jsOut.replace(/\r\n/g, '\n') || curMd.replace(/\r\n/g, '\n') !== mdOut.replace(/\r\n/g, '\n')) {
        console.error('[FAIL] glsl-snippets.js or glsl-library-index.md is out of date. Run build-lib.');
        process.exit(1);
      }
      console.log(`[OK] glsl-snippets.js & glsl-library-index.md up to date (hash ${lib.sourceHash})`);
      return;
    }
    fs.writeFileSync(SNIPPETS_JS_PATH, jsOut, 'utf8');
    fs.writeFileSync(INDEX_MD_PATH, mdOut, 'utf8');
    const fnCount = new Set(lib.items.filter((it) => it.kind === 'fn').map((it) => it.name)).size;
    console.log(`[GLSL BUILD-LIB] built ${path.relative(PV_ROOT, SNIPPETS_JS_PATH)} (${jsOut.length} bytes) & ${path.relative(PV_ROOT, INDEX_MD_PATH)} (${MODULE_ORDER.length} modules, ${fnCount} functions, hash ${lib.sourceHash})`);
    return;
  }

  if (cmd === 'check') {
    const res = runFullCheck(positional);
    if (asJson) {
      console.log(compact ? JSON.stringify(res) : JSON.stringify(res, null, 2));
    } else if (compact) {
      console.log(`ok=${res.ok} hash=${res.sourceHash} modules=${res.modules} fns=${res.functions} jsShaders=${res.embeddedJsShaders} errors=${res.errors.length} warnings=${res.warnings.length} glslang=${res.glslangAvailable ? res.glslangCompiled : 'unavailable'}`);
      for (const f of res.findings) console.log(`${f.level.toUpperCase()} ${f.where}: ${f.message}`);
    } else {
      console.log(`=== GLSL v5 CHECK (hash=${res.sourceHash}) ===`);
      console.log(`Library : ${res.modules} modules, ${res.functions} functions`);
      console.log(`JS Lib  : ${res.embeddedJsShaders} embedded #version 300 es shader(s) linted`);
      console.log(`glslang : ${res.glslangAvailable ? `compiled ${res.glslangCompiled} unit(s)` : 'not installed (use glsl-test for WebGL2 ANGLE compile)'}`);
      for (const f of res.findings) {
        console.log(`  [${f.level.toUpperCase()}] ${f.where}: ${f.message}`);
      }
      console.log(`Result  : ${res.errors.length} error(s), ${res.warnings.length} warning(s)`);
    }
    if (!res.ok) process.exit(1);
    return;
  }

  console.error(`Unknown glsl_tools command: ${cmd}`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
