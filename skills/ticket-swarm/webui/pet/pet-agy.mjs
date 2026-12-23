import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { antigravityProvider, capEffort, MODEL_MAP, orchPermissions } from '../../providers/antigravity.mjs';
import { lineDiff, newFile } from './pet-diff.mjs';

export const AGY_MODELS = Object.values(MODEL_MAP);
export const AGY_MODES = ['plan', 'auto'];
const SNAP_MAX = 400_000;
const READ_ONLY = { allow: ['read_file(*)'], deny: ['write_file(*)', 'command(*)', 'command(regex:.*)'] };

export function agyArgs({ settings, conversation = null, allow = [] }) {
  const acts = settings.mode === 'auto';
  const effort = capEffort(settings.effort, settings.model);
  return [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    ...(conversation ? ['--conversation', conversation] : []),
    '--model',
    settings.model,
    ...(effort ? ['--effort', effort] : []),
    ...(acts ? ['--dangerously-skip-permissions'] : []),
    '--settings',
    JSON.stringify(
      acts ? { toolPermission: 'always-proceed', permissions: orchPermissions(allow) } : { permissions: READ_ONLY },
    ),
    '--disable-slash-commands',
  ];
}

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

const FILE_KEYS = ['Path', 'AbsolutePath', 'TargetFile', 'FilePath', 'File'];
const first = (params, keys) =>
  keys.map((key) => params?.[key]).find((value) => typeof value === 'string' && value) ?? '';
const fileOf = (params) => first(params, FILE_KEYS);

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

const read = (p) => ['Read', { file_path: fileOf(p) }];
const edit = (p) => ['Edit', { file_path: fileOf(p) }];
const write = (p) => {
  const content = first(p, ['CodeContent', 'Content', 'Text']);
  return content ? ['Write', { file_path: fileOf(p), content }] : edit(p);
};

const TOOLS = {
  read_file: read,
  view_file: read,
  list_dir: (p) => ['LS', { path: first(p, ['DirectoryPath', ...FILE_KEYS]) }],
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
};

function toolOf(step, shell) {
  const params = step.tool_info?.parameters ?? {};
  const name = String(step.tool_name ?? step.tool_info?.name ?? 'tool');
  if (name === 'run_command') {
    return [shell, { command: first(params, ['CommandLine', 'Command']) }];
  }
  return Object.hasOwn(TOOLS, name) ? TOOLS[name](params) : [name, params];
}

const RAN = /^Command exited with code (?<code>-?\d+)\.\s*(?:Command output:\n?)?(?<out>[\s\S]*)$/u;

function resultOf(step, name) {
  const info = step.tool_info ?? {};
  const failed = step.state === 'ERROR' || Boolean(info.error);
  const error = typeof info.error === 'string' ? info.error : (info.error?.message ?? '');
  const output = typeof info.output === 'string' ? info.output : info.output ? JSON.stringify(info.output) : '';
  const ran = name === 'Bash' || name === 'PowerShell' ? RAN.exec(output) : null;
  if (!ran) {
    return { content: failed ? error || output || 'It failed.' : output, failed, extra: null };
  }
  const code = Number(ran.groups.code);
  const out = ran.groups.out.replaceAll('\r\n', '\n').replace(/\n+$/u, '');
  return {
    content: code === 0 ? out : `Exit code ${code}\n${out}`,
    failed: failed || code !== 0,
    extra: { stdout: out, stderr: '' },
  };
}

function patchOf(before, after) {
  if (after === null || after === before) {
    return null;
  }
  return before === null ? { mode: 'new', ...newFile(after) } : { mode: 'edit', ...lineDiff(before, after) };
}

function priceOf(raw, model) {
  try {
    const stream = antigravityProvider.readStream(JSON.stringify(raw));
    return antigravityProvider.costOf(stream, model, {}).usd;
  } catch {
    return 0;
  }
}

const usageOf = (usage) =>
  usage ? { input_tokens: usage.input_tokens ?? 0, cache_read_input_tokens: usage.cache_read_tokens ?? 0 } : undefined;

export function agyTranslator({
  root = '',
  model = '',
  snapshot = readSnap,
  shell = process.platform === 'win32' ? 'PowerShell' : 'Bash',
} = {}) {
  const open = new Map();
  let text = '';

  const begin = (step) => {
    const id = `agy-${step.conversation_id ?? ''}-${step.step_index}`;
    if (open.has(id)) {
      return { id, events: [] };
    }
    const [name, input] = toolOf(step, shell);
    const file = name === 'Edit' || name === 'Write' ? input.file_path : '';
    open.set(id, { name, file, before: file ? snapshot(path.resolve(root, file)) : null });
    return {
      id,
      events: [
        {
          type: 'stream_event',
          event: { type: 'content_block_start', content_block: { type: 'tool_use', name } },
        },
        { type: 'assistant', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } },
      ],
    };
  };

  const onTool = (step) => {
    const { id, events } = begin(step);
    if (step.state !== 'DONE' && step.state !== 'ERROR') {
      return events;
    }
    const { name, file, before } = open.get(id);
    open.delete(id);
    const { content, failed, extra } = resultOf(step, name);
    const patched = file && !failed ? patchOf(before, snapshot(path.resolve(root, file))) : null;
    return [
      ...events,
      {
        type: 'user',
        ...(extra ? { tool_use_result: extra } : {}),
        message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: failed }] },
      },
      ...(patched ? [{ type: 'pet/patch', id, edit: patched }] : []),
    ];
  };

  const onSays = (step) => {
    const events = [];
    if (typeof step.text_delta === 'string' && step.text_delta) {
      if (!text) {
        events.push({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } });
      }
      text += step.text_delta;
      events.push({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: step.text_delta } },
      });
    }
    if (step.state !== 'DONE') {
      return events;
    }
    const said = text.trim();
    text = '';
    const ms = Math.round((Number(step.duration_seconds) || 0) * 1000);
    events.push({
      type: 'assistant',
      ...(said ? {} : { thinking_duration_ms: ms }),
      message: {
        id: `agy-say-${step.step_index}`,
        content: [said ? { type: 'text', text: said } : { type: 'thinking', thinking: '' }],
        usage: usageOf(step.usage),
      },
    });
    return events;
  };

  return (raw) => {
    if (raw?.event === 'init') {
      return [
        {
          type: 'system',
          subtype: 'init',
          model: raw.init?.model,
          session_id: raw.conversation_id,
          tools: raw.init?.tools ?? [],
          skills: [],
        },
      ];
    }
    if (raw?.event === 'step_update') {
      const step = raw.step_update && typeof raw.step_update === 'object' ? raw.step_update : raw;
      if (step.step_type === 'tool' || step.tool_name) {
        return onTool(step);
      }
      return step.step_type === 'agent_response' ? onSays(step) : [];
    }
    if (raw?.event === 'result') {
      const result = raw.result && typeof raw.result === 'object' ? raw.result : raw;
      const failed = result.status !== 'SUCCESS';
      return [
        {
          type: 'result',
          is_error: failed,
          result: failed ? String(result.error ?? result.response ?? '') : '',
          total_cost_usd: priceOf(raw, model),
        },
      ];
    }
    return [];
  };
}
