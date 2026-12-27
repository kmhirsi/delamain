import path from 'node:path';

export const MAP_PLACEHOLDER = 'Add key modules and feature folders here as the codebase grows.';

const BACKTICK = /`(?<span>[^`]+)`(?:\s*[([](?<purpose>[^)\]]+)[)\]])?/gu;
const KEYWORD = /^(?<key>Surface|Interface|Contract|Tier):\s*(?<value>.*)$/u;
const AREA = /^[-*+]\s+\*\*(?<name>[^*]+?)\*\*[\s:.—–-]*(?<rest>.*)$/u;
const BULLET = /^[-*+]\s+/u;
const KEYS = ['Surface', 'Interface', 'Contract', 'Tier'];
const NEXT_KEY = /(?<=\s)(?:Surface|Interface|Contract|Tier):\s/u;
export const TIERS = ['front', 'middle', 'back', 'assets', 'support'];
const OUTSIDE = /^outside$/iu;
export const TEST_NAME = /^(?<stem>.+?)(?:\.e2e)?\.(?:test|spec)(?<ext>\.[^./]+)$/u;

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

const inOrder = new WeakMap();

function ordered(tracked) {
  if (!inOrder.has(tracked)) {
    const already = tracked.every((file, at) => at === 0 || tracked[at - 1] <= file);
    inOrder.set(tracked, already ? tracked : tracked.toSorted((a, b) => (a < b ? -1 : Number(a > b))));
  }
  return inOrder.get(tracked);
}

function firstAt(tracked, text) {
  let [low, high] = [0, tracked.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (tracked[mid] < text) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}

export function startingWith(prefix, tracked) {
  const names = ordered(tracked);
  const from = firstAt(names, prefix);
  let to = from;
  while (to < names.length && names[to].startsWith(prefix)) {
    to += 1;
  }
  return names.slice(from, to);
}

export function filesOf(span, tracked, set = new Set(tracked)) {
  const name = span.trim().replace(/^\.\//u, '');
  if (!name || /\s/u.test(name)) {
    return [];
  }
  if (/[*?]/u.test(name)) {
    const regex = globRegex(name);
    return startingWith(name.slice(0, name.search(/[*?]/u)), tracked).filter((file) => regex.test(file));
  }
  if (set.has(name)) {
    return [name];
  }
  return startingWith(name.endsWith('/') ? name : `${name}/`, tracked);
}

export function firstSentence(text) {
  const clean = text.trim();
  const end = /[.!?](?=\s|$)/u.exec(clean);
  return end ? clean.slice(0, end.index + 1) : clean;
}

function contractOf(value) {
  const match = /^(?<kind>[^,]+),\s*(?<where>.+?),\s*for\s+(?<part>.+?)\.?$/u.exec(value.trim());
  if (!match) {
    return { kind: value.trim(), where: '', for: '' };
  }
  const { kind, where, part } = match.groups;
  return { kind: kind.trim(), where: where.replaceAll('`', '').trim(), for: part.trim() };
}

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

function keywords(lines, into) {
  const rest = [];
  for (const line of lines) {
    const match = KEYWORD.exec(line.trim());
    if (!match || NEXT_KEY.test(mask(match.groups.value)) || match.groups.value.endsWith(',')) {
      rest.push(line);
      continue;
    }
    keep(into, match.groups.key, match.groups.value);
  }
  return rest;
}

const inlineSurface = (text, into) => inline(text, ['Surface'], into);

function areaOf(name, lines, tracked, set) {
  const into = { surface: null, interface: [], contracts: [] };
  const text = keywords(lines, into)
    .map((line) => line.trim())
    .join(' ');
  const body = inlineSurface(text, into);
  const files = new Set();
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
    for (const file of named) {
      files.add(file);
    }
  }
  const prose = body.replace(BACKTICK, (_, span) => span).replace(/\s+/gu, ' ');
  return {
    name,
    purpose: firstSentence(prose),
    surface: into.surface,
    entry: entry ?? [...files][0] ?? null,
    files: [...files],
    purposes,
  };
}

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

function said(text, key) {
  const found = new RegExp(`(?:^|\\s)${key}:\\s+(?<value>[^.;]*)[.;]?`, 'u').exec(text);
  if (!found) {
    return { value: null, rest: text };
  }
  const rest = `${text.slice(0, found.index)} ${text.slice(found.index + found[0].length)}`.trim();
  return { value: found.groups.value.replace(/`/gu, '').trim() || null, rest };
}

const OPERATIONS = [
  ['Read', 'read'],
  ['Change', 'change'],
  ['Hard to undo', 'hard'],
];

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

function shared(a, b) {
  const [x, y] = [dashes(a), dashes(b)];
  const at = x.findIndex((segment, i) => segment !== y[i]);
  return at < 0 ? x.length : at;
}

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

function placeTests(parts, tracked, taken) {
  const areaOfFile = new Map(parts.flatMap((part) => part.areas.flatMap((area) => area.files.map((f) => [f, area]))));
  const beside = new Map();
  for (const file of tracked.filter((one) => !isTest(one))) {
    const dir = path.posix.dirname(file);
    if (beside.has(dir)) {
      beside.get(dir).push(file);
    } else {
      beside.set(dir, [file]);
    }
  }
  for (const file of tracked.filter((one) => isTest(one) && !taken.has(one))) {
    const area = areaOfFile.get(testedBy(file, beside.get(path.posix.dirname(file)) ?? [], areaOfFile));
    if (area) {
      area.files.push(file);
      taken.add(file);
    }
  }
}

const FILE_END =
  /\.(?:[cm]?[jt]sx?|json[5c]?|md|mdx|txt|ya?ml|toml|ini|cfg|conf|lock|xml|html?|s?css|less|svg|vue|svelte|astro|py|rb|go|rs|java|kts?|swift|cs|cpp|hpp|c|h|php|sh|bash|ps1|cmd|bat|sql|graphql|proto|tf)$/u;

const isPath = (span) => !/\s|:\/\/|^[#/<-]/u.test(span) && (span.includes('/') || FILE_END.test(span));

export function goneOf(text, tracked) {
  const set = new Set(tracked);
  const spans = sections(String(text ?? ''))
    .filter(({ name }) => !OUTSIDE.test(name))
    .flatMap(({ lines }) =>
      [...lines.join('\n').matchAll(/`([^`\n]+)`/gu)].map((m) => m[1].trim().replace(/^\.\//u, '')),
    );
  const there = (span) =>
    filesOf(span, tracked, set).length > 0 || tracked.some((file) => `/${file}`.includes(`/${span}`));
  return [...new Set(spans)].filter((span) => isPath(span) && !there(span));
}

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
