import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, promises, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { declineCascade, offerCascade, renewOffer, settleOffer, updateAsk } from './webui-plan-cascade.mjs';
import { answer, createSession, loadSession, patchSession } from './webui-plan.mjs';
import { staleOf } from './webui-revisions.mjs';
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

const DRAFT = {
  title: 'T',
  body: '## Spec',
  tickets: [{ id: 'one', title: 'One', body: 'b', model: 'Tier 1', blockedBy: [] }],
};
const QUESTION = {
  id: 'off-from-phone',
  question: 'What happens when you turn it off from the phone?',
  recommended: 'x',
};

function turns(...inputs) {
  const queue = [...inputs];
  return () =>
    child(async (one) => {
      one.stdout.write(init);
      one.stdout.write(call(queue.length > 1 ? queue.shift() : queue[0]));
      one.stdout.write(result);
      finish(one);
    });
}

const newImpact = (home, id, file) =>
  patchSession({
    home,
    id,
    patch: () => ({ impact: { files: [{ path: file, change: 'edit', tickets: [], ok: true }], decisions: [] } }),
    revision: { by: 'planner', what: 'Impact estimated' },
  });

async function answeredPlan(t) {
  const [root, home] = [dir(t), dir(t)];
  const spawn = turns({ questions: [QUESTION] }, { questions: [], draft: DRAFT });
  const { id } = await createSession({ home, root, idea: 'an idea', spawn });
  const session = await answer({ home, id, answers: { 'off-from-phone': 'It stops' }, spawn });
  return { ctx: { home, root, spawn }, home, id, session };
}

void test('the turn of the last answer writes the spec and the tickets: they match, and nothing is offered', async (t) => {
  const { ctx, home, id, session } = await answeredPlan(t);

  assert.ok(session.draft, 'the answer turn wrote the draft');
  assert.equal(session.revisions.at(-1).what, 'Answered: What happens when you turn it off from the phone?');
  assert.equal(offerCascade(ctx, { id, from: 'interview', what: QUESTION.question }), null);
  assert.equal(loadSession({ home, id }).cascade ?? null, null);
  assert.equal(staleOf(loadSession({ home, id })), null);
});

void test('an impact that changed after the draft is offered, and the offer goes when the change is taken back', async (t) => {
  const { ctx, home, id } = await answeredPlan(t);
  newImpact(home, id, 'src/a.mjs');
  assert.equal(offerCascade(ctx, { id, from: 'lens', what: undefined }), true);
  const { cascade } = loadSession({ home, id });
  assert.deepEqual([cascade.kind, cascade.lenses, cascade.down], ['impact', false, true]);

  settleOffer(ctx, { id });
  assert.equal(loadSession({ home, id }).cascade.state, 'offered', 'the tickets are still older than the impact');
  patchSession({ home, id, patch: () => ({ impact: null }) });
  settleOffer(ctx, { id });
  assert.equal(loadSession({ home, id }).cascade, null);
});

void test('a scope with no tickets is never out of date, and nothing is offered to rewrite it', async (t) => {
  const { ctx, home, id } = await answeredPlan(t);
  patchSession({ home, id, patch: (s) => ({ draft: { ...s.draft, tickets: [] } }) });
  newImpact(home, id, 'src/a.mjs');
  assert.equal(offerCascade(ctx, { id, from: 'lens', what: 'x' }), null);
  assert.equal(staleOf(loadSession({ home, id })), null);
});

void test('a choice made while an offer waits is what the offer names; with no offer it starts none', async (t) => {
  const { ctx, home, id } = await answeredPlan(t);
  newImpact(home, id, 'src/a.mjs');
  assert.equal(renewOffer(ctx, { id, from: 'choice', what: 'Tabs' }), null);
  offerCascade(ctx, { id, from: 'lens', what: 'fewer files' });
  assert.equal(loadSession({ home, id }).cascade.kind, 'ask');
  renewOffer(ctx, { id, from: 'choice', what: 'Tabs' });
  const { cascade } = loadSession({ home, id });
  assert.deepEqual([cascade.kind, cascade.what], ['choice', 'Tabs']);
});

void test('a finished plan offers the cascade and runs nothing until the owner answers', async (t) => {
  const root = dir(t);
  const home = dir(t);
  const spawn = turns({ questions: [], draft: DRAFT });
  const session = await createSession({ home, root, idea: 'an idea', spawn });
  newImpact(home, session.id, 'src/a.mjs');
  let ran = 0;
  const countingSpawn = () => {
    ran += 1;
    return spawn();
  };
  const offered = offerCascade({ home, root, spawn: countingSpawn }, { id: session.id, from: 'lens', what: 'x' });
  assert.equal(offered, true);
  const after = loadSession({ home, id: session.id });
  assert.equal(after.cascade.state, 'offered');
  assert.deepEqual(Object.keys(after.cascade.steps), ['spec', 'tickets']);
  assert.equal(ran, 0, 'no planner turn started');
  declineCascade({ home, id: session.id });
  assert.equal(loadSession({ home, id: session.id }).cascade, null);
});

void test('updateAsk names the parts that changed and lists what changed', () => {
  const ask = updateAsk({ parts: ['code', 'ui'], lines: ['Architecture: new part Auth'], count: 3 });
  assert.match(ask, /^Architecture and UI changed after you wrote the scope/u);
  assert.match(ask, /- Architecture: new part Auth/u);
  assert.match(ask, /and 2 more changes/u);
});
