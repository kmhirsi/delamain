// Reads Gemini CLI `stream-json` JSONL output into the same normalized stream, transcript, and cost
// shapes used by Claude Code runs (`skills/ticket-swarm/runner/stream.mjs`).

/**
 * @typedef {{ name: string, target: string }} ToolCall
 * @typedef {{ status: string, utilization: number | null, resetsAt: string | null }} RateLimit
 * @typedef {{ input: number, output: number, cacheRead: number, cacheWrite: number }} TokenCounts
 * @typedef {{ t: string | null, kind: 'user' | 'assistant' | 'tool' | 'result', text: string, tool?: { name: string, input: unknown } }} Message
 */

const MESSAGE_MAX = 4000;
const ZERO_TOKENS = Object.freeze({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const RATE_LIMIT_RE = /429|RESOURCE_EXHAUSTED|quota|rate[\s_-]?limit|too many requests/iu;
const DENIAL_RE = /denied|rejected|disallowed|forbidden|policy|permission|not allowed/iu;

/** Price in US dollars per million tokens, by Gemini model family: input, output, cache read, cache write. */
export const GEMINI_PRICE = {
  // Gemini 4, standard paid tier (aistudio.google.com/docs/pricing, read 2026-12-03).
  hydrogen: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 },
  neon: { input: 3, output: 15, cacheRead: 0.15, cacheWrite: 0 },
  carbon: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  'flash-lite': { input: 0.1, output: 0.4, cacheRead: 0.025, cacheWrite: 0 },
  flash: { input: 0.3, output: 2.5, cacheRead: 0.075, cacheWrite: 0 },
  pro: { input: 1.25, output: 10, cacheRead: 0.3125, cacheWrite: 0 },
};

/** Resolve a Gemini model name to its pricing entry, or null if it is not a Gemini model. */
export function geminiPriceOf(model) {
  const name = String(model ?? '').toLowerCase();
  const element = /hydrogen|neon|carbon/u.exec(name)?.[0];
  if (element) {
    return GEMINI_PRICE[element];
  }
  if (/flash[-_]?lite/u.test(name)) {
    return GEMINI_PRICE['flash-lite'];
  }
  if (/\bpro\b|gemini[^a-z0-9]*[\d.]*[^a-z0-9]*pro/u.test(name)) {
    return GEMINI_PRICE.pro;
  }
  if (/flash|gemini/u.test(name)) {
    return GEMINI_PRICE.flash;
  }
  return null;
}

const hasTokens = (t) => Boolean(t && (t.input || t.output || t.cacheRead || t.cacheWrite));

/**
 * The cost of a Gemini CLI run in US dollars. Uses `result.total_cost_usd` when present; otherwise
 * estimates from `stream.usage` (falling back to `stream.turn`) at the price of `model`.
 * @param {ReturnType<typeof readGeminiStream>} stream
 * @param {string} model
 * @returns {{ usd: number, estimate: boolean }}
 */
export function geminiCostOf(stream, model) {
  if (typeof stream?.result?.total_cost_usd === 'number') {
    return { usd: stream.result.total_cost_usd, estimate: false };
  }
  const price = geminiPriceOf(model) ?? GEMINI_PRICE.flash;
  const t = hasTokens(stream?.usage) ? stream.usage : (stream?.turn ?? ZERO_TOKENS);
  const usd =
    ((t.input || 0) * price.input +
      (t.output || 0) * price.output +
      (t.cacheRead || 0) * price.cacheRead +
      (t.cacheWrite || 0) * price.cacheWrite) /
    1e6;
  return { usd, estimate: true };
}

/** Every JSON line of a stream. Other lines, and a cut-off last line, are left out. */
function parseEvents(text) {
  const events = [];
  for (const line of String(text ?? '').split(/\r?\n/u)) {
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

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isReportResult = (name) => typeof name === 'string' && name.endsWith('report_result');
const clip = (text) => (text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX)}…` : text);

/** The input of a tool call, with its long strings cut. */
const clipInput = (input) =>
  isPlainObject(input)
    ? Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? clip(v) : v]))
    : {};

/** The file, path, command, pattern, or query of a tool input, on one line. */
function targetOf(input) {
  const target = input?.file_path ?? input?.path ?? input?.command ?? input?.pattern ?? input?.query ?? '';
  return String(target)
    .replaceAll(/\s*\n\s*/gu, ' ')
    .slice(0, 100);
}

/** Extract text from a Gemini message content field (string or array of text parts). */
function textOf(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((c) => (typeof c === 'string' ? c : typeof c?.text === 'string' ? c.text : ''))
    .filter(Boolean)
    .join('\n');
}

/** Extract a human-readable message from an error string or object. */
function errorTextOf(err) {
  if (!err) {
    return '';
  }
  if (typeof err === 'string') {
    return err;
  }
  return String(err.message ?? err.error ?? '');
}

/** Extract text from a Gemini `tool_result` event. */
function toolResultText(event) {
  if (typeof event.output === 'string' && event.output.length > 0) {
    return event.output;
  }
  if (event.output != null && typeof event.output === 'object') {
    return JSON.stringify(event.output);
  }
  if (event.content != null) {
    const t = textOf(event.content);
    if (t.length > 0) {
      return t;
    }
  }
  if (event.error != null) {
    return errorTextOf(event.error);
  }
  return typeof event.output === 'string' ? event.output : '';
}

/** Normalize Gemini token usage / stats fields into `{ input, output, cacheRead, cacheWrite }`. */
function geminiTokens(src) {
  if (!isPlainObject(src)) {
    return { ...ZERO_TOKENS };
  }
  const input = src.input_tokens ?? src.prompt_tokens ?? src.promptTokenCount ?? src.input ?? 0;
  const output = src.output_tokens ?? src.candidates_tokens ?? src.candidatesTokenCount ?? src.output ?? 0;
  const cacheRead =
    src.cached ?? src.cached_tokens ?? src.cachedContentTokenCount ?? src.cache_read_input_tokens ?? src.cacheRead ?? 0;
  const cacheWrite = src.cache_creation_input_tokens ?? src.cache_write_tokens ?? src.cacheWrite ?? 0;
  return {
    input: Number(input) || 0,
    output: Number(output) || 0,
    cacheRead: Number(cacheRead) || 0,
    cacheWrite: Number(cacheWrite) || 0,
  };
}

/** Try to parse a plain JSON object from an object or JSON string. */
function parseStructuredPayload(value) {
  if (isPlainObject(value)) {
    return value;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith('{')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Extract the last valid fenced ```json ... ``` object from assistant text. */
function extractFencedJson(text) {
  if (!text) {
    return null;
  }
  const matches = [...text.matchAll(/```json\s*([\s\S]*?)```/giu)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const parsed = parseStructuredPayload(matches[i][1]);
    if (parsed) {
      return parsed;
    }
  }
  return null;
}

/** Parse a reset timestamp (epoch seconds or ISO string) into an ISO string or null. */
function parseResetsAt(at) {
  if (typeof at === 'number') {
    return new Date(at * 1000).toISOString();
  }
  return typeof at === 'string' && at ? at : null;
}

/** Detect whether an error event or result error indicates a 429 / quota / rate-limit failure. */
function isRateLimitError(event, errText) {
  return (
    event?.code === 429 ||
    event?.status === 429 ||
    event?.error?.code === 429 ||
    RATE_LIMIT_RE.test(errText) ||
    RATE_LIMIT_RE.test(String(event?.error?.type ?? ''))
  );
}

/** Detect whether a `tool_result` represents a permission/policy denial or rejection. */
function isDenialResult(event, errText) {
  const status = String(event?.status ?? '').toLowerCase();
  if (status === 'denied' || status === 'rejected') {
    return true;
  }
  if (status === 'error' || event?.is_error) {
    return DENIAL_RE.test(errText) || DENIAL_RE.test(String(event?.error?.type ?? ''));
  }
  return false;
}

/**
 * Parse Gemini CLI `stream-json` JSONL (including partial/in-progress streams with a cut-off last line)
 * into the same normalized shape returned by `readStream(text)` in `stream.mjs`.
 */
export function readGeminiStream(text) {
  let result = null;
  let structured = null;
  let structuredToolId = null;
  let fatalError = '';
  let currentAssistant = '';
  let lastAssistant = '';
  /** @type {ToolCall | null} */
  let lastTool = null;
  /** @type {RateLimit | null} */
  let rateLimit = null;
  let compactions = 0;
  const denials = [];
  /** @type {TokenCounts} */
  const turn = { ...ZERO_TOKENS };
  /** @type {Map<string, { name: string, input: unknown }>} */
  const toolCalls = new Map();
  const reportToolIds = new Set();

  for (const event of parseEvents(text)) {
    switch (event.type) {
      case 'message': {
        const role = event.role;
        const msgText = textOf(event.content);
        if (role === 'assistant' || role === 'model') {
          currentAssistant = event.delta ? currentAssistant + msgText : msgText;
          if (currentAssistant) {
            lastAssistant = currentAssistant;
          }
        } else {
          currentAssistant = '';
        }
        const u = event.usage ?? event.stats;
        if (isPlainObject(u)) {
          const t = geminiTokens(u);
          turn.input += t.input;
          turn.output += t.output;
          turn.cacheRead += t.cacheRead;
          turn.cacheWrite += t.cacheWrite;
        }
        break;
      }
      case 'tool_use': {
        currentAssistant = '';
        const name = String(event.tool_name ?? event.name ?? '');
        const input = event.parameters ?? event.input ?? event.args ?? {};
        const toolId = event.tool_id ?? event.id ?? null;
        if (toolId) {
          toolCalls.set(toolId, { name, input });
        }
        lastTool = { name, target: targetOf(input) };
        if (isReportResult(name)) {
          if (toolId) {
            reportToolIds.add(toolId);
          }
          if (isPlainObject(input)) {
            structured = input;
            structuredToolId = toolId;
          }
        }
        break;
      }
      case 'tool_result': {
        currentAssistant = '';
        const toolId = event.tool_id ?? event.id ?? null;
        const meta = toolId ? toolCalls.get(toolId) : null;
        const name = meta?.name ?? String(event.tool_name ?? event.name ?? '');
        const isErr =
          event.status === 'error' ||
          event.status === 'denied' ||
          event.status === 'rejected' ||
          Boolean(event.is_error);
        const errText = errorTextOf(event.error) || (isErr ? toolResultText(event) : '');

        if (isDenialResult(event, errText)) {
          denials.push({
            tool_name: name,
            tool_use_id: toolId ?? '',
            tool_input: meta?.input ?? {},
          });
        }

        if ((toolId && reportToolIds.has(toolId)) || isReportResult(name)) {
          if (isErr) {
            if (toolId && structuredToolId === toolId) {
              structured = null;
              structuredToolId = null;
            }
          } else {
            const payload =
              parseStructuredPayload(event.structured_output) ??
              parseStructuredPayload(event.output) ??
              parseStructuredPayload(event.content);
            if (
              payload &&
              (!structured || Object.keys(structured).length === 0 || isPlainObject(event.structured_output))
            ) {
              structured = payload;
            }
          }
        }
        break;
      }
      case 'error': {
        const errText = errorTextOf(event.message ?? event.error);
        const isWarning = event.severity === 'warning';
        if (isRateLimitError(event, errText)) {
          rateLimit = {
            status: isWarning ? 'allowed_warning' : 'rejected',
            utilization: null,
            resetsAt: parseResetsAt(event.resetsAt ?? event.resets_at ?? event.error?.resetsAt ?? null),
          };
        }
        if (!isWarning && errText) {
          fatalError = errText;
        }
        break;
      }
      case 'result': {
        result = event;
        const errText = errorTextOf(event.error);
        if (isRateLimitError(event, errText)) {
          rateLimit = {
            status: 'rejected',
            utilization: null,
            resetsAt: parseResetsAt(event.resetsAt ?? event.resets_at ?? event.error?.resetsAt ?? null),
          };
        }
        break;
      }
      case 'system': {
        if (event.subtype === 'compact_boundary') {
          compactions++;
        }
        break;
      }
      case 'compaction': {
        compactions++;
        break;
      }
      default:
        break;
    }
  }

  const isError = result
    ? Boolean(result.is_error || result.status === 'error' || result.status === 'failed' || result.error)
    : Boolean(fatalError);

  let resultText = '';
  if (result) {
    resultText =
      (typeof result.result === 'string' && result.result) ||
      errorTextOf(result.error) ||
      (isError ? fatalError : lastAssistant) ||
      '';
  } else if (fatalError) {
    resultText = fatalError;
  }

  if (!structured && isPlainObject(result?.structured_output)) {
    structured = result.structured_output;
  }
  if (!structured) {
    structured = extractFencedJson(lastAssistant || resultText);
  }

  const usage = geminiTokens(result?.stats ?? result?.usage ?? null);
  const durationMs = result?.duration_ms ?? result?.stats?.duration_ms ?? null;
  const costUsd = typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : 0;

  return {
    result,
    structured,
    isError,
    resultText,
    costUsd,
    usage,
    durationMs,
    denials,
    lastTool,
    rateLimit,
    compactions,
    turn,
  };
}

/**
 * Convert Gemini CLI `stream-json` JSONL into `{ sessionId, busy, messages }` matching `readTranscript`
 * message kinds (`user`, `assistant`, `tool`, `result`) with 4000-char clipping.
 * @param {string} text
 * @returns {{ sessionId: string | null, busy: boolean, messages: Message[] }}
 */
export function readGeminiTranscript(text) {
  let sessionId = null;
  let busy = false;
  let mergingDelta = false;
  const rawMessages = [];

  for (const event of parseEvents(text)) {
    sessionId = event.session_id ?? event.sessionId ?? sessionId;
    const t = event.timestamp ?? null;

    switch (event.type) {
      case 'init': {
        busy = true;
        mergingDelta = false;
        break;
      }
      case 'message': {
        const msgText = textOf(event.content);
        if (event.role === 'user') {
          busy = true;
          mergingDelta = false;
          if (msgText.trim()) {
            rawMessages.push({ t, kind: 'user', text: msgText.trim() });
          }
        } else if (event.role === 'assistant' || event.role === 'model') {
          busy = true;
          if (event.delta && mergingDelta && rawMessages.length > 0 && rawMessages.at(-1).kind === 'assistant') {
            rawMessages.at(-1).text += msgText;
          } else if (event.delta) {
            if (msgText.length > 0) {
              rawMessages.push({ t, kind: 'assistant', text: msgText });
              mergingDelta = true;
            }
          } else {
            mergingDelta = false;
            if (msgText.trim()) {
              rawMessages.push({ t, kind: 'assistant', text: msgText });
            }
          }
        }
        break;
      }
      case 'tool_use': {
        busy = true;
        mergingDelta = false;
        const name = String(event.tool_name ?? event.name ?? '');
        const input = event.parameters ?? event.input ?? event.args ?? {};
        rawMessages.push({ t, kind: 'tool', text: targetOf(input), tool: { name, input: clipInput(input) } });
        break;
      }
      case 'tool_result': {
        busy = true;
        mergingDelta = false;
        rawMessages.push({ t, kind: 'result', text: toolResultText(event) });
        break;
      }
      case 'error': {
        mergingDelta = false;
        if (event.severity !== 'warning') {
          busy = false;
          const errText = errorTextOf(event.message ?? event.error);
          if (errText) {
            rawMessages.push({ t, kind: 'result', text: errText });
          }
        }
        break;
      }
      case 'result': {
        busy = false;
        mergingDelta = false;
        const resText = String(event.result ?? (errorTextOf(event.error) || event.status || ''));
        rawMessages.push({ t, kind: 'result', text: resText });
        break;
      }
      default:
        break;
    }
  }

  const messages = [];
  for (const m of rawMessages) {
    if (m.kind === 'assistant' && m.text.trim().length === 0) {
      continue;
    }
    m.text = clip(m.text);
    messages.push(m);
  }

  return { sessionId, busy, messages };
}
