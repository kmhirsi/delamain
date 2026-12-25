import { test } from 'node:test';
import { WALKS, WALK_MS, skipReason, walkOnPhone } from '../fixtures/phone-walk.mjs';

test(
  'the stories that plan, run and land a feature walk to their end on Mobile web',
  { timeout: WALK_MS, skip: await skipReason() },
  (t) => walkOnPhone(t, WALKS.plan),
);
