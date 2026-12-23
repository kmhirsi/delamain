#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { FINDING_SPECS, FINDING_TOOLS, runFindings } from './finding-tools.mjs';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-home';
export const TOOL = 'show';
export const PROPOSE = 'propose';
const ASK_MAX = 2000;
export const SHOWN = ['inbox', 'codebase', 'design', 'ui', 'plan', 'map', 'agents', 'health', 'insights'];
const WHY_MAX = 300;
const MAP_FILE = 'docs/MAP.md';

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

export const PROPOSE_SCHEMA = {
  type: 'object',
  required: ['ask'],
  properties: {
    ask: {
      type: 'string',
      description: `What to change on the architecture map of the repo (${MAP_FILE}), in the owner's terms. At most ${ASK_MAX} characters.`,
    },
  },
};

export function checkPropose(args) {
  if (typeof args?.ask !== 'string' || !args.ask.trim() || args.ask.length > ASK_MAX) {
    return { isError: true, text: `Give "ask" as the change to make, at most ${ASK_MAX} characters.` };
  }
  return {
    isError: false,
    text: 'The owner sees a card that drafts this change in the Architecture view. Nothing is written until they accept the draft. Go on with your answer.',
  };
}

function check(args, tool) {
  if (FINDING_TOOLS.includes(tool)) {
    return runFindings(tool, args);
  }
  return tool === PROPOSE ? checkPropose(args) : checkShow(args);
}

const TOOLS = [
  {
    name: TOOL,
    description: 'Point the owner at one view of the Web UI, with one sentence on what is there.',
    inputSchema: SHOW_SCHEMA,
  },
  {
    name: PROPOSE,
    description: `Offer the owner a draft of a change to the architecture map (${MAP_FILE}). Use it instead of editing the map yourself: the draft is marked on the map and written only when the owner accepts it.`,
    inputSchema: PROPOSE_SCHEMA,
  },
  ...FINDING_SPECS,
];

export const answerLine = toolServer({ name: SERVER, tools: TOOLS, check });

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
