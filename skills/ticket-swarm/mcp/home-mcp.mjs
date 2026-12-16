#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-home';
export const TOOL = 'show';
export const SHOWN = ['inbox', 'codebase', 'design', 'ui', 'plan', 'map', 'agents', 'health', 'insights'];
const WHY_MAX = 300;

export const SHOW_SCHEMA = {
  type: 'object',
  required: ['view', 'why'],
  properties: {
    view: { enum: SHOWN },
    why: { type: 'string', description: 'One sentence: what the owner finds or does there.' },
  },
};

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

export const answerLine = toolServer({ name: SERVER, tools: TOOLS, check: checkShow });

function isMain() {
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  serveLines(answerLine);
}
