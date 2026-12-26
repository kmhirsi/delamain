import assert from 'node:assert/strict';
import { test } from 'node:test';

const { askScope, blockCards, diffLines, partOf, planDock, planFrame } = await import('./plan-frame.mjs');
const dockOf = (s, fx) => planDock(s, fx).el;
const { gateOf, subRows } = await import('./plan-rail.mjs');
const { interviewStage } = await import('./plan-stages.mjs');
const { answerText } = await import('./plan-session.mjs');

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.on = {};
    this.style = {};
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  append(...kids) {
    this.children.push(...kids);
  }
  replaceChildren(...kids) {
    this.children = kids;
  }
  addEventListener(name, fn) {
    this.on[name] = fn;
  }
  get dataset() {
    const data = [...this.attrs].filter(([name]) => name.startsWith('data-'));
    return Object.fromEntries(data.map(([name, value]) => [name.slice(5), value]));
  }
  querySelectorAll(selector) {
    const name = selector.replace(/^\./u, '');
    return all(this)
      .slice(1)
      .filter((one) => (one.attrs.get('class') ?? '').split(' ').includes(name));
  }
  get textContent() {
    return this.children.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }
}

globalThis.document = {
  createElement: (tag) => new El(tag),
  createElementNS: (_ns, tag) => new El(tag),
  documentElement: new El('html'),
  visibilityState: 'hidden',
  addEventListener() {},
};
globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
globalThis.MutationObserver = class {
  observe() {}
};

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const item = (el, name) => all(el).find((one) => one.attrs.get('data-item') === name);
const click = (el) => el.on.click?.({ preventDefault() {} });

const settled = (id, question, answer) => ({ id, question, status: 'settled', answer });

function session(over = {}) {
  return {
    id: 'shelf',
    idea: 'Pin my repos on Home',
    state: 'done',
    scopeState: 'approved',
    costUsd: 1.5,
    rev: 6,
    decisions: [
      settled('storage', 'Where do the pins live?', 'Per user'),
      settled('order', 'Ordered how?', 'Last run'),
    ],
    outline: [{ title: 'Pins', status: 'locked' }],
    draft: {
      title: 'Pins',
      tickets: [
        { id: 'a', title: 'Store' },
        { id: 'b', title: 'Shelf' },
      ],
    },
    impact: {
      story: { stories: [{ change: 'modify', name: 'Start a plan', ok: true }] },
      places: [{ change: 'extend', id: 'home', ok: true }],
      ways: [{ change: 'new', from: 'home', to: 'plan' }],
      files: [
        { change: 'edit', path: 'src/home.mjs', delta: 40, read: true, ok: true },
        { change: 'new', path: 'src/shelf.mjs', delta: 90, ok: true },
      ],
      interfaces: [{ change: 'add', name: 'GET /pins', ok: true }],
      assets: [],
      decisions: [],
    },
    signoff: {},
    signatures: {},
    revisions: [
      { rev: 1, by: 'planner', what: 'Wrote the draft', costUsd: 0.4, parts: ['story'] },
      { rev: 2, by: 'planner', what: 'Estimated the impact', costUsd: 0.3, parts: ['code'] },
    ],
    ...over,
  };
}

const unreadFile = { change: 'edit', path: 'src/deep/home.css', delta: 30, ok: false, why: 'Not read: open it.' };

test('subRows: a row changed since the signature says so before it says it fails', () => {
  const s = session({
    signatures: {
      code: { signedAt: 5, changed: true, changes: [{ kind: 'file', key: 'src/shelf.mjs', change: 'changed' }] },
    },
  });
  s.impact.files.push(unreadFile);
  const [files, interfaces, assets] = subRows(s, 'code');
  assert.deepEqual(
    [files.key, files.kind, files.word, files.count, files.fails],
    ['files', 'changed', '1 changed', 3, 1],
  );
  assert.deepEqual([interfaces.kind, assets.kind], ['ok', 'ok']);
  const story = subRows(session(), 'story').map((r) => r.key);
  assert.deepEqual(story, ['story', 'places', 'ways']);
});

test('gateOf: ready only once every lens is signed and no question is open', () => {
  const open = gateOf(session({ signoff: { story: true }, signatures: { code: { changed: true } } }));
  assert.deepEqual(
    open.segs.map((one) => one.kind),
    ['signed', 'changed'],
  );
  assert.deepEqual([open.signed, open.of, open.tickets, open.ready], [1, 2, 2, false]);
  assert.equal(gateOf(session({ signoff: { story: true, code: true } })).ready, true);
  const asking = session({ signoff: { story: true, code: true } });
  asking.decisions.push({ id: 'q', question: 'Q?', status: 'asking' });
  assert.equal(gateOf(asking).ready, false);
  assert.equal(gateOf(session({ signoff: { story: true, code: true }, published: true })).ready, false);
});

test('partOf: a station that is open, else the one the plan stands at; Build shows the tickets', () => {
  assert.equal(partOf(session(), 'spec'), 'spec');
  assert.equal(partOf(session({ impact: null }), 'code'), 'story');
  assert.equal(partOf(session({ signoff: { story: true } }), null), 'code');
  const published = { parent: 9, complete: true, created: [] };
  assert.equal(partOf(session({ signoff: { story: true, code: true }, published }), null), 'tickets');
});

test('diffLines: the fields that differ, then a new or a removed item on one line', () => {
  assert.deepEqual(diffLines({ delta: 90, note: 'shelf' }, { delta: 120, note: 'shelf' }), ['delta: 90 → 120']);
  assert.deepEqual(diffLines(null, { note: 'reads the last run' }), ['new: reads the last run']);
  assert.deepEqual(diffLines({ path: 'src/a.mjs' }, null), ['was src/a.mjs']);
});

test('blockCards: on Code the file that fails names the card and its reason is the line', () => {
  const s = session();
  s.impact.files.push(unreadFile);
  assert.deepEqual(blockCards(s, 'code', ['Not read: open it.', 'Choose a store?']), [
    ['home.css', 'Not read: open it.'],
    ['Choose a store?', null],
  ]);
  assert.deepEqual(blockCards(s, 'story', ['Approve it.']), [['Approve it.', null]]);
});

test('askScope: the open question is answered in the box; a part asks its planner', () => {
  const s = session();
  s.decisions.push({ id: 'q', question: 'Q?', status: 'asking' });
  assert.deepEqual(askScope(s, 'interview'), {
    scope: 'Q3',
    send: 'Answer Q3',
    placeholder: 'Answer Q3 in your own words…',
  });
  assert.deepEqual(askScope(session(), 'code'), {
    scope: 'Architecture',
    send: 'Send to the planner',
    busy: false,
    placeholder: 'Ask for a change to the architecture, or ask why a file is on it',
  });
  const ui = session({ screens: [{ id: 'home', title: 'Home with the shelf' }] });
  assert.deepEqual(
    [askScope(ui, 'ui', { selected: 'home' }).scope, askScope(ui, 'ui', { selected: 'home' }).send],
    ['Home with the shelf', 'Send to the designer'],
  );
});

test('interviewStage: a settled question takes one line, a question that waits is dashed', () => {
  const s = session();
  s.decisions.push({ id: 'w', question: 'Unpin?', status: 'locked' });
  const lines = all(interviewStage(s, {})).filter((el) => el.tag === 'li');
  assert.deepEqual(
    lines.map((el) => el.attrs.get('data-status')),
    ['settled', 'settled', 'waiting'],
  );
  assert.match(lines[0].textContent, /Q1Where do the pins live\?Per user/);
});

test('planDock: the Planner chat shows the last turns of the part over its box; Read the thread opens the History', () => {
  const opened = [];
  const s = session({
    revisions: [
      { n: 1, by: 'planner', what: 'Wrote the draft', costUsd: 0.4, parts: ['story'] },
      { n: 2, by: 'planner', what: 'Estimated the impact', costUsd: 0.3, parts: ['code'] },
    ],
  });
  const dock = dockOf(s, { part: 'code', historyOpen: () => opened.push('history') });
  assert.equal(dock.tag, 'aside');
  assert.equal(dock.attrs.get('aria-label'), 'Planner');
  assert.equal(dock.attrs.get('data-part'), 'code');
  assert.equal(dock.children[0].attrs.get('data-pet-slot'), '', 'the pet lands on the Planner head');
  assert.match(dock.textContent, /Architecture with the planner · 1 turn · \$0\.30/);
  const turns = dock.children.findIndex((el) => el.tag === 'ol');
  const box = dock.children.findIndex((el) => el.tag === 'form');
  assert.ok(turns >= 0 && box > turns, 'the box sits under the last turns');
  assert.match(dock.children[turns].textContent, /Estimated the impact/);
  assert.doesNotMatch(dock.children[turns].textContent, /Wrote the draft/);
  assert.ok(item(dock.children[box], 'ask'));
  click(item(dock, 'read-thread'));
  assert.deepEqual(opened, ['history']);
  const quiet = dockOf(s, { part: 'interview' });
  assert.match(quiet.textContent, /Questions with the planner · 0 turns/);
  assert.equal(item(quiet, 'read-thread'), undefined);
  assert.equal(
    quiet.children.some((el) => el.tag === 'ol'),
    false,
  );
  assert.ok(item(quiet, 'ask'));
});

test('answerText: the screens a question settles read as their titles; other answers as they are', () => {
  const screens = JSON.stringify([
    { id: 'home', title: 'Home shelf' },
    { id: 'edit', title: 'Edit pins' },
  ]);
  assert.equal(answerText(screens), 'Home shelf, Edit pins');
  assert.equal(answerText(JSON.stringify(['a', 'b'])), '["a","b"]');
  assert.equal(answerText('[not json'), '[not json');
  assert.equal(answerText('Per user'), 'Per user');
  assert.equal(answerText(null), '');
  const s = session();
  s.decisions.push(settled('screens', 'Which screens?', screens));
  const text = interviewStage(s, {}).textContent;
  assert.match(text, /Home shelf, Edit pins/);
  assert.doesNotMatch(text, /"title"/);
});

test('planFrame: Questions lists each question over the scope that grows, and its card takes the recommended answer', () => {
  const s = session({ draft: null, scopeState: null });
  s.decisions.push({ id: 'last', question: 'Show the last run?', status: 'asking', recommended: 'Yes', after: [] });
  const frame = planFrame(s, { iview: 'thread' });
  assert.equal(frame.attrs.get('data-station'), 'interview');
  assert.match(frame.textContent, /Q1Where do the pins live\?Per user/);
  assert.match(frame.textContent, /Show the last run\?/);
  assert.match(frame.textContent, /Written as you answer\.Per userLast runStill to writePins/);
  const station = item(frame, 'tile:interview');
  assert.equal(station.attrs.get('aria-current'), 'step');
  assert.match(station.textContent, /Questions1 open/);
  const sent = [];
  const { card } = planDock(s, { part: 'idea', ui: { state: {}, send: (one) => sent.push(one), other() {} } });
  assert.match(card.textContent, /Q3Show the last run\?Recommended: Yes/);
  click(all(card).find((el) => el.tag === 'button' && el.textContent.startsWith('Accept')));
  assert.deepEqual(sent, [{ last: 'Yes' }]);
});

test('planFrame: Scope is one sheet with an Approve, and Take back once it is approved', () => {
  const calls = [];
  const fx = { ui: {}, approveScope: () => calls.push('approve'), takeBack: (part) => calls.push(part) };
  const s = session({ scopeState: 'open', impact: null });
  s.draft.body = '## Pins\n\nThe owner pins a repo.';
  const open = planFrame(s, fx);
  assert.match(open.textContent, /The owner pins a repo\./);
  assert.equal(item(open, 'signoff:spec'), undefined);
  click(item(open, 'approve-scope'));
  const approved = planFrame(Object.assign({}, s, { scopeState: 'approved' }), { ...fx, part: 'spec' });
  assert.match(approved.textContent, /Approved/);
  click(item(approved, 'signoff:spec'));
  assert.deepEqual(calls, ['approve', 'spec']);
});
