// The words of a failed request (SPEC 5.15): no raw exception, status code or HTTP line reaches the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOf, failureOf, refusalWords } from './failure.mjs';

const quiet = (t) => t.mock.method(console, 'warn', () => {});

void test('a server that does not answer is said in words, and the cause goes to the console', (t) => {
  const warn = quiet(t);
  const text = failureOf(new TypeError('Failed to fetch'));
  assert.match(text, /did not answer/u);
  assert.doesNotMatch(text, /fetch/iu);
  assert.equal(warn.mock.callCount(), 1);
});

void test('an answer that is not JSON is said in words', (t) => {
  quiet(t);
  const text = failureOf(new SyntaxError('Unexpected token < in JSON at position 0'));
  assert.match(text, /cannot read/u);
  assert.doesNotMatch(text, /token|position/u);
});

void test('our own sentence is kept, a runtime exception or a status line is not', (t) => {
  quiet(t);
  assert.equal(failureOf(new Error('The ticket is already closed.')), 'The ticket is already closed.');
  for (const error of [
    new TypeError("Cannot read properties of undefined (reading 'x')"),
    new Error('HTTP 500'),
    new Error('/plan answered 404'),
    'boom',
  ]) {
    assert.doesNotMatch(failureOf(error), /undefined|HTTP|\d{3}|boom/u);
  }
});

void test('a refusal keeps the reason of the server and never shows its status', async () => {
  assert.equal(refusalWords('The branch is gone.'), 'The branch is gone.');
  assert.doesNotMatch(refusalWords(undefined), /\d/u);
  const refused = { ok: false, status: 500, json: () => Promise.resolve({}) };
  assert.doesNotMatch((await answerOf(refused)).error, /500/u);
  const html = { ok: false, status: 502, json: () => Promise.reject(new SyntaxError('bad')) };
  assert.doesNotMatch((await answerOf(html)).error, /502|bad/u);
  const ok = { ok: true, json: () => Promise.resolve({ a: 1 }) };
  assert.deepEqual(await answerOf(ok), { a: 1 });
});
