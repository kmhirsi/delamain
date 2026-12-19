import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { STAND_IN_ID, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { modelCheck } from './model-check.mjs';
import { scheduleChecks } from '../registry/schedule.mjs';

const AGY = 'antigravity';
const IDS = { tier1: 'gemini-4-hydrogen', tier2: 'gemini-4-neon', tier3: 'gemini-4-carbon' };
const TIERS = Object.keys(IDS);

function bareMachine(t) {
  const empty = mkdtempSync(path.join(tmpdir(), 'model-check-home-'));
  const names = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'PATH', 'Path', 'CLAUDE_BIN', 'AGY_BIN'];
  const before = names.map((name) => [name, process.env[name]]);
  for (const name of names) {
    Reflect.deleteProperty(process.env, name);
  }
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'PATH']) {
    process.env[name] = empty;
  }
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    rmSync(empty, { recursive: true, force: true });
  });
}

function repo(t, swarm) {
  bareMachine(t);
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'model-check-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {}, swarm };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  return root;
}

const GOOD = {
  run: { code: 0, out: '', err: '', timedOut: false },
  stream: { result: { type: 'result' }, isError: false, resultText: '{"status":"pass"}' },
};

function fakeRunner(of = () => GOOD) {
  const calls = [];
  const verdicts = new Map();
  const cheapRun = async (options) => {
    calls.push(options);
    const { run, stream, base = 'pass' } = of(options.model);
    const parsed = { status: base, detail: '', findings: [] };
    const verdict = options.judge({ run, stream, verdict: parsed });
    verdicts.set(options.model, verdict);
    return { ...verdict, costUsd: 0, at: new Date().toISOString() };
  };
  return { calls, verdicts, cheapRun };
}

const rowOf = (checks, provider) => {
  const rows = checks.filter((c) => c.id === 'model-check' && c.provider === provider);
  assert.equal(rows.length, 1, `one model-check row for ${provider}: ${JSON.stringify(checks)}`);
  return rows[0];
};

test('tick never calls the runner, and the row says it did not run yet', (t) => {
  const runner = fakeRunner();
  const check = modelCheck(repo(t, { provider: AGY }), { cheapRun: runner.cheapRun });
  check.tick();
  check.tick();
  assert.equal(runner.calls.length, 0);
  const row = rowOf(check.checks(), AGY);
  assert.equal(row.status, 'skip');
  assert.match(row.detail, /not run yet/u);
});

test('checks gives one row per Provider', (t) => {
  const check = modelCheck(repo(t, { provider: AGY, backup: 'claude' }), { cheapRun: fakeRunner().cheapRun });
  const checks = check.checks();
  assert.equal(rowOf(checks, AGY).status, 'skip');
  assert.equal(rowOf(checks, 'claude').status, 'skip');
});

test('run makes one fresh cheapRun per ladder tier of the Provider, and the row passes', async (t) => {
  const root = repo(t, { provider: AGY });
  const runner = fakeRunner();
  const check = modelCheck(root, { cheapRun: runner.cheapRun });
  await check.run(AGY);
  assert.equal(runner.calls.length, 3);
  assert.deepEqual(runner.calls.map((c) => c.model).toSorted(), TIERS.toSorted());
  for (const options of runner.calls) {
    assert.equal(options.root, root);
    assert.equal(options.provider?.id ?? options.provider, AGY);
    assert.equal(options.fresh, true);
    assert.equal(options.kind, 'model-check');
    assert.equal(options.id, `${AGY}:${options.model}`);
    assert.equal(options.hash, IDS[options.model]);
    assert.match(options.prompt, /\{\s*"status"\s*:\s*"pass"\s*\}/u);
  }
  assert.equal(rowOf(check.checks(), AGY).status, 'pass');
});

test('the judge passes a tier whose stream has a result and no error', async (t) => {
  const runner = fakeRunner(() => ({ ...GOOD, base: 'fail' }));
  const check = modelCheck(repo(t, { provider: AGY }), { cheapRun: runner.cheapRun });
  await check.run(AGY);
  assert.deepEqual(
    TIERS.map((tier) => runner.verdicts.get(tier)?.status),
    ['pass', 'pass', 'pass'],
  );
});

test('a tier with an error result fails and the row names the tier and its ID', async (t) => {
  const refused = 'model gemini-4-neon is not available to this account';
  const bad = { run: GOOD.run, stream: { result: { type: 'result' }, isError: true, resultText: refused } };
  const runner = fakeRunner((tier) => (tier === 'tier2' ? bad : GOOD));
  const check = modelCheck(repo(t, { provider: AGY }), { cheapRun: runner.cheapRun });
  await check.run(AGY);
  assert.equal(runner.verdicts.get('tier2').status, 'fail');
  assert.ok(runner.verdicts.get('tier2').detail.includes(refused), runner.verdicts.get('tier2').detail);
  const row = rowOf(check.checks(), AGY);
  assert.equal(row.status, 'fail');
  assert.ok(row.detail.includes('tier2'), row.detail);
  assert.ok(row.detail.includes(IDS.tier2), row.detail);
  assert.ok(!row.detail.includes(IDS.tier1), row.detail);
  assert.ok(!row.detail.includes(IDS.tier3), row.detail);
});

test('a run with no result fails with the error tail of the run', async (t) => {
  const crash = {
    run: { code: 1, out: '', err: 'fatal: the login token expired', timedOut: false },
    stream: { result: null, isError: false, resultText: '' },
  };
  const runner = fakeRunner(() => crash);
  const check = modelCheck(repo(t, { provider: AGY }), { cheapRun: runner.cheapRun });
  await check.run(AGY);
  for (const tier of TIERS) {
    assert.equal(runner.verdicts.get(tier).status, 'fail');
    assert.match(runner.verdicts.get(tier).detail, /the login token expired/u);
  }
  const row = rowOf(check.checks(), AGY);
  assert.equal(row.status, 'fail');
  for (const tier of TIERS) {
    assert.ok(row.detail.includes(tier) && row.detail.includes(IDS[tier]), row.detail);
  }
});

const FAKE_CLI = `
const { appendFileSync } = require('node:fs');
process.stdin.on('data', () => {});
process.stdin.on('end', () => {
  appendFileSync(process.argv[2], 'run\\n');
  const answer = { status: 'pass' };
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(answer),
    structured_output: answer, total_cost_usd: 0.001, duration_ms: 5, usage: { input_tokens: 1, output_tokens: 1 } }));
});
`;

test('scheduleChecks runs the model check only when run names it', { timeout: 50_000 }, async (t) => {
  const root = repo(t, { provider: STAND_IN_ID, standinBin: process.execPath });
  const cli = path.join(root, 'fake-cli.cjs');
  const runsFile = path.join(root, 'runs.txt');
  writeFileSync(cli, FAKE_CLI);
  writeFileSync(runsFile, '');
  registerStandInProvider({
    findBin: () => process.execPath,
    workerArgs: () => [cli, runsFile],
    costOf: () => ({ usd: 0.001, estimate: false }),
  });
  const runs = () => readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).length;
  const schedule = scheduleChecks({ root, exec: () => '', lock: async (_name, run) => run() });
  const row = () => rowOf(schedule.result().checks, STAND_IN_ID);

  schedule.tick();
  assert.equal(row().status, 'skip');
  schedule.run(STAND_IN_ID);
  schedule.tick(true);
  assert.equal(runs(), 0, 'neither tick nor a run of the default check starts the model check');
  assert.equal(row().status, 'skip');

  await schedule.run(STAND_IN_ID, 'model-check');
  const passed = async (tries) => {
    if (tries > 0 && row().status !== 'pass') {
      await sleep(50);
      await passed(tries - 1);
    }
  };
  await passed(400);
  assert.equal(row().status, 'pass', row().detail);
  assert.equal(runs(), 3);
});

test('a CLI that rejects a flag tells the owner to update it', async (t) => {
  const old = {
    run: { code: 1, out: '', err: "error: unknown option '--permission-prompts'", timedOut: false },
    stream: { result: null, isError: false, resultText: '' },
  };
  const runner = fakeRunner(() => old);
  const check = modelCheck(repo(t, { provider: AGY }), { cheapRun: runner.cheapRun });
  await check.run(AGY);
  const row = rowOf(check.checks(), AGY);
  assert.equal(row.status, 'fail');
  assert.match(row.detail, /too old: it has no --permission-prompts\. Update it/u);
});
