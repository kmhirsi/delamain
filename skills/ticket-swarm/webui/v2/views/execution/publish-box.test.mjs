import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { landingParts } = await import('./landing-box.mjs');

const PUBLISH = { state: null, url: null, sharedRepo: 'acme/payments' };
const feature = (publish) => ({ n: 7, title: 'Export', done: 1, total: 1, tickets: [], publish });

function drawn(publish) {
  const el = document.createElement('div');
  const parts = landingParts({ feature: feature(publish), phase: null, info: {} }, { acts: {} });
  el.append(...parts.flatMap((part) => part.draw()));
  return el;
}

const hrefs = (el) => [...el.querySelectorAll('a')].map((one) => one.getAttribute('href'));

test('the landing box of a private repo leads to the review, and pushes nothing by itself', () => {
  const el = drawn(PUBLISH);
  assert.match(el.textContent, /Nothing reaches acme\/payments until you approve/u);
  assert.ok(hrefs(el).includes('#inbox?item=p7%7Cpublish'));
  assert.doesNotMatch(el.textContent, /wait for CI/u);
});

test('an open pull request is a link to it', () => {
  const el = drawn({ ...PUBLISH, state: 'published', url: 'https://example/pr/7' });
  assert.match(el.textContent, /The pull request is open/u);
  assert.ok(hrefs(el).includes('https://example/pr/7'));
});
