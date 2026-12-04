// The `health-fix` action of `POST /action`: the server runs only the fix that the registry gave, by check id.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { runChecks } from '../health/index.mjs';
import { toArgv } from './webui-actions.mjs';
import { startServer } from './webui-server.mjs';

const COMMAND = 'gh auth refresh -s project';
const SKILL = '/domain-modeling';

const check = (id, status, extra = {}) => ({
  id,
  group: 'tracker',
  title: `Check ${id}`,
  blocking: false,
  status,
  detail: `detail of ${id}`,
  ...extra,
});

/** What the registry gave; a folder that is no checkout reads it from `webui-data.json`. */
const HEALTH = {
  checks: [
    check('token-scope', 'fail', { blocking: true, fix: { command: COMMAND } }),
    check('glossary-doc', 'warn', { fix: { skill: SKILL } }),
    check('all-good', 'pass'),
    check('no-remedy', 'warn'),
  ],
  score: 38,
  blocking: 1,
};

/** A child process that ends well, with no output. */
function fakeChild() {
  // A child process is an EventEmitter.
  // oxlint-disable-next-line unicorn/prefer-event-target
  const child = Object.assign(new EventEmitter(), {
    pid: 999_999,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    unref: () => null,
    kill: () => true,
  });
  setImmediate(() => {
    child.emit('spawn');
    child.stdout.end();
    child.stderr.end();
    child.exitCode = 0;
    child.emit('exit', 0);
    child.emit('close', 0);
  });
  return child;
}

/** The model of a Server-Sent Events block; null for a named event. */
const modelOf = (block) => (block.startsWith('data: ') ? JSON.parse(block.slice('data: '.length)) : null);

/** The first model of the event stream that has the health result. */
async function healthModel(url) {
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
      const found = blocks.map((block) => modelOf(block)).find((model) => model?.health);
      if (found) {
        return found;
      }
    }
    throw new Error('the event stream ended with no health result');
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** No process runs in these tests, so there is none to end. */
const noKill = () => assert.fail('a test ends a process');

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-health-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return root;
}

/**
 * A server with the recorded health result. `ran` holds the text of each program that the server started,
 * through `exec` or `spawn`.
 */
async function healthServer(t, { root = tempRoot(t), health = HEALTH } = {}) {
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ health }));
  const ran = [];
  const exec = async (argv) => {
    await sleep(0);
    ran.push(argv.join(' '));
    return { code: 0, out: '' };
  };
  const spawn = (command, args, options) => {
    ran.push([command, ...(Array.isArray(args) ? args : [])].join(' '));
    assert.ok(options !== null);
    return fakeChild();
  };
  const server = await startServer({ root, port: 0, exec, spawn, kill: noKill, home: root });
  t.after(() => server.close());
  const url = server.url.replace(/\/$/u, '');
  const model = await healthModel(url);
  const post = async (body, headers = {}) => {
    const response = await fetch(`${url}/action`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: response.status, text: await response.text() };
  };
  return { model, post, ran, url };
}

/** Waits for the first program that the server starts. */
async function firstRun(ran) {
  const end = Date.now() + 5000;
  while (ran.length === 0) {
    assert.ok(Date.now() < end, 'the fix did not run within 5 s');
    await sleep(20);
  }
  await sleep(100);
  return ran.join('\n');
}

const accepted = (status) => status >= 200 && status < 300;
const rejected = (status) => status >= 400 && status < 500;
const fix = (id) => ({ action: 'health-fix', id });

void test('toArgv refuses a health fix of an unknown id with an ActionError', () => {
  for (const id of ['no-such-check', '', undefined, '__proto__']) {
    assert.throws(
      () => toArgv({ key: null, action: 'health-fix', id }, null, {}),
      (error) => error.constructor.name === 'ActionError' && error.message.length > 0,
      String(id),
    );
  }
});

void test('the page gets the score and the exact fix of each check', { timeout: 30e3 }, async (t) => {
  const { model } = await healthServer(t);
  assert.equal(model.health.score, HEALTH.score);
  assert.equal(model.health.blocking, 1);
  assert.deepEqual(
    model.health.checks.map((c) => c.fix),
    HEALTH.checks.map((c) => c.fix),
  );
});

void test('health-fix runs the command that the registry gave for the check', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await healthServer(t);
  const { status, text } = await post(fix('token-scope'));
  assert.ok(accepted(status), `status ${status}: ${text}`);
  const started = await firstRun(ran);
  assert.ok(started.includes(COMMAND) || started.includes('token-scope'), `started: ${started}`);
  assert.ok(!started.includes(SKILL), `started the fix of another check: ${started}`);
});

void test('health-fix runs the skill that the registry gave for the check', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await healthServer(t);
  const { status, text } = await post(fix('glossary-doc'));
  assert.ok(accepted(status), `status ${status}: ${text}`);
  const started = await firstRun(ran);
  assert.ok(started.includes(SKILL) || started.includes('glossary-doc'), `started: ${started}`);
  assert.ok(!started.includes(COMMAND), `started the fix of another check: ${started}`);
});

void test(
  'health-fix refuses an unknown id, and a check with no fix, and runs nothing',
  { timeout: 30e3 },
  async (t) => {
    const { post, ran } = await healthServer(t);
    const ids = ['no-such-check', '', undefined, null, 7, ['token-scope'], '__proto__', 'constructor', COMMAND];
    for (const id of [...ids, 'all-good', 'no-remedy']) {
      const { status, text } = await post(fix(id));
      assert.ok(rejected(status), `${JSON.stringify(id)}: status ${status}`);
      assert.ok(JSON.parse(text).error, `${JSON.stringify(id)}: no message`);
    }
    await sleep(200);
    assert.deepEqual(ran, []);
  },
);

void test('health-fix never runs a command that the request gives', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await healthServer(t);
  const evil = 'evil-marker';
  const given = {
    command: evil,
    skill: `/${evil}`,
    fix: { command: evil },
    args: { command: evil },
  };
  const unknown = await post({ ...fix('no-such-check'), ...given });
  assert.ok(rejected(unknown.status), `status ${unknown.status}`);
  const noRemedy = await post({ ...fix('no-remedy'), ...given });
  assert.ok(rejected(noRemedy.status), `status ${noRemedy.status}`);
  await sleep(100);
  assert.deepEqual(ran, []);
  // With a real id the request is refused, or the fix of the registry runs.
  const real = await post({ ...fix('token-scope'), ...given });
  if (accepted(real.status)) {
    await firstRun(ran);
  }
  await sleep(100);
  assert.ok(!ran.join('\n').includes(evil), `started: ${ran.join('\n')}`);
});

void test('health-fix refuses a request of another origin', { timeout: 30e3 }, async (t) => {
  const { post, ran } = await healthServer(t);
  const { status } = await post(fix('token-scope'), { origin: 'http://evil.example' });
  assert.ok(rejected(status), `status ${status}`);
  await sleep(200);
  assert.deepEqual(ran, []);
});

/** The result of a real run on a disk with `gb` GB free, with every check taken out: only the warnings are left. */
function diskHealth(root, gb) {
  const statfs = () => ({ bsize: 4096, bavail: Math.round((gb * 1024 ** 3) / 4096) });
  const result = runChecks({ root, exec: () => '', statfs });
  return { ...result, checks: [], score: 100, blocking: 0 };
}

const start = (extra) => ({ action: 'start', parent: 315, model: 'opus', ...extra });

void test(
  'a disk under 2 GB shows in the warnings and refuses Start unless overridden',
  { timeout: 30e3 },
  async (t) => {
    const root = tempRoot(t);
    const { model, post, ran } = await healthServer(t, { root, health: diskHealth(root, 1) });
    assert.ok(
      model.warnings.some((w) => /disk/iu.test(`${w.id} ${w.text}`)),
      JSON.stringify(model.warnings),
    );
    const refused = await post(start());
    assert.ok(rejected(refused.status), `status ${refused.status}: ${refused.text}`);
    assert.match(refused.text, /disk/iu);
    await sleep(100);
    assert.deepEqual(ran, []);
    const forced = await post(start({ override: true }));
    assert.ok(accepted(forced.status), `status ${forced.status}: ${forced.text}`);
  },
);

void test('a disk with room does not refuse Start', { timeout: 30e3 }, async (t) => {
  const root = tempRoot(t);
  const { post } = await healthServer(t, { root, health: diskHealth(root, 100) });
  const { status, text } = await post(start());
  assert.ok(accepted(status), `status ${status}: ${text}`);
});

/** What Open on the Swarm pipeline check shows for the repo `root`. */
async function openPipeline(t, root) {
  const health = runChecks({ root, exec: () => '', only: 'pipeline-file' });
  const { url } = await healthServer(t, { root, health });
  const response = await fetch(`${url}/health-file?id=pipeline-file`, {
    signal: AbortSignal.timeout(10e3),
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.text;
}

void test('Open on the pipeline check lists the steps of the default pipeline', { timeout: 30e3 }, async (t) => {
  const text = await openPipeline(t, tempRoot(t));
  for (const step of ['build', 'merge', 'gates', 'review', 'land']) {
    assert.match(text, new RegExp(step, 'u'));
  }
});

void test('Open on the pipeline check lists the steps of the pipeline file', { timeout: 30e3 }, async (t) => {
  const root = tempRoot(t);
  const put = (file, body) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), body);
  };
  for (const name of ['swarm-coder', 'swarm-merger']) {
    put(`.claude/agents/${name}.md`, `# ${name}\n`);
  }
  const stages = [
    {
      id: 'craft-step',
      kind: 'work',
      agents: [{ role: 'coder', agent: 'swarm-coder', owns: 'source' }],
    },
    {
      id: 'join-step',
      kind: 'merge',
      order: ['base', 'coder'],
      conflict: 'owner',
      resolver: 'swarm-merger',
    },
    { id: 'ship-step', kind: 'land' },
  ];
  const back = { to: 'craft-step', who: 'roles-in-findings' };
  put('docs/agents/pipeline.json', JSON.stringify({ version: 1, stages, back }));
  const text = await openPipeline(t, root);
  for (const { id } of stages) {
    assert.match(text, new RegExp(id, 'u'));
  }
});
