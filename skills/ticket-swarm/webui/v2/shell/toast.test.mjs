import '../../../fixtures/view-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const settle = () => new Promise((resolve) => setImmediate(resolve));

const silent = async () => {
  throw new TypeError('Failed to fetch');
};

const buttonOf = (el, words) => {
  const all = (node) => [node, ...node.children.flatMap(all)];
  return all(el).find((node) => node.tagName === 'BUTTON' && node.textContent === words);
};

const STALE = {
  running: false,
  report: true,
  freshness: {
    stamp: { at: '2026-01-05T10:00:00Z', commit: 'a'.repeat(40) },
    places: [{ id: 'home', commits: 1, stories: ['open'], folders: ['src'], log: [{ sha: 'b', subject: 'One' }] }],
  },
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
  'Capture the screens': async () => {
    const { screenNote } = await import('../views/plan/plan-fresh.mjs');
    globalThis.fetch = async () => ({ ok: true, json: async () => STALE });
    screenNote({}, { id: 's1', view: 'home' });
    await settle();
    globalThis.fetch = silent;
    const button = buttonOf(screenNote({}, { id: 's1', view: 'home' }), 'Capture the screens');
    for (const press of button.listeners.get('click')) {
      press({});
    }
    await settle();
  },
};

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
