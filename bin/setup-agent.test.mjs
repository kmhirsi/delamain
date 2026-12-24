import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { AGENT_LATER, agentQuestion, offerAgent } from './setup-agent.mjs';
import { runSetup } from './setup.mjs';

const ROOT = path.join(tmpdir(), 'delamain-setup-agent');
const PROMPT = 'Finish the Delamain setup of this repo.';

function fakes({ answer = 'y', tty = true, bin = 'C:/tools/claude.exe', code = 0 } = {}) {
  const calls = { asked: [], runs: [], logs: [] };
  const deps = {
    log: (line) => calls.logs.push(String(line)),
    tty,
    ask: async (question) => {
      calls.asked.push(question);
      return answer;
    },
    claude: () => {
      if (!bin) {
        throw new Error('claude CLI not found');
      }
      return bin;
    },
    run: (file, prompt, cwd) => {
      calls.runs.push({ file, prompt, cwd });
      return code;
    },
  };
  return { deps, calls };
}

const offer = (deps, more = {}) => offerAgent({ root: ROOT, left: 3, prompt: PROMPT, ...more }, deps);

void test('on a terminal, a yes opens Claude Code in the repo with the setup prompt and no permission flag', async () => {
  const { deps, calls } = fakes();
  assert.equal(await offer(deps), 'ran');
  assert.equal(calls.asked.length, 1);
  assert.match(calls.asked[0], /Let Claude Code set up the 3 things left\?/u);
  assert.match(calls.asked[0], /asks you before each file it writes and each command it runs\. \[y\/N\] $/u);
  assert.deepEqual(calls.runs, [{ file: 'C:/tools/claude.exe', prompt: PROMPT, cwd: ROOT }]);
});

void test('a no, or an empty answer, opens nothing and says how to do it later', async () => {
  const tries = ['n', '', 'maybe'].map((answer) => fakes({ answer }));
  const results = await Promise.all(tries.map(({ deps }) => offer(deps)));
  assert.deepEqual(results, ['declined', 'declined', 'declined']);
  for (const { calls } of tries) {
    assert.deepEqual(calls.runs, []);
    assert.deepEqual(calls.logs, AGENT_LATER);
  }
});

void test('without a terminal nothing is asked, and the way to do it later is printed', async () => {
  const { deps, calls } = fakes({ tty: false });
  assert.equal(await offer(deps), 'later');
  assert.deepEqual(calls.asked, []);
  assert.deepEqual(calls.runs, []);
  assert.match(calls.logs.join('\n'), /setup --agent/u);
});

void test('--agent goes without asking, even without a terminal, and --no-agent never asks', async () => {
  const yes = fakes({ tty: false });
  assert.equal(await offer(yes.deps, { choice: true }), 'ran');
  assert.deepEqual(yes.calls.asked, []);
  assert.equal(yes.calls.runs.length, 1);
  const no = fakes();
  assert.equal(await offer(no.deps, { choice: false }), 'later');
  assert.deepEqual(no.calls.asked, []);
  assert.deepEqual(no.calls.runs, []);
});

void test('nothing is offered when everything is set up', async () => {
  const { deps, calls } = fakes();
  assert.equal(await offer(deps, { left: 0, prompt: null }), 'done');
  assert.deepEqual(calls.asked, []);
  assert.deepEqual(calls.logs, []);
});

void test('a machine without Claude Code is told how to install it, and nothing runs', async () => {
  const { deps, calls } = fakes({ bin: null });
  assert.equal(await offer(deps), 'missing');
  assert.deepEqual(calls.runs, []);
  assert.match(calls.logs.join('\n'), /Claude Code is not on this machine/u);
});

void test('the question names one thing in the singular', () => {
  assert.match(agentQuestion(1), /the 1 thing left\?/u);
});

function setupDeps(root, offers, reports) {
  const logs = [];
  let n = 0;
  return {
    logs,
    deps: {
      exec: () => '',
      runInit: () => {},
      initBoard: () => {},
      runChecks: () => reports[Math.min(n++, reports.length - 1)],
      offerAgent: async (asked) => {
        offers.push(asked);
        return asked.choice === true ? 'ran' : 'later';
      },
      log: (line = '') => logs.push(String(line)),
    },
  };
}

void test('setup offers the agent the setup prompt of Health, and counts again after the session', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-setup-agent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const offers = [];
  const before = { done: 13, total: 21, left: 8, blocking: 1, setup: PROMPT };
  const after = { done: 21, total: 21, left: 0, blocking: 0, setup: null };
  const { deps, logs } = setupDeps(root, offers, [before, after]);
  const result = await runSetup(['--root', root, '--skip-board', '--agent'], deps);
  assert.deepEqual(offers, [{ root, left: 8, prompt: PROMPT, choice: true }]);
  assert.equal(result.agent, 'ran');
  assert.equal(result.done, 21);
  assert.ok(logs.includes('\nSet up: 13 of 21 · 8 left (1 blocking)'));
  assert.ok(logs.includes('\nSet up: 21 of 21 (0 blocking)'));
  assert.ok(logs.includes('Next step: npx @kmhirsi/delamain webui'));
});

void test('setup --no-agent passes the refusal on, and --agent with --no-agent is refused', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-setup-agent-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const offers = [];
  const { deps, logs } = setupDeps(root, offers, [{ done: 1, total: 2, left: 1, blocking: 0, setup: PROMPT }]);
  await runSetup(['--root', root, '--skip-board', '--no-agent'], deps);
  assert.equal(offers[0].choice, false);
  assert.equal(logs.includes('Next step: npx @kmhirsi/delamain webui'), false);
  await assert.rejects(runSetup(['--root', root, '--agent', '--no-agent'], deps), /not both/u);
});
