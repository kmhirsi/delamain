#!/usr/bin/env node
// A stdio MCP server for the assistant of the Agents view: Claude returns an agent definition or a unit through
// its `propose` tool, not through text. The Web UI reads the tool input from the stream of the turn and checks
// it; the tool only checks its shape.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-agents';
export const TOOL = 'propose';

/** The input schema of the `propose` tool: one agent definition with its run settings, or one unit. */
export const PROPOSE_SCHEMA = {
  type: 'object',
  required: ['kind', 'name'],
  properties: {
    kind: { enum: ['agent', 'unit'] },
    name: { type: 'string', description: 'The name of the agent definition ("swarm-...") or of the unit.' },
    text: { type: 'string', description: 'For an agent: the whole definition file, frontmatter first.' },
    settings: { type: 'object', description: 'For an agent: its run settings. Leave it out with none.' },
    unit: { type: 'object', description: 'For a unit: the profile object.' },
  },
};

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const bad = (text) => ({ isError: true, text });

/**
 * The tool result for the input `args`: an error text when the proposal lacks a part of its kind.
 * @param {{ kind?: unknown, name?: unknown, text?: unknown, settings?: unknown, unit?: unknown }} args
 * @returns {{ isError: boolean, text: string }}
 */
export function checkPropose(args) {
  if (typeof args?.name !== 'string' || !args.name) {
    return bad('Give "name" as a text.');
  }
  if (args.kind === 'agent') {
    if (typeof args.text !== 'string' || !args.text.trim()) {
      return bad('An agent needs "text": the whole definition file.');
    }
    if (args.settings !== undefined && !isObject(args.settings)) {
      return bad('Give "settings" as an object, or leave it out.');
    }
  } else if (args.kind === 'unit') {
    if (!isObject(args.unit)) {
      return bad('A unit needs "unit": the profile object.');
    }
  } else {
    return bad('Give "kind" as "agent" or "unit".');
  }
  return { isError: false, text: 'The owner got the proposal. Say in one or two sentences what it does, then end.' };
}

const TOOLS = [
  {
    name: TOOL,
    description: 'Give the owner one proposal: an agent definition with its run settings, or a unit.',
    inputSchema: PROPOSE_SCHEMA,
  },
];

/** The JSON-RPC answer to one line; null for a notification or a line that is not JSON. */
export const answerLine = toolServer({ name: SERVER, tools: TOOLS, check: checkPropose });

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
