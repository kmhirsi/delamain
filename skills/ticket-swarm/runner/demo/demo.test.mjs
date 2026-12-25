import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { demoPrompt, runDemo } from './demo.mjs';
import { proofDir, validateProof } from './proof.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'c'.repeat(40);
const PARENT = 267;

function tempRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'demo-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const cfgOf = (root) => ({
  root,
  repo: 'kmhirsi/delamain',
  agents: { 'swarm-demonstrator': { model: 'opus', effort: 'high' } },
  swarm: { install: 'npm ci' },
});

function agentProof(milestone, over = {}) {
  return {
    version: 1,
    parent: PARENT,
    milestone,
    attempt: 1,
    head: HEAD,
    base: BASE,
    startedAt: '2026-01-01T10:00:00.000Z',
    endedAt: '2026-01-01T10:05:00.000Z',
    verdict: 'PASS',
    reason: '',
    scenarios: [
      {
        id: 's1',
        story: 'As an owner I can run a demo',
        title: 'Run the demo',
        before: { status: 'not-present', files: ['s1-before.png'], text: 'not present before' },
        after: { status: 'shown', files: ['s1-after.png'], text: '' },
      },
    ],
    gaps: [],
    script: 'scenario.mjs',
    cost: null,
    ...over,
  };
}

const ok = (value) => {
  const out = typeof value === 'string' ? value : JSON.stringify(value);
  return { code: 0, out, err: '', stdout: out, stderr: '' };
};

const within = (promise, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${what} not reached`)), 2000).unref();
    }),
  ]);

const flat = (args) => args.flat(Infinity).map(String);

function fakeDeps(agent) {
  const calls = { git: [], gh: [], clone: [], install: [], agent: [], log: [], emit: [] };
  const deps = {
    git: (...args) => {
      const a = flat(args);
      calls.git.push(a);
      if (a.includes('merge-base')) {
        return BASE;
      }
      if (a.includes('symbolic-ref')) {
        return 'origin/main';
      }
      if (a.includes('rev-parse')) {
        return HEAD;
      }
      return '';
    },
    gh: (...args) => {
      const a = flat(args);
      calls.gh.push(a);
      if (a.includes('comment')) {
        return ok('https://github.com/kmhirsi/delamain/pull/99#issuecomment-1');
      }
      const pr = { number: 99, url: 'https://github.com/kmhirsi/delamain/pull/99', headRefOid: HEAD, state: 'OPEN' };
      const issue = { number: PARENT, title: 'Parent', body: 'The parent spec', state: 'OPEN', labels: [] };
      if (a[0] === 'pr') {
        return ok(a.includes('list') ? [pr] : pr);
      }
      if (a.includes('list')) {
        return ok([]);
      }
      return ok(issue);
    },
    clone: (...args) => {
      const a = flat(args);
      calls.clone.push(a);
      for (const p of a.filter((x) => x.includes('.tmp-demo'))) {
        mkdirSync(p, { recursive: true });
        writeFileSync(path.join(p, 'package.json'), '{}');
      }
      return true;
    },
    install: (...args) => {
      calls.install.push(flat(args));
      return true;
    },
    runAgent: (...args) => {
      calls.agent.push(args);
      return agent(...args);
    },
    now: () => Date.parse('2026-01-01T10:00:00.000Z'),
    log: (line) => calls.log.push(String(line)),
    emit: (...args) => calls.emit.push(args),
  };
  return { deps, calls };
}

const commentCalls = (calls) => calls.gh.filter((a) => a.includes('comment'));

function commentText(args) {
  const at = args.findIndex((a) => a === '--body' || a === '-b');
  if (at >= 0) {
    return args[at + 1];
  }
  const file = args.findIndex((a) => a === '--body-file' || a === '-F');
  return file >= 0 && existsSync(args[file + 1]) ? readFileSync(args[file + 1], 'utf8') : args.join(' ');
}

const readJsonFile = (p) => JSON.parse(readFileSync(p, 'utf8'));

test('runDemo at pr writes proof.json, logs start and verdict, and posts the PR comment', async (t) => {
  const root = tempRoot(t);
  const { deps, calls } = fakeDeps(() => agentProof('pr'));
  const proof = await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'pr' }, deps);

  assert.equal(proof.verdict, 'PASS');
  const file = path.join(proofDir(root, PARENT, 'pr', 1), 'proof.json');
  assert.ok(existsSync(file), 'proof.json is written in the proof folder');
  const saved = readJsonFile(file);
  assert.deepEqual(validateProof(saved), []);
  assert.equal(saved.verdict, 'PASS');
  assert.equal(saved.head, HEAD);
  assert.equal(saved.base, BASE);

  assert.ok(
    calls.log.some((l) => l.includes('DEMO start')),
    calls.log.join('\n'),
  );
  assert.ok(
    calls.log.some((l) => l.includes('DEMO PASS')),
    calls.log.join('\n'),
  );
  assert.ok(calls.emit.length > 0, 'events are emitted');
  assert.equal(calls.agent.length, 1);

  const comments = commentCalls(calls);
  assert.equal(comments.length, 1, 'one PR comment at --at pr');
  assert.ok(comments[0].includes('pr'), comments[0].join(' '));
  assert.match(commentText(comments[0]), /Proof: PASS/u);
});

test('runDemo makes two clones under .tmp-demo/p<parent>-<milestone> and installs in each', async (t) => {
  const root = tempRoot(t);
  const { deps, calls } = fakeDeps(() => agentProof('pr'));
  await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'pr' }, deps);

  const home = path.resolve(root, '.tmp-demo', `p${PARENT}-pr`);
  assert.equal(calls.clone.length, 2, 'two clones');
  for (const a of calls.clone) {
    const dir = a.find((x) => x.includes('.tmp-demo'));
    assert.ok(dir, `clone into .tmp-demo: ${a.join(' ')}`);
    assert.ok(path.resolve(dir).startsWith(home), `${dir} is under ${home}`);
    assert.ok(!path.resolve(dir).includes(path.join('.claude', 'worktrees')), 'never a runner worktree');
  }
  assert.equal(calls.install.length, 2, 'deps installed in each clone');
  assert.ok(
    calls.agent.some((args) => JSON.stringify(args).includes(`p${PARENT}-pr`)),
    'the agent prompt names the clones',
  );
});

test('runDemo at human:<n> writes the proof but posts no PR comment', async (t) => {
  const root = tempRoot(t);
  const { deps, calls } = fakeDeps(() => agentProof('human-3', { verdict: 'GAPS', reason: '', gaps: [] }));
  const proof = await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'human-3' }, deps);

  assert.equal(proof.milestone, 'human-3');
  assert.ok(existsSync(path.join(proofDir(root, PARENT, 'human-3', 1), 'proof.json')));
  assert.ok(calls.log.some((l) => l.includes('DEMO start')));
  assert.ok(calls.log.some((l) => /DEMO (PASS|GAPS|BLOCKED)/u.test(l)));
  assert.equal(commentCalls(calls).length, 0, 'no PR comment off --at pr');
});

test('an agent result that does not validate becomes BLOCKED with the reason', async (t) => {
  const root = tempRoot(t);
  const { deps, calls } = fakeDeps(() => agentProof('human-3', { verdict: 'MAYBE' }));
  const proof = await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'human-3' }, deps);

  assert.equal(proof.verdict, 'BLOCKED');
  assert.ok(typeof proof.reason === 'string' && proof.reason.trim() !== '', 'a reason is given');
  assert.match(proof.reason, /verdict/u);
  const saved = readJsonFile(path.join(proofDir(root, PARENT, 'human-3', 1), 'proof.json'));
  assert.deepEqual(validateProof(saved), [], 'the BLOCKED record itself validates');
  assert.equal(saved.verdict, 'BLOCKED');
  assert.ok(calls.log.some((l) => l.includes('DEMO BLOCKED')));
});

test('an agent result that is no object becomes BLOCKED', async (t) => {
  const root = tempRoot(t);
  const { deps } = fakeDeps(() => null);
  const proof = await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'human-3' }, deps);
  assert.equal(proof.verdict, 'BLOCKED');
  assert.ok(proof.reason.trim() !== '');
});

test('a second runDemo for the same milestone and head while one runs is a no-op', async (t) => {
  const root = tempRoot(t);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let reached;
  const started = new Promise((resolve) => {
    reached = resolve;
  });
  const { deps, calls } = fakeDeps(async () => {
    reached();
    await held;
    return agentProof('pr');
  });
  const cfg = cfgOf(root);
  const first = runDemo({ cfg, parent: PARENT, milestone: 'pr' }, deps);
  await within(started, 'the agent');
  assert.equal(calls.agent.length, 1, 'the first demo runs its agent');
  const clones = calls.clone.length;
  const second = runDemo({ cfg, parent: PARENT, milestone: 'pr' }, deps);
  release();
  await Promise.all([first, second]);
  assert.equal(calls.agent.length, 1, 'the agent is not started twice');
  assert.equal(calls.clone.length, clones, 'no second set of clones');
  assert.equal(commentCalls(calls).length, 1, 'one PR comment');
});

test('demoPrompt names the parent spec, the acceptance items, base, head and the folder', () => {
  const dir = path.join('x', '.tmp-demo', 'p267-pr');
  const text = demoPrompt({
    parent: PARENT,
    milestone: 'pr',
    spec: 'The parent spec text',
    children: [
      {
        number: 268,
        title: 'Child one',
        acceptance: ['The proof pop-up opens'],
        body: '## Acceptance\n- The proof pop-up opens',
      },
    ],
    base: BASE,
    head: HEAD,
    dir,
  });
  assert.equal(typeof text, 'string');
  for (const part of [String(PARENT), 'The parent spec text', 'The proof pop-up opens', BASE, HEAD, dir, 'pr']) {
    assert.ok(text.includes(part), `prompt names ${part}`);
  }
});

test('demoPrompt says a spec or children list that could not be read, not that there is none', () => {
  const text = demoPrompt({
    parent: PARENT,
    milestone: 'pr',
    spec: '',
    children: [],
    base: BASE,
    head: HEAD,
    dir: 'd',
    unread: { spec: 'gh issue view failed: HTTP 502', children: 'gh api failed: rate limit' },
  });
  assert.ok(text.includes('(the spec could not be read: gh issue view failed: HTTP 502)'));
  assert.ok(text.includes('(the children could not be read: gh api failed: rate limit)'));
  assert.ok(!text.includes('(no spec)'));
  assert.ok(!text.includes('(no children)'));
});

test('demoPrompt names the contract when there is one and is unchanged without', () => {
  const given = { parent: PARENT, milestone: 'pr', spec: 's', children: [], base: BASE, head: HEAD, dir: 'd' };
  const plain = demoPrompt(given);
  assert.equal(demoPrompt({ ...given, contract: null }), plain);
  assert.ok(!plain.includes('contract'));
  const contract = {
    folder: 'docs/mockups/p267',
    story: 'A story',
    items: [{ key: 'place:inbox', note: 'The inbox' }],
  };
  const text = demoPrompt({ ...given, contract });
  assert.ok(text.startsWith(plain.trimEnd()));
  assert.ok(text.includes('`place:inbox`: The inbox'));
});

test('runDemo reads the contract from the head clone into the agent prompt', async (t) => {
  const root = tempRoot(t);
  const { deps, calls } = fakeDeps(() => agentProof('pr'));
  const clone = deps.clone;
  deps.clone = (...args) => {
    clone(...args);
    const into = flat(args).find((x) => /[\\/]head$/u.test(x));
    if (into) {
      const folder = path.join(into, 'docs', 'mockups', `p${PARENT}`);
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'impact.json'), JSON.stringify({ places: [{ id: 'inbox', note: 'The inbox' }] }));
    }
    return true;
  };
  await runDemo({ cfg: cfgOf(root), parent: PARENT, milestone: 'pr' }, deps);
  assert.ok(calls.agent[0][0].prompt.includes('`place:inbox`: The inbox'));
});
