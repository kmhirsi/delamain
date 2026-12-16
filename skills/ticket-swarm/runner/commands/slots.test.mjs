// A slot raise in a live run: the real runner and git, with a fake agent runner and a fake tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { Swarm } from '../loop/loop.mjs';
import { requestSlots, requestTestJobs } from './manual.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { boardWrite } from '../../fixtures/board-write.mjs';

const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

// No GIT_* variable, so git works on the temporary repo (also inside a commit hook).
for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const TICKETS = [100, 101];
const KEY = 't100-101';
/** "A few seconds": far below the 2 min of the idle wait of the run loop. */
const FEW_SECONDS = 10_000;

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** The fake tracker (`gh`): two open Ready tickets. */
function fakeTracker() {
  const status = new Map(TICKETS.map((n) => [n, 'Ready']));
  const issue = (n) => ({
    id: `N${n}`,
    number: n,
    state: 'OPEN',
    title: `Ticket ${n}`,
    body: '## What to build\n\nOne file.\n',
    projectItems: {
      nodes: [
        {
          id: `I${n}`,
          project: { id: 'P' },
          fieldValues: {
            nodes: [
              { name: status.get(n), field: { id: 'S' } },
              { name: 'Tier 2', field: { id: 'M' } },
            ],
          },
        },
      ],
    },
    blockedBy: { nodes: [] },
    subIssues: { nodes: [] },
  });
  return (args) => {
    const write = boardWrite(args);
    if (write) {
      if (write.fieldId === 'S') {
        status.set(Number(write.itemId.slice(1)), write.value);
      }
      return write.answer;
    }
    if (args[0] === 'api') {
      if (args[1] !== 'graphql') {
        return '';
      }
      const n = Number(args.find((a) => /^n=\d+$/u.test(a)).slice(2));
      return JSON.stringify({ data: { repository: { issue: issue(n) } } });
    }
    if (args[0] === 'project') {
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'view') {
      const n = Number(args[2]);
      return JSON.stringify({ number: n, state: 'OPEN', title: `Ticket ${n}`, body: '', comments: [] });
    }
    return args[0] === 'issue' ? '' : '[]';
  };
}

/**
 * A fake `claude`: it holds each agent until `gate` resolves, then answers with a blocker, so the tickets stop and
 * the run ends. `started` collects the working folder of each agent.
 */
function fakeClaude(started, gate) {
  return (args, opts) => {
    started.push(String(opts.cwd));
    const p = new EventEmitter();
    p.pid = 900_000_000;
    p.stdout = Object.assign(new EventEmitter(), { setEncoding: () => null });
    p.stderr = new EventEmitter();
    p.kill = () => p.emit('close', null);
    p.stdin = {
      async end() {
        await gate;
        const line = {
          type: 'result',
          subtype: 'success',
          is_error: false,
          total_cost_usd: 0.01,
          structured_output: { commit: '', summary: 'stop', unmet: [], blocker: 'stop here', permission: '' },
          permission_denials: [],
        };
        p.stdout.emit('data', `${JSON.stringify(line)}\n`);
        p.emit('close', 0);
      },
    };
    return p;
  };
}

function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-slots-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '--', '.gitignore');
  git(root, 'commit', '-q', '-m', 'first');
  git(root, 'branch', 'base');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

/** Waits until `check` is true, at most `ms`. Returns whether it became true. */
async function until(ms, check) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile(() => !check())) {
    if (Date.now() > end) {
      return false;
    }
    await REAL.sleep(50);
  }
  return true;
}

void test(
  'raising the slots of a live run starts a Ready ticket within a few seconds and logs the count',
  { timeout: 200_000 },
  async (t) => {
    const root = makeRepo(t);
    const bin = path.join(root, '.claude', 'claude-fake');
    const started = [];
    const gate = Promise.withResolvers();
    const gh = fakeTracker();
    const claude = fakeClaude(started, gate.promise);
    childProcess.spawn = (cmd, args, opts) => (cmd === bin ? claude(args, opts) : REAL.spawn(cmd, args, opts));
    childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? gh(args) : REAL.execFileSync(cmd, args, opts));
    syncBuiltinESMExports();
    t.after(() => {
      Object.assign(childProcess, { spawn: REAL.spawn, execFileSync: REAL.execFileSync });
      syncBuiltinESMExports();
    });
    t.mock.method(console, 'log', () => null);

    const fields = {
      status: {
        id: 'S',
        options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
      },
      planned: { id: 'M', options: Object.fromEntries(['Tier 3', 'Tier 2', 'Tier 1'].map((s) => [s, s])) },
      rounds: { id: 'R' },
      cost: { id: 'C' },
    };
    const swarm = new Swarm(
      {
        root,
        repo: 'o/r',
        o: 'o',
        r: 'r',
        owner: 'o',
        number: 1,
        projectId: 'P',
        fields,
        swarm: { claudeBin: bin, autoPause: false, slots: 2, checks: [] },
      },
      KEY,
      'base',
    );
    const log = () => (existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '');
    const works = (n) => started.some((cwd) => path.basename(cwd).includes(String(n)));

    const done = swarm.loop({ only: [...TICKETS] });
    try {
      assert.ok(await until(60_000, () => works(100)), `the first ticket did not start\n${log()}`);
      await REAL.sleep(500);
      // Slots are an agent budget: the coder and the tester of one ticket use both.
      assert.equal(works(101), false, 'two agent slots run one ticket');

      requestSlots(root, KEY, 4);

      assert.ok(await until(FEW_SECONDS, () => works(101)), `the second ticket did not start in time\n${log()}`);
      assert.match(log(), /slots now 4$/mu);
      assert.equal(existsSync(path.join(root, '.claude', 'swarm', `${KEY}.slots.json`)), false, 'request not taken');
    } finally {
      gate.resolve();
      await done;
    }
  },
);

void test(
  'a test-jobs request is taken by tick() into the ticket and default clears it',
  { timeout: 200_000 },
  async (t) => {
    const root = makeRepo(t);
    t.mock.method(console, 'log', () => null);
    const swarm = new Swarm(
      {
        root,
        repo: 'o/r',
        o: 'o',
        r: 'r',
        owner: 'o',
        number: 1,
        projectId: 'P',
        fields: {},
        swarm: { claudeBin: path.join(root, '.claude', 'claude-fake'), autoPause: false, slots: 2, checks: [] },
      },
      KEY,
      'base',
    );
    const log = () => (existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '');
    const request = path.join(root, '.claude', 'swarm', `${KEY}.jobs-100.json`);
    const jobsOf = () => swarm.state.tickets[100].testJobs;
    swarm.state.tickets ??= {};
    swarm.state.tickets[100] ??= {};
    requestTestJobs(root, KEY, 100, 3);
    assert.ok(existsSync(request), 'the request is written');
    swarm.tick();
    assert.equal(existsSync(request), false, 'the request is taken');
    assert.equal(jobsOf(), 3);
    assert.match(log(), /#100 test files at once: 3$/mu);
    requestTestJobs(root, KEY, 100, 'default');
    swarm.tick();
    assert.equal(existsSync(request), false);
    assert.equal(jobsOf(), undefined);
    assert.match(log(), /#100 test files at once: default$/mu);
  },
);
