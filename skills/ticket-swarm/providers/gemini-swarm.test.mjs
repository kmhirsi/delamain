// End-to-end Swarm runner integration test with `swarm.provider: "gemini"` and a fake `gemini` CLI.
// Modeled on `skills/ticket-swarm/runner/history.test.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import timers from 'node:timers/promises';
import { Swarm } from '../runner/loop.mjs';

const REAL = {
  spawn: childProcess.spawn,
  execFileSync: childProcess.execFileSync,
  sleep: timers.setTimeout,
};

// Clear GIT_* and provider env vars so git and provider discovery run cleanly against the temp repo.
for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'GEMINI_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}
// The idle wait of the run loop must not keep the test process alive.
timers.setTimeout = async (ms, value, options) => REAL.sleep(ms, value, { ...options, ref: false });
syncBuiltinESMExports();

const N = 200;
const OPTIONS = { timeout: 120_000 };
const TS = '2026-12-02T12:00:00.000Z';

const git = (cwd, ...args) => REAL.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name, text) {
  writeFileSync(path.join(cwd, name), text);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

/** Fake `gh` CLI serving a single open Sonnet ticket. */
function fakeTracker() {
  const issue = { state: 'OPEN', status: 'Ready', body: '## What to build\n\nOne file.\n' };
  const graphql = () => {
    const values = [
      { name: issue.status, field: { id: 'S' } },
      { name: 'Sonnet', field: { id: 'M' } },
    ];
    const data = {
      id: `N${N}`,
      number: N,
      state: issue.state,
      title: 'One file via Gemini',
      body: issue.body,
      projectItems: { nodes: [{ id: `I${N}`, project: { id: 'P' }, fieldValues: { nodes: values } }] },
      blockedBy: { nodes: [] },
      subIssues: { nodes: [] },
    };
    return JSON.stringify({ data: { repository: { issue: data } } });
  };
  return (args) => {
    if (args[0] === 'api') {
      return args[1] === 'graphql' ? graphql() : '';
    }
    if (args[0] === 'project') {
      if (args[1] === 'item-edit' && args[args.indexOf('--field-id') + 1] === 'S') {
        issue.status = args[args.indexOf('--single-select-option-id') + 1];
      }
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'close') {
      issue.state = 'CLOSED';
      return '';
    }
    if (args[0] === 'issue' && args[1] === 'view') {
      return JSON.stringify({ ...issue, number: N, title: 'One file via Gemini', comments: [] });
    }
    return args[0] === 'issue' ? '' : '[]';
  };
}

const work = { commit: '', summary: 'done', unmet: [], blocker: '', permission: '' };
const pass = { verdict: 'PASS', commands: ['check: ok'], findings: [], permission: '' };

/** Identify which swarm role is running from worktree directory name and prompt. */
function detectRole(args, opts, prompt) {
  const base = path.basename(opts.cwd ?? '');
  if (base.endsWith('-coder')) {
    return 'coder';
  }
  if (base.endsWith('-tester')) {
    return 'tester';
  }
  if (base.endsWith('-merge')) {
    return /merge conflict|resolve the conflict/iu.test(prompt) ? 'merger' : 'reviewer';
  }
  const idx = args.indexOf('--agent');
  if (idx >= 0 && args[idx + 1]) {
    return args[idx + 1].replace(/^swarm-/u, '');
  }
  return 'reviewer';
}

function defaultOut(run) {
  if (run.role === 'reviewer') {
    return pass;
  }
  if (run.role === 'merger') {
    return { resolved: false, summary: 'cannot merge', permission: '' };
  }
  const file = run.role === 'coder' ? 'source.txt' : 'source.test.js';
  commitFile(run.cwd, file, `${file} round ${run.index}\n`);
  const commit = git(run.cwd, 'rev-parse', '--short', 'HEAD');
  return { ...work, commit };
}

/** Build Gemini CLI `stream-json` JSONL lines carrying a `report_result` tool call and `stats`. */
function geminiStreamJson({ role, index, model, out, stats }) {
  const callId = `call-${role}-${index}`;
  const events = [
    { type: 'init', timestamp: TS, session_id: `gem-${role}-${index}`, model },
    { type: 'message', timestamp: TS, role: 'assistant', content: `Completed ${role} work.`, delta: true },
    { type: 'tool_use', timestamp: TS, tool_name: 'report_result', tool_id: callId, parameters: out },
    { type: 'tool_result', timestamp: TS, tool_id: callId, status: 'success', output: 'ok' },
    {
      type: 'result',
      timestamp: TS,
      status: 'success',
      stats: {
        total_tokens: stats.input_tokens + stats.output_tokens + stats.cached,
        input_tokens: stats.input_tokens,
        output_tokens: stats.output_tokens,
        cached: stats.cached,
        duration_ms: stats.duration_ms,
        tool_calls: 1,
      },
    },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

/** A fake ChildProcess that emits Gemini `stream-json` JSONL on stdout when given its prompt. */
function fakeGeminiProcess(play) {
  const p = new EventEmitter();
  p.pid = 900_000_001;
  p.stdout = Object.assign(new EventEmitter(), { setEncoding: () => null });
  p.stderr = new EventEmitter();
  p.kill = () => p.emit('close', null);
  p.stdin = {
    async end(prompt) {
      const stream = play(String(prompt));
      await REAL.sleep(0);
      p.stdout.emit('data', stream);
      p.emit('close', 0);
    },
  };
  return p;
}

function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-gemini-e2e-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  commitFile(root, '.gitignore', '.claude/\n');
  git(root, 'branch', 'base');
  const agents = path.join(root, '.claude', 'agents');
  mkdirSync(agents, { recursive: true });
  for (const role of ['coder', 'tester', 'reviewer', 'merger']) {
    writeFileSync(path.join(agents, `swarm-${role}.md`), `---\nname: swarm-${role}\n---\nfake\n`);
  }
  writeFileSync(path.join(root, '.claude', 'gemini-fake'), '');
  return root;
}

const FIELDS = {
  status: {
    id: 'S',
    options: Object.fromEntries(['Backlog', 'Ready', 'In progress', 'In review', 'Done'].map((s) => [s, s])),
  },
  planned: { id: 'M', options: Object.fromEntries(['Opus', 'Sonnet', 'Haiku'].map((s) => [s, s])) },
  rounds: { id: 'R' },
  cost: { id: 'C' },
};

void test(
  'Swarm completes a Gemini round with report_result, records usage/cost, and skips /usage probe',
  OPTIONS,
  async (t) => {
    const root = makeRepo(t);
    const bin = path.join(root, '.claude', 'gemini-fake');
    const gh = fakeTracker();
    const invocations = [];
    const runs = [];

    const ROLE_STATS = {
      coder: { input_tokens: 100_000, output_tokens: 10_000, cached: 20_000, duration_ms: 1500 },
      tester: { input_tokens: 80_000, output_tokens: 8000, cached: 10_000, duration_ms: 1200 },
      reviewer: { input_tokens: 60_000, output_tokens: 4000, cached: 5000, duration_ms: 900 },
    };

    childProcess.spawn = (cmd, args, opts) => {
      if (cmd !== bin) {
        return REAL.spawn(cmd, args, opts);
      }
      invocations.push({ cmd, args: [...args], cwd: opts?.cwd });
      if (args.includes('/usage')) {
        throw new Error('Gemini provider must never invoke Claude /usage probe');
      }
      return fakeGeminiProcess((prompt) => {
        const role = detectRole(args, opts, prompt);
        const index = runs.filter((r) => r.role === role).length + 1;
        const modelIdx = args.indexOf('--model');
        const model = modelIdx >= 0 ? args[modelIdx + 1] : 'gemini-2.5-flash';
        const run = { role, index, cwd: opts.cwd, args: [...args], model, prompt };
        runs.push(run);
        const out = defaultOut(run);
        const stats = ROLE_STATS[role] ?? ROLE_STATS.reviewer;
        return geminiStreamJson({ role, index, model, out, stats });
      });
    };
    childProcess.execFileSync = (cmd, args, opts) => (cmd === 'gh' ? gh(args) : REAL.execFileSync(cmd, args, opts));
    syncBuiltinESMExports();
    t.after(() => {
      Object.assign(childProcess, { spawn: REAL.spawn, execFileSync: REAL.execFileSync });
      syncBuiltinESMExports();
    });

    t.mock.method(console, 'log', () => null);
    const cfg = {
      root,
      repo: 'o/r',
      o: 'o',
      r: 'r',
      owner: 'o',
      number: 1,
      projectId: 'P',
      fields: FIELDS,
      swarm: {
        provider: 'gemini',
        geminiBin: bin,
        // Enable autoPause so `readStaleUsage()` is exercised and must skip `/usage` because proactiveUsage is false.
        autoPause: { atPercent: 95, mode: 'soft' },
        slots: 1,
        checks: [],
      },
    };

    const swarm = new Swarm(cfg, `t${N}`, 'base');
    await swarm.loop({ only: [N] });
    const log = existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '';

    const stateFile = path.join(root, '.claude', 'swarm', `t${N}.json`);
    const T = JSON.parse(readFileSync(stateFile, 'utf8')).tickets[N];
    assert.equal(T.phase, 'done', log);
    assert.equal(T.rounds, 1, log);
    assert.equal(T.history.length, 1);
    assert.equal(T.history[0].verdict, 'pass');

    // Coder, tester, and reviewer all ran via Gemini CLI with --output-format stream-json and mapped model.
    assert.deepEqual(runs.map((r) => r.role).toSorted(), ['coder', 'reviewer', 'tester']);
    for (const r of runs) {
      const fmtIdx = r.args.indexOf('--output-format');
      assert.ok(fmtIdx >= 0 && r.args[fmtIdx + 1] === 'stream-json', `${r.role} must use --output-format stream-json`);
      assert.equal(r.model, 'gemini-2.5-flash', `${r.role} should map sonnet to gemini-2.5-flash`);
    }

    // Claude's `/usage` probe was never invoked.
    assert.equal(
      invocations.some((inv) => inv.args.includes('/usage')),
      false,
      'must never invoke Claude /usage probe for Gemini provider',
    );

    // Normalized usage and estimated cost were recorded in usage.jsonl and ticket state.
    const usagePath = path.join(root, '.claude', 'swarm', 'usage.jsonl');
    assert.ok(existsSync(usagePath), 'usage.jsonl must be written');
    const records = readFileSync(usagePath, 'utf8')
      .trim()
      .split(/\r?\n/u)
      .map((line) => JSON.parse(line));
    assert.equal(records.length, 3, 'one usage record per worker role');
    for (const role of ['coder', 'tester', 'reviewer']) {
      const rec = records.find((r) => r.role === role);
      assert.ok(rec, `missing usage record for ${role}`);
      const expected = ROLE_STATS[role];
      assert.deepEqual(rec.usage, {
        input: expected.input_tokens,
        output: expected.output_tokens,
        cacheRead: expected.cached,
        cacheWrite: 0,
      });
      assert.equal(rec.durationMs, expected.duration_ms);
      assert.equal(rec.costEstimate, true);
      assert.ok(typeof rec.costUsd === 'number' && rec.costUsd > 0, `${role} costUsd should be > 0`);
    }

    const totalCost = records.reduce((sum, r) => sum + r.costUsd, 0);
    assert.ok(T.cost > 0, 'ticket total cost must be recorded');
    assert.ok(Math.abs(T.cost - totalCost) < 1e-9, `ticket cost ${T.cost} should match sum ${totalCost}`);
  },
);
