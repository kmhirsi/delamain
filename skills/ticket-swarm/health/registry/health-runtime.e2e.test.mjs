import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { PROVIDER_CHECKS, runChecks } from '../index.mjs';
import { SKILLS, installCommand, missingSkills } from '../runtime/runtime.mjs';
import { scheduleChecks } from './schedule.mjs';

const MINUTE = 60e3;
const SHA_1 = '1'.repeat(40);
const SHA_ORIGIN = '9'.repeat(40);
const GATES = ['gate-one --all', 'gate-two'];
const STATUSES = new Set(['pass', 'warn', 'fail', 'skip']);

const CONFIG = { owner: 'acme', number: 9, repo: 'acme/widget', projectId: 'PVT_acme', fields: {} };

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

const BROKEN_MERGED = ['old-work', 'parent/298', 'ticket/301'];

function mergedRows(line, names) {
  const format = /--format=(?<format>\S+)/u.exec(line)?.groups.format;
  const row = (name) =>
    format
      ? format
          .replaceAll('%(refname:short)', name)
          .replaceAll('%(refname)', `refs/heads/${name}`)
          .replaceAll(/%\([^)]*\)/gu, '')
          .replaceAll('%09', '\t')
      : `  ${name}`;
  const rows = ['main', ...names].map((name) => row(name));
  return `${rows.join('\n')}\n`;
}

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

async function tick(schedule) {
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

const ANCHORS = { gates: /hook/iu, harness: /\bcli\b/iu };
const ROWS = {
  gates: { 'gates cover': /gates-cover/iu, 'git hooks': /hook/iu },
  harness: {
    'Claude CLI': /\bcli\b/iu,
    'signed in': /signin/iu,
    'agent definitions': /agent-definitions/iu,
    skills: /skill/iu,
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

void test('the two groups differ, and the result has the count and the blocking count', async (t) => {
  const { result } = await start(t);
  const groups = new Set(Object.values(ANCHORS).map((anchor) => groupOf(result, anchor)[0].group));
  assert.equal(groups.size, 2);
  assert.equal('score' in result, false);
  assert.ok(result.done <= result.total, `${result.done} of ${result.total}`);
  assert.equal(result.left, result.total - result.done);
  assert.equal(result.checks.find((c) => c.id === 'shared-install')?.group, 'swarm');
  assert.equal(result.blocking, result.checks.filter((c) => c.blocking && c.status === 'fail').length);
});

const flagged = (c) => assert.ok(c.status === 'warn' || c.status === 'fail', `${c.id}=${c.status}: ${c.detail}`);
const hasFix = (c) => {
  const value = c.fix?.command ?? c.fix?.skill ?? c.fix?.open;
  assert.ok(typeof value === 'string' && value.length > 0, `${c.id} has no fix: ${JSON.stringify(c)}`);
};

void test('a broken repo is flagged with a fix: git hooks', async (t) => {
  const { result } = await start(t, { broken: true });
  const c = inGroup(result, ANCHORS.gates, ROWS.gates['git hooks']);
  flagged(c);
  hasFix(c);
});

void test('a Claude CLI that does not run is flagged', async (t) => {
  const { result } = await start(t, { noClaude: true });
  flagged(inGroup(result, ANCHORS.harness, ROWS.harness['Claude CLI']));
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

void test('no gate runs and no lock is taken, and the checks of Start are not rows', async (t) => {
  const { world, result } = await start(t);
  for (const gate of GATES) {
    assert.equal(gateRuns(world, gate).length, 0, `${gate} ran`);
  }
  assert.equal(world.held, 0, 'the lock is held');
  const moved = new Set([
    'repo-gates',
    'tests-ran',
    'ci-main',
    'plan-usage',
    'planned-model',
    'github-api',
    'board-size',
  ]);
  assert.deepEqual(
    result.checks.filter((c) => moved.has(c.id)).map((c) => c.id),
    [],
  );
});

void test('plan usage is read for each Provider, outside the rows', async (t) => {
  const { world, result } = await start(t);
  assert.ok(
    result.usage.some((u) => u.provider === 'claude'),
    JSON.stringify(result.usage),
  );
  assert.ok(world.calls.some((c) => /claude/iu.test(c.line) && c.line.includes('/usage')));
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
  world.noClaude = true;
  world.time += 6 * MINUTE;
  await tick(schedule);
  flagged(inGroup(schedule.result(), ANCHORS.harness, ROWS.harness['Claude CLI']));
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

void test('default claude provider checks claude CLI and validates .claude/skills', (t) => {
  bareMachine(t);
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const { calls, exec } = recordExec();
  const result = runChecks({ root, exec, only: 'harness' });

  const cli = runtimeCheck(result, 'agent-cli');
  assert.equal(cli.status, 'pass', cli.detail);
  assert.ok(
    calls.some((c) => /claude/iu.test(c.cmd) && c.args.includes('--version')),
    `expected claude --version call, got: ${calls.map((c) => c.line).join('; ')}`,
  );
  assert.deepEqual(
    calls.filter((c) => !/claude/iu.test(c.cmd)).map((c) => c.line),
    [],
    'default provider must invoke only claude',
  );

  const skills = runtimeCheck(result, 'webui-skills');
  assert.equal(skills.status, 'pass', skills.detail);

  const missingClaudeSkills = repo(t, { files: skillFiles('.other/skills') });
  flagged(runtimeCheck(runChecks({ root: missingClaudeSkills, exec, only: 'harness' }), 'webui-skills'));
});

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

function agyRepo(t, files = {}) {
  isolate(t);
  const root = repo(t, { files: { 'agy-fake': '', ...files } });
  const config = { ...CONFIG, swarm: { checks: GATES, agyBin: path.join(root, 'agy-fake') } };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify(config));
  return root;
}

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
  runChecks({ root, exec: fake.exec, provider: 'antigravity', only: ['context', 'harness'] });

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

for (const [name, mode, id] of [
  ['a missing agy', { missing: true }, 'agent-cli'],
  ['a signed-out agy', { signedOut: true }, 'agent-signin'],
]) {
  void test(`antigravity health reports ${name} with a repair command`, (t) => {
    const root = agyRepo(t);
    const cli = runtimeCheck(agyChecks(root, agyExec(mode)), id);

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
  assert.match(skills.fix?.command ?? '', /(?:delamain|cli\.mjs"?) init\b.*--target antigravity/u);
});

void test('antigravity health reports a missing rules file with the command that writes it', (t) => {
  const root = agyRepo(t);
  const result = agyChecks(root);
  const [rules] = rulesProblems(result);

  assert.ok(rules, `no check reports AGENTS.md: ${listed(result.checks)}`);
  assert.match(rules.fix?.command ?? '', /(?:delamain|cli\.mjs"?) (?:init|setup)\b.*antigravity/u);
});

void test('claude health asks for no AGENTS.md', (t) => {
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const result = runChecks({ root, exec: recordExec().exec, only: ['context', 'harness'] });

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

const PER_PROVIDER = ['agent-cli', 'agent-signin', 'agent-definitions', 'webui-skills'];
const baseId = (c) => c.id.split('@')[0];
const providerTag = (c) => c.provider ?? c.id.split('@')[1];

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

function providersRepo(t, swarm) {
  const files = { 'agy-fake': '', ...skillFiles('.claude/skills'), ...skillFiles('.agents/skills') };
  const root = repo(t, { files });
  const config = { ...CONFIG, swarm: { checks: GATES, ...swarm } };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify(config));
  return root;
}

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

function bothRepo(t) {
  isolate(t);
  const root = providersRepo(t, {});
  const swarm = { checks: GATES, provider: 'claude', backup: 'antigravity', agyBin: path.join(root, 'agy-fake') };
  writeFileSync(path.join(root, 'docs/agents/board.json'), JSON.stringify({ ...CONFIG, swarm }));
  return root;
}

void test('a config naming claude and antigravity runs each per-provider check for both', (t) => {
  const root = bothRepo(t);
  const result = runChecks({ root, exec: bothExec().exec, only: 'harness' });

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

  const byDefault = runChecks({ root, exec: fake.exec, only: 'harness' });
  const agyDefault = tagged(byDefault, 'agent-cli', 'antigravity');
  assert.equal(agyDefault.status, 'fail', agyDefault.detail);
  assert.equal(agyDefault.blocking, false);
  assert.equal(byDefault.blocking, 0, listed(byDefault.checks));

  const onAgy = runChecks({ root, exec: fake.exec, only: 'harness', provider: 'antigravity' });
  const agyNamed = tagged(onAgy, 'agent-cli', 'antigravity');
  assert.equal(agyNamed.status, 'fail', agyNamed.detail);
  assert.equal(agyNamed.blocking, true);
  assert.ok(onAgy.blocking >= 1, listed(onAgy.checks));
});

const noCli = (cmd) => {
  throw failure(`${cmd}: command not found`);
};

void test('a failing default claude agent-cli still blocks under its own name', (t) => {
  bareMachine(t);
  const root = providersRepo(t, { provider: 'claude' });
  const result = runChecks({ root, exec: noCli, only: 'harness', provider: 'claude' });
  const cli = tagged(result, 'agent-cli', 'claude');
  assert.equal(cli.status, 'fail');
  assert.equal(cli.blocking, true);
  assert.ok(result.blocking >= 1);
});

void test('with only claude configured and agy not on PATH agy is one row that counts for nothing', (t) => {
  bareMachine(t);
  const root = providersRepo(t, { provider: 'claude' });
  const result = runChecks({ root, exec: bothExec({ agyOnPath: false }).exec, only: 'harness' });

  const agy = result.checks.filter((c) => providerTag(c) === 'antigravity');
  assert.deepEqual(
    agy.map((c) => [c.id, c.status, c.absent, c.optional]),
    [['agent-cli', 'skip', true, true]],
  );
  assert.match(agy[0].fix?.command ?? '', /antigravity/u);
  const harness = result.harnesses.find((h) => h.id === 'antigravity');
  assert.deepEqual([harness.required, harness.checked], [false, false]);
  for (const id of PER_PROVIDER) {
    tagged(result, id, 'claude');
  }
});

void test('each provider outcome is counted once', (t) => {
  const root = bothRepo(t);
  const result = runChecks({ root, exec: bothExec({ agyFails: true }).exec, only: 'harness' });
  const clis = result.checks.filter((c) => baseId(c) === 'agent-cli');
  assert.deepEqual(clis.map((c) => [providerTag(c), c.status]).toSorted(), [
    ['antigravity', 'fail'],
    ['claude', 'pass'],
  ]);
  const counted = result.checks.filter((c) => !c.optional && c.status !== 'skip');
  assert.equal(result.total, counted.length);
  assert.equal(result.done, counted.filter((c) => c.status === 'pass').length);
});

void test('PROVIDER_CHECKS still names the checks a named provider blocks on', () => {
  assert.ok(PROVIDER_CHECKS.includes('agent-cli'));
  assert.ok(PROVIDER_CHECKS.includes('webui-skills'));
});

void test('a claude CLI whose help lacks --permission-prompts fails agent-cli and says to update', (t) => {
  bareMachine(t);
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const { exec: base } = recordExec();
  const exec = (command, args = []) =>
    /claude/iu.test(String(command)) && args.includes('--help')
      ? 'Options:\n  --model <model>\n  --permission-mode <mode>\n  --permission-prompt-tool <tool>\n'
      : base(command, args);
  const cli = runtimeCheck(runChecks({ root, exec, only: 'harness' }), 'agent-cli');
  assert.equal(cli.status, 'fail', cli.detail);
  assert.match(cli.detail, /too old: it has no --permission-prompts\. Update Claude Code/u);
  assert.equal(cli.fix?.command, 'claude update', JSON.stringify(cli));
});

void test('a claude CLI whose help lists --permission-prompts passes agent-cli', (t) => {
  bareMachine(t);
  const root = repo(t, { files: skillFiles('.claude/skills') });
  const { exec: base } = recordExec();
  const exec = (command, args = []) =>
    /claude/iu.test(String(command)) && args.includes('--help')
      ? 'Options:\n  --permission-prompts <mode>\n  --permission-prompt-tool <tool>\n'
      : base(command, args);
  const cli = runtimeCheck(runChecks({ root, exec, only: 'harness' }), 'agent-cli');
  assert.equal(cli.status, 'pass', cli.detail);
});
