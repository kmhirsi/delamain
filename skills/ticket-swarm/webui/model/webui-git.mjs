import { spawn } from 'node:child_process';
import { once, setMaxListeners } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { text as readAll } from 'node:stream/consumers';
import { listFiles, readJson, realDir } from '../../runner/interface-files.mjs';
import { diffTotals, parseWorktrees } from '../../runner/interface-processes.mjs';
import { readFeatures } from './webui-github.mjs';
import { repoFlag } from '../../../update-gh-board/board.mjs';
import { healthSource } from '../health/webui-health.mjs';

export { parseWorktrees } from '../../runner/interface-processes.mjs';

const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'update-gh-board', 'board.mjs');
const SWARM = path.join(import.meta.dirname, '../..', 'swarm.mjs');
const SWARM_WORKTREE = /^(?:t(?<n>\d+)-(?<role>[a-z]+)|p\d+-catchup)$/u;

async function output(file, args, options = {}) {
  const child = spawn(file, args, { windowsHide: true, ...options });
  const [stdout, stderr, [code]] = await Promise.all([
    readAll(child.stdout),
    readAll(child.stderr),
    once(child, 'close'),
  ]);
  if (code !== 0) {
    throw new Error(`${path.basename(file)} failed (${code}): ${stderr.trim()}`);
  }
  return stdout;
}

export async function fetchOrigin(root, { spawn: start = spawn, timeoutMs = 60_000 } = {}) {
  const own = process.env.GIT_SSH_COMMAND || (await git(root, 'config', 'core.sshCommand')).trim();
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    GIT_ASKPASS: '',
    GIT_SSH_COMMAND: `${own || 'ssh'} -o BatchMode=yes`,
    SSH_ASKPASS_REQUIRE: 'never',
  };
  const child = start('git', ['-C', root, 'fetch', '--prune', '--quiet', 'origin'], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env,
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += chunk;
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      child.stderr?.destroy();
      reject(new Error(`git fetch timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`git fetch failed (${code}): ${stderr.trim()}`));
      }
    });
  });
}

export async function git(cwd, ...args) {
  try {
    return await output('git', ['-C', cwd, ...args]);
  } catch {
    return '';
  }
}

async function isCheckout(root) {
  const out = await git(root, 'rev-parse', '--show-toplevel');
  const top = out.trim();
  return top !== '' && path.relative(realDir(top), realDir(root)) === '';
}

function baseOf(root, n) {
  const dir = path.join(root, '.claude', 'swarm');
  for (const file of listFiles(dir).filter((f) => f.endsWith('.json'))) {
    const state = readJson(path.join(dir, file));
    const T = state?.tickets?.[n];
    if (T) {
      return T.base ?? state.base;
    }
  }
  return null;
}

async function branchLines(root, dir, n) {
  const base = n && baseOf(root, n);
  if (!base || base.startsWith('-')) {
    return null;
  }
  const out = await git(dir, 'diff', '--numstat', '--merge-base', base, '--');
  const { added, deleted } = diffTotals(out);
  return { added, deleted };
}

async function readWorktrees(root) {
  const porcelain = await git(root, 'worktree', 'list', '--porcelain');
  const dirs = porcelain
    .split(/\r?\n/u)
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length))
    .filter((dir) => SWARM_WORKTREE.test(path.basename(dir)));
  const numstat = Object.fromEntries(
    await Promise.all(dirs.map(async (dir) => [dir, await git(dir, 'diff', '--numstat', 'HEAD')])),
  );
  const refList = await git(root, 'for-each-ref', '--format=%(refname)', 'refs/swarm/wip/');
  const refs = new Set(refList.split(/\r?\n/u));
  const ticketTrees = parseWorktrees(porcelain, numstat).filter((w) => SWARM_WORKTREE.test(w.name));
  return Promise.all(
    ticketTrees.map(async (w) => {
      const { n, role } = SWARM_WORKTREE.exec(w.name).groups;
      const ref = `refs/swarm/wip/${n}-${role}`;
      const subject = await git(root, 'log', '-1', '--format=%s', w.sha);
      const dir = dirs.find((d) => path.basename(d) === w.name);
      const total = await branchLines(root, dir, n);
      return Object.assign(w, { subject: subject.trim(), wipRef: refs.has(ref) ? ref : null }, total && { total });
    }),
  );
}

async function readBoard(root, run, n) {
  const text = await run(process.execPath, [BOARD, 'json', String(n)], { cwd: root, timeout: 60e3 });
  return JSON.parse(text);
}

async function readPeers(root, run) {
  try {
    return JSON.parse(await run(process.execPath, [SWARM, 'peers', '--json'], { cwd: root, timeout: 60e3 }));
  } catch {
    return [];
  }
}

async function readStale(root, run) {
  const trees = existsSync(path.join(root, '.claude', 'worktrees'));
  if (!trees && (await git(root, 'for-each-ref', 'refs/heads/ticket/')) === '') {
    return [];
  }
  const options = { cwd: root, timeout: 120e3 };
  return JSON.parse(await run(process.execPath, [SWARM, 'gc', '--dry', '--json'], options));
}

export async function hasOrigin(root) {
  return (await git(root, 'remote')).split(/\r?\n/u).includes('origin');
}

async function readClosed(root, run) {
  if (!(await hasOrigin(root))) {
    return [];
  }
  const args = ['issue', 'list', '--state', 'closed', '--limit', '5000', '--json', 'number', ...repoFlag(root)];
  const issues = JSON.parse(await run('gh', args, { cwd: root, timeout: 60e3 }));
  return issues.map((i) => i.number);
}

async function defaultRef(root) {
  const head = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  return head.trim() || 'origin/main';
}

async function readBranches(root) {
  if (!(await hasOrigin(root))) {
    return [];
  }
  const base = await defaultRef(root);
  const format = '--format=%(refname:short)%09%(worktreepath)';
  const localList = await git(root, 'for-each-ref', format, 'refs/heads/');
  const rows = localList
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((row) => row.split('\t'));
  const busy = new Set(rows.filter(([, tree]) => tree).map(([name]) => name));
  const merged = await git(root, 'for-each-ref', '--format=%(refname:short)', `--merged=${base}`, 'refs/heads/');
  const local = merged.split(/\r?\n/u).filter(Boolean);
  const heads = await output('git', ['-C', root, 'ls-remote', '--heads', 'origin'], { timeout: 60e3 });
  const remote = await Promise.all(
    heads
      .split(/\r?\n/u)
      .filter(Boolean)
      .map(async (row) => {
        const [sha, ref] = row.split('\t');
        const name = ref.replace(/^refs\/heads\//u, '');
        try {
          await output('git', ['-C', root, 'merge-base', '--is-ancestor', sha, base]);
          return name;
        } catch {
          return null;
        }
      }),
  );
  const found = [
    ...local.map((name) => ({ name, remote: false })),
    ...remote.filter(Boolean).map((name) => ({ name, remote: true })),
  ];
  return found.filter((b) => !busy.has(b.name) && b.name !== base.replace(/^origin\//u, ''));
}

function liveSource(root) {
  const health = healthSource(root);
  const closing = new AbortController();
  setMaxListeners(0, closing.signal);
  const running = new Set();
  const track = (task) => {
    const done = task.then(
      () => {},
      () => {},
    );
    running.add(done);
    void done.then(() => running.delete(done));
    return task;
  };
  const tracked =
    (read) =>
    (...args) =>
      track(read(...args));
  const run = async (file, args, options) => {
    closing.signal.throwIfAborted();
    return track(output(file, args, { ...options, signal: closing.signal }));
  };
  const fetch = async () => {
    if (await hasOrigin(root)) {
      await fetchOrigin(root);
    }
  };
  return {
    worktrees: tracked(readWorktrees.bind(null, root)),
    peers: tracked(readPeers.bind(null, root, run)),
    stale: tracked(readStale.bind(null, root, run)),
    board: tracked(readBoard.bind(null, root, run)),
    closed: tracked(readClosed.bind(null, root, run)),
    branches: tracked(readBranches.bind(null, root)),
    features: tracked(async () => readFeatures(root, { output: run, git, base: await defaultRef(root) })),
    fetch: tracked(fetch),
    ...health,
    health: tracked(health.health),
    recheck: tracked(health.recheck),
    close: async () => {
      closing.abort();
      await Promise.all([health.close(), ...running]);
    },
  };
}

function recordedSource(root) {
  const read = async () => {
    const data = await Promise.resolve(readJson(path.join(root, 'webui-data.json')));
    return data ?? {};
  };
  return {
    worktrees: async () => {
      const { worktrees = [] } = await read();
      return worktrees;
    },
    peers: async () => {
      const { peers = [] } = await read();
      return peers;
    },
    stale: async () => {
      const { stale = [] } = await read();
      return stale;
    },
    board: async (n) => {
      const { boards } = await read();
      return boards?.[n] ?? null;
    },
    closed: async () => {
      const { closed = [] } = await read();
      return closed;
    },
    branches: async () => {
      const { branches = [] } = await read();
      return branches;
    },
    features: async () => {
      const { features = [] } = await read();
      return features;
    },
    startGate: async () => {
      const { startGate = [] } = await read();
      return startGate;
    },
    health: async () => {
      const { health = null } = await read();
      return health;
    },
    remote: async () => {
      const { remote = null } = await read();
      return remote;
    },
    clock: async () => {
      const ms = Date.parse(String((await read()).now));
      return Number.isFinite(ms) ? ms : null;
    },
  };
}

export async function dataSource(root) {
  return (await isCheckout(root)) ? liveSource(root) : recordedSource(root);
}
