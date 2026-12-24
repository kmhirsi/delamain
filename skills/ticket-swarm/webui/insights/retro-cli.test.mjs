import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retroReport } from './retro-cli.mjs';

void test('the retro command prints what it read, its cost and each new lesson', () => {
  const retro = {
    range: '30d',
    read: { rounds: 12, findings: 30 },
    costUsd: 0.284,
    lessons: [
      { status: 'new', title: 'Run the gates first', evidence: '9 of 12 rounds failed the gates' },
      { status: 'applied', title: 'Old lesson', evidence: 'x' },
    ],
  };
  assert.equal(
    retroReport(retro),
    [
      'Retro of 30d: read 12 rounds and 30 findings, for $0.28.',
      'New lessons: 1.',
      '- Run the gates first: 9 of 12 rounds failed the gates',
    ].join('\n'),
  );
  assert.equal(retroReport({ ...retro, lessons: [] }).split('\n')[1], 'No new lesson.');
});
