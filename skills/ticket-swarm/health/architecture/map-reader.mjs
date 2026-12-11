// The reader of the map doc (`docs/MAP.md`, SPEC 5.10): its `##` parts and their areas, the surface, tier, interface
// files and contracts of each, the systems of its `## Outside` section, and the tracked files that no area holds.

import path from 'node:path';

const BACKTICK = /`(?<span>[^`]+)`(?:\s*[([](?<purpose>[^)\]]+)[)\]])?/gu;
const KEYWORD = /^(?<key>Surface|Interface|Contract|Tier):\s*(?<value>.*)$/u;
const AREA = /^[-*+]\s+\*\*(?<name>[^*]+?)\*\*[\s:.—–-]*(?<rest>.*)$/u;
const BULLET = /^[-*+]\s+/u;
const KEYS = ['Surface', 'Interface', 'Contract', 'Tier'];
const NEXT_KEY = /(?<=\s)(?:Surface|Interface|Contract|Tier):\s/u;
/** The tiers a part may name, from the user inward; `support` is what is no part of the running product. */
export const TIERS = ['front', 'middle', 'back', 'support'];
/** The `##` section of the systems outside the repo: it is no part. */
const OUTSIDE = /^outside$/iu;
/** A test file: `<stem>.test.<ext>`, `.spec.` or `.e2e.test.`. */
export const TEST_NAME = /^(?<stem>.+?)(?:\.e2e)?\.(?:test|spec)(?<ext>\.[^./]+)$/u;

/** A regular expression of a glob over repo paths: `**` crosses folders, `*` and `?` do not. */
export function globRegex(glob) {
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 2;
    } else if (glob.startsWith('**', i)) {
      source += '.*';
      i += 1;
    } else if (c === '*') {
      source += '[^/]*';
    } else if (c === '?') {
      source += '[^/]';
    } else {
      source += c.replace(/[.+^${}()|[\]\\]/gu, '\\$&');
    }
  }
  return new RegExp(`^${source}$`, 'u');
}

/** The tracked files a path of the doc names: the file, the files under a folder, or those a glob matches. */
export function filesOf(span, tracked, set = new Set(tracked)) {
  const name = span.trim().replace(/^\.\//u, '');
  if (!name || /\s/u.test(name)) {
    return [];
  }
  if (/[*?]/u.test(name)) {
    const regex = globRegex(name);
    return tracked.filter((file) => regex.test(file));
  }
  if (set.has(name)) {
    return [name];
  }
  const folder = name.endsWith('/') ? name : `${name}/`;
  return tracked.filter((file) => file.startsWith(folder));
}

/** The first sentence of a text. */
export function firstSentence(text) {
  const clean = text.trim();
  const end = /[.!?](?=\s|$)/u.exec(clean);
  return end ? clean.slice(0, end.index + 1) : clean;
}

/** `Contract: <kind>, <where>, for <part>`. */
function contractOf(value) {
  const match = /^(?<kind>[^,]+),\s*(?<where>.+?),\s*for\s+(?<part>.+?)\.?$/u.exec(value.trim());
  if (!match) {
    return { kind: value.trim(), where: '', for: '' };
  }
  const { kind, where, part } = match.groups;
  return { kind: kind.trim(), where: where.replaceAll('`', '').trim(), for: part.trim() };
}

/** `text` with the content of its backtick spans blanked, so no keyword or sentence end is found in a path. */
const mask = (text) => text.replace(/`[^`]*`/gu, (span) => `\`${'x'.repeat(span.length - 2)}\``);

function keep(into, key, value) {
  if (key === 'Surface') {
    into.surface = value.trim();
  } else if (key === 'Interface') {
    into.interface.push(value);
  } else if (key === 'Tier') {
    const tier = value
      .trim()
      .toLowerCase()
      .replace(/[^a-z].*$/u, '');
    into.tier = TIERS.includes(tier) ? tier : null;
  } else {
    into.contracts.push(contractOf(value));
  }
}

/** The text with the inline `<key>: …` sentences of `keys` cut off and read into `into`. */
function inline(text, keys, into) {
  const start = new RegExp(`(?:^|\\s)(?<key>${keys.join('|')}):\\s+`, 'u');
  let rest = text;
  for (let found = start.exec(mask(rest)); found; found = start.exec(mask(rest))) {
    const from = found.index + found[0].length;
    const masked = mask(rest).slice(from);
    const stop = /[.;](?=\s|$)/u.exec(masked);
    const next = NEXT_KEY.exec(masked);
    const cut = Math.min(stop?.index ?? masked.length, next?.index ?? masked.length);
    keep(into, found.groups.key, rest.slice(from, from + cut).trim());
    const after = from + cut + (stop?.index === cut ? 1 : 0);
    rest = `${rest.slice(0, found.index)} ${rest.slice(after)}`.trim();
  }
  return rest;
}

/** The text with its `Surface:`, `Interface:` and `Contract:` lines read into `into`; returns the other lines. */
function keywords(lines, into) {
  const rest = [];
  for (const line of lines) {
    const match = KEYWORD.exec(line.trim());
    // A line with a second keyword, or a list that goes on, is read inline with its paragraph.
    if (!match || NEXT_KEY.test(mask(match.groups.value)) || match.groups.value.endsWith(',')) {
      rest.push(line);
      continue;
    }
    keep(into, match.groups.key, match.groups.value);
  }
  return rest;
}

/** The text of a bullet with an inline `Surface: …` cut off into `into.surface`. */
const inlineSurface = (text, into) => inline(text, ['Surface'], into);

/** An area of a bullet: its name, purpose, surface, entry and files, and the purpose of each named file. */
function areaOf(name, lines, tracked, set) {
  const into = { surface: null, interface: [], contracts: [] };
  const text = keywords(lines, into)
    .map((line) => line.trim())
    .join(' ');
  const body = inlineSurface(text, into);
  const files = [];
  const purposes = {};
  let entry = null;
  for (const { groups } of body.matchAll(BACKTICK)) {
    const named = filesOf(groups.span, tracked, set);
    const exact = named.length === 1 && named[0] === groups.span.trim().replace(/^\.\//u, '');
    if (exact && entry === null) {
      entry = named[0];
    }
    if (exact && groups.purpose) {
      purposes[named[0]] = groups.purpose.trim();
    }
    files.push(...named.filter((file) => !files.includes(file)));
  }
  const prose = body.replace(BACKTICK, (_, span) => span).replace(/\s+/gu, ' ');
  return {
    name,
    purpose: firstSentence(prose),
    surface: into.surface,
    entry: entry ?? files[0] ?? null,
    files,
    purposes,
  };
}

/** The sections of the doc: each `##` heading with its lines up to the next one. */
function sections(text) {
  const found = [];
  for (const line of text.split(/\r?\n/u)) {
    const heading = /^##\s+(?<name>.+?)\s*#*\s*$/u.exec(line);
    if (heading && !line.startsWith('###')) {
      found.push({ name: heading.groups.name, lines: [] });
    } else if (found.length > 0) {
      found.at(-1).lines.push(line);
    }
  }
  return found;
}

/** The paragraph lines of a part (before its first bullet) and its bullets, each with its continuation lines. */
function blocks(lines) {
  const paragraphs = [];
  const bullets = [];
  for (const line of lines) {
    if (BULLET.test(line)) {
      bullets.push([line]);
    } else if (bullets.length > 0 && /^\s+\S/u.test(line)) {
      bullets.at(-1).push(line);
    } else if (bullets.length === 0) {
      paragraphs.push(line);
    } else if (line.trim() !== '') {
      paragraphs.push(line);
    }
  }
  return { paragraphs, bullets };
}

/** A part of a `##` section. A file goes to the first area that names it. */
function partOf({ name, lines }, tracked, set, taken) {
  const { paragraphs, bullets } = blocks(lines);
  const into = { surface: null, interface: [], contracts: [] };
  const blocked = [[]];
  for (const line of keywords(paragraphs, into)) {
    if (line.trim() === '') {
      blocked.push([]);
    } else if (!line.startsWith('#')) {
      blocked.at(-1).push(line.trim());
    }
  }
  // Every block is read for its keywords; the first with text left is the purpose.
  const first = blocked.map((block) => inline(block.join(' '), KEYS, into)).find(Boolean) ?? '';
  const interfaceFiles = [];
  for (const value of into.interface) {
    const spans = [...value.matchAll(/`([^`]+)`/gu)].map((m) => m[1]);
    for (const span of spans.length > 0 ? spans : value.split(',')) {
      interfaceFiles.push(...filesOf(span, tracked, set).filter((file) => !interfaceFiles.includes(file)));
    }
  }
  const areas = [];
  for (const bullet of bullets) {
    const match = AREA.exec(bullet[0].trim());
    if (!match) {
      continue;
    }
    const area = areaOf(
      match.groups.name.replace(/[:.]$/u, '').trim(),
      [match.groups.rest, ...bullet.slice(1)],
      tracked,
      set,
    );
    area.files = area.files.filter((file) => !taken.has(file));
    for (const file of area.files) {
      taken.add(file);
    }
    if (area.entry !== null && !area.files.includes(area.entry)) {
      area.entry = area.files[0] ?? null;
    }
    areas.push(area);
  }
  const purpose = first.replace(/`/gu, '');
  return {
    name,
    purpose,
    surface: into.surface,
    tier: into.tier ?? null,
    interfaceFiles,
    contracts: into.contracts,
    areas,
  };
}

/** The code names after `<key>:` in `text`, as far as the end of its sentence, and the text without them. */
function listed(text, key) {
  const masked = mask(text);
  const found = new RegExp(`(?:^|\\s)${key}s?:\\s+`, 'u').exec(masked);
  if (!found) {
    return { names: [], rest: text };
  }
  const from = found.index + found[0].length;
  const stop = /[.;](?=\s|$)/u.exec(masked.slice(from));
  const end = from + (stop?.index ?? masked.length - from);
  const names = [...text.slice(from, end).matchAll(/`([^`]+)`/gu)].map((m) => m[1].trim());
  return { names, rest: `${text.slice(0, found.index)} ${text.slice(end + 1)}`.trim() };
}

/** The parts after `Used by:` in `text`, as far as the end of its sentence, and the text without them. */
function usedBy(text) {
  const found = /(?:^|\s)Used by:\s+(?<parts>[^.;]*)[.;]?/u.exec(text);
  if (!found) {
    return { parts: [], rest: text };
  }
  const parts = found.groups.parts
    .split(/,|\sand\s/u)
    .map((one) => one.trim())
    .filter(Boolean);
  return { parts, rest: `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`.trim() };
}

/** The words after `<key>:` in `text`, as far as the end of its sentence, and the text without them. */
function said(text, key) {
  const found = new RegExp(`(?:^|\\s)${key}:\\s+(?<value>[^.;]*)[.;]?`, 'u').exec(text);
  if (!found) {
    return { value: null, rest: text };
  }
  const rest = `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`.trim();
  return { value: found.groups.value.replace(/`/gu, '').trim() || null, rest };
}

/** The kinds of operation on a system outside the repo, by the key that lists them in the map doc. */
const OPERATIONS = [
  ['Read', 'read'],
  ['Change', 'change'],
  ['Hard to undo', 'hard'],
];

/**
 * The systems of the `## Outside` section: each bullet is one, with its purpose, the commands the code runs to reach
 * it (`Commands: \`gh\``), the packages it imports for it (`Packages: \`pg\``), and the parts that reach it in a way
 * the code does not show, such as a command whose name is in a config (`Used by: Runner, Providers`). Its interface is
 * the operations the code runs on it, by kind (`Reads:`, `Changes:` and `Hard to undo:`, each with code names), the one
 * part that is meant to reach it (`Door: Board`), and what comes in from it that the repo does not write
 * (`Brings in: issue text that anyone can write`). What it is there for follows: `Role:` with one or more of the
 * roles of a dependency (`Role: product, storage`), and `Why:` with the reason the repo relies on it, in one
 * sentence.
 */
function outsideOf({ lines }) {
  const systems = [];
  for (const bullet of blocks(lines).bullets) {
    const match = AREA.exec(bullet[0].trim());
    if (!match) {
      continue;
    }
    let text = [match.groups.rest, ...bullet.slice(1)].map((line) => line.trim()).join(' ');
    const take = (key) => {
      const found = listed(text, key);
      text = found.rest;
      return found.names;
    };
    const say = (key) => {
      const found = said(text, key);
      text = found.rest;
      return found.value;
    };
    const commands = take('Command');
    const packages = take('Package');
    const operations = OPERATIONS.flatMap(([key, kind]) => take(key).map((name) => ({ name, kind })));
    const door = say('Door');
    const brings = say('Brings in');
    const roles = (say('Role') ?? '')
      .split(/,|\sand\s/u)
      .map((one) => one.trim().toLowerCase())
      .filter(Boolean);
    const why = say('Why');
    const users = usedBy(text);
    systems.push({
      name: match.groups.name.replace(/[:.]$/u, '').trim(),
      purpose: firstSentence(users.rest.replace(/`/gu, '').replace(/\s+/gu, ' ')),
      commands,
      packages,
      usedBy: users.parts,
      operations,
      door,
      brings,
      roles,
      why,
    });
  }
  return systems;
}

const dashes = (name) => name.split('-');
const stemOf = (file) => path.posix.basename(file, path.posix.extname(file));
const isTest = (file) => TEST_NAME.test(path.posix.basename(file));

/** The number of leading dash segments that two stems share. */
function shared(a, b) {
  const [x, y] = [dashes(a), dashes(b)];
  const at = x.findIndex((segment, i) => segment !== y[i]);
  return at < 0 ? x.length : at;
}

/**
 * The file that the test `file` tests, among the files beside it: the one of its name, else of the start or the end
 * of its name, else the mapped one with the closest name. Null with no file beside it.
 */
function testedBy(file, siblings, areaOfFile) {
  const { stem, ext } = TEST_NAME.exec(path.posix.basename(file)).groups;
  const words = dashes(stem);
  const names = [
    ...words.map((_, i) => words.slice(0, words.length - i).join('-')),
    ...words.slice(1).map((_, i) => words.slice(i + 1).join('-')),
  ];
  for (const name of names) {
    const named = siblings.filter((other) => stemOf(other) === name);
    const found = named.find((other) => path.posix.extname(other) === ext) ?? named[0];
    if (found) {
      return found;
    }
  }
  const mapped = siblings.filter((other) => areaOfFile.has(other));
  return mapped.toSorted((a, b) => shared(stem, stemOf(b)) - shared(stem, stemOf(a)))[0] ?? null;
}

/** Puts each test file that no area names into the area of the file it tests. */
function placeTests(parts, tracked, taken) {
  const areaOfFile = new Map(parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((f) => [f, area]))));
  const beside = new Map();
  for (const file of tracked.filter((one) => !isTest(one))) {
    const dir = path.posix.dirname(file);
    beside.set(dir, [...(beside.get(dir) ?? []), file]);
  }
  for (const file of tracked.filter((one) => isTest(one) && !taken.has(one))) {
    const area = areaOfFile.get(testedBy(file, beside.get(path.posix.dirname(file)) ?? [], areaOfFile));
    if (area) {
      area.files.push(file);
      taken.add(file);
    }
  }
}

/** The end of a source, doc or config file name: a dotted code name such as `process.env` has none of these. */
const FILE_END =
  /\.(?:[cm]?[jt]sx?|json[5c]?|md|mdx|txt|ya?ml|toml|ini|cfg|conf|lock|xml|html?|s?css|less|svg|vue|svelte|astro|py|rb|go|rs|java|kts?|swift|cs|cpp|hpp|c|h|php|sh|bash|ps1|cmd|bat|sql|graphql|proto|tf)$/u;

/** A backtick span that is a path and no command, route or code name. */
const isPath = (span) => !/\s|:\/\/|^[#/<-]/u.test(span) && (span.includes('/') || FILE_END.test(span));

/**
 * The paths that a part of the map doc `text` names and no tracked file has: no file, folder or glob, and no file
 * whose path ends with it.
 * @param {string} text
 * @param {string[]} tracked
 */
export function goneOf(text, tracked) {
  const set = new Set(tracked);
  const spans = sections(String(text ?? '')).flatMap(({ lines }) =>
    [...lines.join('\n').matchAll(/`([^`\n]+)`/gu)].map((m) => m[1].trim().replace(/^\.\//u, '')),
  );
  const there = (span) =>
    filesOf(span, tracked, set).length > 0 || tracked.some((file) => `/${file}`.includes(`/${span}`));
  return [...new Set(spans)].filter((span) => isPath(span) && !there(span));
}

/**
 * The parts and areas of the map doc `text` over the repo's `trackedFiles`, and the tracked files that no area
 * holds. A doc with no `##` part gives no parts.
 * @param {string} text
 * @param {string[]} trackedFiles
 * @returns {{ parts: Array<{ name: string, purpose: string, surface: string | null, interfaceFiles: string[],
 *   contracts: Array<{ kind: string, where: string, for: string }>, areas: Array<{ name: string, purpose: string,
 *   surface: string | null, entry: string | null, files: string[], purposes: Record<string, string> }> }>,
 *   outside: Array<{ name: string, purpose: string, commands: string[], packages: string[], usedBy: string[],
 *     operations: Array<{ name: string, kind: 'read' | 'change' | 'hard' }>, door: string | null,
 *     brings: string | null, roles: string[], why: string | null }>, unmapped: string[] }}
 */
export function readMap(text, trackedFiles) {
  const tracked = [...trackedFiles];
  const set = new Set(tracked);
  const taken = new Set();
  const all = sections(String(text ?? ''));
  const parts = all.filter((one) => !OUTSIDE.test(one.name)).map((section) => partOf(section, tracked, set, taken));
  placeTests(parts, tracked, taken);
  const outside = all.filter((one) => OUTSIDE.test(one.name)).flatMap(outsideOf);
  return { parts, outside, unmapped: tracked.filter((file) => !taken.has(file)) };
}
