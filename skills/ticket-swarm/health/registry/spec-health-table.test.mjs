// The Health table of docs/SPEC.md section 5.8 lists each built-in check id and no removed id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CHECKS } from '../registry.mjs';

const root = path.resolve(import.meta.dirname, '../../../..');
const spec = readFileSync(path.join(root, 'docs/SPEC.md'), 'utf8');

// Section 5.8 runs from its heading to the next heading of level 2 or 3.
const start = spec.indexOf('### 5.8 ');
const next = /\n##{1,2} /gu;
next.lastIndex = start;
const end = next.exec(spec)?.index ?? -1;
assert.ok(start >= 0 && end > start, 'SPEC section 5.8 exists');
const section = spec.slice(start, end);

// The table rows of section 5.8: the group table lists the checks.
const rows = section.split('\n').filter((line) => line.startsWith('|'));
const table = rows.join('\n');

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasId = (text, id) => new RegExp(`(?<![\\w-])${escape(id)}(?![\\w-])`).test(text);

// Removed ids: the checks dropped with the Git hygiene group, and the two that became warnings.
const REMOVED = ['main-sync', 'working-tree', 'board-fields', 'doc-size', 'leftovers', 'disk-space'];

test('the SPEC 5.8 table lists each id in CHECKS', () => {
  assert.ok(rows.length > 0, 'section 5.8 has a table');
  for (const c of CHECKS) {
    assert.ok(hasId(table, c.id), `check id ${c.id} is in the SPEC 5.8 table`);
  }
});

test('the SPEC 5.8 table lists no removed id and no Git hygiene group', () => {
  for (const id of REMOVED) {
    assert.ok(!hasId(table, id), `removed id ${id} is not in the SPEC 5.8 table`);
  }
  assert.ok(!/git hygiene/i.test(table), 'no Git hygiene group in the SPEC 5.8 table');
});

test('SPEC 5.8 has no Code quality tab and says where the grades are', () => {
  assert.ok(!/code quality/i.test(table), 'no Code quality row in the table');
  assert.match(section, /Health view has no Code quality tab/, 'the text says the tab is gone');
  assert.match(section, /`#health\/quality` opens `#codebase/);
});
