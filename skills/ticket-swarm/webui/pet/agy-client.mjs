const VERSION = 1;

export function agyClient(child, { onUpdate, onAsk }) {
  const waiting = new Map();
  let last = 0;

  const write = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

  function call(method, params) {
    last += 1;
    const id = last;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      write({ id, method, params });
    });
  }

  function settle({ id, result, error }) {
    const wait = waiting.get(id);
    waiting.delete(id);
    if (error) {
      wait?.reject(new Error(String(error.data?.message ?? error.message ?? 'Antigravity refused the request.')));
    } else {
      wait?.resolve(result ?? {});
    }
  }

  function read(message) {
    if (message.method === 'session/update') {
      onUpdate(message.params?.update ?? {});
    } else if (message.method === 'session/request_permission') {
      onAsk(message.id, message.params ?? {});
    } else if (message.method === undefined) {
      settle(message);
    } else if (message.id !== undefined) {
      write({ id: message.id, error: { code: -32_601, message: 'The chat does not do this.' } });
    }
  }

  return {
    read,
    call,
    fail: (reason) => {
      for (const { reject } of waiting.values()) {
        reject(new Error(reason));
      }
      waiting.clear();
    },
    hello: () =>
      call('initialize', {
        protocolVersion: VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'delamain', version: '1' },
      }),
    notify: (method, params) => write({ method, params }),
    pick: (id, optionId) =>
      write({ id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } }),
  };
}
