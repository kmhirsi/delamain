#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { configOf, excludeOf } from './config.mjs';

const IGNORED =
  /(^|\/)(node_modules|\.git|dist|build|out|coverage|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|target|vendor|__pycache__|\.venv|\.claude)(\/|$)/u;
const SKIPPED =
  /\.min\.\w+$|\.map$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$|\.(test|spec|e2e|stories)\.\w+$|(^|\/)(__tests__|e2e|fixtures|__fixtures__|__mocks__)\//u;

const ASSET = /\.(svg|png|jpe?g|gif|webp|avif|ico|bmp|woff2?|ttf|otf|eot)$/iu;
const STYLE = /\.(css|scss|sass|less|styl|pcss)$/iu;
const MARKUP = /\.(html?|vue|svelte|astro|jsx|tsx)$/iu;
const SCRIPT = /\.(m?js|cjs|ts|mts|cts)$/iu;

const UI_SIGNALS = [
  /<(div|span|svg|button|section|ul|li|a|p|img|input|label|header|nav|main|table|tr|td|canvas|path|g)\b[^>]*>/iu,
  /\bclass(Name|List)?\s*[=:.(]/u,
  /\b(innerHTML|outerHTML|insertAdjacentHTML|createElement(NS)?)\b/u,
  /\bstyle\s*[=:.[]/u,
  /\b(styled|css|tw|cva|clsx|classnames)\s*[`(.]/u,
  /\b(getContext\(['"]2d|fillStyle|strokeStyle)\b/u,
];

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
const SCALED =
  /^(margin|padding)(-[\w-]+)?$|^(row-|column-)?gap$|radius$|^font(-size)?$|^border(-(top|right|bottom|left))?(-width)?$|^box-shadow$|^line-height$|^letter-spacing$/u;
const outsideVar = (value) => value.replaceAll(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/gu, '');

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

function styleItems(file, text) {
  const items = [{ kind: 'stylesheet', file, line: 1, name: path.basename(file) }];
  for (const m of stripComments(text).matchAll(/@(?:-webkit-)?keyframes\s+([\w-]+)/gu)) {
    items.push({ kind: 'rule', file, line: lineAt(text, m.index), name: `@keyframes ${m[1]}` });
  }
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

const PART =
  /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function\*?\s+([\w$]+)|(?:const|let|var|class)\s+([\w$]+))|^[\w$]+(?:\.[\w$]+)*\.([\w$]+)\s*=(?!=)/gmu;
const TAGS =
  'mesh|group|primitive|points|lineSegments|instancedMesh|[a-z]\\w*(?:Geometry|Material|Light|Camera)|a|abbr|article|aside|b|blockquote|br|button|canvas|caption|circle|code|col|dd|details|dialog|div|dl|dt|ellipse|em|fieldset|figcaption|figure|footer|form|g|h[1-6]|header|hr|i|img|input|kbd|label|legend|li|line|linearGradient|main|mark|menu|meter|nav|ol|optgroup|option|output|p|path|pattern|picture|polygon|polyline|pre|progress|rect|section|select|small|source|span|stop|strong|sub|summary|sup|svg|table|tbody|td|template|text|textarea|tfoot|th|thead|time|tr|tspan|u|ul|use|video';
const MARKUP_IN = new RegExp(
  String.raw`(?<!\$)<((?:${TAGS})|[a-z]+-[\w-]+|[A-Z][\w.]*)(?=[\s/>])[^<>]*>|\bcreateElement(?:NS)?\(\s*(?:[^,]+,\s*)?['"]([\w-]+)['"]|\bh\(\s*['"]([\w-]+)['"]`,
  'gu',
);
const VARIANT =
  /^(?:export\s+)?const\s+([A-Z][A-Z\d_]{2,})\s*=\s*(?:Object\.freeze\(\s*|new\s+(?:Set|Map)\(\s*)?([{[])/gmu;
const UNION = /^(?:export\s+)?type\s+(\w+)\s*=\s*((?:\s*\|?\s*['"][\w-]+['"]){2,})/gmu;
const ENUM = /^(?:export\s+)?(?:const\s+)?enum\s+(\w+)\s*\{/gmu;
const INLINE =
  /\bstyle\s*=\s*["'{]|\.style\.\w+\s*=|\.style\.setProperty\(|setAttribute\(\s*['"]style['"]|\.style\.cssText\s*=/gu;
const ARBITRARY = /\b[\w:-]+-\[(#[\da-f]{3,8}|-?\d*\.?\d+(?:px|rem|em))\]/giu;
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/giu;

const unquoted = (text) =>
  text.replaceAll(
    /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/gu,
    (m) => `'${' '.repeat(m.length - 2)}'`,
  );
const SPREAD = /\.\.\.\s*(?:Object\.(?:values|keys)\(\s*)?([A-Z][A-Z\d_]*)\b/gu;

function keysAt(text, index, spreads = new Map()) {
  const plain = unquoted(text.slice(index));
  const close = plain[0] === '{' ? '}' : ']';
  let depth = 0;
  let end = 0;
  for (; end < plain.length; end += 1) {
    depth += plain[end] === plain[0] ? 1 : plain[end] === close ? -1 : 0;
    if (depth === 0) {
      break;
    }
  }
  const body = plain.slice(1, end);
  let level = 0;
  let parts = 1;
  for (const char of body) {
    level += '{[('.includes(char) ? 1 : ')]}'.includes(char) ? -1 : 0;
    parts += char === ',' && level === 0 ? 1 : 0;
  }
  const spread = [...body.matchAll(SPREAD)].reduce(
    (sum, m) => sum + (spreads.has(m[1]) ? spreads.get(m[1]) - 1 : 0),
    0,
  );
  return body.trim() ? parts - (/,\s*$/u.test(body) ? 1 : 0) + spread : 0;
}

const VISUAL_NAME =
  /PATTERN|MODE|TONE|SIZE|STATE|STATUS|KIND|VARIANT|COLOU?R|THEME|ICON|SHAPE|STYLE|TIER|GRADE|MARK|BADGE|CHIP|LABEL|PALETTE|SCALE|MOTION|LAYOUT|LEGEND|FILTER|RANGE|SCOPE|VIEW|WIDTH|SHADE|PATH|EFFECT|LOGO|ORB/u;
const VISUAL_TYPE =
  /pattern|mode|tone|size|state|status|kind|variant|colou?r|theme|icon|shape|style|tier|grade|mark|badge|chip|palette|scale|motion|layout|intent|appearance|density/iu;
const VISUAL_VALUE =
  /#[\da-f]{3,8}\b|var\(--|['"]--[\w-]+['"]\s*:|\d(px|rem|em)\b|\b(light|dark|class|tone|colou?r|icon|svg)\b/iu;

function isVisualMap(name, text, start) {
  const body = text.slice(start, start + 2000);
  return (
    VISUAL_NAME.test(name) ||
    VISUAL_VALUE.test(body.slice(0, body.indexOf(';') === -1 ? 2000 : body.indexOf(';'))) ||
    new RegExp(String.raw`\$\{[^}]*\b${name}\b(?!\.length\b)`, 'u').test(text)
  );
}

const codeOnly = (text) =>
  text.replaceAll(/\/\*[\s\S]*?\*\/|(?<=^|[\s;])\/\/[^\n]*|\(\?<[\w$]+>/gmu, (m) => m.replaceAll(/[^\n]/gu, ' '));

const BUILT = /\bcreateElement(?:NS)?\(\s*(?:[^,()]+,\s*)?[a-z_$][\w$]*\s*\)/gu;
const MAKER =
  /\bfunction\s+([\w$]+)\s*\(|\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/gu;
const nameList = (names) => [...names].map((name) => name.replaceAll('$', String.raw`\$`)).join('|');
const callsOf = (names) => (names.size > 0 ? new RegExp(String.raw`(?<![\w$.])(${nameList(names)})\(`, 'gu') : null);

const namedImportsOf = (text) =>
  [...codeOnly(text).matchAll(/\bimport\s*\{([^}]*)\}\s*from\b/gu)].flatMap((m) =>
    m[1]
      .split(',')
      .map((one) => one.trim().split(/\s+as\s+/u))
      .filter(([name]) => name)
      .map(([name, local]) => [name, local ?? name]),
  );

export function buildersOf(text) {
  const code = codeOnly(text);
  const makers = [...code.matchAll(MAKER)].map((m) => ({ index: m.index, name: m[1] ?? m[2] }));
  const out = new Set();
  for (const m of code.matchAll(BUILT)) {
    const maker = makers.findLast((one) => one.index < m.index);
    if (maker) {
      out.add(maker.name);
    }
  }
  return out;
}

function codeItems(file, text, { builders = new Set(), parts = new Set(), exported = new Set() } = {}) {
  const items = [];
  const starts = [...text.matchAll(PART)].map((m) => ({
    index: m.index,
    name: m[1] ?? m[2] ?? m[3],
    out: m[0].startsWith('export'),
  }));
  const wholeFile = /\.(vue|svelte|astro|html?)$/iu.test(file);
  if (wholeFile) {
    starts.splice(0, starts.length, { index: 0, name: path.basename(file).replace(/\.\w+$/u, '') });
  }
  const built =
    builders.size > 0
      ? new RegExp(String.raw`(?<![\w$.])(?:${nameList(builders)})\(\s*['"]([a-z][\w-]*)['"]`, 'gu')
      : null;
  const chunks = starts.map(({ index, name, out }, n) => {
    const raw = text.slice(index, starts[n + 1]?.index ?? text.length);
    const code = wholeFile ? raw : codeOnly(raw);
    const tags = [
      ...[...code.matchAll(MARKUP_IN)].map((m) => (m[1] ?? m[2] ?? m[3]).toLowerCase()),
      ...(built ? [...code.matchAll(built)].map((m) => m[1].toLowerCase()) : []),
    ];
    return { index, name, out, code, tags, found: tags.length > 0 };
  });
  const outside = namedImportsOf(text)
    .filter(([name]) => parts.has(name))
    .map(([, local]) => local);
  for (let grew = !wholeFile; grew;) {
    grew = false;
    const calls = callsOf(new Set([...outside, ...chunks.filter((one) => one.found).map((one) => one.name)]));
    for (const one of chunks) {
      if (!one.found && calls && [...one.code.matchAll(calls)].some((m) => m[1] !== one.name)) {
        one.found = true;
        grew = true;
      }
    }
  }
  for (const { index, name, out, tags, found } of chunks) {
    if (!found) {
      continue;
    }
    if (out) {
      exported.add(name);
    }
    items.push({
      kind: 'component',
      file,
      line: lineAt(text, index),
      name,
      fingerprint: tags.length >= 6 ? hash(tags.join(' ')) : undefined,
    });
  }
  const spreads = new Map();
  for (const m of text.matchAll(VARIANT)) {
    const count = keysAt(text, m.index + m[0].length - 1, spreads);
    spreads.set(m[1], count);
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

export function census(root, { exclude = [] } = {}) {
  const all = filesOf(root).filter(
    (file) => !IGNORED.test(file) && !SKIPPED.test(file) && !exclude.some((re) => re.test(file)),
  );
  const known = new Set(all);
  const files = [];
  const items = [];
  const read = [];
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
    read.push({ file, sort, text: readFileSync(full, 'utf8') });
  }
  const builders = new Set();
  for (const one of read.filter((each) => each.sort !== 'style')) {
    for (const name of buildersOf(one.text)) {
      builders.add(name);
    }
  }
  const builds = callsOf(builders);
  const ui = read.filter(
    ({ sort, text }) =>
      sort !== 'script' || UI_SIGNALS.some((re) => re.test(text)) || (builds && codeOnly(text).search(builds) !== -1),
  );
  const parts = new Set();
  for (const { file, sort, text } of ui) {
    if (sort !== 'style') {
      codeItems(file, text, { builders, exported: parts });
    }
  }
  for (const { file, sort, text } of ui) {
    const found = sort === 'style' ? styleItems(file, text) : codeItems(file, text, { builders, parts });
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
