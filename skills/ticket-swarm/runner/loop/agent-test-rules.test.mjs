import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SwarmAgents } from './agentrun.mjs';

function rulesOf(role, sw = {}, more = {}) {
  const self = Object.assign(Object.create(SwarmAgents.prototype), {
    sw: { locked: [], ...sw },
    ...more,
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

const time = (cmd, ms, ok = true) => JSON.stringify({ cmd, ms, ok, t: 1 });

void test('a worker runs the gates that take under a minute before it finishes, and no other', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'quick-gates-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lines = [
    time('lint', 4000),
    time('lint', 5000),
    time('unit', 300_000),
    time('unit', 2000, false),
    time('suite', 1000),
  ];
  writeFileSync(path.join(dir, 'gate-times.jsonl'), lines.join('\n'));
  const sw = { checks: ['lint', 'unit', 'suite', 'new'], rerun: ['suite'] };
  const text = rulesOf('coder', sw, { dir });
  assert.match(text, /These take under a minute: "lint"\. Run each one bare in your worktree before your last commit/u);
  assert.match(text, /Do not run the other gates yourself/u);
  assert.doesNotMatch(rulesOf('reviewer', sw, { dir }), /under a minute/u);
  assert.match(rulesOf('coder', { checks: ['unit'] }, { dir }), /Do not run them yourself/u);
});

void test('the single-file line names the repo retest command, not a fixed one', () => {
  const text = rulesOf('coder', { retest: 'node tools/retest.mjs' });
  assert.ok(text.includes('node tools/retest.mjs "<file>"'), text);
  assert.doesNotMatch(text, /node --test "<file>"/u, text);
});

void test('the single-file line falls back to node --test when the repo sets no retest command', () => {
  assert.ok(rulesOf('tester').includes('node --test "<file>"'));
});
