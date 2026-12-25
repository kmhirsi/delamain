import { test } from 'node:test';
import { WALKS, WALK_MS, skipReason, walkOnPhone } from '../fixtures/phone-walk.mjs';

test(
  'the stories of the views and of Remote control walk to their end on Mobile web',
  { timeout: WALK_MS, skip: await skipReason() },
  (t) => walkOnPhone(t, WALKS.views),
);
