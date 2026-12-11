import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_PIPELINE, defaultPipeline, loadPipeline, resolvePipeline, validatePipeline } from './pipeline.mjs';

const SWARM = fileURLToPath(new URL('../../swarm.mjs', import.meta.url));
const SCHEMA = new URL('pipeline.schema.json', import.meta.url);
const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer', 'swarm-optimizer'];

/** A temp git repo with a board.json (`swarm` block) and the swarm agent definitions. */
function tempRepo(t, swarm = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-pipeline-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm }));
  for (const name of AGENTS) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `---\nname: ${name}\n---\n`);
  }
  return root;
}

function writePipeline(root, pipeline) {
  const text = typeof pipeline === 'string' ? pipeline : JSON.stringify(pipeline, null, 2);
  writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), text);
}

const copy = () => structuredClone(DEFAULT_PIPELINE);
const stage = (p, kind) => p.stages.find((s) => s.kind === kind);
const kinds = (p) => p.stages.map((s) => s.kind);
const roles = (p) => stage(p, 'work').agents.map((a) => a.role);
const worker = (role) => ({ role, agent: 'swarm-coder', owns: 'source' });

/** Assert that `p` has an error whose `field` matches. */
function assertWrong(p, root, field) {
  const errors = validatePipeline(p, root);
  assert.ok(
    errors.some((e) => field.test(e.field)),
    `no error on a field ${field}: ${JSON.stringify(errors)}`,
  );
  for (const e of errors) {
    assert.equal(typeof e.field, 'string');
    assert.ok(e.message, 'each error has a message');
  }
}

const cli = (root, ...args) =>
  spawnSync(process.execPath, [SWARM, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, CLAUDE_BIN: process.execPath, GH_TOKEN: 'invalid' },
  });

void test('the default pipeline describes the loop of today', (t) => {
  const root = tempRepo(t);
  const k = kinds(DEFAULT_PIPELINE);
  assert.equal(DEFAULT_PIPELINE.version, 1);
  assert.deepEqual(k.slice(0, 2), ['work', 'merge']);
  assert.equal(k.at(-1), 'land');
  assert.ok(k.includes('review'));
  assert.deepEqual(roles(DEFAULT_PIPELINE), ['coder', 'tester']);
  assert.deepEqual(
    stage(DEFAULT_PIPELINE, 'work').agents.map((a) => a.agent),
    ['swarm-coder', 'swarm-tester'],
  );
  assert.equal(stage(DEFAULT_PIPELINE, 'merge').resolver, 'swarm-merger');
  assert.deepEqual(
    stage(DEFAULT_PIPELINE, 'review').agents.map((a) => a.agent),
    ['swarm-reviewer'],
  );
  assert.deepEqual(validatePipeline(DEFAULT_PIPELINE, root), []);
});

void test('the schema file is JSON and describes version and stages', () => {
  const { properties } = JSON.parse(readFileSync(SCHEMA, 'utf8'));
  assert.ok(properties.version && properties.stages);
});

void test('a repo with no file loads the default', (t) => {
  const p = loadPipeline(tempRepo(t));
  assert.deepEqual([...kinds(p).slice(0, 2), kinds(p).at(-1)], ['work', 'merge', 'land']);
  assert.deepEqual(roles(p), ['coder', 'tester']);
  assert.equal(p.ladder.softFailsPerTier, 2);
});

void test('loadPipeline reads docs/agents/pipeline.json', (t) => {
  const root = tempRepo(t);
  const file = copy();
  stage(file, 'work').agents = [worker('writer')];
  writePipeline(root, file);
  assert.deepEqual(roles(loadPipeline(root)), ['writer']);
});

const OLD = {
  checks: ['npm run one', 'npm run two'],
  rerun: ['npm run two'],
  gateFailsPerTier: 5,
  roleModels: { merger: 'opus' },
};

void test('the old board.json keys are used when there is no file', (t) => {
  const root = tempRepo(t, OLD);
  const p = loadPipeline(root);
  const gates = stage(p, 'gates');
  assert.deepEqual(gates.commands, OLD.checks);
  const lists = Object.entries(gates).filter(([key, v]) => key !== 'commands' && isDeepStrictEqual(v, OLD.rerun));
  assert.equal(lists.length, 1, `the gates stage keeps the rerun commands: ${JSON.stringify(gates)}`);
  assert.equal(p.ladder.softFailsPerTier, 5);
  assert.equal(p.ladder.pin.merger, 'opus');
  assert.deepEqual(validatePipeline(p, root), []);
  assert.notDeepEqual(DEFAULT_PIPELINE.ladder, p.ladder, 'loading does not change DEFAULT_PIPELINE');
});

void test('with swarm.ticketChecks, the default gates stage runs them and keeps the rerun commands', (t) => {
  const sw = { ...OLD, ticketChecks: ['npm run unit'] };
  const gates = stage(loadPipeline(tempRepo(t, sw)), 'gates');
  assert.deepEqual(gates.commands, ['npm run unit']);
  assert.deepEqual(gates.rerun, OLD.rerun);
  assert.deepEqual(stage(defaultPipeline(sw), 'gates').commands, ['npm run unit']);
  assert.deepEqual(stage(defaultPipeline(OLD), 'gates').commands, OLD.checks);
});

void test('a pipeline file takes ticketChecks only for a gates stage with no commands of its own', (t) => {
  const sw = { ...OLD, ticketChecks: ['npm run unit'] };
  const commandsOf = (commands) => {
    const root = tempRepo(t, sw);
    const file = copy();
    file.stages = file.stages.filter((s) => s.kind !== 'gates');
    file.stages.splice(2, 0, { id: 'gates', kind: 'gates', ...(commands && { commands }), fail: 'soft' });
    writePipeline(root, file);
    return stage(loadPipeline(root), 'gates').commands;
  };
  assert.deepEqual(commandsOf(['npm run mine']), ['npm run mine']);
  assert.deepEqual(commandsOf(), ['npm run unit']);
});

void test('the old ladder keys fill a file that has none', (t) => {
  const root = tempRepo(t, OLD);
  const file = copy();
  delete file.ladder;
  writePipeline(root, file);
  const p = loadPipeline(root);
  assert.equal(p.ladder.softFailsPerTier, 5);
  assert.equal(p.ladder.pin.merger, 'opus');
});

void test('the values of the file win over the old keys', (t) => {
  const root = tempRepo(t, OLD);
  const file = copy();
  file.stages = file.stages.filter((s) => s.kind !== 'gates');
  file.stages.splice(2, 0, { id: 'gates', kind: 'gates', commands: ['npm run mine'], fail: 'soft' });
  file.ladder = { ...file.ladder, softFailsPerTier: 3, pin: { merger: 'sonnet' } };
  writePipeline(root, file);
  const p = loadPipeline(root);
  assert.deepEqual(stage(p, 'gates').commands, ['npm run mine']);
  assert.equal(p.ladder.softFailsPerTier, 3);
  assert.equal(p.ladder.pin.merger, 'sonnet');
});

void test('work is first, merge second, land last', (t) => {
  const root = tempRepo(t);
  const moves = [
    (s) => s.splice(0, 2, s[1], s[0]), // work not first
    (s) => s.splice(-1, 0, ...s.splice(1, 1)), // merge not second
    (s) => s.push(...s.splice(-2, 1)), // land not last
  ];
  for (const move of moves) {
    const p = copy();
    move(p.stages);
    assertWrong(p, root, /stages|kind/u);
  }
});

void test('work, merge and land appear once each', (t) => {
  const root = tempRepo(t);
  for (const kind of ['work', 'merge', 'land']) {
    const missing = copy();
    missing.stages = missing.stages.filter((s) => s.kind !== kind);
    assertWrong(missing, root, /stages|kind/u);
    const twice = copy();
    twice.stages.splice(-1, 0, { ...structuredClone(stage(twice, kind)), id: `second-${kind}` });
    assertWrong(twice, root, /stages|kind/u);
  }
});

void test('an unknown stage kind is wrong', (t) => {
  const p = copy();
  p.stages.splice(-1, 0, { id: 'x', kind: 'deploy' });
  assertWrong(p, tempRepo(t), /stages|kind/u);
});

void test('at least one review stage is needed', (t) => {
  const p = copy();
  p.stages = p.stages.filter((s) => s.kind !== 'review');
  assertWrong(p, tempRepo(t), /stages|review/u);
});

void test('gates are optional, and a second review is allowed', (t) => {
  const root = tempRepo(t);
  const p = copy();
  p.stages = p.stages.filter((s) => s.kind !== 'gates');
  const agents = [{ role: 'second-reviewer', agent: 'swarm-reviewer' }];
  const second = { ...structuredClone(stage(p, 'review')), id: 'second-review', agents };
  p.stages.splice(-1, 0, second);
  assert.deepEqual(validatePipeline(p, root), []);
});

/** The default with `n` workers; the merge order stays in step with the roles. */
function withWorkers(n) {
  const p = copy();
  const names = Array.from({ length: n }, (_, i) => `w${i}`);
  stage(p, 'work').agents = names.map((name) => worker(name));
  stage(p, 'merge').order = ['base', ...names];
  delete p.profiles;
  delete p.ladder;
  return p;
}

void test('the work stage has 1 to 4 workers', (t) => {
  const root = tempRepo(t);
  assert.deepEqual(validatePipeline(withWorkers(1), root), []);
  assert.deepEqual(validatePipeline(withWorkers(4), root), []);
  assertWrong(withWorkers(0), root, /agents/u);
  assertWrong(withWorkers(5), root, /agents/u);
});

void test('worker roles are unique', (t) => {
  const p = copy();
  stage(p, 'work').agents[1].role = 'coder';
  assertWrong(p, tempRepo(t), /role|agents/u);
});

void test('each agent definition must exist', (t) => {
  const root = tempRepo(t);
  const breaks = [
    (p) => (stage(p, 'work').agents[0].agent = 'no-such-agent'),
    (p) => (stage(p, 'merge').resolver = 'no-such-agent'),
    (p) => (stage(p, 'review').agents[0].agent = 'no-such-agent'),
  ];
  for (const [i, breakIt] of breaks.entries()) {
    const p = copy();
    breakIt(p);
    assertWrong(p, root, [/agent/u, /resolver/u, /agent/u][i]);
  }
});

void test('run settings of known agents are valid, in the file and in a unit', (t) => {
  const root = tempRepo(t);
  const p = copy();
  p.agents = {
    'swarm-coder': {
      provider: 'antigravity',
      autocompact: 200_000,
      budgetUsd: 3,
      tokenCap: 800_000,
      timeoutMin: 45,
      attempts: 2,
      atCap: 'optimizer',
      afterKeep: 'raise',
      permissionMode: 'auto',
      tools: ['Bash', 'Read'],
      allow: ['Bash(npm run test:unit:*)'],
      deny: ['Bash(npm install:*)'],
      mcp: ['cocoindex-code'],
      staticPrompt: true,
    },
    'swarm-reviewer': { autocompact: 'auto', budgetUsd: 0.5 },
    // Not in a stage: it has a file in `.claude/agents/`.
    'swarm-optimizer': { atCap: 'stop' },
    'swarm-merger': { atCap: 'ask', mcp: [] },
    // A skill: it has no file.
    orchestrator: { atCap: 'climb' },
  };
  p.profiles = {
    light: {
      remove: ['tester'],
      settings: { 'swarm-coder': { budgetUsd: 1, atCap: 'climb' }, 'swarm-merger': {} },
    },
  };
  assert.deepEqual(validatePipeline(p, root), []);
});

void test('a unit can set the run settings of an agent that only it uses', (t) => {
  const root = tempRepo(t);
  const p = copy();
  const reviewer = { role: 'second', agent: 'swarm-optimizer' };
  p.profiles = {
    two: { agents: { review: [reviewer] }, settings: { 'swarm-optimizer': { timeoutMin: 10 } } },
  };
  assert.deepEqual(validatePipeline(p, root), []);
});

void test('run settings name an agent of the pipeline or a definition file', (t) => {
  const root = tempRepo(t);
  const top = { ...copy(), agents: { 'swarm-nobody': { attempts: 1 } } };
  const errors = validatePipeline(top, root);
  assert.deepEqual(
    errors.map((e) => e.field),
    ['agents.swarm-nobody'],
  );
  assert.match(errors[0].message, /\.claude\/agents\/swarm-nobody\.md/u);
  const unit = copy();
  unit.profiles = { light: { remove: ['tester'], settings: { 'swarm-nobody': {} } } };
  assert.deepEqual(
    validatePipeline(unit, root).map((e) => e.field),
    ['profiles.light.settings.swarm-nobody'],
  );
});

void test('the optimizer, the merger and the orchestrator cannot go to the optimizer at a cap', (t) => {
  const root = tempRepo(t);
  for (const name of ['swarm-optimizer', 'swarm-merger', 'orchestrator']) {
    const top = { ...copy(), agents: { [name]: { atCap: 'optimizer' } } };
    assert.deepEqual(
      validatePipeline(top, root).map((e) => e.field),
      [`agents.${name}.atCap`],
    );
    const unit = copy();
    unit.profiles = { light: { remove: ['tester'], settings: { [name]: { atCap: 'optimizer' } } } };
    assert.deepEqual(
      validatePipeline(unit, root).map((e) => e.field),
      [`profiles.light.settings.${name}.atCap`],
    );
  }
});

void test('the resolver of the merge stage cannot go to the optimizer at a cap', (t) => {
  const root = tempRepo(t);
  const p = copy();
  stage(p, 'merge').resolver = 'swarm-tester';
  p.agents = { 'swarm-tester': { atCap: 'optimizer' } };
  assertWrong(p, root, /^agents\.swarm-tester\.atCap$/u);
});

void test('each wrong value of a run setting is named', (t) => {
  const root = tempRepo(t);
  const wrong = {
    provider: 'gemini',
    autocompact: 50_000,
    budgetUsd: 0,
    tokenCap: 0,
    timeoutMin: 1.5,
    attempts: 6,
    atCap: 'retry',
    afterKeep: 'ask',
    permissionMode: 'bypassPermissions',
    tools: 'Bash',
    allow: [1],
    deny: [''],
    mcp: {},
    staticPrompt: 'yes',
    model: 'opus',
  };
  for (const [key, value] of Object.entries(wrong)) {
    const p = { ...copy(), agents: { 'swarm-coder': { [key]: value } } };
    const fields = validatePipeline(p, root).map((e) => e.field);
    assert.equal(fields.length, 1, `${key}: ${JSON.stringify(fields)}`);
    assert.ok(fields[0].startsWith(`agents.swarm-coder.${key}`), `${key}: ${fields[0]}`);
  }
  for (const [key, value] of [
    ['autocompact', 'off'],
    ['autocompact', 150_000.5],
    ['budgetUsd', '3'],
    ['budgetUsd', -1],
  ]) {
    const p = copy();
    p.profiles = { light: { remove: ['tester'], settings: { 'swarm-coder': { [key]: value } } } };
    assert.deepEqual(
      validatePipeline(p, root).map((e) => e.field),
      [`profiles.light.settings.swarm-coder.${key}`],
    );
  }
  assertWrong({ ...copy(), agents: [] }, root, /^agents$/u);
  assertWrong({ ...copy(), agents: { 'swarm-coder': 'fast' } }, root, /^agents\.swarm-coder$/u);
});

void test('a wrong version is named', (t) => {
  assertWrong({ ...copy(), version: 99 }, tempRepo(t), /version/u);
});

void test('Tests: none resolves to a pipeline with no tester', () => {
  const before = copy();
  const p = resolvePipeline(DEFAULT_PIPELINE, { number: 1, body: 'Do it.\n\nTests: none\n', labels: [] });
  assert.deepEqual(roles(p), ['coder']);
  assert.deepEqual(DEFAULT_PIPELINE, before);
  const whole = resolvePipeline(DEFAULT_PIPELINE, { number: 2, body: 'Do it.', labels: [] });
  assert.deepEqual(roles(whole), ['coder', 'tester']);
});

void test('swarm.mjs pipeline show prints the default in a repo with no file', (t) => {
  const r = cli(tempRepo(t, OLD), 'pipeline', 'show');
  assert.equal(r.status, 0, r.stderr);
  for (const word of ['work', 'merge', 'gates', 'review', 'land', 'swarm-coder', 'swarm-tester', 'swarm-reviewer']) {
    assert.ok(r.stdout.includes(word), `show prints ${word}`);
  }
  assert.ok(r.stdout.includes('npm run one'), 'show prints the gates of board.json');
});

void test('swarm.mjs pipeline check passes with no file and with a valid file', (t) => {
  const root = tempRepo(t);
  const none = cli(root, 'pipeline', 'check');
  assert.equal(none.status, 0, none.stderr);
  writePipeline(root, copy());
  const valid = cli(root, 'pipeline', 'check');
  assert.equal(valid.status, 0, valid.stderr);
});

void test('swarm.mjs pipeline check names the wrong field and exits non-zero', (t) => {
  const root = tempRepo(t);
  const p = copy();
  writePipeline(root, Object.assign(p, { version: 99 }));
  const r = cli(root, 'pipeline', 'check');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /version/u);
  stage(p, 'work').agents[0].agent = 'no-such-agent';
  p.version = 1;
  writePipeline(root, p);
  const agent = cli(root, 'pipeline', 'check');
  assert.notEqual(agent.status, 0);
  assert.match(agent.stdout + agent.stderr, /agents\W.*agent|no-such-agent/u);
});

void test('swarm.mjs pipeline check rejects a file that is not JSON', (t) => {
  const root = tempRepo(t);
  writePipeline(root, '{ "version": 1,');
  const r = cli(root, 'pipeline', 'check');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /pipeline\.json|JSON/u);
});

void test('swarm.mjs run refuses an invalid file before any agent starts', (t) => {
  const root = tempRepo(t);
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '--no-verify', '-m', 'init'],
    { cwd: root },
  );
  writePipeline(root, { ...copy(), version: 99 });
  const r = cli(root, 'run', '200', '--no-install');
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /version/u);
  assert.doesNotMatch(r.stdout, /START parent/u);
  const worktrees = execFileSync('git', ['worktree', 'list'], { cwd: root, encoding: 'utf8' });
  assert.equal(worktrees.trim().split('\n').length, 1);
});
