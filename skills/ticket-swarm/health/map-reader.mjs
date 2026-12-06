// The reader of the map doc (`docs/MAP.md`, SPEC 5.10): its `##` parts and their areas, the surface, interface
// files and contracts of each, and the tracked files that no area holds.

const BACKTICK = /`(?<span>[^`]+)`(?:\s*[([](?<purpose>[^)\]]+)[)\]])?/gu;
const KEYWORD = /^(?<key>Surface|Interface|Contract):\s*(?<value>.*)$/u;
const AREA = /^[-*+]\s+\*\*(?<name>[^*]+?)\*\*[\s:.—–-]*(?<rest>.*)$/u;
const BULLET = /^[-*+]\s+/u;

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

/** The text with its `Surface:`, `Interface:` and `Contract:` lines read into `into`; returns the other lines. */
function keywords(lines, into) {
  const rest = [];
  for (const line of lines) {
    const match = KEYWORD.exec(line.trim());
    if (!match) {
      rest.push(line);
      continue;
    }
    const { key, value } = match.groups;
    if (key === 'Surface') {
      into.surface = value.trim();
    } else if (key === 'Interface') {
      into.interface.push(value);
    } else {
      into.contracts.push(contractOf(value));
    }
  }
  return rest;
}

/** The text of a bullet with an inline `Surface: …` cut off into `into.surface`. */
function inlineSurface(text, into) {
  const at = text.search(/(?:^|\s)Surface:\s/u);
  if (at < 0) {
    return text;
  }
  const after = text.slice(at).replace(/^\s*Surface:\s*/u, '');
  const end = /[.;](?=\s|$)/u.exec(after);
  into.surface = (end ? after.slice(0, end.index) : after).trim();
  return `${text.slice(0, at)} ${end ? after.slice(end.index + 1) : ''}`.trim();
}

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
  const rest = keywords(paragraphs, into);
  const first = [];
  for (const line of rest) {
    if (line.trim() === '' && first.length > 0) {
      break;
    }
    if (line.trim() !== '' && !line.startsWith('#')) {
      first.push(line.trim());
    }
  }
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
  const purpose = first.join(' ').replace(/`/gu, '');
  return { name, purpose, surface: into.surface, interfaceFiles, contracts: into.contracts, areas };
}

/**
 * The parts and areas of the map doc `text` over the repo's `trackedFiles`, and the tracked files that no area
 * holds. A doc with no `##` part gives no parts.
 * @param {string} text
 * @param {string[]} trackedFiles
 * @returns {{ parts: Array<{ name: string, purpose: string, surface: string | null, interfaceFiles: string[],
 *   contracts: Array<{ kind: string, where: string, for: string }>, areas: Array<{ name: string, purpose: string,
 *   surface: string | null, entry: string | null, files: string[], purposes: Record<string, string> }> }>,
 *   unmapped: string[] }}
 */
export function readMap(text, trackedFiles) {
  const tracked = [...trackedFiles];
  const set = new Set(tracked);
  const taken = new Set();
  const parts = sections(String(text ?? '')).map((section) => partOf(section, tracked, set, taken));
  return { parts, unmapped: tracked.filter((file) => !taken.has(file)) };
}
