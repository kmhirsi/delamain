import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CHECKS, runChecks, summarize } from './index.mjs';

// The check of the pipeline file is found by its id: it must contain "pipeline".
const check = CHECKS.find((c) => c.id.includes('pipeline'));

const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer'];

/** A valid pipeline: the loop of today, with no `ladder` or `profiles`. */
const VALID = {
  version: 1,
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    {
      id: 'merge',
      kind: 'merge',
      order: ['base', 'coder', 'tester'],
      conflict: 'owner',
      resolver: 'swarm-merger',
    },
    { id: 'gates', kind: 'gates', commands: [], rerun: [], fail: 'soft' },
    {
      id: 'review',
      kind: 'review',
      agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }],
      splitAbove: 4000,
      fail: 'hard',
    },
    { id: 'land', kind: 'land' },
  ],
  back: { to: 'build', who: 'roles-in-findings' },
};

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' });

/** A git repo at a new temp folder. `files` maps a path to its text. Each file is committed, unless `commit` is false. */
function repo({ files = {}, commit = true, agents = AGENTS }) {
  const root = mkdtempSync(path.join(tmpdir(), 'pipeline-health-'));
  git(root, ['init', '-q']);
  for (const name of agents) {
    mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), `# ${name}\n`);
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  if (commit) {
    git(root, ['add', '-A']);
    git(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--no-verify', '-m', 'init']);
  }
  return root;
}

const exec = (root) => (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });

/** The outcome of the pipeline check in the repo `root`. */
function run(root) {
  assert.ok(check, 'a health check with "pipeline" in its id is registered in health/index.mjs');
  return check.run(root, { exec: exec(root) });
}

const PIPELINE = 'docs/agents/pipeline.json';
const json = (value) => JSON.stringify(value, null, 2);

void test('no pipeline file: pass, the default', (t) => {
  const root = repo({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outcome = run(root);
  assert.equal(outcome.status, 'pass');
  assert.match(outcome.detail, /default/u);
});

void test('the check is Swarm pipeline in the runtime group, blocking, with a file to open', (t) => {
  const root = repo({});
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = runChecks({ root, exec: exec(root), only: 'pipeline-file' });
  assert.equal(result.checks.length, 1);
  const [found] = result.checks;
  assert.equal(found.group, 'runtime');
  assert.equal(found.title, 'Swarm pipeline');
  assert.equal(found.blocking, true);
  assert.equal(found.detail, 'default pipeline');
  assert.ok(found.fix?.open, JSON.stringify(found));
});

void test('an invalid pipeline file: blocking fail that names the field', (t) => {
  const root = repo({
    files: { [PIPELINE]: json({ ...VALID, back: { to: 'nope', who: 'roles-in-findings' } }) },
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outcome = run(root);
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
  assert.match(outcome.detail, /back\.to/u);
});

void test('a file that is not JSON: blocking fail', (t) => {
  const root = repo({ files: { [PIPELINE]: '{ "stages": [' } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outcome = run(root);
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
});

void test('an agent definition the file names is missing: blocking fail', (t) => {
  const root = repo({
    files: { [PIPELINE]: json(VALID) },
    agents: AGENTS.filter((name) => name !== 'swarm-reviewer'),
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outcome = run(root);
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
  assert.match(outcome.detail, /swarm-reviewer/u);
});

void test('a valid, committed pipeline with every agent present: pass', (t) => {
  const root = repo({ files: { [PIPELINE]: json(VALID) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(run(root).status, 'pass');
});

void test('a valid pipeline file that is not committed: warn, not blocking', (t) => {
  const root = repo({ files: { [PIPELINE]: json(VALID) }, commit: false });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outcome = run(root);
  assert.equal(outcome.status, 'warn');
  assert.equal(summarize([{ ...check, ...outcome }]).blocking, 0);
});

void test('a committed pipeline file edited after the commit: warn', (t) => {
  const root = repo({ files: { [PIPELINE]: json(VALID) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, PIPELINE), `${json(VALID)}\n`);
  assert.equal(run(root).status, 'warn');
});

const BOARD = 'docs/agents/board.json';
const FULL_SHOT =
  'node shot.mjs --out {out} --view {view} --width {width} --theme {theme} --fixture {fixture} --probe {probe}';

/** The ui-check row of the repo `root`, from the health run. */
function uiRow(root) {
  const health = runChecks({ root, exec: exec(root), only: 'ui-check' });
  assert.equal(health.checks.length, 1, JSON.stringify(health.checks));
  return health.checks[0];
}

void test('the ui-check row is Swarm UI check in the runtime group, not blocking, with board.json to open', (t) => {
  const root = repo({ files: { [BOARD]: json({ swarm: { shot: FULL_SHOT } }) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const found = uiRow(root);
  assert.equal(found.id, 'ui-check');
  assert.equal(found.group, 'runtime');
  assert.equal(found.title, 'Swarm UI check');
  assert.equal(found.blocking, false);
});

void test('ui-check: pass when swarm.shot has all six placeholders', (t) => {
  const root = repo({ files: { [BOARD]: json({ swarm: { shot: FULL_SHOT } }) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(uiRow(root).status, 'pass');
});

void test('ui-check: warn naming the missing placeholders, and it does not block', (t) => {
  const root = repo({ files: { [BOARD]: json({ swarm: { shot: 'node shot.mjs --out {out} --view {view}' } }) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const found = uiRow(root);
  assert.equal(found.status, 'warn', JSON.stringify(found));
  assert.match(found.detail, /\{width\}/u);
  assert.match(found.detail, /\{probe\}/u);
  assert.equal(found.fix?.open, BOARD, JSON.stringify(found));
  const health = runChecks({ root, exec: exec(root), only: 'ui-check' });
  assert.equal(health.blocking, 0, JSON.stringify(health));
});

void test('ui-check: warn when the repo has no swarm.shot at all', (t) => {
  const root = repo({ files: { [BOARD]: json({ swarm: {} }) } });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const found = uiRow(root);
  assert.equal(found.status, 'warn', JSON.stringify(found));
  assert.equal(found.blocking, false);
});
