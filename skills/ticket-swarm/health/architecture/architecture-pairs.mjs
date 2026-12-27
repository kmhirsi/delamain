import { digestOf, readCache } from './read-cache.mjs';

const MIN_SHARED = 5;
const MIN_SHARE = 0.5;
const BIG_COMMIT = 30;
const TEST_FILE = /\.(?:test|spec)\.[^./]+$/u;
const OWN_TEST = /^(?<stem>.+?)(?:\.e2e)?\.(?:test|spec)(?<ext>\.[^./]+)$/u;

const DOC_FILE = /(?:^|\/)SKILL\.md$|^docs\/(?:SPEC|MAP)\.md$/u;

export const isLinkDoc = (file) => DOC_FILE.test(file);

const docTargets = readCache();
const histories = readCache();

export function docLinksOf(texts, tracked) {
  const files = [...tracked];
  const listed = digestOf(files.join('\n'));
  docTargets.begin();
  return [...texts]
    .filter(([doc, text]) => isLinkDoc(doc) && typeof text === 'string')
    .flatMap(([doc, text]) =>
      docTargets
        .get(`${doc}\n${digestOf(text)}\n${listed}`, () => targetsOf(doc, text, files))
        .map((target) => ({ file: doc, target })),
    );
}

function targetsOf(doc, text, files) {
  const dir = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/') + 1) : '';
  return files.filter((target) => {
    if (target === doc) {
      return false;
    }
    const names = [target, ...(dir && target.startsWith(dir) ? [target.slice(dir.length)] : [])];
    return names.some((name) => namedIn(text, name));
  });
}

function namedIn(text, name) {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? ' ';
    const after = text[at + name.length] ?? ' ';
    if (
      !/[\w./-]/u.test(before) &&
      !/[\w-]/u.test(after) &&
      !(after === '.' && /[\w]/u.test(text[at + name.length + 1] ?? ' '))
    ) {
      return true;
    }
  }
  return false;
}

async function commitsOf(root, sha, exec) {
  const key = `${root}\n${sha}`;
  histories.begin();
  try {
    return await histories.get(key, () => readCommits(root, sha, exec));
  } catch (error) {
    histories.drop(key);
    throw error;
  }
}

async function readCommits(root, sha, exec) {
  const args = ['-C', root, '-c', 'core.quotepath=off', 'log', '--no-renames', '--name-only', '--format=%x00', sha];
  const out = String((await exec('git', args, { maxBuffer: 256 << 20 })) ?? '');
  return out
    .split('\0')
    .map((chunk) => chunk.split(/\r?\n/u).filter((line) => line.trim() !== ''))
    .filter((files) => files.length > 0);
}

async function trackedAt(root, sha, exec) {
  const args = ['-C', root, '-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', sha];
  return new Set(
    String((await exec('git', args, { maxBuffer: 64 << 20 })) ?? '')
      .split(/\r?\n/u)
      .filter(Boolean),
  );
}

function testedOf(tracked) {
  const tested = new Set();
  for (const file of tracked) {
    const slash = file.lastIndexOf('/') + 1;
    const match = OWN_TEST.exec(file.slice(slash));
    if (match) {
      tested.add(`${file.slice(0, slash)}${match.groups.stem}${match.groups.ext}`);
    }
  }
  return tested;
}

export async function pairsOf({ root, sha, exec, uses = [], docs = new Map(), tracked: given = null }) {
  const tracked = given ? new Set(given) : await trackedAt(root, sha, exec);
  const tested = testedOf(tracked);
  const eligible = (file) => tracked.has(file) && !TEST_FILE.test(file) && !tested.has(file);
  const linked = new Set(
    [...uses, ...docLinksOf(docs, tracked)].flatMap((use) =>
      !use.target ? [] : [`${use.file}\n${use.target}`, `${use.target}\n${use.file}`],
    ),
  );
  for (const link of uses.filter((use) => use.route && use.target)) {
    for (const use of uses.filter(
      (one) => !one.route && one.target && (one.file === link.file || one.target === link.file),
    )) {
      const near = use.file === link.file ? use.target : use.file;
      linked.add(`${near}\n${link.target}`).add(`${link.target}\n${near}`);
    }
  }
  const commits = new Map();
  const together = new Map();
  for (const files of await commitsOf(root, sha, exec)) {
    if (files.length > BIG_COMMIT) {
      continue;
    }
    const kept = [...new Set(files)].filter(eligible).toSorted();
    for (const file of kept) {
      commits.set(file, (commits.get(file) ?? 0) + 1);
    }
    for (let i = 0; i < kept.length; i += 1) {
      for (let j = i + 1; j < kept.length; j += 1) {
        const key = `${kept[i]}\n${kept[j]}`;
        together.set(key, (together.get(key) ?? 0) + 1);
      }
    }
  }
  const pairs = [];
  for (const [key, shared] of together) {
    const [a, b] = key.split('\n');
    const shareOfLess = shared / Math.min(commits.get(a), commits.get(b));
    if (shared >= MIN_SHARED && shareOfLess >= MIN_SHARE && !linked.has(key)) {
      pairs.push({ a, b, shared, shareOfLess });
    }
  }
  return pairs.toSorted((x, y) => y.shared - x.shared || x.a.localeCompare(y.a));
}
