import '../../../fixtures/view-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const silent = async () => {
  throw new TypeError('Failed to fetch');
};

const ACTS = {
  Stop: async () => {
    const { stopJob, watchJobs } = await import('./jobs.mjs');
    watchJobs({ ask: silent });
    assert.equal(await stopJob('one'), false);
  },
  Discard: async () => {
    const { discardRun } = await import('../views/codebase/codebase-runs.mjs');
    await discardRun('map');
  },
};

void test('a run of the map that a plan started ends without a toast: the plan says it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { onJobs, watchJobs } = await import('./jobs.mjs');
  const said = [];
  const job = { id: 'a', kind: 'map', title: 'Map', view: 'codebase', startedAt: '2026-01-01T00:00:00Z' };
  const answers = ['running', 'review'].map((status) => [
    { ...job, status, plan: true },
    { ...job, id: 'b', status, plan: false },
  ]);
  const ask = async () => ({ ok: true, json: async () => ({ jobs: answers.shift() ?? [] }) });
  const heard = () =>
    new Promise((resolve) => {
      const off = onJobs(() => {
        off();
        resolve();
      });
    });
  const first = heard();
  watchJobs({ ask, toast: (one) => said.push(one.head) });
  await first;
  const second = heard();
  t.mock.timers.tick(2000);
  await second;
  assert.deepEqual(said, ['Architecture map drafted']);
});

for (const [name, act] of Object.entries(ACTS)) {
  void test(`${name} says that it did not run when the PC does not answer`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { body } = globalThis.document;
    const real = globalThis.fetch;
    globalThis.fetch = silent;
    t.after(() => {
      globalThis.fetch = real;
      body.replaceChildren();
    });
    await act();
    assert.match(body.textContent, new RegExp(`${name} did not run\\. .*did not answer`, 'u'));
  });
}
