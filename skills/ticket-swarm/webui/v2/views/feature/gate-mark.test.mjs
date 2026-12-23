import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { dropGateMark, endGateMark, gateMark, keptGateMark, updateGateMark } = await import('./gate-mark.mjs').catch(
  () => ({}),
);

const count = (pct, over = {}) => ({
  mode: 'count',
  pct,
  done: 2,
  total: 3,
  cmd: 'npm run test:unit',
  i: 2,
  of: 3,
  eta: 100e3,
  elapsedMs: 60e3,
  recent: [],
  ...over,
});
const estimate = (pct) => count(pct, { mode: 'estimate', done: 0, total: 0 });
const unknown = (elapsedMs) => count(undefined, { mode: 'unknown', done: 0, total: 0, eta: undefined, elapsedMs });
const pass = () => count(100, { mode: 'pass', end: { ok: true, failed: null } });
const fail = () => count(62, { mode: 'fail', end: { ok: false, failed: 'npm run test:unit' } });

const waiting = () => ({ mode: 'waiting', elapsedMs: 80e3, ahead: 1, recent: [] });

const orbOf = (el) => el.querySelector('.orb');
const actOf = (el) => orbOf(el).getAttribute('data-act');

const dump = (el) =>
  [el, ...el.all()].map((c) => `${c.tagName}${JSON.stringify([...c.attrs])}${c.textContent}`).join('\n');

void test('the module exports gateMark and updateGateMark', () => {
  assert.equal(typeof gateMark, 'function');
  assert.equal(typeof updateGateMark, 'function');
});

void test('a count gate shows its percentage, with no tilde', () => {
  const text = gateMark(count(62), { size: 'node' }).textContent;
  assert.match(text, /(?<!~)62%/u);
  assert.doesNotMatch(text, /~/u);
});

void test('an estimate gate shows its percentage after a tilde', () => {
  assert.match(gateMark(estimate(62), { size: 'node' }).textContent, /~62%/u);
});

void test('an unknown gate shows the elapsed time and no percentage', () => {
  const text = gateMark(unknown(95e3), { size: 'node' }).textContent;
  assert.match(text, /1\s*m\s*35\s*s|1:35/u);
  assert.doesNotMatch(text, /%/u);
});

void test('a passed and a failed gate show no percentage, and differ', () => {
  const ok = gateMark(pass(), { size: 'node' });
  const bad = gateMark(fail(), { size: 'node' });
  assert.doesNotMatch(ok.textContent, /%/u);
  assert.doesNotMatch(bad.textContent, /%/u);
  assert.notEqual(dump(ok), dump(bad));
});

void test('the gate is the orb of the runner: one canvas, in the plain ball', () => {
  for (const gate of [count(62), estimate(62), unknown(95e3), waiting()]) {
    const el = gateMark(gate, { size: 'node' });
    assert.equal(el.all().filter((c) => c.tagName === 'CANVAS').length, 1, gate.mode);
    assert.equal(orbOf(el).getAttribute('data-form'), 'sphere', gate.mode);
  }
});

void test('a gate that runs plays the testing act; one that waits, passed or failed plays its own', () => {
  assert.equal(actOf(gateMark(count(62))), 'testing');
  assert.equal(actOf(gateMark(estimate(62))), 'testing');
  assert.equal(actOf(gateMark(unknown(95e3))), 'testing');
  assert.equal(actOf(gateMark(waiting())), 'waiting');
  assert.equal(actOf(gateMark(pass())), 'done');
  assert.equal(actOf(gateMark(fail())), 'failed');
});

void test('an estimate mark is told apart from a count mark', () => {
  assert.notEqual(dump(gateMark(estimate(62), { size: 'node' })), dump(gateMark(count(62), { size: 'node' })));
});

void test('updateGateMark changes the text of the same element, and keeps its orb', () => {
  const el = gateMark(count(40), { size: 'node' });
  const orb = orbOf(el);
  assert.equal(updateGateMark(el, count(62)), el);
  assert.match(el.textContent, /62%/u);
  assert.doesNotMatch(el.textContent, /40%/u);
  assert.equal(orbOf(el), orb, 'the update keeps the orb');
});

void test('a mark that ends plays its end until the gate starts again', () => {
  const el = gateMark(count(40), { size: 'node' });
  endGateMark(el, 'pass');
  assert.equal(actOf(el), 'done');
  updateGateMark(el, count(41));
  assert.equal(actOf(el), 'done', 'the same run does not take the tick away');
  updateGateMark(el, waiting());
  assert.equal(actOf(el), 'waiting');
});

void test('a kept mark is the same element at each draw, until it is dropped', () => {
  const el = keptGateMark('277', count(40));
  assert.equal(keptGateMark('277', count(41)), el);
  dropGateMark('277');
  assert.notEqual(keptGateMark('277', count(42)), el);
  dropGateMark('277');
});

void test('updateGateMark moves a mark from count to estimate, unknown and pass in place', () => {
  const el = gateMark(count(40), { size: 'mini' });
  updateGateMark(el, estimate(55));
  assert.match(el.textContent, /~55%/u);
  updateGateMark(el, unknown(95e3));
  assert.doesNotMatch(el.textContent, /%/u);
  updateGateMark(el, pass());
  assert.doesNotMatch(el.textContent, /%/u);
});

void test('the mark comes in mini, node, cell and big sizes', () => {
  const marks = ['mini', 'node', 'cell', 'big'].map((size) => dump(gateMark(count(62), { size })));
  assert.equal(new Set(marks).size, 4, 'each size draws its own mark');
});

void test('a waiting mark shows no percentage and is drawn apart from the running modes', () => {
  const el = gateMark(waiting(), { size: 'node' });
  assert.doesNotMatch(el.textContent, /%/u);
  for (const other of [count(62), estimate(62), unknown(80e3), pass(), fail()]) {
    assert.notEqual(dump(el), dump(gateMark(other, { size: 'node' })), other.mode);
  }
});

void test('updateGateMark moves a mark from waiting to count in place', () => {
  const el = gateMark(waiting(), { size: 'node' });
  updateGateMark(el, count(62));
  assert.match(el.textContent, /62%/u);
  assert.equal(actOf(el), 'testing');
});
