import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expectedMs, gateMsOf, pickMachine } from './pick.mjs';

const machine = (id, gateMs) => ({ id, repos: { r: { ok: true, cmd: 'npm test', gateMs } } });
const ran = (id, at, ms = 100, more = {}) => ({
  machine: id,
  repo: 'r',
  cmd: 'npm test',
  result: 'ok',
  at,
  ms,
  ...more,
});

test('the fastest free machine takes the run', () => {
  const pick = pickMachine([machine('slow', 900), machine('fast', 300)], { repo: 'r', runs: [] });
  assert.equal(pick.id, 'fast');
});

test('machines of about the same speed take turns', () => {
  const free = [machine('a', 300), machine('b', 310)];
  assert.equal(pickMachine(free, { repo: 'r', runs: [ran('a', 5, 300)] }).id, 'b');
  assert.equal(pickMachine(free, { repo: 'r', runs: [ran('a', 5, 300), ran('b', 9, 310)] }).id, 'a');
});

test('with no free machine nothing is picked', () => {
  assert.equal(pickMachine([], { repo: 'r', runs: [] }), null);
});

test('the speed of a machine follows its last passing gates, not its failures or other commands', () => {
  const runs = [
    ran('a', 1, 500),
    ran('a', 2, 700),
    ran('a', 3, 600),
    ran('a', 4, 5, { result: 'fail' }),
    ran('a', 5, 2, { cmd: 'node --test x' }),
  ];
  assert.equal(gateMsOf(machine('a', 100), 'r', runs), 600);
  assert.equal(gateMsOf(machine('b', 100), 'r', runs), 100);
});

test('the time of a command is known only after it passed on that machine', () => {
  assert.equal(expectedMs({ machine: 'a', repo: 'r', cmd: 'npm test' }, [ran('a', 1, 40)]), 40);
  assert.equal(expectedMs({ machine: 'b', repo: 'r', cmd: 'npm test' }, [ran('a', 1, 40)]), null);
});
