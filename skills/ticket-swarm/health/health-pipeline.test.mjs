import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULT_PIPELINE } from '../runner/pipeline.mjs';
import { CHECKS, runChecks, summarize } from './index.mjs';

// The check of the pipeline file is found by its id: it must contain "pipeline".
const check = CHECKS.find((c) => c.id.includes('pipeline'));

const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer'];

/** A valid pipeline: the default loop of today, with no `ladder` or `profiles`. */
const { ladder: _ladder, profiles: _profiles, ...VALID } = structuredClone(DEFAULT_PIPELINE);

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' });

/**
 * A git repo at a new temp folder, removed when the test `t` ends. `files` maps a path to its text. Each file is
 * committed, unless `commit` is false.
 */
function repo(t, { files = {}, commit = true, agents = AGENTS } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'pipeline-health-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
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
  const outcome = run(repo(t));
  assert.equal(outcome.status, 'pass');
  assert.match(outcome.detail, /default/u);
});

void test('the check is Swarm pipeline in the runtime group, blocking, with a file to open', (t) => {
  const root = repo(t);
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
  const outcome = run(
    repo(t, { files: { [PIPELINE]: json({ ...VALID, back: { to: 'nope', who: 'roles-in-findings' } }) } }),
  );
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
  assert.match(outcome.detail, /back\.to/u);
});

void test('a file that is not JSON: blocking fail', (t) => {
  const outcome = run(repo(t, { files: { [PIPELINE]: '{ "stages": [' } }));
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
});

void test('an agent definition the file names is missing: blocking fail', (t) => {
  const agents = AGENTS.filter((name) => name !== 'swarm-reviewer');
  const outcome = run(repo(t, { files: { [PIPELINE]: json(VALID) }, agents }));
  assert.equal(outcome.status, 'fail');
  assert.equal(check.blocking, true);
  assert.match(outcome.detail, /swarm-reviewer/u);
});

void test('a valid, committed pipeline with every agent present: pass', (t) => {
  assert.equal(run(repo(t, { files: { [PIPELINE]: json(VALID) } })).status, 'pass');
});

void test('a valid pipeline file that is not committed: warn, not blocking', (t) => {
  const outcome = run(repo(t, { files: { [PIPELINE]: json(VALID) }, commit: false }));
  assert.equal(outcome.status, 'warn');
  assert.equal(summarize([{ ...check, ...outcome }]).blocking, 0);
});

void test('a committed pipeline file edited after the commit: warn', (t) => {
  const root = repo(t, { files: { [PIPELINE]: json(VALID) } });
  writeFileSync(path.join(root, PIPELINE), `${json(VALID)}\n`);
  assert.equal(run(root).status, 'warn');
});
