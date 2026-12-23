import { ACCEPT, FINDING_TOOLS, FINDINGS, REOPEN } from '../../mcp/finding-tools.mjs';
import { PROPOSE, SERVER, TOOL } from '../../mcp/home-mcp.mjs';

export const SHOW_TOOL = `mcp__${SERVER}__${TOOL}`;
export const PROPOSE_TOOL = `mcp__${SERVER}__${PROPOSE}`;
export const FINDING_CALLS = FINDING_TOOLS.map((name) => `mcp__${SERVER}__${name}`);
const [LIST_CALL, ACCEPT_CALL, REOPEN_CALL] = [FINDINGS, ACCEPT, REOPEN].map((name) => `mcp__${SERVER}__${name}`);
export const WRITING_CALLS = [ACCEPT_CALL, REOPEN_CALL];
const TTL_5M = 5 * 60e3;
const TTL_1H = 60 * 60e3;
const RESULT_MAX = 600;
const LINE_MAX = 72;

const READS = new Set(['Read', 'NotebookRead', 'LS']);
const SEARCHES = new Set(['Glob', 'Grep', 'ToolSearch']);
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const WEB = new Set(['WebFetch', 'WebSearch']);

export function emptyThread() {
  return {
    seq: 0,
    items: [],
    meta: {
      model: null,
      mode: null,
      effort: null,
      session: null,
      skills: [],
      tools: 0,
      busy: false,
      draft: '',
      context: { used: 0, window: 200_000 },
      cache: { at: null, ttl: TTL_5M },
      cost: 0,
      costBase: 0,
      limits: {},
      error: null,
    },
  };
}

const clip = (text, max = LINE_MAX) => {
  const one = String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

export function shortPath(file, root) {
  const norm = String(file ?? '').replaceAll('\\', '/');
  const base = String(root ?? '')
    .replaceAll('\\', '/')
    .replace(/\/$/u, '');
  if (base && norm.toLowerCase().startsWith(`${base.toLowerCase()}/`)) {
    return norm.slice(base.length + 1);
  }
  return norm;
}

const lineCount = (text) => (typeof text === 'string' && text.length > 0 ? text.split('\n').length : 0);

function editSize(name, input) {
  if (name === 'Write') {
    const n = lineCount(input.content);
    return ` (${n} ${n === 1 ? 'line' : 'lines'})`;
  }
  const pairs = name === 'MultiEdit' ? (input.edits ?? []) : [input];
  const added = pairs.reduce((n, e) => n + lineCount(e.new_string), 0);
  const removed = pairs.reduce((n, e) => n + lineCount(e.old_string), 0);
  return added || removed ? ` (+${added} −${removed})` : '';
}

export function kindOf(name) {
  if (READS.has(name)) {
    return 'read';
  }
  if (SEARCHES.has(name)) {
    return 'search';
  }
  if (EDITS.has(name)) {
    return 'edit';
  }
  if (name === 'Bash' || name === 'PowerShell') {
    return 'run';
  }
  if (WEB.has(name)) {
    return 'web';
  }
  if (name === 'Skill') {
    return 'skill';
  }
  if (name === 'Task' || name === 'Agent') {
    return 'helper';
  }
  return 'other';
}

function idsText(ids) {
  const named = Array.isArray(ids) ? ids.filter(Boolean) : [];
  return named.length === 1 ? clip(named[0], 80) : `${named.length} findings`;
}

export function toolTitle(name, input = {}, root = '', ask = false) {
  const file = shortPath(input.file_path ?? input.notebook_path ?? input.path ?? '', root);
  const v = (done, todo) => (ask ? todo : done);
  switch (name) {
    case 'Read':
    case 'NotebookRead':
      return `${v('Read', 'read')} ${file}`;
    case 'LS':
      return `${v('Listed', 'list')} ${file || 'a folder'}`;
    case 'Glob':
      return `${v('Looked', 'look')} for files ${clip(input.pattern, 48)}`;
    case 'Grep':
      return `${v('Searched', 'search')} the code for “${clip(input.pattern, 40)}”`;
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `${v('Edited', 'edit')} ${file}${editSize(name, input)}`;
    case 'Write':
      return `${v('Wrote', 'write')} ${file}${editSize(name, input)}`;
    case 'Bash':
    case 'PowerShell':
      return `${v('Ran', 'run')} ${clip(input.description || input.command, 60)}`;
    case 'WebFetch':
      return `${v('Opened', 'open')} ${hostOf(input.url)}`;
    case 'WebSearch':
      return `${v('Searched', 'search')} the web for “${clip(input.query, 40)}”`;
    case 'Skill':
      return `${v('Used', 'use')} the skill ${input.skill ?? input.name ?? ''}`.trim();
    case 'Task':
    case 'Agent':
      return `${v('Asked', 'ask')} a helper: ${clip(input.description, 50)}`;
    case LIST_CALL:
      return `${v('Read', 'read')} the findings of the architecture`;
    case ACCEPT_CALL:
      return `${v('Accepted', 'accept')} ${idsText((input.findings ?? []).map((one) => one?.id))}`;
    case REOPEN_CALL:
      return `${v('Reopened', 'reopen')} ${idsText(input.ids)}`;
    case 'TodoWrite':
      return v('Updated its to-do list', 'update its to-do list');
    default:
      return `${v('Used', 'use')} ${name.startsWith('mcp__') ? name.split('__').at(-1) : name}`;
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'a web page';
  }
}

const COUNT = {
  read: ['read 1 file', (n) => `read ${n} files`],
  search: ['searched once', (n) => `searched ${n} times`],
  edit: ['changed 1 file', (n) => `changed ${n} files`],
  run: ['ran 1 command', (n) => `ran ${n} commands`],
  web: ['looked at the web once', (n) => `looked at the web ${n} times`],
  skill: ['used 1 skill', (n) => `used ${n} skills`],
  helper: ['asked 1 helper', (n) => `asked ${n} helpers`],
  other: ['used 1 tool', (n) => `used ${n} tools`],
};

export function workSummary(steps) {
  if (steps.length === 1) {
    return steps[0].title;
  }
  const counts = new Map();
  for (const step of steps) {
    counts.set(step.kind, (counts.get(step.kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => (n === 1 ? COUNT[kind][0] : COUNT[kind][1](n)));
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function resultText(content) {
  const text = Array.isArray(content)
    ? content
        .filter((c) => c?.type === 'text')
        .map((c) => c.text)
        .join('\n')
    : String(content ?? '');
  return text.length > RESULT_MAX ? `${text.slice(0, RESULT_MAX)}…` : text;
}

const askTitle = (name, input, root) => `It wants to ${toolTitle(name, input, root, true)}`;

function askDetail(name, input, root) {
  if (name === 'Bash' || name === 'PowerShell') {
    return String(input.command ?? '');
  }
  if (name === 'Edit') {
    return `${shortPath(input.file_path, root)}\n- ${clip(input.old_string, 200)}\n+ ${clip(input.new_string, 200)}`;
  }
  if (name === 'Write') {
    return `${shortPath(input.file_path, root)}\n${String(input.content ?? '').slice(0, 400)}`;
  }
  return clip(JSON.stringify(input), 300);
}

function lastWork(items) {
  const last = items.at(-1);
  return last?.kind === 'work' ? last : null;
}

function addTool(next, block, root) {
  if (block.name === SHOW_TOOL) {
    const { view, why } = block.input ?? {};
    if (typeof view === 'string') {
      next.items.push({ kind: 'shown', view, why: String(why ?? '') });
    }
    return;
  }
  if (block.name === PROPOSE_TOOL) {
    const { ask } = block.input ?? {};
    if (typeof ask === 'string' && ask.trim()) {
      next.items.push({ kind: 'proposed', view: 'codebase', ask: ask.trim() });
    }
    return;
  }
  const step = {
    id: block.id,
    kind: kindOf(block.name),
    tool: block.name,
    title: toolTitle(block.name, block.input, root),
    state: 'run',
    result: '',
  };
  const work = lastWork(next.items);
  if (work) {
    work.steps.push(step);
    work.title = workSummary(work.steps);
  } else {
    next.items.push({ kind: 'work', title: step.title, steps: [step] });
  }
}

function setResult(next, block) {
  for (const item of next.items) {
    const step = item.kind === 'work' ? item.steps.find((s) => s.id === block.tool_use_id) : null;
    if (step) {
      step.state = block.is_error ? 'fail' : 'ok';
      step.result = resultText(block.content);
      return;
    }
  }
}

function ttlOf(usage, ttl) {
  const made = usage?.cache_creation ?? {};
  if (made.ephemeral_1h_input_tokens > 0) {
    return TTL_1H;
  }
  if (made.ephemeral_5m_input_tokens > 0) {
    return TTL_5M;
  }
  return ttl;
}

function onAssistant(next, event, { root, now }) {
  const usage = event.message?.usage;
  if (usage) {
    const used =
      (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
    if (used > 0) {
      next.meta.context = { ...next.meta.context, used };
    }
    next.meta.cache = { at: now, ttl: ttlOf(usage, next.meta.cache.ttl) };
  }
  for (const block of event.message?.content ?? []) {
    if (block.type === 'text' && block.text.trim()) {
      next.meta.draft = '';
      const last = next.items.at(-1);
      if (last?.kind === 'say' && last.message === event.message.id) {
        last.text += `\n\n${block.text}`;
      } else {
        next.items.push({ kind: 'say', message: event.message.id ?? null, text: block.text });
      }
    }
    if (block.type === 'tool_use') {
      next.meta.draft = '';
      addTool(next, block, root);
    }
  }
}

function onUser(next, event) {
  const content = event.message?.content;
  if (!Array.isArray(content)) {
    return;
  }
  for (const block of content) {
    if (block.type === 'tool_result') {
      setResult(next, block);
    }
  }
}

function onResult(next, event) {
  const was = next.meta.busy;
  next.meta.busy = false;
  next.meta.draft = '';
  for (const item of next.items) {
    if (item.kind === 'work') {
      for (const step of item.steps) {
        if (step.state === 'run') {
          step.state = 'ok';
        }
      }
    }
  }
  const cost = Number(event.total_cost_usd);
  if (Number.isFinite(cost)) {
    next.meta.cost = next.meta.costBase + cost;
  }
  const usage = Object.values(event.modelUsage ?? {}).find((m) => m?.contextWindow > 0);
  if (usage) {
    next.meta.context = { ...next.meta.context, window: usage.contextWindow };
  }
  if (event.is_error && was) {
    const text = typeof event.result === 'string' && event.result.trim() ? event.result.trim() : 'The turn failed.';
    next.items.push({ kind: 'note', tone: 'bad', text: clip(text, 300) });
  }
}

function onLimits(next, event) {
  const info = event.rate_limit_info ?? {};
  const windows = info.unifiedWindows ?? {};
  const limits = { ...next.meta.limits };
  for (const [name, w] of Object.entries(windows)) {
    if (w && typeof w.utilization === 'number') {
      limits[name] = { used: w.utilization, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null };
    }
  }
  if (info.rateLimitType && typeof info.utilization === 'number' && !windows[info.rateLimitType]) {
    limits[info.rateLimitType] = { used: info.utilization, resetsAt: info.resetsAt ? info.resetsAt * 1000 : null };
  }
  next.meta.limits = limits;
}

function onAsk(next, event, root) {
  const { request_id: id, request = {} } = event;
  if (request.subtype !== 'can_use_tool') {
    return;
  }
  const input = request.input ?? {};
  next.items.push({
    kind: 'ask',
    id,
    tool: request.tool_name,
    title: askTitle(request.tool_name, input, root),
    detail: askDetail(request.tool_name, input, root),
    always: Array.isArray(request.permission_suggestions) && request.permission_suggestions.length > 0,
    state: 'open',
  });
}

function onDelta(next, event) {
  const delta = event.event?.delta;
  if (event.event?.type === 'content_block_delta' && delta?.type === 'text_delta') {
    next.meta.draft += delta.text;
  }
}

function onInit(next, event) {
  const meta = next.meta;
  meta.model = event.model ?? meta.model;
  meta.mode = event.permissionMode ?? meta.mode;
  meta.session = event.session_id ?? meta.session;
  meta.skills = Array.isArray(event.skills) ? event.skills : meta.skills;
  meta.tools = Array.isArray(event.tools) ? event.tools.length : meta.tools;
}

const OWN = {
  'pet/you': (next, event, { now }) => {
    next.meta.busy = true;
    next.meta.error = null;
    next.items.push({ kind: 'you', text: event.text, attach: event.attach ?? [], at: now });
  },
  'pet/answered': (next, event) => {
    const ask = next.items.find((i) => i.kind === 'ask' && i.id === event.id);
    if (ask) {
      ask.state = event.choice;
    }
  },
  'pet/note': (next, event) => {
    next.items.push({ kind: 'note', tone: event.tone ?? 'plain', text: event.text });
  },
  'pet/model': (next, event) => {
    next.meta.model = event.model;
    next.meta.cache = { ...next.meta.cache, at: null };
  },
  'pet/mode': (next, event) => {
    next.meta.mode = event.mode;
  },
  'pet/effort': (next, event) => {
    next.meta.effort = event.effort;
  },
  'pet/start': (next, event) => {
    next.meta.costBase = next.meta.cost;
    next.meta.effort = event.effort ?? next.meta.effort;
  },
  'pet/exit': (next, event) => {
    for (const item of next.items) {
      if (item.kind === 'ask' && item.state === 'open') {
        item.state = 'gone';
      }
    }
    if (next.meta.busy) {
      next.meta.busy = false;
      next.meta.draft = '';
      next.items.push({ kind: 'note', tone: 'bad', text: event.text || 'The agent stopped before it answered.' });
    }
  },
  'pet/stopped': (next) => {
    next.meta.busy = false;
    next.meta.draft = '';
    next.items.push({ kind: 'note', tone: 'plain', text: 'Stopped.' });
  },
};

export function reduce(state, event, { root = '', now = Date.now() } = {}) {
  const next = structuredClone(state);
  next.seq += 1;
  const type = event?.type;
  if (Object.hasOwn(OWN, type)) {
    OWN[type](next, event, { now });
  } else if (type === 'system' && event.subtype === 'init') {
    onInit(next, event);
  } else if (type === 'assistant') {
    onAssistant(next, event, { root, now });
  } else if (type === 'user') {
    onUser(next, event);
  } else if (type === 'result') {
    onResult(next, event);
  } else if (type === 'rate_limit_event') {
    onLimits(next, event);
  } else if (type === 'control_request') {
    onAsk(next, event, root);
  } else if (type === 'stream_event') {
    onDelta(next, event);
  } else {
    next.seq -= 1;
    return state;
  }
  return next;
}
