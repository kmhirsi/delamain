// cspell:words gpgsign
// The optimizer at work in the Web UI: the hive cell, the feed and timeline rows, Undo and the spend line. The runner
// writes the files (`optimize` with a fake `claude` and a fake tracker); the views are read back from them.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Swarm } from '../../runner/loop/loop.mjs';
import { snapshot } from '../model/webui-model.mjs';
import { orchestrators } from '../orchestrators/webui-orch.mjs';
import { spendModel } from '../model/webui-usage.mjs';

// The orb engine is served by the Web UI server: here it draws nothing.
const ENGINE = `export const MODE_FRAMES = { m: () => ({ dots: [], lines: [] }) };
export const resolvePreset = () => ({ mode: 'm', speed: 1, opts: {} });`;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '/orbs.js'
      ? { url: `data:text/javascript,${encodeURIComponent(ENGINE)}`, shortCircuit: true }
      : next(specifier, context),
});

// No GIT_* variable, so git works on the temporary repo (also inside a commit hook).
for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}

// --- a small DOM ---

const nothing = () => {};

class FakeEl {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.dataset = {};
    this.style = { setProperty: nothing };
    this.childNodes = [];
    this.parentElement = null;
    this.className = '';
    this.title = '';
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof FakeEl);
  }

  get isConnected() {
    return Boolean(this.parentElement);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof FakeEl ? c.textContent : c)).join('');
  }

  set textContent(text) {
    this.replaceChildren(String(text ?? ''));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
    if (name === 'class') {
      this.className = String(value);
    } else if (name === 'title') {
      this.title = String(value);
    }
  }

  getAttribute(name) {
    return name === 'class' ? this.className : (this.attrs.get(name) ?? null);
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  toggleAttribute(name, force) {
    if (force) {
      this.setAttribute(name, '');
    } else {
      this.removeAttribute(name);
    }
  }

  get classList() {
    const names = () => this.className.split(/\s+/u).filter(Boolean);
    const set = (list) => {
      this.className = list.join(' ');
    };
    const add = (...n) => set([...new Set([...names(), ...n])]);
    const remove = (...n) => set(names().filter((x) => !n.includes(x)));
    return {
      contains: (n) => names().includes(n),
      add,
      remove,
      toggle: (n, force = !names().includes(n)) => (force ? add : remove)(n),
    };
  }

  insert(at, kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.remove();
        kid.parentElement = this;
      }
    }
    this.childNodes.splice(at, 0, ...kids.map((k) => (k instanceof FakeEl ? k : String(k))));
  }

  append(...kids) {
    this.insert(this.childNodes.length, kids);
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  prepend(...kids) {
    this.insert(0, kids);
  }

  after(...kids) {
    const parent = this.parentElement;
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.remove();
      }
    }
    parent.insert(parent.childNodes.indexOf(this) + 1, kids);
  }

  remove() {
    const siblings = this.parentElement?.childNodes;
    siblings?.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }

  replaceChildren(...kids) {
    for (const child of this.children) {
      child.parentElement = null;
    }
    this.childNodes = [];
    this.append(...kids);
  }

  /** Only `.class`, `:scope > .class` and `:scope > :not(.class)`. */
  querySelectorAll(selector) {
    const not = /:not\(\.([\w-]+)\)/u.exec(selector)?.[1];
    const name = /\.([\w-]+)/u.exec(selector)?.[1];
    const found = this.children.filter((c) => (not ? !c.classList.contains(not) : c.classList.contains(name)));
    return selector.startsWith(':scope')
      ? found
      : [...found, ...this.children.flatMap((c) => c.querySelectorAll(selector))];
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  getContext() {
    return new Proxy({}, { get: () => nothing, set: () => true });
  }

  addEventListener() {}

  removeEventListener() {}
}

globalThis.document = {
  visibilityState: 'visible',
  documentElement: new FakeEl('html'),
  activeElement: null,
  createElement: (tag) => new FakeEl(tag),
  createElementNS: (_ns, tag) => new FakeEl(tag),
  createTextNode: String,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: nothing,
  removeEventListener: nothing,
};
globalThis.window = globalThis.document;
globalThis.location = { hash: '' };
globalThis.devicePixelRatio = 1;
globalThis.getComputedStyle = () => ({ color: '#000', fontSize: '16px', getPropertyValue: () => '' });
globalThis.matchMedia = () => ({ matches: false, addEventListener: nothing });
globalThis.MutationObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.ResizeObserver = globalThis.MutationObserver;
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = nothing;

const { hiveBar } = await import('../v2/shell/hive.mjs');
const { timeline } = await import('../v2/views/inspector/timeline.mjs');

const all = (el) => [el, ...el.children.flatMap((c) => all(c))];

/** The rows of `el` for the answer with reason `text`: the innermost elements with that reason and the trigger. */
const rowsWith = (el, text) => {
  const holds = (e) => e.textContent.includes(text) && TRIGGER.test(e.textContent);
  return all(el).filter((e) => holds(e) && !all(e).some((c) => c !== e && holds(c)));
};

const undoButtons = (el) => all(el).filter((e) => e.tagName === 'BUTTON' && /^\s*Undo/u.test(e.textContent));

// --- the repo, the run and the optimizer ---

const PARENT = 1;
const KEY = `p${PARENT}`;
const SOURCE = 100;
const BASE = `parent/${PARENT}`;
const ACCEPTANCE = ['the a file exists', 'the b file exists'];
const BODY = ['## Acceptance criteria', '', ...ACCEPTANCE.map((a) => `- [ ] ${a}`)].join('\n');
const TIER = { model: 'sonnet', effort: 'medium' };
const HIT = { trigger: 'failRounds', reason: 'three FAIL rounds in a row' };
const TRIGGER = /failRounds|three FAIL rounds in a row/u;

const child = (id, acceptance) => ({
  id,
  title: `Part ${id}`,
  what: `make the ${id} file`,
  acceptance: [acceptance],
  covers: [],
  testSeam: 'Tests: none',
  files: [`part-${id}.txt`],
  model: 'haiku',
  blockedBy: [],
});

const answerOf = (action, reason, over = {}) => ({
  action,
  reason,
  model: '',
  children: [],
  permission: '',
  ...over,
});
const SPLIT = answerOf('split', 'zebra: too much for one agent', {
  children: [child('a', ACCEPTANCE[0]), child('b', ACCEPTANCE[1])],
});
const REPLAN = answerOf('replan', 'walrus: the work is simple', { model: 'haiku' });
const KEEP = answerOf('keep', 'otter: one file only');

function fakeTracker() {
  let next = 200;
  const issues = new Map([[SOURCE, { title: 'Two files', body: BODY }]]);
  const comments = [];
  return {
    getIssue: (n) => ({ ...issues.get(n) }),
    findIssue: (text) => [...issues].find(([, i]) => i.body.includes(text))?.[0] ?? null,
    createIssue(issue) {
      issues.set(next, issue);
      return next++;
    },
    addSubIssue: nothing,
    addBlockedBy: nothing,
    setPlanned: nothing,
    comments: () => comments,
    comment: (_n, body) => comments.push(body),
  };
}

const cleanups = [];
after(() => {
  for (const cleanup of cleanups.toReversed()) {
    cleanup();
  }
});

/** Replace the `claude` process: each run calls `during`, then answers with `act.out` at the cost `act.cost`. */
function fakeClaude(bin, act) {
  const real = childProcess.spawn;
  childProcess.spawn = (cmd, args, opts) => {
    if (cmd !== bin) {
      return real(cmd, args, opts);
    }
    const p = new EventEmitter();
    p.pid = 900_000_000;
    p.stdout = Object.assign(new EventEmitter(), { setEncoding: nothing });
    p.stderr = new EventEmitter();
    p.kill = nothing;
    p.stdin = {
      end() {
        setImmediate(() => {
          act.during?.();
          const line = {
            type: 'result',
            subtype: 'success',
            is_error: false,
            total_cost_usd: act.cost,
            structured_output: act.out,
          };
          p.stdout.emit('data', `${JSON.stringify(line)}\n`);
          setImmediate(() => p.emit('close', 0));
        });
      },
    };
    return p;
  };
  syncBuiltinESMExports();
  cleanups.push(() => {
    childProcess.spawn = real;
    syncBuiltinESMExports();
  });
}

/** The record and stream of the orchestrator of the parent: the feed has a session. */
function writeOrch(root) {
  const dir = path.join(root, '.claude', 'swarm', 'orch');
  mkdirSync(dir, { recursive: true });
  const stream = path.join(dir, `${KEY}-session.jsonl`);
  writeFileSync(stream, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' })}\n`);
  const startedAt = new Date(Date.now() - 60_000).toISOString();
  const record = { parent: PARENT, pid: 999_999_999, sessionId: 's1', stream, startedAt, provider: 'claude' };
  writeFileSync(path.join(dir, `${KEY}.json`), JSON.stringify({ ...record, model: 'opus', stopped: true }));
}

/** A repo with a run of parent #1 whose ticket #100 is in its first round. */
async function setup() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'optimizer-view-')));
  cleanups.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const git = (...args) => childProcess.execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git('config', key, value);
  }
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git('add', '--', '.gitignore');
  git('commit', '-q', '-m', 'start');
  git('branch', BASE);
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  writeFileSync(path.join(agents, 'swarm-optimizer.md'), '---\nname: swarm-optimizer\n---\nfake\n');
  const bin = path.join(root, '.claude', 'claude-fake');
  writeFileSync(bin, '');
  console.log = nothing; // the runner prints each log line

  const swarmCfg = { claudeBin: bin, autoPause: false, agentTimeoutMin: 10 };
  const swarm = new Swarm({ root, repo: 'o/r', swarm: swarmCfg }, KEY, BASE);
  swarm.tracker = fakeTracker();
  const T = swarm.t(SOURCE);
  Object.assign(T, { phase: 'running', rounds: 1 });
  swarm.history.openRound(T, TIER);
  await swarm.ensureWorktrees(SOURCE);
  const beat = { pid: process.pid, t: new Date().toISOString(), cmd: `run ${PARENT}` };
  writeFileSync(path.join(root, '.claude', 'swarm', `${KEY}.alive`), JSON.stringify(beat));
  writeFileSync(swarm.logPath, `10:00 START parent #${PARENT}\n`);
  writeOrch(root);

  const act = {};
  fakeClaude(bin, act);
  const optimize = async (out, { cost = 0.37, during } = {}) => {
    Object.assign(act, { out, cost, during });
    const issue = { number: SOURCE, title: 'Two files', body: BODY };
    await swarm.optimize({ n: SOURCE, issue, tier: TIER }, HIT);
  };
  return { root, swarm, optimize };
}

const board = (childStatus) => ({
  parent: { n: PARENT, title: 'Feature', state: 'OPEN', status: 'In progress' },
  children: [
    { n: SOURCE, title: 'Two files', state: 'OPEN', status: 'In progress', planned: 'Sonnet', openBlockers: [] },
    ...[200, 201].map((n) => ({ n, title: `Part ${n}`, state: 'OPEN', status: childStatus, openBlockers: [] })),
  ],
});

function modelOf(root, childStatus = 'Ready') {
  const boards = [board(childStatus)];
  const model = snapshot(root, new Date(), {
    key: KEY,
    boards,
    board: boards[0],
    pidAlive: (pid) => pid === process.pid,
  });
  const orch = model.hive.orchestrators ?? [];
  return { ...model, webui: { selected: KEY, ready: true, repo: 'o/r', chats: false, orchestrators: orch } };
}

// --- the hive ---

/** The 28 px orbs of the optimizer in the hive of the page. */
function optimizerCells(root) {
  const view = new FakeEl('div');
  hiveBar(view, modelOf(root));
  return all(view).filter(
    (e) =>
      e.tagName === 'CANVAS' &&
      e.style.width === `${28 / 16}rem` &&
      /optimizer/iu.test(`${e.getAttribute('aria-label')} ${e.title}`),
  );
}

// --- the two runs that every test reads ---

/** Make `work` run once, at its first call. */
const once = (work) => {
  let made = null;
  return () => (made ??= work());
};

/** A run with a keep answer, then a replan answer; `cells` counts the optimizer cells around the first. */
const keptThenReplanned = once(async () => {
  const run = await setup();
  const cells = { before: optimizerCells(run.root).length, during: null, after: null };
  const during = () => {
    cells.during = optimizerCells(run.root).length;
  };
  await run.optimize(KEEP, { cost: 0.11, during });
  cells.after = optimizerCells(run.root).length;
  await run.optimize(REPLAN, { cost: 0.22 });
  return { ...run, cells };
});

/** A run with a split answer. */
const splitRun = once(async () => {
  const run = await setup();
  await run.optimize(SPLIT);
  return run;
});

void test('the hive has a 28 px optimizer cell while the optimizer has not answered, and none after', async () => {
  const { cells } = await keptThenReplanned();
  assert.deepEqual(cells, { before: 0, during: 1, after: 0 });
});

// --- the rows ---

/** The feed of the orchestrator of the parent, as the Orchestrator tab draws it. */
async function feedOf(root, childStatus = 'Ready') {
  globalThis.fetch = async () => {
    const data = orchestrators({ root, home: root }).feed(PARENT);
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(data)) };
  };
  // A new module: the tab keeps its panels.
  const { orchPanel } = await import(
    `../v2/views/inspector/orch-tab.mjs?${encodeURIComponent(`${root}-${childStatus}-${Math.random()}`)}`
  );
  const el = orchPanel(PARENT, modelOf(root, childStatus), async () => {});
  await sleep(50);
  return el;
}

function timelineOf(root) {
  const ticket = modelOf(root).run.tickets.find((x) => x.n === SOURCE);
  return timeline(ticket, [], null);
}

function assertRow(el, where, { reason, answer, cost }) {
  const rows = rowsWith(el, reason);
  assert.equal(rows.length, 1, `${where}: ${rows.length} rows with "${reason}" in: ${el.textContent}`);
  const text = rows[0].textContent;
  const others = ANSWERS.filter((a) => a.out.reason !== reason && text.includes(a.out.reason));
  assert.equal(others.length, 0, `${where}: another answer in the row "${text}"`);
  assert.match(text, answer, `${where}: no answer`);
  assert.ok(text.includes(cost), `${where}: no cost ${cost} in "${text}"`);
}

const ANSWERS = [
  { name: 'split', run: splitRun, out: SPLIT, answer: /split/iu, cost: '$0.37' },
  { name: 'keep', run: keptThenReplanned, out: KEEP, answer: /keep|kept/iu, cost: '$0.11' },
  { name: 'replan', run: keptThenReplanned, out: REPLAN, answer: /replan|haiku/iu, cost: '$0.22' },
];

for (const { name, run, out, answer, cost } of ANSWERS) {
  const row = { reason: out.reason, answer, cost };

  void test(`a ${name} answer is one row in the feed, with trigger, answer, reasons and cost`, async () => {
    const { root } = await run();
    assertRow(await feedOf(root), 'feed', row);
  });

  void test(`a ${name} answer is one row in the ticket timeline, with trigger, answer, reasons and cost`, async () => {
    const { root } = await run();
    assertRow(timelineOf(root), 'timeline', row);
  });
}

// --- Undo ---

const rowUndo = (el, reason) => rowsWith(el, reason).flatMap((row) => undoButtons(row));

void test('Undo is offered on the row of a replan', async () => {
  const { root } = await keptThenReplanned();
  assert.equal(rowUndo(await feedOf(root), REPLAN.reason).length, 1);
});

void test('Undo is offered on the row of a split while no new child has started, and not once one has', async () => {
  const { root, swarm } = await splitRun();
  assert.equal(rowUndo(await feedOf(root), SPLIT.reason).length, 1, 'no Undo before a child started');

  const C = swarm.t(200);
  Object.assign(C, { phase: 'running', rounds: 1 });
  swarm.history.openRound(C, TIER);
  swarm.setStep(200, 'code');
  const feed = await feedOf(root, 'In progress');
  assert.equal(rowsWith(feed, SPLIT.reason).length, 1, 'the row is gone');
  assert.equal(rowUndo(feed, SPLIT.reason).length, 0, 'Undo after a child started');
});

// --- spend ---

/** The value of the first property with "optimizer" in its name, at any depth. */
function optimizerLine(value) {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  for (const [key, inner] of Object.entries(value)) {
    const found = /optimizer/iu.test(key) ? inner : optimizerLine(inner);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

void test('the spend has an optimizer line equal to the sum of the optimizer records', async () => {
  const { root } = await keptThenReplanned();
  const file = path.join(root, '.claude', 'swarm', 'usage.jsonl');
  const written = readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const other = (role, costUsd) => ({ ...written[0], role, costUsd });
  const records = [...written, other('coder', 3), other('orchestrator', 5)];
  const line = optimizerLine(spendModel(records, new Date()));
  assert.ok(line !== undefined, 'spendModel has no optimizer line');
  const usd = typeof line === 'number' ? line : line.costUsd;
  assert.equal(usd.toFixed(2), '0.33');
});
