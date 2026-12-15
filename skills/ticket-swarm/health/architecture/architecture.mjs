// The architecture record (SPEC 5.10): the snapshot of a commit (the head of the viewed branch) that the Codebase view draws. It reads the
// tracked files of that commit from git, so no checkout is needed: their lines, the parts and areas of the map doc,
// the stories of the stories doc and the glossary terms of each part and area. The last snapshot is kept in
// `.claude/swarm/architecture.json`, overwritten for each new HEAD.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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
import { isReadable, usesOf } from './architecture-uses.mjs';
import { goneOf, readMap } from './map-reader.mjs';
import { SOURCE, VENDORED } from '../quality/quality.mjs';
import { mainBranch } from '../registry/shared.mjs';
import { readStories } from './stories-reader.mjs';

export const MAP_DOC = 'docs/MAP.md';
export const STORIES_DOC = 'docs/STORIES.md';
export const GLOSSARY_DOC = 'GLOSSARY.md';
export const NOT_ON_THE_MAP = 'Not on the map';
/** The part of the files at the root of a repo with no map doc. */
export const TOP_LEVEL = 'Top level';
const BUFFER = { maxBuffer: 256 << 20 };
/** The state of a file whose language is not read for uses. */
export const OTHER_LANGUAGE = 'Uses not read: not JS or TS';

/** The parser of the quality engine; null when it cannot load. */
async function loadParser() {
  try {
    return await import('oxc-parser');
  } catch {
    return null;
  }
}

/** The file of the last snapshot of `root`. */
export const architectureFile = (root) => path.join(root, '.claude', 'swarm', 'architecture.json');

const git = async (exec, root, args) =>
  String((await exec('git', ['-C', root, '-c', 'core.quotepath=off', ...args], BUFFER)) ?? '');

export const isSource = (file) => SOURCE.test(file) && !VENDORED.test(file);

/** The sha of main in `root`, or of HEAD when the repo has no main branch. */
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

/** The number of lines of each text file at `sha`, from `git grep -c`; empty when no text file has a line. */
async function lineCounts(root, sha, exec) {
  let counted = '';
  try {
    counted = await git(exec, root, ['grep', '-c', '-I', '-e', '', sha]);
  } catch {
    // No text file has a line.
  }
  const counts = new Map();
  for (const line of counted.split(/\r?\n/u)) {
    const rest = line.startsWith(`${sha}:`) ? line.slice(sha.length + 1) : line;
    const at = rest.lastIndexOf(':');
    if (at > 0) {
      counts.set(rest.slice(0, at), Number(rest.slice(at + 1)));
    }
  }
  return counts;
}

/** The tracked files at `sha`, the number of lines of each text file, and the text of each, from one git call; the counts alone when the text passes the buffer. */
async function treeOf(root, sha, exec) {
  const tracked = (await git(exec, root, ['ls-tree', '-r', '--name-only', sha]))
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
  const lines = new Map();
  const bodies = new Map();
  let all = '';
  try {
    // Every line of every text file: `sha:path`, NUL, the line number, NUL, the line.
    all = await git(exec, root, ['grep', '-I', '-n', '--null', '-e', '', sha]);
  } catch {
    // No text file has a line, or the text passes the buffer: count the lines alone, and read each text on its own.
    for (const [file, count] of await lineCounts(root, sha, exec)) {
      lines.set(file, count);
    }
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
  return { tracked, lines, texts };
}

/** The text of `file` at `sha`; null when it is not tracked. */
async function textAt(root, sha, file, { tracked, texts }, exec) {
  if (!tracked.includes(file)) {
    return null;
  }
  if (texts.has(file)) {
    return texts.get(file);
  }
  try {
    return await git(exec, root, ['show', `${sha}:${file}`]);
  } catch {
    return null;
  }
}

/** The terms of the glossary: `**Term**:` then its meaning, and the words of its `_Avoid_:` line. */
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

/** The terms that are the name of a place or that its purpose uses, as whole words with any case. */
function termsOf(terms, name, purpose) {
  return terms
    .filter(({ term }) => {
      const word = new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape(term)}(?:e?s)?(?:$|[^\\p{L}\\p{N}])`, 'iu');
      return name.toLowerCase() === term.toLowerCase() || word.test(name) || word.test(purpose ?? '');
    })
    .map(({ term }) => term);
}

/** The folder of a file, or the top level for a file at the root. */
const folderOf = (file) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : TOP_LEVEL);
const topOf = (file) => (file.includes('/') ? file.slice(0, file.indexOf('/')) : TOP_LEVEL);

/** Files grouped by a key, in the order of their first one. */
function groupBy(files, key) {
  const groups = new Map();
  for (const file of files) {
    const name = key(file);
    groups.set(name, [...(groups.get(name) ?? []), file]);
  }
  return groups;
}

/** A part made of plain folders, with one area for each group. */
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

/** The parts of the map doc, or of the top folders with no map doc, and the findings of the map. */
function mapOf(mapText, tracked) {
  const sources = tracked.filter(isSource);
  const map = mapText === null ? { parts: [], unmapped: tracked } : readMap(mapText, tracked);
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

/** The stories of the stories doc, each with its surface and the part of the surface. */
function storiesOf(text) {
  if (text === null) {
    return [];
  }
  return readStories(text).surfaces.flatMap((surface) =>
    surface.stories.map((story) => ({ ...story, surface: surface.name, part: surface.part })),
  );
}

/** The snapshot of the parts, areas and files with their lines and terms. */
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

/**
 * The architecture snapshot of the repo `root` at main (or at `sha`): its parts, areas and files with their lines,
 * the stories, the glossary terms, the findings as sentences with their places, and a note on what could not be
 * read.
 * @param {string} root
 * @param {{ exec: import('../index.mjs').Exec, sha?: string }} opts
 * @returns {Promise<{ sha: string | null, parts: object[], areas: object[], files: object[], stories: object[],
 *   terms: object[], findings: Array<{ kind: string, severity: string, text: string, places: string[] }>,
 *   note: string }>}
 */
export async function architectureOf(root, { exec, sha: given, parser: givenParser } = {}) {
  const sha = given ?? (await mainSha(root, exec));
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
  const tree = await treeOf(root, sha, exec);
  const { tracked, lines } = tree;
  const [mapText, storiesText, glossaryText] = await Promise.all(
    [MAP_DOC, STORIES_DOC, GLOSSARY_DOC].map((file) => textAt(root, sha, file, tree, exec)),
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
  const places = placesOf(map.parts, lines, terms);
  const read = await usesAt({ root, sha, tree, exec, places, parser, notes });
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
  // A file that is only for the developers of the repo: a test, or a file that the tests share.
  const files = read.files.map((file) => (isDevFile(file.path) ? { ...file, dev: true } : file));
  const snapshot = {
    sha,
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
    imports,
    links: read.links,
    pairs: await hiddenPairs({ root, sha, exec, uses: read.links, docs: docTexts }),
    stories: merged,
    terms,
    findings: [...map.findings, ...checked.findings],
    note: notes.join('; '),
  };
  const found = structureFindings(snapshot, rulesOf(root), terms);
  snapshot.findings = [
    ...map.findings.filter((one) => one.kind !== 'not-on-the-map'),
    ...checked.findings,
    ...found,
    ...outsideFindings(snapshot.outside, support),
    ...devFindings({ files, links: read.links, support, packageText }),
    ...pairFindings(snapshot),
  ];
  snapshot.security = securityFindings(snapshot.outside, { files: places.files, texts: tree.texts, support });
  snapshot.parts = snapshot.parts.map((part) => ({ ...part, state: stateOf(part.name, found, snapshot) }));
  return snapshot;
}

/** The hidden pairs of the HEAD; none when git cannot list them. */
async function hiddenPairs(opts) {
  try {
    return await pairsOf(opts);
  } catch {
    return [];
  }
}

/** The uses of the JS and TS files of the places; the files of other languages carry a state and no uses. */
async function usesAt({ root, sha, tree, exec, places, parser, notes }) {
  const readable = places.files.filter((file) => isReadable(file.path));
  const texts = await Promise.all(readable.map((file) => textAt(root, sha, file.path, tree, exec)));
  const withText = new Map(readable.map((file, at) => [file.path, texts[at]]));
  const result = usesOf({
    files: places.files.map((file) => ({ ...file, text: withText.get(file.path) })),
    parts: places.parts,
    parser,
  });
  const other = places.files.filter((file) => !isReadable(file.path));
  if (!parser) {
    notes.push('No uses: oxc-parser could not load');
  } else if (other.length > 0) {
    notes.push(`${other.length} files of other languages carry a state and no uses: only JS and TS files are read`);
  }
  const files = places.files.map((file) =>
    isReadable(file.path) ? file : { ...file, state: OTHER_LANGUAGE, uses: [] },
  );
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

/** The last snapshot written for `root`; null with none. */
export function readArchitecture(root) {
  try {
    const snapshot = JSON.parse(readFileSync(architectureFile(root), 'utf8'));
    return typeof snapshot?.sha === 'string' ? snapshot : null;
  } catch {
    return null;
  }
}

/** Writes `snapshot` as the only one of `root`. */
export function writeArchitecture(root, snapshot) {
  const file = architectureFile(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(snapshot)}\n`);
}

/**
 * The snapshot of `root` at `sha` (main by default): the one on disk when it is of that HEAD, else a new one, which
 * replaces it.
 * @param {{ root: string, exec: import('../index.mjs').Exec, sha?: string }} opts
 */
export async function recordArchitecture({ root, exec, sha: given }) {
  const sha = given ?? (await mainSha(root, exec));
  const kept = readArchitecture(root);
  if (sha && kept?.sha === sha) {
    return kept;
  }
  const snapshot = await architectureOf(root, { exec, sha: sha ?? undefined });
  if (snapshot.sha) {
    writeArchitecture(root, snapshot);
  }
  return snapshot;
}
