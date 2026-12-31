import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { defaultBranch } from '../run-files/proc.mjs';

const FRESH_MS = 30e3;
const SHOWN_FILES = 5;

export function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function gitLines(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.split(/\r?\n/u).filter(Boolean) : [];
}

export function changedFiles(cwd, base, running) {
  const main = defaultBranch(cwd);
  if (!main) {
    return [];
  }
  const tickets = running.flatMap((n) => [`ticket/${n}`, `ticket/${n}-coder`, `ticket/${n}-tester`]);
  const held = new Set(
    gitLines(cwd, 'for-each-ref', '--format=%(refname:short)', ...tickets.map((b) => `refs/heads/${b}`)),
  );
  const refs = [base, ...tickets.filter((b) => held.has(b))];
  const files = refs.flatMap((ref) => gitLines(cwd, 'diff', '--name-only', `${main}...${ref}`));
  return [...new Set(files)].toSorted();
}

function readJson(file) {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
}

export function livePeers(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive).map(({ key, base, pid, state }) => {
    const running = Object.entries(state?.tickets ?? {})
      .filter(([, T]) => T.phase === 'running')
      .map(([n]) => Number(n));
    return { key, base, pid, running, files: base ? changedFiles(dir, base, running) : [] };
  });
}

export function liveTickets(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive).flatMap(({ state }) =>
    Object.entries(state?.tickets ?? {})
      .filter(([, T]) => T.phase === 'running')
      .map(([n]) => Number(n)),
  );
}

export function liveBases(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive)
    .map((r) => r.base)
    .filter(Boolean);
}

export function liveKeys(dir, now, isAlive) {
  return liveRuns(dir, now, isAlive).map((r) => r.key);
}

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

export function overlap(a, b) {
  const other = new Set(b);
  return [...new Set(a)].filter((f) => other.has(f));
}

const ticketList = (running) => running.map((n) => `#${n}`).join(' ') || 'none';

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
