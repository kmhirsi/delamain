import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { costSince, turnCost } from './session-cost.mjs';

const rootOf = () => mkdtempSync(path.join(tmpdir(), 'session-cost-'));
const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 1e-9, `${value} is not ${wanted}`);

test('a turn that goes on with a session costs only what the running total grew by', () => {
  const root = rootOf();
  near(turnCost(root, { session: 'a', total: 0.5 }), 0.5);
  near(turnCost(root, { resumed: 'a', session: 'a', total: 0.7 }), 0.2);
  near(turnCost(root, { resumed: 'a', session: 'a', total: 0.7 }), 0);
});

test('a resumed session that gets a new id goes on from the total of the old one', () => {
  const root = rootOf();
  turnCost(root, { session: 'a', total: 0.5 });
  near(turnCost(root, { resumed: 'a', session: 'b', total: 0.6 }), 0.1);
  near(turnCost(root, { resumed: 'b', session: 'b', total: 0.9 }), 0.3);
});

test('a new session counts whole, and so does a total that began again', () => {
  const root = rootOf();
  turnCost(root, { session: 'a', total: 0.5 });
  near(turnCost(root, { session: 'b', total: 0.6 }), 0.6);
  near(costSince(0.5, 0.2), 0.2);
});
