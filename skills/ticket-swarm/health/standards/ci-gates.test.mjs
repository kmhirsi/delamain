// `repo-gates` reads the latest CI run of main (ticket #182) instead of running `swarm.checks`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { scheduleChecks } from '../registry/schedule.mjs';
import { gatesMode } from './ci-state.mjs';

const MINUTE = 60e3;
const SHA_1 = 'a1b2c3d4'.repeat(5);
const SHA_2 = 'e5f6a7b8'.repeat(5);
/** The HEAD of the local main, which is behind `origin/main`: CI is read for the latter. */
const SHA_LOCAL = '9'.repeat(40);
const GATES = ['gate-one --all', 'gate-two'];
const RUN_URL = 'https://github.com/acme/widget/actions/runs/4242';
const FAILED_JOB = 'check (windows-latest)';
/** A program that runs tests or gates, or makes the gates worktree. */
const TEST_PROCESS = /^(?:gate-one|gate-two|npm|npx)\b|^node\b.*\s--test\b|\bworktree add\b|\bcheckout --detach\b/u;

function repo(t, { swarm = {}, workflow = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-ci-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', swarm: { checks: GATES, ...swarm } };
  const files = { 'docs/agents/board.json': JSON.stringify(config), 'package.json': '{"name":"widget"}' };
  if (workflow) {
    files['.github/workflows/ci.yml'] = 'name: CI\non: [push]\n';
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

const only = (row, fields) => (fields ? Object.fromEntries(fields.split(',').map((f) => [f, row[f]])) : row);

/** The fake `gh`. Like the real one, `--json` gives only the fields that were asked. */
function gh(line, world) {
  if (!/\brun (?:list|view)\b|actions\/runs/u.test(line)) {
    return /\blist\b/u.test(line) ? '[]' : '{}';
  }
  if (world.ghError) {
    throw Object.assign(new Error(world.ghError), { code: 1, status: 1, stderr: world.ghError });
  }
  const fields = /--json[ =](?<f>[\w,]+)/u.exec(line)?.groups.f;
  const run = world.run && {
    databaseId: 4242,
    number: 77,
    url: RUN_URL,
    headSha: world.head,
    headBranch: 'main',
    workflowName: 'CI',
    name: 'CI',
    event: 'push',
    createdAt: '2026-11-20T10:00:00Z',
    updatedAt: '2026-11-20T10:01:00Z',
    ...world.run,
  };
  const jobs = ['check (ubuntu-latest)', FAILED_JOB, 'check (macos-latest)'].map((name, i) => {
    const conclusion = name === FAILED_JOB && run?.conclusion === 'failure' ? 'failure' : 'success';
    const url = `${RUN_URL}/job/${i + 1}`;
    return { name, conclusion, status: 'completed', url, html_url: url, databaseId: i + 1, steps: [] };
  });
  if (/\/jobs\b/u.test(line)) {
    return JSON.stringify({ total_count: jobs.length, jobs });
  }
  if (/\brun view\b/u.test(line)) {
    return JSON.stringify(only({ ...run, jobs }, fields));
  }
  if (/actions\/runs/u.test(line)) {
    const rows = run ? [{ ...run, id: 4242, head_sha: run.headSha, html_url: RUN_URL }] : [];
    return JSON.stringify({ total_count: rows.length, workflow_runs: rows });
  }
  const commit = /(?:--commit|\s-c)[ =](?<sha>[0-9a-f]+)/u.exec(line)?.groups.sha;
  const rows = run && (!commit || commit === run.headSha) ? [only(run, fields)] : [];
  return JSON.stringify(rows);
}

function git(line, world) {
  if (/\bsymbolic-ref\b/u.test(line)) {
    return 'origin/main\n';
  }
  if (/\bls-remote\b/u.test(line)) {
    return `${world.head}\trefs/heads/main\n`;
  }
  if (/\brev-parse\b|\bshow-ref\b|\blog\b.*%H/u.test(line)) {
    // In local mode the gates run for the local main, as before.
    const remote = line.includes('origin/') || world.local;
    return `${remote ? world.head : SHA_LOCAL}\n`;
  }
  return '';
}

/** `head` is the HEAD of `origin/main`, `run` the latest CI run on main (null for none). */
function fakeWorld(changes = {}) {
  const world = {
    head: SHA_1,
    run: { status: 'completed', conclusion: 'success' },
    time: Date.parse('2026-11-20T12:00:00Z'),
    calls: [],
    locks: [],
    ...changes,
  };
  const answer = (command, line) => {
    if (GATES.some((g) => line.startsWith(g.split(' ')[0]))) {
      return 'ok\n';
    }
    if (/(?:^|[\\/])git(?:\.exe)?$/u.test(command)) {
      return git(line, world);
    }
    return /(?:^|[\\/])gh(?:\.exe)?$|^gh\s/u.test(command) ? gh(line, world) : '';
  };
  world.exec = (command, args, options) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    world.calls.push(line);
    if (!options?.async) {
      return answer(command, line);
    }
    return new Promise((resolve) => resolve(answer(command, line)));
  };
  world.now = () => world.time;
  world.lock = async (name, run) => {
    world.locks.push(name);
    return run();
  };
  return world;
}

function start(t, changes, setup) {
  const world = fakeWorld(changes);
  const root = repo(t, setup);
  const schedule = scheduleChecks({ root, exec: world.exec, lock: world.lock, now: world.now });
  return { world, schedule };
}

/** Ticks, lets the work finish and gives the `repo-gates` check. */
async function gates(schedule) {
  schedule.tick();
  await sleep(300);
  const found = schedule.result().checks.find((c) => c.id === 'repo-gates');
  assert.ok(found, 'no repo-gates check');
  return found;
}

function noLocalRun(world) {
  assert.deepEqual(
    world.calls.filter((line) => TEST_PROCESS.test(line)),
    [],
    'a local run started',
  );
  assert.ok(!world.locks.includes('gates'), 'the gates lock was taken');
}

/** Neither green nor red: CI has no verdict. */
function undecided(check) {
  assert.ok(check.status !== 'pass' && check.status !== 'fail', `${check.status}: ${check.detail}`);
}

void test('green CI passes with the sha, with no test process and no lock', async (t) => {
  const { world, schedule } = start(t);
  const check = await gates(schedule);
  assert.equal(check.status, 'pass', check.detail);
  assert.ok(check.detail.includes(`CI green at ${SHA_1.slice(0, 8)}`), check.detail);
  noLocalRun(world);
});

void test('a new HEAD of origin/main is read again, with no local run', async (t) => {
  const { world, schedule } = start(t);
  await gates(schedule);
  world.head = SHA_2;
  world.time += 10 * MINUTE;
  const check = await gates(schedule);
  assert.equal(check.status, 'pass', check.detail);
  assert.ok(check.detail.includes(SHA_2.slice(0, 8)), check.detail);
  noLocalRun(world);
});

void test('failed CI is a blocking fail that names the failed job and the run url', async (t) => {
  const { world, schedule } = start(t, { run: { status: 'completed', conclusion: 'failure' } });
  const check = await gates(schedule);
  assert.equal(check.status, 'fail', check.detail);
  assert.equal(check.blocking, true);
  assert.ok(check.detail.includes(FAILED_JOB), check.detail);
  assert.ok(!check.detail.includes('ubuntu-latest'), `names a green job: ${check.detail}`);
  assert.ok(JSON.stringify(check).includes(RUN_URL), JSON.stringify(check));
  noLocalRun(world);
});

void test('green CI carries the run url', async (t) => {
  const { schedule } = start(t);
  const check = await gates(schedule);
  assert.ok(JSON.stringify(check).includes(RUN_URL), JSON.stringify(check));
});

void test('CI in progress says so, and a later tick reads the verdict of the same HEAD', async (t) => {
  const { world, schedule } = start(t, { run: { status: 'in_progress', conclusion: '' } });
  const pending = await gates(schedule);
  undecided(pending);
  assert.match(pending.detail, /pending|in.?progress|running|not (?:yet )?(?:done|finished|complete)/iu);
  noLocalRun(world);

  world.run = { status: 'completed', conclusion: 'success' };
  world.time += 10 * MINUTE;
  const done = await gates(schedule);
  assert.equal(done.status, 'pass', done.detail);
  noLocalRun(world);
});

for (const [name, run] of [
  ['no CI run at all', null],
  ['only a run of an older HEAD', { status: 'completed', conclusion: 'success', headSha: SHA_2 }],
]) {
  void test(`${name} is unknown, with the reason, and no local run`, async (t) => {
    const { world, schedule } = start(t, { run });
    const check = await gates(schedule);
    undecided(check);
    assert.match(check.detail, /\bno\b.*\brun\b|\brun\b.*\byet\b|not (?:yet )?(?:run|started)/iu);
    noLocalRun(world);
  });
}

void test('a failing gh is unknown, with the reason, and no local run', async (t) => {
  const { world, schedule } = start(t, { ghError: 'gh: dial tcp refused' });
  const check = await gates(schedule);
  undecided(check);
  assert.match(check.detail, /dial tcp refused|\bgh\b.*(?:unavailable|failed|not)/iu);
  noLocalRun(world);
});

void test('a repo with no CI workflow shows skipped "no CI to read" and runs nothing', async (t) => {
  const { world, schedule } = start(t, { run: null }, { workflow: false });
  const check = await gates(schedule);
  assert.equal(check.status, 'skip', check.detail);
  assert.ok(check.detail.includes('no CI to read'), check.detail);
  noLocalRun(world);
  assert.equal(world.locks.length, 0);
});

void test('swarm.health.gates "local" is ignored: the CI state is shown, with one warning per process', async (t) => {
  const written = [];
  for (const stream of ['stderr', 'stdout']) {
    const original = process[stream].write;
    process[stream].write = (chunk, ...rest) => {
      written.push(String(chunk));
      return typeof rest.at(-1) === 'function' ? rest.at(-1)() : true;
    };
    t.after(() => {
      process[stream].write = original;
    });
  }
  const setup = { swarm: { health: { gates: 'local' } } };
  const { world, schedule } = start(t, {}, setup);
  const check = await gates(schedule);
  assert.equal(check.status, 'pass', check.detail);
  assert.ok(check.detail.includes(`CI green at ${SHA_1.slice(0, 8)}`), check.detail);
  noLocalRun(world);
  const second = start(t, {}, setup);
  await gates(second.schedule);
  noLocalRun(second.world);
  const warnings = written.filter((line) => line.startsWith('swarm.health.gates: local'));
  assert.equal(warnings.length, 1, JSON.stringify(written));
});

void test('gatesMode returns only ci or none, and flags an ignored local setting', (t) => {
  const mode = (setup) => gatesMode(repo(t, setup));
  assert.deepEqual(mode({}), { mode: 'ci', ignoredLocal: false });
  assert.deepEqual(mode({ workflow: false }), { mode: 'none', ignoredLocal: false });
  assert.deepEqual(mode({ swarm: { health: { gates: 'local' } } }), { mode: 'ci', ignoredLocal: true });
});

void test('the tests check is skipped "not counted: CI runs the tests", with no local run', async (t) => {
  const { world, schedule } = start(t, {}, { swarm: { health: { gates: 'local' } } });
  schedule.tick();
  await sleep(300);
  const check = schedule.result().checks.find((c) => c.id === 'tests-ran');
  assert.ok(check, 'no tests check');
  assert.equal(check.status, 'skip', check.detail);
  assert.ok(check.detail.includes('not counted: CI runs the tests'), check.detail);
  noLocalRun(world);
});
