import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { codebookOf } from './codebook.mjs';

const DELAMAIN = path.resolve(import.meta.dirname, '..', '..', '..');
const load = (rel) => import(pathToFileURL(path.join(DELAMAIN, rel)).href);
const { readMap, goneOf: productionGoneOf } = await load('skills/ticket-swarm/health/architecture/map-reader.mjs');
const { isSource } = await load('skills/ticket-swarm/health/architecture/architecture.mjs');

const COVERAGE = 0.95;
const GONE = 0.02;
const FILE_END =
  /\.(?:[cm]?[jt]sx?|json[5c]?|md|mdx|txt|ya?ml|toml|ini|cfg|conf|lock|xml|html?|s?css|less|svg|vue|svelte|astro|py|rb|go|rs|java|kts?|swift|cs|cpp|hpp|c|h|php|sh|bash|ps1|cmd|bat|sql|graphql|proto|tf)$/u;
const isPath = (span) => !/\s|:\/\/|^[#/<-]/u.test(span) && (span.includes('/') || FILE_END.test(span));
const OTHER = /^other:/iu;
const key = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const listOf = (value) =>
  Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value];
const blank = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

export function jaccard(a, b) {
  const left = new Set(listOf(a).map(key).filter(Boolean));
  const right = new Set(listOf(b).map(key).filter(Boolean));
  if (left.size === 0 && right.size === 0) {
    return 1;
  }
  const both = [...left].filter((one) => right.has(one)).length;
  return both / new Set([...left, ...right]).size;
}

const mapped = (field, value, judged) => {
  const verdict = judged?.[field]?.[key(value)];
  return verdict === undefined ? value : verdict;
};

export function pending(field, answer) {
  return listOf(answer).filter(
    (one) => OTHER.test(String(one)) || (field.values && !field.values.map(key).includes(key(one))),
  );
}

export function fieldScore(field, answer, truth, { root, judged } = {}) {
  if (field.type === 'text') {
    const verdict = judged?.[field.name];
    return { score: verdict === undefined ? null : Number(Boolean(verdict)), blank: blank(answer) };
  }
  const given = listOf(answer)
    .map((one) => mapped(field.name, one, judged))
    .filter((one) => one !== null);
  if (field.type === 'paths') {
    const there = given.every((one) => root && existsSync(path.join(root, one)));
    const want = listOf(truth).map(key);
    const hit = want.length === 0 ? given.length === 0 : given.some((one) => want.includes(key(one)));
    return { score: Number(hit && there), blank: blank(answer) };
  }
  if (field.type === 'set') {
    return { score: jaccard(given, truth), blank: blank(answer) };
  }
  const anyOf = listOf(truth).map(key);
  return { score: Number(given.length > 0 && anyOf.includes(key(given[0]))), blank: blank(answer) };
}

export function scoredFields(axis, truth) {
  if (axis === 'ui') {
    if (!['screen', 'terminal'].includes(key(truth.ui))) {
      return [];
    }
    return key(truth.ui) === 'terminal' ? ['ui', 'stack', 'styling'] : ['ui', 'stack', 'styling', 'themes', 'tokens'];
  }
  if (axis === 'ux') {
    return key(truth.class).startsWith('web') ? ['class'] : [];
  }
  return ['kind', 'devices', 'os', 'ships', 'languages', 'about'];
}

export function readingOf(truth, answer) {
  if (!truth?.readings) {
    return truth;
  }
  const kinds = Object.keys(truth.readings);
  const chosen = kinds.find((kind) => key(kind) === key(listOf(answer?.kind)[0] ?? '')) ?? kinds[0];
  return { ...truth, ...truth.readings[chosen] };
}

export function repoScore(axis, answer, whole, { root, judged, omit = [], only, book = codebookOf() } = {}) {
  const truth = readingOf(whole, answer);
  const names = (only ?? scoredFields(axis, truth)).filter((name) => !omit.includes(name));
  if (names.length === 0) {
    return null;
  }
  const fields = {};
  for (const name of names) {
    const field = book[axis].fields.find((one) => one.name === name);
    fields[name] = fieldScore(field, answer?.[name], truth[name], { root, judged });
  }
  const known = Object.values(fields).filter((one) => one.score !== null);
  const mean = known.length === 0 ? null : known.reduce((sum, one) => sum + one.score, 0) / known.length;
  const wrong = known.filter((one) => !one.blank && one.score === 0).length;
  const blanks = Object.values(fields).filter((one) => one.blank).length;
  const cited = Object.values(answer?.evidence ?? {}).flat();
  const evidence =
    cited.length === 0 ? null : cited.filter((one) => root && existsSync(path.join(root, one))).length / cited.length;
  return { mean, fields, wrong, blanks, evidence };
}

export function trackedOf(root) {
  return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(Boolean);
}

const surfaceAreas = (map) => map.parts.flatMap((part) => part.areas.filter((area) => area.surface || part.surface));

const exactIn = (text, area) =>
  area.files.filter((file) => text.includes(`\`${file}\``) || text.includes(`\`./${file}\``));

const pathSpans = (text) =>
  new Set([...String(text).matchAll(/`([^`\n]+)`/gu)].map((one) => one[1].trim().replace(/^\.\//u, '')).filter(isPath));

const HEADING = /^(#+)\s+(.*?)\s*$/u;
const BULLET = /^[-*]\s+/u;

export function outsideBullets(text) {
  const bullets = [];
  let depth = 0;
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    const heading = HEADING.exec(line);
    if (heading) {
      if (depth > 0 && heading[1].length <= depth) {
        depth = 0;
      }
      if (/^outside$/iu.test(heading[2])) {
        depth = heading[1].length;
      }
      continue;
    }
    if (depth === 0) {
      continue;
    }
    if (BULLET.test(line)) {
      bullets.push(line.replace(BULLET, ''));
    } else if (bullets.length > 0 && line.trim() !== '') {
      bullets[bullets.length - 1] += ` ${line.trim()}`;
    }
  }
  return bullets.map((one) => key(one.replace(/[`*_]/gu, '')));
}

const outsideFree = (text) => {
  let depth = 0;
  return String(text ?? '')
    .split(/\r?\n/u)
    .filter((line) => {
      const heading = HEADING.exec(line);
      if (heading) {
        if (depth > 0 && heading[1].length <= depth) {
          depth = 0;
        }
        if (/^outside$/iu.test(heading[2])) {
          depth = heading[1].length;
        }
      }
      return depth === 0;
    })
    .join('\n');
};

export const goneOf = (text, tracked) => productionGoneOf(outsideFree(text), tracked);

export function goneResidue(text, tracked) {
  const lines = outsideFree(text).split('\n');
  return goneOf(text, tracked).map((span) => ({
    span,
    sentence:
      lines.find((line) =>
        [...line.matchAll(/`([^`\n]+)`/gu)].some((one) => one[1].trim().replace(/^\.\//u, '') === span),
      ) ?? '',
  }));
}

const NOT_WORD = String.raw`[^\p{L}\p{N}]`;
const escaped = (value) => key(value).replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
export const wordIn = (bullet, name) =>
  new RegExp(`(?:^|${NOT_WORD})${escaped(name)}(?:$|${NOT_WORD})`, 'u').test(bullet);

export function mapScore(text, tracked, truth) {
  let map = null;
  try {
    map = readMap(text, tracked);
  } catch {
    map = null;
  }
  const sources = tracked.filter(isSource);
  if (!map || map.parts.length === 0) {
    return { gate: false, reason: 'unread', coverage: 0, gone: [], entry: 0, outside: 0, parts: 0 };
  }
  const unmapped = map.unmapped.filter(isSource);
  const coverage = sources.length === 0 ? 1 : 1 - unmapped.length / sources.length;
  const gone = goneOf(text, tracked);
  const areas = surfaceAreas(map);
  const entries = areas.flatMap((area) => exactIn(text, area)).map(key);
  const named = pathSpans(text).size;
  const goneShare = named === 0 ? null : gone.length / named;
  const entryHits = truth.entries.filter((one) => listOf(one).some((name) => entries.includes(key(name)))).length;
  const bullets = outsideBullets(text);
  const truthNames = truth.outside.flatMap(listOf);
  const matched = truth.outside.map((anyOf) => listOf(anyOf).some((name) => bullets.some((one) => wordIn(one, name))));
  return {
    gate: coverage >= COVERAGE && gone.length === 0,
    gateTwoPercent: coverage >= COVERAGE && (gone.length === 0 || (named > 0 && gone.length / named <= GONE)),
    goneShare,
    coverage,
    gone,
    entry: truth.entries.length === 0 ? null : entryHits / truth.entries.length,
    surplus: Math.max(0, areas.length - truth.entries.length),
    outside: truth.outside.length === 0 ? null : matched.filter(Boolean).length / truth.outside.length,
    missed: truth.outside.filter((_, at) => !matched[at]),
    outsideExtra: bullets.filter((one) => !truthNames.some((name) => wordIn(one, name))).length,
    parts: map.parts.length,
  };
}

export function armScore(repos) {
  const scored = repos.filter((one) => one && one.mean !== null);
  if (scored.length === 0) {
    return null;
  }
  const mean = scored.reduce((sum, one) => sum + one.mean, 0) / scored.length;
  const under = scored.filter((one) => one.mean < 0.7).length / scored.length;
  const perField = {};
  for (const repo of scored) {
    for (const [name, one] of Object.entries(repo.fields)) {
      if (one.score !== null) {
        (perField[name] ??= []).push(one.score);
      }
    }
  }
  const fields = Object.fromEntries(
    Object.entries(perField).map(([name, list]) => [name, list.reduce((sum, one) => sum + one, 0) / list.length]),
  );
  return { n: scored.length, mean, under, fields };
}
