// POST /agents/assist of the Web UI server: one read-only Claude turn per message, with a fake Claude that plays
// recorded streams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { answerLine, checkPropose, SERVER, TOOL } from '../../mcp/agent-mcp.mjs';
import { DEFAULT_PIPELINE } from '../../runner/pipeline/pipeline.mjs';
import { assist, assistMessage, assistRoute, proposalErrors, SETTINGS, settingsErrors } from './webui-assist.mjs';

const NOW = new Date('2026-11-20T12:00:00.000Z');
const SESSION = '0b7c2c1e-5a51-4c58-9d0a-1f2e3d4c5b6a';
const AGENTS = ['swarm-coder', 'swarm-tester', 'swarm-merger', 'swarm-reviewer'];

const fileText = (name, description = 'Ticket-swarm worker. Does its part.') =>
  `---\nname: ${name}\ndescription: ${description}\nmodel: haiku\n---\n\n# ${name}\n\nYou do your part.\n`;

/** A repo with the agent definitions, a board config, usage records and, with `pipeline`, a pipeline file. */
function repo(t, pipeline) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-assist-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  for (const name of AGENTS) {
    writeFileSync(path.join(root, '.claude', 'agents', `${name}.md`), fileText(name));
  }
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r', swarm: {} }));
  const run = { t: '2026-11-19T12:00:00.000Z', role: 'coder', model: 'haiku', costUsd: 0.5, durationMs: 120_000 };
  writeFileSync(
    path.join(root, '.claude', 'swarm', 'usage.jsonl'),
    `${JSON.stringify({ ...run, compactions: 2 })}\n${JSON.stringify({ ...run, compactions: 0 })}\n`,
  );
  if (pipeline) {
    writeFileSync(path.join(root, 'docs', 'agents', 'pipeline.json'), JSON.stringify(pipeline));
  }
  return root;
}

/** Every file under `dir` with its size, to see that a turn wrote nothing. */
const filesIn = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => path.join(e.parentPath, e.name))
    .toSorted();

/** The stream of a turn: the calls of the `propose` tool with `inputs`, then the result line. */
function stream(inputs, { reply = 'Done.', cost = 0.12, session = SESSION, error = false } = {}) {
  const calls = inputs.map((input, i) => ({
    type: 'assistant',
    session_id: session,
    message: { id: `m${i}`, content: [{ type: 'tool_use', name: `mcp__${SERVER}__${TOOL}`, input }] },
  }));
  const result = { type: 'result', session_id: session, is_error: error, result: reply, total_cost_usd: cost };
  return [...calls, result].map((line) => JSON.stringify(line)).join('\n');
}

/** A `spawn` that starts no process. Each turn plays the next recorded stream and records its call. */
function fakeClaude(streams) {
  const calls = [];
  const queue = [...streams];
  const spawn = (command, argv, options = {}) => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => true;
    const call = { command, argv, options, stdin: '' };
    child.stdin.on('data', (chunk) => {
      call.stdin += String(chunk);
    });
    calls.push(call);
    const output = queue.shift() ?? '';
    setImmediate(() => {
      child.stdout.end(output);
      child.stderr.end();
      setImmediate(() => child.emit('close', 0, null));
    });
    return child;
  };
  return { calls, spawn };
}

const AGENT = { kind: 'agent', name: 'swarm-docs', text: fileText('swarm-docs'), settings: { budgetUsd: 2 } };
const UNIT = {
  kind: 'unit',
  name: 'light',
  unit: { about: 'One worker, no gates.', remove: ['tester'], drop: ['gates'] },
};

test('the propose tool checks the shape of a proposal', () => {
  assert.equal(checkPropose(AGENT).isError, false);
  assert.equal(checkPropose(UNIT).isError, false);
  assert.equal(checkPropose({ kind: 'agent', name: 'swarm-x' }).isError, true);
  assert.equal(checkPropose({ kind: 'agent', name: 'swarm-x', text: 'x', settings: [] }).isError, true);
  assert.equal(checkPropose({ kind: 'unit', name: 'x' }).isError, true);
  assert.equal(checkPropose({ kind: 'plan', name: 'x' }).isError, true);
  assert.equal(checkPropose({ kind: 'unit', unit: {} }).isError, true);
  const listed = answerLine(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
  assert.deepEqual(
    listed.result.tools.map((tool) => tool.name),
    [TOOL],
  );
  const called = answerLine(
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { arguments: UNIT } }),
  );
  assert.equal(called.result.isError, false);
});

test('the first turn gives a new agent with its settings, the session and the cost; nothing is written', async (t) => {
  const root = repo(t);
  const before = filesIn(root);
  const claude = fakeClaude([stream([AGENT], { reply: 'A docs worker with a cap of $2.' })]);

  const done = await assist({ root, spawn: claude.spawn, now: NOW }, { kind: 'agent', message: 'A docs worker.' });

  assert.deepEqual(done, {
    id: SESSION,
    reply: 'A docs worker with a cap of $2.',
    proposal: AGENT,
    errors: [],
    cost: 0.12,
  });
  assert.deepEqual(filesIn(root), before);
});

test('the turn is a read-only Claude turn with only the propose tool of its own MCP server', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([AGENT])]);

  await assist({ root, spawn: claude.spawn, now: NOW }, { kind: 'agent', message: 'A docs worker.' });

  const [{ argv, options }] = claude.calls;
  assert.equal(options.cwd, root);
  assert.ok(argv.includes('-p'));
  assert.ok(!argv.includes('--resume'));
  assert.ok(argv.includes(`mcp__${SERVER}__${TOOL}`));
  const denied = new Set(argv.slice(argv.indexOf('--disallowedTools') + 1));
  assert.ok(['Edit', 'Write'].every((name) => denied.has(name)));
  assert.ok(argv.includes('--strict-mcp-config'));
  const { mcpServers } = JSON.parse(argv[argv.indexOf('--mcp-config') + 1]);
  assert.deepEqual(Object.keys(mcpServers), [SERVER]);
  assert.match(mcpServers[SERVER].args[0], /[/\\]mcp[/\\]agent-mcp\.mjs$/u);
});

test('the first message has the pipeline, the agents with their numbers, the settings keys and the rules', (t) => {
  const root = repo(t);
  const text = assistMessage({ root, kind: 'agent', message: 'A docs worker.', first: true, now: NOW });

  assert.match(text, /TASK: Make a new agent definition/u);
  assert.match(text, /"kind": "work"/u);
  assert.match(text, /- swarm-coder \(own worktree\): Ticket-swarm worker\. Does its part\. \[last 30 days: 2 runs, /u);
  assert.match(text, /mean 2\.0 min, mean \$0\.50, 1\.0 compactions per run\]/u);
  assert.match(text, /- swarm-tester .*\[last 30 days: no run\]/u);
  for (const key of Object.keys(SETTINGS)) {
    assert.ok(text.includes(`- ${key}: `), key);
  }
  assert.match(text, /RULES OF AN AGENT DEFINITION FILE/u);
  assert.match(text, /RULES OF A UNIT/u);
  assert.match(text, /MESSAGE OF THE OWNER:\nA docs worker\.$/u);
  assert.doesNotMatch(text, /2014/u);
});

test('a target agent goes in whole, with its run settings', (t) => {
  const pipeline = { ...structuredClone(DEFAULT_PIPELINE), agents: { 'swarm-coder': { timeoutMin: 30 } } };
  const root = repo(t, pipeline);
  const text = assistMessage({
    root,
    kind: 'agent',
    target: 'swarm-coder',
    message: 'Shorter.',
    first: true,
    now: NOW,
  });

  assert.match(text, /TASK: Change the agent definition swarm-coder/u);
  assert.ok(text.includes(`THE FILE .claude/agents/swarm-coder.md NOW:\n${fileText('swarm-coder')}`));
  assert.match(text, /THE RUN SETTINGS OF swarm-coder NOW:\n\{\n {2}"timeoutMin": 30\n\}/u);
});

test('a target unit goes in as its object', (t) => {
  const root = repo(t, { ...structuredClone(DEFAULT_PIPELINE), profiles: { light: UNIT.unit } });
  const text = assistMessage({
    root,
    kind: 'unit',
    target: 'light',
    message: 'Keep the gates.',
    first: true,
    now: NOW,
  });

  assert.match(text, /TASK: Change the unit light/u);
  assert.match(text, /THE UNIT light NOW:\n\{\n {2}"about": "One worker, no gates\."/u);
});

test('a later turn resumes the session and sends the draft and the message only', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([AGENT]), stream([], { reply: 'Which files does it own?', cost: 0.03 })]);
  const context = { root, spawn: claude.spawn, now: NOW };
  const first = await assist(context, { kind: 'agent', message: 'A docs worker.' });
  const draft = { ...AGENT, settings: { budgetUsd: 1 } };

  const second = await assist(context, { id: first.id, kind: 'agent', message: 'Make it cheaper.', draft });

  assert.deepEqual(second, { id: SESSION, reply: 'Which files does it own?', proposal: null, errors: [], cost: 0.03 });
  const [one, two] = claude.calls;
  assert.match(one.stdin, /^You help the owner/u);
  assert.equal(two.argv[two.argv.indexOf('--resume') + 1], SESSION);
  assert.match(two.stdin, /^THE DRAFT/u);
  assert.match(two.stdin, /"budgetUsd": 1/u);
  assert.match(two.stdin, /MESSAGE OF THE OWNER:\nMake it cheaper\.$/u);
  assert.doesNotMatch(two.stdin, /RULES OF A UNIT/u);
});

test('the last proposal of a turn counts', async (t) => {
  const root = repo(t);
  const better = { ...AGENT, settings: {} };
  const claude = fakeClaude([stream([AGENT, { kind: 'agent', name: 'swarm-docs', text: AGENT.text }])]);
  const done = await assist({ root, spawn: claude.spawn, now: NOW }, { kind: 'agent', message: 'A docs worker.' });
  assert.deepEqual(done.proposal, better);
});

test('a wrong agent proposal comes back with its errors', async (t) => {
  const root = repo(t);
  const wrong = {
    kind: 'agent',
    name: 'swarm-docs',
    text: fileText('swarm-other'),
    settings: { budgetUsd: 0, colour: 'red', atCap: 'never' },
  };
  const claude = fakeClaude([stream([wrong])]);

  const done = await assist({ root, spawn: claude.spawn, now: NOW }, { kind: 'agent', message: 'A docs worker.' });

  assert.deepEqual(done.proposal, wrong);
  const all = done.errors.join('\n');
  assert.match(all, /name in the frontmatter must be "swarm-docs"/u);
  assert.match(all, /settings\.budgetUsd: must be a number above 0/u);
  assert.match(all, /^settings\.colour: /mu);
  assert.match(all, /^settings\.atCap: /mu);
});

/** The number of errors of the run settings `settings` of the agent `name`. */
const one = (settings, name = 'swarm-coder') => settingsErrors(name, settings).length;

test('the checks of the run settings', () => {
  const good = {
    provider: 'antigravity',
    autocompact: 200_000,
    budgetUsd: 3,
    tokenCap: 500_000,
    timeoutMin: 20,
    attempts: 2,
    atCap: 'climb',
    afterKeep: 'stop',
    permissionMode: 'acceptEdits',
    tools: ['Read'],
    allow: ['Bash(npm test:*)'],
    deny: ['WebFetch'],
    mcp: ['cocoindex-code'],
    staticPrompt: true,
  };
  assert.deepEqual(Object.keys(good).toSorted(), Object.keys(SETTINGS).toSorted());
  assert.deepEqual(settingsErrors('swarm-coder', good), []);
  assert.deepEqual(settingsErrors('swarm-coder', {}), []);
  assert.deepEqual(settingsErrors('swarm-coder', { autocompact: 'auto' }), []);
  assert.equal(one({ model: 'opus' }), 1);
  assert.equal(one({ autocompact: 5000 }), 1);
  assert.equal(one({ attempts: 6 }), 1);
  assert.equal(one({ tools: 'Read' }), 1);
  assert.equal(one({ atCap: 'optimizer' }), 0);
  assert.equal(one({ atCap: 'optimizer' }, 'swarm-optimizer'), 1);
  assert.equal(one({ atCap: 'optimizer' }, 'swarm-merger'), 1);
  assert.equal(one([]), 1);
});

test('a new agent with the name of one that exists, and a changed agent with another name, are errors', (t) => {
  const root = repo(t);
  const taken = { ...AGENT, name: 'swarm-coder', text: fileText('swarm-coder') };
  assert.match(proposalErrors(root, taken).join('\n'), /swarm-coder exists already/u);
  assert.deepEqual(proposalErrors(root, taken, { target: 'swarm-coder' }), []);
  assert.match(proposalErrors(root, AGENT, { target: 'swarm-coder' }).join('\n'), /must keep the name swarm-coder/u);
  assert.match(proposalErrors(root, AGENT, { kind: 'unit' }).join('\n'), /The proposal is an agent\./u);
});

test('a unit is checked in a copy of the pipeline', async (t) => {
  const root = repo(t);
  const before = filesIn(root);
  const claude = fakeClaude([stream([UNIT])]);

  const done = await assist({ root, spawn: claude.spawn, now: NOW }, { kind: 'unit', message: 'A light unit.' });

  assert.deepEqual(done.proposal, UNIT);
  assert.deepEqual(done.errors, []);
  assert.deepEqual(filesIn(root), before);
});

test('a wrong unit comes back with the errors of the pipeline check, and only its own', (t) => {
  // The file has an error of its own: a stage agent with no definition.
  const pipeline = structuredClone(DEFAULT_PIPELINE);
  pipeline.stages.find((s) => s.kind === 'review').agents[0].agent = 'swarm-gone';
  const root = repo(t, pipeline);
  const unit = { about: 'Wrong.', remove: ['painter'], drop: ['build'] };

  const errors = proposalErrors(root, { kind: 'unit', name: 'wrong', unit });

  assert.ok(errors.length >= 2);
  assert.ok(
    errors.every((line) => line.startsWith('profiles.wrong')),
    errors.join('\n'),
  );
  assert.match(errors.join('\n'), /painter/u);
});

test('a unit with an agent that has no definition, a bad name or a taken name is an error', (t) => {
  const root = repo(t, { ...structuredClone(DEFAULT_PIPELINE), profiles: { light: UNIT.unit } });
  const added = {
    add: [
      {
        after: 'review',
        stage: { id: 'ui', kind: 'review', agents: [{ role: 'ui', agent: 'swarm-ui' }], fail: 'hard' },
      },
    ],
  };
  assert.match(proposalErrors(root, { kind: 'unit', name: 'ui', unit: added }).join('\n'), /swarm-ui\.md/u);
  assert.match(proposalErrors(root, { kind: 'unit', name: 'Bad Name', unit: {} }).join('\n'), /name of a unit/u);
  assert.match(proposalErrors(root, UNIT).join('\n'), /A unit light exists already/u);
  assert.deepEqual(proposalErrors(root, UNIT, { target: 'light' }), []);
});

test('a wrong request is refused before a turn starts', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([]);
  const status = async (body) => {
    try {
      await assist({ root, spawn: claude.spawn, now: NOW }, body);
      return 200;
    } catch (error) {
      return error.status;
    }
  };

  assert.equal(await status({ kind: 'plan', message: 'x' }), 400);
  assert.equal(await status({ kind: 'agent' }), 400);
  assert.equal(await status({ kind: 'agent', message: '  ' }), 400);
  assert.equal(await status({ kind: 'agent', message: 'x', id: '../x' }), 400);
  assert.equal(await status({ kind: 'agent', message: 'x', draft: 'text' }), 400);
  assert.equal(await status({ kind: 'agent', message: 'x', target: 'swarm-none' }), 404);
  assert.equal(await status({ kind: 'unit', message: 'x', target: 'none' }), 404);
  assert.equal(claude.calls.length, 0);
});

test('a failed turn is a 502 with what Claude said', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([], { reply: 'Credit balance is too low', error: true }), '']);
  const context = { root, spawn: claude.spawn, now: NOW };

  await assert.rejects(assist(context, { kind: 'agent', message: 'x' }), (error) => {
    assert.equal(error.status, 502);
    assert.match(error.message, /Credit balance is too low/u);
    return true;
  });
  await assert.rejects(assist(context, { kind: 'agent', message: 'x' }), { status: 502 });
});

/** A server with only the route. */
async function serve(t, root, spawn) {
  const route = assistRoute({ root, spawn });
  const server = createServer((req, res) => void route(req, res));
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}

async function post(url, body, origin = url) {
  const response = await fetch(`${url}/agents/assist`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10e3),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

test('POST /agents/assist answers { id, reply, proposal, errors, cost }', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([stream([UNIT], { reply: 'A light unit.' })]);
  const url = await serve(t, root, claude.spawn);

  const done = await post(url, { kind: 'unit', message: 'A light unit.' });

  assert.equal(done.status, 200);
  assert.deepEqual(done.json, { id: SESSION, reply: 'A light unit.', proposal: UNIT, errors: [], cost: 0.12 });
});

test('POST /agents/assist refuses another origin and a wrong request', async (t) => {
  const root = repo(t);
  const claude = fakeClaude([]);
  const url = await serve(t, root, claude.spawn);

  assert.equal((await post(url, { kind: 'unit', message: 'x' }, 'http://evil.example')).status, 403);
  const bad = await post(url, { kind: 'unit' });
  assert.equal(bad.status, 400);
  assert.equal(typeof bad.json.error, 'string');
  assert.equal(claude.calls.length, 0);
});
