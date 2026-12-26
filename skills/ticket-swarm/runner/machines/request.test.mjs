import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { machinesFixture, silentRecord } from '../../fixtures/machines-harness.mjs';
import { runOnMachines } from './pool.mjs';
import { namedEnv, swarmAt } from './request.mjs';

const board = (root) => path.join(root, 'docs', 'agents', 'board.json');
const say = (word) => `node -e "console.log('installed by ${word}')"`;

function worktree(f, swarm) {
  const tree = path.join(f.base, 'tree');
  f.git('worktree', 'add', '-q', '-b', 'feat', tree);
  writeFileSync(board(tree), JSON.stringify({ swarm }));
  return tree;
}

async function outputOf(f, cwd, cmd = 'node say.mjs') {
  let out = '';
  const job = { cwd, cmd, kind: 'quick' };
  const onOut = (chunk) => {
    out += chunk;
  };
  const result = await runOnMachines(job, { home: f.home, dial: f.dial, newRecord: silentRecord, onOut });
  assert.equal(result.code, 0);
  return out;
}

test('a run takes the settings of the worktree that asks, not of the main checkout', async (t) => {
  const f = machinesFixture(t, { install: say('main') });
  f.join('atlas');
  const tree = worktree(f, { install: say('the branch') });
  assert.match(await outputOf(f, tree), /installed by the branch/u);
  assert.match(await outputOf(f, f.root), /installed by main/u);
});

test('settings that git does not have come from the main checkout', async (t) => {
  const f = machinesFixture(t, { install: 'x' });
  const text = readFileSync(board(f.root), 'utf8');
  rmSync(board(f.root));
  f.git('add', '-A');
  f.git('commit', '-q', '-m', 'private');
  writeFileSync(board(f.root), text);
  assert.deepEqual(await swarmAt(f.root, f.git('rev-parse', 'HEAD')), { install: 'x' });
});

test('only the variables that the repo names leave this PC', async (t) => {
  const env = { API_URL: 'http://a', TOKEN: 'secret', 'BAD-NAME': 'x' };
  assert.deepEqual(namedEnv(['API_URL', 'MISSING', 'BAD-NAME'], env), { API_URL: 'http://a' });
  assert.deepEqual(namedEnv(undefined, env), {});
  const f = machinesFixture(t, { machine: { env: ['DELAMAIN_TEST_WORD'] } });
  f.join('atlas');
  process.env.DELAMAIN_TEST_WORD = 'from the caller';
  t.after(() => delete process.env.DELAMAIN_TEST_WORD);
  const calls = [];
  const dial = (machine) => {
    const line = f.dial(machine);
    return {
      ...line,
      call: async (args, input) => {
        calls.push([args[0], input]);
        return await line.call(args, input);
      },
    };
  };
  await outputOf({ ...f, dial }, f.root);
  const sent = JSON.parse(calls.find(([verb]) => verb === 'start')[1]);
  assert.deepEqual(sent.env, { DELAMAIN_TEST_WORD: 'from the caller' });
});
