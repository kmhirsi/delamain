import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { act, gates, withChecks } from '../../fixtures/pipeline-stages-harness.mjs';
import { N, ROLES, runTicket } from '../../fixtures/pipeline-harness.mjs';
import { OPTIONS, REAL } from '../../fixtures/runner-harness.mjs';
import { processAlive } from '../files.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { clearPause, writePause } from './pause.mjs';

const SEEN_MS = 15_000;
const STILL_MS = 3000;
const GATE = `import { appendFileSync, existsSync } from 'node:fs';
const [log, hold] = process.argv.slice(2);
appendFileSync(log, process.pid + '\\n');
const wait = setInterval(() => existsSync(hold) || clearInterval(wait), 200);
`;

async function until(ms, what, check) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile(() => !check())) {
    assert.ok(Date.now() < end, `${what} did not happen within ${ms} ms`);
    await REAL.sleep(50);
  }
}

function slowGate(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-slow-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = (name) => path.join(dir, name);
  writeFileSync(file('gate.mjs'), GATE);
  writeFileSync(file('hold'), '');
  return {
    command: `node "${file('gate.mjs')}" "${file('runs.log')}" "${file('hold')}"`,
    release: () => rmSync(file('hold')),
    pids: () =>
      existsSync(file('runs.log')) ? readFileSync(file('runs.log'), 'utf8').trim().split('\n').map(Number) : [],
  };
}

const held = (runner) => {
  const loop = runner.loop.bind(runner);
  runner.loop = (options) => runner.holdRun(() => loop(options));
};

void test(
  'Pause now stops a running test run at once, and Resume starts it again from the beginning',
  OPTIONS,
  async (t) => {
    const gate = slowGate(t);
    let runner;
    const done = runTicket(t, {
      repo: { name: 'pause-cut', roles: ROLES },
      pipeline: withChecks(gates('gates', 'hard', [gate.command])),
      title: 'Two files',
      swarm: { slots: 2, checks: [] },
      agents: { answer: (run) => ({ out: act(run, {}) }) },
      before: (swarm) => {
        runner = swarm;
        held(swarm);
      },
    });
    await until(OPTIONS.timeout, 'the test run', () => gate.pids().length === 1);
    writePause(runner.dir, runner.key, { mode: 'hard', until: null, reason: 'paused by the owner', by: 'user' });
    await until(SEEN_MS, 'the end of the test run', () => !processAlive(gate.pids()[0]));
    gate.release();
    await REAL.sleep(STILL_MS);
    assert.equal(gate.pids().length, 1, 'nothing starts while the run is paused');

    clearPause(runner.dir, runner.key);
    const { log, state } = await done;
    assert.equal(gate.pids().length, 2);
    assert.match(log, /PAUSED hard \(paused by the owner\)/u);
    assert.match(log, new RegExp(`#${N} check .* cut by the pause; it starts again on resume`, 'u'));
    assert.match(log, /RESUMED/u);
    assert.equal(state.rounds, 1, 'a cut test run is no failed round');
    assert.doesNotMatch(log, /check failed/u);
  },
);
