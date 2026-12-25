import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { codeRepo, loadConfig, repoFlag } from '../../update-gh-board/board.mjs';
import { autoMerge } from '../runner/commands/automerge.mjs';
import { waitForChecks } from '../runner/merge/pr-review.mjs';
import { fixCi } from '../runner/merge/ci-fix.mjs';
import { ciState } from '../health/standards/ci-state.mjs';
import { repoArgs } from '../webui/plan/webui-draft.mjs';
import { enterPrivate } from './state.mjs';
import { teamRepo } from '../fixtures/private-repos.mjs';

const TICKETS = 'me/notes';
const CODE = 'acme/app';

function rootWith(t, config) {
  const root = mkdtempSync(path.join(tmpdir(), 'code-repo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (config !== undefined) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    const text = typeof config === 'string' ? config : JSON.stringify(config);
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), text);
  }
  return root;
}

test('the code repo is the ticket repo unless board.json names another', (t) => {
  assert.equal(codeRepo(loadConfig(rootWith(t, { repo: TICKETS }))), TICKETS);
  const split = loadConfig(rootWith(t, { repo: TICKETS, codeRepo: CODE }));
  assert.equal(split.repo, TICKETS);
  assert.equal(codeRepo(split), CODE);
});

test('a repo flag names the repo of the config, and only a missing config names none', (t) => {
  const root = rootWith(t, { repo: TICKETS, codeRepo: CODE });
  assert.deepEqual(repoFlag(root), ['--repo', TICKETS]);
  assert.deepEqual(repoFlag(root, codeRepo), ['--repo', CODE]);
  assert.deepEqual(repoFlag(rootWith(t)), []);
  assert.throws(() => repoFlag(rootWith(t, '{ broken')));
});

test('a ticket write with a broken board.json never falls back to the origin remote', (t) => {
  assert.deepEqual(repoArgs(rootWith(t, { repo: TICKETS, codeRepo: CODE })), ['--repo', TICKETS]);
  assert.deepEqual(repoArgs(rootWith(t)), []);
  assert.throws(() => repoArgs(rootWith(t, '{ broken')));
});

test('the landing looks for its pull request in the code repo', async (t) => {
  const root = rootWith(t);
  const asked = [];
  const cfg = { root, repo: TICKETS, codeRepo: CODE, swarm: {} };
  await autoMerge(cfg, 45, {
    git: () => 'origin/main',
    gitOk: () => true,
    raise: () => {},
    gh: (args) => {
      asked.push(args);
      return { code: 0, out: '[]', err: '' };
    },
  });
  assert.deepEqual(asked[0].slice(0, 4), ['pr', 'list', '--repo', CODE]);
});

test('the checks of a pull request are read in the code repo', async () => {
  const asked = [];
  const d = {
    now: () => 0,
    sleep: async () => {},
    gh: (args) => {
      asked.push(args);
      return { out: JSON.stringify([{ name: 'test', bucket: 'pass' }]) };
    },
  };
  await waitForChecks(d, { repo: TICKETS, codeRepo: CODE }, 7, { timeoutMs: 1, graceMs: 1, seen: () => {} });
  assert.deepEqual(asked[0].slice(3, 5), ['--repo', CODE]);
});

test('a CI fix reads the log in the code repo', (t) => {
  const root = rootWith(t);
  const asked = [];
  const tracker = {
    findIssue: () => 9,
    addSubIssue: () => {},
    setPlanned: () => {},
    setStatus: () => {},
    createIssue: () => 9,
  };
  const made = { ...tracker, findIssue: () => null };
  const link = 'https://github.com/acme/app/actions/runs/1/job/2';
  fixCi(
    { cfg: { root, repo: TICKETS, codeRepo: CODE }, parent: 45, head: 'abc', failed: [{ name: 'test', link }] },
    { tracker: made, read: (args) => (asked.push(args), '') },
  );
  assert.deepEqual(asked[0].slice(0, 4), ['run', 'view', '--repo', CODE]);
});

test('the CI state of main is read in the code repo', (t) => {
  const root = rootWith(t, { repo: TICKETS, codeRepo: CODE });
  const asked = [];
  const exec = (cmd, args) => {
    if (cmd !== 'gh') {
      return 'origin/main';
    }
    asked.push(args);
    return args[1] === 'list'
      ? JSON.stringify([{ databaseId: 4, headSha: 'a'.repeat(40), status: 'completed', conclusion: 'failure' }])
      : JSON.stringify({ jobs: [] });
  };
  ciState(root, 'a'.repeat(40), { exec });
  assert.equal(asked.length, 2);
  for (const args of asked) {
    assert.deepEqual(args.slice(-2), ['--repo', CODE]);
  }
});

test('a CI fix ticket of a private repo names nothing of the shared repo', (t) => {
  const { mine } = teamRepo(t);
  enterPrivate(mine, { sharedRepo: CODE });
  const made = [];
  const tracker = {
    findIssue: () => null,
    createIssue: (issue) => (made.push(issue), 9),
    addSubIssue: () => {},
    setPlanned: () => {},
    setStatus: () => {},
  };
  const link = `https://github.com/${CODE}/actions/runs/1/job/2`;
  const read = () => `test\tstep\t2026-01-01T00:00:00Z failed in ${CODE}\n`;
  const failed = [{ name: 'test', link }];
  fixCi({ cfg: { root: mine, repo: TICKETS, codeRepo: CODE }, parent: 45, head: 'abc', failed }, { tracker, read });
  assert.match(made[0].body, /failed in the shared repo/u);
  assert.ok(!made[0].body.includes(CODE));
});
