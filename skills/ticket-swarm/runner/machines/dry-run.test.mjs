import { test } from 'node:test';
import assert from 'node:assert/strict';
import { machinesFixture } from '../../fixtures/machines-harness.mjs';
import { gateCommand, seatsFor } from './dry-run.mjs';

const at = (n, ms, ok = true) => ({ n, ms, ok });

test('more gates at once count only when they finish sooner than one after the other', () => {
  assert.equal(seatsFor([at(1, 100), at(2, 260)]), 1);
  assert.equal(seatsFor([at(1, 100), at(2, 120)]), 2);
  assert.equal(seatsFor([at(1, 100), at(2, 120), at(3, 178)]), 2);
  assert.equal(seatsFor([at(1, 100), at(2, 110, false)]), 1);
});

test('the gate of a dry run is the whole suite', (t) => {
  const checks = ['npm run check', 'npm test'];
  assert.equal(gateCommand(machinesFixture(t, { checks, rerun: ['npm test', 'unit {e2e}'] }).root), 'npm test');
  assert.equal(gateCommand(machinesFixture(t, { checks }).root), 'npm test');
  assert.equal(gateCommand(machinesFixture(t).root), null);
});
