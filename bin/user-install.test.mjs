import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runInit } from './init.mjs';
import { runSetup } from './setup.mjs';
import { recordUserInstall, refreshUserInstall } from './user-install.mjs';

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-user-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
}

const quiet = {
  hasCli: () => true,
  findClaude: () => 'claude',
  findAgy: () => 'agy',
  checkGhAuth: () => ({ ok: true }),
};

function setup(t) {
  const home = tempDir(t);
  const pkgRoot = tempDir(t);
  write(pkgRoot, { 'skills/one/SKILL.md': 'one v2', 'skills/two/SKILL.md': 'two v2', 'agents/swarm-a.md': 'a v2' });
  const old = {
    '.claude/skills/one/SKILL.md': 'one v1',
    '.claude/skills/two/SKILL.md': 'two v1',
    '.claude/agents/swarm-a.md': 'a v1',
    '.claude/skills/theirs/SKILL.md': 'theirs',
  };
  write(home, old);
  const written = ['.claude/skills/one', '.claude/skills/two', '.claude/agents/swarm-a.md'];
  recordUserInstall({ version: '0.2.9', written, home });
  const logs = [];
  const read = (rel) => readFileSync(path.join(home, rel), 'utf8');
  return {
    read,
    logs,
    home,
    refresh: (version) => refreshUserInstall({ version, home, pkgRoot, log: (l) => logs.push(l) }),
  };
}

void test('a newer Delamain updates the skills it installed, and nothing else', (t) => {
  const { read, refresh } = setup(t);
  assert.deepEqual(refresh('0.2.10'), { updated: 3, edited: [] });
  assert.equal(read('.claude/skills/one/SKILL.md'), 'one v2');
  assert.equal(read('.claude/agents/swarm-a.md'), 'a v2');
  assert.equal(read('.claude/skills/theirs/SKILL.md'), 'theirs');
  assert.equal(refresh('0.2.10'), null);
});

void test('a skill the user changed is kept and named', (t) => {
  const { read, refresh, logs, home } = setup(t);
  write(home, { '.claude/skills/two/SKILL.md': 'my own' });
  assert.deepEqual(refresh('0.3.0').edited, ['.claude/skills/two']);
  assert.equal(read('.claude/skills/two/SKILL.md'), 'my own');
  assert.match(logs.join('\n'), /kept, because you changed them: \.claude\/skills\/two/u);
  assert.deepEqual(refresh('0.4.0').edited, ['.claude/skills/two']);
});

void test('an update that was cut off half way is finished by the next one, and never taken for a change of the user', (t) => {
  const { read, refresh, home } = setup(t);
  write(home, { '.claude/skills/one/SKILL.md': 'one v2', '.claude/.delamain-incoming/new/SKILL.md': 'half' });
  assert.deepEqual(refresh('0.3.0'), { updated: 3, edited: [] });
  assert.equal(read('.claude/skills/two/SKILL.md'), 'two v2');
  assert.equal(existsSync(path.join(home, '.claude/.delamain-incoming')), false);
});

void test('a removed skill stays removed, and an older Delamain changes nothing', (t) => {
  const { read, refresh, home } = setup(t);
  assert.equal(refresh('0.2.8'), null);
  assert.equal(read('.claude/skills/one/SKILL.md'), 'one v1');
  rmSync(path.join(home, '.claude/skills/one'), { recursive: true });
  refresh('0.3.0');
  assert.equal(existsSync(path.join(home, '.claude/skills/one')), false);
});

void test('with no install for all repos there is nothing to update', (t) => {
  assert.equal(refreshUserInstall({ version: '9.0.0', home: tempDir(t) }), null);
});

void test('setup of a repo copies nothing when the skills are installed for all repos', (t) => {
  const home = tempDir(t);
  const logs = [];
  const deps = { ...quiet, home, log: (l = '') => logs.push(l) };
  runInit(['--global'], deps);
  const root = tempDir(t);
  runInit(['--force', '--root', root], { ...deps, userSkills: true });
  assert.equal(existsSync(path.join(root, '.claude')), false);
  assert.match(logs.join('\n'), /this repo uses the ones in/u);
});

void test('with --skills-home the first setup fills the home folder, and the repo gets only docs', async (t) => {
  const home = tempDir(t);
  const root = tempDir(t);
  const did = { runInit: (args, deps) => runInit(args, { ...quiet, ...deps }), exec: () => '', home, log: () => {} };
  const kept = path.join('.claude', 'skills', 'ticket-swarm', 'SKILL.md');
  await runSetup(['--root', root, '--local', '--no-agent', '--skills-home'], did);
  assert.ok(existsSync(path.join(home, kept)));
  assert.ok(existsSync(path.join(root, 'CLAUDE.md')));
  assert.equal(existsSync(path.join(root, '.claude')), false);
  const own = tempDir(t);
  await runSetup(['--root', own, '--local', '--no-agent'], { ...did, home: tempDir(t) });
  assert.ok(existsSync(path.join(own, kept)), 'without it the repo gets a copy');
});

void test('a repo that has its own copies gets them updated, and delamain init always copies', (t) => {
  const home = tempDir(t);
  const deps = { ...quiet, home, log: () => {} };
  runInit(['--global'], deps);
  const own = tempDir(t);
  write(own, { '.claude/skills/ticket-swarm/SKILL.md': 'old' });
  runInit(['--force', '--root', own], { ...deps, userSkills: true });
  assert.notEqual(readFileSync(path.join(own, '.claude/skills/ticket-swarm/SKILL.md'), 'utf8'), 'old');
  const plain = tempDir(t);
  runInit(['--root', plain], deps);
  assert.ok(existsSync(path.join(plain, '.claude/skills/ticket-swarm/SKILL.md')));
});
