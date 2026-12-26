import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { dryRun, gateCommand, lacks, seatsFor } from './dry-run.mjs';
import { addMachine, findMachine, isReady, trialOf } from './store.mjs';

const big = { cpus: 16, memoryGb: 16, sharedMb: 2048, diskGb: 100, arch: 'x64' };
const PASS = `node -e "setTimeout(()=>{},300)"`;

const trial = (t, checks, { limits = big, key = 'one', retest } = {}) => {
  const f = machinesFixture(t, { checks, retest });
  addMachine({ name: 'atlas', host: 'atlas.test' }, f.home);
  const dial = (machine, home) => {
    const line = f.dial(machine, home);
    return {
      ...line,
      call: async (args, input) => (args[0] === 'limits' ? JSON.stringify(limits) : line.call(args, input)),
    };
  };
  const go = async () =>
    await dryRun({ id: 'atlas', cwd: f.root, home: f.home, dial, scan: async () => key, waitMs: 50 });
  return { ...f, go, trial: () => trialOf('atlas', f.home), machine: () => findMachine('atlas', f.home) };
};

test('a machine that passes every step joins this repo', async (t) => {
  const f = trial(t, [PASS]);
  const result = await f.go();
  assert.equal(f.trial().state, 'done');
  assert.ok(result.gates >= 1 && result.gateMs > 0);
  assert.equal(result.quick, 4);
  assert.equal(isReady(f.machine(), f.repo), true);
  assert.deepEqual([f.machine().hostKey, f.machine().cpus], ['one', 16]);
});

test('a small machine is refused before any code is sent to it', async (t) => {
  const f = trial(t, [PASS], { limits: { ...big, cpus: 1, memoryGb: 2 } });
  assert.equal(await f.go(), null);
  assert.equal(f.trial().why, 'It has 1 CPU cores. A test machine needs 4.');
  assert.deepEqual(f.calls, []);
  assert.equal(isReady(f.machine(), f.repo), false);
});

test('tests that fail there keep the machine out', async (t) => {
  const f = trial(t, [`node -e "console.log('no Chrome');process.exit(1)"`]);
  assert.equal(await f.go(), null);
  assert.deepEqual([f.trial().state, f.trial().step], ['fail', 3]);
  assert.match(f.trial().detail, /no Chrome/u);
});

const FLAKY = `node -e "console.log('test at say.mjs:1:1');process.exit(1)"`;

test('a test file that fails once and passes alone does not keep the machine out', async (t) => {
  const f = trial(t, [FLAKY], { retest: 'node -e 0 --' });
  assert.ok(await f.go());
  assert.equal(f.trial().state, 'done');
});

test('a test file that fails alone too is named, with its output', async (t) => {
  const f = trial(t, [FLAKY], { retest: `${FLAKY} --` });
  assert.equal(await f.go(), null);
  assert.deepEqual(f.trial().files, ['say.mjs']);
  assert.match(f.trial().detail, /say\.mjs/u);
});

test('a machine that never shows up says so', async (t) => {
  const f = trial(t, [PASS], { key: null });
  assert.equal(await f.go(), null);
  assert.match(f.trial().why, /never showed up/u);
});

test('a machine whose key changed is not trusted', async (t) => {
  const f = trial(t, [PASS]);
  await f.go();
  const stranger = await dryRun({
    id: 'atlas',
    cwd: f.root,
    home: f.home,
    dial: f.dial,
    scan: async () => 'two',
    waitMs: 50,
  });
  assert.equal(stranger, null);
  assert.match(f.trial().why, /another key/u);
});

const at = (n, ms, ok = true) => ({ n, ms, ok });

test('more gates at once count only when they finish sooner than one after the other', () => {
  assert.equal(seatsFor([at(1, 100), at(2, 260)]), 1);
  assert.equal(seatsFor([at(1, 100), at(2, 120)]), 2);
  assert.equal(seatsFor([at(1, 100), at(2, 120), at(3, 178)]), 2);
  assert.equal(seatsFor([at(1, 100), at(2, 110, false)]), 1);
});

test('the gate of a dry run is the whole suite', (t) => {
  const checks = ['npm run check', 'npm test'];
  assert.equal(gateCommand(machinesFixture(t, { checks, rerun: ['npm test', 'unit {e2e}'] }).root), 'npm test');
  assert.equal(gateCommand(machinesFixture(t, { checks }).root), 'npm test');
  assert.equal(gateCommand(machinesFixture(t).root), null);
});

test('what a machine lacks is named with what it needs', () => {
  assert.equal(lacks(big), null);
  assert.match(lacks({ ...big, sharedMb: 64 }), /64 MB of shared memory\. A test machine needs 1024/u);
});
