import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, promises, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { declineCascade, offerCascade, updateAsk } from './webui-plan-cascade.mjs';
import { createSession, loadSession } from './webui-plan.mjs';
import { runTurn } from './webui-plan-turn.mjs';

const TOOL_NAME = 'mcp__swarm-plan__ask';
const line = (value) => `${JSON.stringify(value)}\n`;
const init = line({ type: 'system', subtype: 'init', session_id: 'sess-1' });
const result = line({ type: 'result', result: 'ok', session_id: 'sess-1', total_cost_usd: 0.1 });
const call = (input) =>
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: TOOL_NAME, input }] } });

function dir(t) {
  const made = mkdtempSync(path.join(tmpdir(), 'webui-cascade-'));
  t.after(async () => {
    await promises.rm(made, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return made;
}

function child(feed) {
  const one = new EventEmitter();
  one.pid = process.pid;
  one.stdout = new PassThrough();
  one.stderr = new PassThrough();
  one.stdin = new PassThrough();
  one.kill = () => true;
  void feed(one);
  return one;
}

const finish = (one) => {
  one.stdout.end();
  one.stderr.end();
  setImmediate(() => one.emit('close', 0, null));
};

void test('runTurn gives the rounds to onRounds while the turn still runs', async (t) => {
  const root = dir(t);
  const seen = [];
  let open = true;
  const spawn = () =>
    child(async (one) => {
      one.stdout.write(init);
      one.stdout.write(call({ questions: [{ id: 'a', question: 'A?', recommended: 'x' }] }));
      await sleep(30);
      assert.equal(seen.length, 1, 'the first round arrived before the turn ended');
      assert.equal(open, true);
      one.stdout.write(call({ questions: [{ id: 'b', question: 'B?', recommended: 'y' }] }));
      await sleep(30);
      open = false;
      one.stdout.write(result);
      finish(one);
    });
  const turn = await runTurn({ root, spawn, cfg: {}, onRounds: (rounds) => seen.push(rounds.length) }, null, 'idea');
  assert.deepEqual(seen, [1, 2]);
  assert.equal(turn.rounds.length, 2);
});

const oneResult = () =>
  child((one) => {
    one.stdout.write(init);
    one.stdout.write(result);
    finish(one);
  });

void test('runTurn records the cost of the turn once, under the role it ran as', async (t) => {
  const root = dir(t);
  await runTurn({ root, spawn: oneResult, cfg: {}, role: 'designer' }, null, 'idea');
  const lines = readFileSync(path.join(root, '.claude', 'swarm', 'usage.jsonl'), 'utf8')
    .trim()
    .split('\n');
  assert.equal(lines.length, 1);
  const record = JSON.parse(lines[0]);
  assert.equal(record.role, 'designer');
  assert.equal(record.key, 'webui');
  assert.equal(record.costUsd, 0.1);
  assert.equal(record.provider, 'claude');
});

void test('runTurn finds a tool call that a chunk boundary splits', async (t) => {
  const root = dir(t);
  const seen = [];
  const text = call({ questions: [{ id: 'a', question: 'A?', recommended: 'x' }] });
  const cut = Math.floor(text.length / 2);
  const spawn = () =>
    child(async (one) => {
      one.stdout.write(init);
      one.stdout.write(text.slice(0, cut));
      await sleep(20);
      one.stdout.write(text.slice(cut));
      await sleep(20);
      one.stdout.write(result);
      finish(one);
    });
  await runTurn({ root, spawn, cfg: {}, onRounds: (rounds) => seen.push(rounds.length) }, null, 'idea');
  assert.deepEqual(seen, [1]);
});

void test('a finished plan offers the cascade and runs nothing until the owner answers', async (t) => {
  const root = dir(t);
  const home = dir(t);
  const draft = { title: 'T', body: '## Spec', tickets: [] };
  const spawn = () =>
    child(async (one) => {
      one.stdout.write(init);
      one.stdout.write(call({ questions: [], draft }));
      one.stdout.write(result);
      finish(one);
    });
  const session = await createSession({ home, root, idea: 'an idea', spawn });
  let ran = 0;
  const countingSpawn = () => {
    ran += 1;
    return spawn();
  };
  const offered = offerCascade({ home, root, spawn: countingSpawn }, { id: session.id, from: 'interview', what: 'x' });
  assert.equal(offered, true);
  const after = loadSession({ home, id: session.id });
  assert.equal(after.cascade.state, 'offered');
  assert.deepEqual(Object.keys(after.cascade.steps), ['spec', 'tickets']);
  assert.equal(ran, 0, 'no planner turn started');
  declineCascade({ home, id: session.id });
  assert.equal(loadSession({ home, id: session.id }).cascade, null);
});

void test('updateAsk names the tiles that changed and lists what changed', () => {
  const ask = updateAsk({ parts: ['code', 'ui'], lines: ['Architecture: new part Auth'], count: 3 });
  assert.match(ask, /^Architecture and UI changed after you wrote the spec/u);
  assert.match(ask, /- Architecture: new part Auth/u);
  assert.match(ask, /and 2 more changes/u);
});
