#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { TICKET_MODELS } from '../runner/ladder/rubric.mjs';
import { TILE_IDS, tileRule } from '../webui/plan/plan-tiles.mjs';
import { FINDING_SPECS, FINDING_TOOLS, runFindings } from './finding-tools.mjs';
import { serveLines, toolServer } from './stdio-server.mjs';

export const SERVER = 'swarm-plan';
export const TOOL = 'ask';
export const PLAN_TOOL = `mcp__${SERVER}__${TOOL}`;

const ids = { type: 'array', items: { type: 'string' } };

export const ASK_SCHEMA = {
  type: 'object',
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'question', 'recommended'],
        properties: {
          id: { type: 'string', description: 'A short stable id, such as "storage-format".' },
          question: { type: 'string' },
          recommended: { type: 'string', description: 'The answer you recommend.' },
          options: { type: 'array', items: { type: 'string' } },
          after: { ...ids, description: 'The ids of the decisions this one depends on.' },
          tiles: {
            type: 'array',
            description: `The views the owner should open to answer it, even unasked, each with a one-line why: ${tileRule()}.`,
            items: {
              type: 'object',
              required: ['tile', 'why'],
              properties: { tile: { enum: TILE_IDS }, why: { type: 'string' } },
            },
          },
        },
      },
    },
    lookups: {
      type: 'array',
      description: 'Facts that you look up in the code yourself. Give the answer when you know it.',
      items: {
        type: 'object',
        required: ['id', 'question'],
        properties: { id: { type: 'string' }, question: { type: 'string' }, answer: { type: 'string' }, after: ids },
      },
    },
    outline: {
      type: 'array',
      description: 'The spec outline: each section is done, waits for a question, or is locked.',
      items: {
        type: 'object',
        required: ['title', 'status'],
        properties: { title: { type: 'string' }, status: { enum: ['done', 'waiting', 'locked'] } },
      },
    },
    draft: {
      type: 'object',
      description:
        'The scope that the decisions give, as the parent issue. Send it with no question left. Its tickets come later, after a message headed TICKETS.',
      required: ['title', 'body'],
      properties: {
        title: { type: 'string', description: 'The title of the parent issue.' },
        body: { type: 'string', description: 'The spec: the text of the parent issue.' },
        tickets: {
          type: 'array',
          description: 'The tickets of the parent. Only after a message headed TICKETS, CHANGE or FIX.',
          items: {
            type: 'object',
            required: ['id', 'title', 'body', 'model', 'blockedBy'],
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              body: { type: 'string', description: 'What to build, the acceptance criteria and the test seam.' },
              model: { enum: TICKET_MODELS },
              unit: { type: 'string', description: 'The unit of the pipeline that runs the ticket, if one fits.' },
              why: { type: 'string', description: 'One line: why this planned model.' },
              blockedBy: { ...ids, description: 'The ids of the tickets that must be done first.' },
              files: { ...ids, description: 'The files of the contract that the ticket changes.' },
              screens: { ...ids, description: 'The ids of the approved mockups that the ticket builds.' },
              from: {
                type: 'object',
                description: 'What the ticket comes from.',
                required: ['sections', 'decisions'],
                properties: {
                  sections: { ...ids, description: 'The headings of the spec (the draft body).' },
                  decisions: { ...ids, description: 'The ids of the decisions.' },
                },
              },
            },
          },
        },
      },
    },
  },
};

export function checkAsk(args) {
  const questions = Array.isArray(args?.questions) ? args.questions : null;
  if (!questions) {
    return { isError: true, text: 'Give "questions" as a list (it can be empty).' };
  }
  const bad = questions.find((q) => !q?.id || !(q.question ?? q.text) || typeof q.recommended !== 'string');
  if (bad) {
    return { isError: true, text: 'Each question needs an id, a question and a recommended answer.' };
  }
  return {
    isError: false,
    text: `The owner got ${questions.length} question(s). End your turn now: the answers come in the next message.`,
  };
}

const TOOLS = [
  { name: TOOL, description: 'Ask the owner one round of questions.', inputSchema: ASK_SCHEMA },
  ...FINDING_SPECS,
];

const check = (args, tool) => (FINDING_TOOLS.includes(tool) ? runFindings(tool, args) : checkAsk(args));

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
