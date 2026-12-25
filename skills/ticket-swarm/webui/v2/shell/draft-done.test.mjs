import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doneItems } from './draft-done.mjs';

const draft = (more) => ({
  id: 'd1',
  view: 'codebase',
  title: 'Give the spare parts their own area',
  files: [{ path: 'docs/MAP.md' }],
  state: 'accepted',
  commit: { branch: 'main', message: 'Update MAP.md', sha: null, error: null },
  ...more,
});
const wordsOf = (items) => items.map((item) => item.textContent).join(' | ');

void test('an accepted draft says on its view what is written and offers the commit with its message', () => {
  const items = doneItems(draft(), { after: 'The map shows it.' });
  assert.match(
    wordsOf(items),
    /^AcceptedGive the spare parts their own area \| docs\/MAP\.md is written, and not committed yet\. The map shows it\./u,
  );
  const row = items.at(-1);
  assert.equal(row.querySelector('.talk-draft-message').value, 'Update MAP.md');
  assert.match(row.textContent, /Commit now.*on main/u);
  assert.notEqual(row.querySelector('[data-draft="commit"]'), null);
});

void test('a commit that failed shows what git said above the offer, and a detached HEAD offers no commit', () => {
  const failed = doneItems(
    draft({ commit: { branch: 'main', message: 'Update MAP.md', sha: null, error: 'hook failed' } }),
  );
  assert.equal(failed.at(-2).textContent, 'hook failed');
  assert.notEqual(failed.at(-1).querySelector('[data-draft="commit"]'), null);
  const detached = doneItems(draft({ commit: null }));
  assert.equal(detached.length, 2);
  assert.equal(detached[1].textContent, 'docs/MAP.md is written.');
});

void test('a committed draft says the commit, with no button left', () => {
  const items = doneItems(
    draft({ state: 'committed', commit: { branch: 'main', message: 'Update MAP.md', sha: 'db18439', error: null } }),
  );
  assert.equal(wordsOf(items), 'CommittedGive the spare parts their own area | Update MAP.md db18439 on main');
  assert.equal(
    items.some((item) => item.querySelector?.('[data-draft]')),
    false,
  );
});
