#!/usr/bin/env node
import '../../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { DRAFT_VIEWS, EDITS_MAX, FILES_MAX, readDraft, TITLE_MAX } from './draft-edits.mjs';
import { ATTACK_SPEC, ATTACK_TOOL, runReported } from './attack-tool.mjs';
import { REPORT, REPORT_SPEC, runReport } from './audit-tool.mjs';
import { NOTES, NOTES_SPEC, runNotes } from './notes-tool.mjs';
import { OFFER_APP, OFFER_APP_SPEC, runOffer } from './run-app-tool.mjs';
import { ACT_SPECS, ACT_TOOLS, runAct } from './app-acts.mjs';
import { APP_SPECS, APP_TOOLS, runApp } from './app-tools.mjs';
import { FINDING_SPECS, FINDING_TOOLS, runFindings } from './finding-tools.mjs';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-home';
export const TOOL = 'show';
export const PROPOSE = 'propose';
export const SHOWN = [
  'inbox',
  'codebase',
  'design',
  'ui',
  'plan',
  'map',
  'agents',
  'git',
  'health',
  'machines',
  'insights',
  'remote',
];
const WHY_MAX = 300;
const ROOT = path.resolve(process.argv[2] ?? '.');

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
  return {
    isError: false,
    text: 'The owner sees a card that opens this view; the page did not move. Go on with your answer.',
  };
}

const FILE_SCHEMA = {
  type: 'object',
  required: ['path'],
  properties: {
    path: { type: 'string', description: 'The file, from the root of the repo, with forward slashes.' },
    edits: {
      type: 'array',
      description: `Up to ${EDITS_MAX} changes to the file as it is on disk, applied in order.`,
      items: {
        type: 'object',
        required: ['old', 'new'],
        properties: {
          old: { type: 'string', description: 'Text that is in the file exactly once.' },
          new: { type: 'string', description: 'The text that replaces it.' },
        },
      },
    },
    text: { type: 'string', description: 'The whole new text, for a file that does not exist yet. Not with "edits".' },
  },
};

export const PROPOSE_SCHEMA = {
  type: 'object',
  required: ['view', 'title', 'files'],
  properties: {
    view: { enum: Object.keys(DRAFT_VIEWS), description: 'The view the change is for.' },
    title: { type: 'string', description: `What changes, in one line of at most ${TITLE_MAX} characters.` },
    files: { type: 'array', description: `1 to ${FILES_MAX} files, each with its changes.`, items: FILE_SCHEMA },
  },
};

export function checkPropose(args, root = ROOT) {
  const draft = readDraft(root, args);
  if (!draft.ok) {
    return { isError: true, text: draft.error };
  }
  const { name } = DRAFT_VIEWS[draft.view];
  return {
    isError: false,
    text: [
      `The owner sees this draft in the chat, with its diff, and marked on the ${name} view. Nothing is written until they accept it there.`,
      'Say in one or two sentences what the draft changes, then stop: do not write the files yourself.',
      'When they ask for a change to it, call this tool again with the whole change: each call starts from the files on disk and replaces the draft before it.',
    ].join(' '),
  };
}

function check(args, tool) {
  if (FINDING_TOOLS.includes(tool)) {
    return runFindings(tool, args);
  }
  if (APP_TOOLS.includes(tool)) {
    return runApp(tool, args);
  }
  if (ACT_TOOLS.includes(tool)) {
    return runAct(tool, args);
  }
  if (tool === REPORT) {
    return runReport(args, ROOT);
  }
  if (tool === NOTES) {
    return runNotes(args, ROOT);
  }
  if (tool === OFFER_APP) {
    return runOffer(args);
  }
  if (tool === ATTACK_TOOL) {
    return runReported(args, ROOT);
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
    description: `Offer the owner a draft of a change to what a view shows, without writing it: ${Object.entries(
      DRAFT_VIEWS,
    )
      .map(([view, { name, files }]) => `${view} (${name}): ${files}`)
      .join(
        '; ',
      )}. The draft shows in the chat with its diff and on the view; the owner accepts it, discards it or asks for a change. Each call carries the whole change against the files on disk.`,
    inputSchema: PROPOSE_SCHEMA,
  },
  ...APP_SPECS,
  ...ACT_SPECS,
  REPORT_SPEC,
  ATTACK_SPEC,
  NOTES_SPEC,
  OFFER_APP_SPEC,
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
