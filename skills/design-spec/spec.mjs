#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { census } from '../ui-census/census.mjs';
import { configOf, excludeOf } from '../ui-census/config.mjs';
import { isSkipped, listFiles, readText } from './files.mjs';
import { identityOf, motionOf, wordsOf } from './expression.mjs';
import { grade } from './grade.mjs';
import { infer } from './infer.mjs';
import { assetsOf, partsOf } from './parts.mjs';
import { reportOf } from './report.mjs';
import { sectionsOf } from './sections.mjs';
import { lineWidth, stableJson } from './stable.mjs';
import { detectStacks } from './stacks.mjs';
import {
  TOKEN_PATH,
  isTokenJson,
  readAndroidXml,
  readCli,
  readColorset,
  readCsharp,
  readCss,
  readDart,
  readGoRust,
  readKotlinJava,
  readMarkup,
  readPython,
  readScript,
  readSwift,
  readTokenJson,
  readXaml,
  themeMarks,
} from './values.mjs';

export const SPEC_VERSION = 3;
const STYLE = /\.(css|scss|sass|less|styl|pcss|qss)$/u;
const MARKUP = /\.(html?|vue|svelte|astro)$/u;
const SCRIPT = /\.(m?[jt]s|cjs|[jt]sx)$/u;
const REPORTISH = /(^|\/)(coverage|reports?|docs\/design)\//u;
export const NOT_PRODUCT =
  /(^|\/)(docs?|tests?|__tests__|__mocks__|spec|specs|fixtures?|examples?|samples?|mocks?|e2e|cypress|playwright|benchmarks?|storybook-static|vendor|third[-_]party)\/|\.(test|spec|e2e|stories)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$/iu;
const DOCS =
  /(^|\/)(DESIGN|STYLE[-_ ]?GUIDE|BRAND(ING)?|DESIGN[-_]SYSTEM|UI[-_]GUIDELINES)\.md$|(^|\/)docs\/(design|ui|brand)\/[^/]+\.md$|(^|\/)\.storybook\/main\.[cm]?[jt]s$/iu;

const has = (set, ...names) => names.some((name) => set.has(name));

function readValues(file, text, surfaces, out, cliStats, repo) {
  const tailwind = repo.has('tailwind');
  const script = (f, t, o, options = {}) =>
    readScript(f, t, o, { ...options, tailwind, canvas: surfaces.has('canvas') });
  const tokenFile = TOKEN_PATH.test(file);
  if (STYLE.test(file)) {
    readCss(file, text, out);
  } else if (MARKUP.test(file)) {
    readMarkup(file, text, out, script);
  } else if (SCRIPT.test(file) && (tokenFile || has(surfaces, 'web', 'tailwind', 'canvas', 'tui'))) {
    script(file, text, out);
  } else if (/(^|\/)res\/[^/]+\/[^/]+\.xml$/u.test(file)) {
    readAndroidXml(file, text, out);
  } else if (/\.(kt|java)$/u.test(file) && (tokenFile || has(surfaces, 'compose', 'android'))) {
    readKotlinJava(file, text, out);
  } else if (file.endsWith('.swift') && (tokenFile || has(surfaces, 'swiftui', 'uikit'))) {
    readSwift(file, text, out);
  } else if (file.endsWith('.colorset/Contents.json')) {
    readColorset(file, text, out);
  } else if (/\.(xaml|axaml)$/u.test(file)) {
    readXaml(file, text, out);
  } else if (file.endsWith('.cs') && (tokenFile || has(surfaces, 'xaml', 'winforms'))) {
    readCsharp(file, text, out);
  } else if (file.endsWith('.py') && has(surfaces, 'tk', 'qt')) {
    readPython(file, text, out);
  } else if (file.endsWith('.py') && has(surfaces, 'cli', 'tui')) {
    readPython(file, text, out, { cliOnly: true });
  } else if (file.endsWith('.dart') && (tokenFile || surfaces.has('flutter'))) {
    readDart(file, text, out);
  } else if (/\.(go|rs)$/u.test(file) && has(surfaces, 'cli', 'tui')) {
    readGoRust(file, text, out);
  } else if (file.endsWith('.json') && isTokenJson(file)) {
    readTokenJson(file, text, out);
  }
  if (has(surfaces, 'cli', 'tui')) {
    cliStats.push(readCli(file, text));
  }
}

function censusOf(root, exclude) {
  const inventory = census(root, { exclude });
  const of = (kind) => inventory.items.filter((item) => item.kind === kind);
  const duplicates = of('duplicate');
  const inline = of('inline');
  return {
    components: of('component').length,
    rules: of('rule').length,
    duplicates: duplicates.length,
    duplicateSites: duplicates
      .slice(0, 12)
      .map((d) => ({ site: `${d.file}:${d.line}`, text: `${d.name}: ${d.detail}` })),
    inline: inline.length,
    inlineSites: inline.slice(0, 12).map((i) => `${i.file}:${i.line}`),
    parts: of('component')
      .filter((c) => !/(^|\/)(scripts?|tools?)\//u.test(c.file))
      .map((c) => ({
        kind: /\.html?$/u.test(c.file) ? 'page' : 'component',
        name: c.name,
        base: null,
        file: c.file,
        line: c.line,
      })),
  };
}

function commitOf(root) {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export function designSpec(root, { now = new Date(), progress = () => {} } = {}) {
  const absolute = path.resolve(root);
  const all = listFiles(absolute);
  const exclude = [...excludeOf(configOf(absolute)), NOT_PRODUCT];
  const files = all.filter((file) => !isSkipped(file) && !exclude.some((re) => re.test(file)));
  progress({ at: 'list', listed: all.length, excluded: all.length - files.length, scanned: files.length });
  const cache = new Map();
  const read = (file) => {
    if (!cache.has(file)) {
      cache.set(file, readText(absolute, file));
    }
    return cache.get(file);
  };
  const stacks = detectStacks(files, read);
  progress({ at: 'stacks', stacks: stacks.map((s) => ({ label: s.label, files: s.files, read: s.read })) });
  const surfacesOf = new Map();
  for (const stack of stacks) {
    for (const file of stack.paths) {
      const set = surfacesOf.get(file) ?? new Set();
      set.add(stack.surface);
      surfacesOf.set(file, set);
    }
  }
  const surfaces = new Set(stacks.map((s) => s.surface));
  const records = [];
  const cliStats = [];
  const marks = [];
  const parts = [];
  let readCount = 0;
  for (const file of files) {
    const own = surfacesOf.get(file) ?? new Set();
    const tokenish = TOKEN_PATH.test(file) || isTokenJson(file) || file.endsWith('.colorset/Contents.json');
    if ((own.size === 0 && !tokenish) || REPORTISH.test(file)) {
      continue;
    }
    const text = read(file);
    if (text === null) {
      continue;
    }
    readCount += 1;
    const before = records.length;
    readValues(file, text, own, records, cliStats, surfaces);
    if (records.length > before) {
      progress({ at: 'read', file, values: records.length - before, read: readCount });
    }
    const found = themeMarks(file, text);
    if (found.length > 0 && (records.length > before || /\.(css|scss|less)$/u.test(file))) {
      marks.push({ file, marks: found });
    }
    if (!own.has('web') || own.size > 1) {
      parts.push(...partsOf(file, text, surfaces));
    }
  }
  progress({ at: 'values', read: readCount, values: records.length, scanned: files.length });
  const web = has(surfaces, 'web', 'tailwind');
  const inventory = web ? censusOf(absolute, exclude) : null;
  progress(
    inventory
      ? { at: 'census', components: inventory.components, rules: inventory.rules, duplicates: inventory.duplicates }
      : { at: 'census', skipped: true },
  );
  if (inventory) {
    parts.push(...inventory.parts);
  }
  const cliFiles = stacks.find((s) => s.surface === 'cli')?.paths ?? [];
  const inferred = infer({ records, marks, cliStats, cliFiles });
  progress({
    at: 'infer',
    tokens: inferred.tokens.length,
    literals: inferred.literals.length,
    near: inferred.nearDuplicates?.length ?? 0,
  });
  const docs = all.filter((file) => DOCS.test(file));
  const drawn = files.filter((file) => has(surfacesOf.get(file) ?? new Set(), 'web', 'tailwind', 'canvas'));
  const visual = stacks.some((s) => s.surface !== 'cli' && s.read);
  const spec = {
    version: SPEC_VERSION,
    name: path.basename(absolute),
    commit: commitOf(absolute),
    generatedAt: now.toISOString(),
    kind:
      stacks.length === 0
        ? 'none'
        : visual && surfaces.has('cli')
          ? 'mixed'
          : visual
            ? 'visual'
            : surfaces.has('cli') || surfaces.has('tui')
              ? 'cli'
              : 'unread',
    files: {
      listed: all.length,
      excluded: all.length - files.length,
      scanned: files.length,
      read: readCount,
      values: records.length,
    },
    stacks: stacks.map(({ paths: _paths, ...rest }) => rest),
    docs,
    ...inferred,
    census: inventory && { ...inventory, parts: undefined },
    parts: summariseParts(parts),
    assets: assetsOf(all),
    identity: identityOf(absolute, all, read, { notProduct: NOT_PRODUCT }),
    motion: motionOf(drawn, read, all),
    words: wordsOf(drawn, read),
  };
  spec.literals = spec.literals.slice(0, 60);
  spec.tokens = spec.tokens.slice(0, 400);
  spec.grade = grade({ stacks, infer: inferred, census: inventory });
  spec.sections = sectionsOf(spec);
  const { letter, score, verdict, checks } = spec.grade;
  progress({
    at: 'grade',
    letter,
    score,
    verdict,
    checks: checks.map((c) => ({ title: c.title, weight: c.weight, score: c.score, status: c.status })),
  });
  return spec;
}

function summariseParts(parts) {
  const seen = new Set();
  const unique = parts.filter((p) => {
    const key = `${p.kind}:${p.name}:${p.file}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  const counts = {};
  for (const p of unique) {
    counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  }
  return { total: unique.length, counts, list: unique.slice(0, 300) };
}

export function writeSpec(spec, outDir, root = path.join(outDir, '..', '..')) {
  mkdirSync(outDir, { recursive: true });
  const json = path.join(outDir, 'design-spec.json');
  const md = path.join(outDir, 'DESIGN-REPORT.md');
  writeFileSync(json, stableJson(spec, lineWidth(root)));
  writeFileSync(md, reportOf(spec));
  return { json, md };
}

const told = (event) => process.stderr.write(`${JSON.stringify({ ...event, t: new Date().toISOString() })}\n`);

function main(argv) {
  const args = argv.slice(2);
  const flag = (name) => args.includes(name);
  const value = (name) => {
    const at = args.indexOf(name);
    return at === -1 ? null : args[at + 1];
  };
  const root = args.find((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--out') ?? '.';
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`Not a folder: ${root}\n`);
    process.exitCode = 2;
    return;
  }
  const spec = designSpec(root, flag('--progress') ? { progress: told } : {});
  if (flag('--json')) {
    process.stdout.write(`${JSON.stringify(spec, null, 2)}\n`);
  } else {
    const out = value('--out') ?? path.join(path.resolve(root), 'docs', 'design');
    const written = writeSpec(spec, out, root);
    const g = spec.grade;
    process.stdout.write(
      `${spec.name}: ${spec.kind}, ${g.letter ?? '-'} ${g.score ?? '-'} (${g.verdict})\n${written.json}\n${written.md}\n`,
    );
  }
  if (flag('--strict') && ['failing', 'unreadable'].includes(spec.grade.verdict)) {
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv);
}
