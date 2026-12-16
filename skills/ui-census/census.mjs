#!/usr/bin/env node
// The census of a codebase's UI (docs/UI-CENSUS.md): every file that draws, styles or holds a picture, and every item
// in it that a UI view must show or excuse. Scripts only, no model: what it lists is the ground truth that the cheap
// explorers label, shard by shard, and that the coverage check holds the UI view to.
//
//   node skills/ui-census/census.mjs <repo> [--out <file>]
//
// The `exclude` lines of the repo's `ui-census.json` (config.mjs) leave out what is not the product's UI.
//
// It finds a UI file by what it holds, not by where it is: a `style=` in `server/helpers/` is UI.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { configOf, excludeOf } from './config.mjs';

/** Folders never read: installs, builds and caches. */
const IGNORED =
  /(^|\/)(node_modules|\.git|dist|build|out|coverage|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|target|vendor|__pycache__|\.venv|\.claude)(\/|$)/u;
/** Files never read: minified, maps, lockfiles, tests, stories, fixtures and mocks. */
const SKIPPED =
  /\.min\.\w+$|\.map$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.(test|spec|e2e|stories)\.\w+$|(^|\/)(__tests__|e2e|fixtures|__fixtures__|__mocks__)\//u;

const ASSET = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot)$/iu;
const STYLE = /\.(css|scss|sass|less|styl|pcss)$/iu;
const MARKUP = /\.(html?|vue|svelte|astro|jsx|tsx)$/iu;
const SCRIPT = /\.(m?js|cjs|ts|mts|cts)$/iu;

/** What makes a script a UI file: it writes markup, classes or styles. */
const UI_SIGNALS = [
  /<(div|span|svg|button|section|ul|li|a|p|img|input|label|header|nav|main|table|tr|td|canvas|path|g)\b[^>]*>/iu,
  /\bclass(Name|List)?\s*[=:.(]/u,
  /\b(innerHTML|outerHTML|insertAdjacentHTML|createElement(NS)?)\b/u,
  /\bstyle\s*[=:.[]/u,
  /\b(styled|css|tw|cva|clsx|classnames)\s*[`(.]/u,
  /\b(getContext\(['"]2d|fillStyle|strokeStyle)\b/u,
];

/** The weight of each kind of item: what one costs an explorer to judge. 40 make a shard (shard.mjs). */
export const WEIGHTS = {
  component: 1,
  variantMap: 1,
  stylesheet: 1,
  asset: 0.5,
  rule: 0.2,
  literal: 2,
  inline: 2,
  duplicate: 3,
};

/** The paths of `root`'s files: those git tracks, or a walk without the ignored folders. */
export function filesOf(root) {
  try {
    const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return listed.split('\n').filter(Boolean);
  } catch {
    return walk(root, '');
  }
}

function walk(root, dir) {
  const out = [];
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (IGNORED.test(rel)) {
      continue;
    }
    if (entry.isDirectory()) {
      out.push(...walk(root, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}

const lineAt = (text, index) => text.slice(0, index).split('\n').length;
const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 10);
const stripComments = (text) => text.replaceAll(/\/\*[\s\S]*?\*\//gu, (c) => c.replaceAll(/[^\n]/gu, ' '));

/** Each innermost rule of a stylesheet: `{ selector, decls, line }`. */
export function rulesOf(source) {
  const text = stripComments(source);
  const found = [];
  const stack = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '{') {
      if (stack.length > 0) {
        stack.at(-1).wraps = true;
      }
      stack.push({ head: text.slice(start, index).split(/[;}]/u).at(-1).trim().replaceAll(/\s+/gu, ' '), at: start });
      start = index + 1;
    } else if (text[index] === '}') {
      const open = stack.pop();
      const body = text.slice(start, index);
      if (open && !open.wraps) {
        const decls = body
          .split(';')
          .map((decl) => decl.split(/:(.*)/su).map((part) => part.trim()))
          .filter(([property, value]) => property && value && !property.startsWith('//'));
        found.push({ selector: open.head, decls, line: lineAt(text, start) });
      }
      start = index + 1;
    }
  }
  return found;
}

const COLOUR = /#[\da-f]{3}(?:[\da-f]{1,5})?\b|\b(?:rgb|hsl|oklch|oklab|lab|lch)a?\(/iu;
const LENGTH = /(?<![\w.-])-?\d*\.?\d+(?:px|rem|em)\b/gu;
/** The properties whose lengths should come from a scale: space, radius, type, lines and depth. */
const SCALED =
  /^(margin|padding)(-[\w-]+)?$|^(row-|column-)?gap$|radius$|^font(-size)?$|^border(-(top|right|bottom|left))?(-width)?$|^box-shadow$|^line-height$|^letter-spacing$/u;
const outsideVar = (value) => value.replaceAll(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/gu, '');

/** The values of one declaration written by hand instead of with a token: `['colour'|'length', value]`. */
export function literalsOf(property, value) {
  if (property.startsWith('--') || property.startsWith('$') || property.startsWith('@')) {
    return [];
  }
  const bare = outsideVar(value);
  const out = [];
  if (COLOUR.test(bare) && !/^(-webkit-)?mask/u.test(property)) {
    out.push(['colour', value]);
  }
  if (SCALED.test(property)) {
    const lengths = [...bare.matchAll(LENGTH)]
      .map(([n]) => n)
      .filter((n) => !/^-?(0|1px)$/u.test(n.replace(/^-?0+(?=\d)/u, '')));
    if (lengths.length > 0) {
      out.push(['length', `${property}: ${value}`]);
    }
  }
  return out;
}

/** The census items of a stylesheet's text. */
function styleItems(file, text) {
  const items = [{ kind: 'stylesheet', file, line: 1, name: path.basename(file) }];
  for (const rule of rulesOf(text)) {
    if (/^@(font-face|keyframes|property)/u.test(rule.selector) || /^(from|to|\d+%)/u.test(rule.selector)) {
      continue;
    }
    const isRoot = /^(:root|html|:host)\b/u.test(rule.selector);
    items.push({
      kind: 'rule',
      file,
      line: rule.line,
      name: rule.selector,
      fingerprint:
        rule.decls.length >= 3
          ? hash(
              rule.decls
                .map((d) => d.join(':'))
                .toSorted()
                .join(';'),
            )
          : undefined,
    });
    for (const [property, value] of rule.decls) {
      for (const [sort, detail] of isRoot ? [] : literalsOf(property, value)) {
        items.push({ kind: 'literal', file, line: rule.line, name: `${rule.selector} ${sort}`, detail });
      }
    }
  }
  return items;
}

/**
 * Where each top-level declaration starts, exported or not, or an assignment such as `W.panel = {`:
 * a script splits into these parts, and a part ends where the next begins, so a helper is not given the markup below it.
 */
const PART =
  /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?\s+([\w$]+)|(?:const|let|var|class)\s+([\w$]+))|^[\w$]+(?:\.[\w$]+)*\.([\w$]+)\s*=(?!=)/gmu;
/** The tags of HTML and SVG, so `a < b > c` is not markup: a custom element (with a dash) or a JSX component counts too. */
const TAGS =
  'mesh|group|primitive|points|lineSegments|instancedMesh|[a-z]\\w*(?:Geometry|Material|Light|Camera)|a|abbr|article|aside|b|blockquote|br|button|canvas|caption|circle|code|col|dd|details|dialog|div|dl|dt|ellipse|em|fieldset|figcaption|figure|footer|form|g|h[1-6]|header|hr|i|img|input|kbd|label|legend|li|line|linearGradient|main|mark|menu|meter|nav|ol|optgroup|option|output|p|path|pattern|picture|polygon|polyline|pre|progress|rect|section|select|small|source|span|stop|strong|sub|summary|sup|svg|table|tbody|td|template|text|textarea|tfoot|th|thead|time|tr|tspan|u|ul|use|video';
const MARKUP_IN = new RegExp(
  String.raw`<((?:${TAGS})|[a-z]+-[\w-]+|[A-Z][\w.]*)(?=[\s/>])[^<>]*>|\bcreateElement(?:NS)?\(\s*(?:[^,]+,\s*)?['"]([\w-]+)['"]|\bh\(\s*['"]([\w-]+)['"]`,
  'gu',
);
const VARIANT = /^(?:export\s+)?const\s+([A-Z][A-Z\d_]{2,})\s*=\s*(?:Object\.freeze\(\s*)?([{[])/gmu;
const UNION = /^(?:export\s+)?type\s+(\w+)\s*=\s*((?:\s*\|?\s*['"][\w-]+['"]){2,})/gmu;
const ENUM = /^(?:export\s+)?(?:const\s+)?enum\s+(\w+)\s*\{/gmu;
const INLINE =
  /\bstyle\s*=\s*["'{]|\.style\.\w+\s*=|\.style\.setProperty\(|setAttribute\(\s*['"]style['"]|\.style\.cssText\s*=/gu;
const ARBITRARY = /\b[\w:-]+-\[(#[\da-f]{3,8}|-?\d*\.?\d+(?:px|rem|em))\]/giu;
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/giu;

/** The keys of the object or array literal that starts at `index` of `text`: how many variants a map holds. */
function keysAt(text, index) {
  const open = text[index];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let end = index;
  for (; end < text.length; end += 1) {
    depth += text[end] === open ? 1 : text[end] === close ? -1 : 0;
    if (depth === 0) {
      break;
    }
  }
  const body = text.slice(index + 1, end);
  let level = 0;
  let parts = 1;
  for (const char of body) {
    level += '{[('.includes(char) ? 1 : ')]}'.includes(char) ? -1 : 0;
    parts += char === ',' && level === 0 ? 1 : 0;
  }
  return body.trim() ? parts - (/,\s*$/u.test(body) ? 1 : 0) : 0;
}

/** Names of maps that hold the looks of something: its modes, tones, sizes or states. */
const VISUAL_NAME =
  /PATTERN|MODE|TONE|SIZE|STATE|STATUS|KIND|VARIANT|COLOU?R|THEME|ICON|SHAPE|STYLE|TIER|GRADE|MARK|BADGE|CHIP|LABEL|PALETTE|SCALE|MOTION|LAYOUT/u;
/** The same for a union type's name, in PascalCase: a union of other words (roles, phases, languages) is data. */
const VISUAL_TYPE =
  /pattern|mode|tone|size|state|status|kind|variant|colou?r|theme|icon|shape|style|tier|grade|mark|badge|chip|palette|scale|motion|layout|intent|appearance|density/iu;
/** Values that are looks: a colour, a custom property (read, or set as `'--x':`), a length, a class or a light/dark pair. */
const VISUAL_VALUE =
  /#[\da-f]{3,8}\b|var\(--|['"]--[\w-]+['"]\s*:|\d(px|rem|em)\b|\b(light|dark|class|tone|colou?r|icon|svg)\b/iu;

/**
 * Whether the constant `name`, whose literal starts at `start` of `text`, is a map of variants a UI view must show:
 * its name or its values are about looks, or a template of the file reads it inside `${...}`.
 */
function isVisualMap(name, text, start) {
  const body = text.slice(start, start + 2000);
  return (
    VISUAL_NAME.test(name) ||
    VISUAL_VALUE.test(body.slice(0, body.indexOf(';') === -1 ? 2000 : body.indexOf(';'))) ||
    new RegExp(String.raw`\$\{[^}]*\b${name}\b(?!\.length\b)`, 'u').test(text)
  );
}

/** `text` with its comments and regex group names blanked, at the same length, so `<p>` in a doc comment is not markup. */
const codeOnly = (text) =>
  text.replaceAll(/\/\*[\s\S]*?\*\/|(?<=^|[\s;])\/\/[^\n]*|\(\?<[\w$]+>/gmu, (m) => m.replaceAll(/[^\n]/gu, ' '));

/** The census items of a script or markup file's text. */
function codeItems(file, text) {
  const items = [];
  const starts = [...text.matchAll(PART)].map((m) => ({ index: m.index, name: m[1] ?? m[2] ?? m[3] }));
  const wholeFile = /\.(vue|svelte|astro|html?)$/iu.test(file);
  if (wholeFile) {
    starts.splice(0, starts.length, { index: 0, name: path.basename(file).replace(/\.\w+$/u, '') });
  }
  for (const [n, { index, name }] of starts.entries()) {
    const chunk = text.slice(index, starts[n + 1]?.index ?? text.length);
    const tags = [...(wholeFile ? chunk : codeOnly(chunk)).matchAll(MARKUP_IN)].map((m) =>
      (m[1] ?? m[2] ?? m[3]).toLowerCase(),
    );
    if (
      tags.length === 0 ||
      (!wholeFile && !/^[A-Z]|render|view|card|row|chip|badge|mark|icon|svg|html/iu.test(name) && tags.length < 2)
    ) {
      continue;
    }
    items.push({
      kind: 'component',
      file,
      line: lineAt(text, index),
      name,
      fingerprint: tags.length >= 6 ? hash(tags.join(' ')) : undefined,
    });
  }
  for (const m of text.matchAll(VARIANT)) {
    const count = keysAt(text, m.index + m[0].length - 1);
    if (count >= 2 && isVisualMap(m[1], text, m.index + m[0].length - 1)) {
      items.push({ kind: 'variantMap', file, line: lineAt(text, m.index), name: m[1], detail: `${count} variants` });
    }
  }
  for (const m of text.matchAll(UNION)) {
    if (!VISUAL_TYPE.test(m[1])) {
      continue;
    }
    items.push({ kind: 'variantMap', file, line: lineAt(text, m.index), name: m[1], detail: m[2].trim() });
  }
  for (const m of text.matchAll(ENUM)) {
    items.push({ kind: 'variantMap', file, line: lineAt(text, m.index), name: m[1] });
  }
  for (const m of text.matchAll(INLINE)) {
    items.push({
      kind: 'inline',
      file,
      line: lineAt(text, m.index),
      name: m[0].trim(),
      detail: text.slice(m.index, m.index + 80).split('\n')[0],
    });
  }
  for (const m of text.matchAll(ARBITRARY)) {
    items.push({ kind: 'literal', file, line: lineAt(text, m.index), name: m[0], detail: m[1] });
  }
  for (const m of text.matchAll(STYLE_BLOCK)) {
    const offset = lineAt(text, m.index) - 1;
    for (const item of styleItems(file, m[1])) {
      if (item.kind !== 'stylesheet') {
        items.push({ ...item, line: item.line + offset });
      }
    }
  }
  return items;
}

const IMPORT =
  /\bimport\s+(?:[^'"]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]|\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]|\brequire\(\s*['"](\.{1,2}\/[^'"]+)['"]|@import\s+(?:url\()?['"]?(\.{0,2}\/?[^'")\s;]+)|url\(\s*['"]?(\.{1,2}\/[^'")]+)/gu;

/** The repo paths that `file` imports or links by a relative path. */
function importsOf(file, text, known) {
  const out = new Set();
  for (const m of text.matchAll(IMPORT)) {
    const spec = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]).split(/[?#]/u)[0];
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
    const hit = [
      base,
      `${base}.js`,
      `${base}.mjs`,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.jsx`,
      `${base}/index.js`,
      `${base}/index.ts`,
    ].find((p) => known.has(p));
    if (hit && hit !== file) {
      out.add(hit);
    }
  }
  return [...out];
}

/** Mark each item whose fingerprint another file shares: a near-duplicate, the strongest sign of a digression. */
function markDuplicates(items) {
  const groups = Map.groupBy(
    items.filter((item) => item.fingerprint),
    (item) => `${item.kind}:${item.fingerprint}`,
  );
  const out = [];
  for (const [key, members] of groups) {
    if (members.length < 2 || new Set(members.map((m) => `${m.file}#${m.name}`)).size < 2) {
      continue;
    }
    for (const member of members) {
      const others = members
        .filter((other) => other !== member)
        .map((other) => `${other.file}:${other.line} ${other.name}`);
      out.push({
        kind: 'duplicate',
        file: member.file,
        line: member.line,
        name: member.name,
        detail: `same ${key.split(':')[0]} as ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}`,
      });
    }
  }
  return out;
}

/**
 * The census of `root`: `{ root, files, items, totals }`. A file is `{ path, sort, lines, imports, weight }`, an item
 * `{ id, kind, file, line, name, detail?, weight }`.
 * @param {string} root
 * @param {{ exclude?: RegExp[] }} [options]
 */
export function census(root, { exclude = [] } = {}) {
  const all = filesOf(root).filter(
    (file) => !IGNORED.test(file) && !SKIPPED.test(file) && !exclude.some((re) => re.test(file)),
  );
  const known = new Set(all);
  const files = [];
  const items = [];
  for (const file of all) {
    const sort = ASSET.test(file)
      ? 'asset'
      : STYLE.test(file)
        ? 'style'
        : MARKUP.test(file)
          ? 'markup'
          : SCRIPT.test(file)
            ? 'script'
            : null;
    if (!sort) {
      continue;
    }
    const full = path.join(root, file);
    let stat;
    try {
      stat = statSync(full);
    } catch {
      continue;
    }
    if (sort === 'asset') {
      files.push({ path: file, sort, lines: 0, imports: [] });
      items.push({ kind: 'asset', file, line: 0, name: path.basename(file), detail: `${stat.size} bytes` });
      continue;
    }
    if (stat.size > 2 * 1024 * 1024) {
      continue;
    }
    const text = readFileSync(full, 'utf8');
    if (sort === 'script' && !UI_SIGNALS.some((re) => re.test(text))) {
      continue;
    }
    const found = sort === 'style' ? styleItems(file, text) : codeItems(file, text);
    if (sort === 'script' && found.length === 0) {
      continue;
    }
    files.push({ path: file, sort, lines: text.split('\n').length, imports: importsOf(file, text, known) });
    items.push(...found);
  }
  items.push(...markDuplicates(items));
  const ids = new Set();
  for (const item of items) {
    let id = `${item.kind}:${item.file}:${item.line}:${item.name}`;
    for (let n = 2; ids.has(id); n += 1) {
      id = `${item.kind}:${item.file}:${item.line}:${item.name}#${n}`;
    }
    ids.add(id);
    item.id = id;
    item.weight = WEIGHTS[item.kind];
    delete item.fingerprint;
  }
  const weightOf = Map.groupBy(items, (item) => item.file);
  for (const file of files) {
    file.weight = Math.round((weightOf.get(file.path) ?? []).reduce((sum, item) => sum + item.weight, 0) * 10) / 10;
  }
  const totals = Object.fromEntries(
    Object.keys(WEIGHTS).map((kind) => [kind, items.filter((item) => item.kind === kind).length]),
  );
  totals.files = files.length;
  totals.weight = Math.round(files.reduce((sum, file) => sum + file.weight, 0));
  return { root: path.resolve(root), files, items, totals };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [root = '.', ...rest] = process.argv.slice(2);
  const out = rest[rest.indexOf('--out') + 1];
  const result = census(root, { exclude: excludeOf(configOf(root)) });
  if (rest.includes('--out') && out) {
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  }
  console.log(JSON.stringify(result.totals));
}
