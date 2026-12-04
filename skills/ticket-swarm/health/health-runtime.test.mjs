/* oxlint-disable max-lines -- one test file for the seam; .test.ts files are exempt too */
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PROVIDER_CHECKS, runChecks } from './index.mjs';
import { SKILLS, installCommand, missingSkills } from './runtime.mjs';
import { scheduleChecks } from './schedule.mjs';

const MINUTE = 60e3;
const SHA_1 = '1'.repeat(40);
const SHA_2 = '2'.repeat(40);
const SHA_ORIGIN = '9'.repeat(40);
const GATES = ['gate-one --all', 'gate-two'];
const STATUSES = new Set(['pass', 'warn', 'fail', 'skip']);

const CONFIG = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {} };

/** A temporary repo with a board config that names two gate commands. */
function repo(t, { swarm = {}, files: extra = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'health-run-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    'docs/agents/board.json': JSON.stringify({ ...CONFIG, swarm: { checks: GATES, ...swarm } }),
    'CLAUDE.md': '# Widget\n',
    'package.json': JSON.stringify({ name: 'widget', scripts: { prepare: 'lefthook install' } }),
    'lefthook.yml': 'pre-commit:\n  commands: {}\n',
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

const failure = (message) => Object.assign(new Error(message), { code: 1, status: 1, out: '', stderr: message });

/** The merged branches of the broken repo: one left behind, a parent of an open issue and a ticket branch. */
const BROKEN_MERGED = ['old-work', 'parent/298', 'ticket/301'];

/** `main` and the merged branches `names`, none in a worktree, in the form that the command asks for. */
function mergedRows(line, names) {
  const format = /--format=(?<format>\S+)/u.exec(line)?.groups.format;
  const row = (name) =>
    format
      ? format
          .replaceAll('%(refname:short)', name)
          .replaceAll('%(refname)', `refs/heads/${name}`)
          // Each other field is empty: no branch has a worktree.
          .replaceAll(/%\([^)]*\)/gu, '')
          .replaceAll('%09', '\t')
      : `  ${name}`;
  const rows = ['main', ...names].map((name) => row(name));
  return `${rows.join('\n')}\n`;
}

/** The answer of the fake `git`. */
function git(line, world) {
  const behind = world.broken ? 3 : 0;
  if (/\bstatus\b/u.test(line)) {
    const head = line.includes('-b') ? `## main...origin/main${behind ? ' [behind 3]' : ''}\n` : '';
    return `${head}${world.broken ? '?? uv.lock\n' : ''}`;
  }
  if (/\brev-list\b/u.test(line)) {
    return line.includes('left-right') ? `0\t${behind}\n` : `${behind}\n`;
  }
  if (/--merged/u.test(line)) {
    return mergedRows(line, world.merged ?? (world.broken ? BROKEN_MERGED : []));
  }
  if (/--git-common-dir|--git-dir|--git-path|--show-toplevel|--abbrev-ref/u.test(line)) {
    return '';
  }
  if (/\bls-remote\b/u.test(line)) {
    return `${world.broken ? SHA_ORIGIN : world.head}\trefs/heads/main\n`;
  }
  if (/\brev-parse\b|\blog\b.*%H|\bshow-ref\b/u.test(line)) {
    return `${world.broken && line.includes('origin/') ? SHA_ORIGIN : world.head}\n`;
  }
  return '';
}

/** The answer of the fake `gh` about issues: those in `world.closed` are closed, each other one is open. */
function issues(line, world) {
  if (world.noIssues) {
    throw failure('gh: the issues were not read');
  }
  const closed = world.closed ?? [];
  const asked = /--jq|\s-q\s/u.test(line);
  if (/\bissue list\b/u.test(line)) {
    const found = /(?:--state[\s=]|-s\s)(?:closed|all)/u.test(line) ? closed : [];
    const rows = found.map((number) => ({ number, state: 'CLOSED', closed: true }));
    return asked ? found.join('\n') : JSON.stringify(rows);
  }
  const number = Number(/(?:\bissue view |\/issues\/)(?<n>\d+)/u.exec(line)?.groups.n);
  const done = closed.includes(number);
  const state = done ? 'CLOSED' : 'OPEN';
  return asked ? `${state}\n` : JSON.stringify({ number, state, closed: done });
}

/** The answer of the fake `gh`. */
function gh(line, world) {
  if (/\bissue (?:list|view)\b|\/issues\/\d/u.test(line)) {
    return issues(line, world);
  }
  if (/\bauth\b/u.test(line)) {
    return "Logged in to github.com account dev\n  Token scopes: 'project', 'repo'\n";
  }
  const run = {
    status: 'completed',
    conclusion: world.redCi ? 'failure' : 'success',
    headSha: world.head,
    head_sha: world.head,
    createdAt: '2026-11-20T10:00:00Z',
    updatedAt: '2026-11-20T10:01:00Z',
    workflowName: 'ci',
    name: 'ci',
  };
  if (/\brun list\b/u.test(line)) {
    return JSON.stringify([run]);
  }
  if (/actions\/runs/u.test(line)) {
    return JSON.stringify({ total_count: 1, workflow_runs: [run] });
  }
  if (/field-list/u.test(line)) {
    return JSON.stringify({ fields: [] });
  }
  if (/\blabel list\b/u.test(line)) {
    return '[]';
  }
  return '{}';
}

async function held(body, release) {
  try {
    return await body();
  } finally {
    release();
  }
}

/**
 * The fake world: a clock, a lock and `exec`. A gate command answers with a promise, as a slow program does.
 * `world.hang` keeps that promise open; `world.red` names a gate that fails.
 */
function fakeWorld(changes = {}) {
  const world = {
    head: SHA_1,
    time: Date.parse('2026-11-20T12:00:00Z'),
    held: 0,
    calls: [],
    ...changes,
  };
  world.exec = (command, args, options) => {
    const line = [command, ...(Array.isArray(args) ? args : [])].join(' ');
    world.calls.push({ line, held: world.held, options });
    const gate = GATES.find((g) => line.includes(g.split(' ')[0]));
    if (gate) {
      if (world.hang) {
        return Promise.withResolvers().promise;
      }
      return world.red === gate ? Promise.reject(failure(`${gate} exited with 1`)) : Promise.resolve('ok\n');
    }
    // The swarm programs come first: their paths hold ".claude".
    if (/stale-list\.mjs|swarm\.mjs"? gc\b/u.test(line)) {
      return JSON.stringify(world.stale ?? []);
    }
    if (/swarm\.mjs"? peers\b/u.test(line)) {
      return JSON.stringify(world.peers ?? []);
    }
    if (/(?:^|[\\/\s])git(?:\.exe)?\s/u.test(`${line} `)) {
      return git(line, world);
    }
    if (/(?:^|[\\/\s])gh(?:\.exe)?\s/u.test(`${line} `)) {
      return gh(line, world);
    }
    if (/claude/iu.test(line)) {
      if (world.noClaude) {
        throw failure('claude: command not found');
      }
      return /version|-v\b/u.test(line) ? '2.1.332 (Claude Code)\n' : '{"loggedIn": true}\n';
    }
    return '';
  };
  world.now = () => world.time;
  // The seam does not fix the shape of `lock`: it holds while its callback runs, or until the release call.
  world.lock = async (...args) => {
    world.held += 1;
    const release = () => {
      world.held -= 1;
    };
    const body = args.find((a) => typeof a === 'function');
    return body ? held(body, release) : release;
  };
  return world;
}

const gateRuns = (world, gate) => world.calls.filter((c) => c.line.includes(gate.split(' ')[0]));
const logins = (world) => world.calls.filter((c) => /\bgh(?:\.exe)? auth status\b/u.test(c.line)).length;

/** Let the pending work of the schedule finish. `tick` is not awaited: a slow gate must not hold it. */
async function tick(schedule) {
  // A rejected tick fails the test as an unhandled rejection.
  void schedule.tick();
  await sleep(150);
}

async function start(t, changes, setup) {
  const world = fakeWorld(changes);
  const schedule = scheduleChecks({
    root: repo(t, setup),
    exec: world.exec,
    now: world.now,
    lock: world.lock,
  });
  await tick(schedule);
  return { world, schedule, result: schedule.result() };
}

const text = (c) => `${c.id} ${c.title}`;
const listed = (checks) => checks.map((c) => `${c.group}/${c.id}=${c.status}: ${c.detail}`).join('; ');

/** The group that holds a check which matches `anchor`, as the list of its checks. */
function groupOf(result, anchor) {
  const hit = result.checks.find((c) => anchor.test(text(c)));
  assert.ok(hit, `no check matches ${anchor}: ${listed(result.checks)}`);
  return result.checks.filter((c) => c.group === hit.group);
}

function inGroup(result, anchor, pattern) {
  const hit = groupOf(result, anchor).find((c) => pattern.test(text(c)));
  assert.ok(hit, `no check matches ${pattern} in the group of ${anchor}: ${listed(result.checks)}`);
  return hit;
}

const ANCHORS = { search: /index/iu, standards: /hook/iu, runtime: /\bcli\b/iu };
const ROWS = {
  search: { 'MCP server': /mcp|server/iu, index: /index/iu },
  standards: { CI: /\bci\b/iu, 'git hooks': /hook/iu },
  runtime: {
    'Claude CLI': /\bcli\b/iu,
    'plan usage': /usage/iu,
    'agent definitions': /agent/iu,
    skills: /skill/iu,
    'shared install': /install|lockfile/iu,
  },
};

for (const [group, rows] of Object.entries(ROWS)) {
  void test(`the ${group} group has each check of the spec`, async (t) => {
    const { result } = await start(t);
    for (const pattern of Object.values(rows)) {
      const c = inGroup(result, ANCHORS[group], pattern);
      assert.ok(STATUSES.has(c.status), `${c.id}: ${c.status}`);
      assert.equal(typeof c.detail, 'string', c.id);
      assert.equal(typeof c.blocking, 'boolean', c.id);
    }
  });
}

void test('the three new groups differ, and the result has a score and the blocking count', async (t) => {
  const { result } = await start(t);
  const groups = new Set(Object.values(ANCHORS).map((anchor) => groupOf(result, anchor)[0].group));
  assert.equal(groups.size, 3);
  assert.ok(result.score >= 0 && result.score <= 100, `score ${result.score}`);
  assert.equal(result.blocking, result.checks.filter((c) => c.blocking && c.status === 'fail').length);
});

const flagged = (c) => assert.ok(c.status === 'warn' || c.status === 'fail', `${c.id}=${c.status}: ${c.detail}`);
const hasFix = (c) => {
  const value = c.fix?.command ?? c.fix?.skill ?? c.fix?.open;
  assert.ok(typeof value === 'string' && value.length > 0, `${c.id} has no fix: ${JSON.stringify(c)}`);
};

void test('a broken repo is flagged with a fix: git hooks', async (t) => {
  const { result } = await start(t, { broken: true });
  const c = inGroup(result, ANCHORS.standards, ROWS.standards['git hooks']);
  flagged(c);
  hasFix(c);
});

void test('a Claude CLI that does not run is flagged', async (t) => {
  const { result } = await start(t, { noClaude: true });
  flagged(inGroup(result, ANCHORS.runtime, ROWS.runtime['Claude CLI']));
});

void test('a red CI on main is flagged', async (t) => {
  const { result } = await start(t, { redCi: true });
  flagged(inGroup(result, ANCHORS.standards, ROWS.standards.CI));
});

void test('the checks list their fixes and run none of them', async (t) => {
  const { world, schedule } = await start(t, { broken: true, redCi: true, noClaude: true });
  world.time += 6 * MINUTE;
  await tick(schedule);
  const changes =
    /\bgit(?:\.exe)?\b.*\s(?:pull|push|merge|rebase|clean|prune|stash|commit)(?:\s|$)|reset --hard|branch\s.*-[dD]\b|\bauth (?:login|refresh|logout)\b|\bnpm(?:\.cmd)? (?:ci|install)\b|lefthook(?:\.cmd)? install|swarm\.mjs\S* (?:gc(?!.*--dry)|deps)\b/u;
  assert.deepEqual(
    world.calls.map((c) => c.line).filter((line) => changes.test(line)),
    [],
  );
  const { checks } = schedule.result();
  const fixes = checks.flatMap((c) => (c.fix?.command ? [c.fix.command] : []));
  assert.ok(fixes.length > 0);
  for (const command of fixes) {
    assert.ok(!world.calls.some((c) => c.line === command), `the check ran its fix: ${command}`);
  }
});

void test('green gates run at start, under the lock, as a passing blocking check', async (t) => {
  const { world, result } = await start(t);
  for (const gate of GATES) {
    const runs = gateRuns(world, gate);
    assert.equal(runs.length, 1, `${gate} ran ${runs.length} times`);
    assert.ok(runs[0].held > 0, `${gate} ran without the lock`);
  }
  assert.equal(world.held, 0, 'the lock is still held');
  const standards = groupOf(result, ANCHORS.standards);
  const gates = standards.filter((c) => c.blocking);
  assert.ok(gates.length > 0, listed(standards));
  for (const c of gates) {
    assert.equal(c.status, 'pass', `${c.id}: ${c.detail}`);
  }
});

void test('a red gate is a blocking fail that names it, and the lock is free again', async (t) => {
  const { world, result } = await start(t, { red: 'gate-two' });
  const failed = groupOf(result, ANCHORS.standards).filter((c) => c.blocking && c.status === 'fail');
  assert.ok(
    failed.some((c) => `${text(c)} ${c.detail}`.includes('gate-two')),
    listed(result.checks),
  );
  assert.equal(result.blocking, result.checks.filter((c) => c.blocking && c.status === 'fail').length);
  assert.equal(world.held, 0, 'the lock is still held');
});

void test('the gates run once per HEAD of main', async (t) => {
  const { world, schedule } = await start(t, { red: 'gate-two' });
  for (let i = 0; i < 3; i++) {
    world.time += 6 * MINUTE;
    await tick(schedule);
  }
  assert.equal(gateRuns(world, 'gate-one').length, 1);
  assert.equal(gateRuns(world, 'gate-two').length, 1);
  const kept = schedule.result();
  assert.ok(
    groupOf(kept, ANCHORS.standards).some((c) => c.blocking && c.status === 'fail'),
    'the gate result of the HEAD is lost',
  );

  world.head = SHA_2;
  world.red = null;
  world.time += 6 * MINUTE;
  await tick(schedule);
  assert.equal(gateRuns(world, 'gate-one').length, 2);
  assert.equal(gateRuns(world, 'gate-two').length, 2);
  const fresh = schedule.result();
  assert.deepEqual(
    groupOf(fresh, ANCHORS.standards).filter((c) => c.blocking && c.status === 'fail'),
    [],
  );
});

void test('with no shareDeps each new HEAD installs the dependencies before its gates', async (t) => {
  const install = 'fetch-deps --frozen';
  const { world, schedule } = await start(t, {}, { swarm: { install } });
  assert.equal(gateRuns(world, install).length, 1);
  world.time += 6 * MINUTE;
  await tick(schedule);
  assert.equal(gateRuns(world, install).length, 1, 'the same HEAD installs again');

  world.head = SHA_2;
  world.time += 6 * MINUTE;
  await tick(schedule);
  const installs = gateRuns(world, install);
  assert.equal(installs.length, 2, 'a new HEAD has no install');
  assert.ok(installs[1].held > 0, 'the install ran without the lock');
  const [, gate] = gateRuns(world, 'gate-one');
  assert.ok(world.calls.indexOf(installs[1]) < world.calls.indexOf(gate), 'the gates ran before the install');
});

void test('a slow gate does not hold the other checks, and does not start twice', async (t) => {
  const { world, schedule, result } = await start(t, { hang: true });
  assert.ok(result, 'no result while the gate runs');
  groupOf(result, ANCHORS.runtime);
  const before = logins(world);
  world.time += 6 * MINUTE;
  await tick(schedule);
  assert.ok(logins(world) > before, 'the fast checks stop while the gate runs');
  assert.equal(gateRuns(world, 'gate-one').length, 1);
  const during = schedule.result();
  assert.ok(during.checks.length > 0);
});

void test('the fast checks run at start and again after 5 minutes, not before', async (t) => {
  const { world, schedule } = await start(t);
  const first = logins(world);
  assert.ok(first > 0, 'no fast check ran at start');
  world.time += MINUTE;
  await tick(schedule);
  assert.equal(logins(world), first);
  world.time += 4 * MINUTE + 1000;
  await tick(schedule);
  assert.ok(logins(world) > first);
});

void test('the fast checks see the change after 5 minutes', async (t) => {
  const { world, schedule } = await start(t);
  world.redCi = true;
  world.time += 6 * MINUTE;
  await tick(schedule);
  flagged(inGroup(schedule.result(), ANCHORS.standards, ROWS.standards.CI));
});

const RUNTIME_SKILLS = [
  'ticket-swarm',
  'grilling',
  'to-spec',
  'to-tickets',
  'domain-modeling',
  'setup-coding-standards',
  'retro',
  'orchestrate-parent',
];

const skillFiles = (dir) =>
  Object.fromEntries(RUNTIME_SKILLS.map((name) => [`${dir}/${name}/SKILL.md`, `# ${name}\n`]));

function runtimeCheck(result, id) {
  const hit = result.checks.find((c) => c.id === id);
  assert.ok(hit, `no runtime check with id "${id}": ${listed(result.checks)}`);
  return hit;
}

function recordExec({ claudeMissing = false } = {}) {
  const calls = [];
  const exec = (command, args = []) => {
    const cmd = String(command);
    const list = Array.isArray(args) ? args.map(String) : [];
    calls.push({ cmd, args: list, line: [cmd, ...list].join(' ') });
    if (/claude/iu.test(cmd)) {
      if (claudeMissing) {
        throw failure('claude: command not found');
      }
      if (list.includes('--version')) {
        return '2.1.332 (Claude Code)\n';
      }
      if (list.includes('auth') && list.includes('status')) {
        return '{"loggedIn": true}\n';
      }
      return '';
    }
    return '';
  };
  return { calls, exec };
}

void test('default claude provider checks claude CLI, probes plan-usage, and validates .claude/skills', (t) => {
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const { calls, exec } = recordExec();
  const result = runChecks({ root, exec, only: 'runtime' });

  const cli = runtimeCheck(result, 'agent-cli');
  assert.equal(cli.status, 'pass', cli.detail);
  assert.ok(
    calls.some((c) => /claude/iu.test(c.cmd) && c.args.includes('--version')),
    `expected claude --version call, got: ${calls.map((c) => c.line).join('; ')}`,
  );
  assert.ok(
    calls.some((c) => /claude/iu.test(c.cmd) && c.args.includes('/usage')),
    `expected claude /usage probe, got: ${calls.map((c) => c.line).join('; ')}`,
  );
  assert.deepEqual(
    calls.filter((c) => !/claude/iu.test(c.cmd)).map((c) => c.line),
    [],
    'default provider must invoke only claude',
  );

  const skills = runtimeCheck(result, 'webui-skills');
  assert.equal(skills.status, 'pass', skills.detail);

  const missingClaudeSkills = repo(t, { files: skillFiles('.other/skills') });
  flagged(runtimeCheck(runChecks({ root: missingClaudeSkills, exec, only: 'runtime' }), 'webui-skills'));
});

/** An empty home folder and no `AGY_BIN`, so the machine of the test adds no skill and no CLI. */
function isolate(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'health-home-'));
  const names = ['HOME', 'USERPROFILE', 'AGY_BIN'];
  const before = names.map((name) => [name, process.env[name]]);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  Reflect.deleteProperty(process.env, 'AGY_BIN');
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    rmSync(home, { recursive: true, force: true });
  });
}

/** A repo whose `agy` is a fake file named in its board config. */
function agyRepo(t, files = {}) {
  isolate(t);
  const root = repo(t, { files: { 'agy-fake': '', ...files } });
  const config = { ...CONFIG, swarm: { checks: GATES, agyBin: path.join(root, 'agy-fake') } };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify(config));
  return root;
}

/** `agy`: `missing` runs nothing; `signedOut` answers `--version` only. */
function agyExec({ missing = false, signedOut = false } = {}) {
  const calls = [];
  const envs = [];
  const exec = (command, args = [], options = {}) => {
    const cmd = String(command);
    calls.push([cmd, ...args].join(' '));
    if (/^(?:git|gh)$/u.test(cmd)) {
      return '';
    }
    envs.push(options.env);
    if (missing) {
      throw failure('agy: command not found');
    }
    if (args.includes('--version')) {
      return '1.5.24\n';
    }
    if (signedOut) {
      throw failure('Error: not signed in. Please sign in to Antigravity.');
    }
    return 'Signed in\nWeekly quota: 80% left\n';
  };
  return { calls, envs, exec };
}

const agyChecks = (root, fake = agyExec()) =>
  runChecks({ root, exec: fake.exec, provider: 'antigravity', only: ['context', 'runtime'] });

const rulesProblems = (result) =>
  result.checks.filter((c) => (c.status === 'warn' || c.status === 'fail') && /AGENTS\.md/u.test(c.detail));

void test('missingSkills for antigravity looks in .agents/skills, for claude in .claude/skills', (t) => {
  isolate(t);
  const agents = repo(t, { files: skillFiles('.agents/skills') });
  const claude = repo(t, { files: skillFiles('.claude/skills') });

  assert.deepEqual(missingSkills(agents, 'antigravity'), []);
  assert.deepEqual(missingSkills(claude, 'antigravity'), SKILLS);
  assert.deepEqual(missingSkills(claude, 'claude'), []);
  assert.deepEqual(missingSkills(claude), []);
  assert.deepEqual(missingSkills(agents), SKILLS);
});

void test('antigravity health passes with a signed-in agy, its skills and AGENTS.md', (t) => {
  const root = agyRepo(t, { ...skillFiles('.agents/skills'), 'AGENTS.md': '# Rules\n' });
  const fake = agyExec();
  const result = agyChecks(root, fake);

  for (const id of ['agent-cli', 'webui-skills']) {
    const c = runtimeCheck(result, id);
    assert.equal(c.status, 'pass', `${id}: ${c.detail}`);
  }
  assert.deepEqual(rulesProblems(result), []);
  assert.ok(!fake.calls.some((line) => /claude(?:\.exe)? /u.test(line)), fake.calls.join('; '));
});

for (const [name, mode] of [
  ['a missing agy', { missing: true }],
  ['a signed-out agy', { signedOut: true }],
]) {
  void test(`antigravity health reports ${name} with a repair command`, (t) => {
    const root = agyRepo(t);
    const cli = runtimeCheck(agyChecks(root, agyExec(mode)), 'agent-cli');

    assert.equal(cli.status, 'fail', cli.detail);
    assert.ok(cli.fix?.command, `no fix command: ${JSON.stringify(cli)}`);
    assert.doesNotMatch(cli.fix.command, /claude/iu);
  });
}

void test('a missing agy is repaired with the install command of this platform', (t) => {
  const root = agyRepo(t);
  const cli = runtimeCheck(agyChecks(root, agyExec({ missing: true })), 'agent-cli');
  const expected =
    process.platform === 'win32'
      ? 'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"'
      : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';

  assert.equal(cli.fix?.command, expected);
  assert.equal(installCommand('antigravity'), expected);
});

void test('antigravity health reports missing skills with the init command', (t) => {
  const root = agyRepo(t, skillFiles('.claude/skills'));
  const skills = runtimeCheck(agyChecks(root), 'webui-skills');

  assert.equal(skills.status, 'fail', skills.detail);
  assert.match(skills.fix?.command ?? '', /delamain init\b.*--target antigravity/u);
});

void test('antigravity health reports a missing rules file with the command that writes it', (t) => {
  const root = agyRepo(t);
  const result = agyChecks(root);
  const [rules] = rulesProblems(result);

  assert.ok(rules, `no check reports AGENTS.md: ${listed(result.checks)}`);
  assert.match(rules.fix?.command ?? '', /delamain (?:init|setup)\b.*antigravity/u);
});

void test('claude health asks for no AGENTS.md', (t) => {
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const result = runChecks({ root, exec: recordExec().exec, only: ['context', 'runtime'] });

  assert.deepEqual(rulesProblems(result), []);
});

void test('every agy start of the health checks has its updater off', (t) => {
  const root = agyRepo(t);
  const fake = agyExec();
  agyChecks(root, fake);
  assert.ok(fake.envs.length >= 2, fake.calls.join('; '));
  for (const env of fake.envs) {
    assert.equal(env?.AGY_CLI_DISABLE_AUTO_UPDATE, 'true', fake.calls.join('; '));
    assert.equal(env.PATH ?? env.Path, process.env.PATH ?? process.env.Path, 'PATH is kept');
  }
});

// Per-Provider runtime checks (#131). A check run for a Provider names it in `provider` or in its id
// (`<check>@<provider>`); either form counts.
const PER_PROVIDER = ['agent-cli', 'plan-usage', 'agent-definitions', 'webui-skills'];
const baseId = (c) => c.id.split('@')[0];
const providerTag = (c) => c.provider ?? c.id.split('@')[1];

/** A machine with no agent CLI: an empty home, install folder and PATH, and no `AGY_BIN` or `CLAUDE_BIN`. */
function bareMachine(t) {
  isolate(t);
  const empty = mkdtempSync(path.join(tmpdir(), 'health-path-'));
  const names = ['PATH', 'Path', 'LOCALAPPDATA', 'CLAUDE_BIN'];
  const before = names.map((name) => [name, process.env[name]]);
  for (const name of names) {
    Reflect.deleteProperty(process.env, name);
  }
  process.env.PATH = empty;
  process.env.LOCALAPPDATA = empty;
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

/** A repo with the skills of both CLIs and a board config whose `swarm` adds `swarm`. */
function providersRepo(t, swarm) {
  const files = { 'agy-fake': '', ...skillFiles('.claude/skills'), ...skillFiles('.agents/skills') };
  const root = repo(t, { files });
  const config = { ...CONFIG, swarm: { checks: GATES, ...swarm } };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify(config));
  return root;
}

/**
 * Claude and agy signed in. `agyFails` makes agy fail to run; `agyOnPath` false makes `where`/`which agy` find
 * nothing.
 */
function bothExec({ agyFails = false, agyOnPath = true } = {}) {
  const calls = [];
  const exec = (command, args = []) => {
    const cmd = String(command);
    const list = Array.isArray(args) ? args.map(String) : [];
    calls.push([cmd, ...list].join(' '));
    if (/^(?:where|which)(?:\.exe)?$/iu.test(path.basename(cmd))) {
      if (list.includes('agy') && agyOnPath) {
        return `${path.join(tmpdir(), 'agy')}\n`;
      }
      throw failure(`${list.join(' ')}: not found`);
    }
    if (/agy/iu.test(cmd)) {
      if (agyFails || !agyOnPath) {
        throw failure('agy: command not found');
      }
      return list.includes('--version') ? '1.5.24\n' : 'Signed in\nWeekly quota: 80% left\n';
    }
    if (/claude/iu.test(cmd)) {
      if (list.includes('--version')) {
        return '2.1.332 (Claude Code)\n';
      }
      return list.includes('auth') ? '{"loggedIn": true}\n' : '';
    }
    return '';
  };
  return { calls, exec };
}

function tagged(result, id, provider) {
  const hits = result.checks.filter((c) => baseId(c) === id && providerTag(c) === provider);
  assert.equal(hits.length, 1, `want one ${id} for ${provider}: ${listed(result.checks)}`);
  return hits[0];
}

/** A repo whose config names claude as the default and antigravity as the backup, with a fake `agy`. */
function bothRepo(t) {
  isolate(t);
  const root = providersRepo(t, {});
  const swarm = { checks: GATES, provider: 'claude', backup: 'antigravity', agyBin: path.join(root, 'agy-fake') };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify({ ...CONFIG, swarm }));
  return root;
}

void test('a config naming claude and antigravity runs each per-provider check for both', (t) => {
  const root = bothRepo(t);
  const result = runChecks({ root, exec: bothExec().exec, only: 'runtime' });

  for (const id of PER_PROVIDER) {
    for (const provider of ['claude', 'antigravity']) {
      const c = tagged(result, id, provider);
      assert.ok(STATUSES.has(c.status), `${id}@${provider}: ${c.status}`);
    }
  }
  assert.equal(tagged(result, 'agent-cli', 'claude').status, 'pass');
  assert.equal(tagged(result, 'agent-cli', 'antigravity').status, 'pass');
  assert.equal(tagged(result, 'webui-skills', 'antigravity').status, 'pass');
  assert.equal(tagged(result, 'webui-skills', 'claude').status, 'pass');
});

void test('a failing agy agent-cli blocks only when antigravity is the named provider', (t) => {
  const root = bothRepo(t);
  const fake = bothExec({ agyFails: true });

  const byDefault = runChecks({ root, exec: fake.exec, only: 'runtime' });
  const agyDefault = tagged(byDefault, 'agent-cli', 'antigravity');
  assert.equal(agyDefault.status, 'fail', agyDefault.detail);
  assert.equal(agyDefault.blocking, false);
  assert.equal(byDefault.blocking, 0, listed(byDefault.checks));

  const onAgy = runChecks({ root, exec: fake.exec, only: 'runtime', provider: 'antigravity' });
  const agyNamed = tagged(onAgy, 'agent-cli', 'antigravity');
  assert.equal(agyNamed.status, 'fail', agyNamed.detail);
  assert.equal(agyNamed.blocking, true);
  assert.ok(onAgy.blocking >= 1, listed(onAgy.checks));
});

/** An `exec` that finds no program. */
const noCli = (cmd) => {
  throw failure(`${cmd}: command not found`);
};

void test('a failing default claude agent-cli still blocks under its own name', (t) => {
  bareMachine(t);
  const root = providersRepo(t, { provider: 'claude' });
  const result = runChecks({ root, exec: noCli, only: 'runtime', provider: 'claude' });
  const cli = tagged(result, 'agent-cli', 'claude');
  assert.equal(cli.status, 'fail');
  assert.equal(cli.blocking, true);
  assert.ok(result.blocking >= 1);
});

void test('with only claude configured and agy not on PATH there is no agy outcome', (t) => {
  bareMachine(t);
  const root = providersRepo(t, { provider: 'claude' });
  const result = runChecks({ root, exec: bothExec({ agyOnPath: false }).exec, only: 'runtime' });

  const agy = result.checks.filter((c) => providerTag(c) === 'antigravity');
  assert.deepEqual(
    agy.map((c) => c.id),
    [],
  );
  for (const id of PER_PROVIDER) {
    tagged(result, id, 'claude');
  }
});

void test('each provider outcome is counted once', (t) => {
  const root = bothRepo(t);
  const result = runChecks({ root, exec: bothExec({ agyFails: true }).exec, only: 'runtime' });
  const clis = result.checks.filter((c) => baseId(c) === 'agent-cli');
  assert.deepEqual(clis.map((c) => [providerTag(c), c.status]).toSorted(), [
    ['antigravity', 'fail'],
    ['claude', 'pass'],
  ]);
  const counted = result.checks.filter((c) => c.status !== 'skip');
  const worth = { pass: 1, warn: 0.5, fail: 0 };
  const sum = counted.reduce((total, c) => total + worth[c.status], 0);
  assert.equal(result.score, Math.round((100 * sum) / counted.length));
});

void test('PROVIDER_CHECKS still names the checks a named provider blocks on', () => {
  assert.ok(PROVIDER_CHECKS.includes('agent-cli'));
  assert.ok(PROVIDER_CHECKS.includes('webui-skills'));
});
