// The `Unit:` line of a ticket text, as the answer of a `NEED unit` decision rewrites it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unitOf } from '../pipeline/pipeline-profiles.mjs';
import { setUnitLine } from '../run-files/text.mjs';

const BODY = '## What to build\n\nThe Unit: nope word stays.\n\nUnit: nope\n\nTests: none\n';

void test('setUnitLine rewrites the Unit: line and keeps the rest of the text', () => {
  assert.equal(setUnitLine(BODY, 'ui'), BODY.replace('\nUnit: nope\n', '\nUnit: ui\n'));
});

void test('setUnitLine changes a body that is only the line', () => {
  assert.equal(setUnitLine('Unit: nope', 'ui'), 'Unit: ui');
});

void test('setUnitLine keeps CRLF line ends', () => {
  assert.equal(setUnitLine('Do it.\r\nUnit: nope\r\nMore.\r\n', 'ui'), 'Do it.\r\nUnit: ui\r\nMore.\r\n');
});

void test('setUnitLine rewrites a line that unitOf reads in lower case', () => {
  assert.equal(unitOf({ body: setUnitLine('Do it.\nunit:  nope\n', 'ui') }), 'ui');
});

void test('setUnitLine with null removes the Unit: line only', () => {
  const out = setUnitLine(BODY, null);
  assert.equal(unitOf({ body: out }), null);
  assert.match(out, /^The Unit: nope word stays\.$/mu);
  assert.match(out, /^## What to build$/mu);
  assert.match(out, /^Tests: none$/mu);
  assert.doesNotMatch(out, /^Unit:/imu);
});
