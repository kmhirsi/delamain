import { test } from 'node:test';
import { WALKS, WALK_MS, skipReason, walkOnPhone } from '../fixtures/phone-walk.mjs';

test(
  'the stories of the Inbox, the codebase and the lanes walk to their end on Mobile web, in dark and light',
  { timeout: WALK_MS, skip: await skipReason() },
  (t) => walkOnPhone(t, WALKS.both),
);
