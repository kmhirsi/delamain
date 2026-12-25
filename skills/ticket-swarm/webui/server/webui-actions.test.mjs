import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toArgv } from './webui-actions.mjs';
import { registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';

registerStandInProvider();

const CFG = { root: '.', swarm: { slotsMax: 4 } };
const RUN = { tickets: [201, 202], live: true };

const argv = (action, args = {}, key = 'p200') => toArgv({ key, action, args }, RUN, CFG);

const valueOf = (list, flag) => list[list.indexOf(flag) + 1];

function refused(action, args, why) {
  assert.throws(
    () => argv(action, args),
    (error) => error.constructor.name === 'ActionError' && error.message.length > 0,
    why ?? `${action} ${JSON.stringify(args)}`,
  );
}

void test('retry maps to the retry command, with the ticket and the optional model', () => {
  assert.deepEqual(argv('retry', { n: 201 }), ['retry', 'p200', '201']);
  assert.deepEqual(argv('retry', { n: 202, model: 'tier3' }), ['retry', 'p200', '202', '--model', 'tier3']);
});

void test('slots maps to the slots command, from 1 to slotsMax', () => {
  for (const k of [1, 2, 4]) {
    assert.deepEqual(argv('slots', { k }), ['slots', 'p200', String(k)]);
  }
});

void test('drain maps to the drain command', () => {
  assert.deepEqual(argv('drain'), ['drain', 'p200']);
});

void test('land starts the landing on its own, and merges only when told to', () => {
  assert.deepEqual(argv('land'), ['automerge', '200', '--detach']);
  assert.deepEqual(argv('land', { merge: true }), ['automerge', '200', '--detach', '--on']);
  assert.throws(() => argv('land', { merge: 'yes' }), /true or false/u);
});

void test('catchup maps to the catchup command of the parent, with the optional note', () => {
  assert.deepEqual(argv('catchup'), ['catchup', '200']);
  const note = 'keep "both" sides; rm -rf $HOME';
  assert.deepEqual(argv('catchup', { note }), ['catchup', '200', '--note', note]);
});

void test('human maps to the answer of the owner on a ticket for a person', () => {
  assert.deepEqual(argv('human', { n: 20, answer: 'approve' }), ['human', '200', '20', '--approve']);
  const note = 'the list is empty; $(rm x)';
  assert.deepEqual(argv('human', { n: 20, answer: 'back', note }), ['human', '200', '20', '--back', '--note', note]);
  refused('human', { n: 20, answer: 'back' }, 'sending back needs words');
  refused('human', { n: 20, answer: 'maybe' });
  refused('human', { n: '20', answer: 'approve' });
  assert.throws(() => argv('human', { n: 20, answer: 'approve' }, 't5'), /parent/u);
});

void test('gc maps to the gc command; a dry run passes --dry', () => {
  assert.deepEqual(argv('gc'), ['gc']);
  assert.deepEqual(argv('gc', { dry: false }), ['gc']);
  assert.deepEqual(argv('gc', { dry: true }), ['gc', '--dry']);
});

void test('flaky maps to flaky --issues or flaky --dismiss, exactly one of the two', () => {
  assert.deepEqual(toArgv({ key: null, action: 'flaky', args: { issues: true } }, null, {}), ['flaky', '--issues']);
  assert.deepEqual(toArgv({ key: null, action: 'flaky', args: { dismiss: true } }, null, {}), ['flaky', '--dismiss']);
  for (const args of [{}, { issues: true, dismiss: true }, { issues: 'yes' }]) {
    assert.throws(() => toArgv({ key: null, action: 'flaky', args }, null, {}));
  }
});

void test('debug maps to the debug command and keeps the prompt as one argument', () => {
  const prompt = 'Look at "x.ts" && echo $(whoami)\nThen the tests.';
  const plain = argv('debug', { n: 201, prompt });
  assert.deepEqual(plain, ['debug', 'p200', '201', '--prompt', prompt]);

  const full = argv('debug', { n: 202, prompt, role: 'tester', model: 'tier2', effort: 'high' });
  assert.deepEqual(full.slice(0, 3), ['debug', 'p200', '202']);
  assert.equal(valueOf(full, '--prompt'), prompt);
  assert.equal(valueOf(full, '--role'), 'tester');
  assert.equal(valueOf(full, '--model'), 'tier2');
  assert.equal(valueOf(full, '--effort'), 'high');
  assert.equal(full.length, 11);
});

void test('debug takes each role', () => {
  for (const role of ['coder', 'tester', 'merger']) {
    assert.equal(valueOf(argv('debug', { n: 201, prompt: 'p', role }), '--role'), role);
  }
});

void test('an unknown action is refused', () => {
  for (const action of ['run', 'ticket', 'lock', 'rm', '', 'constructor', '__proto__', 'toString']) {
    refused(action, {});
  }
});

void test('retry refuses a ticket that is not in the run, and a bad model', () => {
  for (const n of [999, undefined, '201; rm -rf .', '--model']) {
    refused('retry', { n });
  }
  for (const model of ['gpt', 'opus medium', '--dry']) {
    refused('retry', { n: 201, model });
  }
});

void test('slots refuses a k outside 1..slotsMax', () => {
  for (const k of [0, -1, 5, 100, 1.5, 'two', '2; ls', undefined]) {
    refused('slots', { k });
  }
});

const plainSlots = (k) => toArgv({ key: 'p200', action: 'slots', args: { k } }, RUN, {});

void test('slots takes 1 to 8 when the board config has no slotsMax', () => {
  assert.deepEqual(plainSlots(8), ['slots', 'p200', '8']);
  assert.throws(() => plainSlots(9), { name: 'ActionError' });
});

void test('slots refuses a run that is not live, but a feature takes them before it starts', () => {
  const dead = { ...RUN, live: false };
  assert.throws(() => toArgv({ key: 't5', action: 'slots', args: { k: 2 } }, dead, CFG), { name: 'ActionError' });
  assert.deepEqual(toArgv({ key: 'p200', action: 'slots', args: { k: 2 } }, dead, CFG), ['slots', 'p200', '2']);
});

void test('debug refuses a bad ticket, prompt, role, model or effort', () => {
  const good = { n: 201, prompt: 'look' };
  refused('debug', { ...good, n: 999 });
  refused('debug', { n: 201 });
  refused('debug', { ...good, prompt: '' });
  refused('debug', { ...good, role: 'reviewer-x' });
  refused('debug', { ...good, model: 'gpt' });
  refused('debug', { ...good, effort: 'max' });
});

void test('the Web UI pause action is a soft pause, with --now for "Pause now"', () => {
  assert.deepEqual(argv('pause'), ['pause', 'p200']);
  assert.deepEqual(argv('pause', { now: false }), ['pause', 'p200']);
  assert.deepEqual(argv('pause', { now: true }), ['pause', 'p200', '--now']);
});

void test('the Web UI pause action refuses a bad now flag', () => {
  refused('pause', { now: 'yes' });
});

void test('the Web UI resume action maps to the resume command', () => {
  assert.deepEqual(argv('resume'), ['resume', 'p200']);
});

void test('health-fix for a skill check uses the stand-in or claude according to swarm.provider', () => {
  const health = {
    checks: [
      { id: 'glossary-doc', fix: { skill: '/domain-modeling' } },
      { id: 'token-scope', fix: { command: 'gh auth refresh -s project' } },
    ],
  };
  const standInCfg = { root: '.', swarm: { provider: 'standin' } };
  const claudeCfg = { root: '.', swarm: { provider: 'claude' } };

  const standInArgv = toArgv({ action: 'health-fix', id: 'glossary-doc' }, health, standInCfg);
  assert.equal(standInArgv[0], 'standin');
  assert.ok(standInArgv.includes('/domain-modeling'), `stand-in argv includes skill: ${JSON.stringify(standInArgv)}`);

  const claudeArgv = toArgv({ action: 'health-fix', id: 'glossary-doc' }, health, claudeCfg);
  assert.equal(claudeArgv[0], 'claude');
  assert.ok(claudeArgv.includes('/domain-modeling'), `claude argv includes skill: ${JSON.stringify(claudeArgv)}`);

  const defaultArgv = toArgv({ action: 'health-fix', id: 'glossary-doc' }, health, {});
  assert.equal(defaultArgv[0], 'claude');
  assert.ok(defaultArgv.includes('/domain-modeling'), `default argv includes skill: ${JSON.stringify(defaultArgv)}`);

  assert.deepEqual(toArgv({ action: 'health-fix', id: 'token-scope' }, health, standInCfg), [
    'shell',
    'gh auth refresh -s project',
  ]);
});

void test('health-fix of a harness row runs the fix of the harness that the request names', () => {
  const health = {
    checks: [
      { id: 'agent-definitions', provider: 'claude', fix: { command: 'delamain init --target claude' } },
      { id: 'agent-definitions', provider: 'antigravity', fix: { command: 'delamain init --target antigravity' } },
    ],
  };
  const fixOf = (provider) => toArgv({ action: 'health-fix', id: 'agent-definitions', provider }, health, CFG);

  assert.deepEqual(fixOf('antigravity'), ['shell', 'delamain init --target antigravity']);
  assert.deepEqual(fixOf('claude'), ['shell', 'delamain init --target claude']);
  assert.deepEqual(fixOf(undefined), ['shell', 'delamain init --target claude']);
});

void test('retry and debug accept all canonical tiers and reject invalid models for any provider', () => {
  for (const cfg of [CFG, { root: '.', swarm: { provider: 'standin' } }]) {
    for (const [model, tier] of [
      ['tier1', 'tier1'],
      ['tier2', 'tier2'],
      ['tier3', 'tier3'],
      ['Tier 1', 'tier1'],
      ['Tier 2', 'tier2'],
      ['TIER 3', 'tier3'],
    ]) {
      assert.deepEqual(toArgv({ key: 'p200', action: 'retry', args: { n: 201, model } }, RUN, cfg), [
        'retry',
        'p200',
        '201',
        '--model',
        tier,
      ]);
      const debugArgv = toArgv({ key: 'p200', action: 'debug', args: { n: 201, prompt: 'check it', model } }, RUN, cfg);
      assert.equal(valueOf(debugArgv, '--model'), tier);
    }
    for (const bad of ['gpt', 'unknown-model', 'Tier 4', 'tier3 medium', '--dry']) {
      assert.throws(() => toArgv({ key: 'p200', action: 'retry', args: { n: 201, model: bad } }, RUN, cfg), {
        name: 'ActionError',
      });
      assert.throws(
        () => toArgv({ key: 'p200', action: 'debug', args: { n: 201, prompt: 'check it', model: bad } }, RUN, cfg),
        { name: 'ActionError' },
      );
    }
  }
});

void test('testSlots maps to the test-slots command, from 1 to 16', () => {
  for (const gates of [1, 3, 16]) {
    assert.deepEqual(argv('testSlots', { gates }), ['test-slots', '--gates', String(gates)]);
  }
});

void test('testSlots with a run sets the gates of that feature alone', () => {
  assert.deepEqual(argv('testSlots', { gates: 2, run: 'p7' }), ['test-slots', '--run', 'p7', '--gates', '2']);
  for (const args of [
    { files: 2, run: 'p7' },
    { gates: 2, run: 't7' },
    { gates: 2, run: '--files' },
    { gates: 2, run: 7 },
  ]) {
    refused('testSlots', args);
  }
});

const all = (k) => toArgv({ key: null, action: 'agentSlots', args: { k } }, null, CFG);

void test('agentSlots maps to slots --all, from 1 to 32, for the repo and not for a run', () => {
  assert.deepEqual(
    [all(1), all(32)],
    [
      ['slots', '--all', '1'],
      ['slots', '--all', '32'],
    ],
  );
  for (const k of [0, 33, 1.5, '4', null]) {
    assert.throws(() => all(k), { name: 'ActionError' });
  }
});

void test('testSlots refuses a count outside 1 to 16 or not a whole number', () => {
  for (const gates of [0, 17, -1, 1.5, '3; rm', '2', undefined, null, NaN]) {
    refused('testSlots', { gates });
  }
});

void test('testSlots with files maps to test-slots --files, from 1 to twice the CPU count, or default', async () => {
  const { availableParallelism } = await import('node:os');
  const most = availableParallelism() * 2;
  for (const files of [1, Math.min(4, most), most]) {
    assert.deepEqual(argv('testSlots', { files }), ['test-slots', '--files', String(files)]);
  }
  assert.deepEqual(argv('testSlots', { files: 'default' }), ['test-slots', '--files', 'default']);
});

void test('testSlots refuses files of 0, over twice the CPU count, or not a whole number', async () => {
  const { availableParallelism } = await import('node:os');
  for (const files of [0, availableParallelism() * 2 + 1, -1, 1.5, '3; rm', 'auto', NaN, null]) {
    refused('testSlots', { files });
  }
});

void test('testJobs maps to the test-jobs command, from 1 to the CPU count, or default', async () => {
  const { availableParallelism } = await import('node:os');
  for (const jobs of [1, Math.min(2, availableParallelism()), availableParallelism()]) {
    assert.deepEqual(argv('testJobs', { n: 201, jobs }), ['test-jobs', 'p200', '201', String(jobs)]);
  }
  assert.deepEqual(argv('testJobs', { n: 201, jobs: 'default' }), ['test-jobs', 'p200', '201', 'default']);
});

void test('testJobs refuses 0, over the CPU count, or not a whole number', async () => {
  const { availableParallelism } = await import('node:os');
  for (const jobs of [0, availableParallelism() + 1, -1, 1.5, '3; rm', 'auto', NaN, null]) {
    refused('testJobs', { n: 201, jobs });
  }
});
