import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { askScope, blockCards, diffLines, mainAction, partOf, planDock, planFrame, summaryOf } =
  await import('./plan-frame.mjs');
const dockOf = (s, fx) => planDock(s, fx).el;
const { gateOf, interviewState, lensState, nextThings, rail, subRows } = await import('./plan-rail.mjs');
const { answerText, codeCounts, interviewStage, interviewSummary } = await import('./plan-stages.mjs');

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

test('lensState: no impact, estimating, signed, changed since the signature, blocked, then ready to sign', () => {
  assert.equal(lensState(session({ impact: null }), 'code').kind, 'blocked');
  assert.equal(lensState(session(), 'code', true).kind, 'waiting');
  const signed = lensState(session({ signoff: { code: true }, signatures: { code: { signedAt: 4 } } }), 'code');
  assert.deepEqual(signed, { kind: 'signed', word: 'signed at r4', loud: false });
  const changed = lensState(session({ signatures: { code: { signedAt: 5, changed: true, changes: [] } } }), 'code');
  assert.deepEqual(changed, { kind: 'changed', word: 'changed since r5', loud: true });
  const s = session();
  s.impact.files.push(unreadFile);
  assert.equal(lensState(s, 'code').word, 'blocked by 1');
  assert.deepEqual(lensState(session(), 'story'), { kind: 'ready', word: 'to sign', loud: true });
});

test('interviewState: the open question asks the owner by its number, else the settled count', () => {
  assert.deepEqual(interviewState(session()), { kind: 'done', word: '2 settled', loud: false });
  const s = session();
  s.decisions.push({ id: 'last', question: 'Show the last run?', status: 'asking' });
  assert.deepEqual(interviewState(s), { kind: 'asking', word: 'Q3 asks you', loud: true });
  assert.equal(interviewState(session({ state: 'thinking' })).kind, 'waiting');
});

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

test('nextThings: the open question first, then the items to fix, then each lens to sign', () => {
  const s = session();
  s.decisions.push({ id: 'last', question: 'Show the last run?', status: 'asking' });
  s.impact.files.push(unreadFile);
  assert.deepEqual(
    nextThings(s).map((t) => [t.part, t.sub, t.text]),
    [
      ['interview', null, 'answer Q3'],
      ['story', null, 'sign Story'],
      ['code', 'files', 'fix 1 in Files'],
    ],
  );
  const again = session({
    signoff: { story: true },
    signatures: { code: { signedAt: 5, changed: true, changes: [] } },
  });
  assert.deepEqual(
    nextThings(again).map((t) => t.text),
    ['sign Code again'],
  );
  assert.deepEqual(nextThings(session({ impact: null })), [{ part: 'story', sub: null, text: 'estimate the impact' }]);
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

test('partOf: the part picked, else the part of the next thing', () => {
  assert.equal(partOf(session(), 'code'), 'code');
  assert.equal(partOf(session(), 'ui'), 'story');
  assert.equal(partOf(session({ signoff: { story: true } }), null), 'code');
});

test('summaryOf, interviewSummary and codeCounts count what the part holds', () => {
  const s = session();
  s.decisions.push({ id: 'q', question: 'Q?', status: 'asking' }, { id: 'w', question: 'W?', status: 'locked' });
  assert.equal(interviewSummary(s), '4 questions: 2 settled, 1 open, 1 waits');
  assert.equal(summaryOf(s, 'story'), '1 story · 1 place · 1 way');
  assert.equal(summaryOf(s, 'code'), '2 files · 1 interface · 0 assets');
  s.impact.files.push({ change: 'remove', path: 'src/old.mjs', delta: -12 }, unreadFile);
  const n = codeCounts(s.impact);
  assert.deepEqual([n.files, n.added, n.removed, n.unread], [4, 160, 12, 2]);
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

test('mainAction: Approve again once changed, off with what blocks it as its title, Take back once signed', () => {
  const changed = mainAction(session({ signatures: { code: { signedAt: 5, changed: true } } }), {}, 'code');
  assert.equal(changed.attrs.get('data-item'), 'signoff:code');
  assert.equal(changed.textContent, 'Approve Architecture again');
  assert.equal(changed.attrs.has('disabled'), false);
  const s = session();
  s.impact.files.push(unreadFile);
  const off = mainAction(s, {}, 'code');
  assert.equal(off.attrs.has('disabled'), true);
  assert.equal(off.attrs.get('title'), 'Not read: open it.');
  assert.equal(mainAction(session(), {}, 'code').textContent, 'Approve Architecture');
  assert.equal(mainAction(session({ signoff: { code: true } }), {}, 'code').textContent, 'Take back');
});

test('rail: a row per part with its state, Next on key N, and the gate locked until every lens is signed', () => {
  const s = session({ signoff: { story: true }, signatures: { story: { signedAt: 4 } } });
  const nav = rail(s, {}, 'code');
  assert.match(item(nav, 'history').textContent, /r6/);
  assert.match(item(nav, 'part:story').textContent, /signed at r4/);
  assert.equal(item(nav, 'part:code').attrs.get('aria-current'), 'true');
  assert.ok(item(nav, 'sub:code:files'));
  assert.match(item(nav, 'next').textContent, /Next: sign Code.*1 need you/);
  assert.match(item(nav, 'gate').textContent, /Create 2 tickets.*1 of 2 signed/);
  assert.equal(item(nav, 'gate-create'), undefined);
  const ready = rail(session({ signoff: { story: true, code: true } }));
  assert.equal(item(ready, 'next-none').textContent, 'Nothing needs you');
  assert.match(item(ready, 'gate-create').textContent, /Next: create 2 tickets.*2 of 2 signed/);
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

test('planFrame: the Interview lists each question, its card takes the recommended answer, the Spec tab the outline, and no ticket before the gate', () => {
  const s = session();
  s.decisions.push({ id: 'last', question: 'Show the last run?', status: 'asking', recommended: 'Yes', after: [] });
  const frame = planFrame(s, { part: 'interview', iview: 'thread' });
  const text = frame.textContent;
  assert.match(text, /Q1Where do the pins live\?Per user/);
  assert.match(text, /Q3Show the last run\?/);
  assert.doesNotMatch(text, /Ticket preview|Spec draft/);
  assert.equal(
    all(frame).some((el) => el.tag === 'button' && el.textContent.startsWith('Drop')),
    false,
  );
  const tab = item(frame, 'tile:interview');
  assert.equal(tab.attrs.get('aria-selected'), 'true');
  assert.match(tab.textContent, /Questions1 open/);
  const sent = [];
  const { card } = planDock(s, { part: 'interview', ui: { state: {}, send: (one) => sent.push(one), other() {} } });
  assert.match(card.textContent, /Q3Show the last run\?Recommended: Yes/);
  click(all(card).find((el) => el.tag === 'button' && el.textContent.startsWith('Accept')));
  assert.deepEqual(sent, [{ last: 'Yes' }]);
  const spec = planFrame(s, { part: 'spec', ui: {} });
  assert.match(item(spec, 'section').textContent, /Pins/);
  assert.match(spec.textContent, /The text comes when the questions are settled\./);
});

test('rail: the state word of a row and of a sub row keeps one line and carries its whole text as its title', () => {
  const nav = rail(session(), {}, 'code');
  const word = (name) => all(item(nav, name)).find((el) => el.attrs.get('class') === 'pf-word');
  const rows = all(nav).filter((el) => /^(part|sub):/u.test(el.attrs.get('data-item') ?? ''));
  const words = rows.flatMap(all).filter((el) => el.attrs.get('class') === 'pf-word' && el.textContent);
  assert.ok(words.length > 2);
  for (const one of words) {
    assert.equal(one.attrs.get('title'), one.textContent);
  }
  assert.ok(word('sub:code:files'));
});
