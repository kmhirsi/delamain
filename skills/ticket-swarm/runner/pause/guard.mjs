// What an agent must leave alone: the main checkout, the branches the swarm does not own and the remote.
// The runner compares a snapshot from before an agent with one from after it. It detects, it prevents nothing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defaultBranch } from '../run-files/proc.mjs';

/** The local branches of the swarm: `ticket/<n>[-<role>]` and `parent/<n>`. Runs at the same time move them. */
const OWN_RE = /^(?:ticket\/\d+(?:-.+)?|parent\/\d+)$/u;
/** A remote that takes longer than this counts as unreachable. */
const REMOTE_TIMEOUT_MS = 15e3;
/** The committer of a merge or squash made on GitHub. */
const GITHUB_COMMITTER = 'GitHub <noreply@github.com>';

/**
 * @typedef {Record<string, string>} Refs Branch name to commit.
 * @typedef {{ head: string, files: Record<string, string>, branches: Refs, remotes: Record<string, Refs | null> }} Snapshot
 */

/** The output of a git command, untrimmed; null when it fails. It never asks for a password. */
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

/** The branches of `<sha><space or tab>refs/heads/<name>` lines. */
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

/** Each tracked file with an uncommitted change: its status and the hash of its content. */
function dirtyFiles(root) {
  // `--no-optional-locks`: the owner may run git in this checkout at the same time.
  const out = mustRead(root, '--no-optional-locks', 'status', '--porcelain', '-z', '--no-renames', '-uno');
  const rows = out
    .split('\0')
    .filter(Boolean)
    .map((e) => [e.slice(3), `${e.slice(0, 2)} ${contentHash(path.join(root, e.slice(3)))}`]);
  return Object.fromEntries(rows);
}

/**
 * The state of the repo whose main checkout is `root`. A remote that cannot be read is null.
 * @returns {Snapshot}
 */
export function snapshotRepo(root) {
  const branch = read(root, ['symbolic-ref', '-q', 'HEAD'])?.trim() ?? 'detached';
  const remotes = mustRead(root, 'remote')
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => {
      const out = read(root, ['ls-remote', '--heads', name], REMOTE_TIMEOUT_MS);
      return [name, out === null ? null : refs(out)];
    });
  const local = refs(mustRead(root, 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/heads/'));
  return {
    head: `${branch} ${mustRead(root, 'rev-parse', 'HEAD').trim()}`,
    files: dirtyFiles(root),
    branches: Object.fromEntries(Object.entries(local).filter(([name]) => !OWN_RE.test(name))),
    remotes: Object.fromEntries(remotes),
  };
}

/** The new commits when `to` is `from` moved forward; null when it is not, or git cannot show it. */
function forward(root, from, to, ...options) {
  if (!from || !to || from === to || read(root, ['merge-base', '--is-ancestor', from, to]) === null) {
    return null;
  }
  const out = read(root, ['rev-list', ...options, `${from}..${to}`]);
  return out === null ? null : out.trim().split('\n');
}

/** True when a local ref moved forward by landings only, or only to commits that `remoteTip` holds (a pull). */
function movedByOthers(root, from, to, landed, remoteTip) {
  const commits = forward(root, from, to);
  if (commits === null) {
    return false;
  }
  const pulled = Boolean(remoteTip) && read(root, ['merge-base', '--is-ancestor', to, remoteTip]) !== null;
  return pulled || commits.every((sha) => landed.has(sha));
}

/** True when the ref moved forward and GitHub committed every new first-parent commit. */
function movedOnGitHub(root, from, to) {
  const lines = forward(root, from, to, '--first-parent', '--no-commit-header', '--format=%cn <%ce>');
  return lines !== null && lines.every((line) => line === GITHUB_COMMITTER);
}

/**
 * A copy of `after` in which every move that plainly came from others has its `before` value: a local branch or
 * `HEAD` moved forward by landings or by a pull, and the default branch of `origin` moved forward on GitHub.
 * What git cannot show to be one of these stays.
 * @param {string} root
 * @param {Snapshot} before
 * @param {Snapshot} after
 * @param {Set<string>} landed
 * @returns {Snapshot}
 */
export function withoutOthersMoves(root, before, after, landed) {
  const main = defaultBranch(root);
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

/** One line for each name that is new, gone or has another value. */
function differences(before, after, line) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .map((name) => {
      const kind = Object.hasOwn(before, name) ? 'moved' : 'new';
      return line(name, Object.hasOwn(after, name) ? kind : 'deleted');
    });
}

/**
 * What differs between two snapshots, one line each; empty when nothing does.
 * @param {Snapshot} before
 * @param {Snapshot} after
 * @returns {string[]}
 */
export function changedSince(before, after) {
  const head = before.head === after.head ? [] : [`main checkout HEAD: ${before.head} -> ${after.head}`];
  const files = differences(before.files, after.files, (name) => `main checkout file changed: ${name}`);
  const branches = differences(before.branches, after.branches, (name, kind) => `branch ${kind}: ${name}`);
  const remotes = Object.entries(before.remotes).flatMap(([remote, old]) => {
    const now = after.remotes[remote];
    // An unreachable remote says nothing.
    return old && now ? differences(old, now, (name, kind) => `remote branch ${kind}: ${remote}/${name}`) : [];
  });
  return [...head, ...files, ...branches, ...remotes];
}
