import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER } from '../../mcp/home-mcp.mjs';
import { EDIT_TOOLS, isFree, isInside, pathOf, SHELL_TOOLS } from './agy-guard.mjs';
import { lineDiff, newFile } from './pet-diff.mjs';
import { callOf } from './pet-steps.mjs';

const SNAP_MAX = 400_000;
const LATE_MS = 400;
const HIDDEN = new Set(['ask_question', 'manage_task', 'manage_subagents', 'send_message', 'finish']);
const TODO = { done: 'completed', completed: 'completed', in_progress: 'in_progress' };
const OWN_TOOL = `mcp_${SERVER}_`;
const SKILL_FILE = /[\\/]skills[\\/](?<skill>[^\\/]+)[\\/]SKILL\.md$/u;

export function readSnap(file) {
  try {
    if (!file || statSync(file).size > SNAP_MAX) {
      return null;
    }
    const text = readFileSync(file, 'utf8');
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

const first = (args, keys) => keys.map((key) => args?.[key]).find((v) => typeof v === 'string' && v) ?? '';

function parsed(value) {
  if (typeof value !== 'string') {
    return value && typeof value === 'object' ? value : {};
  }
  try {
    return JSON.parse(value) ?? {};
  } catch {
    return {};
  }
}

const read = (p) => {
  const file = pathOf(p);
  const skill = SKILL_FILE.exec(file)?.groups.skill;
  return skill ? ['Skill', { skill }] : ['Read', { file_path: file }];
};

const pairOf = (p) => ({
  old_string: first(p, ['Target', 'TargetContent']),
  new_string: first(p, ['Replacement', 'ReplacementContent']),
});

const edit = (p) => {
  const many = [p.Edits, p.ReplacementChunks].find((list) => Array.isArray(list));
  return many
    ? ['MultiEdit', { file_path: pathOf(p), edits: many.map(pairOf) }]
    : ['Edit', { file_path: pathOf(p), ...pairOf(p) }];
};

const write = (p) => ['Write', { file_path: pathOf(p), content: first(p, ['Content', 'CodeContent', 'Text']) }];

const TOOLS = {
  read_file: read,
  view_file: read,
  list_dir: (p) => ['LS', { path: first(p, ['DirectoryPath', 'Path', 'AbsolutePath']) }],
  grep_search: (p) => ['Grep', { pattern: first(p, ['Query', 'Pattern']) }],
  find_by_name: (p) => ['Glob', { pattern: first(p, ['Pattern', 'Query']) }],
  write_file: write,
  write_to_file: write,
  edit_file: edit,
  replace_file_content: edit,
  multi_replace_file_content: edit,
  search_web: (p) => ['WebSearch', { query: first(p, ['Query', 'query']) }],
  read_url_content: (p) => ['WebFetch', { url: first(p, ['Url', 'URL', 'url']) }],
  call_mcp_tool: (p) => [`mcp__${p?.ServerName ?? 'server'}__${p?.ToolName ?? 'tool'}`, parsed(p?.Arguments)],
  invoke_subagent: (p) => [
    'Agent',
    { description: first(p, ['Role', 'toolSummary']), prompt: first(p, ['Prompt']), subagent_type: p?.TypeName },
  ],
  update_steps: (p) => [
    'TodoWrite',
    {
      todos: (Array.isArray(p?.steps) ? p.steps : []).map((step) => ({
        content: step?.title,
        status: TODO[step?.status] ?? 'pending',
      })),
    },
  ],
};

export const homeTool = (call) => {
  const name = String(call?.name ?? '');
  if (name === 'call_mcp_tool' && call.args?.ServerName === SERVER) {
    return String(call.args.ToolName);
  }
  return name.startsWith(OWN_TOOL) ? name.slice(OWN_TOOL.length) : null;
};

export function toolOf(call, shell) {
  const name = String(call.name ?? 'tool');
  const args = parsed(call.args ?? call.rawInput);
  const own = homeTool(call);
  if (own) {
    return [callOf(own), name === 'call_mcp_tool' ? parsed(args.Arguments) : args];
  }
  if (SHELL_TOOLS.has(name)) {
    const command = first(args, ['CommandLine', 'Command', 'Input']);
    return [shell, { command, ...(args.toolSummary ? { description: args.toolSummary } : {}) }];
  }
  return Object.hasOwn(TOOLS, name) ? TOOLS[name](args) : [name, args];
}

const FILE_LINK = /\[(?:[^\][]|\[[^\]]*\])*\]\((?<url>file:\/\/[^\s()#]+)(?:#L(?<line>\d+)[^\s()]*)?\)/gu;

export function plainLinks(text, root) {
  return text.replaceAll(FILE_LINK, (whole, url, line) => {
    try {
      const file = fileURLToPath(url);
      const name = isInside(root, file) ? path.relative(root, file) : file;
      return `\`${name.replaceAll('\\', '/') || '.'}${line ? `:${line}` : ''}\``;
    } catch {
      return whole;
    }
  });
}

const RAN = /^(?:Duration: [^\n]*\n)?Command [^\n]*\n+(?:Command output:\n?)?(?<out>[\s\S]*)$/u;
const DENIED = /^tool call denied by pre-tool hook:\s*/u;
const KILLED = /terminated by signal or canceled/u;

function textOf(call) {
  const said = (Array.isArray(call.content) ? call.content : []).map((c) => c?.content?.text).filter(Boolean);
  const raw = typeof call.rawOutput === 'string' ? call.rawOutput : call.rawOutput?.output;
  return String(said.join('\n') || raw || '').replaceAll('\r\n', '\n');
}

function resultOf(call, name, shell) {
  const text = textOf(call);
  const failed = call.status === 'failed';
  const code = call.rawOutput?.exit_code;
  if (name !== shell || DENIED.test(text)) {
    return { content: failed ? text.replace(DENIED, '') || 'It failed.' : text, failed, extra: null };
  }
  const out = (RAN.exec(text)?.groups.out ?? text).replace(/\n+$/u, '');
  const bad = failed || (typeof code === 'number' && code !== 0);
  return {
    content: typeof code === 'number' && code !== 0 ? `Exit code ${code}\n${out}` : out,
    failed: bad,
    extra: { stdout: out, stderr: '', interrupted: KILLED.test(text) },
  };
}

function patchOf(before, after, call) {
  if (after !== null && after !== before) {
    return before === null ? { mode: 'new', ...newFile(after) } : { mode: 'edit', ...lineDiff(before, after) };
  }
  const diff = (call.content ?? []).find((c) => c?.type === 'diff');
  if (!diff) {
    return null;
  }
  return diff.oldText
    ? { mode: 'edit', ...lineDiff(diff.oldText, diff.newText ?? '', { numbered: false }) }
    : { mode: 'new', ...newFile(diff.newText ?? '') };
}

const starts = (type, more = {}) => ({
  type: 'stream_event',
  event: { type: 'content_block_start', content_block: { type, ...more } },
});

export function agySteps({
  root = '',
  emit,
  now = Date.now,
  snapshot = readSnap,
  shell = process.platform === 'win32' ? 'PowerShell' : 'Bash',
  outputOf = () => null,
  mode = () => 'default',
  onUnasked = () => {},
}) {
  const calls = new Map();
  const places = new Map();
  const helpers = [];
  const asked = new Set();
  let said = '';
  let thought = '';
  let since = now();
  let n = 0;

  const messageId = () => {
    n += 1;
    return `agy-${since}-${n}`;
  };

  function closeText() {
    if (thought.trim()) {
      emit({
        type: 'assistant',
        thinking_duration_ms: Math.max(0, now() - since),
        message: { id: messageId(), content: [{ type: 'thinking', thinking: thought.trim() }] },
      });
    }
    if (said.trim()) {
      emit({
        type: 'assistant',
        message: { id: messageId(), content: [{ type: 'text', text: plainLinks(said.trim(), root) }] },
      });
    }
    thought = '';
    said = '';
    since = now();
  }

  const taskIdOf = (id) => (places.has(id) ? `task-${places.get(id)}` : id);

  function toBackground(late) {
    for (const [id, call] of calls) {
      const waits = call.name !== shell || call.parent || call.task || call.done || !call.at;
      if (!waits && (late || now() - call.at > call.wait + LATE_MS)) {
        call.task = taskIdOf(id);
        emit({
          type: 'user',
          tool_use_result: { backgroundTaskId: call.task },
          message: { content: [{ type: 'tool_result', tool_use_id: id, content: '' }] },
        });
        emit({
          type: 'system',
          subtype: 'task_started',
          task_id: call.task,
          task_type: 'local_bash',
          tool_use_id: id,
          description: call.input.description ?? call.input.command,
          output_file: outputOf(call.task),
        });
      }
    }
  }

  function helperOf(chat) {
    const known = helpers.find((helper) => helper.chat === chat);
    if (known) {
      return known;
    }
    const free = helpers.find((helper) => !helper.chat && !helper.done);
    if (free) {
      free.chat = chat;
    }
    return free ?? null;
  }

  const progress = (helper, description) =>
    emit({
      type: 'system',
      subtype: 'task_progress',
      task_id: helper.id,
      description,
      usage: { tool_uses: helper.tools, duration_ms: now() - helper.at },
    });

  function endHelper(helper) {
    if (!helper.done) {
      const status = helper.stopped && !helper.report ? 'killed' : 'completed';
      helper.done = true;
      emit({
        type: 'system',
        subtype: 'task_notification',
        task_id: helper.id,
        status,
        summary: helper.report,
        summary_is_report: true,
        usage: { tool_uses: helper.tools, duration_ms: now() - helper.at },
      });
    }
  }

  function begin(call) {
    const id = call.toolCallId;
    const had = calls.get(id);
    if (had) {
      return had;
    }
    const cut = id.lastIndexOf(':');
    const helper = cut > 0 ? helperOf(id.slice(0, cut)) : null;
    const [name, input] = toolOf(call, shell);
    const file = EDIT_TOOLS.has(call.name) ? path.resolve(root, input.file_path) : '';
    const entry = {
      name,
      input,
      file,
      tool: call.name,
      hidden: HIDDEN.has(call.name) || (cut > 0 && !helper),
      before: file ? snapshot(file) : null,
      mode: mode(),
      wait: Number(call.args?.WaitMsBeforeAsync) || 0,
      at: 0,
      parent: helper?.id ?? null,
      done: false,
    };
    calls.set(id, entry);
    if (entry.hidden) {
      return entry;
    }
    if (helper) {
      helper.tools += 1;
    } else {
      emit(starts('tool_use', { name }));
    }
    emit({
      type: 'assistant',
      ...(helper ? { parent_tool_use_id: helper.id } : {}),
      message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] },
    });
    if (helper) {
      progress(helper, '');
    }
    return entry;
  }

  function launch(id, entry) {
    helpers.push({ id, chat: null, tools: 0, at: now(), report: '', done: false });
    emit({
      type: 'user',
      tool_use_result: { status: 'async_launched' },
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: '' }] },
    });
    emit({
      type: 'system',
      subtype: 'task_started',
      task_id: id,
      task_type: 'local_agent',
      tool_use_id: id,
      description: entry.input.description,
      is_backgrounded: true,
    });
  }

  function endTask(call, entry) {
    const { exit_code: code } = call.rawOutput ?? {};
    const status =
      KILLED.test(textOf(call)) || typeof code !== 'number' ? 'killed' : code === 0 ? 'completed' : 'failed';
    emit({
      type: 'system',
      subtype: 'task_notification',
      task_id: entry.task,
      status,
      summary: typeof code === 'number' ? `exit code ${code}` : '',
      duration_ms: now() - entry.at,
    });
  }

  const mustAsk = ({ tool, mode: then, file }) =>
    then !== 'auto' &&
    (SHELL_TOOLS.has(tool) || (EDIT_TOOLS.has(tool) && (then !== 'acceptEdits' || !isFree(root, file))));

  function finish(call, entry) {
    const id = call.toolCallId;
    if (entry.done) {
      return;
    }
    entry.done = true;
    if (call.status === 'completed' && mustAsk(entry) && !asked.has(id)) {
      onUnasked(entry);
    }
    if (entry.hidden) {
      return;
    }
    if (entry.task) {
      endTask(call, entry);
      return;
    }
    if (entry.name === 'Agent' && call.status === 'completed') {
      launch(id, entry);
      return;
    }
    const { content, failed, extra } = resultOf(call, entry.name, shell);
    emit({
      type: 'user',
      ...(extra ? { tool_use_result: extra } : {}),
      message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: failed }] },
    });
    const patch = entry.file && !failed ? patchOf(entry.before, snapshot(entry.file), call) : null;
    if (patch) {
      emit({ type: 'pet/patch', id, edit: patch });
    }
  }

  function onCall(call) {
    if (!calls.has(call.toolCallId) && !call.toolCallId.includes(':')) {
      closeText();
      toBackground(false);
    }
    const entry = begin(call);
    if (call.status === 'in_progress') {
      entry.at ||= now();
    }
    if (call.status === 'completed' || call.status === 'failed') {
      finish(call, entry);
    }
  }

  const ON = {
    agent_message_chunk: ({ content }) => {
      if (!said) {
        closeText();
        toBackground(true);
        emit(starts('text'));
      }
      said += content?.text ?? '';
      emit({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: content?.text ?? '' } },
      });
    },
    agent_thought_chunk: ({ content }) => {
      if (!thought) {
        if (said) {
          closeText();
        }
        toBackground(true);
        emit(starts('thinking'));
      }
      thought += content?.text ?? '';
    },
    tool_call: onCall,
    tool_call_update: onCall,
    usage_update: ({ used, size }) => {
      closeText();
      emit({ type: 'pet/context', used, window: size });
    },
  };

  function helperEvent(line) {
    const helper = helperOf(line.chat);
    if (!helper) {
      return;
    }
    const id = `${line.chat}:${line.id}`;
    if (line.event === 'Stop') {
      endHelper(helper);
    } else if (line.tool === 'send_message') {
      helper.report = plainLinks(first(line.args, ['Message']), root) || helper.report;
    } else if (line.event === 'PreToolUse') {
      begin({ toolCallId: id, name: line.tool, args: line.args });
    } else if (calls.has(id) && !calls.get(id).at) {
      const { name, hidden, done } = calls.get(id);
      calls.get(id).done = true;
      if (!hidden && !done) {
        emit({
          type: 'user',
          ...(name === shell ? { tool_use_result: { stdout: '' } } : {}),
          message: {
            content: [
              { type: 'tool_result', tool_use_id: id, content: line.error ?? '', is_error: Boolean(line.error) },
            ],
          },
        });
      }
    }
  }

  return {
    update: (update) => {
      if (Object.hasOwn(ON, update.sessionUpdate)) {
        ON[update.sessionUpdate](update);
      }
    },
    begin: (call) => {
      closeText();
      return begin(call);
    },
    allow: (id) => asked.add(id),
    guard: (line) => {
      if (line.chat !== line.root) {
        helperEvent(line);
      } else if (line.event === 'PreToolUse') {
        places.set(line.id, line.step);
      }
    },
    working: () =>
      helpers.some((helper) => !helper.done) || [...calls.values()].some((call) => call.task && !call.done),
    chatOf: (id) => helpers.find((helper) => helper.id === id)?.chat ?? null,
    pause: closeText,
    stopping: (id) => helpers.filter((helper) => helper.id === id).forEach((helper) => (helper.stopped = true)),
    end: () => {
      closeText();
      for (const helper of helpers) {
        endHelper(helper);
      }
    },
  };
}
