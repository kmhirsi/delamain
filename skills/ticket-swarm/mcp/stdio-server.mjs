// The JSON-RPC plumbing of a stdio MCP server whose tools only check their input: the plan session's `ask` and
// the Agents view's `propose`. Each server gives its name, its tools and the check of a call.
import { createInterface } from 'node:readline';

/**
 * The line handler of a tool server: the JSON-RPC answer to one line, or null for a notification or a line that
 * is not JSON.
 * @param {{ name: string, tools: object[], check: (args: object) => { isError: boolean, text: string } }} server
 * @returns {(line: string) => object | null}
 */
export function toolServer({ name, tools, check }) {
  const methods = {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name, version: '1.0.0' },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools }),
    'tools/call': ({ arguments: args = {} }) => {
      const { isError, text } = check(args);
      return { content: [{ type: 'text', text }], isError };
    },
  };
  return (line) => {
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
    if (!Object.hasOwn(methods, method)) {
      return { jsonrpc: '2.0', id, error: { code: -32_601, message: `No method ${method}` } };
    }
    return { jsonrpc: '2.0', id, result: methods[method](params) };
  };
}

/** Answer each line of stdin on stdout with `answerLine`, and exit when stdin ends. */
export function serveLines(answerLine) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const reply = answerLine(line);
    if (reply) {
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
