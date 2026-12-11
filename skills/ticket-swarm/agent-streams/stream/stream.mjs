// Reads the stream-json output of an agent run, also while the run still writes it.
// The rate-limit data comes in stream events of type `rate_limit_event`, in their `rate_limit_info`.

/**
 * @typedef {{ name: string, target: string }} ToolCall
 * @typedef {{ status: string, utilization: number | null, resetsAt: string | null }} RateLimit
 */

/** Every JSON line of a stream. Other lines, and a cut-off last line, are left out. */
export function streamEvents(text) {
  const events = [];
  for (const line of String(text).split(/\r?\n/u)) {
    if (!line.startsWith('{')) {
      continue;
    }
    try {
      events.push(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return events;
}

/** The last `tool_use` block of an assistant message, as its name and a short target; null when it has none. */
function toolCall(event) {
  const content = event.message?.content;
  const block = Array.isArray(content) ? content.findLast((c) => c.type === 'tool_use') : null;
  if (!block) {
    return null;
  }
  return { name: block.name, target: targetOf(block.input) };
}

/** Add the `tool_use` blocks of an assistant event to `tools`, by name; a subagent's calls are left out. */
function countTools(tools, event) {
  const content = event.message?.content;
  if (event.isSidechain || event.parent_tool_use_id || !Array.isArray(content)) {
    return;
  }
  for (const block of content) {
    if (block.type === 'tool_use') {
      tools.set(block.name, (tools.get(block.name) ?? 0) + 1);
    }
  }
}

/** The file, command or pattern of a tool input, on one line. */
function targetOf(input) {
  const target = input?.file_path ?? input?.command ?? input?.pattern ?? '';
  return String(target)
    .replaceAll(/\s*\n\s*/gu, ' ')
    .slice(0, 100);
}

/** A `rate_limit_info` in short. The stream gives the reset time in seconds; this gives it as ISO text. */
function rateLimitOf(info) {
  const at = info.resetsAt;
  return {
    status: String(info.status ?? ''),
    utilization: info.utilization ?? null,
    resetsAt: typeof at === 'number' ? new Date(at * 1000).toISOString() : (at ?? null),
  };
}

/** The token counts of a result line; 0 for each count it does not carry. */
function tokens(usage) {
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_input_tokens ?? 0,
    cacheWrite: usage?.cache_creation_input_tokens ?? 0,
  };
}

/** The fields of the final result line, with empty values while the stream has none. */
function resultFields(result) {
  return {
    result,
    structured: result?.structured_output ?? null,
    isError: Boolean(result?.is_error),
    resultText: String(result?.result ?? ''),
    costUsd: result?.total_cost_usd ?? 0,
    usage: tokens(result?.usage),
    durationMs: result?.duration_ms ?? null,
    denials: result?.permission_denials ?? [],
  };
}

/** Price in US dollars per million tokens, by model family: input, output, cache read, cache write. */
const PRICE = {
  opus: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  haiku: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
};

/**
 * The cost of an agent run in US dollars. The stream's final cost when it has one; otherwise an estimate
 * from the token counts of its assistant turns, at the price of `model`.
 * @param {ReturnType<typeof readStream>} stream
 * @param {string} model
 * @returns {{ usd: number, estimate: boolean }}
 */
export function costOf(stream, model) {
  if (typeof stream.result?.total_cost_usd === 'number') {
    return { usd: stream.result.total_cost_usd, estimate: false };
  }
  const price = PRICE[/opus|haiku/u.exec(model)?.[0] ?? 'sonnet'];
  const t = stream.turn;
  const usd =
    (t.input * price.input +
      t.output * price.output +
      t.cacheRead * price.cacheRead +
      t.cacheWrite * price.cacheWrite) /
    1e6;
  return { usd, estimate: true };
}

const SEARCH_TOOL = /^mcp__.*cocoindex/iu;

/**
 * The code search, Grep and Glob calls in the `tools` counts of a usage record. A search tool is any
 * `mcp__*cocoindex*` name.
 * @param {Record<string, number>} [tools]
 */
export function searchCalls(tools = {}) {
  const search = Object.entries(tools).reduce((n, [name, calls]) => n + (SEARCH_TOOL.test(name) ? calls : 0), 0);
  return { search, grep: tools.Grep ?? 0, glob: tools.Glob ?? 0 };
}

/**
 * One line of `usage.jsonl`: what an agent run used.
 * @param {ReturnType<typeof readStream>} stream
 * @param {{ t: string, key: string, ticket: number, role: string, model: string, effort: string, limitWaitMs: number }} ctx
 */
export function usageRecord(stream, { t, key, ticket, role, model, effort, limitWaitMs }, costFn = costOf) {
  const { usd, estimate } = costFn(stream, model);
  const { usage, durationMs, rateLimit, compactions, tools = {} } = stream;
  return {
    t,
    key,
    ticket,
    role,
    model,
    effort,
    costUsd: usd,
    costEstimate: estimate,
    usage,
    durationMs,
    limitWaitMs,
    rateLimit,
    compactions,
    ...(Object.keys(tools).length > 0 ? { tools } : {}),
  };
}

/** The content of a runner's `<key>.alive` file. */
export function heartbeat(pid, now, cmd) {
  return { pid, t: now.toISOString(), cmd };
}

/**
 * What a stream says so far: its result, the last tool call, the tool calls counted by name (`tools`),
 * the last rate-limit data, the number of context compactions, and the token counts of its assistant turns (`turn`, each message counted once).
 */
export function readStream(text) {
  let result = null;
  /** @type {ToolCall | null} */
  let lastTool = null;
  /** @type {RateLimit | null} */
  let rateLimit = null;
  let compactions = 0;
  /** @type {Map<string, number>} */
  const tools = new Map();
  /** @type {Map<string, object>} */
  const turns = new Map();
  for (const event of streamEvents(text)) {
    if (event.type === 'result') {
      result = event;
    } else if (event.type === 'assistant') {
      lastTool = toolCall(event) ?? lastTool;
      countTools(tools, event);
      if (event.message?.usage) {
        turns.set(event.message.id ?? `#${turns.size}`, event.message.usage);
      }
    } else if (event.type === 'rate_limit_event' && event.rate_limit_info) {
      rateLimit = rateLimitOf(event.rate_limit_info);
    } else if (event.type === 'system' && event.subtype === 'compact_boundary') {
      compactions++;
    }
  }
  const turn = tokens(null);
  for (const u of turns.values()) {
    const t = tokens(u);
    turn.input += t.input;
    turn.output += t.output;
    turn.cacheRead += t.cacheRead;
    turn.cacheWrite += t.cacheWrite;
  }
  return { ...resultFields(result), lastTool, tools: Object.fromEntries(tools), rateLimit, compactions, turn };
}

/** @typedef {{ t: string | null, kind: 'user' | 'assistant' | 'tool' | 'result', text: string, tool?: { name: string, input: unknown } }} Message */

/** Keeps a long tool output from filling the page. */
const MESSAGE_MAX = 4000;
const ENDS = new Set(['end_turn', 'stop_sequence', 'max_tokens']);
/** Text that Claude Code puts in a user line by itself: no one wrote it. */
const INJECTED = /^<(?:local-command-\w+|task-notification|system-reminder|agent-message)\b/u;

export const clip = (text) => (text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}…` : text);

/** The input of a tool call, with its long strings cut. */
const clipInput = (input) =>
  Object.fromEntries(Object.entries(input ?? {}).map(([k, v]) => [k, typeof v === 'string' ? clip(v) : v]));

/** The text of a content: a string, or the text blocks of a list. */
function textOf(content) {
  if (typeof content === 'string') {
    return content;
  }
  return Array.isArray(content)
    ? content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n')
    : '';
}

/** What the owner wrote; a slash command as its name and arguments; '' for text that Claude Code added. */
function promptText(content) {
  const text = textOf(content).trim();
  const command = /<command-name>(?<name>[^<]*)<\/command-name>/u.exec(text)?.groups.name;
  if (command) {
    const args = /<command-args>(?<args>[\s\S]*?)<\/command-args>/u.exec(text)?.groups.args ?? '';
    return `${command} ${args}`.trim();
  }
  return INJECTED.test(text) ? '' : text;
}

/** The messages of a user line: the tool results it carries, and what the owner wrote. */
function userMessages(content) {
  const blocks = Array.isArray(content) ? content : [];
  const results = blocks
    .filter((c) => c.type === 'tool_result')
    .map((c) => ({ kind: 'result', text: textOf(c.content) }));
  const text = promptText(content);
  return text ? [...results, { kind: 'user', text }] : results;
}

function assistantMessages(content) {
  if (typeof content === 'string') {
    return [{ kind: 'assistant', text: content }];
  }
  return (content ?? []).flatMap((c) => {
    if (c.type === 'text' && c.text.trim()) {
      return [{ kind: 'assistant', text: c.text }];
    }
    return c.type === 'tool_use'
      ? [{ kind: 'tool', text: targetOf(c.input), tool: { name: c.name, input: clipInput(c.input) } }]
      : [];
  });
}

/** The messages of one line, and whether a turn runs after it (`undefined`: the line does not say). */
function readLine(event) {
  const content = event.message?.content;
  switch (event.type) {
    case 'user': {
      const interrupted = textOf(content).startsWith('[Request interrupted');
      return { messages: userMessages(content), busy: !interrupted };
    }
    case 'assistant': {
      return { messages: assistantMessages(content), busy: !ENDS.has(event.message?.stop_reason) };
    }
    case 'result': {
      return { messages: [{ kind: 'result', text: String(event.result ?? event.subtype ?? '') }], busy: false };
    }
    case 'system': {
      const ended = event.subtype === 'turn_duration' || event.subtype === 'stop_hook_summary';
      const busy = event.subtype === 'init' || (ended ? false : undefined);
      return { messages: [], busy };
    }
    default: {
      return { messages: [] };
    }
  }
}

/**
 * The chat of a stream of `claude -p` or of an interactive session transcript. Lines of subagents and lines
 * that Claude Code adds for itself are left out, and so is a cut-off last line.
 * @param {string} text
 * @returns {{ sessionId: string | null, busy: boolean, messages: Message[] }}
 */
export function readTranscript(text) {
  let sessionId = null;
  let busy = false;
  const messages = [];
  /** Texts of user lines the host wrote itself: the replay of the same text (`--replay-user-messages`) is its echo. */
  const written = [];
  for (const event of streamEvents(text)) {
    sessionId = event.session_id ?? event.sessionId ?? sessionId;
    if (event.isSidechain || event.isMeta || event.isCompactSummary || event.parent_tool_use_id) {
      continue;
    }
    const line = readLine(event);
    busy = line.busy ?? busy;
    const t = event.timestamp ?? null;
    for (const m of line.messages) {
      if (event.type === 'user' && m.kind === 'user') {
        const echo = event.isReplay ? written.indexOf(m.text) : -1;
        if (echo !== -1) {
          written.splice(echo, 1);
          continue;
        }
        if (!event.isReplay) {
          written.push(m.text);
        }
      }
      messages.push({ t, ...m, text: clip(m.text) });
    }
  }
  return { sessionId, busy, messages };
}

/**
 * Whether the turn of a live process runs: 'busy' after a user line, an assistant line or a partial (`stream_event`)
 * until a `result`; 'idle' before any line and after a `result`. Status, task, control and subagent lines say nothing.
 * @param {string | Array<string | object>} lines The stream text, or its lines (text or parsed).
 * @returns {'busy' | 'idle'}
 */
export function turnState(lines) {
  const events =
    typeof lines === 'string'
      ? streamEvents(lines)
      : streamEvents(lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n'));
  let state = 'idle';
  for (const event of events) {
    if (event.isSidechain || event.isMeta || event.parent_tool_use_id) {
      continue;
    }
    if (event.type === 'result') {
      state = 'idle';
    } else if (['user', 'assistant', 'stream_event'].includes(event.type)) {
      state = 'busy';
    }
  }
  return state;
}
