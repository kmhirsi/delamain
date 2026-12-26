import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  addMachine,
  markDown,
  patchMachine,
  recordRun,
  repoKey,
  seatDir,
  writeTrial,
} from '../runner/interface-commands.mjs';

const MIN = 60e3;
const GATE = 'npm test';
const FILE = 'node --test src/list.test.mjs';

const PAST = {
  atlas: [
    ['gate', 0, 58, 3.7, 'ok', 12],
    ['quick', 0, 55, 0.4, 'ok', 14],
    ['gate', 0, 52, 3.6, 'fail', 14],
    ['quick', 1, 49, 0.3, 'fail', 13],
    ['gate', 0, 46, 3.7, 'ok', 14],
    ['quick', 0, 41, 0.3, 'ok', 13],
    ['gate', 0, 36, 3.8, 'ok', 13],
    ['quick', 2, 30, 0.6, 'ok', 15],
    ['gate', 0, 24, 3.7, 'ok', 15],
    ['quick', 0, 17, 0.3, 'ok', 16],
    ['gate', 0, 11, 3.7, 'ok', 16],
    ['gate', 1, 57, 3.9, 'ok', 11],
    ['gate', 1, 44, 3.8, 'ok', 12],
    ['gate', 1, 27, 3.7, 'fail', 13],
    ['gate', 1, 15, 3.8, 'ok', 13],
  ],
  forge: [
    ['gate', 0, 56, 5.9, 'ok', 13],
    ['gate', 0, 44, 5.8, 'ok', 15],
    ['quick', 0, 40, 0.7, 'ok', 12],
    ['gate', 0, 31, 6, 'fail', 16],
    ['quick', 1, 22, 0.8, 'ok', 16],
    ['gate', 0, 19, 5.9, 'ok', 14],
  ],
  nimbus: [
    ['gate', 0, 50, 7.5, 'ok', 12],
    ['quick', 0, 33, 0.9, 'ok', 13],
    ['gate', 0, 14, 7, 'lost', 14],
  ],
};

function seat({ id, home, repo, kind, slot, progress, ...owner }) {
  const base = seatDir(id, kind, home);
  const dir = slot === 0 ? base : `${base}.${slot}`;
  mkdirSync(dir, { recursive: true });
  const by = kind === 'gate' ? 'runner' : 'agent';
  const cmd = kind === 'gate' ? GATE : FILE;
  writeFileSync(
    path.join(dir, 'owner.json'),
    JSON.stringify({ cmd, repo, kind, by, role: null, keepMs: 1e9, ...owner }),
  );
  if (progress) {
    writeFileSync(path.join(dir, 'progress.json'), JSON.stringify(progress));
  }
}

const joined = (cpus, gateMs, gates) => ({
  cpus,
  memoryGb: cpus * 2,
  hostKey: 'sample',
  arch: 'x64',
  repo: { ok: true, cmd: GATE, gateMs, gates, quick: Math.floor(cpus / 4) },
});

export function sampleMachines({ root, home, now = Date.now(), pid = process.pid }) {
  rmSync(path.join(home, '.claude', 'swarm-machines'), { recursive: true, force: true });
  const repo = repoKey(root);
  const add = (name, host, os, { repo: here, ...facts }) => {
    addMachine({ name, host, os }, home);
    patchMachine(name, () => ({ ...facts, repos: here ? { [repo]: here } : {} }), home);
  };
  add('atlas', '100.64.0.11', 'linux', joined(16, 3.7 * MIN, 2));
  add('forge', '100.64.0.12', 'windows', joined(12, 5.8 * MIN, 1));
  add('nimbus', '100.64.0.13', 'linux', joined(8, 7.4 * MIN, 1));
  add('kiln', '100.64.0.14', 'macOS', { cpus: 8, memoryGb: 16, hostKey: 'sample' });
  for (const [machine, runs] of Object.entries(PAST)) {
    for (const [kind, slot, ago, minutes, result, ticket] of runs) {
      const spanMs = minutes * MIN;
      const who = kind === 'gate' ? { by: 'runner', cmd: GATE } : { by: 'agent', role: 'coder', cmd: FILE };
      const at = now - ago * MIN;
      recordRun({ at, machine, repo, kind, slot, ticket, ...who, ms: spanMs, spanMs, result }, home);
    }
  }
  const live = { home, repo, pid };
  seat({
    ...live,
    id: 'atlas',
    kind: 'gate',
    slot: 0,
    ticket: 14,
    t: now - 2.6 * MIN,
    progress: { done: 338, total: 470 },
  });
  seat({
    ...live,
    id: 'atlas',
    kind: 'gate',
    slot: 1,
    ticket: 16,
    t: now - 1.4 * MIN,
    progress: { done: 178, total: 470 },
  });
  seat({ ...live, id: 'atlas', kind: 'quick', slot: 0, ticket: 15, role: 'coder', t: now - 5e3, expectMs: 9e3 });
  seat({
    ...live,
    id: 'forge',
    kind: 'gate',
    slot: 0,
    ticket: 13,
    t: now - 3.6 * MIN,
    progress: { done: 291, total: 470 },
  });
  markDown('nimbus', 'It does not answer.', home, now - 6 * MIN);
  const failed = ['src/export/pdf.e2e.test.mjs', 'src/print/preview.e2e.test.mjs'];
  writeTrial(
    'kiln',
    {
      pid,
      state: 'fail',
      step: 3,
      startedAt: now - 20 * MIN,
      gates: [{ done: 470, total: 470, startedAt: now - 18 * MIN }],
      files: failed,
      why: 'The tests do not pass on it.',
      detail: '✖ the PDF has the font of the invoice\n  Error: no font "Inter" on this system',
    },
    home,
  );
  writeFileSync(
    path.join(home, '.claude', 'swarm-machines', 'devices.json'),
    JSON.stringify([
      { name: 'anvil', host: '100.64.0.15', os: 'windows', online: true },
      { name: 'studio-mac', host: '100.64.0.16', os: 'macOS', online: true },
      { name: 'attic', host: '100.64.0.17', os: 'linux', online: false },
    ]),
  );
  return { repo };
}
