import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyClick } from './webui-bench.mjs';

const change = (kind, t) => ({ kind, t });
const none = { clickAt: 1000, requestAt: null, sseAt: null };

test('an attribute-only change gets a feedback time, not "none"', () => {
  const r = classifyClick([change('attribute', 1005)], none);
  assert.equal(r.ms, 5);
  assert.equal(r.kind, 'attribute');
});

test('a hash-only change gets a feedback time', () => {
  const r = classifyClick([change('hash', 1004)], none);
  assert.equal(r.ms, 4);
  assert.equal(r.kind, 'hash');
});

test('the first of several changes is the feedback time', () => {
  const r = classifyClick([change('class', 1012), change('hidden', 1003), change('attribute', 1040)], none);
  assert.equal(r.ms, 3);
  assert.equal(r.kind, 'hidden');
});

test('no changes at all is reported as none', () => {
  const r = classifyClick([], none);
  assert.equal(r.kind, 'none');
  assert.equal(r.ms, null);
});

test('a request with no change is reported as request only', () => {
  const r = classifyClick([], { clickAt: 1000, requestAt: 1010, sseAt: null });
  assert.equal(r.kind, 'request only');
  assert.equal(r.ms, null);
});

test('changes before the click are ignored', () => {
  const r = classifyClick([change('attribute', 990), change('class', 1020)], none);
  assert.equal(r.kind, 'class');
  assert.equal(r.ms, 20);
});

test('a DOM change from the stream message after the click is not feedback', () => {
  const r = classifyClick([change('dom', 1600)], { clickAt: 1000, requestAt: null, sseAt: 1590 });
  assert.equal(r.kind, 'none');
});
