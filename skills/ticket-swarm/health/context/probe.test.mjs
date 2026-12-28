import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OWN_CHOICES, STAND_IN_ID, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { cheapRun } from './probe.mjs';

const MODELS = ['standin-tiny', 'standin-mid', 'standin-big'];
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
const SCHEMA = {
  type: 'object',
  properties: { status: { type: 'string' }, detail: { type: 'string' }, findings: { type: 'array' } },
  required: ['status', 'detail', 'findings'],
};

const FAKE_CLI = `
const { appendFileSync, readFileSync } = require('node:fs');
const [answerFile, runsFile] = process.argv.slice(2);
appendFileSync(runsFile, 'run\\n');
const text = readFileSync(answerFile, 'utf8');
let structured = null;
try { structured = JSON.parse(text); } catch {}
const usage = { input_tokens: 10, output_tokens: 5 };
console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'standin-tiny' }));
console.log(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }], usage } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: text.startsWith('ERROR '), result: text,
  ...(structured ? { structured_output: structured } : {}), total_cost_usd: 0.0012, duration_ms: 5, usage }));
`;

function setup(t, answer) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-probe-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  const cli = path.join(root, 'fake-cli.cjs');
  const answerFile = path.join(root, 'answer.txt');
  const runsFile = path.join(root, 'runs.txt');
  writeFileSync(cli, FAKE_CLI);
  writeFileSync(runsFile, '');
  const calls = [];
  const argvs = [];
  const env = {
    root,
    calls,
    argvs,
    setAnswer: (value) => writeFileSync(answerFile, typeof value === 'string' ? value : JSON.stringify(value)),
    runs: () => readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).length,
    usage: () => {
      const file = path.join(root, '.claude', 'swarm', 'usage.jsonl');
      return existsSync(file)
        ? readFileSync(file, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : [];
    },
    cache: () => JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'health-cache.json'), 'utf8')),
  };
  env.setAnswer(answer);
  registerStandInProvider({
    models: MODELS,
    findBin: () => process.execPath,
    workerArgs: (ctx = {}) => {
      calls.push(ctx);
      const args = [cli, answerFile, runsFile, '--model', ctx.model ? OWN_CHOICES.mapModel(ctx.model, ctx.cfg) : ''];
      argvs.push(args);
      return args;
    },
    costOf: () => ({ usd: 0.0012, estimate: false }),
  });
  return env;
}

const run = (env, hash = 'h1', extra = {}) =>
  cheapRun({
    root: env.root,
    provider: STAND_IN_ID,
    prompt: 'Is the readme current?',
    schema: SCHEMA,
    kind: 'doc',
    id: 'README.md',
    hash,
    ...extra,
  });

const GOOD = { status: 'pass', detail: 'all current', findings: ['none'] };

test('cheapRun runs the cheapest model read-only, parses the verdict and logs one usage record', async (t) => {
  const env = setup(t, GOOD);
  const verdict = await run(env);
  assert.equal(env.runs(), 1);
  assert.equal(env.calls.length, 1);
  const ctx = env.calls[0];
  assert.equal(ctx.model, MODELS[0], 'the cheapest model of the provider');
  const tools = Array.isArray(ctx.tools) ? ctx.tools.join(',') : String(ctx.tools ?? '');
  assert.ok(tools.length > 0, 'a read-only run names its tools');
  for (const tool of EDIT_TOOLS) {
    assert.ok(!tools.split(/[,\s]+/).includes(tool), `no ${tool} tool in a read-only run`);
  }
  assert.notEqual(ctx.permissionMode, 'bypassPermissions');
  assert.notEqual(ctx.permissionMode, 'acceptEdits');
  assert.equal(verdict.status, 'pass');
  assert.equal(verdict.detail, 'all current');
  assert.deepEqual(verdict.findings, ['none']);
  const usage = env.usage();
  assert.equal(usage.length, 1);
  assert.equal(usage[0].role, 'health');
  assert.equal(usage[0].model, MODELS[0], 'the record carries the model that ran');
});

test('cheapRun with model opus runs the mapped Opus ID and logs the opus tier', async (t) => {
  const env = setup(t, GOOD);
  const verdict = await run(env, 'h1', { model: 'opus' });
  assert.equal(verdict.status, 'pass');
  assert.equal(env.runs(), 1);
  assert.equal(env.calls[0].model, 'opus', 'the adapter is asked for the opus tier');
  const argv = env.argvs[0];
  assert.equal(argv[argv.indexOf('--model') + 1], OWN_CHOICES.mapModel('opus', env.calls[0].cfg), 'the mapped Opus ID');
  const usage = env.usage();
  assert.equal(usage.length, 1);
  assert.equal(usage[0].model, 'opus', 'the record carries the model that ran');
});

test('cheapRun with model opus and no kind, id or hash runs uncached with the opus tier', async (t) => {
  const env = setup(t, GOOD);
  const verdict = await cheapRun({
    root: env.root,
    provider: STAND_IN_ID,
    prompt: 'Is the readme current?',
    schema: SCHEMA,
    model: 'opus',
  });
  assert.equal(verdict.status, 'pass');
  assert.equal(env.calls[0].model, 'opus');
  assert.equal(env.usage()[0].model, 'opus');
});

test('a second call with the same hash returns the cached verdict with no run', async (t) => {
  const env = setup(t, GOOD);
  const first = await run(env);
  env.setAnswer({ status: 'fail', detail: 'changed answer', findings: [] });
  const second = await run(env);
  assert.equal(env.runs(), 1);
  assert.equal(env.usage().length, 1);
  assert.equal(second.status, first.status);
  assert.equal(second.detail, first.detail);
  assert.deepEqual(second.findings, first.findings);
  const entry = env.cache()['doc:README.md:h1'];
  assert.ok(entry, 'the cache holds the verdict under <kind>:<id>:<hash>');
  assert.equal(entry.status, 'pass');
  assert.equal(entry.detail, 'all current');
  assert.deepEqual(entry.findings, ['none']);
  assert.equal(typeof entry.costUsd, 'number');
  assert.ok(entry.at, 'the entry holds when it was made');
});

test('a changed hash runs again', async (t) => {
  const env = setup(t, GOOD);
  await run(env, 'h1');
  env.setAnswer({ status: 'fail', detail: 'stale section', findings: ['install'] });
  const verdict = await run(env, 'h2');
  assert.equal(env.runs(), 2);
  assert.equal(env.usage().length, 2);
  assert.equal(verdict.status, 'fail');
  assert.equal(verdict.detail, 'stale section');
  assert.ok(env.cache()['doc:README.md:h2']);
});

test('a run that ends in an error says what the model said, not what the parser said', async (t) => {
  const env = setup(t, 'ERROR Claude AI usage limit reached');
  const { status, detail } = await run(env);
  assert.equal(status, 'fail');
  assert.equal(detail, 'ERROR Claude AI usage limit reached');
});

test('an invalid answer gives status fail with the parse error as the detail', async (t) => {
  const env = setup(t, 'this is {not json');
  const verdict = await run(env);
  assert.equal(verdict.status, 'fail');
  assert.equal(typeof verdict.detail, 'string');
  let parseError;
  try {
    JSON.parse('this is {not json');
  } catch (error) {
    parseError = error;
  }
  assert.ok(verdict.detail.length > 0);
  assert.ok(
    verdict.detail.includes(parseError.message) || /json|parse|unexpected|token/i.test(verdict.detail),
    `the detail names the parse error: ${verdict.detail}`,
  );
});
