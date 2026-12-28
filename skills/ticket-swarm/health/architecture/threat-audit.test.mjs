import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SECTIONS, sectionsFor } from './audit-sections.mjs';
import { WAYS } from '../stacks-ways.mjs';
import { auditAt, auditedBy, checkAudit, isSettling, settledBy } from './threat-audit.mjs';

const FILES = {
  'app/notes.py': 'def read(name):\n    path = base + name\n    return open(path).read()\n',
  'app/lock.py': 'def owner(view):\n    return view\n',
};
const treeOf = (files = FILES) => ({ has: (file) => file in files, textOf: (file) => files[file] });
const model = {
  actors: [{ id: 'guest', name: 'A guest' }],
  assets: [{ id: 'notes', name: 'The notes' }],
  threats: [
    { id: 'read', title: 'Reads a file', from: 'guest', to: 'notes', state: 'open', in: [{ file: 'app/notes.py' }] },
  ],
};
const hole = (over = {}) => ({
  title: 'The name leaves the folder',
  attack: 'Sends ../../secret and gets it.',
  path: 'app/notes.py',
  line: 2,
  quote: '    path = base + name',
  guard: 'None: the name is joined as it came.',
  severity: 'high',
  sure: 90,
  ...over,
});
const report = (over = {}) => ({
  threat: 'read',
  findings: [hole()],
  held: ['The login'],
  read: ['app/notes.py', 'app/lock.py'],
  ...over,
});
const check = (over) => checkAudit(report(over), { model, tree: treeOf() });
const take = (over, record = null, at = '2026-12-28') => auditedBy(record, check(over), { tree: treeOf(), at });

test('a finding is taken with its line, and a wrong line number is set right by the quote', () => {
  const { ok, findings, dropped } = check({ findings: [hole({ line: 77 })] });
  assert.equal(ok, true);
  assert.deepEqual([findings[0].file, findings[0].line, findings[0].state], ['app/notes.py', 2, 'open']);
  assert.deepEqual(dropped, []);
});

test('a finding that is not in the code is left out and named, and the others stay', () => {
  const { findings, dropped } = check({
    findings: [
      hole(),
      hole({ path: 'app/gone.py' }),
      hole({ quote: 'eval(name)' }),
      hole({ path: '../../etc/passwd' }),
      hole({ quote: ')' }),
      hole({ attack: ' ' }),
      hole({ severity: 'critical' }),
      null,
    ],
  });
  assert.equal(findings.length, 1);
  assert.deepEqual(
    dropped.map((one) => one.why),
    [
      'the repo has no file app/gone.py',
      'app/notes.py has no line with that quote',
      'the repo has no file ../../etc/passwd',
      'its quote is too short to find the line by',
      'it has no attack',
      'its severity is none of high, medium, low',
      'it has no title, attack, guard, path, quote',
    ],
  );
});

test('a report on no threat, with no list, or that skipped the way in is refused', () => {
  assert.match(check({ threat: 'constructor' }).error, /id of a threat/u);
  assert.match(check({ findings: 'none' }).error, /as a list/u);
  assert.match(check({ findings: Array.from({ length: 41 }, () => hole()) }).error, /at most 40/u);
  assert.match(check({ read: [] }).error, /files of the repo that you read/u);
  assert.match(check({ read: ['app/lock.py'] }).error, /Not in it: app\/notes\.py/u);
});

test('an agent cannot settle a finding or say who checked it', () => {
  const [one] = check({
    findings: [hole({ state: 'dismissed', reason: 'fine', settledAt: 'x', id: 'mine' })],
  }).findings;
  assert.equal(one.state, 'open');
  assert.notEqual(one.id, 'mine');
  assert.deepEqual([one.reason, one.settledAt], [undefined, undefined]);
});

test('nothing found keeps the day and the files, and goes out of date when one of them changes', () => {
  const record = take({ findings: [] });
  const now = auditAt(record, treeOf());
  assert.deepEqual([now.at, now.found, now.read, now.changed], ['2026-12-28', 0, ['app/notes.py', 'app/lock.py'], []]);
  const later = treeOf({ ...FILES, 'app/lock.py': 'def owner(view):\n    return None\n' });
  assert.deepEqual(auditAt(record, later).changed, ['app/lock.py']);
  const { 'app/lock.py': _gone, ...rest } = FILES;
  assert.deepEqual(auditAt(record, treeOf(rest)).changed, ['app/lock.py']);
});

test('the owner accepts with a reason, dismisses and reopens, and no other word is an act', () => {
  const record = take();
  const [{ id }] = record.findings;
  const accepted = settledBy(record, { act: 'accept', id, reason: ' Only\na toy. ', at: '2026-12-29' });
  assert.deepEqual([accepted.findings[0].state, accepted.findings[0].reason], ['accepted', 'Only a toy.']);
  assert.throws(() => settledBy(record, { act: 'accept', id, reason: ' ', at: 'x' }), { status: 400 });
  assert.throws(() => settledBy(record, { act: 'dismiss', id: 'none', at: 'x' }), { status: 404 });
  assert.deepEqual(settledBy(accepted, { act: 'reopen', id }).findings, record.findings);
  assert.deepEqual(['dismiss', 'confirm', 'constructor'].map(isSettling), [true, false, false]);
});

test('the next audit keeps what it did not find again, and says what the owner had decided on that line', () => {
  const first = take();
  const other = hole({ title: 'Reads any size', quote: 'return open(path).read()', line: 3, severity: 'low' });
  const second = take({ findings: [other] }, first);
  assert.deepEqual(
    second.findings.map((one) => one.title),
    ['Reads any size', 'The name leaves the folder'],
  );
  const dismissed = settledBy(second, { act: 'dismiss', id: first.findings[0].id, at: '2026-12-29' });
  const third = take({ findings: [hole({ title: 'Another word for it' })] }, dismissed);
  const again = third.findings.filter((one) => one.quote === 'path = base + name');
  assert.deepEqual(
    again.map((one) => [one.title, one.state, one.before]),
    [['Another word for it', 'open', 'dismissed']],
  );
});

test('a finding whose line is gone says so', () => {
  const mended = treeOf({ ...FILES, 'app/notes.py': 'def read(name):\n    return safe(name)\n' });
  assert.match(auditAt(take(), mended).findings[0].problem, /no longer has the line/u);
});

test('every kind of way in has its sections of the checklist, and an unknown one has none', () => {
  assert.deepEqual(
    Object.keys(WAYS).filter((way) => sectionsFor([way]).length === 0),
    [],
  );
  assert.deepEqual(sectionsFor(['shell', 'command', 'constructor', 'sql']), SECTIONS.shell);
});
