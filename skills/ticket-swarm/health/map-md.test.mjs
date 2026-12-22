import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const mapPath = join(here, '..', '..', '..', 'docs', 'MAP.md');
const map = readFileSync(mapPath, 'utf8');

test('docs/MAP.md names the inbox notices module', () => {
  assert.ok(
    map.includes('skills/ticket-swarm/webui/v2/views/inbox/notices.mjs'),
    'docs/MAP.md must name skills/ticket-swarm/webui/v2/views/inbox/notices.mjs',
  );
});

test('docs/MAP.md names the phone walk journey test', () => {
  assert.ok(
    map.includes('skills/ticket-swarm/journeys/phone-walk.e2e.test.mjs'),
    'docs/MAP.md must name skills/ticket-swarm/journeys/phone-walk.e2e.test.mjs',
  );
});
