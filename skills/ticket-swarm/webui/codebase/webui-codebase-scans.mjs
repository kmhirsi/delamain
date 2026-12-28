import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  isLoose,
  linesNow,
  lockFilesIn,
  packagesCall,
  placedLeaks,
  readLeaks,
  readPackages,
  secretsCall,
} from '../../health/architecture-record.mjs';
import { privateState } from '../../private/state.mjs';
import { onPath } from '../../providers/find-bin.mjs';
import { sh } from '../../runner/run-files/proc.mjs';
import { git } from '../model/webui-git.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { readKept, writeKept } from './webui-codebase-records.mjs';

const FILE = 'scans.json';
const WAIT_MS = 5 * 60e3;
const ASK_MS = 20e3;
const LOCKS_MAX = 100;
const going = new Map();

const PROGRAMS = {
  packages: {
    name: 'OSV-Scanner',
    bin: 'osv-scanner',
    ask: ['--version'],
    least: [2, 0, 0],
    settings: ['osv-scanner.toml'],
    install: {
      win32: 'winget install Google.OSVScanner',
      darwin: 'brew install osv-scanner',
      other: 'go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest',
    },
  },
  secrets: {
    name: 'gitleaks',
    bin: 'gitleaks',
    ask: ['version'],
    least: [8, 19, 0],
    settings: ['.gitleaks.toml', '.gitleaksignore'],
    install: {
      win32: 'winget install Gitleaks.Gitleaks',
      darwin: 'brew install gitleaks',
      other: 'go install github.com/zricethezav/gitleaks/v8@latest',
    },
  },
};

export const isScan = (kind) => typeof kind === 'string' && Object.hasOwn(PROGRAMS, kind);

const isIn = (root, file) => {
  const rel = path.relative(root, file);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
};

export function programAt(root, bin, env = process.env) {
  const dirs = String(env.PATH ?? env.Path ?? '')
    .split(path.delimiter)
    .map((dir) => dir.replaceAll('"', ''))
    .filter((dir) => path.isAbsolute(dir) && !isIn(root, dir));
  return onPath(bin, { env: { PATH: dirs.join(path.delimiter) } })[0] ?? null;
}

const isOlder = (found, least) => {
  const at = least.findIndex((part, i) => part !== found[i]);
  return at !== -1 && found[at] < least[at];
};

async function readyOf(root, kind, { run, find }) {
  const { name, bin, ask, least, install } = PROGRAMS[kind];
  const line = install[process.platform] ?? install.other;
  const program = find(root, bin);
  if (!program) {
    return { problem: `${name} is not installed.`, install: line };
  }
  const { out } = await run(program, ask, { cwd: root, timeoutMs: ASK_MS });
  const found = /(\d+)\.(\d+)\.(\d+)/u.exec(out)?.slice(1).map(Number);
  return found && isOlder(found, least)
    ? { problem: `${name} ${found.join('.')} is too old. ${least.join('.')} or later is needed.`, install: line }
    : { program };
}

export const headSha = async (root) => (await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD')).trim() || null;
const trackedIn = async (root) => (await git(root, 'ls-files', '-z')).split('\0').filter(Boolean);

function digestOf(root, file) {
  try {
    return createHash('sha256')
      .update(readFileSync(path.join(root, file)))
      .digest('hex');
  } catch {
    return null;
  }
}

async function scanPackages(root, program, tracked, { run }) {
  const all = lockFilesIn(tracked);
  const files = all.slice(0, LOCKS_MAX);
  if (files.length === 0) {
    return { problem: 'This repo has no lock file that it can read.' };
  }
  const digests = Object.fromEntries(files.map((file) => [file, digestOf(root, file)]));
  const offline = Boolean(privateState(root));
  const answer = await run(program, packagesCall(files, { offline }), { cwd: root, timeoutMs: WAIT_MS });
  return {
    ...readPackages(answer, files),
    files: digests,
    skipped: all.length - files.length,
    loose: files.filter(isLoose),
  };
}

const blamesOf = (root, files, tracked, run) =>
  files
    .filter((file) => tracked.includes(file))
    .reduce(async (before, file) => {
      const blames = await before;
      const args = ['blame', '--incremental', 'HEAD', '--', file];
      const { code, out } = await run('git', args, { cwd: root, timeoutMs: ASK_MS });
      return blames.set(file, linesNow(code === 0 ? out : ''));
    }, Promise.resolve(new Map()));

async function scanSecrets(root, program, tracked, { run }) {
  const { problem, leaks } = readLeaks(await run(program, secretsCall(), { cwd: root, timeoutMs: WAIT_MS }));
  const blames = await blamesOf(root, [...new Set(leaks.map((one) => one.file))], tracked, run);
  const shallow = (await git(root, 'rev-parse', '--is-shallow-repository')).trim() === 'true';
  return { problem, ...placedLeaks(leaks, blames), shallow };
}

const SCANS = { packages: scanPackages, secrets: scanSecrets };

async function scanned(root, kind, { run = sh, find = programAt, now = Date.now() }) {
  const at = new Date(now).toISOString().slice(0, 10);
  const { program, ...missing } = await readyOf(root, kind, { run, find });
  if (!program) {
    return { at, ...missing };
  }
  const tracked = await trackedIn(root);
  const sha = await headSha(root);
  const settings = tracked.filter((file) => PROGRAMS[kind].settings.includes(path.posix.basename(file)));
  return { at, sha, settings, ...(await SCANS[kind](root, program, tracked, { run })) };
}

const keyOf = (root, kind) => `${path.resolve(root)}\n${kind}`;

export async function scan(root, kind, opts = {}) {
  const key = keyOf(root, kind);
  if (!going.has(key)) {
    const work = scanned(root, kind, opts)
      .catch(() => ({ at: null, problem: 'It could not be started.' }))
      .then((result) => writeKept(root, FILE, { ...readKept(root, FILE), [kind]: result }))
      .finally(() => going.delete(key));
    going.set(key, work);
  }
  await going.get(key);
}

const listOf = (value) => (Array.isArray(value) ? value : []);

function staleFiles(root, files) {
  return Object.entries(files ?? {})
    .filter(([file, digest]) => digestOf(root, file) !== digest)
    .map(([file]) => file);
}

export function scansOf(root, { sha = null } = {}) {
  const held = readKept(root, FILE);
  const isPrivate = Boolean(privateState(root));
  return Object.fromEntries(
    Object.entries(PROGRAMS).map(([kind, { name }]) => {
      const { files, sha: at, ...one } = held[kind] ?? {};
      return [
        kind,
        {
          name,
          at: null,
          problem: null,
          install: null,
          ...one,
          ...(kind === 'packages'
            ? { packages: listOf(one.packages), files: Object.keys(files ?? {}), changed: staleFiles(root, files) }
            : { leaks: listOf(one.leaks), changed: at && sha && at !== sha ? ['HEAD'] : [] }),
          isPrivate,
          running: going.has(keyOf(root, kind)),
        },
      ];
    }),
  );
}

export const scanRoute =
  ({ root, changed, ...opts }) =>
  async (req, res) => {
    try {
      guard(req);
      const { kind, join } = (await readBody(req)) ?? {};
      if (!isScan(kind)) {
        reply(res, 400, { error: 'Say what to check: packages or secrets.' });
        return;
      }
      if (join !== true || going.has(keyOf(root, kind))) {
        await scan(root, kind, opts);
        changed?.();
      }
      reply(res, 200, { scans: scansOf(root, { sha: await headSha(root) }) });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
