import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inPlanning, planFacts, planFeed, plansNow } from './webui-plan-feed.mjs';

function homeWith(t, sessions) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-feed-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const save = (session) => {
    const file = path.join(dir, `${session.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify(session));
    renameSync(`${file}.tmp`, file);
  };
  sessions.forEach(save);
  return { home, dir, save };
}

const session = (id, more = {}) => ({
  id,
  root: path.resolve('.'),
  idea: `A thing called ${id}`,
  state: 'asking',
  createdAt: `2026-01-0${id.length}T00:00:00.000Z`,
  updatedAt: '2026-01-09T00:00:00.000Z',
  decisions: [{ id: 'q', question: 'Which?', answer: null, status: 'asking', options: ['a'.repeat(500)] }],
  ...more,
});

test('the feed holds the plans in planning, oldest first, and no plan that is on the board', (t) => {
  const { home } = homeWith(t, [
    session('aaa'),
    session('b'),
    session('cc', { published: { parent: 4, complete: true, created: [] } }),
  ]);
  assert.deepEqual(
    plansNow({ root: home, home }).map(({ id }) => id),
    ['b', 'aaa'],
  );
  assert.equal(inPlanning({ published: { parent: 4, created: [] } }), true);
  assert.equal(inPlanning({}), true);
});

test('a plan in the feed carries its short name and the facts of its next step, not its long texts', (t) => {
  const { home } = homeWith(t, [session('b', { name: 'Short name' })]);
  const [plan] = plansNow({ root: home, home });
  assert.equal(plan.name, 'Short name');
  assert.deepEqual(plan.decisions, [{ id: 'q', question: 'Which?', status: 'asking' }]);
  assert.equal(planFacts({ idea: 'x'.repeat(5000), decisions: [] }).idea.length, 600);
});

test('the plans are read once, and again only after a change of a plan file', async (t) => {
  const { home, save } = homeWith(t, [session('b')]);
  let reads = 0;
  const heard = Promise.withResolvers();
  const read = (where) => {
    reads += 1;
    return plansNow(where);
  };
  const feed = planFeed({ root: home, home, read, changed: heard.resolve });
  t.after(feed.close);
  assert.equal(JSON.parse(feed.text()).length, 1);
  feed.text();
  assert.equal(reads, 1);
  save(session('aaa'));
  await heard.promise;
  assert.equal(JSON.parse(feed.text()).length, 2);
  feed.touch();
  feed.text();
  assert.ok(reads >= 3);
});

test('with no folder of plans the feed is empty', (t) => {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-feed-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const feed = planFeed({ root: home, home, changed: () => {} });
  assert.equal(feed.text(), '[]');
  feed.close();
});
