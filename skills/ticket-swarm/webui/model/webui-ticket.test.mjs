// The ticket detail of the Web UI: `ticketDetail` and its route `GET /ticket`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { warnings } from '../plan/webui-draft-hints.mjs';
import { startServer } from '../server/webui-server.mjs';
import { editTicket, fixTicket, ticketDetail, uiCheckOf } from './webui-ticket.mjs';

const FIXTURE = fileURLToPath(new URL('../../fixtures/webui', import.meta.url));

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
  planned: 'Tier 1',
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
const ISSUE = {
  n: 316,
  title: CARDS[1].title,
  body: BODY,
  blockedBy: [314],
  blocks: [317],
  updatedAt: '2026-11-29T10:00:00Z',
};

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
    ['10:00 START parent #312 base parent/312 slots 2', '10:00 #316 round 1 tier1 medium: code+test', ''].join('\n'),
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
  for await (const n of bad) {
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
  for await (const query of ['?n=316', '?key=&n=316', '?key=nosuch&n=316', outside]) {
    const res = await get(url, query);
    assert.equal(res.status, 400, query);
    await res.arrayBuffer();
  }
});

// --- editing a ticket that has not started ---

const UPDATED = '2026-11-29T10:00:00Z';
const STALE = '2026-11-28T10:00:00Z';

/** A tracker with the parent 312 and its tickets; 316 is blocked by 314, 317 by 316. `writes` holds each write. */
function tracker({ status = 'Ready', body = BODY } = {}) {
  const rows = [
    [314, [], 'Done body'],
    [315, [], 'Other body'],
    [316, [314], body],
    [317, [316], 'Later body'],
  ];
  const issues = new Map(
    rows.map(([n, blockedBy, text]) => [
      n,
      { n, number: n, title: `Title of ${n}`, body: text, blockedBy, state: 'OPEN', status, planned: 'Tier 1' },
    ]),
  );
  const board = {
    parent: BOARD.parent,
    children: Array.from(issues.values(), (i) =>
      Object.assign({ openBlockers: i.blockedBy, rounds: null, cost: null }, i),
    ),
  };
  const writes = [];
  const read = (n) => {
    const blocks = [...issues.values()].filter((i) => i.blockedBy.includes(n)).map((i) => i.n);
    return { ...issues.get(n), blocks, updatedAt: UPDATED, parent: 312 };
  };
  const exec = async (argv) => {
    await sleep(0);
    const [first, second, third] = argv;
    if (first === 'board.mjs' && second === 'issue') {
      return { code: 0, out: JSON.stringify(read(Number(third))) };
    }
    if (first === 'board.mjs' && second === 'json') {
      return { code: 0, out: JSON.stringify(board) };
    }
    if (first === 'gh' && second === 'issue' && third === 'view') {
      return { code: 0, out: JSON.stringify(read(Number(argv[3]))) };
    }
    writes.push(argv);
    return { code: 0, out: '' };
  };
  return { exec, writes, board };
}

/** A checkout copy with the run p312 whose state holds `tickets`, and the board of `fake`. */
function editRoot(t, fake, tickets = {}) {
  const root = recordedRoot(t);
  writeFileSync(path.join(root, 'webui-data.json'), JSON.stringify({ boards: { 312: fake.board } }));
  writeFileSync(path.join(root, '.claude', 'swarm', 'p312.json'), JSON.stringify({ ...RUN, tickets }));
  return root;
}

const STARTED = {
  316: { phase: 'code', step: 'code', stepAt: UPDATED, rounds: 1, failures: 0, rows: [], findings: [] },
};

const briefFor = async (root, fake) => (await ticketDetail({ root, key: 'p312', n: 316, exec: fake.exec })).brief;

const save = (root, fake, edit, updatedAt = UPDATED) =>
  editTicket({ root, key: 'p312', n: 316, edit, updatedAt, exec: fake.exec });

/** The values of the flag `name` in all `gh` writes, comma lists split. */
const flagged = (writes, name) =>
  writes
    .filter((argv) => argv[0] === 'gh')
    .flatMap((argv) => argv.flatMap((a, i) => (a === name ? String(argv[i + 1]).split(',') : [])));

const planned = (writes) => writes.filter((argv) => argv[0] === 'board.mjs' && argv[1] === 'planned');

void test('the brief has the warnings, title, model, blockers, editable and updatedAt', async (t) => {
  const fake = tracker();
  const brief = await briefFor(editRoot(t, fake), fake);
  assert.deepEqual(brief.warnings, []);
  assert.equal(brief.title, 'Title of 316');
  assert.match(brief.model, /^Tier 1$/u);
  assert.deepEqual(numbers(brief.blockedBy), [314]);
  assert.equal(brief.editable, true);
  assert.equal(brief.updatedAt, UPDATED);
});

void test('the brief warns about a ticket with no test seam', async (t) => {
  const fake = tracker({ body: '## What to build\n\nEdit graph.mjs.\n' });
  const brief = await briefFor(editRoot(t, fake), fake);
  assert.deepEqual(brief.warnings, warnings({ title: 'Title of 316', body: '## What to build\n\nEdit graph.mjs.\n' }));
  assert.equal(brief.warnings[0]?.kind, 'no-seam');
});

for (const [status, tickets, editable] of [
  ['Backlog', {}, true],
  ['In progress', {}, false],
  ['In review', {}, false],
  ['Done', {}, false],
  ['Ready', STARTED, false],
]) {
  const state = tickets === STARTED ? 'a started stage' : 'no stage';
  void test(`a ${status} ticket with ${state} is ${editable ? '' : 'not '}editable`, async (t) => {
    const fake = tracker({ status });
    const brief = await briefFor(editRoot(t, fake, tickets), fake);
    assert.equal(brief.editable, editable);
  });
}

void test('an edit writes title and body with gh, the model with board.mjs and the blocker changes', async (t) => {
  const fake = tracker();
  const root = editRoot(t, fake);
  await save(root, fake, { title: 'New title', body: 'New body', model: 'Tier 2', blockedBy: [315] });
  assert.deepEqual(flagged(fake.writes, '--title'), ['New title']);
  assert.deepEqual(flagged(fake.writes, '--body'), ['New body']);
  const edits = fake.writes.filter((argv) => argv[0] === 'gh');
  assert.ok(
    edits.every((argv) => argv[1] === 'issue' && argv[2] === 'edit' && argv[3] === '316'),
    JSON.stringify(edits),
  );
  assert.deepEqual(flagged(fake.writes, '--add-blocked-by'), ['315']);
  assert.deepEqual(flagged(fake.writes, '--remove-blocked-by'), ['314']);
  assert.deepEqual(planned(fake.writes), [['board.mjs', 'planned', '316', 'Tier 2']]);
});

void test('a partial edit writes only what it names', async (t) => {
  const fake = tracker();
  await save(editRoot(t, fake), fake, { model: 'Tier 3' });
  assert.deepEqual(fake.writes, [['board.mjs', 'planned', '316', 'Tier 3']]);
});

/** `save` is refused with an `ActionError` of one of `statuses`, and nothing is written. */
async function refusedEdit(fake, run, statuses, message) {
  await assert.rejects(run, (error) => {
    assert.equal(error.name, 'ActionError', error.stack);
    assert.ok(statuses.includes(error.status), `status ${error.status}: ${error.message}`);
    if (message) {
      assert.match(error.message, message);
    }
    return true;
  });
  assert.deepEqual(fake.writes, []);
}

const EDIT = { title: 'New title', body: 'New body', model: 'Tier 2', blockedBy: [315] };

void test('a stale updatedAt is refused with 409 and writes nothing', async (t) => {
  const fake = tracker();
  const root = editRoot(t, fake);
  await refusedEdit(fake, save(root, fake, EDIT, STALE), [409], /Changed on GitHub, reload/u);
});

void test('a ticket with a started stage is refused and writes nothing', async (t) => {
  const fake = tracker();
  const root = editRoot(t, fake, STARTED);
  await refusedEdit(fake, save(root, fake, EDIT), [400, 409]);
});

void test('a ticket that is in progress on the board is refused and writes nothing', async (t) => {
  const fake = tracker({ status: 'In progress' });
  const root = editRoot(t, fake);
  await refusedEdit(fake, save(root, fake, EDIT), [400, 409]);
});

void test('a blocker loop across the tickets of the parent is refused and named', async (t) => {
  const fake = tracker();
  const root = editRoot(t, fake);
  // 317 is blocked by 316 already.
  await refusedEdit(fake, save(root, fake, { title: 'New title', blockedBy: [314, 317] }), [400, 409], /317/u);
});

/** `POST /ticket/edit` to a server on `root`. */
async function editPoster(t, root, fake) {
  const home = tempDir(t, 'webui-ticket-home-');
  const server = await startServer({ root, port: 0, exec: fake.exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  const post = async (body, headers = {}) => {
    const res = await fetch(`${url}/ticket/edit`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: res.status, text: await res.text() };
  };
  return { post, home };
}

const POSTED = { key: 'p312', n: 316, edit: { title: 'New title' }, updatedAt: UPDATED, confirm: true };

void test('POST /ticket/edit saves the edit and leaves the plan sessions as they are', async (t) => {
  const fake = tracker();
  const root = editRoot(t, fake);
  const { post, home } = await editPoster(t, root, fake);
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const session = JSON.stringify({ id: 's1', root, state: 'done', decisions: [], outline: [], draft: null });
  writeFileSync(path.join(dir, 's1.json'), session);
  const got = await post(POSTED);
  assert.equal(got.status, 200, got.text);
  assert.deepEqual(flagged(fake.writes, '--title'), ['New title']);
  assert.equal(readFileSync(path.join(dir, 's1.json'), 'utf8'), session);
});

void test('POST /ticket/edit with a stale updatedAt answers 409 and writes nothing', async (t) => {
  const fake = tracker();
  const { post } = await editPoster(t, editRoot(t, fake), fake);
  const got = await post({ ...POSTED, updatedAt: STALE });
  assert.equal(got.status, 409, got.text);
  assert.match(got.text, /Changed on GitHub, reload/u);
  assert.deepEqual(fake.writes, []);
});

void test('POST /ticket/edit without a confirmation or from another origin writes nothing', async (t) => {
  const fake = tracker();
  const { post } = await editPoster(t, editRoot(t, fake), fake);
  const attempts = [
    [{ ...POSTED, confirm: undefined }],
    [{ ...POSTED, confirm: false }],
    [POSTED, { origin: 'http://evil.example' }],
  ];
  for await (const [body, headers] of attempts) {
    const got = await post(body, headers);
    assert.ok(got.status >= 400 && got.status < 500 && got.status !== 404, `${got.status} ${got.text}`);
  }
  assert.deepEqual(fake.writes, []);
});

// --- Fix on the Brief tab ---

/** A body with a warning: it has no test seam. */
const WARNED = '## What to build\n\nEdit graph.mjs.\n';
const PARENT_BODY = '## Problem\n\nThe parent spec says that the graph draws one node per ticket.';
const PROPOSED = `${WARNED}\n## Test seam\n\n\`graph.mjs\` exports \`layout\`.`;

const jsonLine = (value) => `${JSON.stringify(value)}\n`;

/** A turn that proposes `PROPOSED`, as the draft of the plan tool and as its result text. */
const PROPOSAL = [
  jsonLine({ type: 'system', subtype: 'init', session_id: 'fix-1' }),
  jsonLine({
    type: 'assistant',
    session_id: 'fix-1',
    message: {
      role: 'assistant',
      content: [
        {
          type: 'tool_use',
          id: 'tool-1',
          name: 'mcp__swarm-plan__ask',
          input: {
            draft: { title: 'Title of 316', body: PROPOSED, tickets: [{ id: '316', body: PROPOSED }] },
          },
        },
      ],
    },
  }),
  jsonLine({ type: 'result', subtype: 'success', is_error: false, session_id: 'fix-1', result: PROPOSED }),
].join('');

const FAILED_TURN = jsonLine({
  type: 'result',
  subtype: 'error_during_execution',
  is_error: true,
  session_id: 'fix-1',
  result: 'the model is overloaded',
});

/**
 * A `spawn` that starts no process. Each agent call (it has `--mcp-config`) plays `output` and is recorded.
 * With `hang`, the call never ends and `onSpawn` runs when it starts.
 */
function fakeAgent(output = PROPOSAL, { hang = false, onSpawn = null } = {}) {
  const calls = [];
  const spawnAgent = (command, argv, options = {}) => {
    const child = new EventEmitter();
    child.pid = process.pid;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    const agent = Array.isArray(argv) && argv.includes('--mcp-config');
    const call = { command, argv, options, stdin: '', killed: false };
    child.kill = () => {
      call.killed = true;
      return true;
    };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    if (agent) {
      calls.push(call);
      onSpawn?.();
    }
    if (!(agent && hang)) {
      setImmediate(() => {
        child.stdout.end(agent ? output : '');
        child.stderr.end();
        setImmediate(() => {
          child.exitCode = 0;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        });
      });
    }
    return child;
  };
  return { calls, spawn: spawnAgent };
}

/** The tracker with the body of the parent 312. */
function fixTracker({ body = WARNED, status } = {}) {
  const fake = tracker({ body, status });
  fake.board.parent = { ...fake.board.parent, body: PARENT_BODY };
  const parent = { ...fake.board.parent, number: 312, blockedBy: [], blocks: [], updatedAt: UPDATED };
  const exec = async (argv, ...rest) => {
    const reads = (argv[0] === 'board.mjs' && argv[1] === 'issue') || (argv[0] === 'gh' && argv[2] === 'view');
    if (reads && argv.includes('312')) {
      return { code: 0, out: JSON.stringify(parent) };
    }
    return fake.exec(argv, ...rest);
  };
  return { ...fake, exec };
}

const fix = (root, fake, agent) => fixTicket({ root, key: 'p312', n: 316, exec: fake.exec, spawn: agent.spawn });

void test('fixTicket makes one read-only call with the body, the warnings and the parent body', async (t) => {
  const fake = fixTracker();
  const agent = fakeAgent();
  await fix(editRoot(t, fake), fake, agent);
  assert.equal(agent.calls.length, 1);
  const [{ argv, stdin }] = agent.calls;
  assert.ok(!argv.includes('--resume'), 'no session to resume');
  const tools = argv[argv.indexOf('--tools') + 1].split(',');
  for (const tool of ['Edit', 'Write', 'NotebookEdit']) {
    assert.ok(!tools.includes(tool), `${tool} in ${tools}`);
  }
  assert.ok(stdin.includes('Edit graph.mjs.'), stdin);
  assert.ok(stdin.includes('the graph draws one node per ticket'), stdin);
  const found = warnings({ title: 'Title of 316', body: WARNED, model: 'Tier 1' });
  assert.ok(found.length > 0);
  for (const warning of found) {
    assert.ok(stdin.includes(warning.text), `no "${warning.text}" in: ${stdin}`);
  }
});

void test('fixTicket returns the proposed body and writes nothing', async (t) => {
  const fake = fixTracker();
  const root = editRoot(t, fake);
  const state = path.join(root, '.claude', 'swarm', 'p312.json');
  const before = readFileSync(state, 'utf8');
  const got = await fix(root, fake, fakeAgent());
  assert.deepEqual(Object.keys(got), ['body']);
  assert.equal(got.body.trim(), PROPOSED.trim());
  assert.deepEqual(fake.writes, []);
  assert.equal(readFileSync(state, 'utf8'), before);
});

/** `run` is refused with an `ActionError`, nothing is written. */
async function refusedFix(fake, run, check = () => {}) {
  await assert.rejects(run, (error) => {
    assert.equal(error.name, 'ActionError', error.stack);
    check(error);
    return true;
  });
  assert.deepEqual(fake.writes, []);
}

for (const [name, options, tickets] of [
  ['a ticket with no warning', { body: BODY }, {}],
  ['a started ticket', {}, STARTED],
]) {
  void test(`fixTicket refuses ${name} with 400 and makes no call`, async (t) => {
    const fake = fixTracker(options);
    const agent = fakeAgent();
    await refusedFix(fake, fix(editRoot(t, fake, tickets), fake, agent), (error) =>
      assert.equal(error.status ?? 400, 400, error.message),
    );
    assert.equal(agent.calls.length, 0);
  });
}

void test('a failed call says why and gives no proposal', async (t) => {
  const fake = fixTracker();
  await refusedFix(fake, fix(editRoot(t, fake), fake, fakeAgent(FAILED_TURN)), (error) =>
    assert.match(error.message, /the model is overloaded/u),
  );
});

void test('a call that does not end is stopped after a time limit', { timeout: 20e3 }, async (t) => {
  const fake = fixTracker();
  const root = editRoot(t, fake);
  const agent = fakeAgent('', {
    hang: true,
    onSpawn: () => {
      // The timer of the call starts after the spawn, so it is a mocked one.
      t.mock.timers.enable({ apis: ['setTimeout'] });
      setImmediate(() => t.mock.timers.tick(60 * 60e3));
    },
  });
  await refusedFix(fake, fix(root, fake, agent));
  t.mock.timers.reset();
  assert.equal(agent.calls[0].killed, true);
});

/** `POST /ticket/fix` to a server on `root`. */
async function fixPoster(t, root, fake, agent) {
  const home = tempDir(t, 'webui-ticket-home-');
  const server = await startServer({ root, port: 0, exec: fake.exec, spawn: agent.spawn, home });
  t.after(() => server.close());
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  return async (body, headers = {}) => {
    const res = await fetch(`${url}/ticket/fix`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    return { status: res.status, text: await res.text() };
  };
}

const FIX = { key: 'p312', n: 316, confirm: true };

void test('POST /ticket/fix answers with the proposal and writes nothing', async (t) => {
  const fake = fixTracker();
  const post = await fixPoster(t, editRoot(t, fake), fake, fakeAgent());
  const got = await post(FIX);
  assert.equal(got.status, 200, got.text);
  assert.equal(JSON.parse(got.text).body.trim(), PROPOSED.trim());
  assert.deepEqual(fake.writes, []);
});

void test('POST /ticket/fix refuses a ticket with no warning with 400', async (t) => {
  const fake = fixTracker({ body: BODY });
  const post = await fixPoster(t, editRoot(t, fake), fake, fakeAgent());
  const got = await post(FIX);
  assert.equal(got.status, 400, got.text);
  assert.deepEqual(fake.writes, []);
});

void test('POST /ticket/fix with a failed call answers with an error and no proposal', async (t) => {
  const fake = fixTracker();
  const post = await fixPoster(t, editRoot(t, fake), fake, fakeAgent(FAILED_TURN));
  const got = await post(FIX);
  assert.ok(got.status >= 400 && got.status !== 404, `${got.status} ${got.text}`);
  const answer = JSON.parse(got.text);
  assert.match(answer.error, /the model is overloaded/u);
  assert.equal(answer.body, undefined);
  assert.deepEqual(fake.writes, []);
});

void test('POST /ticket/fix without a confirmation or from another origin makes no call', async (t) => {
  const fake = fixTracker();
  const agent = fakeAgent();
  const post = await fixPoster(t, editRoot(t, fake), fake, agent);
  const attempts = [
    [{ ...FIX, confirm: undefined }],
    [{ ...FIX, confirm: false }],
    [FIX, { origin: 'http://evil.example' }],
  ];
  for await (const [body, headers] of attempts) {
    const got = await post(body, headers);
    assert.ok(got.status >= 400 && got.status < 500 && got.status !== 404, `${got.status} ${got.text}`);
  }
  assert.equal(agent.calls.length, 0);
  assert.deepEqual(fake.writes, []);
});

// --- the UI check of a ticket: uiCheckOf, GET /ticket/ui-check and the tab flag of GET /ticket ---

const UI_DIR = path.join(FIXTURE, 'ui-check');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const MOCKUP_PNG = 'docs/mockups/p5/board/v2.png';
const shotPath = (round, theme) => `.claude/swarm/shots/p5/7/${round}/board/${theme}/board-1440-${theme}.png`;
const FIXTURE_TICKET = 'Show the board.\n\nMockup: docs/mockups/p5/board/v2.html\n';

/** Round 1 of the UI check of ticket 7: one failed and one waived check, both themes shot. */
const ROUND_ONE = {
  n: 7,
  screens: [
    {
      id: 'board',
      mockup: 'docs/mockups/p5/board/v2.html',
      png: MOCKUP_PNG,
      width: 1440,
      theme: 'dark',
      shots: { dark: { image: shotPath(1, 'dark') }, light: { image: shotPath(1, 'light') } },
      checks: [
        { id: 'c1', kind: 'present', text: 'The board lists the tickets', state: 'pass', judge: 'DOM' },
        {
          id: 'c2',
          kind: 'layout',
          text: 'The title sits above the list',
          state: 'fail',
          found: 'The title is 12 px below the list',
          judge: 'DOM boxes',
        },
        { id: 'c3', kind: 'look', text: 'The tones match', state: 'waived', reason: 'The mockup tones are a draft' },
      ],
    },
  ],
};

const uiAgent = (role, model, costUsd) => ({ role, model, effort: 'medium', ms: 60e3, costUsd });
const uiHistory = (round, agents) => ({
  round,
  tier: { model: 'haiku', effort: 'medium' },
  verdict: round === 1 ? 'fail' : 'pass',
  stage: 'ui-review',
  startedAt: `2026-11-29T10:${round}0:00Z`,
  endedAt: `2026-11-29T10:${round}5:00Z`,
  agents,
  gates: [],
  findings: [],
});

/**
 * A copy of the fixture with the run p5 and the UI check of ticket 7. Round 1 is `ROUND_ONE`. With `last` 2, round 2 passes every check and shot the dark theme only.
 */
function uiRoot(t, { last = 2 } = {}) {
  const root = tempDir(t, 'webui-ui-check-');
  cpSync(FIXTURE, root, { recursive: true });
  const put = (file, bytes) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), bytes);
  };
  const first = ROUND_ONE;
  const second = {
    ...first,
    screens: first.screens.map((s) => ({
      ...s,
      shots: { dark: { image: shotPath(2, 'dark') } },
      checks: s.checks.map(({ id, kind, text, judge }) => ({ id, kind, text, judge, state: 'pass' })),
    })),
  };
  put(MOCKUP_PNG, PNG);
  const rounds = last === 2 ? [first, second] : [first];
  for (const [i, data] of rounds.entries()) {
    put(`.claude/swarm/shots/p5/7/${i + 1}/ui-check.json`, JSON.stringify(data));
    for (const s of data.screens) {
      for (const shot of Object.values(s.shots)) {
        put(shot.image, PNG);
      }
    }
  }
  const history = [
    uiHistory(1, [uiAgent('coder', 'haiku', 0.1), uiAgent('ui-reviewer', 'opus', 0.42)]),
    ...(last === 2 ? [uiHistory(2, [uiAgent('coder', 'haiku', 0.2), uiAgent('ui-reviewer', 'sonnet', 0.1)])] : []),
  ];
  const state = { key: 'p5', base: 'parent/5', tickets: { 7: { phase: 'done', rounds: last, failures: 0, history } } };
  put('.claude/swarm/p5.json', JSON.stringify(state));
  return root;
}

/** `board.mjs issue 7` gives a ticket with `body`. Any other command answers with a board. */
const uiExec = (body) => async (argv) => {
  await sleep(0);
  const issue = { n: 7, title: 'Show the board', body, blockedBy: [], blocks: [], updatedAt: UPDATED };
  return { code: 0, out: JSON.stringify(argv[1] === 'issue' ? issue : BOARD) };
};

async function serveUi(t, root, exec = fakeExec()) {
  const home = tempDir(t, 'webui-ticket-home-');
  const server = await startServer({ root, port: 0, exec, spawn, home });
  t.after(() => server.close());
  await server.loaded();
  return server.url.replace(/\/$/u, '');
}

const getUi = async (url, query) => fetch(`${url}/ticket/ui-check${query}`, { signal: AbortSignal.timeout(30e3) });

void test('uiCheckOf gives the last round with its verdict, reviewer and screens', async (t) => {
  const root = uiRoot(t);
  const last = await uiCheckOf({ root, key: 'p5', n: 7 });
  assert.equal(last.round, 2);
  assert.equal(last.verdict, 'PASS');
  assert.match(last.reviewer.name, /ui-reviewer/u);
  assert.equal(last.reviewer.model, 'sonnet');
  assert.equal(last.reviewer.costUsd, 0.1);
  assert.equal(last.screens.length, 1);
  assert.equal(last.screens[0].id, 'board');
  assert.deepEqual(
    last.screens[0].checks.map((c) => c.state),
    ['pass', 'pass', 'pass'],
  );
});

void test('uiCheckOf with a round gives that earlier round: FAIL, its reviewer and its failed and waived checks', async (t) => {
  const first = await uiCheckOf({ root: uiRoot(t), key: 'p5', n: 7, round: 1 });
  assert.equal(first.round, 1);
  assert.equal(first.verdict, 'FAIL');
  assert.equal(first.reviewer.model, 'opus');
  assert.equal(first.reviewer.costUsd, 0.42);
  const [screen] = first.screens;
  assert.deepEqual(
    screen.checks.map((c) => c.state),
    ['pass', 'fail', 'waived'],
  );
  assert.match(screen.checks[1].found, /12 px below the list/u);
  assert.match(screen.checks[2].reason, /mockup tones are a draft/u);
  assert.equal(screen.checks[1].judge, 'DOM boxes');
});

void test('uiCheckOf gives each screen the mockup and a URL for each shot, one for each theme shot', async (t) => {
  const root = uiRoot(t);
  const first = await uiCheckOf({ root, key: 'p5', n: 7, round: 1 });
  const [screen] = first.screens;
  assert.equal(screen.mockup.path, 'docs/mockups/p5/board/v2.html');
  assert.equal(String(screen.mockup.version), '2');
  assert.equal(typeof screen.mockup.png, 'string');
  assert.deepEqual(Object.keys(screen.shots).toSorted(), ['dark', 'light']);
  for (const url of Object.values(screen.shots)) {
    assert.equal(typeof url, 'string');
  }
  const last = await uiCheckOf({ root, key: 'p5', n: 7 });
  assert.deepEqual(Object.keys(last.screens[0].shots), ['dark'], 'one theme shot, one shot');
});

void test('uiCheckOf gives null before the first UI check, for a round that has none and for another ticket', async (t) => {
  assert.equal(await uiCheckOf({ root: recordedRoot(t), key: 'p312', n: 316 }), null);
  const root = uiRoot(t);
  assert.equal(await uiCheckOf({ root, key: 'p5', n: 7, round: 3 }), null);
  assert.equal(await uiCheckOf({ root, key: 'p5', n: 8 }), null);
});

void test('GET /ticket/ui-check gives the last round, and the round that round= picks', async (t) => {
  const root = uiRoot(t);
  const url = await serveUi(t, root);
  const last = await getUi(url, '?key=p5&n=7');
  assert.equal(last.status, 200);
  assert.match(last.headers.get('content-type'), /^application\/json/u);
  const body = await last.json();
  assert.equal(body.round, 2);
  assert.equal(body.verdict, 'PASS');
  assert.equal(JSON.stringify(body), JSON.stringify(await uiCheckOf({ root, key: 'p5', n: 7 })));
  const first = await getUi(url, '?key=p5&n=7&round=1');
  assert.equal(first.status, 200);
  const earlier = await first.json();
  assert.equal(earlier.round, 1);
  assert.equal(earlier.verdict, 'FAIL');
  assert.deepEqual(
    earlier.screens[0].checks.map((c) => c.state),
    ['pass', 'fail', 'waived'],
  );
});

void test('GET /ticket/ui-check with no run key reads the run that has the shots of the ticket', async (t) => {
  const res = await getUi(await serveUi(t, uiRoot(t)), '?n=7');
  assert.equal(res.status, 200);
  assert.equal((await res.json()).round, 2);
});

void test('the image URLs of GET /ticket/ui-check serve the PNG of each shot and of the mockup', async (t) => {
  const url = await serveUi(t, uiRoot(t, { last: 1 }));
  const body = await (await getUi(url, '?key=p5&n=7')).json();
  const [screen] = body.screens;
  const images = [screen.mockup.png, ...Object.values(screen.shots)];
  assert.equal(images.length, 3);
  for await (const image of images) {
    const res = await fetch(new URL(image, `${url}/`), { signal: AbortSignal.timeout(30e3) });
    assert.equal(res.status, 200, image);
    assert.match(res.headers.get('content-type'), /^image\/png/u);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  }
});

void test('GET /ticket/ui-check with no UI check yet is no error and gives no results', async (t) => {
  const url = await serveUi(t, uiRoot(t));
  for await (const query of ['?key=p5&n=8', '?key=p5&n=7&round=3']) {
    const res = await getUi(url, query);
    assert.ok(res.status === 200 || res.status === 404, `${query} ${res.status}`);
    if (res.status === 200) {
      assert.equal(await res.json(), null, query);
    } else {
      await res.arrayBuffer();
    }
  }
});

void test('GET /ticket/ui-check refuses a ticket or a round that is no number', async (t) => {
  const url = await serveUi(t, uiRoot(t));
  const outside = `?key=${encodeURIComponent('../swarm/p5')}&n=7`;
  const bad = ['?key=p5', '?key=p5&n=abc', '?key=p5&n=-7', '?key=p5&n=7;ls', '?key=p5&n=7&round=abc', outside];
  for await (const query of [...bad, '?key=p5&n=7&round=0', '?key=p5&n=7&round=-1']) {
    const res = await getUi(url, query);
    assert.equal(res.status, 400, query);
    await res.arrayBuffer();
  }
});

void test('GET /ticket says the UI check tab shows on a ticket with a Mockup: line, and counts its failed checks', async (t) => {
  const root = uiRoot(t, { last: 1 });
  const url = await serveUi(t, root, uiExec(FIXTURE_TICKET));
  const res = await get(url, '?key=p5&n=7');
  assert.equal(res.status, 200);
  const { uiTab } = await res.json();
  assert.equal(uiTab.mockup, true);
  assert.equal(uiTab.failed, 1);
});

void test('GET /ticket says the UI check tab is absent on a ticket with no Mockup: line', async (t) => {
  const url = await serveUi(t, uiRoot(t, { last: 1 }), uiExec('Show the board.\n'));
  const { uiTab } = await (await get(url, '?key=p5&n=7')).json();
  assert.equal(uiTab.mockup, false);
});

void test('ticketDetail counts the failed checks of the last round only', async (t) => {
  const exec = uiExec(FIXTURE_TICKET);
  const failing = await ticketDetail({ root: uiRoot(t, { last: 1 }), key: 'p5', n: 7, exec });
  assert.equal(failing.uiTab.failed, 1);
  const fixed = await ticketDetail({ root: uiRoot(t, { last: 2 }), key: 'p5', n: 7, exec });
  assert.equal(fixed.uiTab.mockup, true);
  assert.equal(fixed.uiTab.failed, 0, 'round 2 passes every check');
});

void test('ticketDetail of a ticket with a Mockup: line and no UI check yet has the tab and no failed check', async (t) => {
  const detailOf = await ticketDetail({ root: recordedRoot(t), key: 'p312', n: 316, exec: uiExec(FIXTURE_TICKET) });
  assert.equal(detailOf.uiTab.mockup, true);
  assert.equal(detailOf.uiTab.failed, 0);
});

void test('the ui-check fixture is a ticket with a Mockup: line and a UI check of one failed and one waived check', () => {
  assert.match(readFileSync(path.join(UI_DIR, 'ticket.md'), 'utf8'), /^Mockup: \S+/mu);
  const file = path.join(UI_DIR, '.claude', 'swarm', 'shots', 'p5', '7', '1', 'ui-check.json');
  const { screens } = JSON.parse(readFileSync(file, 'utf8'));
  const states = screens.flatMap((s) => s.checks).map((c) => c.state);
  assert.equal(states.filter((state) => state === 'fail').length, 1);
  assert.equal(states.filter((state) => state === 'waived').length, 1);
  for (const s of screens) {
    assert.equal(s.width, 1440);
    assert.deepEqual(Object.keys(s.shots).toSorted(), ['dark', 'light']);
  }
});
// The gate of a ticket at the runner's gates (#314): `gateOf` reads the progress file of #313.
const T0 = Date.parse('2026-12-09T12:00:00.000Z');
const CMDS = ['npm run check', 'npm run test:unit', 'node skills/ticket-swarm/health/suppressions.mjs'];

/** A progress file at command 2 of 3 that started `ago` ms before T0, with the fields of `over`. */
const progressFile = (ago, over = {}) => ({
  cmds: CMDS.map((cmd, i) => ({ cmd, state: ['ok', 'run', 'wait'][i], ms: i === 0 ? 4000 : 0 })),
  i: 1,
  mode: 'unknown',
  done: 0,
  total: 0,
  doneMs: 0,
  totalMs: 0,
  recent: [],
  startedAt: T0 - ago,
  cmdStartedAt: T0 - ago,
  expectMs: 0,
  at: T0 - 500,
  ...over,
});

const gateOfMod = async () => (await import('./webui-ticket.mjs')).gateOf;

void test('gateOf gives a count gate: the share of the test time done, the counts and the command', async () => {
  const gateOf = await gateOfMod();
  const recent = [{ file: 'a.test.mjs', ok: true }];
  const progress = progressFile(30e3, { mode: 'count', done: 2, total: 3, doneMs: 6200, totalMs: 10000, recent });
  const gate = gateOf(progress, { step: 'gates', now: T0 });
  assert.equal(gate.mode, 'count');
  assert.equal(Math.round(gate.pct), 62);
  assert.equal(gate.done, 2);
  assert.equal(gate.total, 3);
  assert.equal(gate.cmd, CMDS[1]);
  assert.equal(gate.of, 3);
  assert.deepEqual(gate.recent, recent);
  assert.ok(Math.abs(gate.elapsedMs - 30e3) < 1000, String(gate.elapsedMs));
  assert.ok(!gate.end, 'a running gate has no end');
});

void test('gateOf gives an estimate gate: the elapsed share of the expected time and the time left', async () => {
  const gateOf = await gateOfMod();
  const gate = gateOf(progressFile(40e3, { mode: 'estimate', expectMs: 100e3 }), { step: 'gates', now: T0 });
  assert.equal(gate.mode, 'estimate');
  assert.equal(Math.round(gate.pct), 40);
  assert.equal(gate.cmd, CMDS[1]);
  assert.ok(Math.abs(gate.eta - 60e3) < 1000, String(gate.eta));
});

void test('gateOf caps an estimate that runs over its expected time at 95', async () => {
  const gateOf = await gateOfMod();
  const gate = gateOf(progressFile(300e3, { mode: 'estimate', expectMs: 100e3 }), { step: 'gates', now: T0 });
  assert.equal(gate.mode, 'estimate');
  assert.equal(gate.pct, 95);
});

void test('gateOf gives an unknown gate with the elapsed time and no percentage', async () => {
  const gateOf = await gateOfMod();
  const gate = gateOf(progressFile(95e3), { step: 'gates', now: T0 });
  assert.equal(gate.mode, 'unknown');
  assert.ok(!Number.isFinite(gate.pct) || gate.pct === 0, String(gate.pct));
  assert.ok(Math.abs(gate.elapsedMs - 95e3) < 1000, String(gate.elapsedMs));
  assert.ok(gate.eta === undefined || gate.eta === null, 'an unknown gate has no eta');
});

void test('gateOf keeps a finished gate for 15 s after its end, then drops it', async () => {
  const gateOf = await gateOfMod();
  const ended = (ago, ok) =>
    progressFile(60e3, {
      mode: 'count',
      done: 3,
      total: 3,
      doneMs: 1,
      totalMs: 1,
      end: { ok, failed: ok ? null : CMDS[1] },
      at: T0 - ago,
    });
  assert.equal(gateOf(ended(5e3, true), { step: 'gates', now: T0 }).end.ok, true);
  assert.equal(gateOf(ended(5e3, false), { step: 'gates', now: T0 }).end.ok, false);
  assert.equal(gateOf(ended(16e3, true), { step: 'gates', now: T0 }), undefined);
  assert.equal(gateOf(ended(60e3, false), { step: 'gates', now: T0 }), undefined);
});

void test('gateOf gives no gate outside the gates step, or without a progress file', async () => {
  const gateOf = await gateOfMod();
  const progress = progressFile(30e3, { mode: 'count', done: 2, total: 3, doneMs: 6200, totalMs: 10000 });
  for (const step of ['code+test', 'merge', 'review', 'squash', null]) {
    assert.equal(gateOf(progress, { step, now: T0 }), undefined, String(step));
  }
  assert.equal(gateOf(undefined, { step: 'gates', now: T0 }), undefined);
  assert.equal(gateOf(null, { step: 'gates', now: T0 }), undefined);
});
