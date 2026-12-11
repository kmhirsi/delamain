// The Provider picker of Delegate: availability, the locked Provider, the picker state and the start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { runChecks } from '../../health/index.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { cachedModels } from '../../providers/model-list.mjs';
import { startServer } from './webui-server.mjs';

registerStandInProvider();

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const SKILLS_DIR = path.join(import.meta.dirname, '..', '..', '..');
const SKILL_NAMES = readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
// The checks of a named Provider run in a child process, which registers the stand-in itself.
const REGISTER = pathToFileURL(path.join(import.meta.dirname, '../..', 'fixtures', 'stand-in-register.mjs')).href;
const AGENTS = ['coder', 'tester', 'reviewer', 'merger', 'optimizer'];

// The modules under test load in each test, so one that is missing fails only its own tests.
// No model list is asked of a CLI: a refresh left running would hold the working folder of the test.
const noList = () => null;
const status = async (root, cfg, options) =>
  (await import('../model/webui-providers.mjs')).providerStatus(root, cfg, { models: noList, ...options });
const pick = async (args) => (await import('../v2/views/feature/provider-pick.mjs')).pickerState(args);

const cleanups = new WeakMap();
/** Runs `fn` after test `t`, the last one first: the server closes before the folders go. */
function defer(t, fn) {
  if (!cleanups.has(t)) {
    const stack = [];
    cleanups.set(t, stack);
    t.after(async () => {
      for await (const run of stack.toReversed()) {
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

/** The stand-in is checked as Claude Code is: `node auth status` runs the `auth.js` of the working folder. */
function signIn(t) {
  const dir = tempDir(t, 'provider-pick-cli-');
  write(
    path.join(dir, 'auth.js'),
    `console.log('{"loggedIn":true}');
`,
  );
  const before = process.cwd();
  process.chdir(dir);
  defer(t, () => process.chdir(before));
}

/**
 * A repo with its own empty user home. Node stands in for every CLI: it answers `--version`.
 */
function makeRepo(t, { provider = 'claude', installed = [] } = {}) {
  const home = tempDir(t, 'provider-pick-home-');
  setEnv(t, { HOME: home, USERPROFILE: home, CLAUDE_BIN: undefined });
  const root = tempDir(t, 'provider-pick-');
  cpSync(FIXTURE, root, { recursive: true });
  const cfg = {
    repo: 'acme/demo',
    swarm: { provider, claudeBin: process.execPath, standinBin: process.execPath },
  };
  write(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg));
  signIn(t);
  setEnv(t, { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${REGISTER}` });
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
  const { root, cfg } = makeRepo(t, { installed: ['claude'] });
  const list = await status(root, cfg, { findBin: found });
  assert.deepEqual(list.map((p) => p.id).toSorted(), listProviders().toSorted());
  assert.equal(byId(list, 'claude').displayName, 'Claude Code');
  assert.equal(byId(list, 'standin').displayName, 'Stand-in');
  for (const p of [byId(list, 'claude'), byId(list, 'standin')]) {
    assert.equal(p.available, true, `${p.id}: ${p.reason}`);
    assert.ok(!p.reason, `${p.id} has no reason`);
    assert.ok(!p.fix, `${p.id} has no fix`);
    assert.ok(Object.keys(p.models).length > 0, `${p.id} has models`);
  }
  assert.equal(byId(list, 'claude').capabilities.interactivePermissions, true);
  assert.equal(byId(list, 'claude').capabilities.proactiveUsage, true);
  assert.equal(byId(list, 'standin').capabilities.interactivePermissions, false);
  assert.equal(byId(list, 'standin').capabilities.proactiveUsage, false);
});

const noClaudeBin = (provider) => {
  if (provider.id === 'claude') {
    throw new Error('claude CLI not found');
  }
  return process.execPath;
};

void test('a Provider whose CLI is not found is unavailable, with a reason and a fix', async (t) => {
  const { root, cfg } = makeRepo(t, { installed: ['claude'] });
  const list = await status(root, cfg, { findBin: noClaudeBin });
  const claude = byId(list, 'claude');
  assert.equal(claude.available, false);
  assert.ok(filled(claude.reason), 'a reason');
  assert.ok(filled(claude.fix), 'a fix command');
  assert.equal(byId(list, 'standin').available, true);
});

void test('a stand-in whose CLI is not found is unavailable, with a reason', async (t) => {
  const { root, cfg } = makeRepo(t, { installed: ['claude'] });
  delete cfg.swarm.standinBin;
  const list = await status(root, cfg, { findBin: (provider) => provider.findBin(cfg) });
  const standin = byId(list, 'standin');
  assert.equal(standin.available, false);
  assert.ok(filled(standin.reason), 'a reason');
});

void test('claude with no skills is unavailable and fixed by delamain init', async (t) => {
  const { root, cfg } = makeRepo(t);
  const list = await status(root, cfg, { findBin: found });
  const p = byId(list, 'claude');
  assert.equal(p.available, false);
  assert.ok(filled(p.reason), 'a reason');
  assert.equal(p.fix, 'delamain init --target claude');
});

for (const [asked, repoDefault] of [
  ['standin', 'claude'],
  ['claude', 'standin'],
]) {
  void test(`runChecks with provider ${asked} on a ${repoDefault} repo checks the ${asked} CLI`, (t) => {
    const { root, cfg } = makeRepo(t, { provider: repoDefault });
    const bins = tempDir(t, 'provider-pick-bin-');
    for (const id of ['claude', 'standin']) {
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
    const mine = health.checks.find((c) => c.provider === asked);
    assert.ok(mine, `an agent-cli outcome for ${asked}`);
    assert.equal(mine.status, 'pass', mine.detail);
    assert.ok(ran.includes(cfg.swarm[`${asked}Bin`]), `the ${asked} CLI ran`);
  });
}

void test('runChecks with provider claude looks for the claude skills', (t) => {
  const { root } = makeRepo(t, { provider: 'standin' });
  const skills = () => runChecks({ root, only: 'webui-skills', provider: 'claude' }).checks[0];
  assert.notEqual(skills().status, 'pass');
  installSkills(root, 'claude');
  assert.equal(skills().status, 'pass', skills().detail);
});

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
    id: 'standin',
    displayName: 'Stand-in',
    available: true,
    reason: null,
    fix: null,
    models: ['pro'],
    capabilities: { proactiveUsage: false, interactivePermissions: false },
  },
];
const changed = (id, more) => PROVIDERS.map((p) => (p.id === id ? { ...p, ...more } : p));
const noStandIn = changed('standin', {
  available: false,
  reason: 'skills are not installed',
  fix: 'delamain init --target standin',
});
const state = (more = {}) =>
  pick({ providers: PROVIDERS, defaultProvider: 'claude', lockedProvider: null, selected: null, ...more });

void test('the picker is preselected to the repo default and offers both Providers', async () => {
  for await (const id of ['claude', 'standin']) {
    const s = await state({ defaultProvider: id });
    assert.equal(s.selected, id);
    assert.equal(s.locked, false);
    assert.equal(s.canStart, true);
    assert.deepEqual(
      s.options.map((o) => [o.id, o.label, o.disabled]),
      [
        ['claude', 'Claude Code', false],
        ['standin', 'Stand-in', false],
      ],
    );
  }
});

void test('the choice of the operator replaces the default', async () => {
  const s = await state({ selected: 'standin' });
  assert.equal(s.selected, 'standin');
  assert.equal(s.canStart, true);
});

void test('an unavailable option is disabled and shows its reason and fix', async () => {
  const s = await state({ providers: noStandIn });
  const standin = byId(s.options, 'standin');
  assert.equal(standin.disabled, true);
  assert.equal(standin.reason, 'skills are not installed');
  assert.equal(standin.fix, 'delamain init --target standin');
  assert.equal(byId(s.options, 'claude').disabled, false);
  assert.equal(s.canStart, true);
});

void test('Start is off when the selected Provider is unavailable', async () => {
  const asDefault = await state({ providers: noStandIn, defaultProvider: 'standin' });
  assert.equal(asDefault.selected, 'standin');
  assert.equal(asDefault.canStart, false);
  const asLocked = await state({ providers: noStandIn, lockedProvider: 'standin' });
  assert.equal(asLocked.canStart, false);
});

void test('a locked picker shows the saved Provider, whatever was selected', async () => {
  const s = await state({ lockedProvider: 'standin', selected: 'claude' });
  assert.equal(s.locked, true);
  assert.equal(s.selected, 'standin');
  assert.equal(s.canStart, true);
});

void test('the stand-in shows a note on permission prompts and usage checks; Claude Code shows none', async () => {
  const standin = await state({ selected: 'standin' });
  assert.match(standin.note, /permission/iu);
  assert.match(standin.note, /usage/iu);
  const claude = await state({ selected: 'claude' });
  assert.ok(!claude.note, `no note, got ${claude.note}`);
});

const caps = (proactiveUsage, interactivePermissions) => ({
  capabilities: { proactiveUsage, interactivePermissions },
});

void test('the note follows the capabilities, not the Provider id', async () => {
  const full = await state({ providers: changed('standin', caps(true, true)), selected: 'standin' });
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
  // A list is cached for each Provider, so the server asks no CLI: that would hold the working folder.
  for (const id of listProviders()) {
    cachedModels(getProvider(repo.cfg, id), repo.cfg, { list: async () => [] });
  }
  await sleep(0);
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

void test('the Web UI data names a stand-in default and lists it as a Provider', async (t) => {
  const repo = makeRepo(t, { provider: 'standin', installed: ['claude'] });
  const { model } = await webui(t, repo);
  assert.equal(model.defaultProvider, 'standin');
  assert.deepEqual(model.providers.map((p) => p.id).toSorted(), listProviders().toSorted());
  assert.equal(byId(model.providers, 'standin').available, true, byId(model.providers, 'standin').reason);
});

void test('the Web UI data has defaultProvider and providers', async (t) => {
  const repo = makeRepo(t, { provider: 'standin' });
  const { model } = await webui(t, repo);
  assert.equal(model.defaultProvider, 'standin');
  assert.deepEqual(model.providers.map((p) => p.id).toSorted(), listProviders().toSorted());
  for (const p of model.providers) {
    for (const key of ['id', 'displayName', 'available', 'reason', 'fix', 'models', 'capabilities']) {
      assert.ok(Object.hasOwn(p, key), `${p.id} has ${key}`);
    }
  }
  assert.equal(byId(model.providers, 'claude').available, false);
  assert.equal(byId(model.providers, 'claude').fix, 'delamain init --target claude');
});

for (const [name, phases, locked] of [
  ['an unfinished run locks its Feature to the saved Provider', ['done', 'running'], 'standin'],
  ['a finished run locks nothing', ['done', 'done'], null],
  ['a Feature with no run has no locked Provider', null, null],
]) {
  void test(name, async (t) => {
    const repo = makeRepo(t, { installed: ['claude'] });
    if (phases) {
      seedRun(repo.root, 312, 'standin', phases);
    }
    const { model } = await webui(t, repo);
    assert.equal(featureOf(model, 312).lockedProvider, locked);
  });
}

const start = (more = {}) => ({ action: 'start', parent: 200, model: 'opus', ...more });
const isStandIn = ({ argv }) => argv.some((a) => a.includes('--provider standin'));

void test('start with provider standin runs its checks and starts it on a claude repo', async (t) => {
  // The default Provider has a CLI that does not run: its checks must not stop a stand-in start.
  const repo = makeRepo(t, { provider: 'claude', installed: ['claude'] });
  const broken = path.join(repo.root, 'broken-claude');
  write(broken);
  repo.cfg.swarm.claudeBin = broken;
  write(path.join(repo.root, 'docs', 'agents', 'board.json'), JSON.stringify(repo.cfg));
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'standin' }));
  assert.equal(answer.status, 202, answer.text);
  assert.equal(spawned.length, 1);
  assert.ok(isStandIn(spawned[0]), spawned[0].argv.join(' '));
});

void test('start with no provider takes the repo default', async (t) => {
  const repo = makeRepo(t, { provider: 'standin', installed: ['claude'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start());
  assert.equal(answer.status, 202, answer.text);
  assert.equal(spawned.length, 1);
  assert.ok(isStandIn(spawned[0]), spawned[0].argv.join(' '));
});

void test('start refuses a Provider whose skills are not installed', async (t) => {
  const repo = makeRepo(t, { provider: 'claude', installed: [] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'standin' }));
  assert.equal(answer.status, 409, answer.text);
  assert.equal(spawned.length, 0);
});

void test('start refuses a Provider whose CLI does not run', async (t) => {
  const repo = makeRepo(t, { provider: 'claude', installed: ['claude'] });
  // The file exists, so it is found, but it is no program.
  const broken = path.join(repo.root, 'broken-standin');
  write(broken);
  repo.cfg.swarm.standinBin = broken;
  write(path.join(repo.root, 'docs', 'agents', 'board.json'), JSON.stringify(repo.cfg));
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'standin' }));
  assert.equal(answer.status, 409, answer.text);
  assert.equal(spawned.length, 0);
});

void test('start refuses an unknown provider and starts nothing', async (t) => {
  const repo = makeRepo(t, { installed: ['claude'] });
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'nope' }));
  assert.ok(answer.status >= 400 && answer.status < 500, `${answer.status} ${answer.text}`);
  assert.equal(spawned.length, 0);
});

void test('the Web UI data shows the Provider of each attempt, and the time and reason of each switch', async (t) => {
  const repo = makeRepo(t, { installed: ['claude'] });
  const ticket = { phase: 'done', failures: 0, rounds: 1, rows: [], findings: [] };
  const at = '2026-11-30T10:37:00.000Z';
  const move = { from: 'claude', to: 'standin', why: 'weekly-limit-marker', at, refs: [], rounds: 1, history: [] };
  const tickets = { 201: { ...ticket, provider: 'standin', switches: [move] } };
  const saved = { key: 'p312', base: 'parent/312', provider: 'claude', tickets };
  write(path.join(repo.root, '.claude', 'swarm', 'p312.json'), JSON.stringify(saved));
  const server = await startServer({ root: repo.root, port: 0, exec, home: repo.home, kill: () => {} });
  defer(t, () => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  // What the page gets of the ticket: its entry in the run and its detail.
  const abort = new AbortController();
  defer(t, () => abort.abort());
  const events = await fetch(`${url}/events?key=p312`, { signal: abort.signal });
  const decoder = new TextDecoder();
  let text = '';
  let entry;
  for await (const chunk of events.body) {
    text += decoder.decode(chunk, { stream: true });
    const blocks = text.split('\n\n');
    text = blocks.pop();
    const models = blocks.filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice('data: '.length)));
    entry = models.map((m) => m.run?.tickets?.find((x) => x.n === 201)).find(Boolean);
    if (entry) {
      break;
    }
  }
  const detail = await fetch(`${url}/ticket?key=p312&n=201`, { signal: AbortSignal.timeout(20e3) });
  const shown = `${JSON.stringify(entry)}${await detail.text()}`;
  assert.match(shown, /"standin"|Stand-in/u, 'the Provider of the attempt');
  assert.match(shown, /"claude"|Claude Code/u, 'the Provider it left');
  assert.match(shown, /weekly-limit-marker/u, 'the reason of the switch');
  assert.ok(shown.includes(at) || shown.includes(String(Date.parse(at))), `the time of the switch: ${shown}`);
});

const agyMissing = (provider) => {
  if (provider.id === 'antigravity') {
    throw new Error('agy CLI not found');
  }
  return process.execPath;
};

void test('an Antigravity with no agy is unavailable, with the reason and the install command', async (t) => {
  const { root, cfg } = makeRepo(t, { installed: ['claude'] });
  const p = byId(await status(root, cfg, { findBin: agyMissing }), 'antigravity');
  assert.equal(p.available, false);
  assert.match(p.reason, /agy CLI not found/u);
  const script = process.platform === 'win32' ? 'install.ps1' : 'install.sh';
  assert.ok(p.fix?.includes(`https://antigravity.google/cli/${script}`), `fix: ${p.fix}`);
});

void test('Antigravity with no skills is fixed by delamain init', async (t) => {
  const { root, cfg } = makeRepo(t);
  const p = byId(await status(root, cfg, { findBin: found }), 'antigravity');
  assert.equal(p.available, false);
  assert.equal(p.fix, 'delamain init --target antigravity');
});

/** A repo where Antigravity is installed: node stands in for `agy`, and `agy usage` says it is signed in. */
function makeAgyRepo(t) {
  const repo = makeRepo(t, { installed: ['claude'] });
  setEnv(t, { AGY_BIN: undefined });
  repo.cfg.swarm.agyBin = process.execPath;
  write(path.join(repo.root, 'docs', 'agents', 'board.json'), JSON.stringify(repo.cfg));
  for (const name of SKILL_NAMES) {
    write(path.join(repo.root, '.agents', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
  }
  write(path.join(process.cwd(), 'usage.js'), "console.log('ok');\n");
  return repo;
}

void test('an installed Antigravity can be picked, with no repair command', async (t) => {
  const { root, cfg } = makeAgyRepo(t);
  const providers = await status(root, cfg, { findBin: found });
  const s = await state({ providers, selected: 'antigravity' });
  assert.equal(s.selected, 'antigravity');
  assert.equal(s.canStart, true);
  const option = byId(s.options, 'antigravity');
  assert.deepEqual([option.label, option.disabled, option.fix], ['Antigravity', false, null]);
});

void test('Antigravity can be set as the default Provider', async (t) => {
  const { root, cfg } = makeAgyRepo(t);
  const { setDefaultProvider } = await import('../orchestrators/webui-orch-default.mjs');
  setDefaultProvider(root, 'antigravity', { home: process.env.HOME });
  const saved = JSON.parse(readFileSync(path.join(root, 'docs', 'agents', 'board.json'), 'utf8'));
  assert.equal(saved.swarm.provider, 'antigravity');
  const providers = await status(root, cfg, { findBin: found });
  const s = await state({ providers, defaultProvider: saved.swarm.provider });
  assert.equal(s.selected, 'antigravity');
  assert.equal(s.canStart, true);
});

void test('start with provider antigravity starts it on a claude repo', async (t) => {
  const repo = makeAgyRepo(t);
  const { post, spawned } = await webui(t, repo);
  const answer = await post(start({ provider: 'antigravity' }));
  assert.equal(answer.status, 202, answer.text);
  assert.equal(spawned.length, 1);
  assert.ok(
    spawned[0].argv.some((a) => a.includes('--provider antigravity')),
    spawned[0].argv.join(' '),
  );
});
