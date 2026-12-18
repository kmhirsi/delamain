import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SEED, shaOrder } from './judge.mjs';

const DRAW = path.resolve(import.meta.dirname, '..', 'draw');
const LANGUAGES = [
  'TypeScript',
  'JavaScript',
  'Python',
  'Go',
  'Rust',
  'Java',
  'Kotlin',
  'C++',
  'C#',
  'Ruby',
  'Swift',
  'Dart',
  'PHP',
  'HCL',
  'Jupyter Notebook',
];
const UX_TOPICS = ['nextjs', 'sveltekit', 'nuxt', 'remix', 'django', 'rails', 'laravel', 'express'];
const FIELDS = 'fullName,isFork,description,stargazersCount,size,defaultBranch,createdAt,language';
const MAX_FILES = 5000;
const DOCS = /\.(?:md|mdx|rst|txt|adoc|png|jpe?g|gif|svg|webp|pdf|ico)$/iu;
const SOURCE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|kts|c|cc|cpp|cxx|h|hpp|cs|rb|swift|dart|php|tf|hcl|ipynb|vue|svelte|astro|lua|scala|ex|exs|zig|sh)$/iu;

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 1 << 28 });

function listing(name, args) {
  const file = path.join(DRAW, `${name}.json`);
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  const rows = JSON.parse(gh(['search', 'repos', ...args, '--json', FIELDS]));
  mkdirSync(DRAW, { recursive: true });
  writeFileSync(file, `${JSON.stringify({ args, at: new Date().toISOString(), rows }, null, 1)}\n`);
  return { args, rows };
}

const trees = new Map();
function treeOf(repo) {
  if (!trees.has(repo.fullName)) {
    const out = gh(['api', `repos/${repo.fullName}/git/trees/${repo.defaultBranch}?recursive=1`]);
    const tree = JSON.parse(out);
    const files = tree.tree.filter((one) => one.type === 'blob').map((one) => one.path);
    trees.set(repo.fullName, { files, truncated: Boolean(tree.truncated) });
  }
  return trees.get(repo.fullName);
}

function dropOf(repo) {
  if (repo.isFork) {
    return 'fork';
  }
  const text = `${repo.fullName} ${repo.description ?? ''}`;
  if (/\bmirror\b/iu.test(text)) {
    return 'mirror';
  }
  if (/awesome/iu.test(repo.fullName) || /^awesome\b|curated list/iu.test(repo.description ?? '')) {
    return 'awesome-list';
  }
  const { files, truncated } = treeOf(repo);
  if (truncated || files.length > MAX_FILES) {
    return `over ${MAX_FILES} tracked files (${truncated ? 'tree truncated' : files.length})`;
  }
  const source = files.filter((one) => SOURCE.test(one)).length;
  const docs = files.filter((one) => DOCS.test(one)).length;
  if (source < 10 && docs > 0.8 * files.length) {
    return `docs-only (${source} source files, ${docs} of ${files.length} docs)`;
  }
  return null;
}

function firstAdmissible(rows, taken, extra = () => null) {
  const log = [];
  for (const name of shaOrder(rows.map((one) => one.fullName))) {
    if (taken.has(name)) {
      log.push({ repo: name, drop: 'already drawn' });
      continue;
    }
    const repo = rows.find((one) => one.fullName === name);
    const drop = dropOf(repo) ?? extra(repo);
    log.push({ repo: name, drop: drop ?? 'drawn' });
    if (!drop) {
      return { repo, log };
    }
  }
  return { repo: null, log };
}

function firstCommitAfter(repo, since) {
  const dir = path.join(process.env.DRAW_TMP ?? path.join(DRAW, '.tmp'), repo.fullName.replace('/', '--'));
  if (!existsSync(dir)) {
    execFileSync('git', [
      'clone',
      '-q',
      '--bare',
      '--filter=blob:none',
      `https://github.com/${repo.fullName}.git`,
      dir,
    ]);
  }
  const roots = execFileSync('git', ['log', '--max-parents=0', '--format=%cI', 'HEAD'], { cwd: dir, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .sort();
  return { first: roots[0], after: roots[0] > since };
}

export function drawB() {
  const taken = new Set();
  const picks = [];
  const logs = {};
  for (const language of LANGUAGES) {
    const { rows } = listing(
      `b-${language.replace('++', 'pp').replace('#', 'sharp').replace(/\W+/gu, '-').toLowerCase()}`,
      ['--language', language, '--stars', '100..2000', '--archived=false', '--sort', 'updated', '--limit', '50'],
    );
    const { repo, log } = firstAdmissible(rows, taken);
    logs[language] = log;
    if (repo) {
      taken.add(repo.fullName);
      picks.push({ stratum: 'B', language, repo: repo.fullName, stars: repo.stargazersCount });
    }
  }
  const since = '2026-08-01';
  const { rows } = listing('b-post-cutoff', [
    '--created',
    `>${since}`,
    '--stars',
    '>=100',
    '--archived=false',
    '--sort',
    'updated',
    '--limit',
    '100',
  ]);
  const post = [];
  for (let round = 0; round < 5; round++) {
    const { repo, log } = firstAdmissible(rows, taken, (one) => {
      const source = treeOf(one).files.filter((file) => SOURCE.test(file)).length;
      if (source < 50) {
        return `under 50 source files (${source})`;
      }
      const { first, after } = firstCommitAfter(one, since);
      return after ? null : `first commit ${first}, not after ${since}`;
    });
    post.push(...log.filter((one) => one.drop !== 'already drawn' && !post.some((seen) => seen.repo === one.repo)));
    if (!repo) {
      break;
    }
    taken.add(repo.fullName);
    picks.push({ stratum: 'B', language: 'post-cutoff', repo: repo.fullName, stars: repo.stargazersCount });
  }
  logs['post-cutoff'] = post;
  return { picks, logs };
}

export function candidatesC() {
  const out = {};
  for (const topic of ['firmware', 'kernel']) {
    const { rows } = listing(`c-${topic}`, [
      '--topic',
      topic,
      '--stars',
      '100..2000',
      '--sort',
      'updated',
      '--limit',
      '50',
    ]);
    out[topic] = shaOrder(rows.map((one) => one.fullName)).map((name) => {
      const repo = rows.find((one) => one.fullName === name);
      return { repo: name, drop: dropOf(repo) };
    });
  }
  return out;
}

export function candidatesUx() {
  const out = {};
  for (const topic of UX_TOPICS) {
    const { rows } = listing(`ux-${topic}`, [
      '--topic',
      topic,
      '--stars',
      '100..2000',
      '--sort',
      'updated',
      '--limit',
      '50',
    ]);
    out[topic] = shaOrder(rows.map((one) => one.fullName)).map((name) => {
      const repo = rows.find((one) => one.fullName === name);
      return { repo: name, drop: dropOf(repo) };
    });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const stage = process.argv[2];
  const result = stage === 'b' ? drawB() : stage === 'c' ? candidatesC() : stage === 'ux' ? candidatesUx() : null;
  if (!result) {
    throw new Error('Stage is b, c or ux.');
  }
  writeFileSync(path.join(DRAW, `${stage}-result.json`), `${JSON.stringify({ seed: SEED, ...result }, null, 1)}\n`);
  console.log(JSON.stringify(stage === 'b' ? result.picks : Object.keys(result), null, 1));
}
