// A run that logged its end is finished: the Web UI must not take it for a runner that died.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logLines, unfinished } from './runlog.mjs';

const log = (...texts) => logLines(texts.map((t) => `02:24 ${t}`).join('\n'));

test('a catch-up that failed its gates is finished, not died', () => {
  const lines = log(
    '#247 catch-up: merge main into parent/247',
    '#247 check failed (137s): npm run test:unit -- {e2e} (ticket gate)',
    '#247 catch-up FAILED: catch-up gate failed: npm run test:unit -- {e2e}',
  );
  assert.equal(unfinished(lines), false);
});

test('a catch-up with no end line is unfinished', () => {
  const lines = log('#247 catch-up: merge main into parent/247', '#247 check ok (11s): npm run check (ticket gate)');
  assert.equal(unfinished(lines), true);
});

test('a catch-up started again after a failure is unfinished until its own end', () => {
  const lines = log(
    '#247 catch-up: merge main into parent/247',
    '#247 catch-up FAILED: catch-up gate failed: npm run test:unit -- {e2e}',
    '#247 catch-up: merge main into parent/247',
  );
  assert.equal(unfinished(lines), true);
});
