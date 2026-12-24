import path from 'node:path';
import { listProviders, getProvider } from '../../providers/index.mjs';
import { changedMs, listFiles } from '../../runner/interface-files.mjs';
import { toolOf } from '../pet/agy-steps.mjs';
import { stepOf } from '../pet/pet-steps.mjs';
import { ActionError, reply } from '../server/webui-http.mjs';
import { transcriptOf } from './webui-transcripts.mjs';

const STEPS_MAX = 40;
const HIDDEN = new Set(['StructuredOutput', 'TodoWrite', 'ToolSearch', 'update_steps', 'finish']);
const SIZE = / \((?:\d+ lines?|\+\d+ −\d+)\)$/u;
const TREE = /\.claude\/worktrees\/[^/\s]+\//gu;
const MOVED = /^\s*(?:cd|Set-Location)\s+(?:"[^"]*"|'[^']*'|[^\s;&]+)\s*(?:&&|;)\s*/u;

function checked({ key, n, role, at }) {
  const good =
    /^\w[\w-]*$/u.test(key ?? '') &&
    /^[1-9]\d{0,8}$/u.test(String(n)) &&
    /^[a-z]+$/u.test(role ?? '') &&
    (at === null || /^[a-z\d-]+$/u.test(at));
  if (!good) {
    throw new ActionError('The steps need a run, a ticket number and a role.');
  }
}

function streamFile({ root, key, n, role, at = null }) {
  const dir = path.join(root, '.claude', 'swarm', key);
  const name = new RegExp(String.raw`^${n}-${role}(?:-[a-z\d-]+)?(?:\.\d+)?\.jsonl$`, 'u');
  return (
    listFiles(dir)
      .filter((file) => name.test(file) && (at === null || file.includes(`-${at}`)))
      .map((file) => path.join(dir, file))
      .toSorted((a, b) => changedMs(b) - changedMs(a))[0] ?? null
  );
}

function transcript(file) {
  const reads = listProviders().map((id) => transcriptOf(file, getProvider({}, id)));
  return reads.toSorted((a, b) => b.messages.length - a.messages.length)[0];
}

const PLAIN = /^[A-Z]|^mcp__/u;

function callOf({ name, input }) {
  const [own, args] = PLAIN.test(name) ? [name, input] : toolOf({ name, args: input?.parameters ?? input }, 'Bash');
  const { command } = args ?? {};
  return { name: own, input: typeof command === 'string' ? { ...args, command: command.replace(MOVED, '') } : args };
}

const whole = (input) => Object.values(input ?? {}).every((v) => typeof v !== 'string' || !v.endsWith('…'));

function lineOf({ tool, t }, root) {
  const call = callOf(tool);
  const step = stepOf(call, { root });
  const { added, removed } = whole(call.input) ? (step.edit ?? {}) : {};
  const title = step.title.replace(SIZE, '');
  const file = typeof step.file === 'string' && title.endsWith(step.file) ? step.file : null;
  return {
    kind: step.kind,
    title: file ? `${title.slice(0, -file.length)}${file.split('/').at(-1)}` : title.replaceAll(TREE, ''),
    ...(file && { file: file.replaceAll(TREE, '') }),
    ...(t && { t }),
    ...(added > 0 && { added }),
    ...(removed > 0 && { removed }),
  };
}

export function stepsOf({ root, key, n, role, at = null }) {
  checked({ key, n, role, at });
  const file = streamFile({ root, key, n, role, at });
  if (!file) {
    return { busy: false, steps: [] };
  }
  const { busy, messages } = transcript(file);
  const calls = messages.filter((m) => m.kind === 'tool' && !HIDDEN.has(m.tool.name));
  return { busy, total: calls.length, steps: calls.slice(-STEPS_MAX).map((m) => lineOf(m, root)) };
}

export function stepsRoute({ root }) {
  return ({ res, url }) => {
    const [key, n, role, at] = ['key', 'n', 'role', 'at'].map((name) => url.searchParams.get(name));
    try {
      reply(res, 200, stepsOf({ root, key, n, role, at }));
    } catch (error) {
      reply(res, error.name === 'ActionError' ? 400 : 500, { error: error.message });
    }
  };
}
