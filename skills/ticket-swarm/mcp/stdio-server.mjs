import { createInterface } from 'node:readline';

export function toolServer({ name, tools, check }) {
  const methods = {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: protocolVersion ?? '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name, version: '1.0.0' },
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools }),
    'tools/call': ({ name: tool, arguments: args = {} }) => {
      const { isError, text } = check(args, tool);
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

export function serveLines(answerLine) {
  createInterface({ input: process.stdin }).on('line', (line) => {
    const reply = answerLine(line);
    if (reply) {
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
