import { setTimeout as sleep } from 'node:timers/promises';

const SESSION = 'agy-1';

export function acpAgent(child, { paceMs = 0, hear }) {
  const send = (message) => child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let opened = null;

  async function prompt(id, params) {
    hear({ opened, text: params.prompt.map((block) => block.text ?? '').join('\n') });
    await sleep(paceMs);
    const content = { type: 'text', text: 'The notes are kept in `src/store.js`.' };
    send({
      method: 'session/update',
      params: { sessionId: SESSION, update: { sessionUpdate: 'agent_message_chunk', content } },
    });
    send({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10 } } });
  }

  child.stdin.on('data', (data) => {
    for (const line of String(data).trim().split('\n')) {
      const { id, method, params } = JSON.parse(line);
      if (method === 'session/new') {
        opened = params;
        send({ id, result: { sessionId: SESSION } });
      } else if (method === 'session/prompt') {
        void prompt(id, params);
      } else if (id !== undefined && method) {
        send({ id, result: {} });
      }
    }
  });
  child.stdin.on('finish', () => child.emit('close', 0));
}
