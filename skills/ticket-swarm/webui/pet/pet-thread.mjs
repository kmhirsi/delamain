import { ATTACK_TOOL } from '../../mcp/attack-tool.mjs';
import { REPORT } from '../../mcp/audit-tool.mjs';
import { DO, levelOf, namesIt, PLAN, readAct, readFeature } from '../../mcp/app-acts.mjs';
import { GO, LOOK } from '../../mcp/app-tools.mjs';
import { FINDING_TOOLS } from '../../mcp/finding-tools.mjs';
import { CHANGE, DRAW, toolsOf } from '../../mcp/contract-tools.mjs';
import { NOTES } from '../../mcp/notes-tool.mjs';
import { PROPOSE, TOOL } from '../../mcp/home-mcp.mjs';
import { OFFER_APP, readApp } from '../../mcp/run-app-tool.mjs';
import { questionsOf } from './pet-questions.mjs';
import {
  OWN_BUSINESS,
  callOf,
  clip,
  finishStep,
  kindOf,
  shortPath,
  stepOf,
  thinkStep,
  toolTitle,
  workSummary,
  WRITING_CALLS,
} from './pet-steps.mjs';

export { kindOf, shortPath, toolTitle, workSummary, WRITING_CALLS };

export const SHOW_TOOL = callOf(TOOL);
export const PROPOSE_TOOL = callOf(PROPOSE);
export const REPORT_TOOL = callOf(REPORT);
export const ATTACK_CALL = callOf(ATTACK_TOOL);
export const NOTES_CALL = callOf(NOTES);
export const OFFER_CALL = callOf(OFFER_APP);
export const LOOK_CALL = callOf(LOOK);
export const GO_CALL = callOf(GO);
export const DO_CALL = callOf(DO);
export const PLAN_CALL = callOf(PLAN);
export const CHANGE_CALL = callOf(CHANGE);
export const DRAW_CALL = callOf(DRAW);
export const contractCalls = (lens) => toolsOf(lens).map((name) => callOf(name));
const HANDED_IN = new Map([
  [REPORT_TOOL, 'audited'],
  [ATTACK_CALL, 'attacked'],
  [NOTES_CALL, 'noted'],
]);
export const FINDING_CALLS = FINDING_TOOLS.map((name) => callOf(name));
const MADE = new Set(['going', 'acting', 'feature', 'proposed', 'audited', 'attacked', 'noted', 'change', 'drawing']);
const TTL_5M = 5 * 60e3;
const TTL_1H = 60 * 60e3;
const THINK_MIN_MS = 400;
const ASKED_IN = 3;
const HELPER_STEPS = 60;
const TASKS_MAX = 20;
const REPORT_MAX = 6000;

export function emptyThread() {
  return {
    seq: 0,
    items: [],
    meta: {
      provider: 'claude',
      model: null,
      mode: null,
      effort: null,
      session: null,
      skills: [],
      tools: 0,
      busy: false,
      phase: null,
      tool: null,
      draft: '',
      tasks: [],
      todos: [],
      context: { used: 0, window: 200_000 },
      cache: { at: null, ttl: TTL_5M },
      cost: 0,
      costBase: 0,
      costTotal: 0,
      limits: {},
      error: null,
    },
  };
}

export const draftId = (raw) =>
  String(raw ?? '')
    .replaceAll(/[^\w-]/gu, '_')
    .slice(0, 120);

const mark = (next, item) => {
  item.rev = next.seq;
  return item;
};

const push = (next, item) => {
  next.items.push(mark(next, item));
  return item;
};

function locate(next, id) {
  if (!id) {
    return null;
  }
  for (const item of next.items) {
    for (const step of item.kind === 'work' ? item.steps : []) {
      if (step.id === id) {
        return { item, step };
      }
      const inner = step.helper?.steps.find((s) => s.id === id);
      if (inner) {
        return { item, step: inner, parent: step };
      }
    }
  }
  return null;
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

function addStep(next, step) {
  const work = lastWork(next.items);
  if (work) {
    work.steps.push(step);
    work.title = workSummary(work.steps);
    mark(next, work);
  } else {
    push(next, { kind: 'work', title: step.title, steps: [step] });
  }
}

function todosOf(input) {
  return (Array.isArray(input?.todos) ? input.todos : [])
    .filter((todo) => typeof todo?.content === 'string')
    .slice(0, 40)
    .map((todo) => ({
      text: clip(todo.content, 120),
      state: todo.status === 'completed' ? 'ok' : todo.status === 'in_progress' ? 'run' : 'todo',
    }));
}

const textIn = (value, max) => clip(typeof value === 'string' ? value : '', max);

function addContract(next, block) {
  const { title, screen, ask } = block.input ?? {};
  if (block.name === CHANGE_CALL) {
    for (const old of next.items.filter((item) => item.kind === 'change' && item.state === 'open')) {
      old.state = 'replaced';
      mark(next, old);
    }
    push(next, { kind: 'change', id: draftId(block.id), title: textIn(title, 120), lines: [], state: 'building' });
    return;
  }
  push(next, {
    kind: 'drawing',
    id: draftId(block.id),
    screen: textIn(screen, 80),
    title: textIn(title, 80) || textIn(screen, 80),
    ask: textIn(ask, 400),
    state: 'drawing',
  });
}

function addAct(next, block) {
  const read = readAct(block.input);
  if (!read.ok) {
    return;
  }
  const { act, asked, from } = read;
  const said = next.items
    .filter((one) => one.kind === 'you')
    .slice(-ASKED_IN)
    .map((one) => one.text)
    .join('\n');
  const level = levelOf(act.action);
  const named = namesIt(act.action, said);
  push(next, { kind: 'acting', id: draftId(block.id), act, level, asked, named, from, state: 'building' });
}

function addTool(next, block, { root, now }) {
  if (OWN_BUSINESS.has(block.name)) {
    return;
  }
  if (block.name === CHANGE_CALL || block.name === DRAW_CALL) {
    addContract(next, block);
    return;
  }
  if (block.name === SHOW_TOOL) {
    const { view, why } = block.input ?? {};
    if (typeof view === 'string') {
      push(next, { kind: 'shown', view, why: String(why ?? '') });
    }
    return;
  }
  if (block.name === PROPOSE_TOOL) {
    const { view, title, files } = block.input ?? {};
    push(next, {
      kind: 'proposed',
      id: draftId(block.id),
      view: typeof view === 'string' ? view : '',
      title: clip(typeof title === 'string' ? title : '', 120),
      files: (Array.isArray(files) ? files : [])
        .filter((file) => typeof file?.path === 'string')
        .slice(0, 4)
        .map((file) => ({ path: file.path })),
      facts: [],
      state: 'building',
    });
    return;
  }
  if (block.name === GO_CALL) {
    const { about, asked } = block.input ?? {};
    push(next, {
      kind: 'going',
      id: draftId(block.id),
      name: textIn(about, 120),
      asked: asked === true,
      state: 'building',
    });
    return;
  }
  if (block.name === DO_CALL) {
    addAct(next, block);
    return;
  }
  if (block.name === PLAN_CALL) {
    const read = readFeature(block.input);
    if (read.ok) {
      push(next, { kind: 'feature', id: draftId(block.id), feature: read.feature, state: 'open' });
    }
    return;
  }
  if (block.name === OFFER_CALL) {
    const read = readApp(block.input);
    if (read.ok) {
      push(next, { kind: 'offered', id: draftId(block.id), app: read.app, state: 'open' });
    }
    return;
  }
  if (HANDED_IN.has(block.name)) {
    const { threat } = block.input ?? {};
    push(next, {
      kind: HANDED_IN.get(block.name),
      id: draftId(block.id),
      threat: clip(typeof threat === 'string' ? threat : '', 120),
      state: 'building',
    });
    return;
  }
  const step = stepOf(block, { root, now });
  if (block.name === 'TodoWrite') {
    next.meta.todos = todosOf(block.input);
    step.todos = next.meta.todos;
  }
  addStep(next, step);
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

function onHelperSays(next, event, { root, now }) {
  const at = locate(next, event.parent_tool_use_id);
  const helper = at?.step.helper;
  if (!helper) {
    return;
  }
  for (const block of event.message?.content ?? []) {
    if (block.type === 'text' && block.text.trim()) {
      helper.now = clip(block.text, 160);
      helper.said = block.text.trim().slice(0, REPORT_MAX);
    }
    if (block.type === 'tool_use' && !OWN_BUSINESS.has(block.name)) {
      const step = stepOf(block, { root, now });
      helper.steps = [...helper.steps, step].slice(-HELPER_STEPS);
      helper.tools = Math.max(helper.tools + 1, helper.steps.length);
      helper.now = step.title;
    }
  }
  mark(next, at.item);
}

function onAssistant(next, event, { root, now }) {
  if (event.parent_tool_use_id) {
    onHelperSays(next, event, { root, now });
    return;
  }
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
    if (block.type === 'thinking') {
      const ms = Number(event.thinking_duration_ms) || 0;
      const text = String(block.thinking ?? '');
      if (ms >= THINK_MIN_MS || text.trim()) {
        addStep(next, thinkStep({ id: `think-${next.seq}`, text, ms, now }));
      }
    }
    if (block.type === 'text' && block.text.trim()) {
      next.meta.draft = '';
      const last = next.items.at(-1);
      if (last?.kind === 'say' && last.message === event.message.id) {
        last.text += `\n\n${block.text}`;
        mark(next, last);
      } else {
        push(next, { kind: 'say', message: event.message.id ?? null, text: block.text });
      }
    }
    if (block.type === 'tool_use') {
      next.meta.draft = '';
      addTool(next, block, { root, now });
    }
  }
}

function onUser(next, event, { now }) {
  const content = event.message?.content;
  if (!Array.isArray(content)) {
    return;
  }
  const results = content.filter((block) => block.type === 'tool_result');
  for (const block of results) {
    const at = locate(next, block.tool_use_id);
    if (at && !Object.hasOwn(KEPT, at.step.state)) {
      finishStep(at.step, block, { extra: results.length === 1 ? (event.tool_use_result ?? null) : null, now });
      mark(next, at.item);
    }
  }
}

const KEPT = { refused: true, stopped: true };

function halt(next) {
  for (const item of next.items) {
    const steps = item.kind === 'work' ? item.steps : [];
    const cut = [...steps, ...steps.flatMap((step) => step.helper?.steps ?? [])].filter(
      (step) => step.state === 'run' && !(step.helper?.bg && step.helper.state === 'run'),
    );
    for (const step of cut) {
      step.state = 'stopped';
    }
    if (cut.length > 0) {
      mark(next, item);
    }
  }
}

function settle(step) {
  const waits = step.helper?.bg && step.helper.state === 'run';
  if (step.state === 'run' && !waits) {
    step.state = 'ok';
    return true;
  }
  return false;
}

function onResult(next, event) {
  const was = next.meta.busy;
  next.meta.busy = false;
  next.meta.phase = null;
  next.meta.tool = null;
  next.meta.draft = '';
  for (const item of next.items) {
    if (item.kind === 'work' && item.steps.map(settle).some(Boolean)) {
      mark(next, item);
    }
  }
  const cost = Number(event.total_cost_usd);
  if (Number.isFinite(cost)) {
    if (cost < (next.meta.costTotal ?? 0)) {
      next.meta.costBase = next.meta.cost;
    }
    next.meta.costTotal = cost;
    next.meta.cost = next.meta.costBase + cost;
  }
  const usage = Object.values(event.modelUsage ?? {}).find((m) => m?.contextWindow > 0);
  if (usage) {
    next.meta.context = { ...next.meta.context, window: usage.contextWindow };
  }
  if (event.is_error && was) {
    const text = typeof event.result === 'string' && event.result.trim() ? event.result.trim() : 'The turn failed.';
    push(next, { kind: 'note', tone: 'bad', text: clip(text, 300) });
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

function onAsk(next, event, { root, now }) {
  const { request_id: id, request = {} } = event;
  if (request.subtype !== 'can_use_tool') {
    return;
  }
  const input = request.input ?? {};
  const name = String(request.tool_name ?? '');
  const questions = questionsOf(name, input);
  push(next, {
    kind: 'ask',
    id,
    tool: name,
    title: askTitle(name, input, root),
    detail: questions ? '' : askDetail(name, input, root),
    ...(questions ? { questions } : {}),
    step: { ...stepOf({ id: request.tool_use_id ?? id, name, input }, { root, now, ask: true }), state: 'ask' },
    always: Array.isArray(request.permission_suggestions) && request.permission_suggestions.length > 0,
    state: 'open',
  });
}

const BLOCK_PHASE = { thinking: 'think', text: 'write', tool_use: 'tool' };

function onDelta(next, event) {
  if (event.parent_tool_use_id) {
    return false;
  }
  const { type, delta, content_block: block } = event.event ?? {};
  if (type === 'content_block_delta' && delta?.type === 'text_delta') {
    next.meta.draft += delta.text;
    return true;
  }
  if (type === 'content_block_start' && Object.hasOwn(BLOCK_PHASE, block?.type)) {
    const phase = BLOCK_PHASE[block.type];
    const tool = phase === 'tool' ? kindOf(String(block.name ?? '')) : null;
    if (next.meta.phase === phase && next.meta.tool === tool) {
      return false;
    }
    next.meta.phase = phase;
    next.meta.tool = tool;
    return true;
  }
  return false;
}

function onInit(next, event) {
  const meta = next.meta;
  meta.model = event.model ?? meta.model;
  meta.mode = event.permissionMode ?? meta.mode;
  meta.session = event.session_id ?? meta.session;
  meta.skills = Array.isArray(event.skills) ? event.skills : meta.skills;
  meta.tools = Array.isArray(event.tools) ? event.tools.length : meta.tools;
}

function onStatus(next, event) {
  if (event.status === 'requesting') {
    next.meta.busy = true;
    next.meta.phase = 'wait';
    return true;
  }
  if (event.status === 'compacting') {
    next.meta.busy = true;
    next.meta.phase = 'compact';
    return true;
  }
  return false;
}

const k = (n) => `${Math.round(n / 1000)}k`;

function onCompact(next, event) {
  const { pre_tokens: before, post_tokens: after } = event.compact_metadata ?? {};
  if (typeof after === 'number') {
    next.meta.context = { ...next.meta.context, used: after };
  }
  const sizes = typeof before === 'number' && typeof after === 'number' ? `: ${k(before)} → ${k(after)} tokens` : '';
  push(next, { kind: 'note', tone: 'plain', text: `The chat was made shorter${sizes}.` });
  return true;
}

function onReset(next) {
  next.meta.context = { ...next.meta.context, used: 0 };
  next.meta.cache = { ...next.meta.cache, at: null };
  next.meta.todos = [];
  push(next, { kind: 'note', tone: 'plain', text: 'The agent forgot what is above. It stays here for you to read.' });
}

const TASK_STATE = { completed: 'ok', failed: 'fail', killed: 'stopped', stopped: 'stopped' };
const TASK_WORD = { ok: 'finished', fail: 'failed', stopped: 'was stopped' };

const seconds = (ms) => (ms >= 60e3 ? `${Math.round(ms / 60e3)} min` : `${Math.max(1, Math.round(ms / 1000))} s`);

function taskOf(next, id) {
  return next.meta.tasks.find((task) => task.id === id) ?? null;
}

function onTaskStarted(next, event, { now }) {
  if (taskOf(next, event.task_id)) {
    return false;
  }
  const type = event.task_type === 'local_agent' ? 'agent' : 'bash';
  const task = {
    id: event.task_id,
    type,
    title: clip(event.description ?? '', 80) || (type === 'agent' ? 'A helper' : 'A command'),
    tool: event.tool_use_id ?? null,
    state: 'run',
    at: now,
    ms: 0,
    now: '',
    tokens: 0,
    tools: 0,
    out: event.output_file ?? null,
  };
  next.meta.tasks = [...next.meta.tasks, task].slice(-TASKS_MAX);
  const at = locate(next, task.tool);
  if (at?.step.helper) {
    at.step.helper = { ...at.step.helper, agent: task.id, bg: at.step.helper.bg || event.is_backgrounded === true };
    mark(next, at.item);
  } else if (at?.step.cmd) {
    at.step.cmd = { ...at.step.cmd, bg: true };
    at.step.task = task.id;
    mark(next, at.item);
  }
  return true;
}

function usageInto(target, usage) {
  target.tokens = Number(usage?.total_tokens) || target.tokens;
  target.tools = Number(usage?.tool_uses) || target.tools;
  target.ms = Number(usage?.duration_ms) || target.ms;
}

function onTaskProgress(next, event) {
  const task = taskOf(next, event.task_id);
  if (!task) {
    return false;
  }
  task.now = clip(event.description ?? '', 100);
  usageInto(task, event.usage);
  const at = locate(next, task.tool);
  if (at?.step.helper) {
    at.step.helper.now = task.now || at.step.helper.now;
    usageInto(at.step.helper, event.usage);
    mark(next, at.item);
  }
  return true;
}

function onTaskEnd(next, event, { now }) {
  const task = taskOf(next, event.task_id);
  const state = TASK_STATE[event.status ?? event.patch?.status];
  if (!task || !state || task.state === state) {
    return false;
  }
  const first = task.state === 'run' || task.state === 'stopping';
  task.state = state;
  task.ms = Number(event.duration_ms) || Number(event.usage?.duration_ms) || task.ms || Math.max(0, now - task.at);
  task.out = event.output_file ?? task.out;
  usageInto(task, event.usage);
  const at = locate(next, task.tool);
  if (at?.step.helper) {
    const helper = at.step.helper;
    const report = event.summary_is_report && event.summary ? String(event.summary) : (helper.said ?? helper.report);
    at.step.helper = { ...helper, state, report: String(report ?? '').slice(0, REPORT_MAX), ms: task.ms };
    usageInto(at.step.helper, event.usage);
    at.step.state = state === 'fail' ? 'fail' : 'ok';
    mark(next, at.item);
  } else if (at?.step.cmd) {
    const code = /exit code (?<code>\d+)/iu.exec(String(event.summary ?? ''))?.groups.code;
    at.step.exit = code === undefined ? at.step.exit : Number(code);
    at.step.bg = state;
    at.step.ms = task.ms;
    mark(next, at.item);
  }
  if (first && task.type === 'bash') {
    push(next, {
      kind: 'note',
      tone: state === 'fail' ? 'bad' : 'bg',
      task: task.id,
      text: `Background: ${task.title} ${TASK_WORD[state]} · ${seconds(task.ms)}`,
    });
  }
  return true;
}

function endTasks(next) {
  for (const task of next.meta.tasks) {
    if (task.state === 'run' || task.state === 'stopping') {
      task.state = 'stopped';
    }
  }
  for (const item of next.items) {
    for (const step of item.kind === 'work' ? item.steps : []) {
      if (step.helper?.state === 'run') {
        step.helper.state = 'stopped';
        step.state = 'ok';
        mark(next, item);
      }
    }
  }
}

const SYSTEM = {
  init: (next, event) => {
    onInit(next, event);
    return true;
  },
  status: onStatus,
  compact_boundary: onCompact,
  task_started: onTaskStarted,
  task_progress: onTaskProgress,
  task_updated: onTaskEnd,
  task_notification: onTaskEnd,
};

const OWN = {
  'pet/you': (next, event, { now }) => {
    next.meta.began = next.meta.busy ? next.meta.began : now;
    next.meta.busy = true;
    next.meta.phase = 'wait';
    next.meta.error = null;
    push(next, {
      kind: 'you',
      text: event.text,
      attach: event.attach ?? [],
      at: now,
      ...(event.steer ? { steer: true } : {}),
    });
  },
  'pet/told': (next, event, { now }) => {
    push(next, { kind: 'you', text: event.text, attach: event.attach, at: now });
  },
  'pet/answered': (next, event) => {
    const ask = next.items.find((i) => i.kind === 'ask' && i.id === event.id);
    if (ask) {
      ask.state = event.choice;
      if (event.answers) {
        ask.answers = event.answers;
      }
      mark(next, ask);
    }
    const at = event.choice === 'no' ? locate(next, ask?.step?.id) : null;
    if (at) {
      at.step.state = 'refused';
      mark(next, at.item);
    }
  },
  'pet/draft': (next, event) => {
    const item = next.items.find((one) => MADE.has(one.kind) && one.id === event.id);
    if (!item) {
      return;
    }
    Object.assign(item, event.patch);
    mark(next, item);
    if (event.note) {
      push(next, { kind: 'note', tone: event.tone ?? 'plain', text: event.note });
    }
  },
  'pet/offer': (next, event) => {
    const item = next.items.find((one) => one.kind === 'offered' && one.id === event.id);
    if (item) {
      item.state = event.state;
      mark(next, item);
    }
  },
  'pet/note': (next, event) => {
    push(next, { kind: 'note', tone: event.tone ?? 'plain', text: event.text });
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
  'pet/context': (next, event) => {
    const { used, window } = next.meta.context;
    next.meta.context = { used: event.used || used, window: event.window || window };
  },
  'pet/provider': (next, event) => {
    next.meta.provider = event.provider;
    next.meta.context = { ...next.meta.context, window: event.window ?? next.meta.context.window };
  },
  'pet/start': (next, event) => {
    if (!event.resumed) {
      next.meta.costBase = next.meta.cost;
      next.meta.costTotal = 0;
    }
    next.meta.effort = event.effort ?? next.meta.effort;
  },
  'pet/patch': (next, event) => {
    const at = locate(next, event.id);
    if (at) {
      at.step.edit = event.edit;
      mark(next, at.item);
    }
  },
  'pet/task': (next, event) => {
    const task = taskOf(next, event.id);
    if (task && (task.state === 'run' || task.state === 'stopping')) {
      task.state = event.state ?? 'stopping';
    }
  },
  'pet/exit': (next, event) => {
    for (const item of next.items) {
      if (item.kind === 'ask' && item.state === 'open') {
        item.state = 'gone';
        mark(next, item);
      }
      if (MADE.has(item.kind) && item.state === 'building') {
        item.state = 'failed';
        item.error = 'The agent stopped before it was made.';
        mark(next, item);
      }
    }
    endTasks(next);
    halt(next);
    next.meta.phase = null;
    if (next.meta.busy) {
      next.meta.busy = false;
      next.meta.draft = '';
      push(next, { kind: 'note', tone: 'bad', text: event.text || 'The agent stopped before it answered.' });
    }
  },
  'pet/begun': (next, event, { now }) => {
    const { meta } = next;
    meta.outside = (meta.outside ?? 0) + 1;
    Object.assign(meta, { busy: true, began: now, phase: 'wait', error: null });
    if (event.what) {
      push(next, { kind: 'note', tone: 'plain', text: event.what });
    }
  },
  'pet/busy': (next) => {
    next.meta.busy = true;
  },
  'pet/rest': (next, event) => {
    if (!event.answers) {
      halt(next);
    }
    const { meta } = next;
    meta.outside = Math.max(0, (meta.outside ?? 0) - 1);
    Object.assign(meta, event.kept, { busy: event.answers || meta.outside > 0, draft: '' });
    meta.phase = meta.busy ? meta.phase : null;
  },
  'pet/stopped': (next) => {
    halt(next);
    next.meta.busy = false;
    next.meta.phase = null;
    next.meta.draft = '';
    push(next, { kind: 'note', tone: 'plain', text: 'Stopped.' });
  },
};

function apply(next, event, ctx) {
  const type = event?.type;
  if (Object.hasOwn(OWN, type)) {
    OWN[type](next, event, ctx);
    return true;
  }
  if (type === 'system') {
    return Object.hasOwn(SYSTEM, event.subtype) ? SYSTEM[event.subtype](next, event, ctx) : false;
  }
  if (type === 'stream_event') {
    return onDelta(next, event);
  }
  const handlers = {
    assistant: onAssistant,
    user: onUser,
    result: onResult,
    rate_limit_event: onLimits,
    control_request: onAsk,
    conversation_reset: onReset,
  };
  if (!Object.hasOwn(handlers, type)) {
    return false;
  }
  handlers[type](next, event, ctx);
  return true;
}

export function reduce(state, event, { root = '', now = Date.now() } = {}) {
  const next = event?.type === 'stream_event' ? { ...state, meta: { ...state.meta } } : structuredClone(state);
  next.seq += 1;
  return apply(next, event, { root, now }) ? next : state;
}

export function since(state, seq) {
  const all = !(seq >= 0);
  const changed = [];
  for (const [at, item] of state.items.entries()) {
    if (all || (item.rev ?? 0) > seq) {
      changed.push([at, item]);
    }
  }
  return { seq: state.seq, meta: state.meta, total: state.items.length, changed };
}
