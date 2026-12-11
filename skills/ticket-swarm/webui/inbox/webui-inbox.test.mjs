import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn as spawnProcess } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ask } from '../../runner/commands/ask.mjs';
import { writeAnswer } from '../../runner/pause/decisions.mjs';
import { onProof } from '../../runner/demo/demo-gaps.mjs';
import { proofDir, writeProof } from '../../runner/demo/proof.mjs';
import { answerJob } from '../server/webui-answer.mjs';
import { toArgv } from '../server/webui-actions.mjs';
import { swarmExec } from '../server/webui-control.mjs';
import { inboxModel } from './webui-inbox.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { startServer } from '../server/webui-server.mjs';
import { alarm } from '../v2/shell/alarm.mjs';
import { REASONS } from '../../runner/worktrees/stale.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/inbox', import.meta.url));
const WEBUI = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const PID = 4242;
const KINDS = new Set(['permission', 'question', 'stop', 'died', 'pr', 'cleanup']);

/**
 * Removes `root`. A git command of the server may still hold it on Windows: the async `rm` retries, `rmSync` does not.
 */
const remove = (root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** A private copy of the inbox fixture. `t` removes it at the end of the test. */
function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'inbox-'));
  t.after(() => remove(root));
  cpSync(FIXTURE, root, { recursive: true });
  return { root };
}

/** A private copy of the webui fixture (one live run, one old run). `t` removes it at the end of the test. */
function webuiFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'inbox-webui-'));
  t.after(() => remove(root));
  cpSync(WEBUI, root, { recursive: true });
  return { root };
}

const pidAlive = (pid) => pid === PID;
const deadPid = () => false;
const view = (root, opts = {}) => snapshot(root, NOW, { pidAlive, ...opts });
const stale = (over = {}) => ({
  path: '.claude/worktrees/t201-coder',
  branch: 'ticket/201-coder',
  ticket: 201,
  reason: REASONS.closed,
  keep: false,
  ...over,
});
const ms = (v) => new Date(v).getTime();

/** An empty swarm root. `t` removes it at the end of the test. */
function emptyRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'inbox-ask-'));
  t.after(() => remove(root));
  return { root };
}

/** The id of the one open request file in `<dir>/ask/`, once the writer has made it. */
async function requestId(dir) {
  for await (const _ of loopWhile((k) => k < 200)) {
    const askDir = path.join(dir, 'ask');
    const files = existsSync(askDir) ? readdirSync(askDir).filter((f) => /^ask-.*\.json$/u.test(f)) : [];
    if (files.length > 0) {
      return files[0].replace(/\.json$/u, '');
    }
    await sleep(20);
  }
  throw new Error('the ask wrote no request file');
}

/** Fails the test when `fn` refuses; `what` names the answer for the message. */
function accepted(fn, what) {
  try {
    fn();
  } catch (error) {
    assert.fail(`${what} is refused: ${error.message}`);
  }
}

void test('inbox is empty when nothing waits for the owner', (t) => {
  const { root } = fixture(t);
  assert.deepEqual(inboxModel({ runs: [], features: [], stale: [], now: NOW }), []);
  // The inbox fixture holds items; an empty root has nothing that waits.
  const empty = mkdtempSync(path.join(tmpdir(), 'inbox-empty-'));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  assert.deepEqual(view(empty).inbox, []);
  assert.ok(view(root).inbox.length > 0);
});

void test('every item has the fields of the seam and a kind of the table', (t) => {
  const { root } = webuiFixture(t);
  const { inbox } = view(root, { pidAlive: deadPid, stale: [stale()] });
  assert.ok(inbox.length > 0);
  for (const item of inbox) {
    assert.ok(KINDS.has(item.kind), `unknown kind ${item.kind}`);
    for (const field of ['id', 'key', 'ticket', 'title', 'reason', 'detail', 'at', 'deadline', 'answers']) {
      assert.ok(Object.hasOwn(item, field), `${item.kind} item lacks ${field}`);
    }
    assert.ok(Array.isArray(item.answers));
  }
});

void test('a dead runner makes a died item for its run', (t) => {
  const { root } = webuiFixture(t);
  const died = view(root, { pidAlive: deadPid }).inbox.filter((i) => i.kind === 'died');
  assert.equal(died.length, 1);
  assert.equal(died[0].key, 'p200');
  assert.ok(
    died[0].answers.some((a) => /restart/iu.test(a.label)),
    'died item has no "Restart runner" answer',
  );
});

/**
 * True when the command `argv` starts the runner of run `key`: its rerun command (`run`, `ticket` or
 * `catchup` of `swarm.mjs`), a `restart` of that key, or for the run of a parent its orchestrator.
 */
function startsRunner(argv, key) {
  const words = argv.map(String);
  const script = words.findIndex((w) => w.endsWith('swarm.mjs'));
  const [name, target] = words.slice(script + 1);
  if (name === 'restart') {
    return target === key;
  }
  const only = /^t(?<list>\d+(?:-\d+)*)$/u.exec(key)?.groups.list;
  if (only) {
    return name === 'ticket' && target === only.replaceAll('-', ',');
  }
  const { n, catchup } = /^p(?<n>\d+)(?<catchup>-catchup)?$/u.exec(key).groups;
  if (catchup) {
    return name === 'catchup' && target === n;
  }
  return (name === 'run' && target === n) || words.some((w) => w.startsWith(`/orchestrate-parent ${n} --provider `));
}

/** A root whose one run `key` has a log that started and did not finish. */
function diedRoot(t, key, first) {
  const { root } = emptyRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const ticket = { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [] };
  const tickets = key.endsWith('-catchup') ? {} : { 203: ticket, 204: ticket };
  writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ key, base: 'parent/200', tickets }));
  writeFileSync(path.join(dir, `${key}.log`), `${first}\n`);
  writeFileSync(path.join(dir, `${key}.alive`), JSON.stringify({ pid: PID, t: '2026-11-20T10:00:00.000Z' }));
  return { root };
}

for (const [name, key, make] of [
  ['a parent run', 'p200', webuiFixture],
  ['a ticket run', 't203-204', (t) => diedRoot(t, 't203-204', '09:00 START tickets #203 #204 base parent/200 slots 2')],
  [
    'a catch-up run',
    'p200-catchup',
    (t) => diedRoot(t, 'p200-catchup', '09:00 #200 catch-up: merge main into parent/200'),
  ],
]) {
  void test(`"Restart runner" of ${name} starts its runner again`, { timeout: 30e3 }, async (t) => {
    const { root } = make(t);
    const item = view(root, { pidAlive: deadPid }).inbox.find((i) => i.kind === 'died' && i.key === key);
    assert.ok(item, `no died item of ${key}`);
    const restart = item.answers.find((a) => /restart/iu.test(a.label));
    assert.ok(restart?.action, 'the died item has no "Restart runner" action');
    assert.notEqual(restart.action.action, 'resume', '`resume` only removes pause files: the runner stays dead');
    const { calls, spawned, post } = await actionServer(t, root);
    // The start of an orchestrator names its parent and goes to `/orch`; any other action goes to `/action`.
    const status = await post(restart.action, restart.action.parent === undefined ? '/action' : '/orch');
    assert.ok(status >= 200 && status < 300, `${JSON.stringify(restart.action)}: status ${status}`);
    for await (const _ of loopWhile((k) => k < 250 && calls.length + spawned.length === 0)) {
      await sleep(20);
    }
    const started = [...calls, ...spawned];
    assert.ok(
      started.some((argv) => startsRunner(argv, key)),
      `nothing starts the runner of ${key}: ${JSON.stringify(started)}`,
    );
    assert.ok(!started.some((argv) => argv.includes('resume')), '"Restart runner" runs `resume`');
  });
}

/** The inbox item of the stop of ticket `n` in run p200; undefined with none. */
const stopOf = (root, n) => view(root).inbox.find((i) => i.kind === 'stop' && i.key === 'p200' && i.ticket === n);

const isHold = (answer) => /^hold$/iu.test(answer.label);

/** Removes the NEED and STOP lines of the stopped tickets from the log: only the state tells of those stops. */
function dropStopLines(root) {
  const log = path.join(root, '.claude', 'swarm', 'p200.log');
  const kept = readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => !/#20[2347] (?:STOP|NEED) /u.test(line));
  writeFileSync(log, kept.join('\n'));
}

// Ticket 203 is blocked, 204 is exhausted and 207 is critical.
for (const [name, prepare] of [
  ['with its log line', () => null],
  ['known from the state only', dropStopLines],
]) {
  void test(`every stop ${name} has the answers of SPEC 5.4`, (t) => {
    const { root } = webuiFixture(t);
    prepare(root);
    for (const n of [203, 204, 207]) {
      const item = stopOf(root, n);
      assert.ok(item, `no stop item of ticket ${n}`);
      const labels = item.answers.map((a) => a.label);
      for (const wanted of [/^retry$/iu, /retry on opus/iu, /split/iu, /^hold$/iu]) {
        assert.ok(
          labels.some((l) => wanted.test(l)),
          `ticket ${n} lacks the answer ${wanted}: ${labels.join(', ')}`,
        );
      }
      assert.equal(new Set(labels).size, labels.length, `ticket ${n} has an answer twice: ${labels.join(', ')}`);
    }
  });

  void test(`the server accepts the Hold of each stop ${name}: it leaves the inbox`, { timeout: 60e3 }, async (t) => {
    const { root } = webuiFixture(t);
    prepare(root);
    // The real command runs, so a Hold that is a `swarm.mjs` command takes effect.
    const { calls, post } = await actionServer(t, root, swarmExec(root));
    for await (const n of [203, 204, 207]) {
      const hold = stopOf(root, n)?.answers.find((a) => isHold(a));
      assert.ok(hold?.action, `the stop of ticket ${n} has no Hold action`);
      const status = await post(hold.action);
      assert.ok(status >= 200 && status < 300, `Hold of ticket ${n}: status ${status}`);
      for await (const _ of loopWhile((k) => k < 250 && stopOf(root, n))) {
        await sleep(20);
      }
      assert.equal(stopOf(root, n), undefined, `ticket ${n} is still in the inbox after Hold`);
    }
    assert.ok(!calls.some((argv) => argv.includes('retry') || argv.includes('debug')), 'Hold starts work');
  });
}

void test('all stale worktrees and merged branches make one cleanup item that lists them', (t) => {
  const { root } = fixture(t);
  const items = [
    stale({ path: '.claude/worktrees/t201-coder', branch: 'ticket/201-coder', ticket: 201 }),
    stale({ path: '.claude/worktrees/t202-tester', branch: 'ticket/202-tester', ticket: 202, reason: REASONS.inBase }),
    stale({ path: null, branch: 'ticket/203', ticket: 203, reason: REASONS.inBase }),
  ];
  const cleanup = inboxModel({ runs: [], features: [], stale: items, now: NOW }).filter((i) => i.kind === 'cleanup');
  assert.equal(cleanup.length, 1);
  const text = JSON.stringify(cleanup[0]);
  for (const name of ['t201-coder', 't202-tester', 'ticket/203']) {
    assert.ok(text.includes(name), `cleanup item does not list ${name}`);
  }
  assert.ok(cleanup[0].answers.length > 0);
  assert.equal(view(root, { stale: items }).inbox.filter((i) => i.kind === 'cleanup').length, 1);
});

void test('no stale worktree or branch means no cleanup item', (t) => {
  const { root } = fixture(t);
  assert.equal(
    inboxModel({ runs: [], features: [], stale: [], now: NOW }).filter((i) => i.kind === 'cleanup').length,
    0,
  );
  assert.equal(view(root, { stale: [] }).inbox.filter((i) => i.kind === 'cleanup').length, 0);
});

void test('items are newest first', (t) => {
  const { root } = webuiFixture(t);
  const { inbox } = view(root, { pidAlive: deadPid, stale: [stale()] });
  const stamped = inbox.filter((i) => i.at !== null && i.at !== undefined);
  for (let k = 1; k < stamped.length; k++) {
    assert.ok(
      ms(stamped[k - 1].at) >= ms(stamped[k].at),
      `${stamped[k - 1].kind} (${stamped[k - 1].at}) is older than ${stamped[k].kind} (${stamped[k].at})`,
    );
  }
});

void test('an item with a default answer has the time it applies', (t) => {
  const { root } = fixture(t);
  const { inbox } = view(root);
  // The ask p500 / 504 has a default and a timeout: it applies at its asking time plus the timeout.
  const asked = inbox.find((i) => i.kind === 'question' && i.key === 'p500' && i.ticket === 504);
  assert.ok(asked, 'the ask with a default is not in the inbox');
  assert.ok(asked.deadline !== null && asked.deadline !== undefined, 'the ask with a default has no deadline');
  assert.ok(ms(asked.deadline) > ms(NOW), 'the ask with a default has a deadline that is not after now');
  assert.equal(ms(asked.deadline), ms('2026-11-28T08:30:00.000Z') + 52_560_000 * 60e3);
  // An ask with no default has no deadline.
  const plain = inbox.find((i) => i.kind === 'question' && i.key === 'p600');
  assert.ok(plain, 'the ask with no default is not in the inbox');
  assert.equal(plain.deadline, null);
  for (const item of inbox) {
    if (item.deadline === null || item.deadline === undefined) {
      continue;
    }
    assert.ok(!Number.isNaN(ms(item.deadline)), `${item.kind} deadline is not a time`);
    assert.ok(ms(item.deadline) > ms(NOW), `${item.kind} deadline is not after now`);
  }
});

void test('an ask with a default has its deadline once it is asked', { timeout: 30e3 }, async (t) => {
  const { root } = emptyRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  const log = t.mock.method(console, 'log', () => null);
  const asked = ask({ root }, [
    '--key',
    'p300',
    '--question',
    'Which base branch?',
    '--option',
    'main',
    '--option',
    'next',
    '--default',
    'next',
    '--timeout',
    '30',
  ]);
  let id = null;
  try {
    id = await requestId(dir);
    const now = new Date();
    const item = snapshot(root, now, { pidAlive }).inbox.find((i) => i.id === id);
    assert.ok(item, 'the ask is not in the inbox');
    assert.ok(item.deadline !== null && item.deadline !== undefined, 'the ask with a default has no deadline');
    const left = ms(item.deadline) - now.getTime();
    assert.ok(left > 29 * 60e3 && left <= 30 * 60e3, `the deadline is ${left} ms after now, not 30 min`);
  } finally {
    // Answers the ask, and waits for it to end, so that its 30 min wait does not hold the test run.
    if (id !== null) {
      writeAnswer(dir, id, 'next');
      await asked;
    }
  }
  assert.deepEqual(log.mock.calls.at(-1).arguments, ['next']);
});

void test('every answer maps to an action the server accepts', (t) => {
  const { root } = webuiFixture(t);
  const inboxRoot = fixture(t).root;
  const items = [
    ...view(root, { pidAlive: deadPid, stale: [stale()] }).inbox.map((item) => ({ dir: root, item })),
    ...view(inboxRoot).inbox.map((item) => ({ dir: inboxRoot, item })),
  ];
  assert.ok(
    items.some(({ item }) => item.kind === 'stop' && item.answers.length > 1),
    'no critical stop to check',
  );
  for (const { dir, item } of items) {
    for (const answer of item.answers) {
      assert.ok(answer.letter && answer.label, `${item.kind} answer lacks letter or label`);
      assert.ok(answer.action, `${item.kind} answer "${answer.label}" has no action`);
      // A link opens a URL. The tests of "Restart runner" and of Hold send those answers to the server. Any
      // other answer is a `POST /action` body.
      if (answer.action.url || item.kind === 'died' || isHold(answer)) {
        continue;
      }
      assert.equal(typeof answer.action, 'object', `${item.kind} answer ${answer.label} has no action`);
      const what = `${item.kind} answer "${answer.label}"`;
      // A decision answer goes to the server's answer job, which refuses an answer that is not open.
      if (answer.action.action === 'answer') {
        accepted(() => answerJob(dir, answer.action), what);
        continue;
      }
      // The run holds the ticket of the item, as the server's run of a live run does.
      const run = { key: item.key, tickets: item.ticket === null ? [] : [item.ticket] };
      accepted(() => toArgv(answer.action, run, {}), what);
    }
  }
});

/** No process runs in these tests, so there is none to end. */
const noKill = () => {
  assert.fail('a test ends a process');
};

/**
 * A server on `root` with a fake `exec` and a fake process launcher: `calls` holds each argv of `exec`,
 * `spawned` each launched `[command, ...args]`. With `run`, `exec` records the argv and then runs it.
 */
async function actionServer(t, root, run = null) {
  const calls = [];
  const spawned = [];
  const exec = async (argv, onOut) => {
    await sleep(0);
    calls.push(argv);
    return run ? await run(argv, onOut) : { code: 0, out: '' };
  };
  const spawn = (command, args = []) => {
    spawned.push([command, ...args]);
    const child = { pid: PID, unref: () => null };
    // A launcher may wait for the `spawn` event of its child.
    child.on = (event, listener) => {
      if (event === 'spawn') {
        process.nextTick(listener);
      }
      return child;
    };
    child.once = child.on;
    return child;
  };
  const server = await startServer({ root, port: 0, exec, spawn, kill: noKill, home: root });
  t.after(() => server.close());
  const url = server.url.replace(/\/$/u, '');
  /** POST as the Web UI page does; gives the status. */
  const post = async (body, route = '/action') => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    await response.text();
    return response.status;
  };
  return { calls, spawned, post };
}

void test('with no run, the server runs the cleanup answer: gc with a null key', { timeout: 30e3 }, async (t) => {
  const { root } = emptyRoot(t);
  const [cleanup] = inboxModel({ runs: [], features: [], stale: [stale()], now: NOW });
  assert.equal(cleanup.kind, 'cleanup');
  const [{ action }] = cleanup.answers;
  assert.equal(action.key, null);
  assert.equal(action.action, 'gc');
  const { calls, post } = await actionServer(t, root);
  const status = await post(action);
  assert.ok(status >= 200 && status < 300, `gc with a null key: status ${status}`);
  for await (const _ of loopWhile((k) => k < 250 && calls.length === 0)) {
    await sleep(20);
  }
  assert.deepEqual(calls, [['gc']]);
  await sleep(100);
  const dir = path.join(root, '.claude', 'swarm');
  const files = existsSync(dir) ? readdirSync(dir) : [];
  assert.ok(!files.includes('null.actions.jsonl'), 'the action is logged as the run "null"');
});

void test('the server accepts a null key for gc only', { timeout: 30e3 }, async (t) => {
  const bare = emptyRoot(t).root;
  const withRun = webuiFixture(t).root;
  for await (const root of [bare, withRun]) {
    const { calls, post } = await actionServer(t, root);
    const bad = [
      { key: null, action: 'retry', args: { n: 203 } },
      { key: null, action: 'slots', args: { k: 2 } },
      { key: null, action: 'drain', args: {} },
      { key: null, action: 'pause', args: {} },
      { key: null, action: 'resume', args: {} },
      { key: null, action: 'resume', args: { all: true } },
      { key: null, action: 'catchup', args: {} },
      { key: null, action: 'debug', args: { n: 203, prompt: 'x' } },
      { key: null, action: 'answer', args: { id: 'x', label: 'y' } },
      { key: null, action: 'run', args: {} },
      { key: '../p200', action: 'gc', args: {} },
      { key: 'p999', action: 'gc', args: {} },
    ];
    for await (const body of bad) {
      const status = await post(body);
      assert.ok(status >= 400 && status < 500, `${JSON.stringify(body)}: status ${status}`);
    }
    await sleep(100);
    assert.deepEqual(calls, []);
  }
});

void test('a stopped ticket of the state with no log line has an inbox item', (t) => {
  const { root } = webuiFixture(t);
  const log = path.join(root, '.claude', 'swarm', 'p200.log');
  const kept = readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => !/#20[234] (?:STOP|NEED) /u.test(line));
  writeFileSync(log, kept.join('\n'));
  const { inbox } = view(root);
  const itemsOf = (n) => inbox.filter((i) => i.key === 'p200' && i.ticket === n);
  for (const [n, kind] of [
    [202, 'permission'],
    [203, 'stop'],
    [204, 'stop'],
  ]) {
    assert.equal(itemsOf(n).length, 1, `ticket ${n} has ${itemsOf(n).length} items, not 1`);
    const [item] = itemsOf(n);
    assert.equal(item.kind, kind);
    assert.ok(item.answers.length > 0, `ticket ${n} has no answer`);
    for (const answer of item.answers) {
      const { label, action } = answer;
      assert.ok(action, `ticket ${n} answer "${label}" has no action`);
      if (!action.url && action.action !== 'answer' && !isHold(answer)) {
        accepted(() => toArgv(action, { tickets: [n], live: true }, {}), `ticket ${n} answer "${label}"`);
      }
    }
  }
});

// #82: a question of the question tool of `ask-mcp.mjs` is a pop-up of the inbox, and its answer reaches the call.
const ASK_SERVER = fileURLToPath(new URL('../../mcp/ask-mcp.mjs', import.meta.url));

/** The ask MCP server of a chat on `root`, with a JSON-RPC `call` on its stdio; `stop` ends it. */
function askServer(root) {
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  const env = { ...process.env, SWARM_ASK_MODE: 'chat', CLAUDE_CODE_ENTRYPOINT: 'cli' };
  delete env.SWARM_ASK_KEY;
  delete env.SWARM_HEADLESS;
  const child = spawnProcess(process.execPath, [ASK_SERVER], { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => {
    child.on('close', resolve);
  });
  const stop = async () => {
    child.kill();
    await closed;
  };
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (text) => {
    const message = JSON.parse(text);
    waiting.get(message.id)?.(message);
  });
  let count = 0;
  const call = async (method, params) => {
    const id = ++count;
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    return answer;
  };
  return { call, stop };
}

void test('a question of the ask tool is a pop-up whose answer reaches the session', { timeout: 30e3 }, async (t) => {
  const { root } = emptyRoot(t);
  const { call, stop } = askServer(root);
  try {
    await askedAndAnswered(root, call);
  } finally {
    await stop();
  }
});

/** Asks through the question tool, finds the pop-up in the inbox, answers it, and checks the tool result. */
async function askedAndAnswered(root, call) {
  await call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 't', version: '1' },
  });
  const { result } = await call('tools/list', {});
  const tool = result.tools.find((one) => one.name !== 'approve');
  assert.ok(tool, 'the ask server offers no question tool');
  const args = { question: 'Ship on Friday? marker-82', text: 'Ship on Friday? marker-82' };
  Object.assign(args, { options: ['Yes', 'No'], default: 'No', recommended: 'No' });
  const reply = call('tools/call', { name: tool.name, arguments: args });

  let item = null;
  for await (const _ of loopWhile((k) => k < 200 && !item)) {
    item = snapshot(root, new Date(), { pidAlive }).inbox.find((i) => JSON.stringify(i).includes('marker-82'));
    if (!item) {
      await sleep(50);
    }
  }
  assert.ok(item, 'the question is not in the inbox');
  assert.equal(item.kind, 'question');
  const labels = item.answers.map((a) => a.label ?? a);
  assert.ok(labels.includes('Yes') && labels.includes('No'), `the answers are ${labels.join(', ')}`);

  const job = answerJob(root, { key: item.key, args: { id: item.id, label: 'Yes' } });
  assert.deepEqual(job.runs, []);
  job.done();
  const { result: answered } = await reply;
  assert.notEqual(answered.isError, true);
  assert.match(answered.content.map((c) => c.text).join('\n'), /Yes/u);
  assert.ok(
    !snapshot(root, new Date(), { pidAlive }).inbox.some((i) => i.id === item.id),
    'the answered question stays',
  );
}

// "Runner died" alerts only when the orchestrator cannot restart the runner.

const ORCH_PID = 5555;
const orchAlive = (pid) => pid === ORCH_PID;
const before = (sec) => new Date(NOW.getTime() - sec * 1000);
/** The local HH:MM stamp of a log line written `sec` seconds before NOW. */
const stampBefore = (sec) => before(sec).toTimeString().slice(0, 5);
const startLine = (sec) => `${stampBefore(sec)} START parent #200 base parent/200 slots 2`;

/**
 * A root whose run p200 has a stale heartbeat and no FINISHED line after its last START, `ago` seconds old.
 * `orch` is `live`, `dead` or null (no orchestrator record). `grace` sets `swarm.diedGraceSec`.
 */
function staleRoot(t, { ago, orch = null, grace, lines = [startLine(ago)] }) {
  const { root } = emptyRoot(t);
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(dir, 'orch'), { recursive: true });
  const ticket = { phase: 'running', failures: 0, rounds: 1, rows: [], findings: [] };
  const files = {
    'p200.json': JSON.stringify({ key: 'p200', base: 'parent/200', tickets: { 203: ticket } }),
    'p200.log': `${lines.join('\n')}\n`,
    'p200.alive': JSON.stringify({ pid: PID, t: before(Math.max(ago, 31)).toISOString() }),
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
    utimesSync(path.join(dir, name), before(ago), before(ago));
  }
  if (orch) {
    const stream = path.join(dir, 'orch', 'p200.jsonl');
    writeFileSync(stream, '');
    const pid = orch === 'live' ? ORCH_PID : 999;
    const record = { parent: 200, pid, sessionId: 's1', stream, startedAt: new Date().toISOString(), mode: 'orch' };
    writeFileSync(path.join(dir, 'orch', 'p200.json'), JSON.stringify(record));
  }
  if (grace !== undefined) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { diedGraceSec: grace } }));
  }
  return root;
}

const staleView = (root) => view(root, { pidAlive: orchAlive, key: 'p200' });

/** Asserts that the run, its alerts and the inbox all say `died`. */
function assertDied(root, died, { orchestrated = false } = {}) {
  const v = staleView(root);
  assert.equal(v.run.died, died, 'run.died');
  assert.equal(v.runs.find((r) => r.key === 'p200').died, died, 'runs[].died');
  assert.equal(v.run.alerts.filter((a) => a.kind === 'died').length, died ? 1 : 0, 'died alerts');
  // An orchestrator handles its runner's death, or shows its own Bring back item: never both.
  assert.equal(v.inbox.filter((i) => i.kind === 'died').length, died && !orchestrated ? 1 : 0, 'died inbox items');
}

for (const [name, options, died] of [
  ['a live orchestrator within the grace after START: no alert', { ago: 60, orch: 'live' }, false],
  ['a live orchestrator past the grace: alert', { ago: 600, orch: 'live' }, true],
  ['a dead orchestrator, even within the grace: alert', { ago: 60, orch: 'dead' }, true],
  ['a dead orchestrator past the grace: alert', { ago: 600, orch: 'dead' }, true],
  ['no orchestrator, within the grace after START: no alert', { ago: 60 }, false],
  ['no orchestrator, past the grace: alert', { ago: 600 }, true],
  ['a longer swarm.diedGraceSec keeps a live orchestrator quiet', { ago: 300, orch: 'live', grace: 900 }, false],
  ['a shorter swarm.diedGraceSec alerts sooner', { ago: 90, orch: 'live', grace: 30 }, true],
]) {
  void test(`runner died: ${name}`, (t) => {
    assertDied(staleRoot(t, options), died, { orchestrated: Boolean(options.orch) });
  });
}

for (const orch of ['live', null]) {
  void test(`runner died: a stop and restart is quiet (${orch ?? 'no'} orchestrator)`, (t) => {
    const stopped = [startLine(1800), `${stampBefore(10)} FINISHED: #203 critical`];
    assertDied(staleRoot(t, { ago: 10, orch, lines: stopped }), false);
    // The orchestrator restarted it: START is logged, the new heartbeat is not there yet.
    assertDied(staleRoot(t, { ago: 10, orch, lines: [...stopped, startLine(10)] }), false);
  });
}

/** Gives the inbox of `root` to the alarm of the page. */
const sound = (root) => alarm({ inbox: staleView(root).inbox, webui: { ready: true } });

void test('runner died: the alarm sounds only for a new alert id', (t) => {
  let tones = 0;
  const param = { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} };
  const node = () => ({ frequency: param, gain: param, connect: (to) => to, start: () => {}, stop: () => {} });
  const storage = { getItem: () => null, setItem: () => {} };
  const stubs = {
    sessionStorage: storage,
    localStorage: storage,
    document: { visibilityState: 'visible' },
    AudioContext: class {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume = async () => {};
      createGain = node;
      createOscillator = () => {
        tones += 1;
        return node();
      };
    },
  };
  const saved = Object.keys(stubs).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        delete globalThis[name];
      }
    }
  });
  for (const [name, value] of Object.entries(stubs)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  sound(emptyRoot(t).root);
  sound(staleRoot(t, { ago: 60, orch: 'live' }));
  assert.equal(tones, 0, 'a restart within the grace makes no sound');
  const dead = staleRoot(t, { ago: 600 });
  sound(dead);
  assert.equal(tones, 1, 'a new died item sounds once');
  sound(dead);
  assert.equal(tones, 1, 'the same alert id does not sound again');
});

void test('docs/SPEC.md says when "The runner died" applies', () => {
  const spec = readFileSync(new URL('../../../../docs/SPEC.md', import.meta.url), 'utf8');
  const row = spec.split(/\r?\n/u).find((line) => /^\|\s*The runner died\s*\|/u.test(line));
  assert.ok(row, 'no "The runner died" row');
  assert.match(row, /orchestrator/iu);
  assert.match(row, /grace|diedGraceSec/iu);
});

const REVIEW = 'https://github.com/owner/name/pull/5';

/** The board of parent 267: `children` default to one closed ticket, so its open PR is ready. */
const parentBoard = (children = [{ n: 268, title: 'Done work', state: 'CLOSED', status: 'Done' }]) => [
  { parent: { n: 267, title: 'Proofs', state: 'OPEN', pr: { n: 5, url: REVIEW, state: 'OPEN' } }, children },
];

const human = (over = {}) => ({
  n: 276,
  title: 'Look at it',
  state: 'OPEN',
  status: 'Ready',
  planned: 'Human',
  blockedBy: [],
  ...over,
});

function writeDemoProof(root, milestone, verdict = 'PASS') {
  writeProof(proofDir(root, 267, milestone, 1), {
    version: 1,
    parent: 267,
    milestone,
    attempt: 1,
    head: 'abc1234',
    base: 'def5678',
    startedAt: '2026-11-20T10:00:00.000Z',
    endedAt: '2026-11-20T10:05:00.000Z',
    verdict,
    ...(verdict === 'BLOCKED' && { reason: 'no browser' }),
    scenarios: [],
    gaps: [],
  });
}

/** The inbox of `root` with the board of parent 267; this process counts as alive. */
const proofInbox = (root, boards) =>
  view(root, { boards, pidAlive: (pid) => pid === PID || pid === process.pid }).inbox;

const prItemOf = (root) => proofInbox(root, parentBoard()).find((i) => i.kind === 'pr');

void test('the PR item answers "See proof" first, then "Review PR"', (t) => {
  const { root } = emptyRoot(t);
  const item = prItemOf(root);
  assert.ok(item, 'no pr item');
  assert.deepEqual(item.answers, [
    { letter: 'A', label: 'See proof', action: { proof: { parent: 267, milestone: 'pr' } } },
    { letter: 'B', label: 'Review PR', action: { url: REVIEW } },
  ]);
  assert.equal(item.demo, null);
});

for (const verdict of ['PASS', 'GAPS', 'BLOCKED']) {
  void test(`the PR item has the demo verdict ${verdict}`, (t) => {
    const { root } = emptyRoot(t);
    writeDemoProof(root, 'pr', verdict);
    assert.equal(prItemOf(root).demo, verdict);
  });
}

void test('the PR item has demo "running" while a demo runs', (t) => {
  const { root } = emptyRoot(t);
  writeDemoProof(root, 'pr');
  const dir = path.join(root, '.tmp-demo', 'p267-pr');
  mkdirSync(dir, { recursive: true });
  const marker = { pid: process.pid, parent: 267, milestone: 'pr', attempt: 2, head: 'abc1234' };
  writeFileSync(path.join(dir, 'demo.json'), JSON.stringify(marker));
  assert.equal(prItemOf(root).demo, 'running');
  writeFileSync(path.join(dir, 'demo.json'), JSON.stringify({ ...marker, endedAt: NOW.toISOString() }));
  assert.equal(prItemOf(root).demo, 'PASS');
});

void test('a ready Human ticket of a parent with a proof makes a "human" item with "See proof"', (t) => {
  const { root } = emptyRoot(t);
  writeDemoProof(root, 'human-276');
  const items = proofInbox(root, parentBoard([human()])).filter((i) => i.kind === 'human');
  assert.equal(items.length, 1);
  assert.equal(items[0].ticket, 276);
  const see = items[0].answers.find((a) => a.label === 'See proof');
  assert.deepEqual(see?.action, { proof: { parent: 267, milestone: 'human-276' } });
});

void test('no "human" item with no proof, an open blocker or a closed ticket', (t) => {
  const { root } = emptyRoot(t);
  const humans = (children) => proofInbox(root, parentBoard(children)).filter((i) => i.kind === 'human');
  assert.deepEqual(humans([human()]), []);
  writeDemoProof(root, 'human-276');
  const open = { n: 270, title: 'Open work', state: 'OPEN', status: 'Ready' };
  assert.deepEqual(humans([open, human({ status: 'Backlog', blockedBy: [270] })]), []);
  assert.deepEqual(humans([human({ state: 'CLOSED', status: 'Done' })]), []);
});

for (const [name, verdict, loops, labels] of [
  ['a BLOCKED demo', 'BLOCKED', [], ['Demonstrate now']],
  ['the loop cap', 'GAPS', [1, 2], ['Accept as is', 'One more loop', 'Hold']],
]) {
  void test(`${name} shows as a decision`, async (t) => {
    const { root } = emptyRoot(t);
    const proofs = path.join(root, '.claude', 'swarm', 'proofs', 'p267');
    mkdirSync(proofs, { recursive: true });
    writeFileSync(path.join(proofs, 'gaps.json'), JSON.stringify({ parent: 267, milestones: { pr: { loops } } }));
    const gap = { id: 'g1', story: 's', problem: 'p', evidence: 'e', size: 'small', planned: 'Sonnet' };
    const proof = { parent: 267, milestone: 'pr', attempt: 3, head: 'abc1234', verdict, reason: 'no browser' };
    await onProof({ ...proof, gaps: verdict === 'GAPS' ? [gap] : [] }, { cfg: { root }, tracker: {}, log: () => null });
    const items = snapshot(root, new Date(), { pidAlive }).inbox.filter((i) => i.kind === 'question');
    assert.equal(items.length, 1);
    assert.deepEqual(
      items[0].answers.map((a) => a.label),
      labels,
    );
  });
}
