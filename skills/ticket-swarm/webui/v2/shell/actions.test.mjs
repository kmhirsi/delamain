import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import '../views/agents/agent-test-dom.mjs';
import { parseHash } from './router.mjs';

const { perform } = await import('./actions.mjs');
const was = { location: globalThis.location, querySelector: document.querySelector };
const CANVASES = ['.ex-canvas', '.cb-canvas', '.dz-stage'];

function page(hash) {
  globalThis.location = { hash };
  const hits = [];
  const view = {
    scrollTo: () => {},
    querySelector: (selector) => {
      const name = CANVASES.find((one) => selector.split(', ').includes(one));
      return { dispatchEvent: ({ type }) => hits.push(`${type} ${name}`) };
    },
  };
  const parts = { '#view': view, '#inspector': { hidden: true }, '#panel': { hidden: true } };
  document.querySelector = (selector) => parts[selector] ?? null;
  return hits;
}

function escape(hash) {
  page(hash);
  const went = [];
  perform('close', { route: parseHash(hash), app: { go: (to) => went.push(to) } });
  return went[0] ?? null;
}

function fitted(hash) {
  const hits = page(hash);
  perform('fit', {});
  return hits;
}

afterEach(() => {
  globalThis.location = was.location;
  document.querySelector = was.querySelector;
});

test('Escape closes what is open in the UX view of a host before its lens', () => {
  assert.equal(escape('#feature/12?lens=story&place=notes'), '#feature/12?lens=story');
  assert.equal(escape('#feature/12?lens=story&walk=loop&step=idea'), '#feature/12?lens=story');
  assert.equal(escape('#feature/12?lens=story'), '#feature/12');
  assert.equal(escape('#plan/dark-mode?tab=story&place=notes'), '#plan/dark-mode?tab=story');
  assert.equal(escape('#plan/dark-mode?tab=story'), null);
});

test('Escape closes what is open in the Architecture view of a host before its lens', () => {
  assert.equal(escape('#feature/12?lens=code&place=ui'), '#feature/12?lens=code');
  assert.equal(escape('#feature/12?lens=code'), '#feature/12');
  assert.equal(escape('#plan/dark-mode?tab=code&place=ui%2Fboard'), '#plan/dark-mode?tab=code&place=ui');
  assert.equal(escape('#plan/dark-mode?tab=code'), null);
});

test('Escape in the views alone goes where it went', () => {
  assert.equal(escape('#design/loop?step=idea'), '#design');
  assert.equal(escape('#design'), null);
  assert.equal(escape('#codebase/ui?lens=quality'), '#codebase?lens=quality');
  assert.equal(escape('#feature/12?sel=3'), '#feature/12');
  assert.equal(escape('#feature/12'), '#map');
});

test('0 fits the seated view, not the canvas hidden under it', () => {
  assert.deepEqual(fitted('#feature/12?lens=story'), ['fit .dz-stage']);
  assert.deepEqual(fitted('#feature/12?lens=code'), ['fit .cb-canvas']);
  assert.deepEqual(fitted('#plan/dark-mode?tab=story'), ['fit .dz-stage']);
  assert.deepEqual(fitted('#feature/12'), ['fit .ex-canvas']);
});
