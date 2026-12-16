// Tests for what a demo proof does: gap tickets, the loop cap and blocked demos, with a fake tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as tick } from 'node:timers/promises';
import { acceptedHead, gapsClosed, onProof } from './demo-gaps.mjs';
import { proofDir, writeProof } from './proof.mjs';

const PARENT = 267;
const HUMAN = 300;
const MILESTONE = `human-${HUMAN}`;
const MODELS = ['Tier 1', 'Tier 2', 'Tier 3'];

/** An in-memory tracker. Every call is kept in `calls`, also of methods it does not model. */
function fakeTracker() {
  const issues = new Map(
    [PARENT, HUMAN].map((n) => [n, { n, number: n, title: `Issue ${n}`, body: '', state: 'OPEN' }]),
  );
  const created = [];
  const parents = new Map();
  const planned = new Map();
  const links = new Set();
  const comments = [];
  const calls = [];
  let next = 400;
  const model = {
    getIssue: (n) => ({ ...issues.get(n) }),
    findIssue: (text) => [...issues.values()].find((i) => i.body.includes(text))?.n ?? null,
    createIssue(issue) {
      const n = next++;
      issues.set(n, { ...issue, n, number: n, state: 'OPEN' });
      created.push(n);
      return n;
    },
    addSubIssue: (parent, n) => void parents.set(n, parent),
    addBlockedBy: (n, blocker) => void links.add(`${n}<-${blocker}`),
    setPlanned: (n, name) => void planned.set(n, name),
    comments: (n) => comments.filter((c) => c.n === n).map((c) => c.body),
    comment: (n, body) => void comments.push({ n, body }),
    closeIssue: (n) => void (issues.get(n).state = 'CLOSED'),
    reopenIssue: (n) => void (issues.get(n).state = 'OPEN'),
    addLabel: () => {},
    addLabels: () => {},
    setStatus: () => {},
  };
  const tracker = Object.fromEntries(
    Object.entries(model).map(([name, fn]) => [
      name,
      (...args) => {
        calls.push({ name, args });
        return fn(...args);
      },
    ]),
  );
  return { tracker, issues, created, parents, planned, links, calls };
}

const gap = (id, planned) => ({
  id,
  story: `As a user I can ${id}`,
  problem: `Cannot ${id}`,
  evidence: `${id}.png`,
  size: 'small',
  planned,
});

const gapsOf = (attempt) => MODELS.map((m) => gap(`do-${m.toLowerCase()}-${attempt}`, m));

/** A temp repo with its tracker and recorders; `answer` is what the owner picks in a raised item. */
function setup(t, { answer } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'demo-gaps-'));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const fake = fakeTracker();
  const raised = [];
  const demos = [];
  const owner = { answer };
  const deps = {
    cfg: { root, repo: 'owner/repo', swarm: {} },
    tracker: fake.tracker,
    raise: async (item) => {
      raised.push(item);
      return owner.answer;
    },
    startDemo: async (...args) => void demos.push(args),
    log: () => {},
  };
  /** Write the proof of one attempt as a demo does, then hand it to `onProof`. */
  const prove = async (verdict, { attempt = 1, milestone = MILESTONE, ...over } = {}) => {
    const proof = {
      version: 1,
      parent: PARENT,
      milestone,
      attempt,
      head: `head${attempt}`.padEnd(40, '0'),
      base: 'b'.repeat(40),
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: '2026-01-01T00:10:00.000Z',
      verdict,
      reason: '',
      scenarios: [],
      gaps: verdict === 'GAPS' ? gapsOf(attempt) : [],
      script: null,
      cost: null,
      ...over,
    };
    writeProof(proofDir(root, PARENT, milestone, attempt), proof);
    const result = await onProof(proof, deps);
    await tick();
    await tick();
    return { proof, result };
  };
  return { ...fake, root, deps, raised, demos, owner, prove };
}

/** Every state the runner could have kept: the JSON files under the repo, and the config. */
function states({ root, deps }) {
  const files = readdirSync(root, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.json') && !f.endsWith('proof.json'));
  const read = files.map((f) => JSON.parse(readFileSync(path.join(root, f), 'utf8')));
  return [...read, deps.cfg, ...(deps.cfg.state ? [deps.cfg.state] : [])];
}

const accepted = (env, milestone = MILESTONE) =>
  states(env)
    .map((s) => acceptedHead(s, PARENT, milestone))
    .find(Boolean);

/** Two loops of gap tickets, each closed again. */
async function twoLoops(env) {
  const loop = async (attempt) => {
    const { result } = await env.prove('GAPS', { attempt });
    assert.equal(result.action, 'tickets', `GAPS ${attempt} opens tickets`);
    for (const n of result.children) {
      env.tracker.closeIssue(n);
    }
  };
  await loop(1);
  await loop(2);
  assert.equal(env.created.length, 6);
  assert.equal(env.raised.length, 0, 'the first two loops ask nothing');
}

test('GAPS with 3 findings opens 3 demo-gap children under the parent, planned as given', async (t) => {
  const env = setup(t);
  const { proof, result } = await env.prove('GAPS');

  assert.equal(result.action, 'tickets');
  assert.equal(env.created.length, 3);
  assert.deepEqual([...result.children].toSorted(), [...env.created].toSorted());
  for (const g of proof.gaps) {
    const n = env.created.find((c) => env.issues.get(c).title.includes(g.problem));
    assert.ok(n, `an issue titled from "${g.problem}"`);
    const issue = env.issues.get(n);
    const section = issue.body.split(/^#+\s*Acceptance.*$/imu)[1];
    assert.ok(section, 'the body has an acceptance section');
    assert.ok(section.split(/^#+\s/mu)[0].includes(g.story), 'the story is an acceptance item');
    assert.ok(issue.body.includes(`p${PARENT}`) && issue.body.includes(`${MILESTONE}-1`), 'names the proof folder');
    assert.equal(env.parents.get(n), PARENT);
    assert.equal(env.planned.get(n), g.planned);
    const labelled = env.calls.some(
      (c) =>
        (c.name === 'createIssue' && c.args[0].title === issue.title && JSON.stringify(c.args).includes('demo-gap')) ||
        (c.args[0] === n && JSON.stringify(c.args).includes('demo-gap')),
    );
    assert.ok(labelled, `#${n} is labelled demo-gap`);
  }
  assert.equal(env.raised.length, 0);
  assert.equal(env.demos.length, 0, 'no new demo while the gap tickets are open');
});

test('at a Human milestone each gap ticket blocks the Human ticket', async (t) => {
  const env = setup(t);
  await env.prove('GAPS');

  assert.equal(env.created.length, 3);
  for (const n of env.created) {
    assert.ok(env.links.has(`${HUMAN}<-${n}`), `#${n} blocks #${HUMAN}`);
  }
});

test('at the PR milestone the gap tickets are recorded as merge blockers of the parent', async (t) => {
  const env = setup(t);
  await env.prove('GAPS', { milestone: 'pr' });

  assert.equal(env.created.length, 3);
  const kept = JSON.stringify(states(env));
  for (const n of env.created) {
    assert.equal(env.parents.get(n), PARENT);
    assert.ok(env.links.has(`${PARENT}<-${n}`) || new RegExp(`\\b${n}\\b`, 'u').test(kept), `#${n} blocks the merge`);
    assert.ok(!env.links.has(`${HUMAN}<-${n}`));
  }
});

test('gap tickets that are still open are not closed gaps', async (t) => {
  assert.equal(gapsClosed({}, PARENT, MILESTONE), false);
  const env = setup(t);
  await env.prove('GAPS');

  for (const state of states(env)) {
    assert.equal(gapsClosed(state, PARENT, MILESTONE), false);
  }
});

test('PASS is done: no ticket, no question, no new demo', async (t) => {
  const env = setup(t);
  const { result } = await env.prove('PASS');

  assert.equal(result.action, 'done');
  assert.deepEqual([env.created.length, env.raised.length, env.demos.length], [0, 0, 0]);
});

test('the third GAPS of a milestone asks instead of opening tickets', async (t) => {
  const env = setup(t, { answer: 'Hold' });
  await twoLoops(env);
  const { result } = await env.prove('GAPS', { attempt: 3 });

  assert.equal(result.action, 'ask');
  assert.equal(env.created.length, 6);
  assert.equal(env.raised.length, 1);
  const item = JSON.stringify(env.raised[0]);
  for (const label of ['Accept as is', 'One more loop', 'Hold']) {
    assert.ok(item.includes(label), `offers ${label}`);
  }
});

test('the loop cap counts each milestone by itself', async (t) => {
  const env = setup(t);
  await twoLoops(env);
  const { result } = await env.prove('GAPS', { milestone: 'pr' });

  assert.equal(result.action, 'tickets');
  assert.equal(env.created.length, 9);
});

test('Hold opens nothing, starts nothing and accepts no head', async (t) => {
  const env = setup(t, { answer: 'Hold' });
  await twoLoops(env);
  await env.prove('GAPS', { attempt: 3 });

  assert.equal(env.created.length, 6);
  assert.equal(env.demos.length, 0);
  assert.equal(accepted(env), undefined);
});

test('Accept as is records the accepted head of that milestone only', async (t) => {
  assert.ok(!acceptedHead({}, PARENT, MILESTONE));
  const env = setup(t, { answer: 'Accept as is' });
  await twoLoops(env);
  const { proof } = await env.prove('GAPS', { attempt: 3 });

  assert.equal(env.created.length, 6);
  assert.equal(env.demos.length, 0);
  assert.equal(accepted(env), proof.head);
  assert.equal(accepted(env, 'pr'), undefined);
});

test('One more loop opens the gap tickets of the third demo', async (t) => {
  const env = setup(t, { answer: 'One more loop' });
  await twoLoops(env);
  const { proof } = await env.prove('GAPS', { attempt: 3 });

  assert.equal(env.raised.length, 1);
  assert.equal(env.created.length, 9);
  for (const n of env.created.slice(6)) {
    assert.ok(env.links.has(`${HUMAN}<-${n}`));
    assert.ok(proof.gaps.some((g) => env.issues.get(n).title.includes(g.problem)));
  }
  assert.equal(accepted(env), undefined);
});

test('BLOCKED opens nothing and raises one item with the reason and Demonstrate now', async (t) => {
  const env = setup(t);
  const { result } = await env.prove('BLOCKED', { reason: 'no browser on this machine' });

  assert.equal(result.action, 'blocked');
  assert.equal(env.created.length, 0);
  assert.equal(env.raised.length, 1);
  const item = JSON.stringify(env.raised[0]);
  assert.ok(item.includes('no browser on this machine'));
  assert.ok(item.includes('Demonstrate now'));
  assert.equal(env.demos.length, 0, 'no demo until the owner asks');
});

test('Demonstrate now on a BLOCKED item starts one demo', async (t) => {
  const env = setup(t, { answer: 'Demonstrate now' });
  await env.prove('BLOCKED', { reason: 'the app does not start' });

  assert.equal(env.demos.length, 1);
  assert.equal(env.created.length, 0);
});
