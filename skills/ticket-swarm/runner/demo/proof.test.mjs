import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { latestProof, nextAttempt, proofDir, proofPrText, readProof, validateProof, writeProof } from './proof.mjs';

const HEAD = 'a'.repeat(40);
const OTHER_HEAD = 'b'.repeat(40);

function proof(over = {}) {
  return {
    version: 1,
    parent: 267,
    milestone: 'pr',
    attempt: 1,
    head: HEAD,
    base: 'c'.repeat(40),
    startedAt: '2026-01-01T10:00:00.000Z',
    endedAt: '2026-01-01T10:05:00.000Z',
    verdict: 'GAPS',
    reason: 'One story is not met',
    scenarios: [
      {
        id: 's1',
        story: 'As an owner I can open the proof',
        title: 'Open the proof pop-up',
        before: { status: 'not-present', files: ['s1-before.png'], text: 'No button yet' },
        after: { status: 'shown', files: ['s1-after.png', 'walk.webm'], text: 'The pop-up opens' },
        note: 'light theme',
      },
    ],
    gaps: [
      {
        id: 'g1',
        story: 'As an owner I can close the proof',
        problem: 'Escape does not close the pop-up',
        evidence: 'g1-evidence.png',
        size: 'small',
        planned: 'Tier 2',
      },
    ],
    script: 'scenario.mjs',
    cost: 1.5,
    ...over,
  };
}

function tempRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function save(root, over) {
  const record = proof(over);
  writeProof(proofDir(root, record.parent, record.milestone, record.attempt), record);
  return record;
}

function saveRaw(root, attempt, text) {
  const dir = proofDir(root, 267, 'pr', attempt);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'proof.json'), text);
}

test('proofDir is .claude/swarm/proofs/p<parent>/<milestone>-<k> under the root', (t) => {
  const root = tempRoot(t);
  assert.equal(
    path.resolve(proofDir(root, 267, 'human-3', 2)),
    path.resolve(root, '.claude', 'swarm', 'proofs', 'p267', 'human-3-2'),
  );
});

test('writeProof makes the folder and proof.json, and readProof gives the record back', (t) => {
  const dir = proofDir(tempRoot(t), 267, 'pr', 1);
  writeProof(dir, proof());
  assert.ok(existsSync(path.join(dir, 'proof.json')));
  assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'proof.json'), 'utf8')), proof());
  assert.deepEqual(readProof(dir), proof());
});

test('validateProof accepts the spec shape with every verdict and side status', () => {
  assert.deepEqual(validateProof(proof()), []);
  for (const verdict of ['PASS', 'GAPS', 'BLOCKED']) {
    assert.deepEqual(validateProof(proof({ verdict })), [], verdict);
  }
  for (const status of ['shown', 'not-present', 'failed']) {
    const record = proof();
    record.scenarios[0].before.status = status;
    record.scenarios[0].after.status = status;
    assert.deepEqual(validateProof(record), [], status);
  }
});

test('validateProof names a verdict outside PASS, GAPS and BLOCKED', () => {
  const errors = validateProof(proof({ verdict: 'MAYBE' }));
  assert.match(errors.join('\n'), /verdict/);
});

test('validateProof names the story of a gap that has none', () => {
  const record = proof();
  delete record.gaps[0].story;
  const errors = validateProof(record);
  assert.match(errors.join('\n'), /gaps.*story/);
});

for (const side of ['before', 'after']) {
  test(`validateProof names an unknown status on the ${side} side of a scenario`, () => {
    const record = proof();
    record.scenarios[0][side].status = 'maybe';
    const errors = validateProof(record).join('\n');
    assert.match(errors, new RegExp(`${side}.*status`));
  });
}

test('nextAttempt is 1 for an empty milestone and k+1 after attempt k', (t) => {
  const root = tempRoot(t);
  assert.equal(nextAttempt(root, 267, 'pr'), 1);
  save(root, { attempt: 1 });
  assert.equal(nextAttempt(root, 267, 'pr'), 2);
  save(root, { attempt: 2 });
  assert.equal(nextAttempt(root, 267, 'pr'), 3);
});

test('nextAttempt counts attempts as numbers, past 9', (t) => {
  const root = tempRoot(t);
  save(root, { attempt: 9 });
  save(root, { attempt: 10 });
  assert.equal(nextAttempt(root, 267, 'pr'), 11);
});

test('nextAttempt counts only its own parent and milestone', (t) => {
  const root = tempRoot(t);
  save(root, { attempt: 4, milestone: 'human-3' });
  save(root, { attempt: 6, parent: 100 });
  assert.equal(nextAttempt(root, 267, 'pr'), 1);
  assert.equal(nextAttempt(root, 267, 'human-3'), 5);
});

test('latestProof is null with no proof, or none for the head', (t) => {
  const root = tempRoot(t);
  assert.equal(latestProof(root, 267, 'pr', { head: HEAD }), null);
  save(root, { attempt: 1, head: OTHER_HEAD });
  assert.equal(latestProof(root, 267, 'pr', { head: HEAD }), null);
});

test('latestProof returns the newest proof of the head, past attempt 9', (t) => {
  const root = tempRoot(t);
  save(root, { attempt: 9 });
  save(root, { attempt: 10, verdict: 'PASS' });
  save(root, { attempt: 11, head: OTHER_HEAD });
  const found = latestProof(root, 267, 'pr', { head: HEAD });
  assert.equal(found.attempt, 10);
  assert.equal(found.head, HEAD);
  assert.equal(found.verdict, 'PASS');
});

test('latestProof without a head returns the newest proof of the milestone', (t) => {
  const root = tempRoot(t);
  save(root, { attempt: 1 });
  save(root, { attempt: 2, head: OTHER_HEAD });
  save(root, { attempt: 3, milestone: 'human-3' });
  assert.equal(latestProof(root, 267, 'pr').attempt, 2);
});

test('latestProof skips a proof.json that is not JSON, one off the schema, and a folder with none', (t) => {
  const root = tempRoot(t);
  save(root, { attempt: 1 });
  saveRaw(root, 2, '{ "version": 1,');
  saveRaw(root, 3, JSON.stringify(proof({ attempt: 3, verdict: 'MAYBE' })));
  mkdirSync(proofDir(root, 267, 'pr', 4), { recursive: true });
  assert.equal(latestProof(root, 267, 'pr', { head: HEAD }).attempt, 1);
});

test('proofPrText gives the verdict, the scenarios with their stories and the gaps', () => {
  const text = proofPrText(proof());
  assert.match(text, /GAPS/);
  assert.ok(text.includes('Open the proof pop-up'));
  assert.ok(text.includes('As an owner I can open the proof'));
  assert.ok(text.includes('Escape does not close the pop-up'));
  assert.ok(text.includes('As an owner I can close the proof'));
});

test('proofPrText has no media links', () => {
  const text = proofPrText(proof());
  assert.doesNotMatch(text, /!\[|\]\(|<img|<video|<a\s|https?:\/\//i);
});

const agreed = (status, over = {}) => [{ key: 'place:inbox', status, note: 'seen', scenario: 's1', ...over }];

test('validateProof accepts a proof without contract and one with a good contract', () => {
  assert.deepEqual(validateProof(proof()), []);
  assert.deepEqual(validateProof(proof({ contract: agreed('shown') })), []);
  assert.deepEqual(validateProof(proof({ contract: agreed('differs') })), []);
});

test('validateProof says what is wrong with a contract list', () => {
  assert.ok(validateProof(proof({ contract: 'x' })).some((e) => e.startsWith('contract:')));
  assert.ok(validateProof(proof({ contract: agreed('maybe') })).some((e) => e.startsWith('contract[0].status')));
  assert.ok(
    validateProof(proof({ contract: agreed('shown', { key: '' }) })).some((e) => e.startsWith('contract[0].key')),
  );
});

test('validateProof refuses a PASS with an agreed item not shown and names it', () => {
  const errors = validateProof(proof({ verdict: 'PASS', reason: '', gaps: [], contract: agreed('not-shown') }));
  assert.ok(errors.some((e) => e.includes('place:inbox') && e.includes('PASS')));
  assert.deepEqual(validateProof(proof({ contract: agreed('not-shown') })), []);
});
