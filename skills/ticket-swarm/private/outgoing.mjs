import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { configPath, loadConfig, readMark } from '../../update-gh-board/board.mjs';
import { gitRaw, gitText, isPrivatePath, upstreamOf } from './files.mjs';
import { changesOf, findLeaks } from './leaks.mjs';

export const OUTGOING_REFS = 'refs/delamain/outgoing/';

const TICKET = /^#\d+\s+/u;
const TRAILER = /^co-authored-by:.*$/gimu;
const FIXED = { name: 'Delamain', email: 'delamain@localhost', date: '2000-01-01T00:00:00Z' };

const envOf = ({ name, email, date }) => ({
  ...process.env,
  GIT_AUTHOR_NAME: name,
  GIT_AUTHOR_EMAIL: email,
  GIT_AUTHOR_DATE: date,
  GIT_COMMITTER_NAME: name,
  GIT_COMMITTER_EMAIL: email,
  GIT_COMMITTER_DATE: date,
});

const commitTree = (root, { tree, parent, message, author }) =>
  gitText(root, ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'], {
    env: envOf(author),
    input: `${message}\n`,
  });

const treeOf = (root, commit) => gitText(root, ['rev-parse', `${commit}^{tree}`]);

function commitOf(root, sha) {
  const format = '--format=%an%x00%ae%x00%aI%x00%P%x00%B';
  const [name, email, date, parents, message] = gitRaw(root, ['log', '-1', format, sha]).toString('utf8').split('\0');
  return { sha, author: { name, email, date }, parents: parents.split(' '), message: message.trim() };
}

function filterOf(root, { theirs, extra, index }) {
  const env = { ...process.env, GIT_INDEX_FILE: index };
  const trees = new Map();
  return (commit) => {
    if (!trees.has(commit)) {
      gitRaw(root, ['read-tree', commit], { env });
      const hidden = gitRaw(root, ['ls-files', '-z'], { env })
        .toString('utf8')
        .split('\0')
        .filter((file) => file && isPrivatePath(file, extra) && !theirs.has(file));
      if (hidden.length > 0) {
        gitRaw(root, ['update-index', '-z', '--force-remove', '--stdin'], { env, input: `${hidden.join('\0')}\0` });
      }
      trees.set(commit, gitText(root, ['write-tree'], { env }));
    }
    return trees.get(commit);
  };
}

function takeFrom(root, { onto, from, commits, filtered, index }) {
  const changed = commits.flatMap((one) => changesOf(root, filtered(one.parents[0]), filtered(one.sha)));
  const entries = new Map(
    gitRaw(root, ['ls-tree', '-r', '-z', '--full-tree', from])
      .toString('utf8')
      .split('\0')
      .filter(Boolean)
      .map((row) => row.split('\t'))
      .map(([head, file]) => [file, head.split(' ')]),
  );
  const rows = [...new Set(changed.map((one) => one.file))].map((file) => {
    const [mode, , sha] = entries.get(file) ?? ['0', null, '0'.repeat(40)];
    return `${mode} ${sha}\t${file}\0`;
  });
  const env = { ...process.env, GIT_INDEX_FILE: index };
  gitRaw(root, ['read-tree', onto], { env });
  gitRaw(root, ['update-index', '-z', '--index-info'], { env, input: rows.join('') });
  return gitText(root, ['write-tree'], { env });
}

function replay(root, { from, onto, to }) {
  const wrap = (tree, parent) => commitTree(root, { tree, parent, message: 'replay', author: FIXED });
  const base = wrap(from);
  try {
    const args = ['merge-tree', '--write-tree', `--merge-base=${base}`, wrap(onto, base), wrap(to, base)];
    return gitText(root, args);
  } catch (error) {
    if (error.status === 1) {
      return null;
    }
    throw error;
  }
}

export function cleaner(ticketRepo) {
  const repo = ticketRepo?.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const references = [
    ...(repo ? [new RegExp(`(?:https?://github\\.com/)?${repo}(?:/(?:issues|pull)/\\d+|#\\d+)?`, 'giu')] : []),
    /#\d+|\bGH-\d+/giu,
  ];
  return (subject) =>
    references
      .reduce((text, pattern) => text.replace(pattern, ''), subject.replace(TICKET, ''))
      .replace(/\(\s*(?:[,;]\s*)*\)/gu, '')
      .replace(/\s+/gu, ' ')
      .replace(/[\s,;:]+$/u, '')
      .trim();
}

function messageOf(subject, commits, coAuthor) {
  const trailers = coAuthor ? commits.flatMap((one) => one.message.match(TRAILER) ?? []) : [];
  const lines = [...new Set(trailers)];
  return lines.length > 0 ? `${subject}\n\n${lines.join('\n')}` : subject;
}

const subjectOf = (one) => one.message.split('\n')[0];

function chainOf(root, run) {
  const { base, tip, filtered, clean, title, coAuthor, index } = run;
  const commits = gitText(root, ['rev-list', '--first-parent', '--reverse', `${base}..${tip}`])
    .split('\n')
    .filter(Boolean)
    .map((sha) => commitOf(root, sha));
  const chain = [];
  let head = base;
  let pending = [];
  const add = ({ tree, parent, subject, from }) => {
    const message = messageOf(subject, from, coAuthor);
    const sha = commitTree(root, { tree, parent, message, author: from.at(-1).author });
    chain.push({ sha, parent, subject, from });
    head = sha;
  };
  const catchUp = (one) => one.parents.length > 1 && one.parents.slice(1).every((p) => isAncestor(root, p, base));
  const ticketed = () => pending.findLast((one) => TICKET.test(subjectOf(one)));
  const land = (tree) => {
    if (tree && tree !== treeOf(root, head)) {
      add({ tree, parent: head, subject: clean(subjectOf(ticketed())) || clean(title), from: pending });
      pending = [];
    }
  };
  for (const one of commits) {
    if (catchUp(one)) {
      if (ticketed()) {
        const onto = treeOf(root, head);
        land(takeFrom(root, { onto, from: filtered(one.sha), commits: pending, filtered, index }));
      }
      continue;
    }
    pending.push(one);
    if (TICKET.test(subjectOf(one))) {
      land(
        pending.reduce(
          (at, next) => at && replay(root, { from: filtered(next.parents[0]), onto: at, to: filtered(next.sha) }),
          treeOf(root, head),
        ),
      );
    }
  }
  const end = filtered(tip);
  if (end !== treeOf(root, head)) {
    const last = chain.pop();
    add({
      tree: end,
      parent: last?.parent ?? base,
      subject: last?.subject ?? clean(title),
      from: [...(last?.from ?? []), ...(pending.length > 0 ? pending : commits.slice(-1))],
    });
  }
  return { head, chain };
}

function isAncestor(root, commit, of) {
  try {
    gitRaw(root, ['merge-base', '--is-ancestor', commit, of]);
    return true;
  } catch {
    return false;
  }
}

const configOf = (root) => (existsSync(configPath(root)) ? loadConfig(root) : {});

export function buildOutgoing(root, { branch, name, title, coAuthor = true, texts = {} }) {
  if (!readMark(root)) {
    throw new Error('Only a repo in private mode has a history to clean.');
  }
  gitRaw(root, ['check-ref-format', `${OUTGOING_REFS}${name}`]);
  const { repo: ticketRepo, swarm } = configOf(root);
  const extra = swarm?.log ? [swarm.log] : [];
  const tip = gitText(root, ['rev-parse', '--verify', `${branch}^{commit}`]);
  const base = gitText(root, ['merge-base', upstreamOf(root), tip]);
  const theirs = new Set(
    gitRaw(root, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', base]).toString('utf8').split('\0'),
  );
  const tmp = mkdtempSync(path.join(tmpdir(), 'delamain-outgoing-'));
  try {
    const index = path.join(tmp, 'index');
    const filtered = filterOf(root, { theirs, extra, index });
    const clean = cleaner(ticketRepo);
    const { head, chain } = chainOf(root, { base, tip, filtered, clean, title, coAuthor, index });
    const findings = findLeaks(root, { base, tip: head, name, theirs, extra, ticketRepo, texts });
    const ref = `${OUTGOING_REFS}${name}`;
    gitRaw(root, findings.length === 0 && head !== base ? ['update-ref', ref, head] : ['update-ref', '-d', ref]);
    return { base, tip: head, commits: chain.map(({ sha, subject }) => ({ sha, subject })), findings };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
