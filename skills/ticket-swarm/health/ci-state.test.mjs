// `repo-gates` reads the latest CI run of main (#182): a fake `gh` answers, and no gate runs in `ci` mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { render } from '../webui/v2/views/health.mjs';
import { scheduleChecks } from './schedule.mjs';

const SHA = 'abcdef12'.padEnd(40, '3');
const OLD_SHA = '7'.repeat(40);
const GATES = ['gate-one --all', 'gate-two'];
const RUN_URL = 'https://github.com/acme/widget/actions/runs/4242';
const JOB = 'test (windows-latest)';

/** A temporary repo with a CI workflow, unless `workflow` is false. */
function repo(t, { health, workflow = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-ci-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const swarm = { checks: GATES, ...(health && { health }) };
  const config = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {}, swarm };
  const files = {
    'docs/agents/board.json': JSON.stringify(config),
    'package.json': JSON.stringify({ name: 'widget' }),
    ...(workflow && { '.github/workflows/ci.yml': 'name: ci\non: [push]\njobs: {}\n' }),
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

/** The CI run that the fake `gh` knows, in each field a caller may ask for. */
function ciRun({ status, conclusion, headSha }) {
  const jobs = [
    { name: 'lint', status: 'completed', conclusion: 'success', url: `${RUN_URL}/job/1`, databaseId: 1 },
    { name: JOB, status, conclusion, url: `${RUN_URL}/job/2`, html_url: `${RUN_URL}/job/2`, databaseId: 2 },
  ];
  return {
    status,
    conclusion,
    headSha,
    head_sha: headSha,
    databaseId: 4242,
    id: 4242,
    number: 12,
    url: RUN_URL,
    html_url: RUN_URL,
    name: 'ci',
    workflowName: 'ci',
    headBranch: 'main',
    event: 'push',
    createdAt: '2026-12-05T10:00:00Z',
    updatedAt: '2026-12-05T10:01:00Z',
    jobs,
  };
}

const green = { status: 'completed', conclusion: 'success', headSha: SHA };
const red = { status: 'completed', conclusion: 'failure', headSha: SHA };
const busy = { status: 'in_progress', conclusion: '', headSha: SHA };

/** The answer of the fake `gh`. `world.ci` is the latest run, null for none; `world.down` makes `gh` fail. */
function gh(line, world) {
  if (world.down) {
    throw Object.assign(new Error('gh: could not connect to api.github.com'), {
      code: 1,
      status: 1,
      stderr: 'gh: could not connect to api.github.com',
    });
  }
  const run = world.ci && ciRun(world.ci);
  if (/\brun list\b/u.test(line)) {
    return JSON.stringify(run ? [run] : []);
  }
  if (/\brun view\b/u.test(line)) {
    return JSON.stringify(run ?? {});
  }
  if (/actions\/runs\/\d+\/jobs/u.test(line)) {
    return JSON.stringify({ total_count: 2, jobs: run?.jobs ?? [] });
  }
  if (/\bauth\b/u.test(line)) {
    return "Logged in to github.com account dev\n  Token scopes: 'project', 'repo'\n";
  }
  return /\blist\b/u.test(line) ? '[]' : '{}';
}

/** A fake world: `exec`, a clock and a lock that records its names. */
function fakeWorld(ci, changes = {}) {
  const world = { ci, time: Date.parse('2026-12-05T12:00:00Z'), calls: [], locks: [], ...changes };
  const answer = (command, line) => {
    if (/^gh(?:\.exe)?$/u.test(path.basename(command.split(' ')[0]))) {
      return gh(line, world);
    }
    if (/^git(?:\.exe)?$/u.test(command)) {
      if (/\bls-remote\b/u.test(line)) {
        return `${SHA}\trefs/heads/main\n`;
      }
      return /\brev-parse\b/u.test(line) && /main|HEAD/u.test(line) ? `${SHA}\n` : '';
    }
    return GATES.some((gate) => line.includes(gate)) ? '# tests 3\n# pass 3\n' : '';
  };
  world.exec = (command, args, options = {}) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    world.calls.push(line);
    if (!options.async) {
      return answer(command, line);
    }
    return new Promise((resolve) => {
      resolve(answer(command, line));
    });
  };
  world.now = () => world.time;
  world.lock = async (name, run) => {
    world.locks.push(name);
    return await run();
  };
  return world;
}

async function tick(schedule) {
  schedule.tick();
  await sleep(150);
}

const gatesOf = (schedule) => {
  const found = schedule.result().checks.find((c) => c.id === 'repo-gates');
  assert.ok(found, 'no repo-gates check');
  return found;
};

/** One tick of a schedule of a new repo, with `ci` as the latest CI run. */
async function start(t, ci, { setup, changes } = {}) {
  const world = fakeWorld(ci, changes);
  const schedule = scheduleChecks({ root: repo(t, setup), exec: world.exec, now: world.now, lock: world.lock });
  await tick(schedule);
  return { world, schedule, check: gatesOf(schedule) };
}

/** No gate, no coverage run, no gates worktree and no lock. */
function nothingRan(world) {
  const ran = world.calls.filter(
    (line) =>
      GATES.some((gate) => line.includes(gate.split(' ')[0])) ||
      /--experimental-test-coverage|health-gates|\bnpm (?:test|ci|install|run)\b/u.test(line),
  );
  assert.deepEqual(ran, [], 'a local run started');
  assert.deepEqual(world.locks, [], 'a lock was taken');
}

const undecided = (check) => {
  assert.notEqual(check.status, 'pass', check.detail);
  assert.notEqual(check.status, 'fail', check.detail);
};

void test('green CI at the HEAD of main passes with no test process and no lock', async (t) => {
  const { world, check } = await start(t, green);
  assert.equal(check.status, 'pass', check.detail);
  assert.match(check.detail, new RegExp(`CI green at ${SHA.slice(0, 8)}`, 'u'));
  nothingRan(world);
  assert.ok(
    world.calls.some((line) => /\brun list\b/u.test(line) && /ci\.yml/u.test(line) && /\bmain\b/u.test(line)),
    'gh run list for ci.yml on main was not asked',
  );
});

void test('gates "ci" asks CI and runs nothing', async (t) => {
  const { world, check } = await start(t, green, { setup: { health: { gates: 'ci' } } });
  assert.equal(check.status, 'pass', check.detail);
  nothingRan(world);
});

void test('failed CI fails and names the failed job and the run url', async (t) => {
  const { world, check } = await start(t, red);
  assert.equal(check.status, 'fail', check.detail);
  assert.ok(check.detail.includes(JOB), `no job name: ${check.detail}`);
  assert.ok(JSON.stringify(check).includes(RUN_URL), `no run url: ${JSON.stringify(check)}`);
  assert.doesNotMatch(check.detail, /\blint\b/u);
  nothingRan(world);
});

void test('CI in progress says so, and runs nothing', async (t) => {
  const { world, check } = await start(t, busy);
  undecided(check);
  assert.match(`${check.status} ${check.detail}`, /pending|in.progress|running/iu);
  nothingRan(world);
});

void test('CI in progress becomes a pass when the run of the same HEAD ends green', async (t) => {
  const { world, schedule } = await start(t, busy);
  world.ci = green;
  world.time += 10 * 60e3;
  await tick(schedule);
  const check = gatesOf(schedule);
  assert.equal(check.status, 'pass', check.detail);
  nothingRan(world);
});

void test('no CI run says so, and runs nothing', async (t) => {
  const { world, check } = await start(t, null);
  undecided(check);
  assert.match(check.detail, /\bno\b.*\brun\b|\brun\b.*\bnot found\b|missing/iu);
  nothingRan(world);
});

void test('a green run of an older commit does not pass the HEAD of main', async (t) => {
  const { world, check } = await start(t, { ...green, headSha: OLD_SHA });
  undecided(check);
  assert.match(check.detail, /\brun\b/iu);
  assert.notEqual(check.detail, 'not run yet');
  nothingRan(world);
});

void test('gh failing gives the reason, and runs nothing', async (t) => {
  const { world, check } = await start(t, green, { changes: { down: true } });
  undecided(check);
  assert.match(check.detail, /\bgh\b|api\.github\.com/iu);
  nothingRan(world);
});

void test('gates "local" runs swarm.checks under the gates lock, also with a CI workflow', async (t) => {
  const { world, check } = await start(t, red, { setup: { health: { gates: 'local' } } });
  assert.equal(check.status, 'pass', check.detail);
  assert.ok(world.locks.includes('gates'), 'the gates lock was not taken');
  for (const gate of GATES) {
    assert.ok(
      world.calls.some((line) => line.includes(gate)),
      `${gate} did not run`,
    );
  }
});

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

  addEventListener() {}

  querySelector() {
    return null;
  }
}

const all = (node) => (node instanceof El ? [node, ...node.children.flatMap(all)] : []);

/** The Health view of the outcomes `health`, as its elements. */
function view(t, health) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
  const el = new El('main');
  render(el, { health, warnings: [] }, { post: () => Promise.resolve(true) });
  return all(el);
}

for (const [name, ci] of Object.entries({ green, failed: red, pending: busy })) {
  void test(`the Health view links the CI run of the repo gates: ${name}`, async (t) => {
    const { schedule } = await start(t, ci);
    // The page gets the outcomes as JSON.
    const elements = view(t, JSON.parse(JSON.stringify(schedule.result())));
    const row = elements.find((e) => e.attrs.get('data-check') === 'repo-gates');
    assert.ok(row, 'no repo-gates row');
    const links = all(row).filter((e) => e.tag === 'a');
    assert.ok(
      links.some((a) => a.attrs.get('href') === RUN_URL),
      `no link to the run: ${JSON.stringify(links.map((a) => a.attrs.get('href')))}`,
    );
  });
}
