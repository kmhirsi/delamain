// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { gh } from '../../update-gh-board/board.mjs';
import { SwarmLand } from './land.mjs';

const cfg = {
  repo: 'o/r',
  o: 'o',
  r: 'r',
  projectId: 'P',
  fields: {
    status: { id: 'S', options: { 'In review': 'In review', Done: 'Done' } },
    planned: { id: 'M', options: {} },
    rounds: { id: 'R' },
    cost: { id: 'C' },
  },
};

const noop = () => null;

/** Replace every child process with `answer(args)`, so no real `gh` runs. */
function fakeExec(t, answer) {
  const real = childProcess.execFileSync;
  childProcess.execFileSync = (cmd, args) => answer(args);
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.execFileSync = real;
    syncBuiltinESMExports();
  });
}

const issueJson = (status) =>
  JSON.stringify({
    data: {
      repository: {
        issue: {
          number: 7,
          state: 'OPEN',
          projectItems: {
            nodes: [{ id: 'I', project: { id: 'P' }, fieldValues: { nodes: [{ name: status, field: { id: 'S' } }] } }],
          },
          blockedBy: { nodes: [] },
          subIssues: { nodes: [] },
        },
      },
    },
  });

void test('land closes the ticket with a comment, Rounds and Cost', async (t) => {
  const calls = [];
  let status = 'In progress';
  fakeExec(t, (args) => {
    calls.push(args);
    if (args[0] === 'api') {
      return issueJson(status);
    }
    if (args.includes('--single-select-option-id')) {
      status = args.at(-1);
    }
    return '';
  });
  const ticket = { rounds: 2, cost: 1.234, rows: [], commands: ['npm run check'] };
  const swarm = Object.assign(Object.create(SwarmLand.prototype), {
    cfg,
    base: 'base',
    sw: {},
    t: () => ticket,
    wt: () => '',
    intRole: () => 'int',
    mergeBranch: noop,
    squash: () => 'abcdef0123456789',
    coAuthor: () => '',
    removeWorktrees: noop,
    save: noop,
    emit: noop,
  });
  await swarm.land(7, { title: 'x' }, {});

  const body = calls.find((a) => a[1] === 'comment')?.at(-1);
  assert.match(body ?? '', /Squashed as abcdef0123456789 .*2 round\(s\), API cost \$1\.23[^]*- npm run check/u);
  const numbers = Object.fromEntries(
    calls.filter((a) => a.includes('--number')).map((a) => [a[a.indexOf('--field-id') + 1], a.at(-1)]),
  );
  assert.deepEqual(numbers, { R: '2', C: '1.23' });
  assert.equal(status, 'Done');
});

void test('gh retries an HTTP 502 answer', (t) => {
  let calls = 0;
  fakeExec(t, () => {
    calls++;
    if (calls === 1) {
      throw Object.assign(new Error('gh failed'), { stderr: 'HTTP 502: Bad Gateway' });
    }
    return 'ok';
  });
  assert.equal(gh(['api', 'x']), 'ok');
  assert.equal(calls, 2);
});
