// The Provider of each run on the page: its tag and mode, the run badges, the picker, the models of an action and
// the cards of the Provider menu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getProvider } from '../../../providers/index.mjs';
import { snapshot } from '../../model/webui-model.mjs';
import { providerInfo } from '../../model/webui-providers.mjs';
import { providerTag, providerTags } from './provider-mark.mjs';
import { providerPicker } from '../views/feature/provider-picker.mjs';
import { drawProviderMenu } from './provider-menu.mjs';
import { providerModels } from '../views/inspector/ticket-actions.mjs';

const TIERS = ['haiku', 'sonnet', 'opus'];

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
