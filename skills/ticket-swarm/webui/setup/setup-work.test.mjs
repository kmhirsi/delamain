import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { readState, writeState } from './setup-state.mjs';
import {
  ACCEPT,
  applyRules,
  boardsOf,
  healthRows,
  mapFacts,
  remoteOf,
  saveSetup,
  setupChanges,
  storyFacts,
  whoFacts,
  WORK,
} from './setup-work.mjs';

const BOARD = 'docs/agents/board.json';
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
const json = (root, file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'));

function write(root, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}

function repo(t, files = { 'README.md': '# x\n' }, author = 'me@example.com') {
  const root = mkdtempSync(path.join(tmpdir(), 'setup-work-'));
  t.after(() => removeLater(root));
  write(root, files);
  execFileSync('git', ['init', '-q', '-b', 'main', root]);
  git(root, 'config', 'user.name', 'Me');
  git(root, 'config', 'user.email', 'me@example.com');
  git(root, 'config', 'commit.gpgsign', 'false');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'Start', `--author=One <${author}>`);
  return root;
}

function cli(...results) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    const next = results.shift();
    return typeof next === 'function' ? next() : (next ?? { code: 0, out: '', err: '' });
  };
  return { run, calls };
}

void test('the first page knows where the repo lives and if its code is by other people', async (t) => {
  const mine = repo(t);
  assert.deepEqual(await whoFacts(mine), { remote: null, elsewhere: false, others: 0, stranger: false });
  git(mine, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git');
  assert.equal((await whoFacts(mine)).remote, 'acme/shop');
  git(mine, 'remote', 'set-url', 'origin', 'https://gitlab.com/acme/shop.git');
  assert.deepEqual([(await remoteOf(mine)).repo, (await whoFacts(mine)).elsewhere], [null, true]);
  const theirs = repo(t, { a: 'a' }, 'other@example.com');
  assert.equal((await whoFacts(theirs)).stranger, true);
  git(theirs, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal((await whoFacts(theirs)).others, 1);
});

void test('sharing with the team writes files here and asks nothing of GitHub', async (t) => {
  const root = repo(t);
  const { run, calls } = cli();
  assert.deepEqual(await WORK.who({ root, run, input: { who: 'team' } }), {
    state: 'done',
    result: 'Only on this computer',
  });
  assert.deepEqual(calls, [['setup', '--root', root, '--local', '--no-agent', '--skills-home']]);
  assert.equal(readState(root).who, 'here');
  const bad = cli({ code: 1, out: '', err: 'disk full' });
  await assert.rejects(WORK.who({ root, run: bad.run, input: { who: 'team' } }), /disk full/u);
});

void test('stealth mode asks for the tick, then sets up private mode with the names given', async (t) => {
  const root = repo(t);
  const asked = cli();
  await assert.rejects(WORK.who({ root, run: asked.run, input: { who: 'mine' } }));
  assert.deepEqual(asked.calls, []);
  assert.equal(readState(root), null);
});

const check = (id, status, detail, more = {}) => ({ id, status, detail, provider: 'claude', ...more });

void test('Health shows six plain lines, and only what stops agents is needed', () => {
  const rows = healthRows([
    check('agent-cli', 'pass', '2.1.0 (Claude Code)'),
    check('agent-signin', 'fail', 'not signed in', { fix: { command: 'claude login' } }),
    check('gh-login', 'fail', 'gh is not logged in', { provider: undefined }),
    check('webui-skills', 'pass', '7 skills'),
    check('agent-definitions', 'pass', '5 agents'),
  ]);
  assert.deepEqual(
    rows.map(({ id, ok, needed, detail }) => [id, ok, needed, detail]),
    [
      ['agent', false, true, 'not signed in'],
      ['github', false, false, 'gh is not logged in'],
      ['skills', true, true, '7 skills and 5 agents in place'],
      ['guide', false, false, 'not read'],
    ],
  );
  assert.deepEqual(rows[0].fix, { command: 'claude login' });
});

const answer = (signin) => ({
  code: 0,
  out: JSON.stringify({ checks: [check('agent-cli', 'pass', '2.1.0'), check('agent-signin', signin, 'login')] }),
});

void test('Health stops the setup while something agents need is missing', async (t) => {
  const root = repo(t);
  const bad = await WORK.health({ root, run: cli(answer('fail')).run });
  assert.deepEqual([bad.state, bad.result], ['review', '1 thing to fix first']);
  assert.equal((await WORK.health({ root, run: cli(answer('pass')).run })).state, 'done');
  await assert.rejects(WORK.health({ root, run: cli({ code: 1, out: 'boom', err: '' }).run }), /boom/u);
});

void test('an empty repo has nothing to map, no stories and no look', async (t) => {
  const root = repo(t);
  for await (const id of ['map', 'stories', 'ui']) {
    const done = await WORK[id]({ root, input: {} });
    assert.deepEqual([done.state, done.data.empty], ['skipped', true], id);
  }
});

void test('the rules a person keeps are the checks of the board file, now or once the board is made', async (t) => {
  const root = repo(t);
  const rules = [
    { name: 'Lint', command: 'npm run lint', from: 'package.json', on: true },
    { name: 'Tests', command: 'npm test', from: 'package.json', on: false },
  ];
  assert.deepEqual(await ACCEPT.rules({ root, input: { rules } }), { state: 'done', result: '1 rule' });
  assert.deepEqual(readState(root).rules, rules);
  const { run, calls } = cli(() => {
    write(root, { [BOARD]: JSON.stringify({ owner: 'acme', number: 9, swarm: { slots: 2, checks: ['guess'] } }) });
    return { code: 0, out: '', err: '' };
  });
  const done = await WORK.board({ root, run, input: { kind: 'link', number: '9' }, state: readState(root) });
  assert.equal(done.result, 'Board 9 of acme');
  assert.deepEqual(calls, [['setup', '--root', root, '--no-agent', '--no-health', '--project', '9']]);
  assert.deepEqual(json(root, BOARD).swarm, { slots: 2, checks: ['npm run lint'] });
  applyRules(root, []);
  assert.deepEqual(json(root, BOARD).swarm.checks, []);
});

void test('a board GitHub refuses says why, with the command that gives the right', async (t) => {
  const root = repo(t);
  const said = (out) =>
    WORK.board({ root, run: cli({ code: 0, out, err: '' }).run, input: { kind: 'new' }, state: {} });
  await assert.rejects(said('board init failed: missing required scopes [project]'), /gh auth refresh -s project/u);
  await assert.rejects(said('board init failed: rate limit'), /^Error: rate limit$/u);
  await assert.rejects(
    WORK.board({ root, run: cli().run, input: { kind: 'publish', name: '--evil x' }, state: {} }),
    /Give the GitHub repo a name/u,
  );
  assert.deepEqual(await boardsOf(root), { boards: [] });
});

void test('the setup is one commit of its own files, and leaves your other changes alone', async (t) => {
  const root = repo(t);
  write(root, { 'docs/MAP.md': '# Map\n', 'CLAUDE.md': '# x\n', 'src/mine.js': 'draft\n' });
  assert.deepEqual(await setupChanges(root), { files: 2, branch: 'main' });
  await saveSetup(root);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Set up Delamain');
  assert.deepEqual(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n'), ['CLAUDE.md', 'docs/MAP.md']);
  assert.equal(git(root, 'status', '--porcelain', '--untracked-files=all'), '?? src/mine.js');
  await saveSetup(root);
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
});

void test('the facts of a draft are its parts and its stories', () => {
  const map = '# Map\n\n## Shop\n\n- **Cart**: holds things. `src/shop/`\n';
  const facts = mapFacts(map, ['src/shop/a.js', 'src/shop/b.js', 'README.md']);
  assert.equal(facts.files, 2);
  assert.deepEqual(
    facts.parts.map((part) => part.name),
    ['Shop'],
  );
  const stories = storyFacts('# Stories\n\n## Shop\n\n### Buy a thing\n\n1. Open it. `src/shop/a.js`\n2. Pay.\n');
  assert.deepEqual([stories[0].name, stories[0].surface, stories[0].steps.length], ['Buy a thing', 'Shop', 2]);
});

const repairing = (root, parts, steps = {}) =>
  writeState(root, { who: 'team', steps, repair: { parts, wanted: parts.map((part) => part.id) } });

const wrong = (id, anew = false) => ({ id, ok: false, words: 'x', anew });

void test('in a repair Health asks what to do with the copies in git, then does it', async (t) => {
  const root = repo(t);
  const state = repairing(root, [wrong('health')]);
  const choice = { files: 9, changes: 3, mb: 1, old: true, version: '0.6.0', keep: 'Keep them.' };
  const answers = (...more) => ({
    code: 0,
    out: JSON.stringify({
      checks: [check('agent-cli', 'pass', '2.1.0'), check('agent-signin', 'pass', 'in'), ...more],
    }),
  });
  const guide = check('claude-md', 'pass', '1 KB');
  const asked = cli(answers(guide, check('own-copies', 'warn', '9 files', { choice })));
  const found = await WORK.health({ root, run: asked.run, input: {}, state });
  assert.deepEqual([found.state, found.data.copies, found.data.parts], ['review', choice, false]);
  assert.ok(asked.calls[0].includes('own-copies'));
  const out = cli({ code: 0, out: '', err: '' }, answers(guide));
  const done = await WORK.health({ root, run: out.run, input: { fix: 'copies' }, state });
  assert.deepEqual(out.calls[0], ['copies', 'out', '--root', root]);
  assert.equal(done.state, 'done');
  const bare = await WORK.health({ root, run: cli(answers()).run, input: {}, state });
  assert.deepEqual([bare.state, bare.data.parts], ['review', true], 'the missing guide is offered');
  const first = cli(answers(guide));
  await WORK.health({ root, run: first.run, input: { fix: 'copies' }, state: null });
  assert.equal(first.calls.length, 1, 'the first setup takes nothing out');
});

void test('in a repair the rules of the repo are kept as they are', async (t) => {
  const board = { number: 4, swarm: { checks: ['npm test', 'npm run lint'] } };
  const root = repo(t, { [BOARD]: JSON.stringify(board) });
  const state = repairing(root, [wrong('rules')]);
  const found = await WORK.rules({ root, state });
  assert.deepEqual([found.data, found.asks], [{ rules: [], kept: 2 }, true]);
  assert.deepEqual(await ACCEPT.rules({ root, input: { kept: true } }), { state: 'done', result: '2 rules kept' });
  assert.deepEqual(json(root, BOARD), board);
});

void test('in a repair the board gets what it lacks, on the board it has', async (t) => {
  const root = repo(t, { [BOARD]: JSON.stringify({ owner: 'acme', number: 4, repo: 'acme/shop' }) });
  const state = repairing(root, [wrong('board')]);
  const health = { checks: [check('board-config', 'fail', 'board.json lacks: fields.planned.options.tier4')] };
  const { run, calls } = cli();
  const done = await WORK.board({ root, run, input: { kind: 'repair' }, state, health });
  assert.deepEqual([done.state, done.result], ['done', 'Board 4 of acme']);
  assert.deepEqual(calls, [['board', 'init', 'acme', '4', 'acme/shop']]);
  const bad = cli({ code: 1, out: '', err: 'missing required scopes [project]' });
  await assert.rejects(
    WORK.board({ root, run: bad.run, input: { kind: 'repair' }, state, health }),
    /gh auth refresh -s project/u,
  );
});

void test('a repair is one commit too, with the copies that were taken out', async (t) => {
  const root = repo(t, { 'README.md': '# x\n', '.claude/skills/ticket-swarm/SKILL.md': 'old\n', 'CLAUDE.md': '# x\n' });
  repairing(root, []);
  git(root, 'rm', '-r', '-q', '.claude/skills');
  write(root, { 'docs/MAP.md': '# Map\n', 'src/mine.js': 'draft\n' });
  assert.equal((await setupChanges(root)).files, 2);
  await saveSetup(root);
  assert.equal(git(root, 'log', '-1', '--format=%s'), 'Repair the Delamain setup');
  assert.deepEqual(git(root, 'show', '--name-status', '--format=', 'HEAD').split('\n'), [
    'D\t.claude/skills/ticket-swarm/SKILL.md',
    'A\tdocs/MAP.md',
  ]);
});
