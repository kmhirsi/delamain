// The Provider of a run and of each ticket attempt: chosen with `--provider`, saved in the state, kept by a resume.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider } from '../../providers/index.mjs';
import { debug } from '../commands/debug.mjs';
import { Swarm } from '../loop/loop.mjs';
import { STARTS } from '../commands/start.mjs';
import {
  REAL,
  N,
  PARENT,
  OPTIONS,
  UNFINISHED,
  git,
  commitFile,
  makeRepo,
  configOf,
  stateFile,
  readState,
  seedState,
  fakeCli,
  FLAT,
  assertStandInRound,
} from '../../fixtures/run-provider-harness.mjs';

void test('getProvider takes the id, else the configured default, else claude', () => {
  const cfg = { swarm: { provider: 'standin' } };
  assert.equal(getProvider(cfg, 'claude').id, 'claude');
  assert.equal(getProvider({}, 'standin').id, 'standin');
  assert.equal(getProvider(cfg).id, 'standin');
  assert.equal(getProvider({}).id, 'claude');
  assert.throws(() => getProvider({}, 'nope'), /nope[\s\S]*claude,[\s\S]*standin/u);
});

void test('getProvider with an id keeps the flat overrides on the default Provider', () => {
  const cfg = { swarm: { ...FLAT } };
  assert.equal(getProvider(cfg, 'standin').mapModel('sonnet', cfg), 'standin-sonnet');
  assert.equal(getProvider(cfg, 'claude').mapModel('sonnet', cfg), 'flat-sonnet');
  assert.equal(cfg.swarm.provider, undefined);
});

void test('a new run takes the given Provider and save() records it', (t) => {
  const root = makeRepo(t);
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'standin' });
  assert.equal(swarm.provider.id, 'standin');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'standin');
});

void test('with no flag and nothing saved, the repo default is used and saved', (t) => {
  const root = makeRepo(t);
  const fresh = new Swarm(configOf(root, { provider: 'standin' }), 't200', 'base');
  assert.equal(fresh.provider.id, 'standin');
  fresh.save();
  assert.equal(readState(root, 't200').provider, 'standin');

  seedState(root, 't201', { phases: ['resume'] });
  const old = new Swarm(configOf(root), 't201', 'base');
  assert.equal(old.provider.id, 'claude');
  old.save();
  assert.equal(readState(root, 't201').provider, 'claude');
});

void test('a saved Provider wins over a changed default', (t) => {
  const root = makeRepo(t);
  const first = new Swarm(configOf(root), 't200', 'base');
  first.t(N).phase = 'critical';
  first.save();
  const again = new Swarm(configOf(root, { provider: 'standin' }), 't200', 'base');
  assert.equal(again.provider.id, 'claude');
  again.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('a different --provider is refused while a ticket is unfinished, naming the saved one', (t) => {
  const root = makeRepo(t);
  for (const [i, phase] of UNFINISHED.entries()) {
    const key = `t${300 + i}`;
    seedState(root, key, { provider: 'standin', phases: ['done', phase] });
    const before = readFileSync(stateFile(root, key), 'utf8');
    assert.throws(() => new Swarm(configOf(root), key, 'base', { provider: 'claude' }), /standin/u, phase);
    assert.equal(readFileSync(stateFile(root, key), 'utf8'), before, `${phase}: state unchanged`);
    assert.equal(new Swarm(configOf(root), key, 'base', { provider: 'standin' }).provider.id, 'standin');
  }
});

void test('when every ticket is done or closed, a new --provider replaces the saved one', (t) => {
  const root = makeRepo(t);
  seedState(root, 't200', { provider: 'standin', phases: ['done', 'closed'] });
  const swarm = new Swarm(configOf(root), 't200', 'base', { provider: 'claude' });
  assert.equal(swarm.provider.id, 'claude');
  swarm.save();
  assert.equal(readState(root, 't200').provider, 'claude');
});

void test('an unknown Provider is refused with the registered ones and writes no state', (t) => {
  const root = makeRepo(t);
  assert.throws(
    () => new Swarm(configOf(root), 't200', 'base', { provider: 'nope' }),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  assert.equal(existsSync(stateFile(root, 't200')), false);
});

void test('model and co-author overrides follow the Provider of the run', (t) => {
  const root = makeRepo(t);
  const cfg = configOf(root, { ...FLAT });
  const other = new Swarm(cfg, 't200', 'base', { provider: 'standin' });
  assert.equal(other.provider.mapModel('sonnet', other.cfg), 'standin-sonnet');
  assert.equal(other.coAuthor('sonnet'), 'Co-Authored-By: Stand-in (standin-sonnet) <noreply@example.com>');
  const usual = new Swarm(cfg, 't201', 'base');
  assert.equal(usual.provider.mapModel('sonnet', usual.cfg), 'flat-sonnet');
  assert.match(usual.coAuthor('sonnet'), /Flat Author/u);
});

void test('`run <parent> --provider` saves the Provider in the run state', OPTIONS, async (t) => {
  const root = makeRepo(t);
  fakeCli(t, root);
  const args = [String(PARENT), '--base', 'base', '--provider', 'standin'];
  await STARTS.run({ cfg: configOf(root), current: '' }, args);
  assert.equal(readState(root, `p${PARENT}`).provider, 'standin');
});

void test('`run` and `ticket` refuse a conflicting or unknown --provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const env = { cfg: configOf(root), current: '' };
  seedState(root, `p${PARENT}`, { provider: 'standin', phases: ['critical'] });
  seedState(root, `t${N}`, { provider: 'standin', phases: ['critical'] });
  await assert.rejects(
    async () => STARTS.run(env, [String(PARENT), '--base', 'base', '--provider', 'claude']),
    /standin/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, [String(N), '--base', 'base', '--provider', 'claude']),
    /standin/u,
  );
  await assert.rejects(
    async () => STARTS.run(env, ['8', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  await assert.rejects(
    async () => STARTS.ticket(env, ['201', '--base', 'base', '--provider', 'nope']),
    /nope[\s\S]*claude,[\s\S]*standin/u,
  );
  assert.equal(existsSync(stateFile(root, 'p8')), false);
  assert.equal(existsSync(stateFile(root, 't201')), false);
  assert.equal(runs.length, 0);
});

void test('`ticket <n> --provider standin` runs every agent and cost record on the stand-in', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const args = [String(N), '--base', 'base', '--provider', 'standin'];
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, args);
  assertStandInRound(root, `t${N}`, runs);
});

void test('a rerun resumes a stopped ticket on the saved Provider, not the default', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root, { ...FLAT }), `t${N}`, 'base', { provider: 'standin' });
  first.t(N).phase = 'critical';
  first.save();
  await STARTS.ticket({ cfg: configOf(root, { ...FLAT }), current: '' }, [String(N), '--base', 'base']);
  assertStandInRound(root, `t${N}`, runs);
});

void test('debug runs its agent on the saved Provider', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const first = new Swarm(configOf(root), `t${N}`, 'base', { provider: 'standin' });
  first.t(N).phase = 'critical';
  first.save();
  await debug(configOf(root), [`t${N}`, String(N), '--prompt', 'look again']);
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.equal(readState(root, `t${N}`).provider, 'standin');
});

void test('catch-up uses the Provider saved in the run of the parent', OPTIONS, async (t) => {
  const root = makeRepo(t);
  const runs = fakeCli(t, root);
  const branch = `parent/${PARENT}`;
  git(root, 'checkout', '-q', '-b', branch);
  commitFile(root, 'clash.txt', 'parent side\n');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'clash.txt', 'main side\n');
  seedState(root, `p${PARENT}`, { base: branch, provider: 'standin', phases: ['done'] });
  // The fake merger does not settle the conflict, so the catch-up stops.
  await assert.rejects(
    async () => STARTS.catchup({ cfg: configOf(root, { ...FLAT }), current: 'main' }, [String(PARENT)]),
    /not settled/u,
  );
  assert.deepEqual(
    runs.map((r) => r.bin),
    ['standin'],
  );
  assert.match(runs[0].prompt, /Co-Authored-By: Stand-in \(/u);
});

void test('the command help and the ticket-swarm skill document --provider', () => {
  const dir = path.resolve(import.meta.dirname, '..', '..');
  const help = REAL.execFileSync(process.execPath, [path.join(dir, 'swarm.mjs'), 'help'], { encoding: 'utf8' });
  assert.match(help, /--provider/u);
  assert.match(readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /--provider/u);
});
