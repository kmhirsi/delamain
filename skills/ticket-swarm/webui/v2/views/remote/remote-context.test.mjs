import '../../../../fixtures/view-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seenOf } from '../../shell/pet-context.mjs';

const state = {
  on: true,
  state: 'on',
  steps: [],
  url: 'https://studio-pc.example.ts.net:4401/',
  login: 'sam@example.com',
  machine: 'studio-pc.example.ts.net',
  error: null,
  devices: [],
  awake: { wanted: true, held: true, error: null },
};

const inTurn = (items, job) => items.reduce((done, item) => done.then(() => job(item)), Promise.resolve());
const settle = () => inTurn(Array.from({ length: 20 }), () => new Promise((resolve) => setImmediate(resolve)));

test('the Remote control view draws the switch and tells the agent what it shows', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  globalThis.fetch = async () => ({ ...state, ok: true, status: 200, json: async () => state, repos: [] });
  const { render } = await import('./remote.mjs');
  const el = document.createElement('div');
  document.body.append(el);
  const model = { webui: { remote: { on: true, state: 'on', devices: [] } } };
  const nav = { post: async () => true, go() {} };

  await render(el, model, nav);
  await settle();
  t.mock.timers.tick(3000);
  await settle();
  await render(el, model, nav);
  await settle();

  assert.ok(el.querySelector('[role="switch"]'), 'the view draws the panel');
  const seen = seenOf('remote');
  assert.ok(seen, 'the agent is told about the view');
  assert.match(seen.title, /Remote control/u);
  assert.ok(seen.items.some((item) => item.lines.length > 0));
  el.remove();
  t.mock.timers.tick(3000);
  await settle();
});
