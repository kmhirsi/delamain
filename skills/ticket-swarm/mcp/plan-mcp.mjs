#!/usr/bin/env node
// A stdio MCP server for the plan session (SPEC 5.5): Claude asks the owner through its `ask` tool, not through
// text. The Web UI reads the tool input from the stream of the turn; the tool only checks it.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { TICKET_MODELS } from '../webui/v2/rubric.mjs';

export const SERVER = 'swarm-plan';
export const TOOL = 'ask';
export const PLAN_TOOL = `mcp__${SERVER}__${TOOL}`;

const ids = { type: 'array', items: { type: 'string' } };

/** The input schema of the `ask` tool: one round of questions, the fact lookups and the spec outline. */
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
      description: 'The tickets that the decisions give: the parent and its tickets. Send it with no question left.',
      required: ['title', 'body', 'tickets'],
      properties: {
        title: { type: 'string', description: 'The title of the parent issue.' },
        body: { type: 'string', description: 'The spec: the text of the parent issue.' },
        tickets: {
          type: 'array',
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

/**
 * The tool result for the input `args`: an error text when a question has no id, text or recommended answer.
 * @param {{ questions?: unknown }} args
 * @returns {{ isError: boolean, text: string }}
 */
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

const TOOLS = [{ name: TOOL, description: 'Ask the owner one round of questions.', inputSchema: ASK_SCHEMA }];

const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: protocolVersion ?? '2025-06-18',
    capabilities: { tools: {} },
    serverInfo: { name: SERVER, version: '1.0.0' },
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: TOOLS }),
  'tools/call': ({ arguments: args = {} }) => {
    const { isError, text } = checkAsk(args);
    return { content: [{ type: 'text', text }], isError };
  },
};

/** The JSON-RPC answer to one line; null for a notification or a line that is not JSON. */
export function answerLine(line) {
  let message = null;
  try {
    message = JSON.parse(line);
  } catch {
    return null;
  }
  const { id, method, params = {} } = message ?? {};
  if (id === undefined || id === null) {
    return null;
  }
  if (!Object.hasOwn(METHODS, method)) {
    return { jsonrpc: '2.0', id, error: { code: -32_601, message: `No method ${method}` } };
  }
  return { jsonrpc: '2.0', id, result: METHODS[method](params) };
}

function serve() {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const reply = answerLine(line);
    if (reply) {
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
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
