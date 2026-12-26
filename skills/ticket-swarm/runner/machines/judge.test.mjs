import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { machinesFixture, silentRecord } from '../../fixtures/machines-harness.mjs';
import { setupDiff, verdictText } from './judge.mjs';
import { runOnMachines } from './pool.mjs';
import { findMachine, readRunLog, trialOf } from './store.mjs';

const SWARM = { retest: 'node run.mjs' };
const RUN = [
  "import { existsSync, readFileSync } from 'node:fs';",
  "if (process.argv.length === 2 && existsSync('flaky')) { console.log('✖ failing tests:\\n\\ntest at a.test.mjs:1:1\\n✖ it works'); process.exit(1); }",
  "const files = process.argv.length > 2 ? process.argv.slice(2) : ['a.test.mjs', 'b.test.mjs'].filter((f) => existsSync(f));",
  "const bad = files.filter((f) => readFileSync(f, 'utf8').includes('bad') || existsSync(process.env.BROKEN_FILE));",
  'for (const f of bad) console.log(`✖ failing tests:\\n\\ntest at ${f}:1:1\\n✖ it works`);',
  'process.exitCode = bad.length > 0 ? 1 : 0;',
].join('\n');

function fixture(t) {
  const f = machinesFixture(t, SWARM, { files: { 'run.mjs': RUN, 'a.test.mjs': 'good' } });
  const broken = path.join(f.base, 'broken');
  const dial = (machine) => {
    const line = f.dial(machine);
    return {
      ...line,
      call: async (args, input) =>
        await line.call(
          args,
          args[0] === 'start'
            ? JSON.stringify({ ...JSON.parse(input), env: { BROKEN_FILE: `${broken}-${machine.id}` } })
            : input,
        ),
    };
  };
  const seen = { verdicts: [], aside: [], judged: 0 };
  const go = async (cmd = 'node run.mjs', kind = 'gate') =>
    await runOnMachines(
      { cwd: f.root, cmd, kind, timeoutMs: 60e3 },
      {
        newRecord: silentRecord,
        home: f.home,
        dial,
        pollMs: 20,
        onJudge: () => {
          seen.judged += 1;
        },
        onVerdict: (text) => seen.verdicts.push(text),
        onAside: (machine, why) => seen.aside.push([machine.id, why]),
      },
    );
  const breakOn = (id) => writeFileSync(`${broken}-${id}`, '');
  const write = (name, text) => writeFileSync(path.join(f.root, name), text);
  return { ...f, seen, go, breakOn, write, heal: (id) => rmSync(`${broken}-${id}`) };
}

test('a gate that a change breaks says so, and the machine keeps its place', async (t) => {
  const f = fixture(t);
  f.join('atlas');
  assert.equal((await f.go()).code, 0);
  f.write('a.test.mjs', 'bad');
  assert.equal((await f.go()).code, 1);
  assert.match(f.seen.verdicts[0], /The machine is fine: these tests pass on atlas .* so this change broke them\.$/u);
  assert.equal(findMachine('atlas', f.home).repos[f.repo].ok, true);
  assert.equal(readRunLog(f.home).at(-1).result, 'fail');
});

test('a machine that changed is set aside, and the run goes to the next one', async (t) => {
  const f = fixture(t);
  f.join('atlas', { gateMs: 100 });
  assert.equal((await f.go()).machine, 'atlas');
  f.join('lenovo', { gateMs: 1e6 });
  f.breakOn('atlas');
  const result = await f.go();
  assert.deepEqual([result.code, result.machine], [0, 'lenovo']);
  assert.equal(f.seen.aside[0][0], 'atlas');
  assert.match(f.seen.aside[0][1], /This machine changed\. The tests that failed also fail there on [\da-f]{8}/u);
  assert.equal(findMachine('atlas', f.home).repos[f.repo].ok, false);
  const { state, files, why } = trialOf('atlas', f.home);
  assert.deepEqual([state, files, why], ['fail', ['a.test.mjs'], f.seen.aside[0][1]]);
  assert.deepEqual(
    readRunLog(f.home).map((r) => [r.machine, r.result]),
    [
      ['atlas', 'ok'],
      ['atlas', 'lost'],
      ['lenovo', 'ok'],
    ],
  );
});

test('with no other machine, a run on one that changed comes back to this PC', async (t) => {
  const f = fixture(t);
  f.join('atlas');
  await f.go();
  f.breakOn('atlas');
  assert.equal(await f.go(), null);
  assert.equal(f.seen.aside.length, 1);
});

test('new tests that fail are of the change, and test files of agents are not judged', async (t) => {
  const f = fixture(t);
  f.join('atlas');
  await f.go();
  f.write('b.test.mjs', 'bad');
  assert.equal((await f.go('node run.mjs', 'quick')).code, 1);
  assert.equal(f.seen.judged, 0);
  assert.equal((await f.go()).code, 1);
  assert.match(f.seen.verdicts[0], /are new since [\da-f]{8}, the last commit that passed on atlas\.$/u);
});

test('what a change runs its tests with is named', () => {
  const before = { tools: ['go@1.24'], packages: [], install: 'make', env: {} };
  const after = { tools: ['go@1.25'], packages: ['postgresql'], install: 'make deps', env: {} };
  const changed = setupDiff(before, after);
  assert.deepEqual(changed, ['tools go@1.24 → go@1.25', 'packages none → postgresql', 'the install command']);
  assert.deepEqual(setupDiff(before, before), []);
  assert.match(
    verdictText({ changed, isNew: false, sha: 'abcdef1234' }, 'atlas'),
    /on abcdef12, so this change broke them\. It also changes what the tests run with: tools go@1\.24 → go@1\.25; /u,
  );
});

test('a test that passes when it runs again is flaky, and no one is to blame', async (t) => {
  const f = fixture(t);
  f.join('atlas');
  await f.go();
  f.write('flaky', '');
  assert.equal((await f.go()).code, 1);
  assert.match(f.seen.verdicts[0], /^Neither: .* They are flaky: a\.test\.mjs$/u);
  assert.equal(findMachine('atlas', f.home).repos[f.repo].ok, true);
});

test('with nothing to compare, it says that it does not know', async (t) => {
  const f = fixture(t);
  f.join('atlas');
  f.write('a.test.mjs', 'bad');
  assert.equal((await f.go()).code, 1);
  assert.deepEqual(f.seen.verdicts, ['It is not known which one: there was nothing to compare with on atlas.']);
});
