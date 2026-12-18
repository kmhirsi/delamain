import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_REFS, defaultOf } from '../run-files/proc.mjs';

const OWN_RE = /^(?:ticket\/\d+(?:-.+)?|parent\/\d+)$/u;
const REMOTE_TIMEOUT_MS = 15e3;
const GITHUB_COMMITTER = 'GitHub <noreply@github.com>';

function read(root, args, timeout) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  const r = spawnSync('git', args, { cwd: root, env, timeout, encoding: 'utf8', windowsHide: true, maxBuffer: 64e6 });
  return r.status === 0 ? r.stdout : null;
}

function mustRead(root, ...args) {
  const out = read(root, args);
  if (out === null) {
    throw new Error(`git ${args.join(' ')} failed in ${root}`);
  }
  return out;
}

function refs(out) {
  const rows = out.split('\n').flatMap((line) => {
    const m = /^(?<sha>[0-9a-f]+)\s+refs\/heads\/(?<name>.+)$/u.exec(line.trim());
    return m ? [[m.groups.name, m.groups.sha]] : [];
  });
  return Object.fromEntries(rows);
}

function contentHash(file) {
  try {
    return createHash('sha1').update(readFileSync(file)).digest('hex');
  } catch {
    return 'no file';
  }
}

const BRANCH_LINE = /^# branch\.(?<key>\S+) (?<value>.*)$/u;
const FIELDS_BEFORE_PATH = { 1: 8, u: 10 };

function checkout(root) {
  const out = mustRead(
    root,
    '--no-optional-locks',
    'status',
    '--porcelain=v2',
    '--branch',
    '-z',
    '--no-renames',
    '-uno',
  );
  const branch = {};
  const files = {};
  for (const entry of out.split('\0').filter(Boolean)) {
    const line = BRANCH_LINE.exec(entry)?.groups;
    if (line) {
      branch[line.key] = line.value;
      continue;
    }
    const fields = entry.split(' ');
    const file = fields.slice(FIELDS_BEFORE_PATH[fields[0]]).join(' ');
    files[file] = `${fields[1].replaceAll('.', ' ')} ${contentHash(path.join(root, file))}`;
  }
  if (!/^[0-9a-f]+$/u.test(branch.oid ?? '')) {
    throw new Error(`git status in ${root} names no HEAD commit`);
  }
  const name = branch.head === '(detached)' ? 'detached' : `refs/heads/${branch.head}`;
  return { head: `${name} ${branch.oid}`, files };
}

export function snapshotRepo(root) {
  const { head, files } = checkout(root);
  const remotes = mustRead(root, 'remote')
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => {
      const out = read(root, ['ls-remote', '--heads', name], REMOTE_TIMEOUT_MS);
      return [name, out === null ? null : refs(out)];
    });
  const listed = mustRead(
    root,
    'for-each-ref',
    '--format=%(objectname) %(refname) %(symref:short)',
    'refs/heads/',
    DEFAULT_REFS[0],
  );
  const local = refs(listed);
  const symrefs = new Map(listed.split('\n').map((line) => line.trim().split(' ').slice(1)));
  return {
    head,
    files,
    branches: Object.fromEntries(Object.entries(local).filter(([name]) => !OWN_RE.test(name))),
    remotes: Object.fromEntries(remotes),
    main: defaultOf(symrefs),
  };
}

function forward(root, from, to, ...options) {
  if (!from || !to || from === to || read(root, ['merge-base', '--is-ancestor', from, to]) === null) {
    return null;
  }
  const out = read(root, ['rev-list', ...options, `${from}..${to}`]);
  return out === null ? null : out.trim().split('\n');
}

function movedByOthers(root, from, to, landed, remoteTip) {
  const commits = forward(root, from, to);
  if (commits === null) {
    return false;
  }
  const pulled = Boolean(remoteTip) && read(root, ['merge-base', '--is-ancestor', to, remoteTip]) !== null;
  return pulled || commits.every((sha) => landed.has(sha));
}

function movedOnGitHub(root, from, to) {
  const lines = forward(root, from, to, '--first-parent', '--no-commit-header', '--format=%cn <%ce>');
  return lines !== null && lines.every((line) => line === GITHUB_COMMITTER);
}

export function withoutOthersMoves(root, before, after, landed) {
  const { main } = after;
  const remoteTip = after.remotes.origin?.[main];
  const explained = (from, to) => movedByOthers(root, from, to, landed, remoteTip);
  const [branch, from] = before.head.split(' ');
  const [now, to] = after.head.split(' ');
  const head = branch === now && branch !== 'detached' && explained(from, to) ? before.head : after.head;
  const branches = Object.fromEntries(
    Object.entries(after.branches).map(([name, sha]) => {
      const old = before.branches[name];
      return [name, explained(old, sha) ? old : sha];
    }),
  );
  const remotes = { ...after.remotes };
  const old = before.remotes.origin?.[main];
  if (movedOnGitHub(root, old, remoteTip)) {
    remotes.origin = { ...remotes.origin, [main]: old };
  }
  return { ...after, head, branches, remotes };
}

function differences(before, after, line) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .map((name) => {
      const kind = Object.hasOwn(before, name) ? 'moved' : 'new';
      return line(name, Object.hasOwn(after, name) ? kind : 'deleted');
    });
}

export function changedSince(before, after) {
  const head = before.head === after.head ? [] : [`main checkout HEAD: ${before.head} -> ${after.head}`];
  const files = differences(before.files, after.files, (name) => `main checkout file changed: ${name}`);
  const branches = differences(before.branches, after.branches, (name, kind) => `branch ${kind}: ${name}`);
  const remotes = Object.entries(before.remotes).flatMap(([remote, old]) => {
    const now = after.remotes[remote];
    return old && now ? differences(old, now, (name, kind) => `remote branch ${kind}: ${remote}/${name}`) : [];
  });
  return [...head, ...files, ...branches, ...remotes];
}
