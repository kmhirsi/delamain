import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { machinesFixture, silentRecord } from '../../fixtures/machines-harness.mjs';
import { runOnMachines } from './pool.mjs';
import { downOf, patchMachine, readRunLog, repoKey, writeTrial } from './store.mjs';

const runner = (f) => {
  const seen = { out: '', taken: [], lost: [] };
  const go = async (cmd, more = {}, options = {}) =>
    await runOnMachines(
      { cwd: f.root, cmd, kind: 'gate', by: 'runner', timeoutMs: 60e3, ...more },
      {
        newRecord: silentRecord,
        home: f.home,
        dial: f.dial,
        pollMs: 20,
        onOut: (chunk) => {
          seen.out += chunk;
        },
        onTaken: (m) => seen.taken.push(m.id),
        onLost: (m) => seen.lost.push(m.id),
        ...options,
      },
    );
  return { seen, go };
};

test('a run on a machine gives back its output and its exit code', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  const { seen, go } = runner(f);
  const passed = await go('node say.mjs');
  assert.deepEqual([passed.kind, passed.code, passed.machine], ['test', 0, 'atlas']);
  assert.match(seen.out, /^first\r?\n$/u);
  assert.equal((await go('node -e "process.exit(3)"')).code, 3);
  assert.deepEqual(
    readRunLog(f.home).map((r) => [r.machine, r.result]),
    [
      ['atlas', 'ok'],
      ['atlas', 'fail'],
    ],
  );
  assert.deepEqual(readdirSync(path.join(f.at('atlas'), 'runs')), []);
});

test('work that is not committed runs too, and the checkout stays as it was', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  writeFileSync(path.join(f.root, 'say.mjs'), "import './new.mjs';\n");
  writeFileSync(path.join(f.root, 'new.mjs'), "console.log('not committed');\n");
  const before = [f.git('status', '--porcelain'), f.git('rev-parse', 'HEAD')];
  const { seen, go } = runner(f);
  assert.equal((await go('node say.mjs')).code, 0);
  assert.match(seen.out, /not committed/u);
  assert.deepEqual([f.git('status', '--porcelain'), f.git('rev-parse', 'HEAD')], before);
});

test('a run from a folder of the repo starts in that folder', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  const { seen, go } = runner(f);
  await go('node -p "process.cwd()"', { cwd: path.join(f.root, 'docs', 'agents') });
  assert.match(seen.out.trim(), /docs[\\/]agents$/u);
});

test('a machine that does not answer hands its run to the next one', async (t) => {
  const f = machinesFixture(t);
  f.join('fast', { gateMs: 10 });
  f.join('slow', { gateMs: 1000 });
  f.dead.add('fast');
  const { seen, go } = runner(f);
  const result = await go('node say.mjs');
  assert.deepEqual([result.code, result.machine], [0, 'slow']);
  assert.deepEqual([seen.taken, seen.lost], [['fast', 'slow'], ['fast']]);
  assert.match(downOf('fast', f.home).why, /does not answer/u);
  assert.equal((await go('node say.mjs')).machine, 'slow');
  assert.equal(seen.lost.length, 1, 'a machine that is down is left alone for a while');
});

test('with no machine that answers the run comes home', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  f.dead.add('atlas');
  const { go } = runner(f);
  assert.equal(await go('node say.mjs'), null);
  assert.equal(readRunLog(f.home).at(-1).result, 'home');
});

test('a repo that no machine joined never leaves this PC', async (t) => {
  const f = machinesFixture(t);
  assert.equal(await runner(f).go('node say.mjs'), null);
  assert.equal(existsSync(path.join(f.home, '.claude')), false);
});

test('a machine in a dry run takes no gate', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  writeTrial('atlas', { pid: process.pid, state: 'run', step: 1 }, f.home);
  assert.equal(await runner(f).go('node say.mjs'), null);
});

const overlap = (text) => {
  let open = 0;
  let most = 0;
  for (const mark of text.match(/[<>]/gu) ?? []) {
    open += mark === '<' ? 1 : -1;
    most = Math.max(most, open);
  }
  return most;
};
const slow = (file) =>
  `node -e "const fs=require('fs');fs.appendFileSync('${file}','<');setTimeout(()=>fs.appendFileSync('${file}','>'),900)"`;
const untilBothRun = (file) =>
  `node -e "const fs=require('fs');fs.appendFileSync('${file}','<');const end=Date.now()+40000;const look=()=>fs.readFileSync('${file}','utf8').split('<').length>2||Date.now()>end?fs.appendFileSync('${file}','>'):setTimeout(look,50);look()"`;

test('a full machine makes the next gate wait, and a test file of an agent has a seat of its own', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  const { go } = runner(f);
  const file = path.join(f.base, 'marks').replaceAll('\\', '/');
  await Promise.all([go(slow(file)), go(slow(file))]);
  assert.equal(overlap(readFileSync(file, 'utf8')), 1);
  const mixed = `${file}-mixed`;
  await Promise.all([go(untilBothRun(mixed)), go(untilBothRun(mixed), { kind: 'quick' })]);
  assert.equal(overlap(readFileSync(mixed, 'utf8')), 2);
});

test('two gates share two machines in place of waiting for the faster one', async (t) => {
  const f = machinesFixture(t);
  f.join('fast', { gateMs: 10 });
  f.join('slow', { gateMs: 5000 });
  const { seen, go } = runner(f);
  const file = path.join(f.base, 'marks').replaceAll('\\', '/');
  await Promise.all([go(slow(file)), go(slow(file))]);
  assert.deepEqual(seen.taken.toSorted(), ['fast', 'slow']);
});

test('a run over its limit is stopped and says so', async (t) => {
  const f = machinesFixture(t);
  f.join('atlas');
  const { go } = runner(f);
  const result = await go('node -e "setTimeout(()=>{},60000)"', { timeoutMs: 1500 });
  assert.deepEqual([result.kind, result.code], ['timeout', 124]);
});

test('a command that needs an install gets it once for each lock file', async (t) => {
  const f = machinesFixture(t, {
    install: `node -e "require('fs').mkdirSync('lib');require('fs').writeFileSync('lib/n',String(Math.random()))"`,
    shareDeps: { keys: ['say.mjs'], dirs: ['lib'] },
  });
  f.join('atlas');
  const { seen, go } = runner(f);
  const read = `node -p "require('fs').readFileSync('lib/n','utf8')"`;
  await go(read);
  await go(read);
  const [first, second] = seen.out.trim().split(/\r?\n/u);
  assert.equal(first, second);
  writeFileSync(path.join(f.root, 'say.mjs'), 'changed\n');
  await go(read);
  assert.notEqual(seen.out.trim().split(/\r?\n/u).at(-1), first);
});

test('a shallow clone runs on a machine too', async (t) => {
  const f = machinesFixture(t);
  f.git('commit', '-q', '--allow-empty', '-m', 'second');
  const shallow = path.join(f.base, 'shallow');
  f.git('clone', '-q', '--depth', '1', pathToFileURL(f.root).href, shallow);
  const own = { ...f, root: shallow };
  own.join('atlas');
  patchMachine('atlas', () => ({ repos: { [repoKey(shallow)]: { ok: true, gateMs: 1, gates: 1 } } }), f.home);
  const { seen, go } = runner(own);
  assert.equal((await go('node say.mjs')).code, 0);
  assert.deepEqual(seen.lost, []);
});
