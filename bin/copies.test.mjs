import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { editedAgents, ownCopies, skillCopies } from '../skills/ticket-swarm/health/runtime/copies.mjs';
import { agentDefinitions, runtimeChecks } from '../skills/ticket-swarm/health/runtime/runtime.mjs';
import { runCopies, takeOut } from './copies.mjs';
import { runInit } from './init.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_')) {
    Reflect.deleteProperty(process.env, name);
  }
}

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const quiet = { log: () => {}, nextSteps: false, hasCli: () => true, checkGhAuth: () => ({ ok: true }) };
const SKILL = '.claude/skills/update-gh-board/SKILL.md';
const CODER = '.claude/agents/swarm-coder.md';
const TESTER = '.claude/agents/swarm-tester.md';

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    encoding: 'utf8',
  });

const commit = (root, words) => {
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '--no-verify', '-m', words);
};

const touch = (root, file) => appendFileSync(path.join(root, file), '\nchanged\n');

function temp(t, name) {
  const dir = mkdtempSync(path.join(tmpdir(), `copies-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

function repo(t) {
  const root = temp(t, 'repo');
  git(root, 'init', '--quiet');
  for (const name of ['ticket-swarm', 'update-gh-board']) {
    mkdirSync(path.join(root, '.claude', 'skills', name), { recursive: true });
    cpSync(path.join(PKG_ROOT, 'skills', name, 'SKILL.md'), path.join(root, '.claude', 'skills', name, 'SKILL.md'));
  }
  cpSync(path.join(PKG_ROOT, 'agents'), path.join(root, '.claude', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'skills', 'mine'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'skills', 'mine', 'SKILL.md'), '# Mine\n');
  touch(root, CODER);
  commit(root, 'copies');
  touch(root, TESTER);
  commit(root, 'my own tester');
  return root;
}

const skillsRow = (root) => runtimeChecks.find((one) => one.id === 'webui-skills').run(root, { provider: 'claude' });

void test('copies in git are a choice, until they are taken out or kept on purpose', (t) => {
  const root = repo(t);
  const { status, detail, choice, fix } = ownCopies(root);
  assert.equal(status, 'warn');
  assert.match(detail, /^11 files of Delamain in git, from another version/u);
  assert.deepEqual([choice.files, choice.changes, choice.old], [11, 2, true]);
  assert.match(fix.command, /copies out --root/u);
  assert.match(choice.keep, /linguist-generated/u);
  writeFileSync(path.join(root, '.gitattributes'), '.claude/skills/** linguist-generated\n');
  assert.equal(ownCopies(root).status, 'pass');
  assert.equal(ownCopies(temp(t, 'none')).status, 'skip');
});

void test('an agent the owner changed is told apart from an old copy', (t) => {
  const root = repo(t);
  assert.deepEqual(editedAgents(root), [TESTER]);
  const agents = agentDefinitions(root, { provider: 'claude' });
  assert.equal(agents.status, 'warn');
  assert.match(agents.detail, /^1 of 9 from another version of Delamain: swarm-coder$/u);
  assert.match(agents.fix.command, /init --target claude --force/u);
});

void test('Health names the skills of another version, and passes once they are updated', (t) => {
  const root = repo(t);
  touch(root, SKILL);
  const { old, missing } = skillCopies(root, '.claude');
  assert.deepEqual(old, ['ticket-swarm', 'update-gh-board']);
  assert.ok(missing.includes('grilling'));
  runInit(['--force', '--root', root], quiet);
  const row = skillsRow(root);
  assert.equal(row.status, 'pass', row.detail);
  assert.match(row.detail, /^\d+ of \d+ in \.claude\/skills, version /u);
  assert.equal(agentDefinitions(root, { provider: 'claude' }).status, 'pass');
  assert.deepEqual(editedAgents(root), [TESTER], 'an update keeps the agent the owner changed');
  rmSync(path.join(root, '.claude', 'skills', 'wizard'), { recursive: true });
  assert.match(skillsRow(root).detail, /^1 of \d+ are missing\. Delamain here is /u);
});

void test('copies out puts the skills at home, and leaves what is not a copy', (t) => {
  const [root, home] = [repo(t), temp(t, 'home')];
  writeFileSync(path.join(root, 'package.json'), '{"scripts":{"swarm":"node .claude/skills/ticket-swarm/swarm.mjs"}}');
  commit(root, 'a script');
  const asked = [];
  const init = (argv, deps) => {
    asked.push([argv, deps.home]);
    mkdirSync(path.join(home, '.claude', 'skills', 'ticket-swarm'), { recursive: true });
    writeFileSync(path.join(home, '.claude', 'skills', 'ticket-swarm', 'SKILL.md'), '# Swarm');
  };
  const done = takeOut(root, { ...quiet, home, init });
  assert.deepEqual(done, { files: 10, kept: [TESTER], named: ['package.json'] });
  assert.deepEqual(asked, [[['--global', '--target', 'claude'], home]]);
  assert.ok(!existsSync(path.join(root, SKILL)));
  assert.ok(existsSync(path.join(root, '.claude', 'skills', 'mine', 'SKILL.md')));
  assert.match(git(root, 'diff', '--cached', '--name-status'), /^D\t\.claude\/agents\/swarm-coder\.md$/mu);
  assert.equal(ownCopies(root).status, 'skip');
  assert.equal(takeOut(root, { ...quiet, home, init }).files, 0);
});

void test('copies out refuses while a copy has changes that are not committed', (t) => {
  const root = repo(t);
  touch(root, SKILL);
  assert.throws(() => takeOut(root, { ...quiet, home: temp(t, 'home') }), /not committed/u);
  assert.ok(existsSync(path.join(root, SKILL)));
  const lines = [];
  assert.equal(runCopies(['--help'], { log: (line) => lines.push(line) }), null);
  assert.match(lines[0], /delamain copies out/u);
});
