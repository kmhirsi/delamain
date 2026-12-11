// An agent run ends after its result, with its leftover processes (#47): the real runner and real processes,
// with a fake agent in the place of `claude`.
// cspell:words gpgsign
import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Swarm } from '../../runner/interface-commands.mjs';
import { snapshot } from './webui-model.mjs';
import { loopWhile } from '../../runner/interface-processes.mjs';

const REAL = { spawn: childProcess.spawn, execFileSync: childProcess.execFileSync };

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}

const N = 47;
const OPTIONS = { timeout: 300_000 };
/** How long the runner waits for an agent to exit after its result: shorter than the default, the same rule. */
const GRACE_SEC = 10;
/** The longest wait for the runner to end an agent that returned its result. */
const DEADLINE_MS = 90_000;
const WINDOWS = process.platform === 'win32';

/** How long the runner took to end the silent agent; the busy agent works longer than that. */
let endedAfterMs = GRACE_SEC * 1000;

/** The fake `claude`. It reads its plan file, then plays it once it has its prompt. */
const FAKE_AGENT = `
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const plan = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const send = (line) => process.stdout.write(JSON.stringify(line) + '\\n');
const result = (summary) => send({
  type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, permission_denials: [],
  structured_output: { commit: '', summary, unmet: [], blocker: '', permission: '' },
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const pid = (p) => appendFileSync(plan.pids, p + '\\n');
process.stdin.resume();
process.stdin.on('end', async () => {
  pid(process.pid);
  if (plan.mode === 'fail') process.exit(1);
  if (plan.mode === 'exit') { result('done'); return; }
  if (plan.mode === 'busy') {
    result('intermediate');
    const until = Date.now() + plan.busyMs;
    while (Date.now() < until) {
      await pause(500);
      send({ type: 'assistant', message: { id: 'm' + Date.now(), content: [{ type: 'text', text: 'working' }] } });
    }
    writeFileSync(plan.finished, 'yes');
    result('final');
    return;
  }
  // A child with a child of its own, as a tool call leaves them.
  const idle = 'setInterval(() => {}, 1000)';
  const parent = "const c = require('node:child_process').spawn(process.execPath, ['-e', '" + idle + "'], { stdio: 'ignore' });" +
    "require('node:fs').appendFileSync(process.argv[1], c.pid + '\\\\n');" + idle;
  pid(spawn(process.execPath, ['-e', parent, plan.pids], { stdio: 'ignore', windowsHide: true }).pid);
  if (plan.bash) {
    // The PATH of a runner started by the Web UI on Windows has no Git usr/bin: name it, or tail is not found.
    const script = 'PATH=/usr/bin:$PATH; tail -f "' + plan.watched + '" | grep --line-buffered ' + plan.marker;
    const shell = spawn(plan.bash, ['-c', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    pid(shell.pid);
    // The line grep passes on shows that tail and grep run; a loaded machine starts them late.
    await new Promise((resolve) => shell.stdout.once('data', resolve).once('end', resolve));
  }
  // With a shell, the result waits until the test has seen it: the runner ends the tree soon after.
  if (plan.bash) while (!existsSync(plan.go)) await pause(100);
  else await pause(2500);
  writeFileSync(plan.returned, String(Date.now()));
  result('done');
  setInterval(() => {}, 1000);
});
`;

/** The bash of Git: the one on the PATH of Windows may be that of WSL. */
function findBash() {
  if (!WINDOWS) {
    return 'bash';
  }
  const exec = REAL.execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
  const bash = path.resolve(exec, '..', '..', '..', 'usr', 'bin', 'bash.exe');
  return existsSync(bash) ? bash : null;
}

/** The shell, `tail` and `grep` processes whose command line holds `marker`. */
function shellsWith(marker) {
  if (WINDOWS) {
    const query = `Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'bash.exe','sh.exe','tail.exe','grep.exe' -and $_.CommandLine -like '*${marker}*' } | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`;
    const out = REAL.execFileSync('powershell', ['-NoProfile', '-Command', query], { encoding: 'utf8' });
    return out.split(/\r?\n/u).filter(Boolean);
  }
  const out = REAL.execFileSync('ps', ['-A', '-o', 'pid=,args='], { encoding: 'utf8' });
  return out.split('\n').filter((line) => line.includes(marker));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function kill(pid) {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It ended already.
  }
}

/** Poll until `check` is true or `ms` passed; gives the last answer. */
async function until(check, ms) {
  const end = Date.now() + ms;
  for await (const _ of loopWhile(() => !check() && Date.now() < end)) {
    await sleep(100);
  }
  return check();
}

/** A repository with a runner whose `claude` is the fake agent, playing `plan`. */
function setup(t, plan) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'swarm-agent-end-')));
  const git = (...args) => REAL.execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'core.hooksPath=.git/no-hooks',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'start',
  );
  const file = (name) => path.join(root, name);
  const marker = path.basename(root);
  const files = {
    pids: file('pids.txt'),
    returned: file('returned.txt'),
    finished: file('finished.txt'),
    go: file('go.txt'),
    watched: file(`${marker}.out`).replaceAll('\\', '/'),
    marker,
  };
  writeFileSync(files.watched, `${marker}\n`);
  writeFileSync(file('agent.mjs'), FAKE_AGENT);
  const bin = file('claude-fake');
  writeFileSync(bin, '');
  const ctx = { root, files, runs: 0, abort: false };
  const pids = () =>
    existsSync(files.pids) ? readFileSync(files.pids, 'utf8').split('\n').filter(Boolean).map(Number) : [];
  childProcess.spawn = (cmd, args, opts) => {
    if (cmd !== bin) {
      return REAL.spawn(cmd, args, opts);
    }
    ctx.runs += 1;
    const planFile = file('plan.json');
    writeFileSync(planFile, JSON.stringify({ ...files, ...plan, ...(ctx.abort ? { mode: 'fail' } : {}) }));
    return REAL.spawn(process.execPath, [file('agent.mjs'), planFile], opts);
  };
  syncBuiltinESMExports();
  t.after(() => {
    childProcess.spawn = REAL.spawn;
    syncBuiltinESMExports();
    pids().forEach(kill);
    shellsWith(marker).forEach((line) => kill(Number.parseInt(line, 10)));
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  t.mock.method(console, 'log', () => null);
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: {} };
  const swarm = new Swarm(
    { ...cfg, swarm: { claudeBin: bin, autoPause: false, agentTimeoutMin: 4, resultGraceSec: GRACE_SEC } },
    `t${N}`,
    'main',
  );
  const log = () => (existsSync(swarm.logPath) ? readFileSync(swarm.logPath, 'utf8') : '');
  /** Run the coder. A run still open after the deadline is killed, so the test fails and does not hang. */
  const run = async (deadline = DEADLINE_MS) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      ctx.abort = true;
      pids().forEach(kill);
    }, deadline);
    try {
      const tier = { model: 'sonnet', effort: 'medium' };
      const out = await swarm.agent({ role: 'swarm-coder', n: N, cwd: root, tier, prompt: 'go', schema: {} });
      assert.ok(!late, `the agent run did not end within ${deadline} ms`);
      return out;
    } catch (error) {
      assert.ok(!late, `the runner did not end the agent within ${deadline} ms of its start`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };
  return Object.assign(ctx, { swarm, run, log, pids });
}

/** A log line that says the runner ended processes of the coder of the ticket. */
const ENDED_LINE = new RegExp(`#${N}\\b.*\\b(end(ed|ing)|kill(ed|ing)|stopp?(ed|ing)|terminat)`, 'iu');

void test(
  'an agent that returns its result and stays silent is ended with its tree, as a success',
  OPTIONS,
  async (t) => {
    const ctx = setup(t, { mode: 'hang' });
    const out = await ctx.run();
    endedAfterMs = Date.now() - Number(readFileSync(ctx.files.returned, 'utf8'));
    assert.equal(out.summary, 'done');
    assert.equal(ctx.runs, 1, 'the run is no failed attempt');
    assert.doesNotMatch(ctx.log(), /attempt \d failed/u);
    const pids = ctx.pids();
    assert.equal(pids.length, 3, 'the agent, its child and its grandchild');
    await until(() => !pids.some(alive), 20_000);
    assert.deepEqual(pids.filter(alive), [], 'processes of the agent still alive');
    assert.match(ctx.log(), ENDED_LINE, 'the log says that processes were ended');
  },
);

const bash = findBash();

void test('no tail, grep or shell process of the agent survives it', { ...OPTIONS, skip: !bash }, async (t) => {
  const ctx = setup(t, { mode: 'hang', bash });
  const running = ctx.run(DEADLINE_MS * 2);
  running.catch(() => null);
  let before = [];
  const hasTail = () => {
    before = shellsWith(ctx.files.marker);
    return before.some((line) => line.includes('tail'));
  };
  assert.ok(await until(hasTail, 60_000), `the fake agent runs no tail: ${before.join('; ')}`);
  writeFileSync(ctx.files.go, 'yes');
  await running;
  await until(() => shellsWith(ctx.files.marker).length === 0, 20_000);
  assert.deepEqual(shellsWith(ctx.files.marker), []);
});

void test('an agent that keeps working after an intermediate result is not cut off', OPTIONS, async (t) => {
  const busyMs = Math.max(endedAfterMs * 1.5, endedAfterMs + 5000);
  const ctx = setup(t, { mode: 'busy', busyMs });
  const out = await ctx.run(busyMs + DEADLINE_MS);
  assert.ok(existsSync(ctx.files.finished), 'the agent was ended while it worked');
  assert.equal(out.summary, 'final');
  assert.equal(ctx.runs, 1);
});

void test('an agent that exits by itself after its result gets no line about ended processes', OPTIONS, async (t) => {
  const ctx = setup(t, { mode: 'exit' });
  assert.equal((await ctx.run()).summary, 'done');
  assert.doesNotMatch(ctx.log(), ENDED_LINE);
});

void test('the Web UI shows an agent while the runner still waits for it to exit', OPTIONS, async (t) => {
  const ctx = setup(t, { mode: 'hang' });
  const T = ctx.swarm.t(N);
  T.phase = 'running';
  ctx.swarm.setStep(N, 'code');
  const beat = { pid: process.pid, t: new Date().toISOString(), cmd: 'run' };
  writeFileSync(path.join(ctx.root, '.claude', 'swarm', `t${N}.alive`), JSON.stringify(beat));
  const coders = () =>
    snapshot(ctx.root, new Date(), { key: `t${N}` }).run.agents.filter((a) => a.ticket === N && a.role === 'coder');
  const running = ctx.run();
  running.catch(() => null);
  const stream = path.join(ctx.root, '.claude', 'swarm', `t${N}`, `${N}-coder.jsonl`);
  const hasResult = () => existsSync(stream) && readFileSync(stream, 'utf8').includes('"type":"result"');
  assert.ok(await until(() => existsSync(stream), 60_000), 'the agent did not start');
  assert.equal(coders().length, 1, 'the Web UI shows the agent before its result');
  assert.ok(await until(hasResult, 60_000), 'the stream has no result');
  await sleep(300);
  const shown = coders();
  assert.ok(alive(ctx.pids()[0]), 'the agent process is still alive at the time of the reading');
  assert.equal(shown.length, 1, 'the Web UI shows no agent while the runner waits for it');
  await running;
  assert.deepEqual(coders(), [], 'an ended agent is shown no more');
});
