import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BRANCH_KEY,
  FOLLOWING,
  FOLLOWS,
  branchMenu,
  branchName,
  branchQuery,
  drawBranchNote,
  branchState,
  chooseBranch,
  drawBranchButton,
  drawBranchMenu,
  viewedBranch,
} from './branch-menu.mjs';
import { VIEWS } from './router.mjs';

function storage(chosen = null) {
  const kept = new Map(chosen ? [[BRANCH_KEY, chosen]] : []);
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
}

const head = {
  sha: 'aaaaaaa1111',
  current: 'feat/x',
  default: 'main',
  branches: [
    { name: 'feat/x', sha: 'aaaaaaa1111' },
    { name: 'main', sha: 'bbbbbbb2222' },
  ],
};

const textOf = (el) =>
  el.children.length > 0 ? el.children.map(textOf).filter(Boolean).join(' ') : el.textContent.trim();

void test('with no choice the views show the checked-out branch, not main', () => {
  assert.deepEqual(viewedBranch(head, storage()), {
    name: 'feat/x',
    sha: 'aaaaaaa1111',
    checkedOut: true,
    query: null,
  });
});

void test('a chosen branch is shown and asked for; a gone or checked-out choice falls back to HEAD', () => {
  assert.deepEqual(viewedBranch(head, storage('main')), {
    name: 'main',
    sha: 'bbbbbbb2222',
    checkedOut: false,
    query: 'main',
  });
  assert.equal(viewedBranch(head, storage('gone')).name, 'feat/x');
  assert.equal(viewedBranch(head, storage('feat/x')).query, null);
  assert.equal(viewedBranch(head, null).name, 'feat/x', 'a browser with no storage');
});

void test('a detached HEAD and a repo with no commit have their own words', () => {
  const detached = viewedBranch({ sha: 'ccccccc3333', current: null, default: null, branches: [] }, storage());
  assert.equal(branchName(detached), 'detached at ccccccc');
  assert.equal(branchName(viewedBranch(null, storage())), 'No branch');
});

void test('chooseBranch keeps the choice of this tab, and null forgets it', () => {
  const kept = storage();
  chooseBranch('main', kept);
  assert.equal(kept.getItem(BRANCH_KEY), 'main');
  chooseBranch(null, kept);
  assert.equal(kept.getItem(BRANCH_KEY), null);
});

void test('branchState says viewing, checked out and default, each when it holds', () => {
  const viewed = viewedBranch(head, storage('main'));
  assert.equal(branchState(head.branches[0], head, viewed), 'Checked out');
  assert.equal(branchState(head.branches[1], head, viewed), 'Viewing · default');
  assert.equal(branchState({ name: 'other', sha: 'd' }, head, viewed), '');
});

void test('the button names the viewed branch, with an amber chip when it is not checked out', () => {
  const button = document.createElement('button');
  drawBranchButton(button, head, storage());
  assert.equal(button.hidden, false);
  assert.equal(textOf(button), 'feat/x');
  assert.equal(button.dataset.checkedOut, 'true');
  assert.match(button.title, /checked-out branch/u);
  drawBranchButton(button, head, storage('main'));
  assert.equal(textOf(button), 'main not checked out');
  assert.equal(button.dataset.checkedOut, 'false');
  const chip = button.all().find((el) => el.className === 'chip');
  assert.equal(chip.getAttribute('data-tone'), 'amber');
  assert.match(button.title, /not checked out/u);
  drawBranchButton(button, null, storage());
  assert.equal(button.hidden, true, 'no repo read yet');
});

void test('the menu lists the local branches, marks the viewed one and says which views follow it', () => {
  const menu = document.createElement('div');
  drawBranchMenu(menu, head, { storage: storage() });
  const rows = menu.all().filter((el) => el.className === 'repo-row');
  assert.deepEqual(
    rows.map((row) => row.getAttribute('data-branch')),
    ['feat/x', 'main'],
  );
  assert.equal(rows[0].getAttribute('aria-current'), 'true');
  assert.equal(rows[1].getAttribute('aria-current'), null);
  assert.equal(textOf(rows[0]), 'feat/x Viewing · checked out aaaaaaa');
  assert.equal(textOf(rows[1]), 'main Default bbbbbbb');
  assert.ok(textOf(menu).includes(FOLLOWS), 'the one line of the views that follow');
  assert.ok(textOf(menu).includes('Choosing one checks nothing out.'));
});

void test('a click on a row keeps the choice, closes the menu and redraws; the checked-out row forgets it', () => {
  const kept = storage();
  const menu = document.createElement('div');
  let closed = 0;
  let changed = 0;
  menu.hidePopover = () => (closed += 1);
  drawBranchMenu(menu, head, { storage: kept, changed: () => (changed += 1) });
  menu
    .all()
    .find((el) => el.getAttribute('data-branch') === 'main')
    .fire('click');
  assert.equal(kept.getItem(BRANCH_KEY), 'main');
  assert.deepEqual([closed, changed], [1, 1]);
  menu
    .all()
    .find((el) => el.getAttribute('data-branch') === 'feat/x')
    .fire('click');
  assert.equal(kept.getItem(BRANCH_KEY), null);
});

void test('a repo with no branch says so', () => {
  const menu = document.createElement('div');
  drawBranchMenu(menu, { sha: null, current: null, default: null, branches: [] }, { storage: storage() });
  assert.ok(textOf(menu).includes('The repo has no branch yet.'));
});

void test('branchMenu draws the menu each time it opens, from the model of that moment', () => {
  const menu = document.createElement('div');
  document.getElementById = () => null;
  let now = head;
  branchMenu(menu, { head: () => now, changed() {} });
  menu.fire('toggle', { newState: 'open' });
  assert.equal(menu.all().filter((el) => el.className === 'repo-row').length, 2);
  now = { ...head, branches: [...head.branches, { name: 'next', sha: 'eeeeeee' }] };
  menu.fire('toggle', { newState: 'closed' });
  assert.equal(menu.all().filter((el) => el.className === 'repo-row').length, 2, 'no draw on close');
  menu.fire('toggle', { newState: 'open' });
  assert.equal(menu.all().filter((el) => el.className === 'repo-row').length, 3);
});

void test('the branch parameter of a read: none for the checked-out branch, encoded after ? or &', () => {
  assert.equal(branchQuery(viewedBranch(head, storage())), '');
  const other = { ...head, branches: [...head.branches, { name: 'feat/a b', sha: 'ccccccc' }] };
  assert.equal(branchQuery(viewedBranch(other, storage('feat/a b'))), '?branch=feat%2Fa%20b');
  assert.equal(branchQuery(viewedBranch(head, storage('main')), '&'), '&branch=main');
});

void test('Home, Health and Architecture follow the branch, and the menu says so', () => {
  assert.deepEqual([...FOLLOWING], ['home', 'health', 'codebase']);
  assert.match(FOLLOWS, /^Home, Health and Architecture follow the branch/u);
});

const wordsOf = (el) => el.textContent.replaceAll(/\s+/gu, ' ').trim();

void test('the strip is hidden on the checkout; on another branch it says what the open view shows', () => {
  const strip = document.createElement('div');
  drawBranchNote(strip, head, 'health', { storage: storage() });
  assert.equal(strip.hidden, true, 'nothing to say on the checked-out branch');
  drawBranchNote(strip, head, 'health', { storage: storage('main') });
  assert.equal(strip.hidden, false);
  assert.equal(strip.dataset.follows, 'true');
  assert.match(wordsOf(strip), /Health shows main not checked out, read from git without a checkout\./u);
  drawBranchNote(strip, head, 'map', { storage: storage('main') });
  assert.equal(strip.dataset.follows, 'false');
  assert.match(wordsOf(strip), /Execution shows the checkout, feat\/x, not main\./u);
  drawBranchNote(strip, head, 'agents', { storage: storage('main') });
  assert.match(wordsOf(strip), /not main: it edits the agent files there\./u);
});

void test('the button of the strip goes back to the checked-out branch and redraws', () => {
  const kept = storage('main');
  const strip = document.createElement('div');
  let changed = 0;
  drawBranchNote(strip, head, 'inbox', { storage: kept, changed: () => (changed += 1) });
  const back = strip.all().find((el) => el.tagName?.toLowerCase() === 'button');
  assert.equal(back.textContent.trim(), 'View feat/x');
  back.fire('click');
  assert.equal(kept.getItem(BRANCH_KEY), null);
  assert.equal(changed, 1);
});

void test('every view of the router has the strip on another branch, by its own name, and none on the checkout', () => {
  for (const view of VIEWS) {
    const strip = document.createElement('div');
    drawBranchNote(strip, head, view, { storage: storage() });
    assert.equal(strip.hidden, true, `${view} on the checkout`);
    drawBranchNote(strip, head, view, { storage: storage('main') });
    assert.equal(strip.hidden, false, `${view} on main`);
    assert.equal(strip.dataset.follows, String(FOLLOWING.has(view)), view);
    assert.doesNotMatch(wordsOf(strip), /^This view/u, `${view} is named`);
    assert.ok(
      strip.all().some((el) => el.tagName?.toLowerCase() === 'button'),
      `${view} has the way back`,
    );
    drawBranchNote(strip, head, view, { storage: storage('feat/x') });
    assert.equal(strip.hidden, true, `${view} with the checked-out branch chosen`);
  }
});
