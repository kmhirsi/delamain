// Tests for applying the optimizer's answer to the tracker, with a fake tracker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyAnswer, undoAnswer } from './optimizer-apply.mjs';
import { OPTIMIZER_SCHEMA } from '../loop/schemas.mjs';

const SOURCE = 100;
const ACCEPTANCE = ['render folder is lint clean', 'save folder is lint clean'];
const NUMBERS = { compactions: 7 };
const SOURCE_BODY = [
  '## Acceptance criteria',
  '',
  ...ACCEPTANCE.map((item) => `- [ ] ${item}`),
  '',
  '## Test seam',
  '',
  '- not an acceptance item',
].join('\n');

const child = (id, acceptance, over = {}) => ({
  id,
  title: `Lint the ${id} folder`,
  what: `lint the ${id} folder`,
  acceptance: [acceptance],
  covers: [],
  testSeam: `src/${id}/${id}.test.ts`,
  files: [`src/${id}/${id}.ts`],
  model: 'tier2',
  blockedBy: [],
  ...over,
});

const splitAnswer = (over = {}) => ({
  action: 'split',
  reason: 'the ticket is too big for one run',
  model: '',
  children: [
    // The blocked child comes first: the links must not depend on the order of the answer.
    child('save', ACCEPTANCE[1], { blockedBy: ['render'], model: 'tier1' }),
    child('render', ACCEPTANCE[0]),
  ],
  ...over,
});

/** A write counter that throws once, at write `failAt` (1-based). */
function writeCounter(failAt) {
  let writes = 0;
  return {
    write: () => {
      writes++;
      if (writes === failAt) {
        throw new Error('tracker down');
      }
    },
    writes: () => writes,
  };
}

/** The issue `n`, which must exist. */
function existing(issues, n) {
  const issue = issues.get(n);
  assert.ok(issue, `no issue #${n}`);
  return issue;
}

/** An in-memory tracker. `failAt` makes that write throw once, before it changes anything. */
function fakeTracker({ failAt = 0 } = {}) {
  const issues = new Map([[SOURCE, { n: SOURCE, title: 'Source', body: SOURCE_BODY }]]);
  const parents = new Map();
  const planned = new Map([[SOURCE, 'Tier 2']]);
  const links = new Set();
  const comments = [];
  const closed = new Set();
  const { write, writes } = writeCounter(failAt);
  let next = 200;
  const find = (n) => existing(issues, n);
  return {
    getIssue: (n) => ({ ...find(n) }),
    findIssue: (text) => [...issues.values()].find((i) => i.body.includes(text))?.n ?? null,
    createIssue({ title, body }) {
      write();
      const n = next++;
      issues.set(n, { n, title, body });
      return n;
    },
    addSubIssue(parent, n) {
      find(parent);
      find(n);
      if (parents.get(n) !== parent) {
        write();
        parents.set(n, parent);
      }
    },
    addBlockedBy(n, blocker) {
      find(n);
      find(blocker);
      const link = `${n}<-${blocker}`;
      if (!links.has(link)) {
        write();
        links.add(link);
      }
    },
    setPlanned(n, name) {
      find(n);
      write();
      planned.set(n, name);
    },
    comments: (n) => comments.filter((c) => c.n === n).map((c) => c.body),
    comment(n, body) {
      write();
      comments.push({ n, body });
    },
    reopenIssue(n) {
      find(n);
      closed.delete(n);
    },
    closeIssue(n) {
      find(n);
      closed.add(n);
    },
    state: { issues, parents, planned, links, comments, closed, writes },
  };
}

function apply(tracker, answer) {
  const logged = [];
  const result = applyAnswer({
    source: SOURCE,
    answer,
    numbers: NUMBERS,
    tracker,
    log: (line) => {
      logged.push(line);
    },
  });
  return { ...result, log: logged.join('\n') };
}

const hasReport = (comments, reason) =>
  comments.some((c) => c.n === SOURCE && c.body.includes(reason) && c.body.includes('compactions: 7'));

/** The full end state of the valid split of `splitAnswer`. */
function assertApplied(tracker) {
  const { issues, parents, planned, links, comments } = tracker.state;
  assert.equal(issues.size, 3, 'two sub-issues and no other issue');
  const subs = [...issues.values()].filter((i) => parents.get(i.n) === SOURCE);
  assert.equal(subs.length, 2, 'both are sub-issues of the source');
  const render = subs.find((s) => s.title.includes('Lint the render folder'));
  const save = subs.find((s) => s.title.includes('Lint the save folder'));
  assert.ok(render && save, 'each sub-issue has its title');
  for (const [issue, id, item] of [
    [render, 'render', ACCEPTANCE[0]],
    [save, 'save', ACCEPTANCE[1]],
  ]) {
    assert.ok(issue.body.includes(item), `${id}: acceptance item in the body`);
    assert.ok(issue.body.includes(`src/${id}/${id}.test.ts`), `${id}: test seam in the body`);
    assert.ok(issue.body.includes(`src/${id}/${id}.ts`), `${id}: owned file in the body`);
  }
  assert.equal(planned.get(render.n), 'Tier 2');
  assert.equal(planned.get(save.n), 'Tier 1');
  assert.deepEqual([...links], [`${save.n}<-${render.n}`]);
  assert.equal(planned.get(SOURCE), 'Parent');
  assert.equal(comments.length, 1, 'one comment');
  assert.ok(hasReport(comments, 'the ticket is too big for one run'), 'the comment has the reason and the numbers');
}

void test('a valid split makes the sub-issues, links, models, the Parent source and the comment', () => {
  const tracker = fakeTracker();
  const result = apply(tracker, splitAnswer());
  assert.equal(result.applied, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.children.length, 2);
  assertApplied(tracker);
});

/** An invalid answer must write nothing and log an error that matches `pattern`. */
function rejects(what, answer, pattern) {
  void test(`an answer that ${what} changes nothing and logs the errors`, () => {
    const tracker = fakeTracker();
    const result = apply(tracker, answer);
    assert.equal(result.applied, false);
    assert.ok(result.errors.length > 0);
    assert.equal(tracker.state.writes(), 0);
    assert.match(result.log, pattern);
  });
}

const split = (children) => splitAnswer({ children });

rejects('leaves an acceptance item uncovered', split([child('render', ACCEPTANCE[0])]), /save folder is lint clean/u);
rejects(
  'has a child with no test seam',
  split([child('render', ACCEPTANCE[0], { testSeam: '' }), child('save', ACCEPTANCE[1])]),
  /test seam/u,
);
rejects(
  'has a cyclic blocked-by link',
  split([
    child('render', ACCEPTANCE[0], { blockedBy: ['save'] }),
    child('save', ACCEPTANCE[1], { blockedBy: ['render'] }),
  ]),
  /cycle|cyclic/u,
);
rejects('has no children', split([]), /children/u);
rejects('has no reason', splitAnswer({ reason: '' }), /reason/u);
rejects('plans an unknown model', { action: 'replan', model: 'gpt', reason: 'try it' }, /model/u);

// A full apply makes 9 writes: 2 issues, 2 sub-issue links, 1 blocked-by link, 3 planned models, 1 comment.
for (let failAt = 1; failAt <= 9; failAt++) {
  void test(`a second apply after write ${failAt} failed completes the split with no duplicate`, () => {
    const tracker = fakeTracker({ failAt });
    assert.throws(() => apply(tracker, splitAnswer()), /tracker down/u);
    apply(tracker, splitAnswer());
    assertApplied(tracker);
  });
}

void test('applying a finished split again makes no duplicate sub-issue or comment', () => {
  const tracker = fakeTracker();
  apply(tracker, splitAnswer());
  apply(tracker, splitAnswer());
  assertApplied(tracker);
});

void test('a new model sets the planned model of the source and comments the reason', () => {
  const tracker = fakeTracker();
  apply(tracker, { action: 'replan', model: 'tier1', reason: 'the work is simple' });
  const { issues, planned, comments } = tracker.state;
  assert.equal(issues.size, 1);
  assert.equal(planned.get(SOURCE), 'Tier 1');
  assert.ok(hasReport(comments, 'the work is simple'));
});

void test('keep changes no ticket and comments the reason', () => {
  const tracker = fakeTracker();
  apply(tracker, { action: 'keep', reason: 'one file, no way to cut it' });
  const { issues, planned, links, comments } = tracker.state;
  assert.equal(issues.size, 1);
  assert.equal(links.size, 0);
  assert.equal(planned.get(SOURCE), 'Tier 2');
  assert.ok(hasReport(comments, 'one file, no way to cut it'));
});

void test('the answer schema offers split, replan and keep, with a reason', () => {
  const { properties, required } = OPTIMIZER_SCHEMA;
  assert.deepEqual(properties.action.enum.toSorted(), ['keep', 'replan', 'split']);
  assert.ok(required.includes('action'));
  assert.ok(required.includes('reason'));
  const childProps = properties.children.items.properties;
  for (const key of ['id', 'title', 'acceptance', 'testSeam', 'files', 'model', 'blockedBy']) {
    assert.ok(childProps[key], `a child has ${key}`);
  }
});

void test('the agent definition exists and points to the rubric and the swarm log', () => {
  const text = readFileSync(new URL('../../../../agents/swarm-optimizer.md', import.meta.url), 'utf8');
  assert.match(text, /^name: swarm-optimizer$/mu);
  assert.match(text, /cheapest/iu);
  assert.match(text, /update-gh-board/u);
  assert.match(text, /swarm log/iu);
});

void test('undo of a split closes the children and restores the source ticket', () => {
  const tracker = fakeTracker();
  const { children } = apply(tracker, splitAnswer());
  tracker.closeIssue(SOURCE); // the run closes a split source
  undoAnswer({ source: SOURCE, action: 'split', children, planned: 'Tier 2', tracker, log: () => null });
  const { planned, closed } = tracker.state;
  assert.deepEqual(
    [...closed].toSorted((a, b) => a - b),
    children.toSorted((a, b) => a - b),
  );
  assert.equal(planned.get(SOURCE), 'Tier 2');
});

void test('undo of a replan restores the planned model', () => {
  const tracker = fakeTracker();
  apply(tracker, { action: 'replan', model: 'tier1', reason: 'the work is simple' });
  undoAnswer({ source: SOURCE, action: 'replan', planned: 'Tier 2', tracker, log: () => null });
  assert.equal(tracker.state.planned.get(SOURCE), 'Tier 2');
  assert.equal(tracker.state.closed.size, 0);
});

void test('a replan that names the board name of a tier sets it', () => {
  const tracker = fakeTracker();
  apply(tracker, { action: 'replan', model: 'Tier 3', reason: 'a design choice is left open' });
  assert.equal(tracker.state.planned.get(SOURCE), 'Tier 3');
});
