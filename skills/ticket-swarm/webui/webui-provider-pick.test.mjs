// The Provider picker next to Start swarm: availability, the locked Provider, the picker state and the start.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { runChecks } from '../health/index.mjs';
import { startServer } from './webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '..', 'fixtures', 'webui');
const SKILLS_DIR = path.join(import.meta.dirname, '..', '..');
const SKILL_NAMES = readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const AGENTS = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'];

// The modules under test load in each test, so one that is missing fails only its own tests.
const status = async (...args) => (await import('./webui-providers.mjs')).providerStatus(...args);
const pick = async (args) => (await import('./v2/provider-pick.mjs')).pickerState(args);

const cleanups = new WeakMap();
/** Runs `fn` after test `t`, the last one first: the server closes before the folders go. */
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for (const run of stack.toReversed()) {
        await run();
      }
    });
  }
  cleanups.get(t).push(fn);
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  defer(t, () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** Sets the environment for test `t`; `undefined` removes a variable. */
function setEnv(t, values) {
  for (const [key, value] of Object.entries(values)) {
    const before = process.env[key];
    const put = (next) => {
      if (next === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = next;
      }
    };
    put(value);
    defer(t, () => put(before));
  }
}

function write(file, text = '') {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Installs what `delamain init --target <id>` installs, as far as a check looks. */
function installSkills(root, id) {
  for (const name of SKILL_NAMES) {
    write(path.join(root, `.${id}`, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
  }
  if (id === 'claude') {
    for (const role of AGENTS) {
      write(path.join(root, '.claude', 'agents', `swarm-${role}.md`), '---\ndescription: x\n---\nx\n');
    }
  }
}

/**
 * A repo with its own empty user home. Node stands in for both CLIs: it answers `--version`. The Gemini sign-in
 * is an API key.
 */
function makeRepo(t, { provider = 'claude', installed = [] } = {}) {
  const home = tempDir(t, 'provider-pick-home-');
  setEnv(t, { HOME: home, USERPROFILE: home, CLAUDE_BIN: undefined, GEMINI_BIN: undefined, GEMINI_API_KEY: 'k' });
  const root = tempDir(t, 'provider-pick-');
  cpSync(FIXTURE, root, { recursive: true });
  const cfg = {
    repo: 'acme/demo',
    swarm: { provider, claudeBin: process.execPath, geminiBin: process.execPath },
  };
  write(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg));
  // The recorded health has a failing blocking check, which would turn every Start off.
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.health.checks = data.health.checks.filter((c) => !(c.blocking && c.status === 'fail'));
  data.health.blocking = 0;
  write(file, JSON.stringify(data));
  for (const id of installed) {
    installSkills(root, id);
  }
  return { root, home, cfg };
}

const found = () => process.execPath;
const byId = (list, id) => list.find((p) => p.id === id);
const filled = (value) => typeof value === 'string' && value.trim().length > 0;

void test('providerStatus lists both Providers as available, with their data', async (t) => {
  const { root, cfg } = makeRepo(t, { installed: ['claude', 'gemini'] });
  const list = await status(root, cfg, { findBin: found });
  assert.deepEqual(list.map((p) => p.id).toSorted(), ['claude', 'gemini']);
  assert.equal(byId(list, 'claude').displayName, 'Claude Code');
  assert.equal(byId(list, 'gemini').displayName, 'Gemini CLI');
  for (const p of list) {
    assert.equal(p.available, true, `${p.id}: ${p.reason}`);
    assert.ok(!p.reason, `${p.id} has no reason`);
    assert.ok(!p.fix, `${p.id} has no fix`);
    assert.ok(Object.keys(p.models).length > 0, `${p.id} has models`);
  }
  assert.equal(byId(list, 'claude').capabilities.interactivePermissions, true);
  assert.equal(byId(list, 'claude').capabilities.proactiveUsage, true);
  assert.equal(byId(list, 'gemini').capabilities.interactivePermissions, false);
  assert.equal(byId(list, 'gemini').capabilities.proactiveUsage, false);
});

const noGeminiBin = (provider) => {
  if (provider.id === 'gemini') {
    throw new Error('gemini CLI not found');
  }
  return process.execPath;
};

void test('a Provider whose CLI is not found is unavailable, with a reason and a fix', async (t) => {
  const { root, cfg } = makeRepo(t, { installed: ['claude', 'gemini'] });
  const list = await status(root, cfg, { findBin: noGeminiBin });
  const gemini = byId(list, 'gemini');
  assert.equal(gemini.available, false);
  assert.ok(filled(gemini.reason), 'a reason');
  assert.ok(filled(gemini.fix), 'a fix command');
  assert.equal(byId(list, 'claude').available, true);
});

for (const [missing, present] of [
  ['gemini', 'claude'],
  ['claude', 'gemini'],
]) {
  void test(`${missing} with no skills is unavailable and fixed by delamain init`, async (t) => {
    const { root, cfg } = makeRepo(t, { installed: [present] });
    const list = await status(root, cfg, { findBin: found });
    const p = byId(list, missing);
    assert.equal(p.available, false);
    assert.ok(filled(p.reason), 'a reason');
    assert.equal(p.fix, `delamain init --target ${missing}`);
    assert.equal(byId(list, present).available, true, byId(list, present).reason);
  });
}

for (const [asked, repoDefault] of [
  ['gemini', 'claude'],
  ['claude', 'gemini'],
]) {
  void test(`runChecks with provider ${asked} on a ${repoDefault} repo checks the ${asked} CLI`, (t) => {
    const { root, cfg } = makeRepo(t, { provider: repoDefault });
    const bins = tempDir(t, 'provider-pick-bin-');
    for (const id of ['claude', 'gemini']) {
      cfg.swarm[`${id}Bin`] = path.join(bins, id);
      write(cfg.swarm[`${id}Bin`]);
    }
    write(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg));
    const ran = [];
    const exec = (cmd, args) => {
      ran.push(cmd);
      return args.includes('status') ? '{"loggedIn":true}' : '1.0.0';
    };
    const health = runChecks({ root, exec, only: 'agent-cli', provider: asked });
    assert.equal(health.checks[0].status, 'pass', health.checks[0].detail);
    assert.ok(ran.length > 0);
    assert.deepEqual([...new Set(ran)], [cfg.swarm[`${asked}Bin`]]);
  });

  void test(`runChecks with provider ${asked} looks for the ${asked} skills`, (t) => {
    const { root } = makeRepo(t, { provider: repoDefault, installed: [repoDefault] });
    const skills = () => runChecks({ root, only: 'webui-skills', provider: asked }).checks[0];
    assert.notEqual(skills().status, 'pass');
    installSkills(root, asked);
    assert.equal(skills().status, 'pass', skills().detail);
  });
}

const PROVIDERS = [
  {
    id: 'claude',
    displayName: 'Claude Code',
    available: true,
    reason: null,
    fix: null,
    models: ['opus'],
    capabilities: { proactiveUsage: true, interactivePermissions: true },
  },
  {
    id: 'gemini',
    displayName: 'Gemini CLI',
    available: true,
    reason: null,
    fix: null,
    models: ['pro'],
    capabilities: { proactiveUsage: false, interactivePermissions: false },
  },
];
const changed = (id, more) => PROVIDERS.map((p) => (p.id === id ? { ...p, ...more } : p));
const noGemini = changed('gemini', {
  available: false,
  reason: 'skills are not installed',
  fix: 'delamain init --target gemini',
});
const state = (more = {}) =>
  pick({ providers: PROVIDERS, defaultProvider: 'claude', lockedProvider: null, selected: null, ...more });

void test('the picker is preselected to the repo default and offers both Providers', async () => {
  for (const id of ['claude', 'gemini']) {
    const s = await state({ defaultProvider: id });
    assert.equal(s.selected, id);
    assert.equal(s.locked, false);
    assert.equal(s.canStart, true);
    assert.deepEqual(
      s.options.map((o) => [o.id, o.label, o.disabled]),
      [
        ['claude', 'Claude Code', false],
        ['gemini', 'Gemini CLI', false],
      ],
    );
  }
});

void test('the choice of the operator replaces the default', async () => {
  const s = await state({ selected: 'gemini' });
  assert.equal(s.selected, 'gemini');
  assert.equal(s.canStart, true);
});

void test('an unavailable option is disabled and shows its reason and fix', async () => {
  const s = await state({ providers: noGemini });
  const gemini = byId(s.options, 'gemini');
  assert.equal(gemini.disabled, true);
  assert.equal(gemini.reason, 'skills are not installed');
  assert.equal(gemini.fix, 'delamain init --target gemini');
  assert.equal(byId(s.options, 'claude').disabled, false);
  assert.equal(s.canStart, true);
});

void test('Start is off when the selected Provider is unavailable', async () => {
  const asDefault = await state({ providers: noGemini, defaultProvider: 'gemini' });
  assert.equal(asDefault.selected, 'gemini');
  assert.equal(asDefault.canStart, false);
  const asLocked = await state({ providers: noGemini, lockedProvider: 'gemini' });
  assert.equal(asLocked.canStart, false);
});

void test('a locked picker shows the saved Provider, whatever was selected', async () => {
  const s = await state({ lockedProvider: 'gemini', selected: 'claude' });
  assert.equal(s.locked, true);
  assert.equal(s.selected, 'gemini');
  assert.equal(s.canStart, true);
});

void test('Gemini shows a note on permission prompts and usage checks; Claude Code shows none', async () => {
  const gemini = await state({ selected: 'gemini' });
  assert.match(gemini.note, /permission/iu);
  assert.match(gemini.note, /usage/iu);
  const claude = await state({ selected: 'claude' });
  assert.ok(!claude.note, `no note, got ${claude.note}`);
});

const caps = (proactiveUsage, interactivePermissions) => ({
  capabilities: { proactiveUsage, interactivePermissions },
});

void test('the note follows the capabilities, not the Provider id', async () => {
  const full = await state({ providers: changed('gemini', caps(true, true)), selected: 'gemini' });
  assert.ok(!full.note, `no note, got ${full.note}`);
  const noPrompts = await state({ providers: changed('claude', caps(true, false)) });
  assert.match(noPrompts.note, /permission/iu);
  assert.doesNotMatch(noPrompts.note, /usage/iu);
  const noUsage = await state({ providers: changed('claude', caps(false, true)) });
  assert.match(noUsage.note, /usage/iu);
  assert.doesNotMatch(noUsage.note, /permission/iu);
});

/** The first model of the event stream that has the features and the health result. */
async function firstModel(url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10e3);
  try {
    const response = await fetch(`${url}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const blocks = text.split('\n\n');
      text = blocks.pop();
      for (const block of blocks.filter((b) => b.startsWith('data: '))) {
        const model = JSON.parse(block.slice('data: '.length));
        if (model.health && model.features?.length > 0) {
          return model;
        }
      }
    }
    throw new Error('the event stream ended with no full model');
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

/** A server on the repo that starts no process: `spawned` holds each one it was asked to start. */
async function webui(t, repo) {
  const spawned = [];
  const spawn = (command, argv) => {
    spawned.push({ command, argv });
    return { pid: process.pid, on: () => {}, unref: () => {} };
  };
  const { root, home } = repo;
  const server = await startServer({ root, port: 0, exec, spawn, kill: () => {}, home });
  defer(t, () => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const model = await firstModel(url);
  const post = async (body) => {
    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20e3),
    });
    return { status: response.status, text: await response.text() };
  };
  return { model, post, spawned };
}

/** The saved state of run `p<parent>` of Provider `provider`, with one ticket per phase. */
function seedRun(root, parent, provider, phases) {
  const tickets = Object.fromEntries(
    phases.map((phase, i) => [201 + i, { phase, failures: 0, rounds: 1, rows: [], findings: [] }]),
  );
  const saved = { key: `p${parent}`, base: `parent/${parent}`, provider, tickets };
  write(path.join(root, '.claude', 'swarm', `p${parent}.json`), JSON.stringify(saved));
}

const featureOf = (model, n) => model.features.find((f) => f.n === n);

void test('the Web UI data has defaultProvider and providers', async (t) => {
  const repo = makeRepo(t, { provider: 'gemini', installed: ['gemini'] });
  const { model } = await webui(t, repo);
  assert.equal(model.defaultProvider, 'gemini');
  assert.deepEqual(model.providers.map((p) => p.id).toSorted(), ['claude', 'gemini']);
  for (const p of model.providers) {
    for (const key of ['id', 'displayName', 'available', 'reason', 'fix', 'models', 'capabilities']) {
      assert.ok(Object.hasOwn(p, key), `${p.id} has ${key}`);
    }
  }
  assert.equal(byId(model.providers, 'gemini').available, true, byId(model.providers, 'gemini').reason);
  assert.equal(byId(model.providers, 'claude').available, false);
  assert.equal(byId(model.providers, 'claude').fix, 'delamain init --target claude');
});

for (const [name, phases, locked] of [
  ['an unfinished run locks its Feature to the saved Provider', ['done', 'running'], 'gemini'],
  ['a finished run locks nothing', ['done', 'done'], null],
  ['a Feature with no run has no locked Provider', null, null],
]) {
  void test(name, async (t) => {
    const repo = makeRepo(t, { installed: ['claude', 'gemini'] });
    if (phases) {
      seedRun(repo.root, 312, 'gemini', phases);
    }
    const { model } = await webui(t, repo);
    assert.equal(featureOf(model, 312).lockedProvider, locked);
  });
}

const start = (more = {}) => ({ action: 'start', parent: 200, model: 'opus', ...more });
const isGemini = ({ argv }) => argv.includes('--policy') && argv.some((a) => a.includes('--provider gemini'));

void test('start with provider gemini runs the checks of Gemini and starts it on a claude repo', async (t) => {
  // The default Provider has no skills: its checks must not stop a Gemini start.
  const repo = makeRepo(t, { provider: 'claude', installed: ['gemini'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'gemini' }));
  assert.equal(answer.status, 202, answer.text);
  assert.equal(spawned.length, 1);
  assert.ok(isGemini(spawned[0]), spawned[0].argv.join(' '));
});

void test('start with no provider takes the repo default', async (t) => {
  const repo = makeRepo(t, { provider: 'gemini', installed: ['gemini'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start());
  assert.equal(answer.status, 202, answer.text);
  assert.equal(spawned.length, 1);
  assert.ok(isGemini(spawned[0]), spawned[0].argv.join(' '));
});

void test('start refuses a Provider whose skills are not installed', async (t) => {
  const repo = makeRepo(t, { provider: 'claude', installed: ['claude'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'gemini' }));
  assert.equal(answer.status, 409, answer.text);
  assert.equal(spawned.length, 0);
});

void test('start refuses a Provider whose CLI does not run', async (t) => {
  const repo = makeRepo(t, { provider: 'claude', installed: ['claude', 'gemini'] });
  // The file exists, so it is found, but it is no program.
  const broken = path.join(repo.root, 'broken-gemini');
  write(broken);
  repo.cfg.swarm.geminiBin = broken;
  write(path.join(repo.root, 'docs', 'agents', 'board.json'), JSON.stringify(repo.cfg));
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'gemini' }));
  assert.equal(answer.status, 409, answer.text);
  assert.equal(spawned.length, 0);
});

void test('start refuses an unknown provider and starts nothing', async (t) => {
  const repo = makeRepo(t, { installed: ['claude', 'gemini'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'nope' }));
  assert.ok(answer.status >= 400 && answer.status < 500, `${answer.status} ${answer.text}`);
  assert.equal(spawned.length, 0);
});
