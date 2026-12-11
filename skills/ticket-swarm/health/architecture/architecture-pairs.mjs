// Hidden pairs (SPEC 5.10): two files that changed in the same commits and do not import each other.
const MIN_SHARED = 5;
const MIN_SHARE = 0.5;
const BIG_COMMIT = 30;
const TEST_FILE = /\.(?:test|spec)\.[^./]+$/u;
const OWN_TEST = /^(?<stem>.+?)(?:\.e2e)?\.(?:test|spec)(?<ext>\.[^./]+)$/u;

const DOC_FILE = /(?:^|\/)SKILL\.md$|^docs\/(?:SPEC|MAP)\.md$/u;

/** Whether `file` is a doc whose named files count as links. */
export const isLinkDoc = (file) => DOC_FILE.test(file);

/**
 * The links of the docs: `{ file, target }` for each tracked file that a doc names by its path, from the repo root or
 * from the doc's folder. `texts` maps a doc path to its text.
 * @param {Map<string, string>} texts
 * @param {Iterable<string>} tracked
 * @returns {Array<{ file: string, target: string }>}
 */
export function docLinksOf(texts, tracked) {
  const files = [...tracked];
  const links = [];
  for (const [doc, text] of texts) {
    if (!isLinkDoc(doc) || typeof text !== 'string') {
      continue;
    }
    const dir = doc.includes('/') ? doc.slice(0, doc.lastIndexOf('/') + 1) : '';
    for (const target of files) {
      if (target === doc) {
        continue;
      }
      const names = [target, ...(dir && target.startsWith(dir) ? [target.slice(dir.length)] : [])];
      if (names.some((name) => namedIn(text, name))) {
        links.push({ file: doc, target });
      }
    }
  }
  return links;
}

/** Whether `text` holds `name` as a whole path. */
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

/** The files of each commit up to `sha`, as lists. */
async function commitsOf(root, sha, exec) {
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

/** The files that have a test file of their own next to them. */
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

/**
 * The hidden pairs of the repo at `sha`: from 5 shared commits and 50% of the commits of the file that changed less.
 * `uses` are the imports (`{ file, target }`); a commit of over 30 files counts for no pair, and a file with its own
 * test is no pair.
 * @param {{ root: string, sha: string, exec: Function, uses?: Array<{ file: string, target?: string | null, route?: boolean }>, docs?: Map<string, string> }} opts
 * @returns {Promise<Array<{ a: string, b: string, shared: number, shareOfLess: number }>>}
 */
export async function pairsOf({ root, sha, exec, uses = [], docs = new Map() }) {
  const tracked = await trackedAt(root, sha, exec);
  const tested = testedOf(tracked);
  const eligible = (file) => tracked.has(file) && !TEST_FILE.test(file) && !tested.has(file);
  const linked = new Set(
    [...uses, ...docLinksOf(docs, tracked)].flatMap((use) =>
      !use.target ? [] : [`${use.file}\n${use.target}`, `${use.target}\n${use.file}`],
    ),
  );
  // A file that imports a page that fetches a route, or that the page imports, moves with the module that serves it.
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
