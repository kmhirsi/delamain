#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { draftFor, scripted, wordsOfTurn } from './script.mjs';

const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const live = after('--input-format') === 'stream-json';
const session = 'stand-in-session';
const ANSWER =
  'Stand-in agent: nothing was changed. The journeys press this control on a demo repo with no real agent.';

export function sampleOf(schema) {
  if (!schema || typeof schema !== 'object') {
    return null;
  }
  if (schema.enum) {
    return schema.enum[0];
  }
  switch (schema.type) {
    case 'object':
      return Object.fromEntries(
        (schema.required ?? Object.keys(schema.properties ?? {})).map((key) => [
          key,
          sampleOf(schema.properties?.[key]),
        ]),
      );
    case 'array':
      return [];
    case 'string':
      return '';
    case 'boolean':
      return true;
    case 'number':
    case 'integer':
      return 0;
    default:
      return null;
  }
}

const schemaArg = after('--json-schema');
const schema = (() => {
  try {
    return schemaArg ? JSON.parse(schemaArg) : null;
  } catch {
    return null;
  }
})();

const line = (event) => process.stdout.write(`${JSON.stringify({ ...event, session_id: session })}\n`);

const PROPOSE = 'mcp__swarm-home__propose';
const REPORT = 'mcp__swarm-home__report_audit';
let turns = 0;

function turn(text = '') {
  turns += 1;
  const draft = draftFor(wordsOfTurn(text), scripted());
  const said = draft?.say ?? ANSWER;
  if (draft) {
    const use = {
      type: 'tool_use',
      id: `toolu_standin_${process.pid}_${turns}`,
      name: draft.report ? REPORT : PROPOSE,
      input: draft.report ?? draft.propose,
    };
    line({ type: 'assistant', message: { id: `msg_draft_${turns}`, role: 'assistant', content: [use] } });
    const done = { type: 'tool_result', tool_use_id: use.id, content: 'It is in the chat.' };
    line({ type: 'user', message: { role: 'user', content: [done] } });
  }
  line({
    type: 'assistant',
    message: { id: `msg_say_${turns}`, role: 'assistant', content: [{ type: 'text', text: said }] },
  });
  line({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 20,
    num_turns: 1,
    result: said,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...(schema ? { structured_output: sampleOf(schema) } : {}),
  });
}

line({ type: 'system', subtype: 'init', tools: [], model: after('--model') ?? 'stand-in' });
if (live) {
  const input = createInterface({ input: process.stdin });
  input.on('close', () => process.exit(0));
  input.on('line', (text) => {
    if (text.includes('"swarm":"close"')) {
      process.exit(0);
    }
    if (text.includes('"type":"user"')) {
      turn(text);
    }
  });
} else {
  turn();
}
