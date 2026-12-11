// The agent roster of this repo lists the `swarm-demonstrator` definition.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { roster } from './webui-roster.mjs';

const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

void test('the roster lists swarm-demonstrator', () => {
  const { roles } = roster({ root: REPO, usage: [], history: [], now: new Date() });
  const entry = roles.find((r) => r.definition === 'swarm-demonstrator');
  assert.ok(entry, 'the roster has the definition');
  assert.equal(entry.role, 'demonstrator');
  assert.ok(entry.description);
});
