#!/usr/bin/env node
// A stdio MCP server for `claude -p --permission-prompt-tool`: each permission prompt becomes a decision of
// the Web UI, and the owner's answer goes back to Claude Code.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { configPath, repoRoot } from '../../update-gh-board/board.mjs';
import { createRequest, waitForAnswer } from '../runner/ask.mjs';
import { DEFAULT_TIMEOUT_MIN } from '../runner/decisions.mjs';
import { readJson } from '../runner/files.mjs';

export const SERVER = 'swarm-ask';
export const TOOL = 'approve';
export const PROMPT_TOOL = `mcp__${SERVER}__${TOOL}`;
export const PROMPT_OPTIONS = ['Allow once', 'Always allow', 'Deny'];

const [ONCE, ALWAYS] = PROMPT_OPTIONS;
const TEXT_MAX = 2000;
const SHELLS = new Set(['Bash', 'PowerShell']);
// Claude Code checks every tool that changes a file against the `Edit` rules.
const FILE_RULES = { Read: 'Read', Edit: 'Edit', Write: 'Edit', NotebookEdit: 'Edit' };

/**
 * The answer to the permission prompt `req` (`{ tool_name, input }`). `waitAnswer` gets the request and
 * resolves to the owner's label; only "Allow once" and "Always allow" allow. The Web UI adds the rule of
 * "Always allow" before it writes that answer. A call whose rule `swarm.allow` holds is not asked again.
 * @param {{ tool_name: string, input: object }} req
 * @param {(req: object) => Promise<string | null | undefined>} waitAnswer
 * @returns {Promise<{ behavior: 'allow', updatedInput: object } | { behavior: 'deny', message: string }>}
 */
export async function handlePrompt(req, waitAnswer) {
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

const TOOLS = [
  {
    name: TOOL,
    description: 'Ask the owner to allow a tool call.',
    inputSchema: {
      type: 'object',
      properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } },
      required: ['tool_name', 'input'],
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
  'tools/call': async ({ arguments: args = {} }, waitAnswer) => {
    const decision = await handlePrompt(args, waitAnswer);
    return { content: [{ type: 'text', text: JSON.stringify(decision) }] };
  },
};

/** Answer one JSON-RPC line. A notification (no id) gets nothing. */
async function answerLine(line, waitAnswer, send) {
  let message = null;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params = {} } = message;
  if (id === undefined || id === null) {
    return;
  }
  if (!Object.hasOwn(METHODS, method)) {
    send({ jsonrpc: '2.0', id, error: { code: -32_601, message: `No method ${method}` } });
    return;
  }
  send({ jsonrpc: '2.0', id, result: await METHODS[method](params, waitAnswer) });
}

const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function serve() {
  const waitAnswer = viaWebui(repoRoot(), process.env.SWARM_ASK_KEY || 'orch');
  // Each prompt waits on its own: the next line must not wait for it.
  createInterface({ input: process.stdin }).on('line', (line) => void answerLine(line, waitAnswer, send));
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
