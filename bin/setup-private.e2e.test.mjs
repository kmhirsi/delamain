import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runSetup } from './setup.mjs';
import { runInit } from './init.mjs';
import { syncDocs } from '../skills/ticket-swarm/private/sync.mjs';
import { backupState } from '../skills/ticket-swarm/private/backup.mjs';
import { privateState } from '../skills/ticket-swarm/private/state.mjs';
import { git, NOTES, read, SHARED, teamRepo, write } from '../skills/ticket-swarm/fixtures/private-repos.mjs';

const TRACKED_SKILL = '.claude/skills/tdd/SKILL.md';
const WRITES = /\b(?:repo create|repo fork|label create|issue create|pr create|project create|project link)\b/u;

function machine(t, { files, repos, visibility = {}, permission = 'WRITE', refuse = false, offline = false } = {}) {
  const team = repos ?? teamRepo(t, files);
  const notes = path.join(team.top, 'notes.git');
  if (!existsSync(notes)) {
    git(team.top, 'init', '-q', '--bare', '-b', 'delamain-files', notes);
  }
  const calls = [];
  const boards = [];
  const home = path.join(team.top, 'home');
  const exec = (cmd, args, opts) => {
    if (cmd === 'git') {
      return args.join(' ') === 'remote get-url origin' ? `https://github.com/${SHARED}.git\n` : git(opts.cwd, ...args);
    }
    const line = args.join(' ');
    calls.push(line);
    if (line.startsWith('api user')) {
      return 'me\n';
    }
    if (line.startsWith(`repo view ${SHARED}`)) {
      return JSON.stringify({ viewerPermission: permission });
    }
    if (line.startsWith('repo view')) {
      if (!visibility[args[2]]) {
        throw new Error('Could not resolve to a Repository');
      }
      return JSON.stringify({ visibility: visibility[args[2]] });
    }
    if (line.startsWith('repo create')) {
      if (refuse) {
        throw new Error('Managed users cannot create repositories');
      }
      visibility[args[2]] = 'PRIVATE';
    }
    return line.startsWith('label list') ? '[]' : '';
  };
  const deps = {
    exec,
    log: () => {},
    home: path.join(team.top, 'home'),
    urlOf: () => (offline ? path.join(team.top, 'gone.git') : notes),
    initBoard: (options) => {
      boards.push(options);
      write(options.root, 'docs/agents/board.json', `${JSON.stringify({ repo: options.repo })}\n`);
    },
    runInit: (argv, more) =>
      runInit(argv, {
        ...more,
        home,
        hasCli: () => true,
        findClaude: () => 'claude',
        checkGhAuth: () => ({ ok: true }),
      }),
  };
  const setup = (...argv) => runSetup(['--private', '--root', team.mine, ...argv], deps);
  return { ...team, home, notes, calls, boards, setup, deps, visibility };
}

const writesOf = (calls) => calls.filter((line) => WRITES.test(line));
const status = (dir) => git(dir, 'status', '--porcelain', '--untracked-files=all');
const inNotes = (notes, file) => git(notes, 'show', `delamain-files:${file}`);

test('a dry run says what would happen and changes nothing', async (t) => {
  const m = machine(t);
  const plan = await m.setup('--dry-run');
  assert.equal(plan.ticketRepo, NOTES);
  assert.equal(plan.sharedRepo, SHARED);
  assert.equal(plan.exists, false);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.steps.length > 0);
  assert.deepEqual(writesOf(m.calls), []);
  assert.equal(privateState(m.mine), null);
  assert.equal(status(m.mine), '');
});

test('setup makes your private repo and writes nothing that names the shared one', async (t) => {
  const m = machine(t);
  const report = await m.setup();
  assert.equal(privateState(m.mine).sharedRepo, SHARED);
  assert.equal(privateState(m.mine).ticketRepo, NOTES);
  const writes = writesOf(m.calls);
  assert.ok(writes[0].startsWith(`repo create ${NOTES} --private`));
  assert.deepEqual(
    writes.filter((line) => line.includes(SHARED)),
    [],
  );
  assert.equal(m.boards[0].repo, NOTES);
  assert.equal(m.boards[0].owner, 'me');
  assert.equal(status(m.mine), '');
  assert.equal(git(m.bare, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
  assert.ok(existsSync(path.join(m.mine, '.claude/skills/ticket-swarm/swarm.mjs')));
  assert.ok(read(m.mine, 'CLAUDE.local.md').includes(`--repo ${NOTES}`));
  assert.equal(existsSync(path.join(m.mine, 'CLAUDE.md')), false);
  assert.equal(inNotes(m.notes, 'docs/agents/board.json'), JSON.stringify({ repo: NOTES }));
  assert.match(inNotes(m.notes, 'GLOSSARY.md'), /Glossary/u);
  assert.deepEqual(report.guards, { settings: 'written', hook: 'installed' });
  assert.deepEqual(report.warnings, []);
  git(m.mine, 'branch', 'parent/1');
  const pushed = spawnSync('git', ['-C', m.mine, 'push', 'origin', 'parent/1'], { encoding: 'utf8' });
  assert.match(pushed.stderr, /Refused in private mode/u);
  assert.ok(read(m.mine, '.git/hooks/pre-push').includes('/mine/.claude/skills/ticket-swarm/private/push-guard.mjs'));
});

test('skills and docs the shared repo tracks are not overwritten', async (t) => {
  const m = machine(t, { files: { [TRACKED_SKILL]: 'theirs\n', 'docs/MAP.md': 'their map\n' } });
  await m.setup();
  runInit(['--force', '--root', m.mine], {
    log: () => {},
    home: m.home,
    hasCli: () => true,
    checkGhAuth: () => ({ ok: true }),
    findClaude: () => 'claude',
  });
  assert.equal(read(m.mine, TRACKED_SKILL), 'theirs\n');
  assert.equal(read(m.mine, 'docs/MAP.md'), 'their map\n');
  assert.equal(status(m.mine), '');
});

for (const [name, options, argv, expected] of [
  ['a public repo', { visibility: { [NOTES]: 'PUBLIC' } }, [], /private/u],
  ['the shared repo as yours', {}, ['--repo', SHARED], /shared repo/u],
  ['a board config that names the shared repo', { board: SHARED }, [], /move it aside/u],
  ['a tracked team config', { files: { 'docs/agents/board.json': '{}\n' } }, [], /board\.json/u],
  ['a git that cannot reach GitHub', { offline: true }, [], /git cannot reach GitHub, so nothing was created/u],
  ['an account that cannot create repos', { refuse: true }, [], /--repo/u],
]) {
  test(`setup stops at ${name}, with nothing changed here`, async (t) => {
    const m = machine(t, options);
    if (options.board) {
      write(m.mine, '.git/info/exclude', 'docs/agents/\n');
      write(m.mine, 'docs/agents/board.json', JSON.stringify({ repo: options.board }));
    }
    await assert.rejects(m.setup(...argv), expected);
    assert.deepEqual(options.refuse ? [] : writesOf(m.calls), []);
    assert.equal(privateState(m.mine), null);
    assert.equal(status(m.mine), '');
    assert.equal(existsSync(path.join(m.mine, '.claude')), false);
  });
}

test('a setup that stops half way leaves no private mark, and the next try finishes it', async (t) => {
  const m = machine(t);
  const { runInit: install } = m.deps;
  m.deps.runInit = () => {
    throw new Error('The disk is full.');
  };
  await assert.rejects(m.setup(), /The disk is full\.\nThis clone is not in private mode yet/u);
  assert.equal(privateState(m.mine), null);
  assert.equal(status(m.mine), '');
  m.deps.runInit = install;
  const report = await m.setup();
  assert.equal(report.exists, true, 'the repo of the first try is used');
  assert.deepEqual(report.guards, { settings: 'written', hook: 'installed' });
  assert.equal(writesOf(m.calls).filter((line) => line.startsWith('repo create')).length, 1);
});

test('a new machine gets your files back and makes no new repo or board', async (t) => {
  const first = machine(t);
  await first.setup();
  write(first.mine, 'docs/MAP.md', 'my map\n');
  syncDocs(first.mine);
  assert.equal(inNotes(first.notes, 'docs/MAP.md'), 'my map');
  const mine = path.join(first.top, 'second');
  git(first.top, 'clone', '-q', '-c', 'core.autocrlf=false', first.bare, mine);
  const second = machine(t, { repos: { ...first, mine }, visibility: { [NOTES]: 'PRIVATE' } });
  await second.setup();
  assert.equal(read(mine, 'docs/MAP.md'), 'my map\n');
  assert.deepEqual(second.boards, []);
  assert.ok(!second.calls.some((line) => line.startsWith('repo create')));
  write(mine, 'docs/adr/0001-a.md', 'from the second\n');
  syncDocs(mine);
  write(first.mine, 'docs/adr/0002-b.md', 'from the first\n');
  syncDocs(first.mine);
  assert.equal(inNotes(first.notes, 'docs/adr/0001-a.md'), 'from the second');
  assert.equal(inNotes(first.notes, 'docs/adr/0002-b.md'), 'from the first');
  assert.equal(backupState(first.mine).ok, true);
});

test('a backup that fails is recorded, the work goes on and the next sync tries again', async (t) => {
  const m = machine(t);
  await m.setup();
  const mark = path.join(m.mine, '.git', 'delamain', 'private.json');
  const kept = read(m.mine, '.git/delamain/private.json');
  writeFileSync(mark, JSON.stringify({ ...JSON.parse(kept), storeRemote: path.join(m.top, 'gone.git') }));
  write(m.mine, 'docs/MAP.md', 'offline\n');
  assert.deepEqual(syncDocs(m.mine).saved, ['docs/MAP.md']);
  assert.equal(backupState(m.mine).ok, false);
  writeFileSync(mark, kept);
  syncDocs(m.mine);
  assert.equal(backupState(m.mine).ok, true);
  assert.equal(inNotes(m.notes, 'docs/MAP.md'), 'offline');
});

test('with no push access a fork is asked for, and becomes a remote', async (t) => {
  const m = machine(t, { permission: 'READ' });
  const plan = await m.setup('--dry-run');
  assert.match(plan.warnings.join(' '), /give the name of your fork\.$/u);
  await m.setup('--fork', 'me/payments');
  assert.deepEqual(privateState(m.mine).fork, { repo: 'me/payments', remote: 'fork' });
  assert.ok(git(m.mine, 'remote').split('\n').includes('fork'));
  assert.ok(!m.calls.some((line) => line.startsWith('repo fork')));
});

test('a plain setup in a private repo is refused, as is a linked or Antigravity one', async (t) => {
  const m = machine(t);
  await m.setup();
  const before = m.calls.length;
  await assert.rejects(runSetup(['--root', m.mine, '--no-agent'], m.deps), /--private/u);
  assert.equal(m.calls.length, before);
  await assert.rejects(m.setup('--link'), /--link/u);
  await assert.rejects(m.setup('--target', 'antigravity'), /Antigravity/u);
});
