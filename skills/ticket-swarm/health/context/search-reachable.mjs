// "Search reachable by agents", one per Provider: a cheap agent run with the repo's MCP config must call the
// cocoindex search tool and get a hit. It runs once for each new HEAD of main, and on demand. The verdict is cached
// by Provider, HEAD and MCP config hash.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getProvider } from '../../providers/index.mjs';
import { streamEvents } from '../../agent-streams/stream/stream.mjs';
import { cheapRun } from './probe.mjs';
import { providerSet } from '../runtime/runtime.mjs';
import { cocoindexServers } from './search.mjs';
import { configOf, mainBranch, result, tryExec } from '../registry/shared.mjs';

const HEAD = { id: 'search-reachable', group: 'search', blocking: false };
const TITLE = 'Search reachable by agents';
/** The end of the output of a run with no result that the detail holds. */
const TAIL = 400;
const SCHEMA = {
  type: 'object',
  properties: { status: { type: 'string', enum: ['pass', 'fail'] }, detail: { type: 'string' } },
  required: ['status', 'detail'],
};

const promptOf = (tools) =>
  [
    `Call the code search tool ${tools.join(' or ')} (an MCP tool) exactly once, with the query "main entry point".`,
    'Use no other tool to search.',
    'Answer with status "pass" and name one hit in detail when the call returns a result.',
    'Answer with status "fail" and the exact error in detail when the tool is not available, the call errors, or it',
    'returns no hit.',
  ].join(' ');

/** The text of the content of a Claude `tool_result` block. */
const textOf = (content) =>
  Array.isArray(content) ? content.map((part) => part.text ?? '').join(' ') : String(content ?? '');

/** The error of a failed `agy` call of one of `tools` in the step event `event`; null for none. */
function stepError(event, tools) {
  const step = event.step_update && typeof event.step_update === 'object' ? event.step_update : event;
  const { ServerName: server, ToolName: tool } = step.tool_info?.parameters ?? {};
  if (step.state !== 'ERROR' || !tools.includes(`mcp__${server}__${tool}`)) {
    return null;
  }
  return String(step.tool_info.error?.message ?? 'the search call failed');
}

/** The error of the first failed call of one of `tools` in the stream `out`; null for none. */
function callError(out, tools) {
  const calls = new Set();
  for (const event of streamEvents(out)) {
    const failed = event.event === 'step_update' ? stepError(event, tools) : null;
    if (failed) {
      return failed;
    }
    const content = Array.isArray(event.message?.content) ? event.message.content : [];
    for (const block of content) {
      if (block.type === 'tool_use' && tools.includes(block.name)) {
        calls.add(block.id);
      } else if (block.type === 'tool_result' && block.is_error && calls.has(block.tool_use_id)) {
        return textOf(block.content) || 'the search call failed';
      }
    }
  }
  return null;
}

/** The verdict of a run: the stream proves the call, whatever the agent says. */
const judgeCalls =
  (tools) =>
  ({ run, stream, verdict }) => {
    const fail = (detail) => ({ ...verdict, status: 'fail', detail });
    if (run.timedOut) {
      return verdict;
    }
    const error = callError(run.out ?? '', tools);
    if (error) {
      return fail(error);
    }
    if (!stream.result) {
      return fail(`the run gave no result: ${`${run.out ?? ''}${run.err ?? ''}`.trim().slice(-TAIL)}`);
    }
    if (stream.isError) {
      return fail(stream.resultText || 'the run failed');
    }
    if (!tools.some((name) => stream.tools?.[name])) {
      return fail(`tool not listed: no call of ${tools.join(' or ')} in the run. ${verdict.detail}`.trim());
    }
    return verdict;
  };

/** What a run of Provider `id` needs: its MCP config, the search tools and the hash of that config. */
function targetOf(root, id) {
  const adapter = getProvider(configOf(root), id);
  const name = adapter.mcpFile ?? '.mcp.json';
  const file = path.join(root, name);
  const servers = cocoindexServers(file);
  if (servers.length === 0) {
    return { adapter, skip: `no cocoindex server in ${name}` };
  }
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 12);
  return { adapter, file, tools: servers.map((server) => `mcp__${server}__search`), hash };
}

async function probe(root, { adapter, file, tools, hash }, { sha, fresh }) {
  const verdict = await cheapRun({
    root,
    provider: adapter,
    prompt: promptOf(tools),
    schema: SCHEMA,
    mcp: file,
    allow: tools,
    judge: judgeCalls(tools),
    fresh,
    kind: HEAD.id,
    id: adapter.id,
    hash: `${sha}-${hash}`,
  });
  return result(verdict.status === 'pass' ? 'pass' : 'fail', verdict.detail || 'the search call got a hit');
}

/**
 * The search checks over time. `tick` starts the run of each Provider whose HEAD or MCP config is new and returns
 * at once. `run` starts a fresh run of one Provider now. `checks` holds the last outcomes.
 */
export function searchReachable(root, exec) {
  /** @type {Map<string, { title: string, key?: string, running?: boolean, outcome: object }>} */
  const states = new Map();
  /** The Providers asked for on demand. */
  const asked = new Set();
  let sha = null;

  const head = () =>
    tryExec(exec, 'git', ['-C', root, 'rev-parse', '--verify', `refs/heads/${mainBranch(root, exec)}`]);

  const start = async (state, target, fresh) => {
    state.running = true;
    // The last outcome stays while the new run works.
    state.outcome = { ...state.outcome, detail: `running at ${sha.slice(0, 8)}` };
    try {
      state.outcome = await probe(root, target, { sha, fresh });
    } catch (error) {
      state.outcome = result('fail', error.message);
    }
    state.running = false;
  };

  const step = (id) => {
    const state = states.get(id) ?? { title: TITLE, outcome: result('skip', 'not run yet') };
    states.set(id, state);
    if (state.running) {
      return;
    }
    try {
      const target = targetOf(root, id);
      state.title = `${TITLE} (${target.adapter.displayName})`;
      sha ??= target.skip ? null : head();
      if (target.skip || !sha) {
        state.key = undefined;
        state.outcome = result('skip', target.skip ?? 'main has no HEAD');
        return;
      }
      const key = `${sha}-${target.hash}`;
      const fresh = asked.delete(id);
      if (fresh || key !== state.key) {
        state.key = key;
        void start(state, target, fresh);
      }
    } catch (error) {
      state.outcome = result('fail', error.message);
    }
  };

  const tick = () => {
    sha = null;
    const ids = providerSet(root);
    for (const id of states.keys()) {
      if (!ids.includes(id)) {
        states.delete(id);
      }
    }
    for (const id of ids) {
      step(id);
    }
  };

  const run = (id) => {
    if (states.has(id) && !states.get(id).running) {
      asked.add(id);
      tick();
    }
  };

  const checks = () =>
    Array.from(states, ([provider, { title, outcome }]) => ({ ...HEAD, title, provider, ...outcome }));

  return { tick, run, checks };
}
