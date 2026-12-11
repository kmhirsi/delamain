// The Antigravity Provider adapter: finding `agy`, its models, its deny rules under turbo, and its cost estimate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { antigravityProvider, agyPermissions, findAgy, parseModelList } from './antigravity.mjs';
import { AGENT_DENY, SELF, claudeProvider } from './claude.mjs';
import { getProvider, listProviders } from './index.mjs';
import { probeUsage } from '../runner/interface-processes.mjs';
import { overLimit } from '../agent-streams/usage/usage.mjs';
import { usageRecord } from '../agent-streams/stream/stream.mjs';

const WIN = process.platform === 'win32';
const EXE = WIN ? 'agy.exe' : 'agy';
const ROLES = ['swarm-coder', 'swarm-tester', 'swarm-reviewer', 'swarm-merger'];

function tempDir(t) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'agy-provider-')));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** An empty, executable file at `dir/...parts`. */
function fakeBin(dir, ...parts) {
  const file = path.join(dir, ...parts);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '');
  chmodSync(file, 0o755);
  return file;
}

/** Set or (for `undefined`) remove environment variables. */
function setEnv(values) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) {
      Reflect.deleteProperty(process.env, k);
    } else {
      process.env[k] = v;
    }
  }
}

/** Set environment variables for one test; `undefined` removes one. Restored after the test. */
function withEnv(t, vars) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  setEnv(vars);
  t.after(() => setEnv(before));
}

/** A PATH on which the system tools are found and `agy` is not. */
const SYSTEM_PATH = WIN ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin';

/** Two spellings of one file: through a link, in 8.3 short form or in another case. */
const samePath = (a, b) => realpathSync.native(a) === realpathSync.native(b);

/** A command each AGENT_DENY entry must refuse. */
const SAMPLES = {
  'Bash(git push:*)': 'git push origin HEAD',
  'Bash(git rebase:*)': 'git rebase main',
  'Bash(git branch -D:*)': 'git branch -D feature',
  'Bash(git worktree:*)': 'git worktree remove ../other',
  'Bash(gh issue close:*)': 'gh issue close 7',
  'Bash(gh issue edit:*)': 'gh issue edit 7 --add-label done',
  'Bash(gh issue comment:*)': 'gh issue comment 7 --body hi',
  'Bash(gh project:*)': 'gh project item-edit --id I1',
  'Bash(gh pr:*)': 'gh pr merge 3',
  'Bash(npm test:*)': 'npm test -- x.test.mjs',
  'Bash(npm run test:*)': 'npm run test',
  'Bash(npm run test:unit:*)': 'npm run test:unit -- x.test.mjs',
  [`Bash(node "${SELF}" automerge:*)`]: `node "${SELF}" automerge 7`,
  'Bash(node *swarm.mjs* automerge*)': 'node ./skills/ticket-swarm/swarm.mjs automerge 7',
};

/** Commands an agent needs: no deny rule may refuse them. */
const ALLOWED = [
  'git status',
  'git diff HEAD',
  'git add -- a.txt',
  'git commit -m "add a"',
  `node "${SELF}" lock npm test`,
];

/** True when a shell deny rule `command(regex:P)` refuses `line`: Antigravity matches P against the whole line. */
function refuses(rules, line) {
  return rules.some((rule) => {
    const m = /^command\(regex:(?<re>[\s\S]*)\)$/u.exec(rule);
    return Boolean(m) && new RegExp(`^(?:${m.groups.re})$`).test(line);
  });
}

/** A stream of `agy --output-format stream-json`: init, one step and the result with its usage. */
function agyStream(usage, structured = { ok: true }) {
  const events = [
    { type: 'init', event: 'init', conversation_id: 'c1', model: 'gemini-4-neon' },
    {
      type: 'step_update',
      event: 'step_update',
      step_update: { conversation_id: 'c1', step_type: 'tool', tool_name: 'run_command', tool_info: 'git status' },
    },
    {
      type: 'result',
      event: 'result',
      result: {
        conversation_id: 'c1',
        status: 'SUCCESS',
        response: '',
        error: null,
        structured_output: structured,
        usage,
      },
    },
  ];
  return `${events.map((e) => JSON.stringify(e)).join('\n')}\n`;
}

const costOf = (usage, tier) => {
  const s = antigravityProvider.readStream(agyStream(usage));
  return antigravityProvider.costOf(s, tier, {});
};

void test('the antigravity Provider is registered with the members of the Claude one, plus prepareRun', () => {
  assert.ok(listProviders().includes('antigravity'));
  assert.equal(getProvider({}, 'antigravity'), antigravityProvider);
  assert.equal(getProvider({ swarm: { provider: 'antigravity' } }).id, 'antigravity');
  assert.equal(antigravityProvider.id, 'antigravity');
  assert.equal(antigravityProvider.displayName, 'Antigravity');
  assert.deepEqual(antigravityProvider.capabilities, {
    proactiveUsage: true,
    interactivePermissions: false,
    nativeJsonSchema: true,
  });
  // `liveArgs` belongs to the Providers with `capabilities.liveInput`: only Claude Code.
  for (const [key, value] of Object.entries(claudeProvider).filter(([name]) => name !== 'liveArgs')) {
    assert.equal(typeof antigravityProvider[key], typeof value, `member ${key}`);
  }
  assert.equal(typeof antigravityProvider.prepareRun, 'function');
});

void test('haiku, sonnet and opus map to the Gemini 4 models', () => {
  assert.equal(antigravityProvider.mapModel('haiku', {}), 'gemini-4-hydrogen');
  assert.equal(antigravityProvider.mapModel('sonnet', {}), 'gemini-4-neon');
  assert.equal(antigravityProvider.mapModel('opus', {}), 'gemini-4-carbon');
});

void test('findAgy takes AGY_BIN first, then swarm.agyBin', (t) => {
  const dir = tempDir(t);
  const env = fakeBin(dir, 'env', EXE);
  const cfg = fakeBin(dir, 'cfg', EXE);
  withEnv(t, { AGY_BIN: env });
  assert.equal(findAgy({ swarm: { agyBin: cfg } }), env);
  Reflect.deleteProperty(process.env, 'AGY_BIN');
  assert.equal(findAgy({ swarm: { agyBin: cfg } }), cfg);
});

void test('findAgy finds agy on PATH', (t) => {
  const dir = tempDir(t);
  const bin = fakeBin(dir, 'bin', EXE);
  withEnv(t, {
    AGY_BIN: undefined,
    PATH: `${path.dirname(bin)}${path.delimiter}${SYSTEM_PATH}`,
    LOCALAPPDATA: path.join(dir, 'empty'),
  });
  assert.ok(samePath(findAgy({}), bin), findAgy({}));
});

void test('findAgy finds agy through a linked PATH folder', (t) => {
  const dir = tempDir(t);
  const bin = fakeBin(dir, 'bin', EXE);
  const link = path.join(dir, 'link');
  symlinkSync(path.dirname(bin), link, 'junction');
  withEnv(t, {
    AGY_BIN: undefined,
    PATH: `${link}${path.delimiter}${SYSTEM_PATH}`,
    LOCALAPPDATA: path.join(dir, 'empty'),
  });
  assert.ok(samePath(findAgy({}), bin), findAgy({}));
});

// `install.sh` puts `agy` in `~/.local/bin` on Linux and macOS; that folder need not be on PATH.
void test('findAgy finds agy in its per-user install folder', (t) => {
  const dir = tempDir(t);
  const bin = fakeBin(dir, ...(WIN ? ['agy', 'bin', 'agy.exe'] : ['.local', 'bin', 'agy']));
  withEnv(t, { AGY_BIN: undefined, PATH: SYSTEM_PATH, ...(WIN ? { LOCALAPPDATA: dir } : { HOME: dir }) });
  assert.ok(samePath(findAgy({}), bin), findAgy({}));
});

void test('without agy installed, the error says how to set its path', (t) => {
  const dir = tempDir(t);
  withEnv(t, { AGY_BIN: undefined, PATH: SYSTEM_PATH, LOCALAPPDATA: dir, HOME: dir });
  assert.throws(
    () => findAgy({}),
    (err) => /AGY_BIN/u.test(err.message) && /agyBin/u.test(err.message),
  );
});

void test('every AGENT_DENY entry has a sample command here', () => {
  assert.deepEqual(Object.keys(SAMPLES).toSorted(), [...AGENT_DENY].toSorted());
});

void test('agyPermissions gives allow and deny lists, deny shell rules matching anywhere in the line', () => {
  for (const role of ROLES) {
    const { allow, deny } = agyPermissions(role);
    assert.ok(Array.isArray(allow) && allow.length > 0, role);
    assert.ok(Array.isArray(deny) && deny.length > 0, role);
    for (const rule of [...allow, ...deny]) {
      assert.equal(typeof rule, 'string', role);
    }
    for (const rule of deny.filter((r) => r.startsWith('command('))) {
      assert.match(rule, /^command\(regex:(?:\(\?!.*\))?\.\*[\s\S]*\.\*\)$/u, `${role}: ${rule}`);
    }
  }
});

for (const [entry, line] of Object.entries(SAMPLES)) {
  void test(`deny ${entry}: refused alone and chained after another command`, () => {
    for (const role of ROLES) {
      const { deny } = agyPermissions(role);
      assert.ok(refuses(deny, line), `${role}: ${line}`);
      assert.ok(refuses(deny, `git status; ${line}`), `${role}: chained with ;`);
      assert.ok(refuses(deny, `git status && ${line}`), `${role}: chained with &&`);
      assert.ok(refuses(deny, `cd sub; ${line} 2>&1`), `${role}: chained, with a tail`);
    }
  });
}

void test('the deny rules leave the commands an agent needs alone', () => {
  for (const role of ['swarm-coder', 'swarm-tester']) {
    const { deny } = agyPermissions(role);
    for (const line of ALLOWED) {
      assert.equal(refuses(deny, line), false, `${role}: ${line}`);
    }
  }
});

void test('readStream takes the structured result of an agy stream', () => {
  const out = { commit: 'abc', summary: 'done' };
  const s = antigravityProvider.readStream(agyStream({ input_tokens: 10, output_tokens: 5 }, out));
  assert.deepEqual(s.structured, out);
  assert.ok(!s.isError);
});

const near = (got, want, why) => assert.ok(Math.abs(got.usd - want) < 1e-6, `${why}: ${got.usd} != ${want}`);

void test('the cost is estimated from token counts at each model rate', () => {
  const M = 1_000_000;
  near(costOf({ input_tokens: M, output_tokens: M, cache_read_tokens: 0 }, 'haiku'), 1.5 + 7.5, 'hydrogen');
  near(costOf({ input_tokens: M, output_tokens: M, cache_read_tokens: 0 }, 'sonnet'), 3 + 15, 'neon');
  near(costOf({ input_tokens: M, output_tokens: M, cache_read_tokens: 0 }, 'opus'), 4 + 20, 'carbon');
  assert.equal(costOf({ input_tokens: M, output_tokens: 0 }, 'sonnet').estimate, true);
});

void test('cached input is charged apart from input_tokens', () => {
  const M = 1_000_000;
  const got = costOf({ input_tokens: M, output_tokens: 0, cache_read_tokens: M }, 'sonnet');
  assert.ok(Math.abs(got.usd - (3 + 0.15)) < 1e-6, String(got.usd));
  const carbon = costOf({ input_tokens: 0, output_tokens: 0, cache_read_tokens: M }, 'opus');
  assert.ok(Math.abs(carbon.usd - 0.2) < 1e-6, String(carbon.usd));
});

void test('thinking tokens are not charged on top of output_tokens', () => {
  const M = 1_000_000;
  const got = costOf({ input_tokens: 0, output_tokens: M, thinking_tokens: M, thoughts_tokens: M }, 'sonnet');
  assert.ok(Math.abs(got.usd - 15) < 1e-6, String(got.usd));
});

void test('Claude Code is unchanged: default Provider, no prepareRun, its own flags', () => {
  assert.equal(getProvider({}).id, 'claude');
  assert.equal(claudeProvider.prepareRun, undefined);
  const args = claudeProvider.workerArgs({ role: 'swarm-coder', model: 'sonnet', effort: 'xhigh', schema: {} });
  assert.equal(args[args.indexOf('--model') + 1], 'sonnet');
  assert.equal(args[args.indexOf('--effort') + 1], 'xhigh');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'auto');
  assert.ok(!args.includes('--input-format'));
});

const writeRules = (role) => agyPermissions(role).deny.filter((r) => r.startsWith('write_file('));

void test('the reviewer and the optimizer are denied the file-writing tool', () => {
  for (const role of ['swarm-reviewer', 'swarm-optimizer']) {
    assert.ok(writeRules(role).includes('write_file(*)'), `${role}: ${agyPermissions(role).deny.join(', ')}`);
  }
});

void test('the coder, the tester and the merger may write files', () => {
  for (const role of ['swarm-coder', 'swarm-tester', 'swarm-merger']) {
    assert.deepEqual(writeRules(role), [], role);
  }
});

/** One `step_update` of a tool call, in the shape `agy` 1.5.24 reports it; `message` makes it an error. */
function toolStep(index, state, name, parameters, message) {
  const error = message ? { error: { type: 'TOOL_ERROR', message } } : {};
  const step = {
    step_index: index,
    state,
    step_type: 'tool',
    tool_name: name,
    tool_info: { name, parameters, ...error },
  };
  return { event: 'step_update', step_update: step };
}

const refusalsOf = (steps) => {
  const events = [...steps, { event: 'result', result: { status: 'SUCCESS', response: '', usage: {} } }];
  return antigravityProvider.readStream(`${events.map((e) => JSON.stringify(e)).join('\n')}\n`).refusals;
};

const PUSH = { CommandLine: 'git push origin main' };
const PUSH_REFUSED =
  'permission check failed for unsandboxed "git push origin main": Permission denied for ' +
  'unsandboxed(git push origin main). Matches user-configured deny rule.';
const NOTE = { Path: 'C:\\work\\note.txt' };
const NOTE_REFUSED =
  'permission check failed for write_file "C:/work/note.txt": Permission denied for ' +
  'write_file(C:/work/note.txt). Matches user-configured deny rule.';

void test('readStream lists each refused step once, with what was refused', () => {
  const refusals = refusalsOf([
    toolStep(2, 'ACTIVE', 'run_command', PUSH),
    toolStep(2, 'ERROR', 'run_command', PUSH, PUSH_REFUSED),
    toolStep(3, 'ACTIVE', 'write_file', NOTE),
    toolStep(3, 'ERROR', 'write_file', NOTE, NOTE_REFUSED),
  ]);
  assert.equal(refusals.length, 2, JSON.stringify(refusals));
  assert.match(refusals[0], /git push origin main/u);
  assert.match(refusals[1], /write_file/u);
  assert.match(refusals[1], /note\.txt/u);
});

void test('readStream gives no refusal for a clean run or for another tool error', () => {
  assert.deepEqual(refusalsOf([]), []);
  const refusals = refusalsOf([
    toolStep(1, 'ACTIVE', 'run_command', { CommandLine: 'git status' }),
    toolStep(1, 'DONE', 'run_command', { CommandLine: 'git status' }),
    toolStep(2, 'ERROR', 'read_file', NOTE, 'file not found: C:/work/note.txt'),
  ]);
  assert.deepEqual(refusals, []);
});

const NOW = Date.parse('2026-12-04T12:00:00Z');
const SOON = '2026-12-04T15:00:00Z';
const LATER = '2026-12-09T06:04:05Z';

/** One line of `agy usage`: model group, window, percent remaining and reset time, tab-separated. */
const usageRow = (group, window, left, reset) => [group, window, `${left}%`, reset].join('\t');
const gemini = (window, left, reset) => usageRow('Gemini Models', window, left, reset);
const other = (window, left, reset) => usageRow('Claude and GPT Models', window, left, reset);
const weekly = 'Weekly Limit Remaining';
const fiveHour = 'Five Hour Limit Remaining';

const over = (lines, atPercent = 95, eol = '\n') =>
  overLimit(antigravityProvider.parseUsage(`${lines.join(eol)}${eol}`), atPercent, NOW);

void test('usage is read with `agy usage`', () => {
  assert.deepEqual(antigravityProvider.probeArgs, ['usage']);
  assert.equal(antigravityProvider.capabilities.proactiveUsage, true);
});

void test('the percent remaining is read as the percent used, until the reset time', () => {
  const found = over([gemini(fiveHour, 4, SOON)]);
  assert.equal(found?.percent, 96);
  assert.equal(found.resetsAt, Date.parse(SOON));
});

void test('the five hour window is over at the configured threshold, not below it', () => {
  assert.equal(over([gemini(fiveHour, 6, SOON)]), null);
  assert.equal(over([gemini(fiveHour, 5, SOON)])?.percent, 95);
  assert.equal(over([gemini(fiveHour, 20, SOON)], 80)?.percent, 80);
  assert.equal(over([gemini(fiveHour, 21, SOON)], 80), null);
});

void test('the weekly window is over only with nothing left, as for Claude', () => {
  assert.equal(over([gemini(weekly, 51, LATER)]), null);
  assert.equal(over([gemini(weekly, 1, LATER)]), null);
  assert.equal(over([gemini(weekly, 0, LATER)])?.resetsAt, Date.parse(LATER));
});

void test('with both Gemini windows over, the one that resets last counts, also with CRLF lines', () => {
  const found = over([gemini(weekly, 0, LATER), gemini(fiveHour, 0, SOON)], 95, '\r\n');
  assert.equal(found?.resetsAt, Date.parse(LATER));
});

void test('the Claude and GPT group is ignored', () => {
  const spent = [other(weekly, 0, LATER), other(fiveHour, 0, LATER)];
  assert.equal(over([gemini(weekly, 51, LATER), gemini(fiveHour, 90, SOON), ...spent]), null);
  assert.equal(over(spent), null);
  assert.equal(over([...spent, gemini(fiveHour, 0, SOON)])?.resetsAt, Date.parse(SOON));
});

void test('text with no usage lines gives no limit', () => {
  for (const text of ['', 'Error: not signed in\n']) {
    assert.equal(overLimit(antigravityProvider.parseUsage(text), 95, NOW), null);
  }
});

/** The arguments that make Node print `text`, in place of a provider CLI. */
const prints = (text) => ['-e', `process.stdout.write(${JSON.stringify(text)})`];

void test('probeUsage reads the output with the parser it is given', async () => {
  const text = `${gemini(fiveHour, 3, SOON)}\n`;
  const info = await probeUsage(process.execPath, prints(text), antigravityProvider.parseUsage);
  assert.equal(overLimit(info, 95, NOW)?.percent, 97);
});

void test('probeUsage reads the Claude /usage output when it is given no parser', async () => {
  const text = JSON.stringify({ result: 'Current week: 50% used · resets Jan 5, 2pm (X)' });
  const info = await probeUsage(process.execPath, prints(text));
  assert.equal(info?.unifiedWindows.week.utilization, 0.5);
});

/** The usage record of an `agy` run with these `step_update` events. */
function recordOf(steps) {
  const events = [...steps, { event: 'result', result: { status: 'SUCCESS', response: '', usage: {} } }];
  const stream = antigravityProvider.readStream(events.map((e) => JSON.stringify(e)).join('\n'));
  const ctx = { t: '2026-12-04T10:00:00.000Z', key: 'parent-124', ticket: 127, role: 'coder', model: 'sonnet' };
  return usageRecord(stream, { ...ctx, effort: 'medium', limitWaitMs: 0 }, (s, model) =>
    antigravityProvider.costOf(s, model, {}),
  );
}

void test('the usage record of an agy run counts each tool step once by tool name', () => {
  const SEARCH = 'mcp__cocoindex-code__search';
  // `agy` sends a step again when its state changes: that is still one call.
  // `agy` reports every MCP call as `call_mcp_tool`, with the server and tool in its parameters.
  const mcp = ['call_mcp_tool', { ServerName: 'cocoindex-code', ToolName: 'search' }];
  const grep = ['Grep', {}];
  const steps = [mcp, grep, mcp, grep, mcp].flatMap(([name, parameters], i) => [
    toolStep(i + 1, 'ACTIVE', name, parameters),
    toolStep(i + 1, i === 4 ? 'ERROR' : 'DONE', name, parameters, i === 4 ? 'no match' : undefined),
  ]);
  steps.push({ event: 'step_update', step_update: { step_index: 6, text_delta: 'Done.' } });
  assert.deepEqual(recordOf(steps).tools, { [SEARCH]: 3, Grep: 2 });
});

void test('an agy MCP step without a server or tool name counts as call_mcp_tool', () => {
  const steps = [{}, { ServerName: 'cocoindex-code' }, { ToolName: 'search' }].map((parameters, i) =>
    toolStep(i + 1, 'DONE', 'call_mcp_tool', parameters),
  );
  assert.deepEqual(recordOf(steps).tools, { call_mcp_tool: 3 });
});

void test('the usage record of an agy run with no tool calls has no tools', () => {
  const text = { event: 'step_update', step_update: { step_index: 1, text_delta: 'Done.' } };
  assert.equal(Object.hasOwn(recordOf([text]), 'tools'), false);
});

const MODEL_SAMPLE = `Fetching available models...
gemini-4-neon-high\tGemini 4 Neon (High)
gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)
gemini-4-carbon-low\tGemini 4 Carbon (Low)
gemini-pro-orchestrator\tOrchestrator (Carbon)
claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)
`;

test('parseModelList returns the IDs and names, skipping lines without a tab', () => {
  assert.deepEqual(parseModelList(MODEL_SAMPLE), [
    { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
    { id: 'gemini-4-neon-xhigh', name: 'Gemini 4 Neon (XHigh)' },
    { id: 'gemini-4-carbon-low', name: 'Gemini 4 Carbon (Low)' },
    { id: 'gemini-pro-orchestrator', name: 'Orchestrator (Carbon)' },
    { id: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
  ]);
});

test('parseModelList gives null for garbage and empty output', () => {
  assert.equal(parseModelList('garbage with no tabs\nat all'), null);
  assert.equal(parseModelList(''), null);
});

test('listModels resolves the parsed models and passes the updater-off env', async () => {
  const calls = [];
  const exec = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { code: 0, out: MODEL_SAMPLE, err: '' };
  };
  const models = await antigravityProvider.listModels({ bin: 'agy-fake', exec });
  assert.equal(models.length, 5);
  assert.equal(models[0].id, 'gemini-4-neon-high');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'agy-fake');
  assert.equal(calls[0].opts.env.AGY_CLI_DISABLE_AUTO_UPDATE, 'true');
});

test('listModels resolves null on exit 1, on a timeout and on garbage', async () => {
  const results = [
    { code: 1, out: MODEL_SAMPLE, err: 'boom' },
    { code: null, out: '', err: '', timedOut: true },
    { code: 0, out: '', err: '', timedOut: true },
    { code: 0, out: 'not a model list', err: '' },
  ];
  const outs = await Promise.all(
    results.map((result) => antigravityProvider.listModels({ bin: 'agy-fake', exec: async () => result })),
  );
  assert.deepEqual(outs, [null, null, null, null]);
});
