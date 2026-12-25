import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { scanSuppressions } from '../../health/suppressions.mjs';
import { checksFile, commitMockups, contractLine, mockupText } from './webui-mockup-create.mjs';

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function repo() {
  const root = mkdtempSync(path.join(tmpdir(), 'mockup-create-'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 'T');
  writeFileSync(path.join(root, 'a.txt'), 'a');
  git(root, 'add', 'a.txt');
  git(root, 'commit', '-qm', 'first');
  return root;
}

const CHECK = { id: 'bell', kind: 'present', text: 'A bell button', a: { role: 'button', name: 'Inbox*' } };
const screens = () => [
  {
    id: 'inbox-tray',
    title: 'Inbox tray',
    view: 'inbox',
    width: 480,
    theme: 'dark',
    fixture: 'f/inbox-tray',
    version: 2,
    html: '<!doctype html><p>tray</p>',
    png: Buffer.from([137, 80, 78, 71]),
    checks: [CHECK],
  },
];

test('checksFile has the parent and per screen the SPEC fields', () => {
  const file = checksFile(210, screens());
  assert.equal(file.parent, 210);
  const [s] = file.screens;
  assert.deepEqual(
    { ...s, checks: undefined },
    {
      id: 'inbox-tray',
      title: 'Inbox tray',
      view: 'inbox',
      width: 480,
      theme: 'dark',
      fixture: 'f/inbox-tray',
      html: 'inbox-tray.html',
      png: 'inbox-tray.png',
      version: 2,
      outdated: false,
      checks: undefined,
    },
  );
  assert.deepEqual(s.checks, [CHECK]);
});

test('commitMockups creates parent/<n> from the default head and leaves main and the tree alone', async () => {
  const root = repo();
  const head = git(root, 'rev-parse', 'main');
  const got = await commitMockups({ root, parent: 7, screens: screens() });
  assert.equal(got.branch, 'parent/7');
  assert.equal(git(root, 'rev-parse', 'main'), head);
  assert.equal(git(root, 'rev-parse', 'parent/7~1'), head);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.equal(git(root, 'branch', '--show-current'), 'main');
  const files = git(root, 'ls-tree', '-r', '--name-only', 'parent/7', 'docs/mockups/p7').split('\n').toSorted();
  assert.deepEqual(files, [
    'docs/mockups/p7/checks.json',
    'docs/mockups/p7/inbox-tray.html',
    'docs/mockups/p7/inbox-tray.png',
  ]);
  assert.equal(got.files.length, 3);
  assert.ok(!existsSync(path.join(root, 'docs', 'mockups')));
  const checks = JSON.parse(git(root, 'show', 'parent/7:docs/mockups/p7/checks.json'));
  assert.equal(checks.parent, 7);
  assert.equal(git(root, 'show', 'parent/7:docs/mockups/p7/inbox-tray.html'), '<!doctype html><p>tray</p>');
});

test('a mockup is committed without its comments, and the rest of it stays as it was', async () => {
  const root = repo();
  const html = [
    '<!doctype html>',
    '<!-- The page -->',
    '<style>',
    '/* The sheet',
    '   of the phone */',
    '.a { color: red; } /* warm */',
    '</style>',
    '<p>tray <!-- not said --></p>',
    '<script>',
    '// Says where it is',
    "const link = 'https://example.com/a';",
    '</script>',
  ].join('\n');
  const { files } = await commitMockups({ root, parent: 7, screens: [{ ...screens()[0], html }] });

  assert.equal(
    git(root, 'show', 'parent/7:docs/mockups/p7/inbox-tray.html'),
    [
      '<!doctype html>',
      '<style>',
      '.a { color: red; }',
      '</style>',
      '<p>tray </p>',
      '<script>',
      "const link = 'https://example.com/a';",
      '</script>',
    ].join('\n'),
  );
  git(root, 'checkout', '-q', 'parent/7');
  assert.deepEqual(scanSuppressions(root, files), []);
});

test('an existing parent/<n> gets the commit on top of its head', async () => {
  const root = repo();
  git(root, 'branch', 'parent/9');
  git(root, 'checkout', '-q', 'parent/9');
  writeFileSync(path.join(root, 'b.txt'), 'b');
  git(root, 'add', 'b.txt');
  git(root, 'commit', '-qm', 'second');
  git(root, 'checkout', '-q', 'main');
  const before = git(root, 'rev-parse', 'parent/9');
  await commitMockups({ root, parent: 9, screens: screens() });
  assert.equal(git(root, 'rev-parse', 'parent/9~1'), before);
  assert.equal(git(root, 'show', 'parent/9:b.txt'), 'b');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('a plan with no screen commits its lean contract alone, with no checks.json', async () => {
  const root = repo();
  const extra = [
    { name: 'contract.md', text: '# Contract of #5: Lean' },
    { name: 'story.md', text: '# Story' },
  ];
  const got = commitMockups({ root, parent: 5, screens: [], extra });
  assert.equal(got.branch, 'parent/5');
  const files = git(root, 'ls-tree', '-r', '--name-only', 'parent/5', 'docs/mockups/p5').split('\n').toSorted();
  assert.deepEqual(files, ['docs/mockups/p5/contract.md', 'docs/mockups/p5/story.md']);
  assert.equal(git(root, 'show', 'parent/5:docs/mockups/p5/contract.md'), '# Contract of #5: Lean');
  assert.match(git(root, 'log', '-1', '--format=%s', 'parent/5'), /^Contract of #5$/u);
  assert.equal(contractLine(5), 'Contract: docs/mockups/p5/contract.md');
});

const ticket = {
  id: 'a',
  title: 'Tray',
  body: 'Build the tray.',
  model: 'Tier 2',
  blockedBy: [],
  screens: ['inbox-tray'],
};

test('mockupText adds the Mockup line and the checks as acceptance items', () => {
  const text = mockupText(ticket, screens(), { parent: 210, uiCheck: true });
  assert.ok(text.startsWith('Build the tray.'));
  assert.match(text, /^Mockup: docs\/mockups\/p210\/inbox-tray\.html$/mu);
  assert.match(text, /- \[ \] .*A bell button/u);
});

test('mockupText leaves a ticket that changes no screen unchanged', () => {
  const other = { ...ticket, screens: [] };
  assert.equal(mockupText(other, screens(), { parent: 210, uiCheck: true }), other.body);
});

test('without a UI check the ticket links the mockup and has no Mockup line', () => {
  const text = mockupText(ticket, screens(), { parent: 210, uiCheck: false });
  assert.doesNotMatch(text, /^Mockup:/mu);
  assert.match(text, /docs\/mockups\/p210\/inbox-tray\.html/u);
});
