import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { done, getIssue, gh, readMark } from '../../update-gh-board/board.mjs';
import { AUTO_MERGE_DEPS } from '../runner/commands/automerge.mjs';
import { opt } from '../runner/commands/options.mjs';
import { gitRaw, gitText } from './files.mjs';
import { buildOutgoing, cleaner, OUTGOING_REFS } from './outgoing.mjs';
import { privateDir } from './store.mjs';

const GENERATED = /^.*generated with \[?claude code.*$/gimu;
const TRAILER = /^co-authored-by:.*$/gimu;
const ENDED = new Set(['merged', 'closed']);

const DEPS = {
  getIssue,
  closeParent: (cfg, parent, body) => done(cfg, parent, { body }),
  catchUp: AUTO_MERGE_DEPS.catchUp,
  tty: undefined,
  log: (line) => console.log(line),
};

const depsOf = (cfg, deps) => ({ ...DEPS, gh: (args, more) => gh(args, { root: cfg.root, ...more }), ...deps });

const recordFile = (root, parent) => path.join(privateDir(root), 'publish', `${Number(parent)}.json`);

export function readPublish(root, parent) {
  try {
    return JSON.parse(readFileSync(recordFile(root, parent), 'utf8'));
  } catch {
    return null;
  }
}

function writePublish(root, record) {
  const file = recordFile(root, record.parent);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

function markOf(root) {
  const mark = readMark(root);
  if (!mark || mark.broken) {
    throw new Error('Publishing needs a repo in private mode with a readable marker.');
  }
  return mark;
}

function defaultBranchOf(root) {
  try {
    return gitText(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).slice('origin/'.length);
  } catch {}
  for (const name of ['main', 'master']) {
    try {
      gitRaw(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`]);
      return name;
    } catch {}
  }
  throw new Error('The origin remote has no default branch here: fetch it first.');
}

const contains = (root, commit, of) => {
  try {
    gitRaw(root, ['merge-base', '--is-ancestor', commit, of]);
    return true;
  } catch {
    return false;
  }
};

function catchUpWith(d, cfg, parent, into) {
  const ref = `refs/remotes/origin/${into}`;
  if (contains(cfg.root, ref, `refs/heads/parent/${parent}`)) {
    return;
  }
  const result = d.catchUp(cfg.root, parent, ref);
  if (result.code !== 0) {
    throw new Error(`Catching up parent/${parent} with ${into} failed: ${result.out.slice(-300)}`);
  }
}

const slug = (title) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, 50)
    .replace(/^-+|-+$/gu, '') || 'feature';

const bodyOf = (text, coAuthor) =>
  (coAuthor ? text : text.replace(GENERATED, '').replace(TRAILER, '')).replace(/\r/gu, '').trim();

const codeOf = ({ base, tip, name, title, body, into, to }) =>
  createHash('sha1')
    .update(JSON.stringify([base, tip, name, title, body, into, to.repo, to.head]))
    .digest('hex')
    .slice(0, 12);

function changedFiles(root, base, tip) {
  const fields = gitRaw(root, ['diff', '--name-status', '--no-renames', '-z', base, tip])
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  return Array.from({ length: fields.length / 2 }, (_, at) => ({ status: fields[2 * at], file: fields[2 * at + 1] }));
}

const targetOf = (mark, name) =>
  mark.fork
    ? { repo: mark.sharedRepo, remote: mark.fork.remote, head: `${mark.fork.repo.split('/')[0]}:${name}` }
    : { repo: mark.sharedRepo, remote: 'origin', head: name };

function review(root, { parent, name, title, body, coAuthor, into }) {
  const branch = `parent/${parent}`;
  const texts = { 'pull request title': title, 'pull request body': body };
  const built = buildOutgoing(root, { branch, name, title, coAuthor, texts });
  const to = targetOf(markOf(root), name);
  const shown = { parent: Number(parent), name, title, body, coAuthor, branch, into, to };
  return {
    ...shown,
    base: built.base,
    tip: built.tip,
    commits: built.commits,
    files: changedFiles(root, built.base, built.tip),
    findings: built.findings,
    code: codeOf({ ...shown, base: built.base, tip: built.tip }),
  };
}

export async function preparePublish(cfg, parent, options = {}, deps = {}) {
  const d = depsOf(cfg, deps);
  const { root } = cfg;
  markOf(root);
  const issue = d.getIssue(cfg, Number(parent));
  const open = issue.children.filter((one) => one.state !== 'CLOSED').map((one) => `#${one.number}`);
  if (open.length > 0) {
    throw new Error(`Children of #${parent} are still open: ${open.join(', ')}.`);
  }
  gitRaw(root, ['fetch', '--quiet', 'origin']);
  const into = defaultBranchOf(root);
  catchUpWith(d, cfg, parent, into);
  const old = readPublish(root, parent);
  const kept = old?.pushed && !ENDED.has(old.state) ? old : null;
  const had = old?.pushed ?? old?.had;
  const coAuthor = options.coAuthor ?? cfg.publish?.coAuthor !== false;
  const title = (options.title ?? kept?.title ?? cleaner(cfg.repo)(issue.title)).trim() || 'Feature';
  const name = kept?.name ?? options.name ?? slug(title);
  const at = { parent, name, title, coAuthor, into };
  const given = options.body ?? kept?.body;
  const drafted =
    given ??
    review(root, { ...at, body: '' })
      .commits.map((one) => `- ${one.subject}`)
      .join('\n');
  const made = review(root, { ...at, body: bodyOf(drafted, coAuthor) });
  if (made.tip === made.base) {
    throw new Error(`parent/${parent} has nothing of yours to publish.`);
  }
  return writePublish(root, {
    ...made,
    state: 'review',
    ...(had && { had }),
    ...(kept && { pushed: kept.pushed, pr: kept.pr }),
  });
}

function push(root, { to, name, pushed }) {
  const ref = `refs/heads/${name}`;
  try {
    const there = gitText(root, ['ls-remote', to.remote, ref]).split('\t')[0];
    const lease = there ? (pushed ?? '') : '';
    gitRaw(root, ['push', `--force-with-lease=${ref}:${lease}`, to.remote, `${OUTGOING_REFS}${name}:${ref}`]);
  } catch (error) {
    const why = String(error.stderr ?? error.message)
      .trim()
      .slice(-400);
    throw new Error(`The push of ${name} to ${to.remote} was refused: ${why}`, { cause: error });
  }
}

const numberOf = (url) => Number(String(url).trim().split('/').pop());

function openPr(d, record) {
  const { to, name, into, title, body } = record;
  const list = ['pr', 'list', '--repo', to.repo, '--head', name, '--state', 'open'];
  const found = JSON.parse(d.gh([...list, '--json', 'number,url,headRepositoryOwner']) || '[]');
  const owner = (to.head.includes(':') ? to.head.split(':')[0] : to.repo.split('/')[0]).toLowerCase();
  const own = found.find((one) => one.headRepositoryOwner?.login?.toLowerCase() === owner);
  if (own) {
    return { number: own.number, url: own.url };
  }
  const create = ['pr', 'create', '--repo', to.repo, '--base', into, '--head', to.head];
  const url = d
    .gh([...create, '--title', title, '--body', body], { approved: true })
    .trim()
    .split('\n')
    .at(-1);
  return { number: numberOf(url), url };
}

export async function approvePublish(cfg, parent, { code } = {}, deps = {}) {
  const d = depsOf(cfg, deps);
  const { root } = cfg;
  const seen = readPublish(root, parent);
  if (!seen) {
    throw new Error(`Nothing to approve: prepare the publish of #${parent} first.`);
  }
  gitRaw(root, ['fetch', '--quiet', 'origin']);
  const now = review(root, seen);
  if (!code || code !== now.code || code !== seen.code) {
    throw new Error(`#${parent} changed since this review: prepare it again and approve what it shows.`);
  }
  if (now.findings.length > 0) {
    throw new Error(`#${parent} has ${now.findings.length} finding(s): nothing is published.`);
  }
  push(root, { ...now, pushed: seen.pushed ?? seen.had });
  const record = writePublish(root, { ...seen, ...now, pushed: now.tip });
  if (seen.pr) {
    const edit = ['pr', 'edit', String(seen.pr.number), '--repo', now.to.repo];
    d.gh([...edit, '--title', now.title, '--body', now.body], { approved: true });
  }
  return writePublish(root, { ...record, state: 'published', pr: seen.pr ?? openPr(d, now) });
}

export async function publishStatus(cfg, parent, deps = {}) {
  const d = depsOf(cfg, deps);
  const record = readPublish(cfg.root, parent);
  if (!record?.pr || record.state === 'merged') {
    return record;
  }
  const view = ['pr', 'view', String(record.pr.number), '--repo', record.to.repo, '--json', 'state,url'];
  const { state } = JSON.parse(d.gh(view));
  if (state === 'MERGED') {
    d.closeParent(cfg, Number(parent), 'Published and merged upstream.');
    return writePublish(cfg.root, { ...record, state: 'merged' });
  }
  return writePublish(cfg.root, { ...record, state: state === 'CLOSED' ? 'closed' : 'published' });
}

function shownReview(record) {
  return [
    `REVIEW of #${record.parent} for ${record.to.repo}: ${record.to.head} into ${record.into}`,
    `title: ${record.title}`,
    `body:\n${record.body}`,
    ...record.commits.map((one) => `commit ${one.sha.slice(0, 8)} ${one.subject}`),
    ...record.files.map((one) => `file ${one.status} ${one.file}`),
    ...record.findings.map((one) => `FINDING ${one.where}: ${one.what}`),
    record.findings.length > 0
      ? 'Nothing can be approved while there are findings.'
      : `Nothing is published yet. To approve, type in your own terminal: delamain swarm publish ${record.parent} --approve ${record.code}`,
  ].join('\n');
}

export async function publishCommand(cfg, args, deps = {}) {
  const d = depsOf(cfg, deps);
  const parent = Number(args[0]);
  if (!parent) {
    throw new Error('publish needs a parent issue number');
  }
  if (args.includes('--status')) {
    const record = await publishStatus(cfg, parent, deps);
    d.log(record ? `${record.state.toUpperCase()} ${record.pr?.url ?? ''}`.trim() : 'Nothing prepared.');
    return;
  }
  if (args.includes('--approve')) {
    if (!(d.tty ?? process.stdin.isTTY)) {
      throw new Error('Only a person approves a publish: run it in a terminal you type in, or use the Web UI.');
    }
    const record = await approvePublish(cfg, parent, { code: opt(args, '--approve', '') }, deps);
    d.log(`PUBLISHED ${record.pr.url}`);
    return;
  }
  const file = opt(args, '--body-file', null);
  const options = {
    title: opt(args, '--title', undefined),
    name: opt(args, '--name', undefined),
    body: file ? readFileSync(file, 'utf8') : undefined,
    coAuthor: args.includes('--no-co-author') ? false : undefined,
  };
  d.log(shownReview(await preparePublish(cfg, parent, options, deps)));
}
