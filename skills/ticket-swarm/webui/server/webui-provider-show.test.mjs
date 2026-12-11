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
import { providerTag, providerTags } from '../v2/shell/provider-mark.mjs';
import { providerPicker } from '../v2/views/feature/provider-picker.mjs';
import { drawProviderMenu } from '../v2/shell/provider-menu.mjs';
import { providerModels } from '../v2/views/inspector/ticket-actions.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

registerStandInProvider(OWN_CHOICES);

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const TIERS = ['haiku', 'sonnet', 'opus'];
const STAND_IN = { haiku: 'standin-haiku', sonnet: 'standin-sonnet', opus: 'standin-opus' };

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
  assert.deepEqual(modelIds(claude), TIERS);
  assert.deepEqual(claude.capabilities, { proactiveUsage: true, interactivePermissions: true });
});

void test('the models of a run respect the overrides of its Provider', (t) => {
  const swarm = { providers: { standin: { modelMap: { opus: 'standin-custom' } } } };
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
    assert.throws(() => toArgv(request(action, STAND_IN.opus), runOn('claude'), cfg), { name: 'ActionError' });
  });
}

void test("a refused model names the models of the run's Provider", () => {
  const cfg = { swarm: { provider: 'claude' } };
  assert.throws(
    () => toArgv(request('retry', 'nope'), runOn('standin'), cfg),
    (error) => error.name === 'ActionError' && error.message.includes(STAND_IN.opus),
  );
});

void test("an override of the run's Provider is a valid model", () => {
  const cfg = { swarm: { provider: 'claude', providers: { standin: { modelMap: { opus: 'standin-custom' } } } } };
  const argv = toArgv(request('retry', 'standin-custom'), runOn('standin'), cfg);
  assert.equal(argv[argv.indexOf('--model') + 1], 'opus');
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
  const status = await post(url, retry(STAND_IN.sonnet));
  assert.ok(status >= 200 && status < 300, `status ${status}`);
  const end = Date.now() + 5000;
  for await (const _ of loopWhile(() => calls.length === 0 && Date.now() < end)) {
    await sleep(20);
  }
  assert.deepEqual(calls, [['retry', 'p200', '202', '--model', 'sonnet']]);
});

void test("POST /action refuses a model the run's Provider lacks", { timeout: 30e3 }, async (t) => {
  const { url, calls } = await actionServer(t, 'claude');
  const status = await post(url, retry(STAND_IN.sonnet));
  assert.ok(status >= 400 && status < 500, `status ${status}`);
  assert.deepEqual(calls, []);
});

const choices = (name) => TIERS.map((tier) => ({ tier, model: `${name}-${tier}`, label: `${name} ${tier}` }));

void test("providerModels takes the selected run's models over the default ones", () => {
  const model = { provider: { models: choices('default') }, run: { provider: { models: choices('run') } } };
  assert.deepEqual(providerModels(model), choices('run'));
});

void test('providerModels falls back to the default models when the run has none', () => {
  const provider = { models: choices('default') };
  assert.deepEqual(providerModels({ provider, run: null }), choices('default'));
  assert.deepEqual(providerModels({ provider, run: {} }), choices('default'));
  assert.deepEqual(providerModels({ provider }), choices('default'));
});

const info = (id, cfg = {}) => providerInfo(getProvider(cfg, id), cfg);

void test('providerInfo gives Antigravity the mode turbo and Claude Code the mode auto', () => {
  assert.equal(info('antigravity').mode, 'turbo');
  assert.equal(info('claude').mode, 'auto');
});

void test('a model that Antigravity runs under xhigh has its highest effort as maxEffort', () => {
  const caps = (id, cfg) => info(id, cfg).models.map((m) => [m.tier, m.maxEffort]);
  assert.deepEqual(caps('antigravity'), [
    ['haiku', undefined],
    ['sonnet', undefined],
    ['opus', 'high'],
  ]);
  // The cap is of the model, not of the tier: a tier mapped to the capped model has it too.
  const mapped = { swarm: { providers: { antigravity: { modelMap: { haiku: 'gemini-4-carbon' } } } } };
  assert.deepEqual(caps('antigravity', mapped)[0], ['haiku', 'high']);
  assert.ok(info('claude').models.every((m) => !Object.hasOwn(m, 'maxEffort')));
});

void test('the Antigravity models show by name', () => {
  assert.deepEqual(
    info('antigravity').models.map((m) => [m.tier, m.model, m.label]),
    [
      ['haiku', 'gemini-4-hydrogen', 'Hydrogen'],
      ['sonnet', 'gemini-4-neon', 'Neon'],
      ['opus', 'gemini-4-carbon', 'Carbon'],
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

/** Just enough of an element for the views: its attributes and its children. */
function element() {
  const attrs = [];
  const children = [];
  return {
    attrs,
    children,
    setAttribute: (name, value) => attrs.push([name, String(value)]),
    append: (...kids) => children.push(...kids),
    addEventListener: () => {},
  };
}

function fakeDom(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: element, createElementNS: element };
  t.after(() => {
    globalThis.document = before;
  });
}

/** The texts a reader sees under `node`. */
const texts = (node) => (typeof node === 'string' ? [node] : node.children.flatMap(texts));
const seen = (node) => texts(node).join(' ');
/** Those texts, and what a tooltip or a screen reader adds. */
const told = (node) => {
  if (typeof node === 'string') {
    return node;
  }
  const extra = node.attrs.filter(([name]) => name === 'title' || name === 'aria-label').map(([, value]) => value);
  return [...extra, ...node.children.map(told)].join(' ');
};

void test('the tag of a turbo session shows the Provider and the Turbo warning', (t) => {
  fakeDom(t);
  const tag = providerTag(info('antigravity'));
  assert.match(seen(tag), /Antigravity/u);
  assert.match(seen(tag), /\bturbo\b/iu);
  assert.match(told(tag), /every action is approved/iu);
  assert.match(told(tag), /deny list/iu);
});

void test('the tag of a Claude Code session shows its mode without the warning', (t) => {
  fakeDom(t);
  const tag = providerTag(info('claude'));
  assert.match(seen(tag), /Claude Code/u);
  assert.match(seen(tag), /\bauto\b/iu);
  assert.doesNotMatch(told(tag), /turbo|every action is approved|deny list/iu);
});

void test('the run badges of a Feature show each Provider with its mode', (t) => {
  fakeDom(t);
  const root = makeRepo(t, { runs: { p100: 'antigravity', p200: 'claude' } });
  const tags = providerTags(look(root).runs);
  assert.equal(tags.length, 2);
  const turbo = tags.map(seen).filter((text) => /\bturbo\b/iu.test(text));
  assert.equal(turbo.length, 1);
  assert.match(turbo[0], /Antigravity/u);
});

void test('the picker shows why Antigravity is unavailable and the command that repairs it', (t) => {
  fakeDom(t);
  const reason = 'agy CLI not found';
  const fix = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
  const option = { id: 'antigravity', label: 'Antigravity', disabled: true, reason, fix };
  const picker = providerPicker(200, { selected: 'claude', locked: false, options: [option], note: null }, () => {});
  assert.ok(seen(picker).includes(reason), seen(picker));
  assert.ok(seen(picker).includes(fix), seen(picker));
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

/** A menu element that keeps what it draws. */
function drawMenu(providers) {
  const menu = { kids: [], replaceChildren: (...kids) => menu.kids.push(...kids), hidePopover: () => {} };
  drawProviderMenu(menu, { providers, defaultProvider: providers[0].id }, async () => {});
  return { kids: menu.kids, seen: menu.kids.map(seen).join(' '), told: menu.kids.map(told).join(' ') };
}

const card = (extra) => ({
  id: 'antigravity',
  displayName: 'Antigravity',
  available: true,
  models: [
    { tier: 'haiku', model: 'gemini-4-hydrogen', label: 'Hydrogen' },
    { tier: 'sonnet', model: 'gemini-4-neon', label: 'Neon', listed: false },
  ],
  ...extra,
});

void test('the card marks an unlisted model and notes built-in names', (t) => {
  fakeDom(t);
  const drawn = drawMenu([card({ modelsSource: 'defaults' })]);
  assert.match(drawn.told, /gemini-4-neon is not in the models Antigravity lists/u);
  assert.match(drawn.told, /Built-in model names: Antigravity gave no model list/u);
  assert.match(drawn.seen, /Neon/u);
  assert.match(drawn.seen, /gemini-4-hydrogen/u);
});

void test('the card shows no warning or note for listed models from a CLI list', (t) => {
  fakeDom(t);
  const models = card().models.map((m) => Object.assign({}, m, { listed: true }));
  const drawn = drawMenu([card({ models, modelsSource: 'cli' })]);
  assert.doesNotMatch(drawn.told, /is not in the models|Built-in model names/u);
});
