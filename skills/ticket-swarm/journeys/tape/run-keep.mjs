import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { streamEvents } from '../../agent-streams/stream/stream.mjs';
import { contractOf } from '../../webui/model/webui-contract.mjs';
import { ticketDetail } from '../../webui/model/webui-ticket.mjs';
import { swarmExec } from '../../webui/server/webui-control.mjs';
import { scrubText, scrubValue } from './scrub.mjs';

export const ROOT = '{root}';
const RESULT_MAX = 1500;
const TEXT_MAX = 6000;
const TURNS = new Set(['init', 'turn_duration', 'stop_hook_summary', 'compact_boundary']);

const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`);
const clip = (text, most) => (text.length > most ? `${text.slice(0, most)}…` : text);

export function rootRule(root) {
  const [drive, ...rest] = root.split(/[\\/]+/u).filter(Boolean);
  const letter = /^([A-Za-z]):$/u.exec(drive)?.[1];
  const head = letter ? `(?:${letter}:|/${letter}(?=[\\\\/]))` : `/${escaped(drive)}`;
  return new RegExp([head, ...rest.map(escaped)].join(String.raw`[\\/]+`), 'giu');
}

function deep(value, change) {
  if (typeof value === 'string') {
    return change(value);
  }
  if (Array.isArray(value)) {
    return value.map((one) => deep(one, change));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, deep(one, change)]));
  }
  return value;
}

const wordsIn = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n');

function blockOf(block) {
  switch (block.type) {
    case 'text': {
      return [{ type: 'text', text: clip(block.text, TEXT_MAX) }];
    }
    case 'tool_use': {
      return [
        { type: 'tool_use', id: block.id, name: block.name, input: deep(block.input, (t) => clip(t, RESULT_MAX)) },
      ];
    }
    case 'tool_result': {
      const text = clip(wordsIn(block.content), RESULT_MAX);
      return [{ type: 'tool_result', tool_use_id: block.tool_use_id, content: [{ type: 'text', text }] }];
    }
    default: {
      return [];
    }
  }
}

function eventOf(event) {
  const { type, subtype, message, isSidechain, parent_tool_use_id: inside } = event;
  const t = event.timestamp ?? event.written_at;
  if (!t || isSidechain || inside) {
    return [];
  }
  if (type === 'assistant' || type === 'user') {
    const { content } = message;
    const kept = typeof content === 'string' ? clip(content, TEXT_MAX) : content.flatMap((block) => blockOf(block));
    const own = type === 'assistant' ? { id: message.id, model: message.model, stop_reason: message.stop_reason } : {};
    return kept.length > 0 ? [{ type, timestamp: t, message: { role: type, ...own, content: kept } }] : [];
  }
  if (type === 'result') {
    const { is_error, total_cost_usd, duration_ms, structured_output } = event;
    const result = clip(String(event.result ?? ''), TEXT_MAX);
    return [{ type, subtype, timestamp: t, is_error, result, total_cost_usd, duration_ms, structured_output }];
  }
  return type === 'system' && TURNS.has(subtype) ? [{ type, subtype, timestamp: t }] : [];
}

function filesIn(dir, name = '') {
  return readdirSync(path.join(dir, name)).flatMap((one) => {
    const at = path.posix.join(name, one);
    return statSync(path.join(dir, at)).isDirectory() ? filesIn(dir, at) : [at];
  });
}

const linesOf = (events) => events.map((event) => JSON.stringify(event)).join('\n');

const markdownIn = (dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => path.join(dir, name));

export function docsOf(root) {
  const agents = markdownIn(path.join(root, '.claude', 'agents'));
  return Object.fromEntries(
    [path.join(root, 'docs', 'agents', 'pipeline.json'), ...agents].map((file) => [
      path.relative(root, file).replaceAll(path.sep, '/'),
      readFileSync(file, 'utf8'),
    ]),
  );
}

export function logsOf({ root, key }) {
  const swarm = path.join(root, '.claude', 'swarm');
  const text = (name) => readFileSync(path.join(swarm, name), 'utf8');
  const streams = [
    ...filesIn(swarm, key),
    ...filesIn(swarm, 'orch').filter((name) => path.posix.basename(name).startsWith(`${key}-`)),
  ].filter((name) => name.endsWith('.jsonl') && !name.endsWith('.in.jsonl'));
  return {
    ...Object.fromEntries(
      streams.map((name) => [name, linesOf(streamEvents(text(name)).flatMap((event) => eventOf(event)))]),
    ),
    'usage.jsonl': linesOf(streamEvents(text('usage.jsonl'))),
  };
}

async function ticketsOf({ root, key, exec, state }) {
  const found = {};
  for await (const n of Object.keys(state.tickets)) {
    const { brief, diff } = await ticketDetail({ root, key, n, exec });
    found[n] = { issue: { n: Number(n), title: brief.title, body: brief.body, planned: brief.model }, diff };
  }
  return found;
}

function cleaner({ root, rules }) {
  const own = rootRule(root);
  return (value) =>
    scrubValue(
      deep(value, (text) => text.replaceAll(own, ROOT)),
      rules,
    );
}

function cleanLines(text, clean) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.stringify(clean(JSON.parse(line))))
    .join('\n');
}

export async function keepRun({ root, key, rules, exec = swarmExec(root) }) {
  const clean = cleaner({ root, rules });
  const state = JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', `${key}.json`), 'utf8'));
  const files = Object.fromEntries(
    Object.entries(logsOf({ root, key })).map(([name, text]) => [scrubText(name, rules), cleanLines(text, clean)]),
  );
  const parent = Number(/^p(?<n>\d+)$/u.exec(key)?.groups.n);
  return {
    key,
    parent,
    state: clean(state),
    files,
    docs: clean(docsOf(root)),
    tickets: clean(await ticketsOf({ root, key, exec, state })),
    contract: clean(await contractOf(root, parent)),
  };
}
