import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SwarmAgents } from './agentrun.mjs';

/** The rule lines a role gets in its prompt, for a repo whose `swarm` config is `sw`. */
function rulesOf(role, sw = {}) {
  const self = Object.assign(Object.create(SwarmAgents.prototype), {
    sw: { locked: [], ...sw },
  });
  return self.ruleLines(role);
}

for (const role of ['coder', 'tester', 'reviewer']) {
  void test(`the ${role} prompt says to run one test file with the swarm.retest command, never a suite`, () => {
    const text = rulesOf(role, { retest: 'node --test' });
    assert.match(text, /one test file at a time/iu, text);
    assert.ok(text.includes('node --test "<file>"'), `names the single-file command:\n${text}`);
    assert.match(text, /single-file command/u, text);
    assert.match(text, /never run a whole suite/iu, text);
    assert.ok(text.includes('npm test'), `forbids npm test by name:\n${text}`);
    assert.ok(text.includes('npm run test:unit'), `forbids npm run test:unit by name:\n${text}`);
  });
}

void test('the single-file line names the repo retest command, not a fixed one', () => {
  const text = rulesOf('coder', { retest: 'node tools/retest.mjs' });
  assert.ok(text.includes('node tools/retest.mjs "<file>"'), text);
  assert.doesNotMatch(text, /node --test "<file>"/u, text);
});

void test('the single-file line falls back to node --test when the repo sets no retest command', () => {
  assert.ok(rulesOf('tester').includes('node --test "<file>"'));
});
