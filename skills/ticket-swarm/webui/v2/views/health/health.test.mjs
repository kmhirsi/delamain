// The Health view of Web UI v2: one card per Provider in the Swarm runtime group (#137). The outcomes come from
// the real checks, with a stand-in for the agent CLIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runChecks } from '../../../../health/index.mjs';
import { SKILLS } from '../../../../health/runtime/runtime.mjs';
import { getProvider } from '../../../../providers/index.mjs';
import { providerInfo } from '../../../model/webui-providers.mjs';
import { render } from './health.mjs';

const PER_PROVIDER = new Set(['agent-cli', 'plan-usage', 'agent-definitions', 'webui-skills']);
const NOT_BLOCKING = /does not block Start/iu;

/** Just enough of an element for the view. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.dataset = {};
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  append(...kids) {
    this.children.push(...kids);
  }

  replaceChildren(...kids) {
    this.children = kids;
  }

  addEventListener(type, listener) {
    this.listeners ??= new Map();
    this.listeners.set(type, listener);
  }

  querySelector() {
    return null;
  }
}

function fakeDom(t) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
}

/** Every element under `node`, itself first, in document order. */
const all = (node) => (node instanceof El ? [node, ...node.children.flatMap(all)] : []);
const texts = (node) => (node instanceof El ? node.children.flatMap(texts) : [String(node)]);
/** The texts a reader sees under `node`. */
const seen = (node) => texts(node).join(' ').replaceAll(/\s+/gu, ' ');
const labels = (node) =>
  all(node)
    .map((e) => e.attrs.get('aria-label'))
    .filter(Boolean);
/** Those texts, and what a screen reader or a tooltip adds. */
const told = (node) =>
  [seen(node), ...labels(node), ...all(node).map((e) => e.attrs.get('title') ?? '')].join(' ').replaceAll(/\s+/gu, ' ');

/** Tomorrow at `hour`:`minute`, local time. */
function tomorrow(hour, minute) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, minute, 0, 0);
  return d;
}

/** `/usage` of Claude Code: 42% used, resets tomorrow at 1:37. */
function claudeUsage() {
  const at = tomorrow(1, 37);
  const month = at.toLocaleString('en-US', { month: 'short' });
  return `Current session: 42% used · resets ${month} ${at.getDate()}, 1:37am\n`;
}

/** `agy usage`: 69% left (31% used), resets tomorrow at 2:53. */
const agyUsage = () => `Gemini Models\tFive Hour Limit remaining\t69%\t${tomorrow(2, 53).toISOString()}\n`;

/** The agent CLIs: both signed in, unless `broken` names the one that does not run. */
const fakeExec =
  ({ broken } = {}) =>
  (command, args = []) => {
    const agy = /agy/iu.test(path.basename(String(command)));
    const id = agy ? 'antigravity' : 'claude';
    const list = new Set(args.map(String));
    if (list.has('--version')) {
      if (broken === id) {
        throw new Error(`${id} is broken here`);
      }
      return agy ? '1.5.24\n' : '2.0.31 (Claude Code)\n';
    }
    if (agy) {
      return agyUsage();
    }
    return list.has('auth') ? '{"loggedIn":true}' : claudeUsage();
  };

function repo(t, swarm) {
  const root = mkdtempSync(path.join(tmpdir(), 'v2-health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {} };
  const files = {
    'docs/agents/board.json': JSON.stringify({ ...config, swarm: { checks: ['gate'], agyBin: 'agy-fake', ...swarm } }),
    'agy-fake': '',
  };
  for (const dir of ['.claude/skills', '.agents/skills']) {
    for (const name of SKILLS) {
      files[`${dir}/${name}/SKILL.md`] = `# ${name}\n`;
    }
  }
  for (const role of ['coder', 'tester', 'reviewer', 'merger', 'optimizer']) {
    files[`.claude/agents/swarm-${role}.md`] = `# ${role}\n`;
  }
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

/**
 * Renders the Health view of a repo with default Provider `main` and, with `backup`, a second one. Without a
 * backup the checks run for `main` alone. Returns the runtime group, its cards and the outcomes.
 */
function show(t, { main = 'claude', backup, broken } = {}) {
  const root = repo(t, { provider: main, ...(backup && { backup }) });
  const health = runChecks({
    root,
    exec: fakeExec({ broken }),
    only: ['runtime'],
    ...(!backup && { provider: main }),
  });
  const cfg = { swarm: { provider: main } };
  const model = {
    health,
    warnings: [],
    provider: providerInfo(getProvider(cfg, main), cfg),
    defaultProvider: main,
  };
  fakeDom(t);
  const el = new El('main');
  render(el, model, { post: () => Promise.resolve(true) });
  const group = all(el).find((e) => e.attrs.get('data-group') === 'runtime');
  assert.ok(group, 'the Swarm runtime group shows');
  // The cards are the outermost elements with `data-provider` of the group.
  const outer = (node) =>
    node.attrs.has('data-provider') ? [node] : node.children.filter((c) => c instanceof El).flatMap(outer);
  const cards = outer(group);
  const card = (id) => {
    const hit = cards.find((c) => c.attrs.get('data-provider') === id);
    assert.ok(hit, `a card for ${id}`);
    return hit;
  };
  return { el, group, cards, card, health };
}

const outcomesOf = (health, id) => health.checks.filter((c) => c.provider === id && PER_PROVIDER.has(c.id));

/** The card tells each of the checks other than the plan usage, by its detail. */
function assertRows(card, health, id) {
  const outcomes = outcomesOf(health, id);
  assert.equal(outcomes.length, 4, `${id} has 4 outcomes`);
  for (const outcome of outcomes.filter((o) => o.id !== 'plan-usage')) {
    assert.ok(told(card).includes(outcome.detail.replaceAll(/\s+/gu, ' ')), `${id} ${outcome.id}: ${outcome.detail}`);
  }
}

/** One element of the card names the used share and the reset time in its aria-label. */
function assertUsageBar(card, percent, minutes) {
  const share = new RegExp(`(?<!\\d)${percent}\\s?%`, 'u');
  const reset = new RegExp(`:${minutes}(?!\\d)`, 'u');
  assert.ok(
    labels(card).some((l) => share.test(l) && reset.test(l)),
    `an aria-label with ${percent}% and the reset time :${minutes}, got ${JSON.stringify(labels(card))}`,
  );
}

const hasLogo = (card, id) =>
  all(card).some((e) => e.tag === 'img' && e.attrs.get('src') === `/v2/shell/logos/${id}.png`);
const markedDefault = (card) => /\bdefault\b/iu.test(seen(card));

void test('a one-provider model renders one card, marked default, with its rows', (t) => {
  const { cards, card, health } = show(t);
  assert.deepEqual(
    cards.map((c) => c.attrs.get('data-provider')),
    ['claude'],
  );
  const claude = card('claude');
  assertRows(claude, health, 'claude');
  assertUsageBar(claude, 42, 37);
  assert.ok(hasLogo(claude, 'claude'), 'the card has the Provider logo');
  assert.ok(markedDefault(claude), `marked default: ${seen(claude)}`);
  assert.doesNotMatch(seen(claude), NOT_BLOCKING);
});

void test('a two-provider model renders two cards, each with its 4 rows', (t) => {
  const { cards, card, health } = show(t, { backup: 'antigravity' });
  assert.deepEqual(cards.map((c) => c.attrs.get('data-provider')).toSorted(), ['antigravity', 'claude']);
  for (const id of ['claude', 'antigravity']) {
    assertRows(card(id), health, id);
    assert.ok(hasLogo(card(id), id), `the ${id} card has its logo`);
  }
  assert.ok(!told(card('claude')).includes('1.5.24'), 'the claude card holds no antigravity row');
  assert.ok(!told(card('antigravity')).includes('2.0.31'), 'the antigravity card holds no claude row');
});

void test('each plan usage bar has an aria-label with the used % and the reset time', (t) => {
  const { card } = show(t, { backup: 'antigravity' });
  assertUsageBar(card('claude'), 42, 37);
  assertUsageBar(card('antigravity'), 31, 53);
});

void test('only the card of the default Provider is marked default', (t) => {
  for (const [main, other] of [
    ['claude', 'antigravity'],
    ['antigravity', 'claude'],
  ]) {
    const { card } = show(t, { main, backup: other });
    assert.ok(markedDefault(card(main)), `${main} is the default: ${seen(card(main))}`);
    assert.ok(!markedDefault(card(other)), `${other} is not the default: ${seen(card(other))}`);
  }
});

void test('a failure on another card says that it does not block Start', (t) => {
  const { card } = show(t, { backup: 'antigravity', broken: 'antigravity' });
  assert.match(seen(card('antigravity')), /antigravity is broken here/u);
  assert.match(seen(card('antigravity')), NOT_BLOCKING);
  assert.doesNotMatch(seen(card('claude')), NOT_BLOCKING);
});

void test('cards with no failure do not speak about Start', (t) => {
  const { card } = show(t, { backup: 'antigravity' });
  for (const id of ['claude', 'antigravity']) {
    assert.doesNotMatch(seen(card(id)), NOT_BLOCKING);
  }
});

void test('Swarm pipeline stays a plain row under the cards', (t) => {
  const { group, cards } = show(t, { backup: 'antigravity' });
  const order = all(group);
  const pipeline = order.find((e) => e.attrs.get('data-check') === 'pipeline-file');
  assert.ok(pipeline, 'the Swarm pipeline row shows');
  assert.match(seen(pipeline), /Swarm pipeline/u);
  assert.equal(cards.length, 2);
  for (const card of cards) {
    assert.ok(!all(card).includes(pipeline), 'the row is in no card');
    assert.ok(order.indexOf(pipeline) > order.indexOf(all(card).at(-1)), 'the row comes after the cards');
  }
});

/** A `model-check` row of Provider `provider`. */
const modelRow = (provider, status, detail) => ({
  id: 'model-check',
  group: 'runtime',
  title: `Models ${provider}`,
  blocking: false,
  provider,
  status,
  detail,
});

test('a model-check row has a Run button that posts the Provider and the check', (t) => {
  fakeDom(t);
  const checks = [modelRow('claude', 'skip', 'not run yet'), modelRow('antigravity', 'fail', 'sonnet gemini-4-neon')];
  const posts = [];
  const post = (...args) => {
    posts.push(args);
    return Promise.resolve(true);
  };
  const el = new El('main');
  render(el, { health: { checks, score: 50 }, warnings: [], defaultProvider: 'claude' }, { post });
  const rows = all(el).filter((e) => e.attrs.get('data-check') === 'model-check');
  assert.equal(rows.length, 2);
  for (const item of rows) {
    const run = all(item).find((e) => e.tag === 'button' && seen(e).trim() === 'Run');
    assert.ok(run, `a Run button on ${seen(item)}`);
    run.listeners.get('click')();
  }
  assert.deepEqual(posts, [
    ['/health-run', { provider: 'claude', check: 'model-check' }],
    ['/health-run', { provider: 'antigravity', check: 'model-check' }],
  ]);
});

void test('the Health view has no Code quality tab', (t) => {
  const { el } = show(t);
  assert.doesNotMatch(`${seen(el)} ${labels(el).join(' ')}`, /code quality/iu);
});
