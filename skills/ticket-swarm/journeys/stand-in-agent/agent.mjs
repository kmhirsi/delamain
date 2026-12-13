#!/usr/bin/env node
// The agent of the journeys: a stand-in for the `claude` CLI that answers at once, at no cost, and touches nothing.
// A journey puts it on `CLAUDE_BIN`, so each control that starts an agent run can be pressed on the demo repo. It
// speaks the stream-json of Claude Code: one line per event, the last one the result.
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const live = after('--input-format') === 'stream-json';
const session = 'stand-in-session';
const ANSWER =
  'Stand-in agent: nothing was changed. The journeys press this control on a demo repo with no real agent.';

/** The smallest value that fits `schema`: the first choice of an enum, empty text, no items. */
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

function turn() {
  line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: ANSWER }] } });
  line({
    type: 'result',
    subtype: 'success',
    is_error: false,
    duration_ms: 20,
    num_turns: 1,
    result: ANSWER,
    total_cost_usd: 0,
    usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...(schema ? { structured_output: sampleOf(schema) } : {}),
  });
}

line({ type: 'system', subtype: 'init', tools: [], model: after('--model') ?? 'stand-in' });
if (live) {
  const input = createInterface({ input: process.stdin });
  // The app ends the process by closing its input; a process that outlives the app holds the folder of the demo repo.
  input.on('close', () => process.exit(0));
  input.on('line', (text) => {
    if (text.includes('"swarm":"close"')) {
      process.exit(0);
    }
    if (text.includes('"type":"user"')) {
      turn();
    }
  });
} else {
  turn();
}
