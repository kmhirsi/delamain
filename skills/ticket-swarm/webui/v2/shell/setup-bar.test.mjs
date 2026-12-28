import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawSetupBar, shutViews, startsHere } from './setup-bar.mjs';

const setup = (more = {}) => ({
  fresh: false,
  later: false,
  n: 3,
  of: 8,
  name: 'Architecture',
  state: 'next',
  open: [],
  ...more,
});
const model = (more) => ({ webui: { setup: setup(more) } });

function bar(more, view = 'home') {
  const strip = document.createElement('section');
  const posts = [];
  const drawn = drawSetupBar(strip, model(more), view, { post: async (...sent) => posts.push(sent) });
  return { strip, posts, drawn };
}

void test('the bar says the step, what it waits for, and goes to the setup page', () => {
  const words = {
    next: /step 3 of 8.*Next: Architecture\./u,
    running: /Architecture is being worked on/u,
    review: /Architecture is ready for you to look at/u,
    failed: /Architecture did not work/u,
  };
  for (const [state, said] of Object.entries(words)) {
    const { strip, drawn } = bar({ state });
    assert.equal(drawn, true);
    assert.match(strip.textContent, said);
    assert.equal(strip.dataset.tone, state === 'failed' ? 'red' : 'blue');
    assert.equal(strip.querySelector('a').getAttribute('href'), '#start');
  }
  assert.match(bar({ fresh: true }).strip.textContent, /Set this repo up/u);
});

void test('Hide closes the setup, and the setup page itself has no bar', () => {
  const { strip, posts } = bar();
  [...strip.querySelectorAll('button')].find((one) => one.textContent.includes('Hide')).fire('click');
  assert.deepEqual(posts, [['/setup', { act: 'close' }]]);
  for (const view of ['start', 'plan', 'feature', 'remote']) {
    assert.equal(bar({}, view).drawn, false, view);
  }
  const strip2 = document.createElement('section');
  assert.equal(drawSetupBar(strip2, { webui: { setup: null } }, 'home', {}), false);
});

void test('a view whose step is not done yet is dimmed, the others are not', () => {
  const links = ['#home', '#codebase', '#design', '#map'].map((hash) =>
    Object.assign(document.createElement('a'), { hash }),
  );
  const dim = (at) => {
    shutViews(links, at);
    return links.filter((link) => link.attrs.has('data-shut')).map((link) => link.hash);
  };
  assert.deepEqual(dim(model({ open: ['who', 'map'] })), ['#design', '#map']);
  assert.deepEqual(dim({ webui: { setup: null } }), []);
});

void test('only a repo that never met Delamain opens on the setup, and only from a bare address', () => {
  assert.equal(startsHere(model({ fresh: true }), ''), true);
  assert.equal(startsHere(model({ fresh: true }), '#map'), false);
  assert.equal(startsHere(model({ fresh: false }), ''), false);
  assert.equal(startsHere({ webui: { setup: null } }, ''), false);
});

void test('a repair counts what is left, and dims no view', () => {
  const { strip } = bar({ repair: { left: 2, total: 5 } });
  assert.match(strip.textContent, /Setup, 2 of 5 repairs left/u);
  assert.equal(strip.querySelector('.setup-bar-meter').getAttribute('style'), '--used: 60%');
  assert.match(
    bar({ repair: { left: 0, total: 5 }, name: 'First feature' }).strip.textContent,
    /repair of the setup ends here/u,
  );
});
