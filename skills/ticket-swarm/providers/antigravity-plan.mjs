// The read-only Plan session on Antigravity: its command line without turbo, the registration of the plan MCP
// server in the workspace, and the read of its stream.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { streamEvents } from '../agent-streams/stream/stream.mjs';

/** `agy` loads the MCP servers of a workspace from this file only; it has no flag for them. */
const MCP_CONFIG = path.join('.agents', 'mcp_config.json');

const readConfig = (root) => {
  const file = path.join(root, MCP_CONFIG);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

/** The names of the workspace's MCP servers other than `own`; none when the file cannot be read. */
function otherServers(root, own) {
  try {
    return Object.keys((root && readConfig(root)?.mcpServers) || {}).filter((name) => name !== own);
  } catch {
    return [];
  }
}

/**
 * The CLI arguments of one plan turn; the message goes in on stdin. No turbo and no `--mode plan`: the deny rules
 * alone refuse the file-writing tool, every shell command and the repo's other MCP servers.
 */
export function planArgs({ sessionId, model, server, root }) {
  const permissions = {
    allow: ['read_file(*)', `mcp(${server}/*)`],
    deny: [
      'write_file(*)',
      'command(*)',
      'command(regex:.*)',
      ...otherServers(root, server).map((name) => `mcp(${name}/*)`),
    ],
  };
  return [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    ...(sessionId ? ['--conversation', sessionId] : []),
    '--model',
    model,
    '--settings',
    JSON.stringify({ permissions }),
    '--disable-slash-commands',
  ];
}

/** Keep a generated file out of Git, in the repo's own exclude file. */
function exclude(root, file) {
  const git = spawnSync('git', ['rev-parse', '--show-prefix', '--git-path', 'info/exclude'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (git.status !== 0) {
    return;
  }
  const [prefix, target] = git.stdout.split(/\r?\n/u);
  const to = path.resolve(root, target);
  mkdirSync(path.dirname(to), { recursive: true });
  appendFileSync(to, `\n/${prefix}${file.replaceAll('\\', '/')}\n`);
}

/** Add the plan MCP server to the workspace config; its other servers stay. */
export function preparePlan({ root, name, server }) {
  const found = readConfig(root);
  if (JSON.stringify(found?.mcpServers?.[name]) === JSON.stringify(server)) {
    return;
  }
  const file = path.join(root, MCP_CONFIG);
  const config = { ...found, mcpServers: { ...found?.mcpServers, [name]: server } };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  if (!found) {
    exclude(root, MCP_CONFIG);
  }
}

function parsed(value) {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The input of a call of the `tool` of `server`, from a tool step; null for another step. */
function askInput(step, server, tool) {
  const call = step.tool_info?.parameters;
  if (step.tool_name !== 'call_mcp_tool' || call?.ServerName !== server || call.ToolName !== tool) {
    return null;
  }
  const input = parsed(call.Arguments);
  if (!input) {
    return null;
  }
  // A list or an object may come as its JSON text.
  const fields = { ...input };
  for (const key of ['questions', 'lookups', 'outline', 'draft']) {
    if (key in fields) {
      fields[key] = parsed(fields[key]);
    }
  }
  return Array.isArray(fields.questions) ? fields : null;
}

/** The calls of the plan tool and the conversation id of an `agy` stream, each finished step once. */
export function readPlanCalls(text, server, tool) {
  const calls = new Map();
  let sessionId = null;
  for (const e of streamEvents(text)) {
    const step = e.step_update && typeof e.step_update === 'object' ? e.step_update : e;
    sessionId = e.conversation_id ?? step.conversation_id ?? e.result?.conversation_id ?? sessionId;
    if (e.event === 'step_update' && step.state !== 'ACTIVE' && step.state !== 'ERROR') {
      const input = askInput(step, server, tool);
      if (input) {
        calls.set(step.step_index ?? calls.size, input);
      }
    }
  }
  return { rounds: [...calls.values()], sessionId };
}
