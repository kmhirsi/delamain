// The default Provider of the repo (#57): POST /settings { provider } writes swarm.provider to the board config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { runChecks } from '../../health/index.mjs';
import { providerOverride } from '../../providers/overrides.mjs';
import { pickerState } from '../v2/views/feature/provider-pick.mjs';
import { startServer } from './webui-server.mjs';

registerStandInProvider();

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const SKILL_NAMES = readdirSync(path.join(import.meta.dirname, '..', '..', '..'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

// Loaded in each test, so a missing export fails each test that needs it and not the whole file.
const setDefault = async (root, id) =>
  (await import('../orchestrators/webui-orch-default.mjs')).setDefaultProvider(root, id);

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

function write(file, text = '') {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A copy of the Web UI fixture with a board config whose `swarm` holds `swarm`. */
function makeRepo(t, swarm = {}) {
  const root = tempDir(t, 'provider-default-');
  cpSync(FIXTURE, root, { recursive: true });
  const file = path.join(root, 'docs', 'agents', 'board.json');
  const initial = {
    repo: 'acme/demo',
    project: 5,
    swarm: { claudeBin: process.execPath, standinBin: process.execPath, autoMerge: true, ...swarm },
  };
  write(file, `${JSON.stringify(initial, null, 2)}\n`);
  const text = () => readFileSync(file, 'utf8');
  const config = () => JSON.parse(text());
  return { root, initial, text, config };
}

/** The config with no Provider choice and no overrides: what a change of default must keep. */
function others(cfg) {
  const changed = new Set(['provider', 'providers', 'modelMap', 'coAuthor']);
  const swarm = Object.fromEntries(Object.entries(cfg.swarm).filter(([key]) => !changed.has(key)));
  return { ...cfg, swarm };
}

void test('setDefaultProvider writes swarm.provider and keeps every other setting', async (t) => {
  const repo = makeRepo(t);
  await setDefault(repo.root, 'standin');
  assert.equal(repo.config().swarm.provider, 'standin');
  assert.deepEqual(others(repo.config()), others(repo.initial));
  await setDefault(repo.root, 'claude');
  assert.equal(repo.config().swarm.provider, 'claude');
  assert.deepEqual(others(repo.config()), others(repo.initial));
});

void test('setDefaultProvider throws on an unknown id and writes nothing', async (t) => {
  const repo = makeRepo(t, { modelMap: { opus: 'm' } });
  const { setDefaultProvider } = await import('../orchestrators/webui-orch-default.mjs');
  const before = repo.text();
  assert.equal(typeof setDefaultProvider, 'function');
  for (const id of ['nope', '', undefined, 42]) {
    assert.throws(() => setDefaultProvider(repo.root, id), undefined, `id ${String(id)}`);
    assert.equal(repo.text(), before, `id ${String(id)}`);
  }
});

for (const [old, next, swarm] of [
  ['claude', 'standin', {}],
  ['claude', 'standin', { provider: 'claude' }],
  ['standin', 'claude', { provider: 'standin' }],
]) {
  const how = swarm.provider ? 'named' : 'omitted';
  void test(`flat overrides move to the old default ${old} (${how}); its own keys win`, async (t) => {
    const repo = makeRepo(t, {
      ...swarm,
      modelMap: { opus: 'flat-opus', sonnet: 'flat-sonnet' },
      coAuthor: { opus: 'Flat Opus', sonnet: 'Flat Sonnet' },
      providers: {
        [old]: { modelMap: { opus: 'own-opus' }, coAuthor: { sonnet: 'Own Sonnet' } },
        [next]: { modelMap: { haiku: 'next-haiku' } },
      },
    });
    await setDefault(repo.root, next);
    const cfg = repo.config();
    assert.equal(cfg.swarm.provider, next);
    assert.equal(cfg.swarm.modelMap, undefined, 'no flat modelMap');
    assert.equal(cfg.swarm.coAuthor, undefined, 'no flat coAuthor');
    assert.deepEqual(cfg.swarm.providers[old].modelMap, { opus: 'own-opus', sonnet: 'flat-sonnet' });
    assert.deepEqual(cfg.swarm.providers[old].coAuthor, { opus: 'Flat Opus', sonnet: 'Own Sonnet' });
    assert.deepEqual(cfg.swarm.providers[next], { modelMap: { haiku: 'next-haiku' } });
    for (const tier of ['opus', 'sonnet']) {
      assert.equal(providerOverride(cfg, next, 'modelMap', tier), undefined, `${next} ${tier}`);
      assert.equal(providerOverride(cfg, next, 'coAuthor', tier), undefined, `${next} ${tier}`);
    }
    assert.deepEqual(others(cfg), others(repo.initial));
  });
}

void test('flat overrides move when the old default has no providers entry', async (t) => {
  const repo = makeRepo(t, { modelMap: { opus: 'flat-opus' }, coAuthor: { opus: 'Flat Opus' } });
  await setDefault(repo.root, 'standin');
  const cfg = repo.config();
  assert.deepEqual(cfg.swarm.providers.claude, { modelMap: { opus: 'flat-opus' }, coAuthor: { opus: 'Flat Opus' } });
  assert.equal(cfg.swarm.modelMap, undefined);
  assert.equal(cfg.swarm.coAuthor, undefined);
  assert.equal(providerOverride(cfg, 'standin', 'modelMap', 'opus'), undefined);
});

void test('choosing the Provider that is already the default leaves the flat overrides', async (t) => {
  const repo = makeRepo(t, { provider: 'claude', modelMap: { opus: 'flat-opus' }, coAuthor: { opus: 'Flat' } });
  await setDefault(repo.root, 'claude');
  assert.deepEqual(repo.config().swarm.modelMap, { opus: 'flat-opus' });
  assert.deepEqual(repo.config().swarm.coAuthor, { opus: 'Flat' });
});

const exec = async () => {
  await sleep(0);
  return { code: 0, out: '' };
};

const spawn = () => {
  throw new Error('no process is spawned for a setting');
};

/** A server on the repo that starts no process. */
async function webui(t, repo) {
  const home = tempDir(t, 'provider-default-home-');
  const server = await startServer({ root: repo.root, port: 0, exec, spawn, kill: () => {}, home });
  defer(t, () => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (body) => {
    const response = await fetch(`${url}/settings`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20e3),
    });
    return { status: response.status, text: await response.text() };
  };
  return { url, post };
}

/** The first model of a new event stream that has the features. */
async function modelOf(url) {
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
        if (model.features?.length > 0) {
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

void test('POST /settings { provider } writes the board config', { timeout: 30e3 }, async (t) => {
  const repo = makeRepo(t, { modelMap: { opus: 'flat-opus' } });
  const s = await webui(t, repo);
  const answer = await s.post({ provider: 'standin' });
  assert.equal(answer.status, 200, answer.text);
  assert.equal(repo.config().swarm.provider, 'standin');
  assert.deepEqual(repo.config().swarm.providers.claude.modelMap, { opus: 'flat-opus' });
  assert.equal(repo.config().swarm.modelMap, undefined);
  assert.deepEqual(others(repo.config()), others(repo.initial));
});

void test('POST /settings with an unknown provider gets 400 and writes nothing', { timeout: 30e3 }, async (t) => {
  const repo = makeRepo(t, { modelMap: { opus: 'flat-opus' } });
  const s = await webui(t, repo);
  const before = repo.text();
  for await (const provider of ['nope', '', 42]) {
    const answer = await s.post({ provider });
    assert.equal(answer.status, 400, `${JSON.stringify(provider)}: ${answer.text}`);
    assert.equal(repo.text(), before);
  }
});

void test('after a change the badge and the picker follow the new default', { timeout: 30e3 }, async (t) => {
  const repo = makeRepo(t);
  const s = await webui(t, repo);
  const before = await modelOf(s.url);
  assert.equal(before.defaultProvider, 'claude');
  assert.equal((await s.post({ provider: 'standin' })).status, 200);
  const after = await modelOf(s.url);
  assert.equal(after.defaultProvider, 'standin');
  assert.equal(after.provider.id, 'standin');
  assert.equal(after.provider.displayName, 'Stand-in');
  const picker = pickerState({ providers: after.providers, defaultProvider: after.defaultProvider });
  assert.equal(picker.selected, 'standin');
});

/** An empty PATH and install folder: no agent CLI of the machine of the test joins the checks. */
function noHostClis(t) {
  const empty = tempDir(t, 'provider-default-path-');
  const names = ['PATH', 'Path', 'LOCALAPPDATA'];
  const before = names.map((name) => [name, process.env[name]]);
  for (const name of names) {
    Reflect.deleteProperty(process.env, name);
  }
  process.env.PATH = empty;
  process.env.LOCALAPPDATA = empty;
  defer(t, () => {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
  });
}

void test('after a change the Health checks look at the new default', async (t) => {
  const repo = makeRepo(t);
  noHostClis(t);
  const bins = tempDir(t, 'provider-default-bin-');
  const cfg = repo.config();
  for (const id of ['claude', 'standin']) {
    cfg.swarm[`${id}Bin`] = path.join(bins, id);
    write(cfg.swarm[`${id}Bin`]);
  }
  write(path.join(repo.root, 'docs', 'agents', 'board.json'), JSON.stringify(cfg, null, 2));
  for (const name of SKILL_NAMES) {
    write(path.join(repo.root, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
  }
  await setDefault(repo.root, 'standin');
  const ran = [];
  const run = (command, args) => {
    ran.push(command);
    return args.includes('status') ? '{"loggedIn":true}' : '1.0.0';
  };
  runChecks({ root: repo.root, exec: run, only: 'agent-cli' });
  assert.ok(ran.includes(cfg.swarm.standinBin), `the new default is checked: ${ran.join(', ')}`);
  assert.ok(!ran.includes(cfg.swarm.claudeBin), `the old default is not checked: ${ran.join(', ')}`);
  const skills = runChecks({ root: repo.root, only: 'webui-skills' }).checks[0];
  assert.equal(skills.status, 'pass', skills.detail);
});

void test('saved runs and Orchestrator records keep their Provider', { timeout: 30e3 }, async (t) => {
  const repo = makeRepo(t);
  const swarmDir = path.join(repo.root, '.claude', 'swarm');
  const run = path.join(swarmDir, 'p312.json');
  const ticket = { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [] };
  write(run, JSON.stringify({ key: 'p312', base: 'parent/312', provider: 'claude', tickets: { 201: ticket } }));
  const record = path.join(swarmDir, 'orch', 'p312.json');
  const stream = path.join(swarmDir, 'orch', 'p312-old.jsonl');
  write(stream);
  write(
    record,
    JSON.stringify({
      parent: 312,
      pid: 0,
      sessionId: 's-1',
      stream,
      startedAt: '2026-11-20T10:00:00.000Z',
      provider: 'claude',
    }),
  );
  const saved = [readFileSync(run, 'utf8'), readFileSync(record, 'utf8')];
  const s = await webui(t, repo);
  assert.equal((await s.post({ provider: 'standin' })).status, 200);
  assert.deepEqual([readFileSync(run, 'utf8'), readFileSync(record, 'utf8')], saved);
  const model = await modelOf(s.url);
  assert.equal(model.features.find((f) => f.n === 312).lockedProvider, 'claude');
});
