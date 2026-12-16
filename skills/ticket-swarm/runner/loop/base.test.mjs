import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SwarmBase } from './base.mjs';

const laterLine = (sw) => SwarmBase.prototype.laterGatesLine.call({ sw });

void test('an agent is told to skip a full gate that only the parent runs, even when its ticket names it', () => {
  const line = laterLine({
    checks: ['npm run check', 'npm test'],
    ticketChecks: ['npm run check', 'npm run test:unit'],
  });
  assert.match(line, /Do not run "npm test", even when the ticket's Checks name it/u);
  assert.doesNotMatch(line, /npm run check/u);
});

void test('no later-gates line when a ticket round runs the full gates', () => {
  assert.equal(laterLine({ checks: ['npm test'] }), '');
  assert.equal(laterLine({ checks: ['npm test'], ticketChecks: ['npm test'] }), '');
  assert.equal(laterLine({}), '');
});
