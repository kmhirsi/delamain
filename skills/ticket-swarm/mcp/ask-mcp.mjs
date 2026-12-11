#!/usr/bin/env node
// A stdio MCP server for `claude -p --permission-prompt-tool`: each permission prompt becomes a decision of
// the Web UI, and the owner's answer goes back to Claude Code. Its `ask` tool is the question tool of the
// Orchestrator and the chats on every Provider: the question shows as a pop-up and in the Inbox.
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
import { createRequest, interactiveSession, waitForAnswer } from '../runner/commands/ask.mjs';
import { askDir, DEFAULT_TIMEOUT_MIN } from '../runner/pause/decisions.mjs';
import { readJson } from '../runner/files.mjs';

/** The name and tools of this server live with the Runner, so a Provider can start it without importing it. */
export { SERVER, PROMPT_TOOL };
export const PROMPT_OPTIONS = ['Allow once', 'Always allow', 'Deny'];

/** Claude Code's own question tool: a headless turn cannot show it, so its permission prompt refuses it. */
export const BUILTIN_QUESTION_TOOL = 'AskUserQuestion';
/** An Orchestrator question takes its safe default after this many minutes; a chat question waits. */
export const ORCH_TIMEOUT_MIN = DEFAULT_TIMEOUT_MIN;
/** `SWARM_ASK_MODE` of a turn: `orch` (the safe default after 30 min) or `chat` (no timeout); else an agent. */
export const ASK_MODES = ['orch', 'chat'];

/** The mark that the question tool gave answer `id` to its call: the Web UI then does not send it again. */
export const takenFile = (dir, id) => path.join(askDir(dir), `${id}.taken`);
/** The mark that the Web UI sent answer `id` to the conversation in a new turn. */
export const deliveredFile = (dir, id) => path.join(askDir(dir), `${id}.delivered`);

/**
 * The ask mode of the turn of `env`: `SWARM_ASK_MODE` when set, else `orch` for a headless turn of the Web UI and
 * `chat` for a session a person watches; null (a swarm agent, which cannot ask) otherwise.
 */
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
// Claude Code checks every tool that changes a file against the `Edit` rules.
const FILE_RULES = { Read: 'Read', Edit: 'Edit', Write: 'Edit', NotebookEdit: 'Edit' };

/**
 * The answer to the permission prompt `req` (`{ tool_name, input }`). `waitAnswer` gets the request and
 * resolves to the owner's label; only "Allow once" and "Always allow" allow. Claude Code's own question tool is
 * refused without asking, in favour of the `ask` tool. The Web UI adds the rule of
 * "Always allow" before it writes that answer. A call whose rule `swarm.allow` holds is not asked again.
 * @param {{ tool_name: string, input: object }} req
 * @param {(req: object) => Promise<string | null | undefined>} waitAnswer
 * @returns {Promise<{ behavior: 'allow', updatedInput: object } | { behavior: 'deny', message: string }>}
 */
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

/** The question, its options and its default of the input `args`; an error text when they do not fit `mode`. */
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

/**
 * The tool result of a question `args` (`{ question, options?, default? }`) in a turn of `mode`. A swarm agent
 * (no mode) cannot ask: it gets an error that tells it to stop with the question as the reason. `waitAnswer`
 * gets `{ question, options, fallback }` and resolves to `{ label, timedOut }`, or null when the call ended.
 * @param {{ question?: string, options?: string[], default?: string }} args
 * @param {{ mode?: string | null, waitAnswer: (q: object) => Promise<{ label: string, timedOut?: boolean } | null> }} how
 * @returns {Promise<{ isError: boolean, text: string }>}
 */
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

/** A file path as a permission rule has it: an absolute one starts with "//". */
function rulePath(file) {
  const posix = file.replaceAll('\\', '/').replace(/^(?<drive>[a-z]):/iu, (_, drive) => `/${drive.toLowerCase()}`);
  return posix.startsWith('/') ? `/${posix}` : posix;
}

/**
 * The permission rule that "Always allow" adds for a call: the exact command, the file, the web domain, else
 * the tool. Null when the input lacks what a shell, file or fetch rule needs, or the command has a "*".
 * @param {string} tool
 * @param {{ command?: string, file_path?: string, notebook_path?: string, url?: string }} input
 */
function ruleFor(tool, input) {
  if (SHELLS.has(tool)) {
    const command = input.command?.trim();
    // A "*" in a rule is a wildcard: it would allow far more than the asked command.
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

/**
 * Ask the owner through the Web UI; "Deny" when no answer comes. A saved rule answers by itself: the running
 * session does not read new rules, and Claude Code matches a compound command by its parts, not as a whole.
 */
function viaWebui(root, key) {
  const dir = path.join(root, '.claude', 'swarm');
  return async ({ tool_name: tool, input }) => {
    const rule = ruleFor(tool, input ?? {});
    if (rule && readJson(configPath(root))?.swarm?.allow?.includes(rule)) {
      return ONCE;
    }
    const text = `Allow ${tool}?\n${JSON.stringify(input ?? {}, null, 2)}`.slice(0, TEXT_MAX);
    // With no rule to add, there is no "Always allow".
    const options = PROMPT_OPTIONS.filter((label) => rule || label !== ALWAYS);
    const fields = { source: 'permission', key, ticket: null, text, options, rule };
    const timeoutMin = DEFAULT_TIMEOUT_MIN;
    const id = createRequest(dir, { ...fields, timeoutMin, tool, input, default: 'Deny' });
    return waitForAnswer(dir, { id, key, timeoutMin, fallback: 'Deny' });
  };
}

/**
 * Ask a question of turn `mode` through the Web UI: a `question` request that the Inbox shows as a pop-up. An
 * Orchestrator question takes its default after 30 min; a chat question has no timeout. The answer given to the
 * call is marked taken; an aborted call leaves it for the Web UI to send on resume.
 */
function questionViaWebui(root, key, mode) {
  const dir = path.join(root, '.claude', 'swarm');
  return async ({ question, options, fallback }, signal) => {
    const timeoutMin = mode === 'chat' ? Infinity : ORCH_TIMEOUT_MIN;
    const fields = { source: 'question', key, ticket: null, text: question, options, mode };
    // `Infinity` is null in JSON: a request with no timeout.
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

/** The calls that still wait, by request id: a `notifications/cancelled` ends the wait of its call. */
const pending = new Map();

/** Answer one JSON-RPC line. A notification (no id) gets nothing. */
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
  // Each prompt waits on its own: the next line must not wait for it.
  createInterface({ input: process.stdin }).on('line', (line) => void answerLine(line, ctx, send));
  // Claude Code closed the pipe: no one waits for an answer.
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
