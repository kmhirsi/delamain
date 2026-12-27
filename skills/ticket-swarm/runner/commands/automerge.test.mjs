import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, promises, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { autoMerge, automergeCommand, setAutoMerge, withAutoMerge } from './automerge.mjs';
import { openDecisions } from '../pause/decisions.mjs';
import { readLanding, writeLanding } from '../merge/landing.mjs';
import { AGENT_ALLOW, AGENT_DENY, SELF } from '../../providers/index.mjs';

const PARENT = 45;
const HEAD = 'parent/45';
const OLD = 'aaaa1111aaaa1111';
const NEW = 'bbbb2222bbbb2222';
const MAIN = 'refs/remotes/origin/main';
const URL = 'https://github.com/o/r/pull/7';
const GREEN = [{ name: 'test', state: 'SUCCESS', bucket: 'pass' }];

const cfgOf = (on = true, root = 'C:/fake/root', demonstrator = true) => ({
  root,
  repo: 'o/r',
  swarm: { autoMerge: on, demonstrator },
});

const proofOf = (head, verdict = 'PASS') => ({
  version: 1,
  parent: PARENT,
  milestone: 'pr',
  attempt: 1,
  head,
  base: MAIN,
  startedAt: '2026-01-01T00:00:00Z',
  endedAt: '2026-01-01T00:05:00Z',
  verdict,
  reason: verdict === 'BLOCKED' ? 'no browser' : null,
  scenarios: [],
  gaps: [],
});

function rootWith(t, accepted) {
  const root = mkdtempSync(path.join(tmpdir(), 'automerge-proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (accepted) {
    const dir = path.join(root, '.claude', 'swarm', 'proofs', `p${PARENT}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'gaps.json'), JSON.stringify({ parent: PARENT, milestones: { pr: { accepted } } }));
  }
  return root;
}

function world(over = {}) {
  const w = {
    base: 'main',
    head: OLD,
    mergeable: ['MERGEABLE'],
    checks: [GREEN],
    children: [{ number: 50, state: 'CLOSED' }],
    blockers: [],
    refs: new Set([`refs/heads/${HEAD}`]),
    ancestors: new Set([`${MAIN} ${OLD}`, `${OLD} refs/heads/${HEAD}`]),
    fetchOk: true,
    pushOk: true,
    catchUpCode: 0,
    mergeCode: 0,
    landsOnMerge: true,
    lag: 0,
    proof: (head) => proofOf(head),
    demoRuns: [],
    onProof: { action: 'done' },
    settled: { children: [], again: false },
    fixTicket: null,
    ...over,
  };
  const calls = {
    order: [],
    git: [],
    gh: [],
    catchUp: [],
    raised: [],
    closed: [],
    merges: [],
    pushes: [],
    checksAt: [],
    checkReads: [],
    proofReads: [],
    demos: [],
    recaptures: [],
    shots: [],
    dropped: [],
    answers: [],
    proofs: [],
    fixes: [],
  };
  let clock = 0;
  const ghHead = () => {
    if (w.head !== OLD && w.lag > 0) {
      w.lag -= 1;
      return OLD;
    }
    return w.head;
  };
  const pr = () => ({
    number: 7,
    url: URL,
    baseRefName: w.base,
    headRefName: HEAD,
    headRefOid: ghHead(),
    mergeable: w.mergeable.length > 1 ? w.mergeable.shift() : w.mergeable[0],
    state: 'OPEN',
  });
  const deps = {
    git: (root, ...args) => {
      calls.git.push(args);
      if (args[0] === 'symbolic-ref') {
        return 'origin/main';
      }
      if (args[0] === 'rev-parse') {
        return w.head;
      }
      throw new Error(`unexpected git ${args.join(' ')}`);
    },
    gitOk: (root, ...args) => {
      calls.git.push(args);
      calls.order.push(args.join(' '));
      if (args[0] === 'fetch') {
        return w.fetchOk;
      }
      if (args[0] === 'rev-parse') {
        return w.refs.has(args.at(-1));
      }
      if (args[0] === 'merge-base') {
        return w.ancestors.has(`${args[2]} ${args[3]}`);
      }
      if (args[0] === 'push') {
        calls.pushes.push(args);
        return w.pushOk;
      }
      return false;
    },
    gh: (args) => {
      calls.gh.push(args);
      if (calls.gh.length > 5000) {
        throw new Error('gh polled without end');
      }
      const [, verb] = args;
      if (verb === 'list') {
        return { code: 0, out: JSON.stringify(w.noPr ? [] : [pr()]), err: '' };
      }
      if (verb === 'view') {
        return { code: 0, out: JSON.stringify(pr()), err: '' };
      }
      if (verb === 'checks') {
        const at = ghHead();
        calls.checksAt.push(at);
        const now = at !== w.head ? GREEN : w.checks.length > 1 ? w.checks.shift() : w.checks[0];
        calls.checkReads.push({
          sha: at,
          green: now.length > 0 && now.every((c) => c.bucket === 'pass'),
        });
        return { code: now.length > 0 ? 0 : 1, out: JSON.stringify(now), err: '' };
      }
      if (verb === 'merge') {
        calls.merges.push(args);
        calls.order.push('merge');
        if (w.mergeCode === 0 && w.landsOnMerge) {
          w.ancestors.add(`${w.head} ${MAIN}`);
        }
        return { code: w.mergeCode, out: '', err: w.mergeCode === 0 ? '' : 'merge refused' };
      }
      throw new Error(`unexpected gh ${args.join(' ')}`);
    },
    getIssue: (cfg, n) => {
      assert.equal(n, PARENT);
      return { number: n, state: 'OPEN', children: w.children, blockers: w.blockers };
    },
    closeParent: (cfg, n, body) => {
      calls.closed.push({ n, body });
      calls.order.push('close');
    },
    latestProof: (root, parent, milestone, { head }) => {
      calls.proofReads.push({ root, parent, milestone, head });
      return w.proof(head);
    },
    startDemo: (...args) => {
      calls.demos.push(args);
      w.onDemo?.(w);
      return 'started';
    },
    demoRuns: () => w.demoRuns.shift() ?? null,
    settle: async (cfg, parent, answer) => {
      calls.answers.push(answer);
      return w.settled;
    },
    onProof: async (proof) => {
      calls.proofs.push(proof);
      return w.onProof;
    },
    fixCi: (args) => {
      calls.fixes.push(args);
      return w.fixTicket;
    },
    capture: async (at, { seen }) => {
      calls.shots.push(at.head);
      await w.onShots?.(seen);
    },
    dropShots: (root, parent) => void calls.dropped.push(parent),
    recapture: (args) => {
      calls.recaptures.push(args);
      calls.order.push('recapture');
      if (w.recaptureFails) {
        throw new Error('no capture today');
      }
    },
    catchUp: (root, n, ref) => {
      calls.catchUp.push({ n, ref });
      if (w.catchUpCode === 0) {
        w.head = NEW;
        w.ancestors.add(`${MAIN} ${NEW}`);
      }
      return { code: w.catchUpCode, out: w.catchUpCode === 0 ? 'caught up' : 'conflict in a.mjs' };
    },
    raise: (cfg, n, text) => {
      calls.raised.push({ n, text });
    },
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
    log: () => {},
  };
  return { w, calls, deps };
}

const run = async (over, cfg = cfgOf(), opts) => {
  const fake = world(over);
  const out = await autoMerge(cfg, PARENT, fake.deps, opts);
  return { out, ...fake };
};

function assertHeld({ out, calls }, pattern) {
  assert.equal(out.result, 'held', out.reason);
  assert.match(out.reason, pattern);
  assert.equal(calls.raised.length, 1, 'one decision is raised');
  assert.equal(calls.raised[0].n, PARENT);
  assert.equal(calls.closed.length, 0, 'the parent stays open');
}

const noMerge = ({ calls }) => assert.equal(calls.merges.length, 0, 'the PR is not merged');

void test('with swarm.autoMerge off, the PR is brought to a complete review and is not merged', async () => {
  for await (const cfg of [cfgOf(false), { root: 'C:/r', repo: 'o/r' }, { root: 'C:/r', repo: 'o/r', swarm: {} }]) {
    const r = await run({}, cfg);
    assert.equal(r.out.result, 'ready', r.out.reason);
    assert.ok(r.calls.checkReads.length > 0, 'CI is read');
    noMerge(r);
    assert.deepEqual(r.calls.raised, []);
    assert.deepEqual(r.calls.closed, []);
  }
});

void test('a finished parent with green CI merges into the default branch and is closed', async () => {
  const r = await run({});
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.merges.length, 1);
  const merge = r.calls.merges[0];
  assert.ok(merge.includes('7'), merge.join(' '));
  const at = merge.indexOf('--match-head-commit');
  assert.ok(at > 0, merge.join(' '));
  assert.equal(merge[at + 1], OLD);
  assert.equal(r.calls.closed.length, 1);
  assert.equal(r.calls.closed[0].n, PARENT);
  assert.deepEqual(r.calls.raised, []);
  assert.deepEqual(r.calls.catchUp, [], 'a head that holds main is not caught up');
});

void test('after the merge, the commits are confirmed on the default branch before the parent closes', async () => {
  const r = await run({});
  const { order } = r.calls;
  const merged = order.indexOf('merge');
  const fetched = order.indexOf('fetch --quiet origin', merged);
  const landed = order.indexOf(`merge-base --is-ancestor ${OLD} ${MAIN}`, merged);
  const closed = order.indexOf('close');
  assert.ok(merged >= 0 && fetched > merged, `origin is fetched again after the merge: ${order.join(' | ')}`);
  assert.ok(landed > fetched, 'the merged head is checked against origin/main after the fetch');
  assert.ok(closed > landed, 'the parent closes only after that check');
});

void test('after the parent closes, the journeys it changed are captured again, from the default branch', async () => {
  const r = await run({});
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.recaptures.length, 1);
  assert.equal(r.calls.recaptures[0].parent, PARENT);
  assert.equal(r.calls.recaptures[0].tip, 'refs/remotes/origin/main');
  const { order } = r.calls;
  assert.ok(order.indexOf('recapture') > order.indexOf('close'), order.join(' | '));
});

void test('a re-capture that fails does not stop the merge', async () => {
  const r = await run({ recaptureFails: true });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.closed.length, 1);
  assert.deepEqual(r.calls.raised, []);
});

void test('a PR held before the merge starts no re-capture', async () => {
  const r = await run({ mergeCode: 1 });
  assert.equal(r.out.result, 'held');
  assert.deepEqual(r.calls.recaptures, []);
});

void test('UNKNOWN mergeable state is read again until GitHub settles it', async () => {
  const r = await run({ mergeable: ['UNKNOWN', 'UNKNOWN', 'MERGEABLE'] });
  assert.equal(r.out.result, 'merged', r.out.reason);
});

void test('a PR that targets another branch than the default one is held, never merged', async () => {
  const r = await run({ base: 'parent/41' });
  assertHeld(r, /parent\/41/u);
  noMerge(r);
  assert.match(r.calls.raised[0].text, /pull\/7/u, 'the decision points at the PR');
});

void test('no open PR from the parent branch holds the merge', async () => {
  const r = await run({ noPr: true });
  assertHeld(r, /no open PR/u);
  noMerge(r);
});

void test('a failed fetch holds the merge', async () => {
  const r = await run({ fetchOk: false });
  assertHeld(r, /fetch/u);
  noMerge(r);
});

void test('open children, Human ones included, make the merge wait', async () => {
  for await (const children of [
    [
      { number: 50, state: 'CLOSED' },
      { number: 51, state: 'OPEN' },
    ],
    [
      { number: 50, state: 'CLOSED' },
      { number: 52, state: 'OPEN', status: 'Human', labels: ['ready-for-human'] },
    ],
  ]) {
    const r = await run({ children });
    assert.equal(r.out.result, 'wait', r.out.reason);
    assert.match(r.out.reason, /#5[12]/u);
    noMerge(r);
    assert.deepEqual(r.calls.raised, [], 'waiting raises no decision');
    assert.deepEqual(r.calls.closed, []);
  }
});

void test('a blocker parent whose branch is not on the default branch makes the merge wait', async () => {
  const r = await run({
    blockers: [{ number: 44, state: 'OPEN' }],
    refs: new Set([`refs/heads/${HEAD}`, 'refs/remotes/origin/parent/44']),
  });
  assert.equal(r.out.result, 'wait', r.out.reason);
  assert.match(r.out.reason, /#44/u);
  noMerge(r);
  assert.deepEqual(r.calls.catchUp, []);
  assert.deepEqual(r.calls.raised, []);
});

void test('an open blocker parent with no branch makes the merge wait', async () => {
  const r = await run({ blockers: [{ number: 44, state: 'OPEN' }] });
  assert.equal(r.out.result, 'wait', r.out.reason);
  noMerge(r);
});

void test('a blocker parent whose commits are on the default branch lets the merge go on', async () => {
  const r = await run({
    blockers: [{ number: 44, state: 'OPEN' }],
    refs: new Set([`refs/heads/${HEAD}`, 'refs/remotes/origin/parent/44']),
    ancestors: new Set([`${MAIN} ${OLD}`, `${OLD} refs/heads/${HEAD}`, `refs/remotes/origin/parent/44 ${MAIN}`]),
  });
  assert.equal(r.out.result, 'merged', r.out.reason);
});

void test('a parent behind the default branch is caught up, pushed and its checks rerun before merging', async () => {
  const r = await run({
    blockers: [{ number: 44, state: 'CLOSED' }],
    ancestors: new Set([`${OLD} refs/heads/${HEAD}`]),
  });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.deepEqual(r.calls.catchUp, [{ n: PARENT, ref: MAIN }]);
  assert.equal(r.calls.pushes.length, 1);
  assert.ok(r.calls.pushes[0].includes('origin'), r.calls.pushes[0].join(' '));
  assert.ok(
    r.calls.pushes[0].some((a) => a.includes(HEAD)),
    r.calls.pushes[0].join(' '),
  );
  assert.ok(r.calls.checksAt.length > 0 && r.calls.checksAt.every((sha) => sha === NEW), 'CI is read on the new head');
  const merge = r.calls.merges[0];
  assert.equal(merge[merge.indexOf('--match-head-commit') + 1], NEW);
});

void test('after the push, green checks of the old head never let the PR merge', async () => {
  const r = await run({
    ancestors: new Set([`${OLD} refs/heads/${HEAD}`]),
    lag: 4,
    checks: [[{ name: 'test', state: 'PENDING', bucket: 'pending' }], GREEN],
  });
  assert.equal(r.out.result, 'merged', r.out.reason);
  const merged = r.calls.gh.findIndex((a) => a[1] === 'merge');
  assert.ok(merged > 0);
  const greenOnNew = r.calls.checkReads.filter((c) => c.sha === NEW && c.green);
  assert.ok(greenOnNew.length > 0, `green checks are read on the new head: ${JSON.stringify(r.calls.checkReads)}`);
  const last = r.calls.checkReads.at(-1);
  assert.deepEqual(last, { sha: NEW, green: true }, 'the last checks read before the merge is green on NEW');
  assert.ok(
    r.calls.checkReads.some((c) => c.sha === NEW && !c.green),
    'the pending run on the new head is waited for, not skipped by the old green checks',
  );
  const merge = r.calls.merges[0];
  assert.equal(merge[merge.indexOf('--match-head-commit') + 1], NEW);
});

void test('a PR head that never moves to the pushed commit holds the merge', async () => {
  const r = await run({ ancestors: new Set([`${OLD} refs/heads/${HEAD}`]), lag: Infinity }, cfgOf(), {
    ciTimeoutMin: 10,
  });
  assertHeld(r, /head|CI|check/iu);
  noMerge(r);
});

void test('a failed catch-up holds the merge with a decision', async () => {
  const r = await run({ ancestors: new Set([`${OLD} refs/heads/${HEAD}`]), catchUpCode: 1 });
  assertHeld(r, /catch-up/u);
  noMerge(r);
  assert.deepEqual(r.calls.pushes, []);
});

void test('a failed push after the catch-up holds the merge', async () => {
  const r = await run({ ancestors: new Set([`${OLD} refs/heads/${HEAD}`]), pushOk: false });
  assertHeld(r, /push/u);
  noMerge(r);
});

void test('failing CI holds the merge and names the failed checks', async () => {
  const r = await run({
    checks: [
      [
        { name: 'test', state: 'FAILURE', bucket: 'fail' },
        { name: 'lint', state: 'SUCCESS', bucket: 'pass' },
      ],
    ],
  });
  assertHeld(r, /CI failed.*test/u);
  noMerge(r);
  assert.match(r.calls.raised[0].text, /pull\/7/u);
});

void test('missing CI holds the merge', async () => {
  const r = await run({ checks: [[]] });
  assertHeld(r, /no CI/u);
  noMerge(r);
});

void test('CI that never finishes holds the merge after the timeout', async () => {
  const r = await run({ checks: [[{ name: 'test', state: 'PENDING', bucket: 'pending' }]] }, cfgOf(), {
    ciTimeoutMin: 10,
  });
  assertHeld(r, /CI did not finish/u);
  noMerge(r);
});

void test('pending CI is polled until it turns green', async () => {
  const r = await run({ checks: [[{ name: 'test', state: 'PENDING', bucket: 'pending' }], GREEN] });
  assert.equal(r.out.result, 'merged', r.out.reason);
});

void test('a PR with conflicts is held, not merged', async () => {
  const r = await run({ mergeable: ['CONFLICTING'] });
  assertHeld(r, /not mergeable/u);
  noMerge(r);
});

void test('a failed gh pr merge leaves the PR open with a decision', async () => {
  const r = await run({ mergeCode: 1 });
  assertHeld(r, /merge failed/u);
  assert.equal(r.calls.merges.length, 1);
});

void test('commits missing from the default branch after the merge keep the parent open', async () => {
  const r = await run({ landsOnMerge: false });
  assertHeld(r, /not on main/u);
});

void test('a held merge writes a decision the Web UI lists for the parent', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'automerge-'));
  t.after(async () => {
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const fake = world({ checks: [[{ name: 'test', state: 'FAILURE', bucket: 'fail' }]] });
  const { raise, ...deps } = fake.deps;
  assert.ok(raise);
  const out = await autoMerge(cfgOf(true, root), PARENT, deps);
  assert.equal(out.result, 'held');
  const found = openDecisions(path.join(root, '.claude', 'swarm'), [], new Date());
  assert.equal(found.length, 1);
  assert.equal(found[0].ticket, PARENT);
  assert.deepEqual(found[0].options, [
    {
      label: 'Try again',
      action: { run: [['automerge', String(PARENT), '--detach', '--answer', 'Try again']] },
    },
    { label: 'Leave it', action: { run: [] } },
  ]);
  assert.match(JSON.stringify(found[0]), /CI failed/u);
});

void test('withAutoMerge sets swarm.autoMerge and keeps the rest of the config', () => {
  const cases = [
    { repo: 'o/r' },
    { repo: 'o/r', swarm: {} },
    { repo: 'o/r', swarm: { claudeBin: 'x', autoMerge: false } },
    { repo: 'o/r', swarm: { autoMerge: true, permissionMode: 'auto' } },
  ];
  for (const cfg of cases) {
    for (const on of [true, false]) {
      const text = `${JSON.stringify(cfg, null, 2)}\n`;
      const next = JSON.parse(withAutoMerge(text, on));
      assert.equal(next.swarm.autoMerge, on);
      assert.equal(next.repo, 'o/r');
      for (const [k, v] of Object.entries(cfg.swarm ?? {})) {
        if (k !== 'autoMerge') {
          assert.equal(next.swarm[k], v);
        }
      }
    }
  }
});

void test('setAutoMerge writes the board config and refuses a non-boolean', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'automerge-cfg-'));
  t.after(async () => {
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const file = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ repo: 'o/r', swarm: { claudeBin: 'c' } }, null, 2));
  setAutoMerge(root, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.autoMerge, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.claudeBin, 'c');
  setAutoMerge(root, false);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.autoMerge, false);
  assert.throws(() => setAutoMerge(root, 'yes'));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).swarm.autoMerge, false);
});

void test('with the demonstrator on, a PASS of the head is read and the merge goes on', async () => {
  const r = await run({});
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.ok(
    r.calls.proofReads.some((p) => p.parent === PARENT && p.milestone === 'pr' && p.head === OLD),
    JSON.stringify(r.calls.proofReads),
  );
});

const pendingProof = () => {
  let done = false;
  return { proof: (head) => (done ? proofOf(head) : null), onDemo: () => (done = true) };
};

void test('a parent caught up before the merge needs the proof of the caught-up head, not the old one', async () => {
  let done = false;
  const r = await run({
    blockers: [{ number: 44, state: 'CLOSED' }],
    ancestors: new Set([`${OLD} refs/heads/${HEAD}`]),
    proof: (head) => (head === OLD || done ? proofOf(head) : null),
    onDemo: () => (done = true),
  });
  assert.equal(r.calls.catchUp.length, 1, 'the parent is caught up');
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.ok(r.calls.proofReads.every((p) => p.head === NEW));
  assert.equal(r.calls.demos.length, 1);
});

void test('with no proof of the head, one demo starts and its proof is waited for', async () => {
  const r = await run(pendingProof());
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.demos.length, 1);
});

void test('a demo that runs already is waited for, and no second one starts', async () => {
  const demoRuns = [
    { attempt: 1, head: OLD },
    { attempt: 1, head: OLD },
  ];
  const r = await run({ demoRuns });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.deepEqual(demoRuns, [], 'its end is waited for, though an older proof of the head is there');
  assert.equal(r.calls.demos.length, 0);
});

void test('a demo that ends twice with no proof holds the PR', async () => {
  const r = await run({ proof: () => null });
  assertHeld(r, /ended twice with no proof/u);
  assert.equal(r.calls.demos.length, 2);
  noMerge(r);
});

void test('a demo that never ends holds the PR after its timeout', async () => {
  const r = await run({ demoRuns: Array.from({ length: 100 }, () => ({ attempt: 1 })) }, cfgOf(), {
    demoTimeoutMin: 5,
  });
  assertHeld(r, /the demo did not finish/u);
});

void test('gaps of the proof become tickets, and the owner is not asked', async () => {
  const r = await run({
    proof: (head) => proofOf(head, 'GAPS'),
    onProof: { action: 'tickets', children: [61, 62] },
  });
  assert.equal(r.out.result, 'fix', r.out.reason);
  assert.match(r.out.reason, /#61, #62/u);
  assert.deepEqual(r.calls.raised, []);
  noMerge(r);
});

for (const [verdict, action] of [
  ['GAPS', 'ask'],
  ['BLOCKED', 'blocked'],
]) {
  void test(`a ${verdict} proof that the owner was asked about holds the PR with no second question`, async () => {
    const r = await run({ proof: (head) => proofOf(head, verdict), onProof: { action } });
    assert.equal(r.out.result, 'held');
    assert.match(r.out.reason, new RegExp(`reads ${verdict}, not PASS`, 'u'));
    assert.deepEqual(r.calls.raised, []);
    noMerge(r);
  });
}

const RED = [[{ name: 'test', state: 'FAILURE', bucket: 'fail', link: 'https://x/actions/runs/1/job/2' }]];

void test('failed CI becomes a ticket, and the owner is not asked', async () => {
  const r = await run({ checks: RED, fixTicket: 71 });
  assert.equal(r.out.result, 'fix', r.out.reason);
  assert.match(r.out.reason, /#71/u);
  assert.equal(r.calls.fixes[0].head, OLD);
  assert.deepEqual(
    r.calls.fixes[0].failed.map((c) => c.link),
    ['https://x/actions/runs/1/job/2'],
  );
  assert.deepEqual(r.calls.raised, []);
  noMerge(r);
});

void test('failed CI and gaps of the same head become tickets together', async () => {
  const r = await run({
    checks: RED,
    fixTicket: 71,
    proof: (head) => proofOf(head, 'GAPS'),
    onProof: { action: 'tickets', children: [61] },
  });
  assert.equal(r.out.result, 'fix');
  assert.match(r.out.reason, /#71, #61/u);
});

void test('missing CI is not a ticket', async () => {
  const r = await run({ checks: [[]], fixTicket: 71 });
  assertHeld(r, /no CI/u);
  assert.deepEqual(r.calls.fixes, []);
});

void test('the landing record tells the head, the PR, the demo and the end of the review', async (t) => {
  const root = rootWith(t);
  const r = await run(pendingProof(), cfgOf(false, root));
  assert.equal(r.out.result, 'ready', r.out.reason);
  const { step, state, head, pr, demo, checks } = readLanding(root, PARENT);
  assert.deepEqual({ step, state, head, pr }, { step: 'ready', state: 'done', head: OLD, pr: { n: 7, url: URL } });
  assert.deepEqual([demo.state, demo.verdict], ['done', 'PASS']);
  assert.deepEqual(checks, [{ name: 'test', bucket: 'pass' }]);
});

void test('the review is complete only after the changed screens were walked on its head', async (t) => {
  const root = rootWith(t);
  const steps = [];
  const onShots = async (seen) => {
    seen({ state: 'run', stories: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    steps.push(readLanding(root, PARENT).step);
    seen({ state: 'done', stories: 2 });
  };
  const r = await run({ ...pendingProof(), onShots }, cfgOf(false, root));
  assert.deepEqual(steps, ['ci']);
  assert.deepEqual(r.calls.shots, [OLD]);
  const { step, shots } = readLanding(root, PARENT);
  assert.deepEqual([step, shots], ['ready', { state: 'done', stories: 2 }]);
  assert.deepEqual(r.calls.dropped, [], 'the owner still looks at them');
});

void test('screens that cannot be walked do not hold the review, and a merge drops them', async (t) => {
  const failed = await run({ onShots: (seen) => seen({ state: 'failed', stories: 1 }) }, cfgOf(false, rootWith(t)));
  assert.equal(failed.out.result, 'ready', failed.out.reason);
  const merged = await run({}, cfgOf(true, rootWith(t)));
  assert.equal(merged.out.result, 'merged', merged.out.reason);
  assert.deepEqual(merged.calls.dropped, [PARENT]);
});

void test('tickets of a landing are named in its record', async (t) => {
  const root = rootWith(t);
  await run({ checks: RED, fixTicket: 71 }, cfgOf(false, root));
  const { state, fixes } = readLanding(root, PARENT);
  assert.deepEqual([state, fixes], ['fixing', [71]]);
});

void test('a reviewed head merges as it was reviewed, also when main has moved on', async (t) => {
  const root = rootWith(t);
  writeLanding(root, PARENT, { step: 'ready', state: 'done', head: OLD });
  const over = { ancestors: new Set([`${OLD} refs/heads/${HEAD}`]) };
  const r = await run(over, cfgOf(false, root), { on: true });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.deepEqual(r.calls.catchUp, []);
  assert.deepEqual(r.calls.checkReads, []);
  assert.equal(r.calls.merges.length, 1);
});

void test('a reviewed head that does not match the PR or conflicts goes through the whole landing again', async (t) => {
  for await (const [landed, mergeable] of [
    [NEW, ['MERGEABLE']],
    [OLD, ['CONFLICTING', 'MERGEABLE']],
  ]) {
    const root = rootWith(t);
    writeLanding(root, PARENT, { step: 'ready', state: 'done', head: landed });
    const r = await run({ mergeable }, cfgOf(false, root), { on: true });
    assert.ok(r.calls.checkReads.length > 0);
  }
});

void test('a second landing of the same parent does nothing', async (t) => {
  const root = rootWith(t);
  writeLanding(root, PARENT, { step: 'ci', state: 'run', pid: process.ppid });
  const r = await run({}, cfgOf(true, root));
  assert.equal(r.out.result, 'runs');
  assert.deepEqual(r.calls.gh, []);
});

void test('the answer "One more loop" gives its tickets before anything is checked', async () => {
  const r = await run({ settled: { children: [81], again: false } }, cfgOf(), { answer: 'One more loop' });
  assert.equal(r.out.result, 'fix');
  assert.deepEqual(r.calls.answers, ['One more loop']);
  assert.deepEqual(r.calls.checkReads, []);
});

void test('the answer "Demonstrate now" starts a demo though a proof of the head is there', async () => {
  let attempt = 1;
  const r = await run({
    settled: { children: [], again: true },
    proof: (head) => ({ ...proofOf(head, attempt === 1 ? 'BLOCKED' : 'PASS'), attempt }),
    onDemo: () => (attempt = 2),
  });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.demos.length, 1);
});

void test('an accepted head at the loop cap lets the merge go on', async (t) => {
  const r = await run({ proof: (head) => proofOf(head, 'GAPS') }, cfgOf(true, rootWith(t, OLD)));
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.merges.length, 1);
});

void test('with swarm.demonstrator off, the merge needs no proof and no demo', async () => {
  const r = await run({ proof: () => null }, cfgOf(true, 'C:/fake/root', false));
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.deepEqual(r.calls.proofReads, []);
  assert.deepEqual(r.calls.demos, []);
});

const SWARM = path.join(import.meta.dirname, '..', '..', 'swarm.mjs');
const BOARD_TEXT = `${JSON.stringify({ repo: 'o/r', swarm: { autoMerge: false } }, null, 2)}\n`;

function offRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'automerge-on-'));
  t.after(async () => {
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const file = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, BOARD_TEXT);
  return { root, file };
}

void test('on: true merges with swarm.autoMerge off and changes no setting', async (t) => {
  const { root, file } = offRoot(t);
  const cfg = cfgOf(false, root);
  const r = await run({}, cfg, { on: true });
  assert.equal(r.out.result, 'merged', r.out.reason);
  assert.equal(r.calls.merges.length, 1);
  assert.equal(r.calls.closed.length, 1);
  assert.deepEqual(cfg, cfgOf(false, root), 'the config in memory is unchanged');
  assert.equal(readFileSync(file, 'utf8'), BOARD_TEXT, 'the board config file is unchanged');
});

void test('only on === true stands in for the setting', async () => {
  for await (const on of [undefined, false, 'true', 1]) {
    const r = await run({}, cfgOf(false), { on });
    assert.equal(r.out.result, 'ready', `on: ${String(on)}`);
    noMerge(r);
  }
});

void test('on: false leaves a setting that is on as it is', async () => {
  const r = await run({}, cfgOf(true), { on: false });
  assert.equal(r.out.result, 'merged', r.out.reason);
});

void test('with on: true, every failing check still holds the PR', async () => {
  const cases = [
    [{ fetchOk: false }, /fetch/u],
    [{ noPr: true }, /no open PR/u],
    [{ base: 'parent/41' }, /parent\/41/u],
    [{ checks: [[{ name: 'test', state: 'FAILURE', bucket: 'fail' }]] }, /CI failed/u],
    [{ checks: [[]] }, /no CI/u],
    [{ mergeable: ['CONFLICTING'] }, /not mergeable/u],
  ];
  for await (const [over, reason] of cases) {
    const r = await run(over, cfgOf(false), { on: true });
    assertHeld(r, reason);
    noMerge(r);
  }
});

void test('with on: true, open children or unlanded blockers still wait', async () => {
  for await (const over of [
    { children: [{ number: 50, state: 'OPEN' }] },
    { blockers: [{ number: 44, state: 'OPEN' }] },
  ]) {
    const r = await run(over, cfgOf(false), { on: true });
    assert.equal(r.out.result, 'wait', r.out.reason);
    noMerge(r);
    assert.equal(r.calls.closed.length, 0);
  }
});

void test('automerge --on gets past the setting and leaves the board config unchanged', async (t) => {
  const { root, file } = offRoot(t);
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(String(line)));
  const cfg = cfgOf(false, root);
  await automergeCommand(cfg, [String(PARENT)]);
  assert.match(lines.at(-1), /^HELD .*fetch/u);
  await automergeCommand(cfg, [String(PARENT), '--on', '--ci-timeout', '1']);
  assert.match(lines.at(-1), /^HELD .*fetch/u);
  assert.equal(readFileSync(file, 'utf8'), BOARD_TEXT);
});

function covers(rule, command) {
  const body = /^Bash\((?<body>.*)\)$/u.exec(rule)?.groups.body;
  if (body === undefined) {
    return rule === 'Bash';
  }
  const prefix = body.endsWith(':*');
  const [first, ...rest] = (prefix ? body.slice(0, -2) : body).split('*');
  if (rest.length === 0) {
    return command === first || (prefix && command.startsWith(`${first} `));
  }
  if (!command.startsWith(first)) {
    return false;
  }
  let at = first.length;
  for (const part of prefix ? rest : rest.slice(0, -1)) {
    const found = command.indexOf(part, at);
    if (found === -1) {
      return false;
    }
    at = found + part.length;
  }
  return prefix || command.slice(at).endsWith(rest.at(-1));
}

void test('swarm worker agents cannot run automerge', () => {
  const commands = [
    `node "${SELF}" automerge ${PARENT}`,
    `node "${SELF}" automerge ${PARENT} --on`,
    `node .claude/skills/ticket-swarm/swarm.mjs automerge ${PARENT} --on`,
    `node "${SELF}" lock -- node "${SELF}" automerge ${PARENT} --on`,
  ];
  for (const command of commands) {
    assert.ok(
      AGENT_DENY.some((rule) => covers(rule, command)),
      `no deny rule covers: ${command}`,
    );
  }
  for (const command of [`node "${SELF}" deps`, `node "${SELF}" lock -- npm test`]) {
    assert.ok(
      AGENT_ALLOW.some((rule) => covers(rule, command)),
      command,
    );
    assert.ok(!AGENT_DENY.some((rule) => covers(rule, command)), command);
  }
});

void test('swarm agents cannot run a test suite, only one test file or the lock command', () => {
  const suites = [
    'npm test',
    'npm test -- x.test.mjs',
    'npm run test',
    'npm run test:unit',
    'npm run test:unit -- x.test.mjs',
  ];
  for (const command of suites) {
    assert.ok(
      AGENT_DENY.some((rule) => covers(rule, command)),
      `no deny rule covers: ${command}`,
    );
  }
  for (const command of ['node --test skills/a/lib.test.mjs', `node "${SELF}" lock -- npm test`]) {
    assert.ok(!AGENT_DENY.some((rule) => covers(rule, command)), command);
  }
  assert.ok(
    AGENT_ALLOW.some((rule) => covers(rule, `node "${SELF}" lock -- npm test`)),
    'AGENT_ALLOW covers the lock command',
  );
});

const skill = (name) => readFileSync(path.join(import.meta.dirname, '..', '..', '..', name, 'SKILL.md'), 'utf8');

void test('the swarm.mjs help names --on for automerge', () => {
  const r = spawnSync(process.execPath, [SWARM, 'help'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ {2}automerge <parent>.*--on\b/mu);
});

void test('the skills describe --auto, its limits and --on', () => {
  const orchestrate = skill('orchestrate-parent');
  assert.match(orchestrate, /--auto\b/u);
  assert.match(orchestrate, /automerge <parent>[^\n]*--on\b/u);
  for (const limit of [/swarm\.allow/u, /by hand/u, /HELD/u, /exhausted/iu, /Human/u, /delamain swarm ask/u]) {
    assert.match(orchestrate, limit);
  }
  assert.match(skill('ticket-swarm'), /automerge[^\n]*--on\b/u);
});
