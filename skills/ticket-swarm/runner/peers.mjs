// Peers: the other live runs of this repo, the files they change and the lines they tell each other.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * @typedef {{ key: string, base: string, pid: number, running: number[], files: string[] }} Peer
 */

/** A heartbeat older than this belongs to a runner that hangs or died (it beats every 10 s). */
const FRESH_MS = 30e3;
const SHOWN_FILES = 5;

/** True when a process with this id exists. */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** The lines of a git command run in `cwd`; none when it fails (no repo, no such ref). */
function gitLines(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/u).filter(Boolean) : [];
}

function defaultBranch(cwd) {
  const [remote] = gitLines(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  const names = [remote, 'main', 'master'].filter(Boolean);
  return names.find((b) => gitLines(cwd, 'rev-parse', '--verify', b).length > 0);
}

/** The paths that `base` and the branches of the `running` tickets change against the default branch. */
export function changedFiles(cwd, base, running) {
  const main = defaultBranch(cwd);
  if (!main) {
    return [];
  }
  const refs = [base, ...running.flatMap((n) => [`ticket/${n}`, `ticket/${n}-coder`, `ticket/${n}-tester`])];
  const files = refs.flatMap((ref) => gitLines(cwd, 'diff', '--name-only', `${main}...${ref}`));
  return [...new Set(files)].toSorted();
}

/** The content of a JSON file, or null when it is missing or half written. */
function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
}

/**
 * The runs of swarm folder `dir` with a fresh heartbeat and a live process.
 * @param {string} dir
 * @param {Date} now
 * @param {(pid: number) => boolean} isAlive
 * @returns {Peer[]}
 */
export function livePeers(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive).map(({ key, base, pid, state }) => {
    const running = Object.entries(state?.tickets ?? {})
      .filter(([, T]) => T.phase === 'running')
      .map(([n]) => Number(n));
    return { key, base, pid, running, files: base ? changedFiles(dir, base, running) : [] };
  });
}

/**
 * The base branches of the live runs of swarm folder `dir`: cheap, with no git call.
 * @param {string} dir
 * @param {Date} now
 * @param {(pid: number) => boolean} isAlive
 * @returns {string[]}
 */
export function liveBases(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive)
    .map((r) => r.base)
    .filter(Boolean);
}

/**
 * The keys of the live runs of swarm folder `dir`: cheap, with no git call.
 * @param {string} dir
 * @param {Date} now
 * @param {(pid: number) => boolean} isAlive
 * @returns {string[]}
 */
export function liveKeys(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive).map((r) => r.key);
}

/** The runs of `dir` with a fresh heartbeat and a live process, with their state file. */
function liveRuns(dir, now, isAlive) {
  if (!existsSync(dir)) {
    return [];
  }
  const runs = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.alive'))) {
    const beat = readJson(path.join(dir, f));
    if (!beat || !(now.getTime() - Date.parse(beat.t) < FRESH_MS) || !isAlive(beat.pid)) {
      continue;
    }
    const key = f.slice(0, -'.alive'.length);
    const state = readJson(path.join(dir, `${key}.json`));
    runs.push({ key, base: state?.base ?? '', pid: beat.pid, state });
  }
  return runs;
}

/**
 * The paths in both lists, once each, in the order of `a`.
 * @param {string[]} a
 * @param {string[]} b
 */
export function overlap(a, b) {
  const other = new Set(b);
  return [...new Set(a)].filter((f) => other.has(f));
}

const ticketList = (running) => running.map((n) => `#${n}`).join(' ') || 'none';

/** `swarm.mjs peers [--json]`: print the live runs of the repo. */
export function showPeers(cfg, a) {
  const live = livePeers(path.join(cfg.root, '.claude', 'swarm'), new Date(), pidAlive);
  if (a.includes('--json')) {
    console.log(JSON.stringify(live, null, 2));
    return;
  }
  if (live.length === 0) {
    console.log('no live runs');
  }
  for (const p of live) {
    console.log(`${p.key} (base ${p.base}, pid ${p.pid}) tickets ${ticketList(p.running)}, ${p.files.length} files`);
    for (const f of p.files) {
      console.log(`  ${f}`);
    }
  }
}

function overlapLine(key, files) {
  const more = files.length > SHOWN_FILES ? ', ...' : '';
  return `PEER overlap: ${key} ${files.length} files: ${files.slice(0, SHOWN_FILES).join(', ')}${more}`;
}

/**
 * What a starting run writes: `own` for its log, `others[key]` for the log of each other live run.
 * @param {Peer} self
 * @param {Peer[]} peers
 * @returns {{ own: string[], others: Record<string, string[]> }}
 */
export function peerLines(self, peers) {
  const rest = peers.filter((p) => p.key !== self.key);
  const own = [];
  const others = {};
  if (rest.length > 0) {
    own.push(`PEERS: ${rest.map((p) => `${p.key} (tickets ${ticketList(p.running)})`).join(', ')}`);
  }
  for (const p of rest) {
    others[p.key] = [`PEER live: ${self.key} base ${self.base} tickets ${ticketList(self.running)}`];
    const shared = overlap(self.files, p.files);
    if (shared.length > 0) {
      own.push(overlapLine(p.key, shared));
      others[p.key].push(overlapLine(self.key, shared));
    }
  }
  return { own, others };
}
