import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { enterPrivate } from './state.mjs';
import { guardEnv, guardSettings, guardState, installGuards } from './guards.mjs';
import { refusedCommand } from './tool-guard.mjs';
import { claudeProvider } from '../providers/claude.mjs';
import { antigravityProvider } from '../providers/antigravity.mjs';
import { planArgs } from '../providers/antigravity-plan.mjs';
import { petArgs } from '../webui/pet/pet-session.mjs';
import { loadConfig } from '../../update-gh-board/board.mjs';
import { commit, git, NOTES, read, SHARED, teamRepo, write } from '../fixtures/private-repos.mjs';

const TOOL_GUARD = path.join(import.meta.dirname, 'tool-guard.mjs');

const settingsOf = (args) => args.filter((_, at) => args[at - 1] === '--settings').map((text) => JSON.parse(text));

function privateRepo(t, files) {
  const repos = teamRepo(t, files);
  enterPrivate(repos.mine, { sharedRepo: SHARED });
  write(repos.mine, 'docs/agents/board.json', JSON.stringify({ repo: NOTES }));
  return repos;
}

test('in private mode gh is aimed at your private repo, outside it nothing changes', (t) => {
  const { mine } = teamRepo(t);
  assert.deepEqual(guardEnv(mine, {}), {});
  assert.equal(guardSettings(mine), null);
  enterPrivate(mine, { sharedRepo: SHARED, ticketRepo: NOTES });
  assert.deepEqual(guardEnv(mine, { A: '1' }), { A: '1', GH_REPO: NOTES });
});

const REFUSED = [
  'git push',
  'git push origin parent/45',
  'git -C . push --force origin HEAD',
  'npm run build && git push',
  'bash -c "git push origin main"',
  'gh pr create --title x --body y',
  'gh pr merge 4 --merge',
  'gh pr comment 4 --body hi',
  `gh issue create --repo ${SHARED} --title x --body y`,
  `gh issue comment 3 -R ${SHARED} --body y`,
  `gh issue create --repo ${NOTES} --title x --body "see ${SHARED}#3"`,
  'gh issue close 3',
  `gh api --method POST repos/${SHARED}/issues -f title=x`,
  `gh api repos/${SHARED}/issues/3/comments -f body=x`,
  "gh api graphql -f query='mutation{addComment(input:{}){clientMutationId}}'",
  'gh repo delete acme/payments --yes',
  'node .claude/skills/ticket-swarm/swarm.mjs publish 45 --approve abc',
  'echo $(git push)',
  'X=push; git $X origin main',
  '$(which git) push origin main',
  `G=gh; $G issue comment 3 -R ${SHARED} --body y`,
  `$(which gh) issue comment 3 -R ${SHARED} --body y`,
];

const ALLOWED = [
  'git status',
  'git log --grep push',
  'git commit -m "push the button"',
  'git commit -m "explain why git push is refused"',
  'gh pr view 4',
  'gh pr checks 4',
  `gh issue view 3 --repo ${SHARED}`,
  `gh issue create --repo ${NOTES} --title x --body y`,
  `gh issue comment 3 --repo ${NOTES} --body done`,
  `gh api repos/${SHARED}/pulls/4`,
  "gh api graphql -f query='query{viewer{login}}'",
  'node swarm.mjs publish 45',
  'npm test',
];

test('obvious agent commands that would write to the shared repo are refused', (t) => {
  const { mine } = privateRepo(t);
  for (const command of REFUSED) {
    assert.ok(refusedCommand(command, { root: mine, env: {} }), command);
  }
  for (const command of ALLOWED) {
    assert.equal(refusedCommand(command, { root: mine, env: {} }), null, command);
  }
  assert.equal(refusedCommand('gh issue close 3', { root: mine, env: { GH_REPO: NOTES } }), null);
});

test('outside private mode no command is refused', (t) => {
  const { mine } = teamRepo(t);
  assert.equal(refusedCommand('git push', { root: mine, env: {} }), null);
});

test('the tool hook exits 2 with the reason, and 0 for a harmless command', (t) => {
  const { mine } = privateRepo(t);
  const run = (command) =>
    spawnSync(process.execPath, [TOOL_GUARD], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: mine }),
      encoding: 'utf8',
    });
  const refused = run('git push');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /private mode/iu);
  assert.equal(run('git status').status, 0);
});

test('every Claude agent gets the hook and the deny rules', (t) => {
  const { mine } = privateRepo(t);
  const cfg = loadConfig(mine);
  const all = [
    claudeProvider.workerArgs({ root: mine, role: 'swarm-coder', cfg }),
    claudeProvider.liveArgs({ cfg }),
    claudeProvider.orchArgs({ prompt: 'p', model: 'tier3', cfg }),
    petArgs({ settings: { model: 'sonnet', effort: 'low', mode: 'default' }, root: mine }),
  ];
  for (const args of all) {
    const [settings] = settingsOf(args);
    assert.ok(settings.permissions.deny.includes('Bash(git push:*)'), args.join(' '));
    assert.match(settings.hooks.PreToolUse[0].hooks[0].command, /tool-guard\.mjs/u);
  }
});

test('Antigravity is refused in private mode', (t) => {
  const { mine } = privateRepo(t);
  const cfg = loadConfig(mine);
  assert.throws(() => antigravityProvider.workerArgs({ root: mine, cfg }), /private mode/iu);
  assert.throws(() => antigravityProvider.orchArgs({ prompt: 'p', model: 'tier3', cfg }), /private mode/iu);
  assert.throws(() => planArgs({ model: 'x', server: 's', root: mine }), /private mode/iu);
});

test('the hooks are written to files git ignores, keeping your own settings', (t) => {
  const { mine } = privateRepo(t);
  write(mine, '.claude/settings.local.json', JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] }, model: 'x' }));
  const report = installGuards(mine);
  installGuards(mine);
  assert.deepEqual(report, { settings: 'written', hook: 'installed' });
  const settings = JSON.parse(read(mine, '.claude/settings.local.json'));
  assert.equal(settings.model, 'x');
  assert.deepEqual(settings.permissions.allow, ['Bash(ls:*)']);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.equal(git(mine, 'status', '--porcelain', '--untracked-files=all'), '');
  assert.deepEqual(guardState(mine), { settings: true, hook: true });
});

test('tracked settings are not touched', (t) => {
  const { mine } = privateRepo(t, { '.claude/settings.local.json': '{}\n' });
  assert.equal(installGuards(mine).settings, 'theirs');
  assert.equal(read(mine, '.claude/settings.local.json'), '{}\n');
});

const push = (dir, ...args) => spawnSync('git', ['-C', dir, 'push', ...args], { encoding: 'utf8', windowsHide: true });

function internal(mine) {
  git(mine, 'checkout', '-q', '-b', 'parent/45');
  commit(mine, '#46 Retry', { 'src/retry.js': 'x\n' });
  git(mine, 'checkout', '-q', 'main');
}

test('a manual push of an internal branch is refused, under any name', (t) => {
  const { mine, bare } = privateRepo(t);
  installGuards(mine);
  internal(mine);
  for (const spec of ['parent/45', 'parent/45:refs/heads/innocent']) {
    const refused = push(mine, 'origin', spec);
    assert.notEqual(refused.status, 0, spec);
    assert.match(refused.stderr, /private mode/iu);
  }
  git(mine, 'checkout', '-q', '-b', 'copy', 'parent/45');
  assert.notEqual(push(mine, 'origin', 'copy').status, 0);
  assert.equal(git(bare, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
});

test('a commit with your private files is refused, your ordinary work is pushed', (t) => {
  const { mine } = privateRepo(t);
  installGuards(mine);
  git(mine, 'checkout', '-q', '-b', 'leak');
  commit(mine, 'oops', { 'docs/MAP.md': 'x\n' });
  assert.match(push(mine, 'origin', 'leak').stderr, /docs\/MAP\.md/u);
  git(mine, 'checkout', '-q', '-b', 'fine', 'main');
  commit(mine, 'work', { 'src/a.js': 'a\n' });
  const done = push(mine, 'origin', 'fine');
  assert.equal(done.status, 0, done.stderr);
});

test('their own pre-push check still runs, with the same refs', (t) => {
  const { mine } = privateRepo(t);
  const hook = path.join(mine, '.git', 'hooks', 'pre-push');
  write(mine, '.git/hooks/pre-push', '#!/bin/sh\ncat > "$(git rev-parse --git-dir)/seen"\nexit 3\n');
  chmodSync(hook, 0o755);
  assert.equal(installGuards(mine).hook, 'chained');
  installGuards(mine);
  git(mine, 'checkout', '-q', '-b', 'fine');
  commit(mine, 'work', { 'src/a.js': 'a\n' });
  assert.notEqual(push(mine, 'origin', 'fine').status, 0);
  assert.match(read(mine, '.git/seen'), /refs\/heads\/fine/u);
});

test('their hook still sees its own name, as husky needs', (t) => {
  const { mine } = privateRepo(t);
  write(mine, '.git/hooks/pre-push', '#!/usr/bin/env sh\nbasename "$0" > "$(git rev-parse --git-dir)/named"\n');
  chmodSync(path.join(mine, '.git', 'hooks', 'pre-push'), 0o755);
  installGuards(mine);
  git(mine, 'checkout', '-q', '-b', 'fine');
  commit(mine, 'work', { 'src/a.js': 'a\n' });
  assert.equal(push(mine, 'origin', 'fine').status, 0);
  assert.equal(read(mine, '.git/named'), 'pre-push\n');
});

test('a hooks folder outside the repo is left alone', (t) => {
  const { mine, top } = privateRepo(t);
  git(mine, 'config', 'core.hooksPath', path.join(top, 'global-hooks'));
  assert.equal(installGuards(mine).hook, 'outside the repo');
  assert.equal(existsSync(path.join(top, 'global-hooks')), false);
  assert.equal(guardState(mine).hook, false);
  execFileSync('git', ['-C', mine, 'config', '--unset', 'core.hooksPath']);
});

test('a clone reached through a directory link still gets the push guard', (t) => {
  const { mine, top } = privateRepo(t);
  const link = path.join(top, 'link');
  symlinkSync(mine, link, 'junction');
  assert.equal(installGuards(link).hook, 'installed');
  assert.equal(guardState(link).hook, true);
});
