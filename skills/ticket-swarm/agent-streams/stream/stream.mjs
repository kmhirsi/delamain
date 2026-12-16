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

function toolCall(event) {
  const content = event.message?.content;
  const block = Array.isArray(content) ? content.findLast((c) => c.type === 'tool_use') : null;
  if (!block) {
    return null;
  }
  return { name: block.name, target: targetOf(block.input) };
}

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

function targetOf(input) {
  const target = input?.file_path ?? input?.command ?? input?.pattern ?? '';
  return String(target)
    .replaceAll(/\s*\n\s*/gu, ' ')
    .slice(0, 100);
}

function rateLimitOf(info) {
  const at = info.resetsAt;
  return {
    status: String(info.status ?? ''),
    utilization: info.utilization ?? null,
    resetsAt: typeof at === 'number' ? new Date(at * 1000).toISOString() : (at ?? null),
  };
}

function tokens(usage) {
  return {
    input: usage?.input_tokens ?? 0,
    output: usage?.output_tokens ?? 0,
    cacheRead: usage?.cache_read_input_tokens ?? 0,
    cacheWrite: usage?.cache_creation_input_tokens ?? 0,
  };
}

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

const PRICE = {
  opus: { input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  haiku: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
};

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

export function searchCalls(tools = {}) {
  const search = Object.entries(tools).reduce((n, [name, calls]) => n + (SEARCH_TOOL.test(name) ? calls : 0), 0);
  return { search, grep: tools.Grep ?? 0, glob: tools.Glob ?? 0 };
}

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

export function heartbeat(pid, now, cmd) {
  return { pid, t: now.toISOString(), cmd };
}

export function readStream(text) {
  let result = null;
  let lastTool = null;
  let rateLimit = null;
  let compactions = 0;
  const tools = new Map();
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

const MESSAGE_MAX = 4000;
const ENDS = new Set(['end_turn', 'stop_sequence', 'max_tokens']);
const INJECTED = /^<(?:local-command-\w+|task-notification|system-reminder|agent-message)\b/u;

export const clip = (text) => (text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}…` : text);

const clipInput = (input) =>
  Object.fromEntries(Object.entries(input ?? {}).map(([k, v]) => [k, typeof v === 'string' ? clip(v) : v]));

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

function promptText(content) {
  const text = textOf(content).trim();
  const command = /<command-name>(?<name>[^<]*)<\/command-name>/u.exec(text)?.groups.name;
  if (command) {
    const args = /<command-args>(?<args>[\s\S]*?)<\/command-args>/u.exec(text)?.groups.args ?? '';
    return `${command} ${args}`.trim();
  }
  return INJECTED.test(text) ? '' : text;
}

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

export function readTranscript(text) {
  let sessionId = null;
  let busy = false;
  const messages = [];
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
