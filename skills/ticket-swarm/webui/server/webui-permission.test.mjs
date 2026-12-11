// The permission mode of the Web UI orchestrator, and "Always allow" that persists (#43).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, promises, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { answerJob } from './webui-answer.mjs';
import { orchArgv, orchestrators, resumeArgv } from '../orchestrators/webui-orch.mjs';
import { openDecisions, permissionRule, writeAnswer } from '../../runner/pause/decisions.mjs';
import { loopWhile } from '../../runner/loop/loop-while.mjs';

const ASK = path.join(import.meta.dirname, '../..', 'mcp', 'ask-mcp.mjs');
const SWARM = path.join(import.meta.dirname, '../..', 'swarm.mjs');
const SESSION = '0a1b2c3d-1111-4222-8333-444455556666';
const SLOW = { timeout: 60e3 };

/** Every value of `flag`, as `flag value` or `flag=value`. */
function valuesOf(argv, flag) {
  return argv.flatMap((a, i) => {
    if (a === flag) {
      return [argv[i + 1]];
    }
    return a.startsWith(`${flag}=`) ? [a.slice(flag.length + 1)] : [];
  });
}

function noBypass(argv) {
  assert.deepEqual(
    valuesOf(argv, '--permission-mode').filter((mode) => mode === 'bypassPermissions'),
    [],
  );
  assert.ok(!argv.includes('bypassPermissions'), argv.join(' '));
  assert.ok(!argv.some((a) => /^--(?:allow-)?dangerously/u.test(a)), argv.join(' '));
}

const turnsOf = (cfg) => [
  ['start', orchArgv(43, 'opus', cfg)],
  ['resume', resumeArgv(SESSION, 'go on', cfg)],
];

for (const [name, cfg, mode] of [
  ['no config', undefined, 'auto'],
  ['permissionMode auto', { swarm: { permissionMode: 'auto' } }, 'auto'],
  ['permissionMode acceptEdits', { swarm: { permissionMode: 'acceptEdits' } }, 'acceptEdits'],
]) {
  void test(`start and resume pass the permission mode: ${name}`, () => {
    for (const [turn, argv] of turnsOf(cfg)) {
      assert.deepEqual(valuesOf(argv, '--permission-mode'), [mode], `${turn}: ${argv.join(' ')}`);
      noBypass(argv);
    }
  });
}

void test('a configured bypassPermissions never reaches the orchestrator', () => {
  const cfg = { swarm: { permissionMode: 'bypassPermissions' } };
  let turns = [];
  try {
    turns = turnsOf(cfg);
  } catch (error) {
    // Refusing the config is as good as replacing the mode.
    assert.match(error.message, /bypassPermissions|permission/iu);
  }
  for (const [, argv] of turns) {
    noBypass(argv);
  }
});

/** The prompt servers of each repository: they end before its folder goes. */
const servers = new Map();

/** A repository with a board config. `t` removes it. */
function repo(t, swarm = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-perm-'));
  t.after(async () => {
    for await (const end of servers.get(root) ?? []) {
      await end();
    }
    await promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  execFileSync('git', ['init', '-q'], { cwd: root });
  const claudeBin = path.join(root, 'claude');
  writeFileSync(claudeBin, '');
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(
    path.join(root, 'docs', 'agents', 'board.json'),
    JSON.stringify({ repo: 'o/r', swarm: { claudeBin, ...swarm } }, null, 2),
  );
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  return { root, dir };
}

/** The arguments of a start and of a resume of the orchestrator of `root`, with a faked process spawn. */
function launch(t, root) {
  const saved = process.env.CLAUDE_BIN;
  delete process.env.CLAUDE_BIN;
  t.after(() => {
    if (saved !== undefined) {
      process.env.CLAUDE_BIN = saved;
    }
  });
  const turns = [];
  const fake = (command, argv, options) => {
    const exits = [];
    const [, out] = options.stdio;
    writeSync(out, `${JSON.stringify({ type: 'system', subtype: 'init', session_id: SESSION })}\n`);
    turns.push({ argv, end: () => exits.map((run) => run(0)) });
    return { pid: process.pid, on: (event, run) => event === 'exit' && exits.push(run) };
  };
  const orch = orchestrators({ root, home: root, spawn: fake, kill: () => {}, changed: () => {} });
  orch.act({ action: 'start', parent: 43, model: 'opus' });
  turns[0].end();
  orch.act({ action: 'send', parent: 43, text: 'go on' });
  turns[1].end();
  return turns.map((turn) => turn.argv);
}

void test('the orchestrator of a repo uses the swarm.permissionMode of its board config', (t) => {
  const { root } = repo(t, { permissionMode: 'acceptEdits' });
  const argvs = launch(t, root);
  assert.equal(argvs.length, 2);
  for (const argv of argvs) {
    assert.deepEqual(valuesOf(argv, '--permission-mode'), ['acceptEdits'], argv.join(' '));
  }
});

/** The permission prompt server of `root`, as Claude Code runs it. */
function promptServer(root) {
  const env = { ...process.env };
  delete env.SWARM_ASK_KEY;
  const child = spawn(process.execPath, [ASK], { cwd: root, env, stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => {
    child.on('close', resolve);
  });
  const end = async () => {
    child.kill();
    await closed;
  };
  servers.set(root, [...(servers.get(root) ?? []), end]);
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  let count = 0;
  /** The decision `{ behavior }` for one tool call. */
  return async (tool, input) => {
    const id = ++count;
    const answer = new Promise((resolve) => {
      waiting.set(id, resolve);
    });
    const params = { name: 'approve', arguments: { tool_name: tool, input } };
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params })}\n`);
    const { result } = await answer;
    return JSON.parse(result.content[0].text);
  };
}

const openPermission = (dir) => openDecisions(dir, [], new Date()).find((d) => d.source === 'permission');

async function decisionOf(dir) {
  const end = Date.now() + 15e3;
  for await (const _ of loopWhile()) {
    const found = openPermission(dir);
    if (found) {
      return found;
    }
    assert.ok(Date.now() < end, 'the permission decision did not appear within 15 s');
    await sleep(50);
  }
}

/** The allow rules that the arguments of one turn grant to Claude Code. */
function granted(argv, root) {
  const settings = valuesOf(argv, '--settings').flatMap((value) => {
    const file = path.resolve(root, value);
    const text = value.trim().startsWith('{') || !existsSync(file) ? value : readFileSync(file, 'utf8');
    return JSON.parse(text).permissions?.allow ?? [];
  });
  const flagged = ['--allowedTools', '--allowed-tools'].flatMap((flag) => {
    const at = argv.indexOf(flag);
    if (at === -1) {
      return valuesOf(argv, flag).flatMap((v) => v.split(','));
    }
    const rest = argv.slice(at + 1);
    const stop = rest.findIndex((a) => a.startsWith('-'));
    return rest.slice(0, stop === -1 ? rest.length : stop).flatMap((v) => [v].concat(v.split(',')));
  });
  return [...settings, ...flagged];
}

/** True when the prompt tool allows the call by itself; false when it asks the owner (then the call is denied). */
async function allowsUnasked(ask, dir, tool, input) {
  const state = { reply: null };
  const pending = (async () => {
    state.reply = await ask(tool, input);
  })();
  const end = Date.now() + 15e3;
  for await (const _ of loopWhile(() => !state.reply)) {
    const asked = openPermission(dir);
    if (asked) {
      writeAnswer(dir, asked.id, 'Deny');
      await pending;
      return false;
    }
    assert.ok(Date.now() < end, 'the prompt tool did not reply within 15 s');
    await sleep(50);
  }
  return state.reply.behavior === 'allow';
}

for (const [tool, command] of [
  ['Bash', 'npm run seed'],
  ['PowerShell', 'Get-ChildItem -Name'],
]) {
  void test(`"Always allow" on a ${tool} prompt lets the next identical command pass`, SLOW, async (t) => {
    const { root, dir } = repo(t);
    const ask = promptServer(root);
    const input = { command };
    const first = ask(tool, input);
    const decision = await decisionOf(dir);
    assert.ok(
      decision.options.some((o) => o.label === 'Always allow'),
      'Always allow is not offered',
    );

    // The button of the Web UI: the commands of the answer run, then the answer is written.
    const job = answerJob(root, { key: decision.key, args: { id: decision.id, label: 'Always allow' } });
    for (const argv of job.runs) {
      execFileSync(process.execPath, [SWARM, ...argv], { cwd: root, stdio: 'pipe' });
    }
    job.done();
    const answered = await first;
    assert.equal(answered.behavior, 'allow');

    const rule = `${tool}(${command})`;
    const argvs = launch(t, root);
    const inArgv = argvs.every((argv) => granted(argv, root).includes(rule));
    assert.ok(
      inArgv || (await allowsUnasked(ask, dir, tool, input)),
      `${rule} is neither granted to the next start and resume nor allowed by the prompt tool`,
    );
  });
}

for (const [name, tool, input] of [
  ['a Bash command with a wildcard', 'Bash', { command: 'rm build/*' }],
  ['a PowerShell command of two lines', 'PowerShell', { command: 'Get-Date\nGet-Location' }],
  ['a PowerShell call with no command', 'PowerShell', {}],
]) {
  void test(`"Always allow" is not offered for ${name}`, SLOW, async (t) => {
    const { root, dir } = repo(t);
    const ask = promptServer(root);
    const reply = ask(tool, input);
    const decision = await decisionOf(dir);
    assert.deepEqual(
      decision.options.map((o) => o.label),
      ['Allow once', 'Deny'],
    );
    writeAnswer(dir, decision.id, 'Deny');
    const answered = await reply;
    assert.equal(answered.behavior, 'deny');
  });
}

void test('the rule matcher recognises a PowerShell rule', () => {
  assert.equal(permissionRule('PowerShell(Get-ChildItem -Name)'), 'PowerShell(Get-ChildItem -Name)');
});
