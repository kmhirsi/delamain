// The fake tracker, plan sessions and Web UI of the publish and quick-ticket tests (SPEC 5.5), shared by
// webui-draft-all.e2e.test.mjs and webui-draft.e2e.test.mjs. The fake takes `['gh', ...]` and `['board.mjs', ...]` argument
// lists. It never starts a process.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { startServer } from '../webui/server/webui-server.mjs';

const FIXTURE = path.join(import.meta.dirname, 'webui');
const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'docs', 'agents', 'board.json');
const REPO = 'kodawari-gh/pipeline-city';
export const FIRST_NUMBER = 501;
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
  if (flag(argv, '--body') !== undefined) {
    t.issues.get(n).body = flag(argv, '--body');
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
export function fakeTracker() {
  const t = { issues: new Map(), writes: [], fail: null };
  t.exec = async (argv) => {
    await sleep(0);
    return runCommand(t, argv.map(String));
  };
  t.byTitle = (title) => [...t.issues.values()].filter((i) => i.title === title);
  return t;
}

/** Three tickets, listed out of blocker order: c waits for b and a, b waits for a. */
export const draft = () => ({
  title: 'Layout per room',
  body: 'parent-body-marker',
  tickets: [
    { id: 'c', title: 'Show the layout', body: 'body-c', model: 'Tier 1', blockedBy: ['b', 'a'] },
    { id: 'a', title: 'Store the layout', body: 'body-a', model: 'Tier 3', blockedBy: [] },
    { id: 'b', title: 'Load the layout', body: 'body-b', model: 'Tier 2', blockedBy: ['a'] },
  ],
});

export function tempDir(t, prefix) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(async () => {
    await promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  return dir;
}

export const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** A repo with the fixture, on a default branch: Create commits the contract to `parent/<n>` from it. */
export function rootDir(t) {
  const root = tempDir(t, 'webui-draft-root-');
  cpSync(FIXTURE, root, { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  cpSync(BOARD, path.join(root, 'docs', 'agents', 'board.json'));
  return root;
}

/**
 * Makes `root` a git repo with one commit on main: Create commits the contract to `parent/<n>` from it. The Web UI
 * reads a git checkout live and any other folder from its recorded data, so a test starts the Web UI before this.
 */
export function gitInit(root) {
  git(root, 'init', '-q', '-b', 'main');
  git(root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'first');
  return root;
}

/** The tracker holds the whole draft once: parent, sub-issues, links and planned models. */
export function assertPublished(tracker, wanted, result) {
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
export function failCreate(title) {
  let failed = false;
  return (argv) => {
    const hit = !failed && argv[1] === 'issue' && argv[2] === 'create' && flag(argv, '--title') === title;
    failed ||= hit;
    return hit;
  };
}

/** Fails the first command that makes a blocked-by link. */
export function failLink() {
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

/** A `spawn` that starts no process: each child ends at once with no output. */
export function fakeSpawn() {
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
export const poster =
  (url) =>
  async (route, body, headers = {}) => {
    const response = await fetch(`${url}${route}`, {
      method: 'POST',
      headers: { origin: url, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30e3),
    });
    const text = await response.text();
    return { status: response.status, text, body: text.startsWith('{') ? JSON.parse(text) : null };
  };

/** A lean impact: a story and one file, no screen. */
export const leanImpact = () => ({
  story: { text: 'As an owner, I want a layout per room, so that each room fits.', category: 'Plan', stories: [] },
  places: [],
  ways: [],
  files: [{ change: 'edit', path: 'src/layout.mjs', tickets: ['a'], ok: true }],
  interfaces: [],
  components: [],
  decisions: [],
});

/** Saves a plan session whose tree is finished and whose lean contract is signed, as the server does; gives its id. */
export const sessionSaver =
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
      impact: leanImpact(),
      signoff: { story: true, code: true },
      ...fields,
    };
    writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(saved));
    return id;
  };

export async function webui(t, root = rootDir(t)) {
  const tracker = fakeTracker();
  const home = tempDir(t, 'webui-draft-home-');
  const server = await startServer({ root, port: 0, exec: tracker.exec, spawn: fakeSpawn, home });
  t.after(server.close);
  await server.loaded();
  gitInit(root);
  const url = server.url.replace(/\/$/u, '');
  return { tracker, url, root, home, post: poster(url), session: sessionSaver({ root, home }) };
}

export const ok = (got) => assert.ok(got.status >= 200 && got.status < 300, `${got.status} ${got.text}`);
export const refused = (got) => assert.ok(got.status >= 400 && got.status < 500, `${got.status} ${got.text}`);

/** The body of `POST /plan/publish`: the session whose list the owner saw and confirmed. */
export const publishBody = (id) => ({ id, confirm: true });

export const QUICK = {
  title: 'Fix the cable colour',
  body: 'quick-body-marker',
  text: 'quick-body-marker',
  model: 'Tier 2',
};

export const WARN_BODY = '## What to build\nChange the webui.\n\n## Acceptance criteria\n- [ ] One item holds.';
export const WARN = { title: 'Change the webui', body: WARN_BODY, model: 'Tier 2' };
