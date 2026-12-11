// Publish a draft and make a quick ticket (SPEC 5.5), with a fake tracker behind `exec`.
// The fake takes `['gh', ...]` and `['board.mjs', ...]` argument lists. It never starts a process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { publishDraft, quickTicket } from './webui-draft.mjs';
import { publishable } from './webui-plan.mjs';
import { warnings } from './webui-draft-hints.mjs';
import { saveLessons, setStatus } from '../insights/webui-lessons.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';
import { planRoutes } from './webui-plan-routes.mjs';
import { startServer } from '../server/webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, '../..', 'fixtures', 'webui');
const BOARD = path.join(import.meta.dirname, '..', '..', '..', '..', 'docs', 'agents', 'board.json');
const REPO = 'kodawari-gh/pipeline-city';
const FIRST_NUMBER = 501;
const DB = 900_000;

/** The value after `flag`, or of `flag=value`; undefined when the flag is absent. */
function flag(args, name) {
  const at = args.indexOf(name);
  if (at !== -1) {
    return args[at + 1];
  }
  return args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
}

const numberIn = (text) => Number(/(?<n>\d+)\/?$/u.exec(String(text))?.groups.n);
/** The issue numbers of a comma list; none when there is no list. */
const numbersIn = (text) => (text ? text.split(',').map((part) => numberIn(part)) : []);

function subIssue({ issues }, parent, child) {
  assert.ok(issues.has(parent) && issues.has(child), `sub-issue #${child} of #${parent}: both must exist`);
  issues.get(child).parent = parent;
}

function blockedBy({ issues }, n, blocker) {
  assert.ok(issues.has(n) && issues.has(blocker), `#${n} blocked by #${blocker}: both must exist`);
  issues.get(n).blockedBy.add(blocker);
}

const view = (issue) => ({
  number: issue.number,
  id: issue.number + DB,
  title: issue.title,
  body: issue.body,
  state: 'OPEN',
  url: `https://github.com/${REPO}/issues/${issue.number}`,
  comments: [],
});

const views = (list) => JSON.stringify(list.map((issue) => view(issue)));

function create(t, argv) {
  const number = FIRST_NUMBER + t.issues.size;
  const file = flag(argv, '--body-file');
  const body = flag(argv, '--body') ?? (file ? readFileSync(file, 'utf8') : '');
  const issue = {
    number,
    title: flag(argv, '--title'),
    body,
    parent: null,
    blockedBy: new Set(),
    planned: null,
  };
  t.issues.set(number, issue);
  if (flag(argv, '--parent')) {
    subIssue(t, numberIn(flag(argv, '--parent')), number);
  }
  for (const b of numbersIn(flag(argv, '--blocked-by'))) {
    blockedBy(t, number, b);
  }
  t.writes.push(argv);
  return `${view(issue).url}\n`;
}

/** `gh issue edit <n> ...` */
function edit(t, argv) {
  const n = numberIn(argv[3]);
  for (const child of numbersIn(flag(argv, '--add-sub-issue'))) {
    subIssue(t, n, child);
  }
  if (flag(argv, '--parent')) {
    subIssue(t, numberIn(flag(argv, '--parent')), n);
  }
  for (const b of numbersIn(flag(argv, '--add-blocked-by'))) {
    blockedBy(t, n, b);
  }
  t.writes.push(argv);
  return '';
}

/** The answer to a read of a link list or of one issue. */
function apiRead(t, argv, { route, n }) {
  const jq = flag(argv, '--jq') ?? flag(argv, '-q');
  if (/sub_issues|blocked_by/u.test(route)) {
    const list = route.includes('sub_issues')
      ? [...t.issues.values()].filter((i) => i.parent === n)
      : [...(t.issues.get(n)?.blockedBy ?? [])].map((b) => t.issues.get(b));
    return jq ? list.map((i) => i.number).join('\n') : views(list);
  }
  assert.ok(t.issues.has(n), `unknown api call: ${argv.join(' ')}`);
  return jq === '.id' ? String(n + DB) : JSON.stringify(view(t.issues.get(n)));
}

function api(t, argv) {
  const route = argv.find((a) => /issues\/\d+/u.test(a)) ?? '';
  const n = Number(/issues\/(?<n>\d+)/u.exec(route)?.groups.n);
  const field = argv.find((a) => /^(?:sub_issue_id|issue_id)=/u.test(a));
  if (!field) {
    return apiRead(t, argv, { route, n });
  }
  const link = field.startsWith('sub_issue_id') ? subIssue : blockedBy;
  link(t, n, Number(field.split('=')[1]) - DB);
  t.writes.push(argv);
  return '{}';
}

const GH = {
  'issue create': create,
  'issue edit': edit,
  'issue list': (t) => views([...t.issues.values()]),
  'issue view': (t, argv) => {
    const issue = t.issues.get(numberIn(argv[3]));
    return JSON.stringify(view(issue));
  },
  'repo view': () => JSON.stringify({ nameWithOwner: REPO }),
};

function gh(t, argv) {
  const command = argv[1] === 'api' ? api : GH[`${argv[1]} ${argv[2]}`];
  if (!command) {
    throw new Error(`the fake tracker does not know: ${argv.join(' ')}`);
  }
  return command(t, argv);
}

function board(t, argv) {
  const [, verb, number, value] = argv;
  if (verb === 'planned') {
    const issue = t.issues.get(Number(number));
    assert.ok(issue, `planned model for #${number}: it must exist`);
    issue.planned = String(value).toLowerCase();
  }
  if (['planned', 'status', 'sync'].includes(verb)) {
    t.writes.push(argv);
  }
  return '';
}

/** Runs one command on the tracker `t`. A swarm command (the start of the run) changes no issue. */
function runCommand(t, argv) {
  if (t.fail?.(argv)) {
    return { code: 1, out: 'tracker-down-marker' };
  }
  const program = { gh, 'board.mjs': board }[argv[0]];
  try {
    return { code: 0, out: program ? program(t, argv) : '' };
  } catch (error) {
    return { code: 1, out: error.message };
  }
}

/**
 * A tracker in memory. `fail(argv)` makes a command fail before it changes anything.
 * `writes` holds each command that changed the tracker.
 */
function fakeTracker() {
  const t = { issues: new Map(), writes: [], fail: null };
  t.exec = async (argv) => {
    await sleep(0);
    return runCommand(t, argv.map(String));
  };
  t.byTitle = (title) => [...t.issues.values()].filter((i) => i.title === title);
  return t;
}

/** Three tickets, listed out of blocker order: c waits for b and a, b waits for a. */
const draft = () => ({
  title: 'Layout per room',
  body: 'parent-body-marker',
  tickets: [
    { id: 'c', title: 'Show the layout', body: 'body-c', model: 'Haiku', blockedBy: ['b', 'a'] },
    { id: 'a', title: 'Store the layout', body: 'body-a', model: 'Opus', blockedBy: [] },
    { id: 'b', title: 'Load the layout', body: 'body-b', model: 'Sonnet', blockedBy: ['a'] },
  ],
});

function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

function rootDir(t) {
  const root = tempDir(t, 'webui-draft-root-');
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  cpSync(BOARD, path.join(root, 'docs', 'agents', 'board.json'));
  return root;
}

/** The tracker holds the whole draft once: parent, sub-issues, links and planned models. */
function assertPublished(tracker, wanted, result) {
  assert.equal(tracker.issues.size, wanted.tickets.length + 1, 'one parent and one issue for each ticket');
  const parent = tracker.issues.get(result.parent);
  assert.ok(parent, `the parent #${result.parent} exists`);
  assert.equal(parent.title, wanted.title);
  assert.ok(parent.body.includes(wanted.body), 'the parent has the text of the draft');
  assert.equal(parent.parent, null);
  assert.equal(result.created.length, wanted.tickets.length);
  const numberOf = new Map(result.created.map((c) => [c.draftId, c.number]));
  for (const ticket of wanted.tickets) {
    const issue = tracker.issues.get(numberOf.get(ticket.id));
    assert.ok(issue, `ticket ${ticket.id} has an issue`);
    assert.equal(issue.title, ticket.title);
    assert.ok(issue.body.includes(ticket.body), `ticket ${ticket.id} has its text`);
    assert.equal(issue.parent, result.parent, `ticket ${ticket.id} is a sub-issue of the parent`);
    assert.equal(issue.planned, ticket.model.toLowerCase(), `ticket ${ticket.id} has its planned model`);
    assert.deepEqual(
      [...issue.blockedBy].toSorted((x, y) => x - y),
      ticket.blockedBy.map((id) => numberOf.get(id)).toSorted((x, y) => x - y),
      `the blockers of ticket ${ticket.id}`,
    );
  }
}

/** Fails the first create of the issue with `title`. */
function failCreate(title) {
  let failed = false;
  return (argv) => {
    const hit = !failed && argv[1] === 'issue' && argv[2] === 'create' && flag(argv, '--title') === title;
    failed ||= hit;
    return hit;
  };
}

/** Fails the first command that makes a blocked-by link. */
function failLink() {
  let failed = false;
  return (argv) => {
    const links =
      argv.some((a) => a === '--add-blocked-by' || a === '--blocked-by' || a.startsWith('issue_id=')) &&
      argv[0] === 'gh';
    const hit = !failed && links;
    failed ||= hit;
    return hit;
  };
}

// --- publishDraft ---

void test('publish makes the parent, the sub-issues, the blocked-by links and the planned models', async (t) => {
  const tracker = fakeTracker();
  const result = await publishDraft({ root: rootDir(t), draft: draft(), exec: tracker.exec });
  assertPublished(tracker, draft(), result);
});

void test('publish creates the tickets in blocker order', async (t) => {
  const tracker = fakeTracker();
  const result = await publishDraft({ root: rootDir(t), draft: draft(), exec: tracker.exec });
  const titles = [...tracker.issues.values()].map((i) => i.title);
  assert.deepEqual(titles, ['Layout per room', 'Store the layout', 'Load the layout', 'Show the layout']);
  assert.equal(result.parent, FIRST_NUMBER);
});

/** Publish with a failure, then retry with what the failure says was created. */
async function failThenRetry(t, fail) {
  const tracker = fakeTracker();
  const root = rootDir(t);
  tracker.fail = fail;
  let failure = null;
  await assert.rejects(publishDraft({ root, draft: draft(), exec: tracker.exec }), (error) => {
    failure = error;
    return true;
  });
  const made = [...tracker.issues.keys()];
  const done = failure.done ?? { parent: failure.parent, created: failure.created ?? [] };
  return { tracker, root, failure, made, done };
}

void test('a failure part way says what was created', async (t) => {
  const { failure, made } = await failThenRetry(t, failCreate('Load the layout'));
  assert.equal(made.length, 2, 'the parent and the first ticket exist');
  const said = `${failure.message} ${JSON.stringify({ ...failure })}`;
  for (const n of made) {
    assert.match(said, new RegExp(`\\b${n}\\b`, 'u'), `the failure names #${n}`);
  }
});

void test('a retry after a failed create makes no duplicates and finishes the draft', async (t) => {
  const { tracker, root, done } = await failThenRetry(t, failCreate('Load the layout'));
  const result = await publishDraft({ root, draft: draft(), exec: tracker.exec, done });
  assertPublished(tracker, draft(), result);
});

void test('a retry after a failed link makes no duplicates and finishes the links', async (t) => {
  const { tracker, root, done } = await failThenRetry(t, failLink());
  const result = await publishDraft({ root, draft: draft(), exec: tracker.exec, done });
  assertPublished(tracker, draft(), result);
});

// --- routes ---

/** A `spawn` that starts no process: each child ends at once with no output. */
function fakeSpawn() {
  const child = new EventEmitter();
  child.pid = process.pid;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = () => true;
  child.unref = () => child;
  setImmediate(() => {
    child.stdout.end();
    child.stderr.end();
    child.exitCode = 0;
    child.emit('exit', 0, null);
    child.emit('close', 0, null);
  });
  return child;
}

let sessions = 0;

/** A `post(route, body, headers)` to the server at `url`. */
const poster =
  (url) =>
  async (route, body, headers = {}) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10e3),
    });
    const text = await response.text();
    return { status: response.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
  };

/** Saves a plan session whose tree is finished, as the plan session server does; gives its id. */
const sessionSaver =
  ({ root, home }) =>
  (fields = {}) => {
    sessions += 1;
    const id = `session-${sessions}`;
    const dir = path.join(home, '.claude', 'swarm-plan');
    mkdirSync(dir, { recursive: true });
    const saved = {
      id,
      root,
      state: 'done',
      decisions: [],
      outline: [],
      draft: draft(),
      ...fields,
    };
    writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(saved));
    return id;
  };

async function webui(t, root = rootDir(t)) {
  const tracker = fakeTracker();
  const home = tempDir(t, 'webui-draft-home-');
  const server = await startServer({ root, port: 0, exec: tracker.exec, spawn: fakeSpawn, home });
  t.after(server.close);
  await server.loaded();
  const url = server.url.replace(/\/$/u, '');
  return { tracker, url, root, home, post: poster(url), session: sessionSaver({ root, home }) };
}

const ok = (got) => assert.ok(got.status >= 200 && got.status < 300, `${got.status} ${got.text}`);
const refused = (got) => assert.ok(got.status >= 400 && got.status < 500, `${got.status} ${got.text}`);

/** The body of `POST /plan/publish`: the session whose list the owner saw and confirmed. */
const publishBody = (id) => ({ id, confirm: true });

void test('POST /plan/publish creates the draft on the board and answers with the numbers', async (t) => {
  const { tracker, post, session } = await webui(t);
  const got = await post('/plan/publish', publishBody(session()));
  ok(got);
  assertPublished(tracker, draft(), got.body);
});

void test('POST /plan/publish after an edit and a drop creates the merged draft', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  const change = async (fields) => ok(await post('/plan/edit', { id, ...fields }));
  await change({ ticket: 'b', drop: true });
  await change({ ticket: 'c', edit: { title: 'Show the new layout', model: 'Sonnet', blockedBy: [] } });
  await change({ ticket: 'a', edit: { body: 'edited-body-a', blockedBy: ['c'] } });
  assert.deepEqual(tracker.writes, [], 'an edit writes nothing to the tracker');
  const got = await post('/plan/publish', publishBody(id));
  ok(got);
  const [c, a] = draft().tickets;
  const tickets = [
    { ...c, title: 'Show the new layout', model: 'Sonnet', blockedBy: [] },
    { ...a, body: 'edited-body-a', blockedBy: ['c'] },
  ];
  assertPublished(tracker, { ...draft(), tickets }, got.body);
  assert.deepEqual(tracker.byTitle('Load the layout'), [], 'the dropped ticket is not made');
});

void test('POST /plan/publish says what was created on a failure, and a retry makes no duplicates', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  tracker.fail = failCreate('Load the layout');
  const first = await post('/plan/publish', publishBody(id));
  assert.ok(first.status >= 400, `the failure is an error: ${first.status}`);
  assert.equal(tracker.issues.size, 2);
  for (const n of tracker.issues.keys()) {
    assert.match(first.text, new RegExp(`\\b${n}\\b`, 'u'), `the answer names #${n}`);
  }
  // The session keeps what was made, so the page sends the same request again.
  const second = await post('/plan/publish', publishBody(id));
  ok(second);
  assertPublished(tracker, draft(), second.body);
});

void test('POST /plan/publish a second time writes nothing more', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  ok(await post('/plan/publish', publishBody(id)));
  const writes = tracker.writes.length;
  const again = await post('/plan/publish', publishBody(id));
  ok(again);
  assert.equal(tracker.writes.length, writes);
  assertPublished(tracker, draft(), again.body);
});

void test('POST /plan/publish without a confirmation writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const id = session();
  refused(await post('/plan/publish', { id }));
  refused(await post('/plan/publish', { id, confirm: false }));
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish of a tree with an open node writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const open = { id: 'q1', question: 'Which room?', status: 'asking', answer: null, after: [] };
  const asking = session({ state: 'asking', decisions: [open] });
  const done = session({ decisions: [open] });
  for await (const id of [asking, done]) {
    refused(await post('/plan/publish', publishBody(id)));
  }
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish from another origin writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const body = publishBody(session());
  refused(await post('/plan/publish', body, { origin: 'http://evil.example' }));
  refused(await post('/plan/publish', body, { 'content-type': 'text/plain' }));
  assert.deepEqual(tracker.writes, []);
});

void test('POST /plan/publish with a bad draft writes nothing', async (t) => {
  const { tracker, post, session } = await webui(t);
  const [, a, b] = draft().tickets;
  const bad = [
    null,
    { ...draft(), title: '' },
    { ...draft(), tickets: [] },
    { ...draft(), tickets: [{ ...a, model: 'gpt' }] },
    { ...draft(), tickets: [{ ...a, blockedBy: ['nope'] }] },
    {
      ...draft(),
      tickets: [
        { ...a, blockedBy: ['b'] },
        { ...b, blockedBy: ['a'] },
      ],
    },
  ];
  const unknown = publishBody('no-such-session');
  refused(await post('/plan/publish', { confirm: true }));
  refused(await post('/plan/publish', unknown));
  for await (const wanted of bad) {
    const id = session({ draft: wanted });
    refused(await post('/plan/publish', publishBody(id)));
  }
  assert.deepEqual(tracker.writes, []);
});

const QUICK = {
  title: 'Fix the cable colour',
  body: 'quick-body-marker',
  text: 'quick-body-marker',
  model: 'Sonnet',
};

void test('POST /ticket/quick makes one ticket with its title, text and planned model', async (t) => {
  const { tracker, post } = await webui(t);
  const got = await post('/ticket/quick', { ...QUICK, confirm: true });
  ok(got);
  assert.equal(tracker.issues.size, 1);
  const [issue] = tracker.byTitle(QUICK.title);
  assert.ok(issue, 'the ticket has the title');
  assert.ok(issue.body.includes('quick-body-marker'), 'the ticket has the text');
  assert.equal(issue.planned, 'sonnet');
  assert.equal(issue.parent, null);
  assert.match(got.text, new RegExp(`\\b${issue.number}\\b`, 'u'), 'the answer names the new issue');
});

void test('POST /ticket/quick refuses a bad title or model and writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  for await (const change of [{ title: '' }, { title: '   ' }, { title: undefined }, { model: 'gpt' }, { model: '' }]) {
    refused(await post('/ticket/quick', { ...QUICK, confirm: true, ...change }));
  }
  assert.deepEqual(tracker.writes, []);
});

void test('POST /ticket/quick from another origin writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  refused(await post('/ticket/quick', { ...QUICK, confirm: true }, { origin: 'http://evil.example' }));
  assert.deepEqual(tracker.writes, []);
});

// --- the live warnings of the quick ticket form ---

const WARN_BODY = '## What to build\nChange the webui.\n\n## Acceptance criteria\n- [ ] One item holds.';
const WARN = { title: 'Change the webui', body: WARN_BODY, model: 'Sonnet' };
const SEAM_KINDS = new Set(['no-seam', 'empty-seam', 'docs-only']);

void test('POST /ticket/warnings gives the warnings of the ticket, lessons included, and writes nothing', async (t) => {
  const { tracker, root, home, post } = await webui(t);
  saveLessons({
    root,
    home,
    lessons: [
      {
        id: 'seam-lesson',
        title: 'Test seam is vague',
        evidence: 'Three tickets had no test seam (evidence-seam).',
        tickets: [201, 202],
        scope: 'repo',
        metric: 'firstPass',
        before: 0.3,
        action: 'Write the test seam first.',
      },
    ],
  });
  setStatus({ root, home, id: 'seam-lesson', status: 'applied' });
  const got = await post('/ticket/warnings', WARN);
  ok(got);
  const { warnings: list } = got.body;
  assert.ok(
    list.some((w) => w.kind === 'no-seam' && w.text === 'No test seam'),
    'the seam warning is there',
  );
  assert.ok(
    list.some((w) => w.kind === 'lesson' && w.lesson === 'Test seam is vague'),
    'the applied lesson is there',
  );
  assert.deepEqual(tracker.writes, []);
});

void test('POST /ticket/warnings with Tests: none gives no seam warning', async (t) => {
  const { post } = await webui(t);
  const got = await post('/ticket/warnings', { ...WARN, body: `${WARN_BODY}\n\nTests: none` });
  ok(got);
  assert.deepEqual(
    got.body.warnings.filter((w) => SEAM_KINDS.has(w.kind)),
    [],
  );
});

void test('POST /ticket/warnings from another origin is refused and writes nothing', async (t) => {
  const { tracker, post } = await webui(t);
  refused(await post('/ticket/warnings', WARN, { origin: 'http://evil.example' }));
  assert.deepEqual(tracker.writes, []);
});

// --- the health recheck after a tracker write ---

/** The plan routes on their own server; `saved` counts its calls and gives what `result` gives. */
async function routes(t, result = async () => null) {
  const tracker = fakeTracker();
  const root = rootDir(t);
  const home = tempDir(t, 'webui-draft-home-');
  const calls = { saved: 0 };
  const saved = () => {
    calls.saved += 1;
    return result();
  };
  const handle = planRoutes({ root, home, exec: tracker.exec, spawn: fakeSpawn, saved });
  const server = createServer((req, res) => {
    if (!handle(req, res, new URL(req.url, 'http://127.0.0.1'))) {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  return { tracker, calls, post: poster(url), session: sessionSaver({ root, home }) };
}

/** The calls of `saved` after the work that follows a reply had time to run. */
async function savedCalls(calls) {
  await sleep(100);
  return calls.saved;
}

void test('a publish that succeeds starts one recheck', async (t) => {
  const { calls, post, session } = await routes(t);
  ok(await post('/plan/publish', publishBody(session())));
  assert.equal(await savedCalls(calls), 1);
});

void test('a publish that fails part way starts one recheck', async (t) => {
  const { tracker, calls, post, session } = await routes(t);
  tracker.fail = failCreate('Load the layout');
  const got = await post('/plan/publish', publishBody(session()));
  assert.ok(got.status >= 400, `the failure is an error: ${got.status}`);
  assert.equal(await savedCalls(calls), 1);
});

void test('a quick ticket that succeeds starts one recheck', async (t) => {
  const { calls, post } = await routes(t);
  ok(await post('/ticket/quick', { ...QUICK, confirm: true }));
  assert.equal(await savedCalls(calls), 1);
});

void test('a quick ticket that the tracker refuses starts one recheck', async (t) => {
  const { tracker, calls, post } = await routes(t);
  tracker.fail = failCreate(QUICK.title);
  const got = await post('/ticket/quick', { ...QUICK, confirm: true });
  assert.ok(got.status >= 400, `the failure is an error: ${got.status}`);
  assert.equal(await savedCalls(calls), 1);
});

void test('a request that never reaches the tracker writes starts no recheck', async (t) => {
  const { calls, post, session } = await routes(t);
  refused(await post('/plan/publish', { id: session() }));
  refused(await post('/ticket/quick', QUICK));
  refused(await post('/ticket/quick', { ...QUICK, confirm: true }, { origin: 'http://evil.example' }));
  assert.equal(await savedCalls(calls), 0);
});

void test('a warnings request writes nothing, so it starts no recheck', async (t) => {
  const { calls, post } = await routes(t);
  ok(await post('/ticket/warnings', WARN));
  assert.equal(await savedCalls(calls), 0);
});

void test('the reply of a tracker write does not wait for the recheck', async (t) => {
  // A recheck that never ends.
  const { calls, post, session } = await routes(t, () => new Promise(() => null));
  ok(await post('/plan/publish', publishBody(session())));
  ok(await post('/ticket/quick', { ...QUICK, confirm: true }));
  assert.equal(await savedCalls(calls), 2);
});

/** The recorded data of `root` with a health result of this score. */
function recordHealth(root, score) {
  const file = path.join(root, 'webui-data.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...data, health: { checks: [], score, blocking: 0 } }));
}

/** The health score of the first model of a new event stream; undefined when none comes within `ms`. */
async function shownScore(url, ms = 5000) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  try {
    const response = await fetch(`${url}/events`, { signal: abort.signal });
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      const end = text.indexOf('\n\n');
      if (end !== -1) {
        return JSON.parse(text.slice('data: '.length, end)).health?.score;
      }
    }
    throw new Error('the event stream ended with no model');
  } catch (error) {
    // A busy machine may send no model in time: the caller asks again until its own end.
    if (abort.signal.aborted) {
      return undefined;
    }
    throw error;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Waits until the Web UI shows the health score; fails after `ms`. */
async function untilScore(url, score, ms) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile()) {
    if ((await shownScore(url, Math.max(end - Date.now(), 100))) === score) {
      return;
    }
    assert.ok(Date.now() < end, `the health score ${score} did not show within ${ms} ms`);
    await sleep(50);
  }
}

for (const route of ['/plan/publish', '/ticket/quick']) {
  void test(`the Web UI shows a fresh health result after ${route}`, { timeout: 90e3 }, async (t) => {
    const root = rootDir(t);
    recordHealth(root, 11);
    const { url, post, session } = await webui(t, root);
    await untilScore(url, 11, 60e3);
    recordHealth(root, 77);
    ok(await post(route, route === '/plan/publish' ? publishBody(session()) : { ...QUICK, confirm: true }));
    // Shorter than the age (10 s) at which the server reads the health result again by itself.
    await untilScore(url, 77, 8000);
  });
}

// --- the unit of a ticket ---

const unitLines = (body) => body.split(/\r?\n/u).filter((l) => /^unit:/iu.test(l));

/** Publishes a draft of one ticket with these fields; gives the body of its issue. */
async function publishedBody(t, fields) {
  const tracker = fakeTracker();
  const ticket = { id: 'a', title: 'One ticket', body: 'body-a', model: 'Sonnet', blockedBy: [], ...fields };
  await publishDraft({ root: rootDir(t), draft: { ...draft(), tickets: [ticket] }, exec: tracker.exec });
  return tracker.byTitle('One ticket')[0].body;
}

/** Makes a quick ticket with these fields; gives the body of its issue. */
async function quickBody(t, fields) {
  const tracker = fakeTracker();
  const ticket = { title: 'One ticket', body: 'body-a', model: 'Sonnet', ...fields };
  await quickTicket({ root: rootDir(t), ticket, exec: tracker.exec });
  return tracker.byTitle('One ticket')[0].body;
}

for (const [name, make] of [
  ['publishDraft', publishedBody],
  ['quickTicket', quickBody],
]) {
  void test(`${name} writes the "Unit:" line of the unit and keeps the text`, async (t) => {
    const body = await make(t, { unit: 'ui' });
    assert.deepEqual(unitLines(body), ['Unit: ui']);
    assert.ok(body.includes('body-a'), body);
  });

  void test(`${name} replaces the "Unit:" line that the body has`, async (t) => {
    const body = await make(t, { body: 'body-a\n\nUnit: old\n\nbody-end', unit: 'ui' });
    assert.deepEqual(unitLines(body), ['Unit: ui']);
    assert.ok(body.includes('body-a') && body.includes('body-end'), body);
  });

  void test(`${name} with no unit leaves the body unchanged`, async (t) => {
    assert.equal(await make(t, {}), 'body-a');
    assert.equal(await make(t, { unit: '' }), 'body-a');
    assert.equal(await make(t, { body: 'body-a\n\nUnit: old' }), 'body-a\n\nUnit: old');
  });
}

void test('POST /plan/publish writes the "Unit:" line of a draft ticket with a unit', async (t) => {
  const { tracker, post, session } = await webui(t);
  const [, a, b] = draft().tickets;
  const id = session({ draft: { ...draft(), tickets: [{ ...a, unit: 'ui' }, b] } });
  ok(await post('/plan/publish', publishBody(id)));
  assert.deepEqual(unitLines(tracker.byTitle(a.title)[0].body), ['Unit: ui']);
  assert.equal(tracker.byTitle(b.title)[0].body, b.body);
});

const UNITS = [{ name: 'ui', about: 'Screens of the app', when: 'ui' }];
const unitTexts = (ticket) =>
  warnings({ ...WARN, ...ticket }, [], UNITS)
    .map((w) => w.text)
    .filter((text) => /\bunit\b/iu.test(text));

void test('a unit that is not in the pipeline is a warning', () => {
  assert.deepEqual(unitTexts({ unit: 'x' }), ['unit "x" is not in docs/agents/pipeline.json']);
});

void test('a unit of the pipeline, or no unit, gives no unit warning', () => {
  assert.deepEqual(unitTexts({ unit: 'ui' }), []);
  assert.deepEqual(unitTexts({}), []);
  assert.deepEqual(unitTexts({ unit: '' }), []);
});

// --- the mockup gate (SPEC 5.12) ---
const MOCK_SCREENS = JSON.stringify([
  { id: 'map', title: 'Map', view: 'map', width: 1440, fixture: 'f/map', exists: true },
]);
const mockDecisions = () => [{ id: 'screens', question: 'Screens', status: 'settled', answer: MOCK_SCREENS }];

void test('publishable refuses while a mockup is not approved, and passes with withoutMockups', async (t) => {
  const { home, session } = await webui(t);
  const id = session({ decisions: mockDecisions(), approved: {} });
  assert.throws(
    () => publishable({ home, id }),
    (e) => e.status === 409,
  );
  assert.ok(publishable({ home, id, withoutMockups: true }).draft);
  const ok2 = session({ decisions: mockDecisions(), approved: { map: 1 } });
  assert.ok(publishable({ home, id: ok2 }).draft);
});

void test('POST /plan/publish refuses an unapproved mockup unless withoutMockups', async (t) => {
  const { post, session, tracker } = await webui(t);
  const id = session({ decisions: mockDecisions(), approved: {} });
  refused(await post('/plan/publish', publishBody(id)));
  assert.equal(tracker.issues.size, 0);
  ok(await post('/plan/publish', { ...publishBody(id), withoutMockups: true }));
});
