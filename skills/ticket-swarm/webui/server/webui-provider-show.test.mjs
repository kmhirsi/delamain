// Each run shows its own Provider: the snapshot data, the model check of an action and the model choices.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { OWN_CHOICES, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { getProvider } from '../../providers/index.mjs';
import { toArgv } from './webui-actions.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { providerInfo } from '../model/webui-providers.mjs';
import { startServer } from './webui-server.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

registerStandInProvider(OWN_CHOICES);

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const TIERS = ['tier1', 'tier2', 'tier3'];
const STAND_IN = { tier1: 'standin-tier1', tier2: 'standin-tier2', tier3: 'standin-tier3' };

function write(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'provider-show-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/** A repo with default Provider `provider` and one run per entry of `runs`: key to saved Provider. */
function makeRepo(t, { provider = 'claude', swarm = {}, runs }) {
  const root = tempDir(t);
  write(path.join(root, 'docs', 'agents', 'board.json'), { repo: 'acme/demo', swarm: { provider, ...swarm } });
  for (const [key, saved] of Object.entries(runs)) {
    const state = { base: `parent/${key.slice(1)}`, tickets: {}, ...(saved && { provider: saved }) };
    write(path.join(root, '.claude', 'swarm', `${key}.json`), state);
  }
  return root;
}

const look = (root, key) => snapshot(root, new Date(), { key });
const modelIds = (provider) => provider.models.map((m) => m.model);

void test('each run has its saved Provider, else the default', (t) => {
  const root = makeRepo(t, { runs: { p100: 'standin', p200: 'claude', p300: null } });
  const byKey = Object.fromEntries(look(root).runs.map((r) => [r.key, r.provider]));
  assert.equal(byKey.p100.id, 'standin');
  assert.equal(byKey.p100.displayName, 'Stand-in');
  assert.equal(byKey.p200.id, 'claude');
  assert.equal(byKey.p200.displayName, 'Claude Code');
  assert.equal(byKey.p300.id, 'claude');
});

void test('a run with no saved Provider follows a stand-in default', (t) => {
  const root = makeRepo(t, { provider: 'standin', runs: { p100: 'claude', p300: null } });
  const byKey = Object.fromEntries(look(root).runs.map((r) => [r.key, r.provider]));
  assert.equal(byKey.p100.id, 'claude');
  assert.equal(byKey.p300.id, 'standin');
});

void test('the selected run has the models and capabilities of its Provider', (t) => {
  const root = makeRepo(t, { runs: { p100: 'standin', p200: 'claude' } });
  const standin = look(root, 'p100').run.provider;
  assert.equal(standin.id, 'standin');
  assert.equal(standin.displayName, 'Stand-in');
  assert.deepEqual(
    standin.models.map((m) => [m.tier, m.model]),
    TIERS.map((tier) => [tier, STAND_IN[tier]]),
  );
  assert.deepEqual(standin.capabilities, { proactiveUsage: false, interactivePermissions: false });

  const claude = look(root, 'p200').run.provider;
  assert.equal(claude.id, 'claude');
  // Claude names each tier by the model ID its CLI takes.
  assert.deepEqual(modelIds(claude), ['haiku', 'sonnet', 'opus']);
  assert.deepEqual(claude.capabilities, { proactiveUsage: true, interactivePermissions: true });
});

void test('the models of a run respect the overrides of its Provider', (t) => {
  const swarm = { providers: { standin: { modelMap: { tier3: 'standin-custom' } } } };
  const root = makeRepo(t, { swarm, runs: { p100: 'standin' } });
  const { run, runs } = look(root, 'p100');
  assert.ok(modelIds(run.provider).includes('standin-custom'));
  assert.ok(modelIds(runs[0].provider).includes('standin-custom'));
});

void test('the status bar data stays the default Provider when the run uses another', (t) => {
  const root = makeRepo(t, { runs: { p100: 'standin' } });
  const snap = look(root, 'p100');
  assert.equal(snap.run.provider.id, 'standin');
  assert.equal(snap.provider.id, 'claude');
  assert.equal(snap.provider.displayName, 'Claude Code');
  assert.equal(snap.defaultProvider, 'claude');
});

const request = (action, model) => ({ key: 'p200', action, args: { n: 201, model, prompt: 'check it' } });
const runOn = (provider) => ({ tickets: [201], live: true, provider });

for (const action of ['retry', 'debug']) {
  void test(`${action} takes a model of the run's Provider, not of the default`, () => {
    const cfg = { swarm: { provider: 'claude' } };
    for (const tier of TIERS) {
      const argv = toArgv(request(action, STAND_IN[tier]), runOn('standin'), cfg);
      assert.equal(argv[argv.indexOf('--model') + 1], tier);
    }
  });

  void test(`${action} refuses a model of the default that the run's Provider lacks`, () => {
    const cfg = { swarm: { provider: 'standin' } };
    assert.throws(() => toArgv(request(action, STAND_IN.tier3), runOn('claude'), cfg), { name: 'ActionError' });
  });
}

void test("a refused model names the models of the run's Provider", () => {
  const cfg = { swarm: { provider: 'claude' } };
  assert.throws(
    () => toArgv(request('retry', 'nope'), runOn('standin'), cfg),
    (error) => error.name === 'ActionError' && error.message.includes(STAND_IN.tier3),
  );
});

void test("an override of the run's Provider is a valid model", () => {
  const cfg = { swarm: { provider: 'claude', providers: { standin: { modelMap: { tier3: 'standin-custom' } } } } };
  const argv = toArgv(request('retry', 'standin-custom'), runOn('standin'), cfg);
  assert.equal(argv[argv.indexOf('--model') + 1], 'tier3');
  assert.throws(() => toArgv(request('retry', 'standin-custom'), runOn('claude'), cfg), { name: 'ActionError' });
});

/** A server on a copy of the fixture, default Claude, where run p200 saved Provider `saved`. */
async function actionServer(t, saved) {
  const root = tempDir(t);
  cpSync(FIXTURE, root, { recursive: true });
  write(path.join(root, 'docs', 'agents', 'board.json'), { repo: 'o/r', swarm: { provider: 'claude' } });
  const file = path.join(root, '.claude', 'swarm', 'p200.json');
  write(file, { ...JSON.parse(readFileSync(file, 'utf8')), provider: saved });
  const calls = [];
  const exec = async (argv) => {
    calls.push(argv);
    await sleep(0);
    return { code: 0, out: '' };
  };
  const server = await startServer({ root, port: 0, exec });
  t.after(() => server.close());
  return { url: server.url.replace(/\/$/u, ''), calls };
}

async function post(url, body) {
  const response = await fetch(`${url}/action`, {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10e3),
  });
  return response.status;
}

const retry = (model) => ({ key: 'p200', action: 'retry', args: { n: 202, model } });

void test('POST /action checks the model against the saved Provider of the run', { timeout: 30e3 }, async (t) => {
  const { url, calls } = await actionServer(t, 'standin');
  const status = await post(url, retry(STAND_IN.tier2));
  assert.ok(status >= 200 && status < 300, `status ${status}`);
  const end = Date.now() + 5000;
  for await (const _ of loopWhile(() => calls.length === 0 && Date.now() < end)) {
    await sleep(20);
  }
  assert.deepEqual(calls, [['retry', 'p200', '202', '--model', 'tier2']]);
});

void test("POST /action refuses a model the run's Provider lacks", { timeout: 30e3 }, async (t) => {
  const { url, calls } = await actionServer(t, 'claude');
  const status = await post(url, retry(STAND_IN.tier2));
  assert.ok(status >= 400 && status < 500, `status ${status}`);
  assert.deepEqual(calls, []);
});

const info = (id, cfg = {}) => providerInfo(getProvider(cfg, id), cfg);

void test('providerInfo gives Antigravity the mode turbo and Claude Code the mode auto', () => {
  assert.equal(info('antigravity').mode, 'turbo');
  assert.equal(info('claude').mode, 'auto');
});

void test('a model that Antigravity runs under xhigh has its highest effort as maxEffort', () => {
  const caps = (id, cfg) => info(id, cfg).models.map((m) => [m.tier, m.maxEffort]);
  assert.deepEqual(caps('antigravity'), [
    ['tier1', undefined],
    ['tier2', undefined],
    ['tier3', 'high'],
  ]);
  // The cap is of the model, not of the tier: a tier mapped to the capped model has it too.
  const mapped = { swarm: { providers: { antigravity: { modelMap: { tier1: 'gemini-4-carbon' } } } } };
  assert.deepEqual(caps('antigravity', mapped)[0], ['tier1', 'high']);
  assert.ok(info('claude').models.every((m) => !Object.hasOwn(m, 'maxEffort')));
});

void test('the Antigravity models show by name', () => {
  assert.deepEqual(
    info('antigravity').models.map((m) => [m.tier, m.model, m.label]),
    [
      ['tier1', 'gemini-4-hydrogen', 'Tier 1'],
      ['tier2', 'gemini-4-neon', 'Tier 2'],
      ['tier3', 'gemini-4-carbon', 'Tier 3'],
    ],
  );
});

void test('each run of the snapshot has the mode of its Provider', (t) => {
  const root = makeRepo(t, { runs: { p100: 'antigravity', p200: 'claude' } });
  const { run, runs } = look(root, 'p100');
  assert.equal(run.provider.mode, 'turbo');
  const modes = Object.fromEntries(runs.map((r) => [r.key, r.provider.mode]));
  assert.deepEqual(modes, { p100: 'turbo', p200: 'auto' });
});

const statusOf = async (t, models) => {
  const { providerStatus } = await import('../model/webui-providers.mjs');
  const root = makeRepo(t, { runs: {} });
  const cfg = { repo: 'acme/demo', swarm: { provider: 'claude' } };
  return providerStatus(root, cfg, { findBin: () => process.execPath, models });
};

void test('providerStatus marks a model the CLI list misses as not listed', async (t) => {
  const list = await statusOf(t, (provider) =>
    provider.id === 'antigravity' ? [{ id: 'gemini-4-hydrogen' }, { id: 'gemini-4-carbon' }] : null,
  );
  const agy = list.find((p) => p.id === 'antigravity');
  const neon = agy.models.find((m) => m.model === 'gemini-4-neon');
  assert.equal(neon.listed, false);
  assert.notEqual(agy.models.find((m) => m.model === 'gemini-4-carbon').listed, false);
  assert.notEqual(agy.modelsSource, 'defaults');
});

void test('providerStatus with no list gives Antigravity the defaults source', async (t) => {
  const list = await statusOf(t, () => null);
  assert.equal(list.find((p) => p.id === 'antigravity').modelsSource, 'defaults');
});
