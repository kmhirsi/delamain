import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { boardWrite } from '../../fixtures/board-write.mjs';
import { FIELDS, OPTIONS, REAL, makeRepo } from '../../fixtures/pipeline-work-harness.mjs';
import { git } from '../run-files/proc.mjs';
import { Swarm } from './loop.mjs';

const PARENT = 100;
const HUMAN = 3;
const HOUR_MS = 3600e3;

function tracker(remaining) {
  const state = new Map([PARENT, 1, 2, HUMAN].map((n) => [n, 'OPEN']));
  const reads = [];
  const fieldsOf = (n) => [
    { name: 'Ready', field: { id: 'S' } },
    { name: n === HUMAN ? 'Human' : 'Tier 2', field: { id: 'M' } },
  ];
  const issueOf = (n) => ({
    id: `N${n}`,
    number: n,
    state: state.get(n),
    title: `Ticket ${n}`,
    body: '## What to build\n\nA thing.',
    projectItems: { nodes: [{ id: `I${n}`, project: { id: 'P' }, fieldValues: { nodes: fieldsOf(n) } }] },
    blockedBy: { nodes: n === HUMAN ? [1, 2].map((b) => ({ number: b, state: state.get(b) })) : [] },
    blocking: { nodes: [] },
    subIssues: { nodes: n === PARENT ? [1, 2, HUMAN].map(issueOf) : [] },
  });
  const gh = (args) => {
    const write = boardWrite(args);
    if (write) {
      return write.answer;
    }
    if (args.some((arg) => arg.includes('rateLimit'))) {
      const left = remaining.length > 1 ? remaining.shift() : remaining[0];
      if (left === null) {
        throw new Error('no network');
      }
      const resetAt = new Date(Date.now() + HOUR_MS).toISOString();
      return JSON.stringify({ data: { rateLimit: { remaining: left, resetAt } } });
    }
    const n = Number(args.find((arg) => /^n=\d+$/u.test(arg))?.slice(2));
    if (args[1] !== 'graphql' || !n) {
      return '';
    }
    reads.push(n);
    return JSON.stringify({ data: { repository: { issue: issueOf(n) } } });
  };
  return { gh, reads, close: (n) => state.set(n, 'CLOSED') };
}

async function play(t, remaining) {
  const root = makeRepo(t, []);
  git(root, 'branch', `parent/${PARENT}`);
  const board = tracker(remaining);
  t.after(() => {
    childProcess.execFileSync = REAL.execFileSync;
    syncBuiltinESMExports();
  });
  childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? board.gh(args) : REAL.execFileSync(cmd, args, opts));
  syncBuiltinESMExports();
  t.mock.method(console, 'log', () => null);
  const swarm = {
    claudeBin: path.join(root, '.claude', 'claude-fake'),
    autoPause: false,
    slots: 1,
    designNotes: false,
  };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS, swarm };
  const run = new Swarm(cfg, `t${PARENT}`, `parent/${PARENT}`);
  const readsAtScan = [];
  const started = [];
  run.nextScan = async () => {
    readsAtScan.push(board.reads.length);
    await REAL.sleep(5);
  };
  run.runTicket = (n) => {
    started.push(n);
    board.close(n);
    return Promise.resolve();
  };
  await run.loop({ parent: PARENT });
  return { started, readsAtScan, reads: board.reads, log: readFileSync(run.logPath, 'utf8') };
}

void test('a run short of GitHub quota reads no board until it is back, and does not end', OPTIONS, async (t) => {
  const { started, readsAtScan, log } = await play(t, [40, 40, 5000]);
  assert.deepEqual(readsAtScan.slice(0, 2), [0, 0]);
  assert.deepEqual(started, [1, 2]);
  assert.equal(log.match(/GITHUB quota low \(40 left\)/gu).length, 1);
  assert.match(log, /GITHUB quota is back/u);
});

void test('a quota that cannot be read holds nothing back', OPTIONS, async (t) => {
  const { started, log } = await play(t, [null]);
  assert.deepEqual(started, [1, 2]);
  assert.doesNotMatch(log, /GITHUB quota/u);
});

void test('the demo check reads in full only the Human tickets', OPTIONS, async (t) => {
  const { reads } = await play(t, [5000]);
  const firstScan = reads.slice(0, reads.indexOf(1));
  assert.deepEqual(firstScan, [PARENT, PARENT, HUMAN]);
});
