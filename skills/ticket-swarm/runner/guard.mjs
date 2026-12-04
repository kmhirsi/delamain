// What an agent must leave alone: the main checkout, the branches the swarm does not own and the remote.
// The runner compares a snapshot from before an agent with one from after it. It detects, it prevents nothing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/** The local branches of the swarm: `ticket/<n>[-<role>]` and `parent/<n>`. Runs at the same time move them. */
const OWN_RE = /^(?:ticket\/\d+(?:-.+)?|parent\/\d+)$/u;
/** A remote that takes longer than this counts as unreachable. */
const REMOTE_TIMEOUT_MS = 15e3;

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

/**
 * True when HEAD stayed on its branch and moved forward by commits of `landed` only.
 * @param {string} root
 * @param {Snapshot} before
 * @param {Snapshot} after
 * @param {Set<string>} landed
 */
export function movedByLandings(root, before, after, landed) {
  const [branch, from] = before.head.split(' ');
  const [now, to] = after.head.split(' ');
  if (branch !== now || from === to || read(root, ['merge-base', '--is-ancestor', from, to]) === null) {
    return false;
  }
  const commits = read(root, ['rev-list', `${from}..${to}`]);
  return (
    commits !== null &&
    commits
      .trim()
      .split('\n')
      .every((sha) => landed.has(sha))
  );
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
