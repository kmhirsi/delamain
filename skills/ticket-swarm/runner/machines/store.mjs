import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { commonDir } from '../commands/lockrecord.mjs';
import { processAlive, readJson, readLines, readText, writeAtomic } from '../files.mjs';

export const PORT = 2222;
export const MAX_GATES = 4;
export const COOL_MS = 60e3;
const KEEP_BYTES = 1e6;
const KEEP_LINES = 1500;

export const machinesHome = (home = homedir()) => path.join(home, '.claude', 'swarm-machines');
const listFile = (home) => path.join(machinesHome(home), 'machines.json');
const stateFile = (id, kind, home) => path.join(machinesHome(home), 'state', `${id}.${kind}.json`);
const runsFile = (home) => path.join(machinesHome(home), 'runs.jsonl');
export const seatDir = (id, kind, home) => path.join(machinesHome(home), 'seats', `${id}-${kind}`);
export const keyFile = (home) => path.join(machinesHome(home), 'key');

export function repoKey(cwd) {
  const common = commonDir(cwd);
  const name = path.basename(path.dirname(common)).replaceAll(/[^\w-]/gu, '-');
  return `${name}-${createHash('sha1').update(common).digest('hex').slice(0, 10)}`;
}

export function listMachines(home) {
  const all = readJson(listFile(home))?.machines;
  return Array.isArray(all) ? all.filter((m) => m && typeof m.id === 'string' && typeof m.host === 'string') : [];
}

export const findMachine = (id, home) => listMachines(home).find((m) => m.id === id) ?? null;

function saveAll(machines, home) {
  mkdirSync(machinesHome(home), { recursive: true });
  writeAtomic(listFile(home), `${JSON.stringify({ machines }, null, 2)}\n`);
}

export const idOf = (name) =>
  String(name)
    .toLowerCase()
    .replaceAll(/[^a-z\d]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, 40);

const HOST = /^(?=.{1,253}$)[a-z\d](?:[a-z\d.:-]*[a-z\d])?$/iu;

export function addMachine({ name, host, os = '', port = PORT }, home) {
  const id = idOf(name || host);
  if (!id || !HOST.test(String(host))) {
    throw new Error('A machine needs a name or an address, like my-laptop or 100.64.0.10.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('The port must be a number from 1 to 65535.');
  }
  const all = listMachines(home);
  if (all.some((m) => m.id === id || (m.host === host && m.port === port))) {
    throw new Error(`${name || host} is already there.`);
  }
  const machine = { id, name: String(name || host).slice(0, 60), host, port, os, addedAt: Date.now(), repos: {} };
  saveAll([...all, machine], home);
  return machine;
}

export function patchMachine(id, change, home) {
  const all = listMachines(home);
  const next = all.map((m) => (m.id === id ? Object.assign(m, change(m)) : m));
  saveAll(next, home);
  return next.find((m) => m.id === id) ?? null;
}

export function removeMachine(id, home) {
  saveAll(
    listMachines(home).filter((m) => m.id !== id),
    home,
  );
  for (const kind of ['down', 'trial']) {
    rmSync(stateFile(id, kind, home), { force: true });
  }
}

export function ensureKey(home) {
  const file = keyFile(home);
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'delamain-worker', '-f', file], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
  }
  return readText(`${file}.pub`).trim();
}

function writeState(id, kind, value, home) {
  const file = stateFile(id, kind, home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, JSON.stringify(value));
}

export function markDown(id, why, home, now = Date.now()) {
  const since = readJson(stateFile(id, 'down', home))?.since ?? now;
  writeState(id, 'down', { since, triedAt: now, why }, home);
}

export const markUp = (id, home) => rmSync(stateFile(id, 'down', home), { force: true });

export const downOf = (id, home) => readJson(stateFile(id, 'down', home));

export const cooling = (down, now = Date.now()) => Boolean(down) && now - down.triedAt < COOL_MS;

export const writeTrial = (id, trial, home) => writeState(id, 'trial', trial, home);

export function trialOf(id, home) {
  const trial = readJson(stateFile(id, 'trial', home));
  if (trial?.state === 'run' && !processAlive(trial.pid)) {
    return { ...trial, state: 'fail', why: 'The dry run was stopped.' };
  }
  return trial;
}

export function recordRun(entry, home) {
  const file = runsFile(home);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${JSON.stringify(entry)}\n`);
  if (statSync(file).size > KEEP_BYTES) {
    const kept = readLines(file).slice(-KEEP_LINES);
    writeAtomic(file, `${kept.map((line) => JSON.stringify(line)).join('\n')}\n`);
  }
}

export const readRunLog = (home) => readLines(runsFile(home)).filter((r) => r && Number.isFinite(r.at));

export const isReady = (machine, repo) => machine.repos?.[repo]?.ok === true;

export const readyMachines = (repo, home) => listMachines(home).filter((m) => isReady(m, repo));

export function machinesServe(cwd, home) {
  const all = listMachines(home);
  if (all.length === 0) {
    return false;
  }
  try {
    const repo = repoKey(cwd);
    return all.some((m) => isReady(m, repo));
  } catch {
    return false;
  }
}
