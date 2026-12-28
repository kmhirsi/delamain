#!/usr/bin/env node
import '../../update-gh-board/path-only.mjs';
import { realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { configPath, repoRoot } from '../../update-gh-board/board.mjs';
import {
  APPROVE_TOOL,
  ASK_SERVER as SERVER,
  ASK_TOOL,
  PROMPT_TOOL,
  QUESTION_TOOL,
} from '../agent-streams/ask-server/ask-server.mjs';
import {
  createRequest,
  interactiveSession,
  waitForAnswer,
  DEFAULT_TIMEOUT_MIN,
  takenFile,
} from '../runner/interface-decisions.mjs';
import { readJson } from '../runner/interface-files.mjs';

export { SERVER, PROMPT_TOOL };
export const PROMPT_OPTIONS = ['Allow once', 'Always allow', 'Deny'];

export const BUILTIN_QUESTION_TOOL = 'AskUserQuestion';
export const ORCH_TIMEOUT_MIN = DEFAULT_TIMEOUT_MIN;
export { deliveredFile, takenFile } from '../runner/interface-decisions.mjs';
export const ASK_MODES = ['orch', 'chat'];

export function askMode(env = process.env) {
  if (ASK_MODES.includes(env.SWARM_ASK_MODE)) {
    return env.SWARM_ASK_MODE;
  }
  if (env.SWARM_HEADLESS) {
    return 'orch';
  }
  return interactiveSession(env) ? 'chat' : null;
}

const [ONCE, ALWAYS] = PROMPT_OPTIONS;
const OPTIONS_MAX = 6;
const TEXT_MAX = 2000;
const SHELLS = new Set(['Bash', 'PowerShell']);
const FILE_RULES = { Read: 'Read', Edit: 'Edit', Write: 'Edit', NotebookEdit: 'Edit' };

export async function handlePrompt(req, waitAnswer) {
  if (req?.tool_name === BUILTIN_QUESTION_TOOL) {
    return { behavior: 'deny', message: `Ask the owner with the tool ${QUESTION_TOOL} instead.` };
  }
  let label = null;
  try {
    label = await waitAnswer(req);
  } catch (error) {
    return { behavior: 'deny', message: `The owner could not be asked: ${error.message}` };
  }
  if (label === ONCE || label === ALWAYS) {
    return { behavior: 'allow', updatedInput: req.input ?? {} };
  }
  return { behavior: 'deny', message: 'The owner did not allow this tool call. Do not work around the refusal.' };
}

const words = (value) => (typeof value === 'string' ? value.trim() : '');

function questionOf(args, mode) {
  const question = words(args?.question);
  if (!question) {
    return { error: 'Give the "question" to ask.' };
  }
  const given = Array.isArray(args?.options) ? [...new Set(args.options.map(words).filter(Boolean))] : [];
  const preset = words(args?.default);
  const options = given.length > 0 ? given.slice(0, OPTIONS_MAX) : [preset || 'OK'];
  if (preset && !options.includes(preset)) {
    return { error: 'The "default" must be one of the "options".' };
  }
  if (mode === 'orch' && !preset && options.length > 1) {
    return { error: 'Give a safe "default", one of the "options": it is taken after 30 minutes with no answer.' };
  }
  return { question: question.slice(0, TEXT_MAX), options, fallback: preset || options[0] };
}

export async function handleQuestion(args, { mode, waitAnswer }) {
  if (!ASK_MODES.includes(mode)) {
    const asked = words(args?.question);
    const reason = asked ? ` Give this as the reason: ${asked}` : '';
    return {
      isError: true,
      text: `Swarm agents cannot ask: no one answers during a run. Stop your ticket now.${reason}`,
    };
  }
  const q = questionOf(args, mode);
  if (q.error) {
    return { isError: true, text: q.error };
  }
  let answer = null;
  try {
    answer = await waitAnswer(q);
  } catch (error) {
    return { isError: true, text: `The owner could not be asked: ${error.message}` };
  }
  if (!answer) {
    return { isError: true, text: 'No answer yet. End your turn: the answer comes in the next message.' };
  }
  if (answer.timedOut) {
    return {
      isError: false,
      text: `No answer in ${ORCH_TIMEOUT_MIN} minutes: take the safe default "${answer.label}".`,
    };
  }
  return { isError: false, text: `The owner answered: "${answer.label}".` };
}

function rulePath(file) {
  const posix = file.replaceAll('\\', '/').replace(/^(?<drive>[a-z]):/iu, (_, drive) => `/${drive.toLowerCase()}`);
  return posix.startsWith('/') ? `/${posix}` : posix;
}

function ruleFor(tool, input) {
  if (SHELLS.has(tool)) {
    const command = input.command?.trim();
    return command && !/[\n*]/u.test(command) ? `${tool}(${command})` : null;
  }
  if (Object.hasOwn(FILE_RULES, tool)) {
    const file = input.file_path ?? input.notebook_path;
    return file ? `${FILE_RULES[tool]}(${rulePath(file)})` : null;
  }
  if (tool === 'WebFetch') {
    const host = URL.parse(input.url ?? '')?.hostname;
    return host ? `WebFetch(domain:${host})` : null;
  }
  return /^[\w-]+$/u.test(tool) ? tool : null;
}

function viaWebui(root, key) {
  const dir = path.join(root, '.claude', 'swarm');
  return async ({ tool_name: tool, input }) => {
    const rule = ruleFor(tool, input ?? {});
    if (rule && readJson(configPath(root))?.swarm?.allow?.includes(rule)) {
      return ONCE;
    }
    const text = `Allow ${tool}?\n${JSON.stringify(input ?? {}, null, 2)}`.slice(0, TEXT_MAX);
    const options = PROMPT_OPTIONS.filter((label) => rule || label !== ALWAYS);
    const fields = { source: 'permission', key, ticket: null, text, options, rule };
    const timeoutMin = DEFAULT_TIMEOUT_MIN;
    const id = createRequest(dir, { ...fields, timeoutMin, tool, input, default: 'Deny' });
    return waitForAnswer(dir, { id, key, timeoutMin, fallback: 'Deny' });
  };
}

function questionViaWebui(root, key, mode) {
  const dir = path.join(root, '.claude', 'swarm');
  return async ({ question, options, fallback }, signal) => {
    const timeoutMin = mode === 'chat' ? Infinity : ORCH_TIMEOUT_MIN;
    const fields = { source: 'question', key, ticket: null, text: question, options, mode };
    const id = createRequest(dir, { ...fields, timeoutMin, default: fallback });
    const end = Date.now() + timeoutMin * 60e3;
    const label = await waitForAnswer(dir, { id, key, timeoutMin, fallback, signal });
    if (label === null || signal?.aborted) {
      return null;
    }
    writeFileSync(takenFile(dir, id), new Date().toISOString());
    return { label, timedOut: Date.now() >= end };
  };
}

const TOOLS = [
  {
    name: APPROVE_TOOL,
    description: 'Ask the owner to allow a tool call.',
    inputSchema: {
      type: 'object',
      properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
      required: ['tool_name', 'input'],
    },
  },
  {
    name: ASK_TOOL,
    description:
      'Ask the owner a question and wait for the answer. Use it whenever you need a decision: never ask in text ' +
      'or with another question tool. Give the options and a safe default. If the call fails or times out, end ' +
      'your turn: the answer comes in the next message.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' }, description: 'The answers the owner can pick.' },
        default: { type: 'string', description: 'The safe answer, one of the options.' },
      },
      required: ['question'],
    },
  },
];

const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: protocolVersion ?? '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: SERVER, version: '1.0.0' },
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': async ({ name, arguments: args = {} }, ctx) => {
    if (name === ASK_TOOL) {
      const waitAnswer = (q) => ctx.waitQuestion(q, ctx.signal);
      const { isError, text } = await handleQuestion(args, { mode: ctx.mode, waitAnswer });
      return { content: [{ type: 'text', text }], isError };
    }
    const decision = await handlePrompt(args, ctx.waitAnswer);
    return { content: [{ type: 'text', text: JSON.stringify(decision) }] };
  },
};

const pending = new Map();

async function answerLine(line, ctx, send) {
  let message = null;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  if (id === undefined || id === null) {
    if (method === 'notifications/cancelled') {
      pending.get(params.requestId)?.abort();
    }
    return;
  }
  if (!Object.hasOwn(METHODS, method)) {
    send({ jsonrpc: '2.0', id, error: { code: -32_601, message: `No method ${method}` } });
    return;
  }
  const abort = new AbortController();
  pending.set(id, abort);
  try {
    const result = await METHODS[method](params, { ...ctx, signal: abort.signal });
    if (!abort.signal.aborted) {
      send({ jsonrpc: '2.0', id, result });
    }
  } finally {
    pending.delete(id);
  }
}

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function serve() {
  const root = repoRoot();
  const key = process.env.SWARM_ASK_KEY || 'orch';
  const mode = askMode();
  const ctx = { mode, waitAnswer: viaWebui(root, key), waitQuestion: questionViaWebui(root, key, mode) };
  createInterface({ input: process.stdin }).on('line', (line) => void answerLine(line, ctx, send));
  process.stdin.on('end', () => process.exit(0));
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  serve();
}
