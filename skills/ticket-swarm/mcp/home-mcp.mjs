#!/usr/bin/env node
// A stdio MCP server for the chat of the Home view: the agent points the owner at a view through its `show` tool.
// The Web UI reads the tool input from the stream of the turn and shows it as a card with a way to the view; the
// tool only checks its shape, and it changes nothing.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-home';
export const TOOL = 'show';
/** The views the agent can point at: the hash of each is `#<view>`. */
export const SHOWN = ['inbox', 'codebase', 'design', 'ui', 'plan', 'map', 'agents', 'health', 'insights'];
const WHY_MAX = 300;

/** The input schema of the `show` tool: one view, and why the owner should look there. */
export const SHOW_SCHEMA = {
  type: 'object',
  required: ['view', 'why'],
  properties: {
    view: { enum: SHOWN },
    why: { type: 'string', description: 'One sentence: what the owner finds or does there.' },
  },
};

/**
 * The tool result for the input `args`: an error text when it names no view or gives no reason.
 * @param {{ view?: unknown, why?: unknown }} args
 * @returns {{ isError: boolean, text: string }}
 */
export function checkShow(args) {
  if (!SHOWN.includes(args?.view)) {
    return { isError: true, text: `Give "view" as one of: ${SHOWN.join(', ')}.` };
  }
  if (typeof args.why !== 'string' || !args.why.trim() || args.why.length > WHY_MAX) {
    return { isError: true, text: `Give "why" as one sentence of at most ${WHY_MAX} characters.` };
  }
  return { isError: false, text: 'The owner sees a card that opens this view. Go on with your answer.' };
}

const TOOLS = [
  {
    name: TOOL,
    description: 'Point the owner at one view of the Web UI, with one sentence on what is there.',
    inputSchema: SHOW_SCHEMA,
  },
];

/** The JSON-RPC answer to one line; null for a notification or a line that is not JSON. */
export const answerLine = toolServer({ name: SERVER, tools: TOOLS, check: checkShow });

/** Whether this file is the script that node runs, through any link. */
function isMain() {
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false; // No script, or one that does not resolve.
  }
}

if (isMain()) {
  serveLines(answerLine);
}
