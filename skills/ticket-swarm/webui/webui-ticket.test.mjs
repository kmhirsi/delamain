// The ticket detail of the Web UI: `ticketDetail` and its route `GET /ticket`.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { startServer } from './webui-server.mjs';
import { ticketDetail } from './webui-ticket.mjs';

const FIXTURE = fileURLToPath(new URL('../fixtures/webui', import.meta.url));

const ACCEPTANCE = ['The land node is drawn', 'An edge goes around the nodes'];
const BODY = [
  '## What to build',
  '',
  'The graph of a feature.',
  '',
  '## Acceptance criteria',
  '',
  ...ACCEPTANCE.map((item) => `- [ ] ${item}`),
  '',
  '## Test seam',
  '',
  '`graph.mjs` exports `layout`.',
  '',
  '## Checks',
  '',
  '- `npm run check`',
].join('\n');

const card = (n, blockedBy, body = '') => ({
  n,
  number: n,
  title: `Title of ${n}`,
  state: 'OPEN',
  status: 'In progress',
  planned: 'Haiku',
  rounds: null,
  cost: null,
  body,
  blockedBy,
  openBlockers: blockedBy,
});

const CARDS = [card(314, []), card(316, [314], BODY), card(317, [316])];
const BOARD = {
  parent: { n: 312, title: 'Feature', state: 'OPEN', status: 'In progress' },
  children: CARDS,
};

const RUN = {
  key: 'p312',
  base: 'parent/312',
  tickets: { 316: { phase: 'blocked', rounds: 1, failures: 0, rows: [], findings: [] } },
};

/** What `board.mjs issue 316` prints. */
const ISSUE = { n: 316, title: CARDS[1].title, body: BODY, blockedBy: [314], blocks: [317] };

/** `board.mjs issue` answers with the issue. Any other command answers with the board. */
function fakeExec(calls = []) {
  return async (argv) => {
    await sleep(0);
    calls.push(argv);
    return { code: 0, out: JSON.stringify(argv[1] === 'issue' ? ISSUE : BOARD) };
  };
}

const spawn = () => {
  throw new Error('no process in this test');
};

/** Windows holds a folder while a child process of the Web UI runs in it. A folder left in temp is no failure. */
async function removeDir(dir) {
  try {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EBUSY') {
      throw error;
    }
  }
}

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => removeDir(dir));
  return dir;
}

/** Add the run p312 with the agent streams of ticket 316, and one stream of another ticket. */
function addRun(root) {
  const swarm = path.join(root, '.claude', 'swarm');
  mkdirSync(path.join(swarm, 'p312'), { recursive: true });
  writeFileSync(path.join(swarm, 'p312.json'), JSON.stringify(RUN));
  writeFileSync(
    path.join(swarm, 'p312.log'),
    ['10:00 START parent #312 base parent/312 slots 2', '10:00 #316 round 1 haiku medium: code+test', ''].join('\n'),
  );
  for (const name of ['316-coder', '316-tester', '317-coder', '3160-merger']) {
    writeFileSync(path.join(swarm, 'p312', `${name}.jsonl`), '{"type":"system","subtype":"init"}\n');
  }
}

/** A copy of the fixture, which is no checkout, with the run p312 and the board of 312. */
function recordedRoot(t) {
  const root = tempDir(t, 'webui-ticket-');
  cpSync(FIXTURE, root, { recursive: true });
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ boards: { 312: BOARD } }));
  addRun(root);
  return root;
}

/**
 * A checkout with the ticket branch `ticket/316`, which adds `lines` lines to its base `parent/312`. The base
 * moved on after the fork.
 */
function checkout(t, lines) {
  const root = tempDir(t, 'webui-ticket-git-');
  const git = (...args) => {
    const config = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false'];
    execFileSync('git', [...config, ...args], { cwd: root, stdio: 'pipe' });
  };
  const commit = (file, text) => {
    writeFileSync(path.join(root, file), text);
    git('add', file);
    git('commit', '-q', '--no-verify', '-m', file);
  };
  git('init', '-q', '-b', 'main');
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git('add', '.gitignore');
  commit('start.txt', 'start\n');
  git('branch', 'parent/312');
  git('checkout', '-q', '-b', 'ticket/316', 'parent/312');
  commit('feature.txt', Array.from({ length: lines }, (_, i) => `feature line ${i + 1}\n`).join(''));
  git('checkout', '-q', 'parent/312');
  commit('later.txt', 'only on the base\n');
  git('checkout', '-q', 'main');
  addRun(root);
  return root;
}

async function serve(t, root, calls) {
  const home = tempDir(t, 'webui-ticket-home-');
  const server = await startServer({ root, port: 0, exec: fakeExec(calls), spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

const get = async (url, query) => fetch(`${url}/ticket${query}`, { signal: AbortSignal.timeout(30e3) });

async function detail(t, root) {
  const url = await serve(t, root);
  const res = await get(url, '?key=p312&n=316');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/json/u);
  return res.json();
}

/** The ticket numbers of a list of numbers or of tickets. */
const numbers = (list) => list.map((x) => x?.n ?? x?.number ?? x);

void test('GET /ticket gives the brief, the diff and the transcripts', async (t) => {
  const body = await detail(t, recordedRoot(t));
  assert.equal(typeof body.brief, 'object');
  assert.equal(typeof body.diff.text, 'string');
  assert.ok('cut' in body.diff, 'no diff.cut');
  assert.ok(Array.isArray(body.transcripts));
});

void test('the brief has the text, the acceptance list and the test seam', async (t) => {
  const { brief } = await detail(t, recordedRoot(t));
  assert.match(brief.body, /The graph of a feature\./u);
  assert.equal(brief.acceptance.length, ACCEPTANCE.length);
  for (const [i, item] of ACCEPTANCE.entries()) {
    assert.ok(JSON.stringify(brief.acceptance[i]).includes(item), `acceptance item ${item}`);
  }
  const seam = JSON.stringify(brief.seam);
  assert.match(seam, /exports `layout`/u);
  assert.doesNotMatch(seam, /npm run check/u, 'the seam ends at the next section');
});

void test('the brief names the tickets that block it and the tickets it blocks', async (t) => {
  const { brief } = await detail(t, recordedRoot(t));
  assert.deepEqual(numbers(brief.blockedBy), [314]);
  assert.deepEqual(numbers(brief.blocks), [317]);
});

void test('the transcripts are the streams of this ticket only, with round, role and path', async (t) => {
  const root = recordedRoot(t);
  const { transcripts } = await detail(t, root);
  assert.deepEqual(transcripts.map((x) => x.role).toSorted(), ['coder', 'tester']);
  for (const x of transcripts) {
    assert.equal(x.round, 1);
    assert.equal(path.basename(x.path), `316-${x.role}.jsonl`);
    assert.ok(existsSync(path.resolve(root, x.path)), `no file ${x.path}`);
  }
});

void test('ticketDetail gives what the route gives', async (t) => {
  const root = recordedRoot(t);
  const direct = await ticketDetail({ root, key: 'p312', n: 316, exec: fakeExec() });
  assert.equal(JSON.stringify(direct), JSON.stringify(await detail(t, root)));
});

void test('the diff is the integration branch against its base', async (t) => {
  const { diff } = await detail(t, checkout(t, 5));
  assert.match(diff.text, /^\+feature line 1$/mu);
  assert.match(diff.text, /^\+feature line 5$/mu);
  assert.doesNotMatch(diff.text, /only on the base/u);
  assert.ok(!diff.cut, 'a short diff is not cut');
});

void test('a diff above 2000 lines is cut', async (t) => {
  const { diff } = await detail(t, checkout(t, 3000));
  assert.ok(diff.cut, 'no cut mark');
  assert.match(diff.text, /^\+feature line 1$/mu);
  assert.doesNotMatch(diff.text, /feature line 3000/u);
  const count = diff.text.trimEnd().split('\n').length;
  assert.ok(count >= 1900 && count <= 2005, `${count} lines`);
});

void test('a ticket number that is not a number is refused', async (t) => {
  const calls = [];
  const url = await serve(t, recordedRoot(t), calls);
  const bad = ['abc', '', '316abc', '3.5', '-316', '316;ls', '--help', '../316', '%20'];
  for (const n of bad) {
    const res = await get(url, `?key=p312&n=${encodeURIComponent(n)}`);
    assert.equal(res.status, 400, `n=${JSON.stringify(n)}`);
    await res.arrayBuffer();
  }
  const none = await get(url, '?key=p312');
  assert.equal(none.status, 400, 'no n');
  await none.arrayBuffer();
  const sent = new Set(calls.flat().map(String));
  for (const n of bad.filter((x) => x.trim().length > 1)) {
    assert.ok(!sent.has(n), `${n} reached a command`);
  }
});

void test('a bad run key is refused', async (t) => {
  const url = await serve(t, recordedRoot(t));
  const outside = `?key=${encodeURIComponent('../swarm/p312')}&n=316`;
  for (const query of ['?n=316', '?key=&n=316', '?key=nosuch&n=316', outside]) {
    const res = await get(url, query);
    assert.equal(res.status, 400, query);
    await res.arrayBuffer();
  }
});
