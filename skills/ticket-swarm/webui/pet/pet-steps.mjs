import { LOOK } from '../../mcp/app-tools.mjs';
import { ACCEPT, FINDINGS, REOPEN } from '../../mcp/finding-tools.mjs';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { fromPatch, lineDiff, newFile } from './pet-diff.mjs';
import { QUESTION_TOOL } from './pet-questions.mjs';

const RESULT_MAX = 600;
const LINE_MAX = 72;
const OUT_HEAD = 2000;
const CHARS_A_TOKEN = 4;
const OUT_TAIL = 10_000;
const REPORT_MAX = 6000;
const TASK_MAX = 600;

const READS = new Set(['Read', 'NotebookRead', 'LS']);
const SEARCHES = new Set(['Glob', 'Grep']);
export const OWN_BUSINESS = new Set(['ToolSearch']);
const EDITS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const WEB = new Set(['WebFetch', 'WebSearch']);
const SHELLS = { Bash: 'sh', PowerShell: 'ps' };

export const callOf = (name) => `mcp__${SERVER}__${name}`;
const [LIST_CALL, ACCEPT_CALL, REOPEN_CALL] = [FINDINGS, ACCEPT, REOPEN].map((name) => callOf(name));
const LOOK_CALL = callOf(LOOK);
export const WRITING_CALLS = [ACCEPT_CALL, REOPEN_CALL];

export const clip = (text, max = LINE_MAX) => {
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
  const { added, removed } = editOf(name, input);
  if (name === 'Write') {
    return ` (${added} ${added === 1 ? 'line' : 'lines'})`;
  }
  return added || removed ? ` (+${added} −${removed})` : '';
}

function runTitle(input, ask) {
  const about = clip(input.description, 60);
  if (about) {
    return ask ? `run a command: ${about}` : about;
  }
  return `${ask ? 'run' : 'Ran'} ${clip(input.command, 60)}`;
}

export function kindOf(name) {
  if (name === LOOK_CALL) {
    return 'look';
  }
  if (READS.has(name)) {
    return 'read';
  }
  if (SEARCHES.has(name)) {
    return 'search';
  }
  if (EDITS.has(name)) {
    return 'edit';
  }
  if (Object.hasOwn(SHELLS, name)) {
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
  if (name === 'TodoWrite') {
    return 'todo';
  }
  return 'other';
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'a web page';
  }
}

function idsText(ids) {
  const named = Array.isArray(ids) ? ids.filter(Boolean) : [];
  return named.length === 1 ? clip(named[0], 80) : `${named.length} findings`;
}

const questionName = ({ questions }) => clip(questions?.[0]?.header || questions?.[0]?.question, 50) || 'a question';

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
      return runTitle(input, ask);
    case 'WebFetch':
      return `${v('Opened', 'open')} ${hostOf(input.url)}`;
    case 'WebSearch':
      return `${v('Searched', 'search')} the web for “${clip(input.query, 40)}”`;
    case 'Skill':
      return `${v('Used', 'use')} the skill ${input.skill ?? input.name ?? ''}`.trim();
    case 'Task':
    case 'Agent':
      return `${v('Asked', 'ask')} a helper: ${clip(input.description, 50)}`;
    case QUESTION_TOOL:
      return `${v('Asked', 'ask')} you: ${questionName(input)}`;
    case LOOK_CALL:
      return `${v('Looked', 'look')} at ${clip(input.about, 60)}`;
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

const COUNT = {
  think: ['thought', () => 'thought'],
  read: ['read 1 file', (n) => `read ${n} files`],
  look: ['looked at 1 thing', (n) => `looked at ${n} things`],
  search: ['searched once', (n) => `searched ${n} times`],
  edit: ['changed 1 file', (n) => `changed ${n} files`],
  run: ['ran 1 command', (n) => `ran ${n} commands`],
  web: ['looked at the web once', (n) => `looked at the web ${n} times`],
  skill: ['used 1 skill', (n) => `used ${n} skills`],
  helper: ['asked 1 helper', (n) => `asked ${n} helpers`],
  todo: ['updated its to-do list', () => 'updated its to-do list'],
  other: ['used 1 tool', (n) => `used ${n} tools`],
};

export function workSummary(steps) {
  if (steps.length === 1) {
    return steps[0].title;
  }
  const counts = new Map();
  for (const step of steps) {
    const kind = Object.hasOwn(COUNT, step.kind) ? step.kind : 'other';
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => (n === 1 ? COUNT[kind][0] : COUNT[kind][1](n)));
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function resultText(content) {
  return Array.isArray(content)
    ? content
        .filter((c) => c?.type === 'text')
        .map((c) => c.text)
        .join('\n')
    : String(content ?? '');
}

const cut = (text, max = RESULT_MAX) => (text.length > max ? `${text.slice(0, max)}…` : text);

export function outputOf(text) {
  const whole = String(text ?? '')
    .replaceAll('\r\n', '\n')
    .replace(/\n+$/u, '');
  const lines = lineCount(whole);
  if (whole.length <= OUT_HEAD + OUT_TAIL) {
    return { text: whole, lines, cut: false };
  }
  const head = whole.slice(0, OUT_HEAD);
  const tail = whole.slice(-OUT_TAIL);
  const skipped = lines - lineCount(head) - lineCount(tail);
  return { text: `${head}\n… ${Math.max(skipped, 1)} lines not shown …\n${tail}`, lines, cut: true };
}

function editOf(name, input) {
  if (name === 'Write') {
    return { mode: 'new', ...newFile(input.content) };
  }
  const pairs = name === 'MultiEdit' ? (input.edits ?? []) : [input];
  const parts = pairs.map((pair) => lineDiff(pair.old_string ?? '', pair.new_string ?? '', { numbered: false }));
  return {
    mode: 'edit',
    added: parts.reduce((n, part) => n + part.added, 0),
    removed: parts.reduce((n, part) => n + part.removed, 0),
    hunks: parts.flatMap((part) => part.hunks),
    cut: parts.some((part) => part.cut),
  };
}

function helperOf(input) {
  return {
    type: typeof input.subagent_type === 'string' ? input.subagent_type : 'helper',
    task: cut(String(input.prompt ?? input.description ?? '').trim(), TASK_MAX),
    model: typeof input.model === 'string' ? input.model : null,
    bg: input.run_in_background === true,
    state: 'run',
    now: '',
    tools: 0,
    tokens: 0,
    ms: 0,
    report: '',
    steps: [],
  };
}

const EXTRA = {
  look: (name, input) => ({ view: String(input.view ?? ''), about: clip(input.about, 80) }),
  read: (name, input, root) => ({ file: shortPath(input.file_path ?? input.notebook_path ?? input.path ?? '', root) }),
  search: (name, input) => ({ query: String(input.pattern ?? input.query ?? '') }),
  edit: (name, input, root) => ({
    file: shortPath(input.file_path ?? input.notebook_path ?? '', root),
    edit: editOf(name, input),
  }),
  run: (name, input) => ({
    cmd: { shell: SHELLS[name], text: String(input.command ?? ''), bg: input.run_in_background === true },
  }),
  web: (name, input) => ({ query: String(input.url ?? input.query ?? '') }),
  skill: (name, input) => ({ skill: String(input.skill ?? input.name ?? '') }),
  helper: (name, input) => ({ helper: helperOf(input) }),
  todo: () => ({}),
  other: (name) => (name.startsWith('mcp__') ? { via: name.split('__')[1] ?? '' } : {}),
};

export function stepOf(block, { root = '', now = 0, ask = false } = {}) {
  const name = String(block.name ?? '');
  const input = block.input && typeof block.input === 'object' ? block.input : {};
  const kind = kindOf(name);
  return {
    id: block.id,
    kind,
    tool: name,
    title: toolTitle(name, input, root, ask),
    state: 'run',
    result: '',
    at: now,
    ...EXTRA[kind](name, input, root),
  };
}

export function thinkStep({ id, text = '', ms = 0, now = 0 }) {
  return {
    id,
    kind: 'think',
    tool: 'think',
    title: 'Thought',
    state: 'ok',
    result: cut(text.trim(), 2000),
    at: now,
    ms,
  };
}

const OUT_FILE = /Output is being written to: (?<file>[^\n]+?\.output)/u;

function outFileOf(text, task) {
  const file = OUT_FILE.exec(text)?.groups.file.trim();
  return file?.endsWith(`${task}.output`) ? file : null;
}

const exitOf = (text, failed) => {
  const code = /^Exit code (?<code>\d+)/u.exec(text)?.groups.code;
  return code === undefined ? (failed ? null : 0) : Number(code);
};

const FINISH = {
  look: (step, { text }) => {
    step.result = cut(text, OUT_HEAD);
    step.tokens = Math.ceil(text.length / CHARS_A_TOKEN);
  },
  run: (step, { text, extra, failed }) => {
    const out = extra && typeof extra === 'object' ? [extra.stdout, extra.stderr].filter(Boolean).join('\n') : text;
    step.out = outputOf(out.replace(/^Exit code \d+\n?/u, ''));
    step.exit = exitOf(text, failed);
    if (extra?.interrupted) {
      step.exit = null;
    }
    if (extra?.backgroundTaskId) {
      step.cmd = { ...step.cmd, bg: true };
      step.task = extra.backgroundTaskId;
      step.out = outputOf('');
      step.exit = null;
      step.outFile = outFileOf(text, extra.backgroundTaskId);
    }
  },
  read: (step, { text, extra, failed }) => {
    const lines = extra?.file?.numLines;
    if (typeof lines === 'number') {
      step.lines = lines;
    }
    step.result = failed ? cut(text) : '';
  },
  edit: (step, { text, extra, failed }) => {
    if (Array.isArray(extra?.structuredPatch) && extra.structuredPatch.length > 0) {
      step.edit = { mode: step.edit?.mode ?? 'edit', ...fromPatch(extra.structuredPatch) };
    }
    step.result = failed ? cut(text) : '';
  },
  helper: (step, { text, extra, failed }) => {
    const helper = step.helper ?? helperOf({});
    if (extra?.status === 'async_launched' || extra?.isAsync === true) {
      step.helper = { ...helper, bg: true, task: helper.task, id: extra.agentId ?? null };
      step.state = 'run';
      return;
    }
    step.helper = {
      ...helper,
      state: failed ? 'fail' : 'ok',
      report: cut(text.trim(), REPORT_MAX),
      tools: Number(extra?.totalToolUseCount) || helper.tools,
      tokens: Number(extra?.totalTokens) || helper.tokens,
      ms: Number(extra?.totalDurationMs) || helper.ms,
    };
  },
};

export function finishStep(step, block, { extra = null, now = 0 } = {}) {
  const text = resultText(block.content);
  const failed = block.is_error === true;
  step.state = failed ? 'fail' : 'ok';
  step.ms = step.at ? Math.max(0, now - step.at) : 0;
  if (Object.hasOwn(FINISH, step.kind)) {
    FINISH[step.kind](step, { text, extra, failed });
  } else {
    step.result = cut(text);
  }
  return step;
}

const UNDONE = new Set(['fail', 'refused', 'stopped']);

export function changedFiles(items) {
  const files = new Map();
  const add = (step) => {
    if (step.kind === 'edit' && !UNDONE.has(step.state) && step.file) {
      const had = files.get(step.file) ?? { file: step.file, added: 0, removed: 0, made: false };
      files.set(step.file, {
        file: step.file,
        added: had.added + (step.edit?.added ?? 0),
        removed: had.removed + (step.edit?.removed ?? 0),
        made: had.made || step.edit?.mode === 'new',
      });
    }
    for (const inner of step.helper?.steps ?? []) {
      add(inner);
    }
  };
  for (const item of items) {
    for (const step of item.kind === 'work' ? item.steps : []) {
      add(step);
    }
  }
  return [...files.values()];
}
