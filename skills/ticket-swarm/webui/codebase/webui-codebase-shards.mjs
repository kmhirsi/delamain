// The sharded map: a script skeleton, cheap shard runs that each place 40 to 80 files, a script merge,
// and one top run that names and orders the parts. The script writes every path, so no run can drop
// or invent one (docs/discovery-study/plan-cheap-map-swarm.md, arm S).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isSource } from '../../health/architecture-record.mjs';

export const SHARD_MIN = 40;
export const SHARD_MAX = 80;

const under = (folder) => (file) => folder === '' || file.startsWith(`${folder}/`);
const child = (folder, file) => {
  const rest = folder === '' ? file : file.slice(folder.length + 1);
  return rest.includes('/') ? (folder === '' ? '' : `${folder}/`) + rest.slice(0, rest.indexOf('/')) : null;
};

// Candidate parts by folder: a folder with more than SHARD_MAX source files splits into its subfolders,
// and the files right in it form a group of their own.
function groupsOf(files, folder = '') {
  if (files.length <= SHARD_MAX) {
    return [{ folder, files }];
  }
  const direct = [];
  const kids = new Map();
  for (const file of files) {
    const kid = child(folder, file);
    if (kid === null) {
      direct.push(file);
    } else {
      kids.set(kid, [...(kids.get(kid) ?? []), file]);
    }
  }
  if (kids.size === 1 && direct.length === 0) {
    const [[kid, only]] = [...kids];
    return groupsOf(only, kid);
  }
  const out = direct.length > 0 ? [{ folder, files: direct }] : [];
  for (const [kid, list] of [...kids].toSorted(([a], [b]) => a.localeCompare(b))) {
    out.push(...groupsOf(list, kid));
  }
  return out;
}

const chunks = (files, size) => {
  const n = Math.ceil(files.length / size);
  const each = Math.ceil(files.length / n);
  return Array.from({ length: n }, (_, i) => files.slice(i * each, (i + 1) * each));
};

// A test and the file it tests: a test is in a test folder or has a test mark in its name, and its
// subject is the non-test source file of the same stem and language, the nearest by path when there are more.
const TEST_DIR = /(?:^|\/)(?:tests?|__tests__|specs?)\//iu;
const stemOf = (file) =>
  path.posix
    .basename(file)
    .replace(/\.[^.]+$/u, '')
    .replace(/\.(?:e2e\.)?(?:test|spec)$/iu, '')
    .replace(/_(?:test|spec)$/iu, '')
    .replace(/^test_/iu, '')
    .replace(/(?<=[a-z0-9])(?:Tests?|Spec)$/u, '');
const langOf = (file) => {
  const ext = path.posix.extname(file).toLowerCase();
  return /^\.[mc]?[jt]sx?$/u.test(ext) ? '.js' : ext;
};
const isTestPath = (file) => TEST_DIR.test(file) || stemOf(file) !== path.posix.basename(file).replace(/\.[^.]+$/u, '');
const shared = (a, b) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i;
};

export function subjectsOf(sources) {
  const byStem = new Map();
  for (const file of sources) {
    const key = `${langOf(file)} ${stemOf(file)}`;
    if (!isTestPath(file)) byStem.set(key, [...(byStem.get(key) ?? []), file]);
  }
  const out = new Map();
  for (const file of sources) {
    const found = isTestPath(file) ? byStem.get(`${langOf(file)} ${stemOf(file)}`) : null;
    if (found?.length)
      out.set(
        file,
        found.reduce((best, f) => (shared(f, file) > shared(best, file) ? f : best)),
      );
  }
  return out;
}

// A run that cut one kind of file into numbered areas: "Translations (1 of 4)".
const NUMBERED = /\s*\((?:part\s*)?\d+\s*(?:of|\/)\s*\d+\)\s*$/iu;

// Code committed under a build/ folder is the build's own scripts (bat's build/main.rs, dayjs's
// build/index.js), not its output, so a map places it like any other source.
const BUILD_DIR = /(?<at>^|\/)build\//gu;
export const isMapSource = (file) => isSource(file.replace(BUILD_DIR, '$<at>build_/'));

// The free first step: the source files, the candidate parts by folder, and the shards of 40 to 80 files.
// A test joins its subject's shard (up to SHARD_MAX * 1.5 files), so one run sees both.
export function skeletonOf(tracked) {
  const sources = [...tracked].filter(isMapSource).toSorted((a, b) => a.localeCompare(b));
  const subject = subjectsOf(sources);
  const lead = sources.filter((file) => !subject.has(file));
  const groups = groupsOf(lead).flatMap((group) =>
    group.files.length > SHARD_MAX
      ? chunks(group.files, SHARD_MAX).map((files) => ({ folder: group.folder, files }))
      : [group],
  );
  const shards = [];
  let open = [];
  for (const group of groups) {
    if (open.length >= SHARD_MIN && open.length + group.files.length > SHARD_MAX) {
      shards.push(open);
      open = [];
    }
    for (const file of group.files) {
      open.push(file);
      if (open.length === SHARD_MAX) {
        shards.push(open);
        open = [];
      }
    }
    if (open.length >= SHARD_MIN) {
      shards.push(open);
      open = [];
    }
  }
  if (open.length > 0) {
    if (shards.length > 0 && shards.at(-1).length + open.length <= SHARD_MAX) {
      shards[shards.length - 1] = [...shards.at(-1), ...open];
    } else {
      shards.push(open);
    }
  }
  const home = new Map(shards.flatMap((shard, at) => shard.map((file) => [file, at])));
  const left = [];
  for (const [test, of] of subject) {
    const at = home.get(of);
    if (at !== undefined && shards[at].length < SHARD_MAX * 1.5) {
      shards[at].push(test);
    } else {
      left.push(test);
    }
  }
  if (left.length > 0) {
    shards.push(...chunks(left, SHARD_MAX));
  }
  const parts = groups.map((group) => ({ folder: group.folder || '.', files: group.files.length }));
  const isSrc = new Set(sources);
  const rest = [...tracked].filter((file) => !isSrc.has(file)).toSorted((a, b) => a.localeCompare(b));
  return { sources, parts, shards, rest };
}

// The files that are not source (config, CI, docs, packaging, build scripts, assets), by name only:
// every file when they fit in `limit` lines, else each folder at the deepest level that fits as one
// line ending in `/`, with its count and a few names.
export const REST_LIMIT = 300;

const depthOf = (file) => file.split('/').length - 1;

export function restListing(rest, limit = REST_LIMIT) {
  if (rest.length <= limit) return [...rest];
  const deepest = Math.max(0, ...rest.map(depthOf));
  let best = null;
  for (let d = 0; d <= deepest; d++) {
    const lines = new Map();
    for (const file of rest) {
      const parts = file.split('/');
      const k = parts.length - 1 > d ? `${parts.slice(0, d + 1).join('/')}/` : file;
      lines.set(k, [...(lines.get(k) ?? []), file]);
    }
    if (lines.size > limit && best) break;
    best = lines;
    if (lines.size > limit) break;
  }
  return [...best].map(([k, files]) =>
    k.endsWith('/')
      ? `${k} (${files.length} files, e.g. ${files
          .slice(0, 3)
          .map((f) => f.slice(k.length))
          .join(', ')})`
      : k,
  );
}

// The rest files a reader most needs the text of: manifests, build and deploy files, CI and the README.
const KEY_FILE =
  /^(?:[^/]+\/)?(?:package\.json|Cargo\.toml|pyproject\.toml|go\.mod|composer\.json|Gemfile|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|pom\.xml|Makefile|CMakeLists\.txt|Dockerfile[^/]*|(?:docker-)?compose[^/]*\.ya?ml|README(?:\.[a-z]+)?|build\.rs|[^/]+\.(?:toml|ya?ml))$|^\.github\/workflows\/[^/]+$/iu;
export const REST_KEYS = 14;
export const REST_CHARS = 30_000;

export function restKeysOf(rest) {
  return rest
    .filter((file) => KEY_FILE.test(file))
    .toSorted((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b))
    .slice(0, REST_KEYS);
}

const key = (text) =>
  String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

// The union of the shard answers: a path not tracked is dropped, a file placed twice stays in its
// first area, and an area two shards both name is one area.
export function mergeShards(answers, tracked) {
  const set = new Set(tracked);
  const placed = new Map();
  const areas = [];
  const byName = new Map();
  const dropped = [];
  for (const answer of answers) {
    for (const area of answer?.areas ?? []) {
      const files = [];
      const mine = new Set();
      const add = (file, purpose) => {
        if (placed.has(file) || mine.has(file)) return;
        mine.add(file);
        files.push({ path: file, purpose });
      };
      for (const one of area.files ?? []) {
        const file = String(one?.path ?? one ?? '')
          .trim()
          .replace(/^\.\//u, '')
          .replaceAll('`', '');
        const purpose = String(one?.purpose ?? '').trim();
        // A folder (the rest run lists big folders as one line) stands for its files no area has yet.
        const folder = file.endsWith('/') ? file : `${file}/`;
        if (file.length > 1 && (file.endsWith('/') || !set.has(file)) && tracked.some((t) => t.startsWith(folder))) {
          const inside = tracked.filter((t) => t.startsWith(folder));
          if (inside.length === 0) dropped.push(file);
          for (const t of inside) add(t, '');
          continue;
        }
        if (!set.has(file)) {
          if (file) dropped.push(file);
          continue;
        }
        add(file, purpose);
      }
      if (files.length === 0) continue;
      const name = String(area.name ?? '')
        .replace(NUMBERED, '')
        .trim();
      const k = `${key(area.part)}\n${key(name)}`;
      let into = byName.get(k);
      if (!into) {
        into = {
          id: `a${areas.length + 1}`,
          part: String(area.part ?? '').trim() || 'Other',
          name: name || 'Files',
          purpose: String(area.purpose ?? '').trim(),
          surface: String(area.surface ?? '').trim(),
          entry: null,
          files: [],
        };
        byName.set(k, into);
        areas.push(into);
      }
      if (!into.surface && area.surface) into.surface = String(area.surface).trim();
      const entry = String(area.entry ?? '').trim();
      if (!into.entry && set.has(entry) && files.some((f) => f.path === entry)) into.entry = entry;
      for (const f of files) {
        placed.set(f.path, into.id);
        into.files.push(f);
      }
    }
  }
  const unplaced = tracked.filter((file) => isMapSource(file) && !placed.has(file));
  const outside = mergeOutside(answers.flatMap((answer) => answer?.outside ?? []));
  return { areas, outside, unplaced, dropped: [...new Set(dropped)] };
}

const LISTS = ['packages', 'commands', 'reads', 'changes', 'hardToUndo'];

export function mergeOutside(list) {
  const out = [];
  const byName = new Map();
  for (const one of list) {
    const name = String(one?.name ?? '').trim();
    if (!name) continue;
    let into = byName.get(key(name));
    if (!into) {
      into = { name, what: String(one.what ?? '').trim(), ...Object.fromEntries(LISTS.map((k) => [k, []])) };
      byName.set(key(name), into);
      out.push(into);
    }
    if (!into.what && one.what) into.what = String(one.what).trim();
    for (const k of LISTS) {
      for (const v of one[k] ?? []) {
        const s = String(v).trim();
        if (s && !into[k].includes(s)) into[k].push(s);
      }
    }
  }
  return out;
}

const tick = (file) => `\`${file.replaceAll(' ', '?')}\``;
const sentence = (text) => {
  const s = String(text ?? '')
    .replaceAll('`', '')
    .replace(/\s+/gu, ' ')
    .trim();
  return s && !/[.!?]$/u.test(s) ? `${s}.` : s;
};
const plain = (text) => sentence(text).replace(/[.!?]$/u, '');

// The fewest folders and files that name an area's files: a folder stands for its files when every
// tracked file under it is in the area or on no area, and it holds FOLD_MIN files or more.
export const FOLD_MIN = 5;

function spansOf(area, tracked, owner) {
  const mine = new Set(area.files.map((f) => f.path));
  const free = (file) => mine.has(file) || !owner.has(file);
  const folderOk = new Map();
  const ok = (folder) => {
    if (!folderOk.has(folder)) {
      const inside = tracked.filter(under(folder));
      folderOk.set(folder, inside.length >= FOLD_MIN && inside.every(free));
    }
    return folderOk.get(folder);
  };
  const spans = [];
  const seen = new Set();
  const lead = area.entry ? [area.files.find((f) => f.path === area.entry)] : [];
  for (const f of [...lead, ...area.files.filter((x) => x.path !== area.entry)]) {
    if (f === lead[0]) {
      spans.push(`${tick(f.path)}${f.purpose ? ` (${plain(f.purpose)})` : ''}`);
      continue;
    }
    const parts = f.path.split('/');
    let span = null;
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      if (ok(folder)) {
        span = `${folder}/`;
        break;
      }
    }
    if (span === null) {
      spans.push(`${tick(f.path)}${f.purpose ? ` (${plain(f.purpose)})` : ''}`);
    } else if (!seen.has(span)) {
      seen.add(span);
      spans.push(tick(span));
    }
  }
  return spans;
}

// The map doc in the production format, with every path written by the script.
export function renderMap({ title, intro, parts, outside }, merged, tracked) {
  const byId = new Map(merged.areas.map((a) => [a.id, a]));
  const used = new Set();
  const order = [];
  for (const part of parts ?? []) {
    const ids = (part.areas ?? []).filter((id) => byId.has(id) && !used.has(id));
    ids.forEach((id) => used.add(id));
    if (ids.length > 0) order.push({ ...part, areas: ids });
  }
  const left = merged.areas.filter((a) => !used.has(a.id));
  for (const area of left) {
    let part = order.find((p) => key(p.name) === key(area.part));
    if (!part) {
      part = { name: area.part, purpose: '', areas: [] };
      order.push(part);
    }
    part.areas.push(area.id);
  }
  const owner = new Map();
  for (const a of merged.areas) for (const f of a.files) owner.set(f.path, a.id);
  const lines = [
    `# ${plain(title) || 'Map'}`,
    '',
    sentence(intro) || 'The parts of this repo, from the user inward.',
    '',
  ];
  for (const part of order) {
    lines.push(`## ${plain(part.name)}`, '');
    const head = [sentence(part.purpose) || `The ${plain(part.name)} part.`];
    if (part.surface) head.push(`Surface: ${plain(part.surface)}`);
    const iface = (part.interface ?? []).filter((p) => tracked.includes(p));
    if (iface.length > 0) head.push(`Interface: ${iface.map(tick).join(', ')}`);
    for (const c of part.contracts ?? []) if (c) head.push(`Contract: ${plain(c).replaceAll('`', '')}`);
    if (part.tier) head.push(`Tier: ${String(part.tier).toLowerCase()}`);
    lines.push(...head, '');
    for (const id of part.areas) {
      const a = byId.get(id);
      const surface = a.surface ? ` Surface: ${plain(a.surface)}.` : '';
      lines.push(
        `- **${plain(a.name).replaceAll('*', '')}**: ${sentence(a.purpose) || 'Files of this area.'}${surface} ${spansOf(a, tracked, owner).join(', ')}`,
      );
    }
    lines.push('');
  }
  const out = outside ?? merged.outside;
  if (out.length > 0) {
    lines.push('## Outside', '');
    for (const o of out) {
      const bits = [`- **${plain(o.name).replaceAll('*', '')}**: ${sentence(o.what) || 'A system outside the repo.'}`];
      const list = (label, v) => {
        if (v?.length) bits.push(`${label}: ${v.map((x) => `\`${String(x).replaceAll('`', '')}\``).join(', ')}.`);
      };
      list('Commands', o.commands);
      list('Packages', o.packages);
      if (o.usedBy?.length) bits.push(`Used by: ${o.usedBy.map(plain).join(', ')}.`);
      list('Reads', o.reads);
      list('Changes', o.changes);
      list('Hard to undo', o.hardToUndo);
      lines.push(bits.join(' '));
    }
    lines.push('');
  }
  return lines.join('\n');
}

const listed = (title, items) => [title, ...items.map((x) => `- ${x}`)];

export const SHARD_SCHEMA = {
  type: 'object',
  properties: {
    areas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          part: { type: 'string' },
          name: { type: 'string' },
          purpose: { type: 'string' },
          surface: { type: 'string' },
          entry: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              properties: { path: { type: 'string' }, purpose: { type: 'string' } },
              required: ['path'],
            },
          },
        },
        required: ['part', 'name', 'purpose', 'files'],
      },
    },
    outside: {
      type: 'array',
      items: {
        type: 'object',
        properties: Object.fromEntries([
          ['name', { type: 'string' }],
          ['what', { type: 'string' }],
          ...LISTS.map((k) => [k, { type: 'array', items: { type: 'string' } }]),
        ]),
        required: ['name', 'what'],
      },
    },
  },
  required: ['areas', 'outside'],
};

// The opening of each shard file, inlined so a shard run answers in one turn instead of opening every
// file with a tool (each tool turn resends the whole context). The shard shares SHARD_CHARS evenly.
// On the dev repos 160k matched the opus map as often as 320k did, at under half the cost on big repos.
export const SHARD_CHARS = 160_000;
export const FILE_CHARS = { min: 800, max: 12_000 };

// A line that names something a file defines or handles: a function, class or type, a Makefile target,
// a route, a case branch, a shell function, a top-level branch or call of an outside tool. The outline
// of a cut file lists these from the part past its opening, so a shard run sees every command or mode a
// file has without reading it all.
const DEFINES =
  /^\s{0,8}(?:(?:export|public|private|protected|internal|static|async|override|pub|default|abstract|open|suspend)\s+)*(?:function|def|class|fun|func|fn|struct|enum|interface|trait|impl|object|module|type|case|when)\b|^[A-Za-z_][\w./-]*\s*:(?![:=])|^\s*[\w|*-]+\)\s*(?:#.*)?$|\b(?:app|router|server)\.(?:get|post|put|patch|delete|use)\(|^\s*[\w-]+\s*\(\)\s*\{|^(?:if|elif|for|while)\s|^(?:aws|az|gcloud|kubectl|helm|docker|terraform|curl|wget|git|npm|npx|pip|python3?|node|zip|tar|ssh|scp|rsync)\s/u;

export function outlineOf(text, chars) {
  const lines = [];
  let used = 0;
  for (const line of text.split('\n')) {
    if (!DEFINES.test(line)) continue;
    const short = line.trim().slice(0, 120);
    if (used + short.length > chars) break;
    lines.push(short);
    used += short.length + 1;
  }
  return lines;
}

export function excerptsOf(root, files, chars = SHARD_CHARS) {
  const each = Math.max(FILE_CHARS.min, Math.min(FILE_CHARS.max, Math.floor(chars / Math.max(1, files.length))));
  return files.map((file) => {
    let text = '';
    try {
      text = readFileSync(path.join(root, file), 'utf8');
    } catch {
      text = '';
    }
    if (text.length <= each) return { file, text };
    const outline = outlineOf(text.slice(each), Math.floor(each / 2));
    const more = outline.length > 0 ? ['… the rest of the file defines:', ...outline] : [];
    return { file, text: [text.slice(0, each), ...more, `… (${text.length - each} more characters)`].join('\n') };
  });
}

export function shardPrompt(skeleton, files, excerpts = null) {
  const how = excerpts
    ? 'The opening of each of your files is below. Answer from it: do not open files with tools.'
    : 'Read each of your files below (open it; follow an import only when you must to tell what a file does).';
  const bodies = excerpts
    ? ['', 'The files:', ...excerpts.flatMap(({ file, text }) => ['', `=== ${file} ===`, text])]
    : [];
  return [
    'You map one shard of this repo for its map doc (docs/MAP.md). Write no file. Other runs map the other shards.',
    how,
    '',
    'Answer with two lists.',
    '`areas`: put each of your files in exactly one area. An area is one thing the product does, named as a person would name it (by what the code does, not by the folder), with 1 to 15 files. A test goes with the file it tests.',
    '- `part`: the large piece of the product the area belongs to: one of the candidate parts below, or a better name for it.',
    '- `name`, `purpose` (one sentence).',
    '- `surface`: only when the area holds a place where a user meets the app (a page or route of a UI, a command of a CLI, a script a person runs, a public API entry): what the user touches, in plain words. Else empty.',
    '- `entry`: the file of that surface.',
    '- `files`: each file with its path exactly as listed and a short purpose: what the file does. Never write about the excerpt, what you could see or that a file was cut.',
    'Every claim must hold for the whole file. When a file is cut, its outline lists what the rest defines: count those in, say what it does in general terms and leave out what you did not see: no "only", "all" or "never" about it, and no guess at what a call does past its name.',
    '`outside`: every system outside this repo that your files reach: a web service or API (by URL, SDK or client package), a database or cache, a message broker, a mail server, a tool run as a command, a browser, OS or platform API, a cloud or deploy host named in config. One entry each: `name` (the usual name of the system), `what`, `packages` (the packages imported for it), `commands` (a command it runs), and the operations your files call on it, sorted into `reads`, `changes` and `hardToUndo`.',
    '',
    ...listed(
      'The candidate parts of the whole repo, by folder (source files in each):',
      skeleton.parts.map((p) => `${p.folder} (${p.files})`),
    ),
    '',
    ...listed('Your files:', files),
    ...bodies,
  ].join('\n');
}

// The rest run: the files no source shard sees, by name, with the text of the few that say how the
// repo is built, packaged, checked in CI and deployed.
export function restPrompt(skeleton, listing, excerpts = []) {
  const bodies =
    excerpts.length > 0
      ? ['', 'The text of the key files:', ...excerpts.flatMap(({ file, text }) => ['', `=== ${file} ===`, text])]
      : [];
  return [
    'You map the files of this repo that are not source code (config, CI, docs, packaging, build and deploy scripts, data, assets) for its map doc (docs/MAP.md). Write no file. Other runs map the source code.',
    'Answer from the names and the text below: do not open files with tools.',
    '',
    'Answer with two lists.',
    '`areas`: put each line below in exactly one area. An area is one job these files do for the product, named as a person would name it (for example: build and release, CI checks, docs site, deploy config, test fixtures, translations), with 1 to 15 lines. One area per job: never cut one kind of file into numbered areas. A line ending in `/` and a count is a folder: give it as one entry, its path exactly as written up to and with the `/`.',
    '- `part`: one of the candidate parts below when the files serve it, else a support part such as Build and release, Docs or Repo config.',
    '- `name`, `purpose` (one sentence).',
    '- `surface`: only when the area holds a place where a person meets the product (a script a person runs, a make target, a docs site): what they touch. Else empty.',
    '- `entry`: the file of that surface.',
    '- `files`: each line with its path exactly as listed and a short purpose: what the file does. Never write about what you could see.',
    '`outside`: every system outside this repo that these files reach: a registry the repo publishes to, a CI host, a cloud or deploy host, a container registry, a service named in config, a tool run as a command. One entry each: `name`, `what`, `packages`, `commands`, and the operations on it, sorted into `reads`, `changes` and `hardToUndo` (a publish or a deploy is hard to undo).',
    '',
    ...listed(
      'The candidate parts of the whole repo, by folder (source files in each):',
      skeleton.parts.map((p) => `${p.folder} (${p.files})`),
    ),
    '',
    ...listed('The files:', listing),
    ...bodies,
  ].join('\n');
}

export const TOP_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    intro: { type: 'string' },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          purpose: { type: 'string' },
          surface: { type: 'string' },
          tier: { type: 'string', enum: ['front', 'middle', 'back', 'support'] },
          interface: { type: 'array', items: { type: 'string' } },
          contracts: { type: 'array', items: { type: 'string' } },
          areas: { type: 'array', items: { type: 'string' } },
        },
        required: ['name', 'purpose', 'tier', 'areas'],
      },
    },
    same: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
    outside: SHARD_SCHEMA.properties.outside,
  },
  required: ['title', 'intro', 'parts', 'outside'],
};

export function topPrompt(merged) {
  const areas = merged.areas.map((a) => {
    const sample = a.files.slice(0, 4).map((f) => f.path);
    const surface = a.surface ? ` | surface: ${a.surface}${a.entry ? ` (${a.entry})` : ''}` : '';
    return `${a.id} | part: ${a.part} | ${a.name}: ${a.purpose}${surface} | ${a.files.length} files, e.g. ${sample.join(', ')}`;
  });
  const outside = merged.outside.map(
    (o) =>
      `${o.name}: ${o.what}${o.packages.length ? ` | packages: ${o.packages.join(', ')}` : ''}${o.commands.length ? ` | commands: ${o.commands.join(', ')}` : ''}`,
  );
  return [
    "You write the top of this repo's map doc (docs/MAP.md) from the areas other runs found in its code. Write no file. You need not open the code; read the README or a manifest only if a name is unclear.",
    '`same`: groups of area ids that are one feature the area runs split in two: a test-only area and the area of the code it tests, or two names for one thing. Each group becomes one area, named by its first id; list only that first id in `parts`. Leave it empty when no areas are the same.',
    'Group the areas into parts. A part is a large piece of the product a person would name. Cut by what the code does; merge parts the area runs named twice. Every area id goes in exactly one part.',
    'Order the parts from the user inward: the parts with a surface first, then the plumbing; inside a part, the areas with a surface first.',
    'For each part: `name`, `purpose` (one or two sentences), `surface` (what the user touches, if any), `tier` (front: has a surface; middle: serves the front and builds on the back; back: the others build on it and it reaches what is outside; support: fixtures, vendored code, docs, config), `interface` (only when other parts import a few files made for that use: their paths; else empty), `contracts` (`<HTTP routes|commands|files on disk>, <where>, for <part>`, only where parts talk by another way than an import), `areas` (the area ids in order).',
    '`title`: "Map of <product>". `intro`: one short paragraph on what the product is.',
    '`outside`: the systems outside the repo, from the list below: merge the same system named twice, drop an entry that is part of this repo or is only a library with no system behind it, and keep every other one with its packages, commands and operations.',
    '',
    ...listed('Areas:', areas),
    '',
    ...listed('Outside, as the area runs found it:', outside),
  ].join('\n');
}

// Folds each group of the same areas into its first: the others' files move to it and they are removed.
export function mergeAreas(merged, groups) {
  const byId = new Map(merged.areas.map((a) => [a.id, a]));
  const gone = new Set();
  for (const group of Array.isArray(groups) ? groups : []) {
    const [first, ...others] = (Array.isArray(group) ? group : []).filter((id) => byId.has(id) && !gone.has(id));
    if (!first) continue;
    const into = byId.get(first);
    for (const id of others) {
      if (id === first) continue;
      const area = byId.get(id);
      into.files = [...into.files, ...area.files];
      into.surface ||= area.surface;
      into.entry ||= area.entry;
      gone.add(id);
    }
  }
  return { ...merged, areas: merged.areas.filter((a) => !gone.has(a.id)) };
}

// Runs fn over items, at most size at a time, and keeps the answers in item order.
function pool(items, size, fn) {
  const out = Array.from({ length: items.length });
  let next = 0;
  const lane = async () => {
    if (next >= items.length) return;
    const at = next++;
    out[at] = await fn(items[at], at);
    await lane();
  };
  return Promise.all(Array.from({ length: Math.min(size, items.length) }, lane)).then(() => out);
}

// The whole arm: skeleton, shards in parallel, merge, one retry shard for files no shard placed, top run.
export async function shardMap({
  root,
  tracked,
  run,
  shardModel = 'tier1',
  topModel = 'tier2',
  parallel = 6,
  timeoutMs = 15 * 60e3,
  inline = true,
  shardChars = SHARD_CHARS,
  rest = true,
  onStep = () => {},
}) {
  const ask = (files) => shardPrompt(skeleton, files, inline ? excerptsOf(root, files, shardChars) : null);
  const steps = [];
  const timed = async (name, model, prompt, schema) => {
    const t = Date.now();
    try {
      const answer = await run({ root, prompt, model, schema, timeoutMs });
      steps.push({
        name,
        model,
        costUsd: answer.costUsd ?? 0,
        seconds: Math.round((Date.now() - t) / 1000),
        status: answer.status ?? 'ok',
      });
      onStep(steps.at(-1));
      return answer;
    } catch (error) {
      steps.push({
        name,
        model,
        costUsd: 0,
        seconds: Math.round((Date.now() - t) / 1000),
        status: 'fail',
        detail: String(error?.message ?? error).slice(0, 300),
      });
      onStep(steps.at(-1));
      return null;
    }
  };
  const skeleton = skeletonOf(tracked);
  const restRun = () =>
    rest && skeleton.rest.length > 0
      ? timed(
          'rest',
          shardModel,
          restPrompt(skeleton, restListing(skeleton.rest), excerptsOf(root, restKeysOf(skeleton.rest), REST_CHARS)),
          SHARD_SCHEMA,
        )
      : null;
  const [answers, restAnswer] = await Promise.all([
    pool(skeleton.shards, parallel, (files, at) => timed(`shard ${at + 1}`, shardModel, ask(files), SHARD_SCHEMA)),
    restRun(),
  ]);
  // Source answers come first, so a source file stays in the area its shard gave it.
  let merged = mergeShards([...answers, restAnswer], tracked);
  const retried = merged.unplaced.length;
  if (retried > 0) {
    const extra = await pool(chunks(merged.unplaced, SHARD_MAX), parallel, (files, at) =>
      timed(`retry ${at + 1}`, shardModel, ask(files), SHARD_SCHEMA),
    );
    merged = mergeShards([...answers, ...extra, restAnswer], tracked);
  }
  const top = (await timed('top', topModel, topPrompt(merged), TOP_SCHEMA)) ?? {};
  merged = mergeAreas(merged, top.same);
  const map = renderMap(
    {
      title: top.title,
      intro: top.intro,
      parts: top.parts,
      outside: Array.isArray(top.outside) && top.outside.length > 0 ? top.outside : merged.outside,
    },
    merged,
    tracked,
  );
  return {
    map,
    steps,
    costUsd: steps.reduce((sum, s) => sum + s.costUsd, 0),
    shards: skeleton.shards.length,
    retried,
    unplaced: merged.unplaced.length,
    dropped: merged.dropped.length,
    areas: merged.areas.length,
  };
}
