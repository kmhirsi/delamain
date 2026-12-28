import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ACCEPTED_DOC, readAccepted, splitAccepted } from './architecture-accepted.mjs';
import { devFindings, isDevFile } from './architecture-dev.mjs';
import { pairFindings, rulesOf, stateOf, structureFindings } from './architecture-findings.mjs';
import {
  PACKAGE_FILE,
  dataOf,
  listedOf,
  outsideFindings,
  outsideOf,
  securityFindings,
} from './architecture-outside.mjs';
import { docLinksOf, isLinkDoc, pairsOf } from './architecture-pairs.mjs';
import { checkStories } from './architecture-stories.mjs';
import { fillReadings, isRead, usesOf } from './architecture-uses.mjs';
import { buildFilesOf, waysOf } from './architecture-ways.mjs';
import { isConfigFile } from './architecture-resolve.mjs';
import { filesAtCommit, filesOnDisk } from './file-reader.mjs';
import { loadParser } from './parser.mjs';
import { goneOf, MAP_PLACEHOLDER, readMap } from './map-reader.mjs';
import { SOURCE, VENDORED } from '../quality/quality.mjs';
import { mainBranch } from '../registry/shared.mjs';
import { readStories } from './stories-reader.mjs';
import { THREAT_DOC, readThreats, threatFindings } from './threat-model.mjs';
import { docsStamp, yourDocs } from '../../private/files.mjs';

export const MAP_DOC = 'docs/MAP.md';
export const STORIES_DOC = 'docs/STORIES.md';
export const GLOSSARY_DOC = 'GLOSSARY.md';
export const NOT_ON_THE_MAP = 'Not on the map';
export const TOP_LEVEL = 'Top level';
const BUFFER = { maxBuffer: 256 << 20 };
const NAMED = 6;
export const OTHER_LANGUAGE = 'Uses not read: a language Delamain does not read';

export const READER = createHash('sha1')
  .update(
    ['.', path.join('..', 'ways')]
      .flatMap((folder) => readdirSync(path.join(import.meta.dirname, folder)).map((name) => path.join(folder, name)))
      .filter((name) => name.endsWith('.mjs') && !name.includes('.test.'))
      .toSorted()
      .concat(path.join('..', 'stacks-ways.mjs'))
      .map((name) => readFileSync(path.join(import.meta.dirname, name), 'utf8'))
      .join('\n'),
  )
  .digest('hex')
  .slice(0, 12);

export const architectureFile = (root) => path.join(root, '.claude', 'swarm', 'architecture.json');

const git = async (exec, root, args) =>
  String((await exec('git', ['-C', root, '-c', 'core.quotepath=off', ...args], BUFFER)) ?? '');

export const isSource = (file) => SOURCE.test(file) && !VENDORED.test(file);

export async function mainSha(root, exec) {
  const shaOf = async (ref) => {
    try {
      return (await git(exec, root, ['rev-parse', '--verify', `${ref}^{commit}`])).trim();
    } catch {
      return '';
    }
  };
  return (await shaOf(`refs/heads/${mainBranch(root, exec)}`)) || (await shaOf('HEAD')) || null;
}

const NUL = String.fromCharCode(0);

const listingAt = (root, sha, exec) => git(exec, root, ['ls-tree', '-r', '-z', sha]);

async function wholeTree(root, sha, tracked, exec) {
  const lines = new Map();
  const texts = new Map();
  const unread = new Set();
  const read = await filesAtCommit(root, tracked, await listingAt(root, sha, exec));
  tracked.forEach((file, at) => {
    const one = read[at];
    if (one.failed) {
      unread.add(file);
    } else if (!one.gone && !one.binary && !one.link) {
      lines.set(file, one.lines);
      texts.set(file, one.text);
    }
  });
  return { tracked, lines, texts, unread };
}

async function treeOf(root, sha, exec) {
  const tracked = (await git(exec, root, ['ls-tree', '-r', '--name-only', sha]))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const lines = new Map();
  const bodies = new Map();
  let all = '';
  try {
    all = await git(exec, root, ['grep', '-I', '-n', '--null', '-e', '', sha]);
  } catch {
    return wholeTree(root, sha, tracked, exec);
  }
  for (const line of all.split('\n')) {
    const first = line.indexOf(NUL);
    const second = first < 0 ? -1 : line.indexOf(NUL, first + 1);
    if (second > 0) {
      const name = line.slice(0, first);
      const file = name.startsWith(`${sha}:`) ? name.slice(sha.length + 1) : name;
      const body = bodies.get(file) ?? [];
      body.push(line.slice(second + 1));
      bodies.set(file, body);
      lines.set(file, Number(line.slice(first + 1, second)));
    }
  }
  const texts = new Map([...bodies].map(([file, body]) => [file, `${body.join('\n')}\n`]));
  return { tracked, lines, texts, unread: new Set() };
}

export async function checkoutFiles(root, exec) {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.', ':(exclude).claude/swarm'];
  const listed = await git(exec, root, args);
  return [...new Set([...listed.split(NUL).filter(Boolean), ...yourDocs(root)])].toSorted();
}

async function withYourDocs(root, tree) {
  await Promise.all(
    yourDocs(root).map(async (file) => {
      const text = await readFile(path.join(root, file), 'utf8');
      if (!tree.tracked.includes(file)) {
        tree.tracked.push(file);
      }
      tree.texts.set(file, text);
      tree.lines.set(file, text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
    }),
  );
  return tree;
}

async function diskTreeOf(root, exec, listed = null) {
  const names = listed ?? (await checkoutFiles(root, exec));
  const lines = new Map();
  const texts = new Map();
  const unread = new Set();
  const read = await filesOnDisk(root, names);
  names.forEach((file, at) => {
    const one = read[at];
    if (one.failed) {
      unread.add(file);
    } else if (!one.gone && !one.binary) {
      lines.set(file, one.lines);
      texts.set(file, one.text);
    }
  });
  return { tracked: names.filter((_, at) => !read[at].gone), lines, texts, unread, disk: true };
}

async function textsAt(root, sha, files, tree, exec) {
  const missing = tree.disk ? [] : files.filter((file) => !tree.texts.has(file));
  const read =
    missing.length > 0
      ? await filesAtCommit(root, missing, await listingAt(root, sha, exec), { binaryText: true })
      : [];
  const late = new Map();
  missing.forEach((file, at) => {
    if (read[at].failed) {
      tree.unread.add(file);
    } else if (!read[at].gone) {
      late.set(file, read[at].text);
    }
  });
  return new Map(files.map((file) => [file, tree.texts.get(file) ?? late.get(file) ?? null]));
}

async function textAt(root, sha, file, { tracked, texts, disk }, exec) {
  if (texts.has(file)) {
    return texts.get(file);
  }
  if (disk || !tracked.includes(file)) {
    return null;
  }
  try {
    return await git(exec, root, ['show', `${sha}:${file}`]);
  } catch {
    return null;
  }
}

export function readGlossary(text) {
  const terms = [];
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    const head = /^\*\*(?<term>[^*]+?)\*\*:?\s*(?<rest>.*)$/u.exec(line.trim());
    if (head) {
      terms.push({ term: head.groups.term.replace(/:$/u, '').trim(), meaning: head.groups.rest.trim(), avoid: [] });
      continue;
    }
    const last = terms.at(-1);
    const avoid = /^_Avoid_:\s*(?<words>.*)$/u.exec(line.trim());
    if (last && avoid) {
      last.avoid = avoid.groups.words
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean);
    } else if (last && line.trim() && !line.startsWith('#')) {
      last.meaning = `${last.meaning} ${line.trim()}`.trim();
    }
  }
  return terms;
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function termsOf(terms, name, purpose) {
  return terms
    .filter(({ term }) => {
      const word = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape(term)}(?:e?s)?(?:$|[^\\p{L}\\p{N}])`, 'iu');
      return name.toLowerCase() === term.toLowerCase() || word.test(name) || word.test(purpose ?? '');
    })
    .map(({ term }) => term);
}

const folderOf = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : TOP_LEVEL);
const topOf = (file) => (file.includes('/') ? file.slice(0, file.indexOf('/')) : TOP_LEVEL);

function groupBy(files, key) {
  const groups = new Map();
  for (const file of files) {
    const name = key(file);
    if (groups.has(name)) {
      groups.get(name).push(file);
    } else {
      groups.set(name, [file]);
    }
  }
  return groups;
}

function folderPart(name, purpose, groups) {
  const areas = [...groups].map(([area, files]) => ({
    name: area,
    purpose: '',
    surface: null,
    entry: files[0],
    files,
    purposes: {},
  }));
  return { name, purpose, surface: null, interfaceFiles: [], contracts: [], areas };
}

function mapOf(mapText, tracked) {
  const sources = tracked.filter(isSource);
  const unwritten = mapText === null || mapText.includes(MAP_PLACEHOLDER);
  const map = unwritten ? { parts: [], unmapped: tracked } : readMap(mapText, tracked);
  if (map.parts.length === 0) {
    const tops = groupBy(sources, topOf);
    const parts = [...tops].map(([top, files]) => folderPart(top, '', new Map([[top, files]])));
    const text =
      mapText === null
        ? `There is no ${MAP_DOC}: write the map, so the parts have the names of the product and not of the folders.`
        : `${MAP_DOC} has no part (## heading): write the map, so the parts have the names of the product and not of the folders.`;
    return { parts, outside: [], findings: [{ kind: 'no-map', severity: 'warning', text, places: [MAP_DOC] }] };
  }
  const unmapped = map.unmapped.filter(isSource);
  const gone = goneOf(mapText, tracked);
  const findings = [];
  if (gone.length > 0) {
    findings.push({
      kind: 'gone-from-map',
      title: 'Files the map names that are gone',
      measure: `${gone.length} ${gone.length === 1 ? 'file' : 'files'}`,
      weight: gone.length,
      severity: 'warning',
      text: `${MAP_DOC} names files that are gone: ${gone.join(', ')}. Update the map.`,
      places: gone,
    });
  }
  const parts = [...map.parts];
  if (unmapped.length > 0) {
    findings.push({
      kind: 'not-on-the-map',
      severity: 'warning',
      text: `Files not on the map (in no area of ${MAP_DOC}): ${unmapped.join(', ')}. Update the map.`,
      places: unmapped,
    });
    parts.push(
      folderPart(NOT_ON_THE_MAP, `Source files that no area of ${MAP_DOC} holds.`, groupBy(unmapped, folderOf)),
    );
  }
  return { parts, outside: map.outside ?? [], findings };
}

function notReadOf(files) {
  const count = `${files.length} ${files.length === 1 ? 'file' : 'files'}`;
  const named = files.slice(0, NAMED).join(', ');
  const rest = files.length > NAMED ? ` and ${files.length - NAMED} more` : '';
  return {
    id: 'not-read',
    kind: 'not-read',
    title: 'Files that could not be read',
    measure: count,
    weight: files.length,
    severity: 'warning',
    text: `${count} could not be read, so the map lacks their lines and uses: ${named}${rest}.`,
    places: files,
  };
}

function storiesOf(text) {
  if (text === null) {
    return [];
  }
  return readStories(text).surfaces.flatMap((surface) =>
    surface.stories.map((story) => ({ ...story, surface: surface.name, part: surface.part })),
  );
}

function placesOf(parts, lines, terms) {
  const files = [];
  const areas = [];
  const outParts = parts.map((part) => {
    let partLines = 0;
    for (const area of part.areas) {
      let areaLines = 0;
      for (const file of area.files) {
        const count = lines.get(file) ?? 0;
        areaLines += count;
        files.push({
          path: file,
          lines: count,
          part: part.name,
          area: area.name,
          purpose: area.purposes[file] ?? null,
        });
      }
      partLines += areaLines;
      const { name, purpose, surface, entry, files: held } = area;
      areas.push({
        name,
        purpose,
        surface,
        entry,
        files: held,
        part: part.name,
        lines: areaLines,
        terms: termsOf(terms, name, purpose),
      });
    }
    const names = part.areas.map((area) => area.name);
    return { ...part, areas: names, lines: partLines, terms: termsOf(terms, part.name, part.purpose) };
  });
  return { parts: outParts, areas, files };
}

export async function architectureOf(
  root,
  { exec, sha: given, parser: givenParser, texts = {}, checkout = null } = {},
) {
  const sha = checkout?.stamp ?? given ?? (await mainSha(root, exec));
  if (!sha) {
    const empty = {
      parts: [],
      areas: [],
      files: [],
      interfaces: [],
      uses: [],
      imports: [],
      stories: [],
      terms: [],
      findings: [],
    };
    return { sha: null, ...empty, note: 'No commit to read: the repo has no main branch.' };
  }
  const tree = checkout
    ? await diskTreeOf(root, exec, checkout.files)
    : await withYourDocs(root, await treeOf(root, sha, exec));
  const { tracked, lines } = tree;
  const [mapText, storiesText, glossaryText, acceptedText, threatText] = await Promise.all(
    [MAP_DOC, STORIES_DOC, GLOSSARY_DOC, ACCEPTED_DOC, THREAT_DOC].map((file) =>
      Object.hasOwn(texts, file) ? texts[file] : textAt(root, sha, file, tree, exec),
    ),
  );
  const terms = readGlossary(glossaryText);
  const map = mapOf(mapText, tracked);
  const notes = [];
  const parser = givenParser === undefined ? await loadParser() : givenParser;
  if (storiesText === null) {
    notes.push(`No stories: there is no ${STORIES_DOC}`);
  }
  if (glossaryText === null) {
    notes.push(`No terms: there is no ${GLOSSARY_DOC}`);
  }
  const exceptions = readAccepted(acceptedText);
  if (exceptions.note) {
    notes.push(exceptions.note);
  }
  const places = placesOf(map.parts, lines, terms);
  const read = await usesAt({ root, sha, tree, exec, places, parser, notes });
  if (tree.unread.size > 0) {
    map.findings.push(notReadOf([...tree.unread].toSorted()));
  }
  const stories = storiesOf(storiesText);
  const stepFiles = new Set(stories.flatMap((story) => story.steps.map((step) => step.file)));
  const docTexts = new Map([...tree.texts].filter(([file]) => isLinkDoc(file)));
  const docLinks = docLinksOf(docTexts, tree.tracked).map(({ file, target }) => ({ file, target, names: [] }));
  const imports = [...read.imports, ...docLinks]
    .filter((one) => one.target && (stepFiles.has(one.file) || stepFiles.has(one.target)))
    .map(({ file, target, names }) => ({ file, target, names }));
  const checked = checkStories({ ...places, files: read.files, uses: read.uses, imports, stories });
  const merged = checked.stories.map((story, at) => ({
    ...stories[at],
    hasPath: story.hasPath,
    steps: story.steps.map((step, i) => ({ ...stories[at].steps[i], ...step })),
  }));
  const support = map.parts.filter((part) => part.tier === 'support').map((part) => part.name);
  const packageText = await textAt(root, sha, PACKAGE_FILE, tree, exec);
  const held = new Set(tracked);
  const files = read.files.map((file) => (isDevFile(file.path) ? { ...file, dev: true } : file));
  const snapshot = {
    sha,
    ...(checkout ? { head: checkout.head } : {}),
    ...places,
    files,
    interfaces: read.interfaces,
    uses: read.uses,
    exports: read.exports,
    outside: outsideOf(map.outside, {
      files: places.files,
      imports: read.imports,
      texts: tree.texts,
      support,
      listed: listedOf(packageText),
    }),
    data: dataOf(tree, places.files),
    ways: waysOf({ tracked, texts: tree.texts, files: places.files, support, drawn: mapText !== null }),
    threatModel: readThreats(threatText, { has: (file) => held.has(file), textOf: (file) => tree.texts.get(file) }),
    build: buildFilesOf(tracked),
    imports,
    links: read.links,
    pairs: await hiddenPairs({
      root,
      sha: checkout ? checkout.head : sha,
      exec,
      uses: read.links,
      docs: docTexts,
      tracked: checkout ? tree.tracked : null,
    }),
    stories: merged,
    terms,
    findings: [...map.findings, ...checked.findings],
    note: notes.join('; '),
  };
  const split = (findings) => splitAccepted(findings, exceptions.entries, files);
  const found = split(structureFindings(snapshot, rulesOf(root), terms));
  const rest = split([
    ...map.findings.filter((one) => one.kind !== 'not-on-the-map'),
    ...checked.findings,
    ...outsideFindings(snapshot.outside, support),
    ...devFindings({ files, links: read.links, support, packageText }),
    ...pairFindings(snapshot),
  ]);
  const risks = split([
    ...threatFindings(snapshot.threatModel),
    ...securityFindings(snapshot.outside, { files: places.files, ways: snapshot.ways.found, support }),
  ]);
  snapshot.findings = [...found.open, ...rest.open];
  snapshot.security = risks.open;
  snapshot.accepted = [...found.accepted, ...rest.accepted, ...risks.accepted];
  snapshot.exceptions = exceptions.entries;
  snapshot.parts = snapshot.parts.map((part) => ({ ...part, state: stateOf(part.name, found.open) }));
  return snapshot;
}

async function hiddenPairs(opts) {
  try {
    return await pairsOf(opts);
  } catch {
    return [];
  }
}

async function usesAt({ root, sha, tree, exec, places, parser, notes }) {
  const readable = places.files.filter((file) => isRead(file.path));
  const configFiles = tree.tracked.filter(isConfigFile);
  const wanted = [...new Set([...readable.map((file) => file.path), ...configFiles])];
  const withText = await textsAt(root, sha, wanted, tree, exec);
  if (parser === (await loadParser())) {
    await fillReadings(
      parser,
      readable.map((file) => ({ path: file.path, text: withText.get(file.path) })),
    );
  }
  const result = usesOf({
    files: places.files.map((file) => ({
      ...file,
      text: isRead(file.path) ? withText.get(file.path) : undefined,
    })),
    parts: places.parts,
    parser,
    configs: new Map(configFiles.map((file) => [file, withText.get(file)]).filter(([, text]) => text !== null)),
  });
  const other = places.files.filter((file) => !isRead(file.path));
  if (!parser) {
    notes.push('No uses of JS and TS files: oxc-parser could not load');
  } else if (other.length > 0) {
    notes.push(
      `${other.length} files of other languages carry a state and no uses: Delamain reads JS, TS, Vue, Svelte, Astro, Python, Rust, C, C++, Kotlin, Java, Dart, Go and HTML pages`,
    );
  }
  const files = places.files.map((file) => (isRead(file.path) ? file : { ...file, state: OTHER_LANGUAGE, uses: [] }));
  const links = result.imports
    .filter((one) => one.target)
    .map((one) => {
      const link = { file: one.file, target: one.target, names: one.names };
      if (one.route) {
        link.route = true;
      }
      return link;
    });
  return {
    files,
    imports: result.imports,
    interfaces: result.interfaces,
    uses: result.uses,
    exports: result.exports,
    links,
  };
}

export function readArchitecture(root) {
  try {
    const snapshot = JSON.parse(readFileSync(architectureFile(root), 'utf8'));
    return typeof snapshot?.sha === 'string' ? snapshot : null;
  } catch {
    return null;
  }
}

export function writeArchitecture(root, snapshot) {
  const file = architectureFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(snapshot)}\n`);
}

async function readOrKept({ root, exec, sha: given, checkout = null }) {
  const sha = checkout?.stamp ?? given ?? (await mainSha(root, exec));
  const kept = readArchitecture(root);
  const docs = docsStamp(root);
  if (sha && kept?.sha === sha && kept.reader === READER && kept.docs === docs) {
    return kept;
  }
  const read = checkout ? { exec, checkout } : { exec, sha: sha ?? undefined };
  const snapshot = { ...(await architectureOf(root, read)), reader: READER, ...(docs && { docs }) };
  if (snapshot.sha) {
    writeArchitecture(root, snapshot);
  }
  return snapshot;
}

const lastRead = new Map();

export async function recordArchitecture(options) {
  const { root } = options;
  const read = (lastRead.get(root) ?? Promise.resolve()).then(() => readOrKept(options));
  const ended = read.then(
    () => {},
    () => {},
  );
  lastRead.set(root, ended);
  try {
    return await read;
  } finally {
    if (lastRead.get(root) === ended) {
      lastRead.delete(root);
    }
  }
}
