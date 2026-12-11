// The `search-reachable` probe (#138): the agent of each Provider calls the code search tool once.
// Driven through `scheduleChecks` with a fake exec and the stand-in Provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { STAND_IN_ID, registerStandInProvider } from '../../fixtures/stand-in-provider.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';
import { scheduleChecks } from '../registry/schedule.mjs';

const ID = 'search-reachable';
const SHA_1 = '1'.repeat(40);
const SHA_2 = '2'.repeat(40);
const TOOL = 'mcp__cocoindex-code__search';
const ERROR = 'daemon socket refused the connection';
const CONFIG = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {} };
const COCOINDEX = { mcpServers: { 'cocoindex-code': { command: 'ccc', args: ['mcp'] } } };
const OTHER = { mcpServers: { notes: { command: 'notes', args: ['mcp'] } } };

/**
 * The CLI of the stand-in: counts its runs and prints a stream-json run of the scenario in `scenario.txt`:
 * `hit`, `unlisted` (no search tool), `error` (the call fails) or `nocall` (it claims a hit with no call).
 */
const FAKE_CLI = `
const { appendFileSync, readFileSync } = require('node:fs');
const [scenarioFile, runsFile] = process.argv.slice(2);
const TOOL = ${JSON.stringify(TOOL)};
const ERROR = ${JSON.stringify(ERROR)};
function emit() {
  appendFileSync(runsFile, 'run\\n');
  const scenario = readFileSync(scenarioFile, 'utf8').trim();
  const listed = scenario !== 'unlisted';
  const usage = { input_tokens: 10, output_tokens: 5 };
  const line = (event) => console.log(JSON.stringify(event));
  line({ type: 'system', subtype: 'init', model: 'standin-tiny', tools: listed ? ['Read', TOOL] : ['Read'],
    mcp_servers: listed ? [{ name: 'cocoindex-code', status: 'connected' }] : [] });
  if (scenario === 'hit' || scenario === 'error') {
    const failed = scenario === 'error';
    line({ type: 'assistant', message: { id: 'm1', role: 'assistant', usage,
      content: [{ type: 'tool_use', id: 't1', name: TOOL, input: { query: 'health checks' } }] } });
    line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1',
      is_error: failed, content: failed ? ERROR : 'src/health.mjs:1 health checks' }] } });
  }
  const claimsHit = scenario === 'hit' || scenario === 'nocall';
  const detail = { hit: 'hit in src/health.mjs', nocall: 'hit in src/health.mjs',
    unlisted: 'I have no code search tool', error: ERROR }[scenario];
  const answer = { status: claimsHit ? 'pass' : 'fail', detail, findings: [], hit: claimsHit, hits: claimsHit ? 1 : 0,
    listed, error: scenario === 'error' ? ERROR : '' };
  line({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(answer),
    structured_output: answer, total_cost_usd: 0.001, duration_ms: 5, usage });
}
process.stdin.on('data', () => {});
process.stdin.on('end', emit);
`;

/** An empty home and PATH, so no agent CLI of the test machine joins the Providers or runs. */
function bareMachine(t) {
  const empty = mkdtempSync(path.join(tmpdir(), 'search-reach-home-'));
  const names = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'PATH', 'Path', 'CLAUDE_BIN', 'AGY_BIN'];
  const before = names.map((name) => [name, process.env[name]]);
  for (const name of names) {
    Reflect.deleteProperty(process.env, name);
  }
  for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'PATH']) {
    process.env[name] = empty;
  }
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    rmSync(empty, { recursive: true, force: true });
  });
}

/** The runs of the fake CLI that have not ended: a test's cleanup waits for them, else Windows cannot remove its dir. */
const live = new Set();

/** Run the fake CLI; the answer reads as the output text and as a `{ code, out, err }` of a process. */
function runCli(command, args, options) {
  const { promise, resolve, reject } = Promise.withResolvers();
  live.add(promise);
  void promise.catch(() => {}).finally(() => live.delete(promise));
  const child = spawn(command, args, { cwd: options.cwd, windowsHide: true });
  let out = '';
  child.stdout.on('data', (data) => {
    out += data;
  });
  child.on('error', reject);
  child.on('close', (code) => {
    resolve(Object.assign(Object(out), { code, out, err: '', timedOut: false }));
  });
  child.stdin.end(options.input ?? '');
  return promise;
}

/** A repo, the stand-in Provider and the fake world of `exec`. */
function setup(t, scenario, mcp = COCOINDEX) {
  bareMachine(t);
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'search-reach-')));
  // A CLI that still runs holds `root` as its cwd, and Windows then refuses the removal with EBUSY.
  t.after(async () => {
    await Promise.allSettled(live);
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const cli = path.join(root, 'fake-cli.cjs');
  const scenarioFile = path.join(root, 'scenario.txt');
  const runsFile = path.join(root, 'runs.txt');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { ...CONFIG, swarm: { provider: STAND_IN_ID, standinBin: process.execPath } };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  writeFileSync(path.join(root, '.mcp.json'), JSON.stringify(mcp));
  writeFileSync(cli, FAKE_CLI);
  writeFileSync(scenarioFile, scenario);
  writeFileSync(runsFile, '');

  const contexts = [];
  registerStandInProvider({
    models: ['standin-tiny', 'standin-big'],
    findBin: () => process.execPath,
    workerArgs: (ctx = {}) => {
      contexts.push(ctx);
      return [cli, scenarioFile, runsFile];
    },
    costOf: () => ({ usd: 0.001, estimate: false }),
  });

  const world = { head: SHA_1, time: Date.parse('2026-11-20T12:00:00Z') };
  const exec = (command, args = [], options = {}) => {
    if (Array.isArray(args) && args[0] === cli) {
      return runCli(command, args, options);
    }
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    if (/^git\b.*\b(?:rev-parse|show-ref|ls-remote)\b/u.test(line)) {
      return /--git|--show|--abbrev/u.test(line) ? '' : `${world.head}\n`;
    }
    return '';
  };
  const schedule = () => scheduleChecks({ root, exec, now: () => world.time, lock: async (_name, run) => run() });
  return {
    root,
    world,
    contexts,
    schedule,
    runs: () => readFileSync(runsFile, 'utf8').split('\n').filter(Boolean).length,
  };
}

/** The `search-reachable` rows of the stand-in: the Provider is in `provider` or in the id. */
const rows = (schedule) =>
  schedule
    .result()
    .checks.filter((c) => c.id.split('@')[0] === ID && (c.provider ?? c.id.split('@')[1]) === STAND_IN_ID);

function row(schedule) {
  const found = rows(schedule);
  const all = schedule.result().checks.map((c) => `${c.id}=${c.status}`);
  assert.equal(found.length, 1, `want one ${ID} row for ${STAND_IN_ID}: ${all.join(', ')}`);
  return found[0];
}

const settled = (schedule) => rows(schedule).some((c) => c.status === 'pass' || c.status === 'fail');
/** A new run keeps the last status, so only the detail tells that it still works. */
const running = (schedule) => rows(schedule).some((c) => c.detail.startsWith('running at'));

/** Wait for `done`, for at most about a minute: a loaded machine starts the agent late. */
async function until(done) {
  for await (const _ of loopWhile((i) => i < 1200 && !done())) {
    await sleep(50);
  }
}

/** Tick and wait until the probe has its verdict; `tick` itself does not wait for it. */
async function verdict(schedule) {
  void schedule.tick();
  await until(() => settled(schedule) && !running(schedule));
  return row(schedule);
}

/** A later tick, with the fast checks due again, and the time for a run that should not start. */
async function again(env, schedule) {
  env.world.time += 6 * 60e3;
  void schedule.tick();
  await sleep(1000);
}

void test('a run that calls the search tool and gets a hit passes', async (t) => {
  const env = setup(t, 'hit');
  const check = await verdict(env.schedule());
  assert.equal(check.status, 'pass', check.detail);
  assert.equal(check.group, 'search');
  assert.equal(env.runs(), 1);
});

void test('the probe runs with the repo MCP config', async (t) => {
  const env = setup(t, 'hit');
  await verdict(env.schedule());
  const [ctx] = env.contexts;
  assert.ok(ctx?.mcpConfig, 'the run names no MCP config');
  assert.equal(path.resolve(env.root, ctx.mcpConfig), path.join(env.root, '.mcp.json'));
});

void test('a run where the search tool is missing fails with "tool not listed"', async (t) => {
  const env = setup(t, 'unlisted');
  const check = await verdict(env.schedule());
  assert.equal(check.status, 'fail', check.detail);
  assert.match(check.detail, /tool not listed/u);
});

void test('a run whose search call errors fails with the error', async (t) => {
  const env = setup(t, 'error');
  const check = await verdict(env.schedule());
  assert.equal(check.status, 'fail', check.detail);
  assert.ok(check.detail.includes(ERROR), check.detail);
});

void test('a claimed hit with no search call in the stream does not pass', async (t) => {
  const env = setup(t, 'nocall');
  const check = await verdict(env.schedule());
  assert.equal(check.status, 'fail', check.detail);
});

void test('with no cocoindex server the check is skipped and no agent runs', async (t) => {
  const env = setup(t, 'hit', OTHER);
  const schedule = env.schedule();
  void schedule.tick();
  await again(env, schedule);
  const check = row(schedule);
  assert.equal(check.status, 'skip', check.detail);
  assert.equal(env.runs(), 0);
});

void test('a second tick on the same HEAD does not run again; a new HEAD of main does', async (t) => {
  const env = setup(t, 'hit');
  const schedule = env.schedule();
  await verdict(schedule);
  await again(env, schedule);
  assert.equal(env.runs(), 1);
  assert.equal(row(schedule).status, 'pass');

  env.world.head = SHA_2;
  await again(env, schedule);
  // The probe must also end here: it holds the temp repo that the teardown removes.
  await until(() => env.runs() === 2 && !running(schedule));
  assert.equal(env.runs(), 2);
  assert.ok(!running(schedule), 'the second probe did not end');
});

void test('the verdict is cached by HEAD and MCP config: a restart does not run again', async (t) => {
  const env = setup(t, 'hit');
  await verdict(env.schedule());

  const restarted = env.schedule();
  const kept = await verdict(restarted);
  await again(env, restarted);
  assert.equal(kept.status, 'pass', kept.detail);
  assert.equal(env.runs(), 1, 'the same HEAD and config ran again');

  const servers = { ...COCOINDEX.mcpServers, ...OTHER.mcpServers };
  writeFileSync(path.join(env.root, '.mcp.json'), JSON.stringify({ mcpServers: servers }));
  const changed = env.schedule();
  await verdict(changed);
  assert.equal(env.runs(), 2, 'a changed MCP config did not run');
});
