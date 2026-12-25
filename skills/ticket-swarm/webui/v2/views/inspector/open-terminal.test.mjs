import { fakeFetch, FakeEl, find, settle } from '../agents/agent-test-dom.mjs';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { takenWords } from '../../shell/toast.mjs';
import { openChat } from './chat.mjs';
import { orchPanel } from './orch-tab.mjs';

globalThis.EventSource = class {
  addEventListener() {}

  close() {}
};

const PAGES = [
  { hostname: 'localhost', words: 'Open in terminal' },
  { hostname: 'studio-pc.example.ts.net', words: 'Open in terminal on your PC' },
];
const goTo = (hostname) => {
  globalThis.location = { hash: '', hostname };
};
const terminalIn = (el) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.startsWith('Open in terminal'));

beforeEach(() => fakeFetch({ 'GET /orch/feed': () => ({ chats: true, live: false, records: [] }) }));
after(() => goTo('localhost'));

for (const [i, { hostname, words }] of PAGES.entries()) {
  test(`on ${hostname} the chat reads ${words}, and the request is the same`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    goTo(hostname);
    const sent = [];
    const inspector = new FakeEl('aside');
    openChat({ inspector, post: (...args) => sent.push(args), redraw: () => {} }, 40 + i);
    t.mock.timers.reset();
    await settle();
    const button = terminalIn(inspector);
    assert.equal(button.textContent, words);
    button.fire('click');
    assert.deepEqual(sent, [['/action', { action: 'terminal', chat: `p${40 + i}` }]]);
  });

  test(`on ${hostname} the orchestrator window reads ${words}, and the request is the same`, async () => {
    goTo(hostname);
    const sent = [];
    const model = { webui: { chats: true, orchestrators: [{ parent: 50 + i, live: false, state: 'ended' }] } };
    const button = terminalIn(orchPanel(50 + i, model, (...args) => sent.push(args)));
    assert.equal(button.textContent, words);
    button.fire('click');
    assert.deepEqual(sent, [['/action', { action: 'terminal', chat: `p${50 + i}` }]]);
    await settle();
  });
}

test('after the press the toast of a remote page says that it opened on the PC', () => {
  goTo('studio-pc.example.ts.net');
  assert.equal(takenWords('terminal'), 'Opened in a terminal on your PC.');
  assert.equal(takenWords('resume'), 'Resumed.');
  goTo('localhost');
  assert.equal(takenWords('terminal'), 'terminal sent.');
});
