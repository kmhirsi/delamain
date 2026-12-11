// The definitions a run's base branch adds: a real git repo, no runner.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { agentFile } from '../../agent-streams/agent-files/agent-files.mjs';
import { agentRootsOf, followBase, withBaseUnits } from './base-defs.mjs';
import { DEFAULT_PIPELINE } from './pipeline.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function write(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
}

const AGENT = '---\nname: x\n---\nfake\n';

/** A unit that adds a review by `agent`. */
const unitOf = (agent) => ({
  add: [
    { after: 'review', stage: { id: 'demo-review', kind: 'review', agents: [{ role: 'demo', agent }], fail: 'hard' } },
  ],
});

const pipelineWith = (profiles) => ({ ...structuredClone(DEFAULT_PIPELINE), profiles });

/** A repo on `main` with the swarm agents, and a branch `base` that adds `files`. */
function repo(t, files) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'base-defs-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  write(root, '.gitignore', '.claude/\n');
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    write(root, `agents/swarm-${role}.md`, AGENT);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'main');
  git(root, 'checkout', '-q', '-b', 'base');
  for (const [rel, text] of Object.entries(files)) {
    write(root, rel, text);
  }
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base adds');
  git(root, 'checkout', '-q', 'main');
  return { root, dir: path.join(root, '.claude', 'swarm'), sw: {} };
}

const FILES = {
  'agents/swarm-demo.md': AGENT,
  'docs/agents/pipeline.json': JSON.stringify(pipelineWith({ demo: unitOf('swarm-demo') })),
};

test('the units and agents of the base join the run, once per base head', (t) => {
  const at = repo(t, FILES);
  const state = { base: 'base', pipeline: pipelineWith({}), tickets: {} };
  assert.equal(agentFile(agentRootsOf(state, at), 'swarm-demo'), null, 'the main checkout has no such agent');
  assert.deepEqual(followBase(state, at), ['pipeline: unit demo from base']);
  assert.deepEqual(Object.keys(state.pipeline.profiles), ['demo']);
  assert.equal(state.defsHead, git(at.root, 'rev-parse', 'base'));
  const file = agentFile(agentRootsOf(state, at), 'swarm-demo');
  assert.equal(readFileSync(file, 'utf8'), AGENT);
  assert.deepEqual(followBase(state, at), [], 'a known head adds nothing again');
});

test('a unit of the run keeps its own definition', (t) => {
  const at = repo(t, FILES);
  const own = unitOf('swarm-reviewer');
  const state = { base: 'base', pipeline: pipelineWith({ demo: own }), tickets: {} };
  assert.deepEqual(followBase(state, at), []);
  assert.deepEqual(state.pipeline.profiles.demo, own);
});

test('a unit with an unknown agent adds nothing and says why', (t) => {
  const at = repo(t, { 'docs/agents/pipeline.json': JSON.stringify(pipelineWith({ demo: unitOf('swarm-none') })) });
  const copy = pipelineWith({});
  const state = { base: 'base', pipeline: copy, tickets: {} };
  const [line, ...rest] = followBase(state, at);
  assert.match(line, /^pipeline: no unit of base added: .*swarm-none/u);
  assert.deepEqual(rest, []);
  assert.equal(state.pipeline, copy);
});

test('a state with no copy keeps the default pipeline but finds the agents', (t) => {
  const at = repo(t, FILES);
  const state = { base: 'base', tickets: {} };
  assert.deepEqual(followBase(state, at), []);
  assert.equal(state.pipeline, undefined);
  assert.ok(agentFile(agentRootsOf(state, at), 'swarm-demo'));
});

test('a base that does not resolve changes nothing', (t) => {
  const at = repo(t, FILES);
  const state = { base: 'parent/none', pipeline: pipelineWith({}), tickets: {} };
  assert.deepEqual(followBase(state, at), []);
  assert.equal(state.defsHead, undefined);
  assert.equal(agentRootsOf(state, at), at.root);
});

test('a removed snapshot is made again', (t) => {
  const at = repo(t, FILES);
  const state = { base: 'base', pipeline: pipelineWith({}), tickets: {} };
  followBase(state, at);
  rmSync(path.join(at.dir, 'defs'), { recursive: true, force: true });
  const [, snap] = agentRootsOf(state, at);
  assert.ok(existsSync(path.join(snap, 'agents', 'swarm-demo.md')));
});

test('withBaseUnits with no base file adds nothing', () => {
  const copy = pipelineWith({});
  assert.deepEqual(withBaseUnits(copy, null, []), { pipeline: copy, added: [], errors: [] });
});
