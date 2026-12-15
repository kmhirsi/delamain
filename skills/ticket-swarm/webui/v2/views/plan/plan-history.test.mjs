// The History of a plan session: the stage of the whole plan with one revision compared with now and its restores,
// and the History tab of a part with Compare and Restore, and on UI the versions of the mockups.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

// The Web UI server serves the orb engine at `/orbs.js`: here it is an empty module.
const hooks = `export const resolve = (name, context, next) =>
  name === '/orbs.js' ? { url: 'data:text/javascript,', shortCircuit: true } : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { changesLine, clock, compareCards, historyStage, partHistory, questionTurns, revisionsOf, versionsLine } =
  await import('./plan-history.mjs');
const { planFrame } = await import('./plan-frame.mjs');

/** An element of the fake page: its tag, attributes, children, style and listeners, and the text in it. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.on = {};
    this.style = {
      vars: {},
      setProperty: (name, value) => {
        this.style.vars[name] = value;
      },
    };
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
  focus() {}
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
const items = (el) =>
  all(el)
    .map((one) => one.attrs.get('data-item'))
    .filter(Boolean);
const flat = (kids) => kids.filter(Boolean).flatMap((k) => (k instanceof El ? all(k) : []));
const click = (el) => el.on.click?.({ preventDefault() {} });

/** A session at r5 with Story, Code and UI; `over` replaces its fields. */
function session(over = {}) {
  return {
    id: 'shelf',
    idea: 'Pin my repos on Home',
    state: 'done',
    rev: 5,
    decisions: [],
    draft: { title: 'Pins', tickets: [] },
    screens: [{ id: 'home', title: 'Home with the shelf', view: 'home', width: 1440, theme: 'dark' }],
    mockups: [
      {
        screen: 'home',
        versions: [
          { version: 1, parent: 0, costUsd: 0.2 },
          { version: 2, parent: 1, costUsd: 0.12 },
          { version: 3, parent: 1, restored: true },
        ],
        approved: 2,
      },
    ],
    impact: { story: { text: 'x', stories: [] }, places: [], ways: [], files: [], interfaces: [], assets: [] },
    signoff: { story: true },
    signatures: {},
    costUsd: 1.5,
    revisions: [
      { n: 1, at: '2026-12-14T11:31:00Z', by: 'you', what: 'The idea', parts: ['interview'], costUsd: 0.31 },
      {
        n: 2,
        at: '2026-12-14T11:46:00Z',
        by: 'planner',
        what: 'The impact',
        parts: ['story', 'code', 'ui'],
        costUsd: 0.63,
      },
      { n: 3, at: '2026-12-14T11:52:00Z', by: 'you', what: 'Signed Story', parts: ['story'] },
      { n: 4, at: '2026-12-14T12:02:00Z', by: 'designer', what: 'v2 of Home', parts: ['ui'], costUsd: 0.2 },
      { n: 5, at: '2026-12-14T12:09:00Z', by: 'planner', what: 'The order field', parts: ['code'], costUsd: 0.26 },
    ],
    ...over,
  };
}

/** The answer of `GET /plan/compare` for r3 against now: Code changed, Story the same, one version moved. */
const compared = {
  from: 3,
  to: null,
  parts: {
    interview: { changes: [] },
    story: { changes: [], signedThen: true, signedNow: true },
    code: {
      changes: [
        { kind: 'file', key: 'a.mjs', change: 'changed', was: {}, now: {} },
        { kind: 'file', key: 'b.mjs', change: 'changed', was: {}, now: {} },
        { kind: 'interface', key: 'POST /pins', change: 'added', was: null, now: {} },
      ],
      signedThen: false,
      signedNow: false,
    },
    ui: { changes: [], signedThen: false, signedNow: false },
  },
  versions: { was: { home: 1 }, now: { home: 3 } },
};

test('revisionsOf: every revision newest first, or those of one part', () => {
  assert.deepEqual(
    revisionsOf(session()).map((r) => r.n),
    [5, 4, 3, 2, 1],
  );
  assert.deepEqual(
    revisionsOf(session(), 'story').map((r) => r.n),
    [3, 2],
  );
  assert.equal(clock({ at: 'nope' }), '');
  assert.match(clock({ at: '2026-12-14T11:31:00Z' }), /^\d\d:\d\d$/u);
});

test('compareCards: what changed in each part, where each lens stood with its signature, and the versions moved', () => {
  assert.equal(changesLine(compared.parts.code.changes), '2 files changed, 1 interface new');
  assert.equal(versionsLine(session(), compared.versions), 'Home with the shelf v1 → v3');
  const cards = Object.fromEntries(compareCards(session(), compared).map((c) => [c.part, c]));
  assert.equal(cards.interview.line, 'the same');
  assert.deepEqual([cards.story.kind, cards.story.line], ['done', 'the same: signed then, signed now']);
  assert.equal(cards.code.kind, 'changed');
  assert.match(cards.code.line, /^2 files changed, 1 interface new: not signed then/u);
  assert.match(cards.ui.line, /^Home with the shelf v1 → v3/u);
});

test('historyStage: one line per revision, newest first, the newest marked now, the picked one compared', () => {
  const stage = historyStage(session(), { histRev: 3, histData: compared });
  const rows = all(stage).filter((el) => el.tag === 'tr' && el.attrs.has('data-rev'));
  assert.deepEqual(
    rows.map((r) => r.attrs.get('data-rev')),
    ['5', '4', '3', '2', '1'],
  );
  assert.match(rows[0].textContent, /The order field.*now/u);
  assert.equal(rows[2].attrs.get('aria-selected'), 'true');
  assert.match(rows[2].textContent, /compared with now/u);
  assert.match(stage.textContent, /5 revisions · r5 is now/u);
  // The total of every turn, under the table.
  assert.match(stage.textContent, /\$1\.40/u);
  assert.match(stage.textContent, /r3 compared with now/u);
});

test('historyStage: Restore rN copies the whole plan, "Only <Part> back to rN" one part, and nothing is deleted', () => {
  const posts = [];
  const stage = historyStage(session(), { histRev: 3, histData: compared, restore: (body) => posts.push(body) });
  const names = items(stage);
  assert.ok(names.includes('restore-rev:3'));
  // Only the parts that changed since r3 offer their own restore.
  assert.ok(names.includes('restore-part:code:3'));
  assert.ok(names.includes('restore-part:ui:3'));
  assert.ok(!names.includes('restore-part:story:3'));
  click(item(stage, 'restore-rev:3'));
  click(item(stage, 'restore-part:code:3'));
  assert.deepEqual(posts, [{ rev: 3 }, { rev: 3, part: 'code' }]);
  assert.match(stage.textContent, /Restore makes r6 a copy of r3\. r4 to r5 stay in this list: nothing is deleted/u);
});

test('historyStage: a revision as the plan stands offers no restore; none picked asks for one; the read shows', () => {
  const same = { ...compared, parts: { interview: { changes: [] } }, versions: { was: {}, now: {} } };
  const stage = historyStage(session(), { histRev: 3, histData: same });
  assert.ok(!items(stage).some((name) => name.startsWith('restore')));
  assert.match(stage.textContent, /nothing to restore/u);
  assert.match(historyStage(session(), {}).textContent, /Pick a revision to compare it with now/u);
  assert.match(historyStage(session(), { histRev: 3 }).textContent, /Reading r3/u);
  assert.match(
    historyStage(session(), { histRev: 3, histError: 'No such revision.' }).textContent,
    /No such revision/u,
  );
});

test('historyStage: a click on a revision picks it, the switch filters by part, and Close goes back', () => {
  const calls = [];
  const fx = {
    histPick: (rev) => calls.push(['pick', rev]),
    histFilter: (part) => calls.push(['filter', part]),
    historyClose: () => calls.push(['close']),
  };
  const stage = historyStage(session(), fx);
  click(item(stage, 'rev:4'));
  click(item(stage, 'parts:code'));
  click(item(stage, 'parts:all'));
  click(item(stage, 'history-close'));
  assert.deepEqual(calls, [['pick', 4], ['filter', 'code'], ['filter', null], ['close']]);
  const story = historyStage(session(), { histPart: 'story' });
  assert.deepEqual(
    all(story)
      .filter((el) => el.tag === 'tr' && el.attrs.has('data-rev'))
      .map((r) => r.attrs.get('data-rev')),
    ['3', '2'],
  );
});

test('partHistory: each revision of the part with Compare and Restore, the newest marked now', () => {
  const calls = [];
  const fx = { historyOpen: (rev, part) => calls.push(['open', rev, part]), restore: (body) => calls.push(body) };
  const out = flat(partHistory(session(), fx, 'code'));
  const names = new Set(out.map((el) => el.attrs.get('data-item')).filter(Boolean));
  // r5 is the plan as it stands: nothing to compare it with.
  assert.ok(!names.has('compare-rev:5'));
  assert.ok(names.has('compare-rev:2'));
  click(out.find((el) => el.attrs.get('data-item') === 'compare-rev:2'));
  click(out.find((el) => el.attrs.get('data-item') === 'restore-rev:code:2'));
  assert.deepEqual(calls, [['open', 2, 'code'], { rev: 2, part: 'code' }]);
  // Story last changed at r3: r3 is Story as it stands, so it is the one marked now.
  const story = new Set(flat(partHistory(session(), fx, 'story')).map((el) => el.attrs.get('data-item')));
  assert.ok(!story.has('compare-rev:3'));
  assert.ok(story.has('compare-rev:2'));
});

test('partHistory on UI: each version of each mockup as a card, with Compare, Restore and Branch but on the one shown', () => {
  const calls = [];
  const fx = {
    restoreVersion: (screen, v) => calls.push(['restore', screen, v]),
    compareTo: (screen, v) => calls.push(['compare', screen, v]),
    branch: (screen, v) => calls.push(['branch', screen, v]),
  };
  const out = flat(partHistory(session(), fx, 'ui'));
  const list = out.find((el) => el.attrs.get('data-item') === 'versions:home');
  assert.deepEqual(
    list.children.map((li) => li.attrs.get('data-v')),
    ['3', '2', '1'],
  );
  // v3 is the newest, so the one shown: it is to approve, and has no links.
  assert.equal(list.children[0].attrs.get('aria-current'), 'true');
  assert.match(list.children[0].textContent, /v3.*to approve.*restored from v1/u);
  assert.match(list.children[1].textContent, /v2 · \$0\.12approved.*drawn from v1/u);
  assert.match(list.children[2].textContent, /v1.*the first draw/u);
  const names = new Set(out.map((el) => el.attrs.get('data-item')).filter(Boolean));
  for (const name of ['restore-v:home:3', 'compare-v:home:3', 'branch-v:home:3']) {
    assert.ok(!names.has(name), name);
  }
  for (const name of ['restore-v:home:1', 'compare-v:home:1', 'branch-v:home:1', 'compare-v:home:2']) {
    assert.ok(names.has(name), name);
  }
  for (const name of ['restore-v:home:1', 'compare-v:home:2', 'branch-v:home:1']) {
    click(out.find((el) => el.attrs.get('data-item') === name));
  }
  assert.deepEqual(calls, [
    ['restore', 'home', 1],
    ['compare', 'home', 2],
    ['branch', 'home', 1],
  ]);
});

test('planFrame: History on the rail opens the History of the plan in place of the stage, and closes it again', () => {
  const calls = [];
  const fx = { historyOpen: () => calls.push('open'), historyClose: () => calls.push('close') };
  const closed = planFrame(session(), fx);
  assert.notEqual(closed.attrs.get('data-part'), 'history');
  assert.equal(item(closed, 'history').attrs.get('aria-pressed'), 'false');
  click(item(closed, 'history'));
  const open = planFrame(session(), { ...fx, history: true });
  assert.equal(open.attrs.get('data-part'), 'history');
  assert.equal(item(open, 'history').attrs.get('aria-pressed'), 'true');
  assert.ok(item(open, 'revisions'));
  // No part is current on the rail while the History is open.
  assert.ok(!all(open).some((el) => el.attrs.get('aria-current') === 'true'));
  click(item(open, 'history'));
  assert.deepEqual(calls, ['open', 'close']);
});

test('historyStage: each part of a row says whether it was signed at that revision', () => {
  const signed = { 3: { story: 'signed' }, 5: { story: 'signed', code: 'changed' } };
  const revisions = structuredClone(session().revisions);
  for (const r of revisions) {
    r.signed = signed[r.n];
  }
  const stage = historyStage(session({ revisions }), {});
  const chips = all(stage).filter((el) => el.attrs.get('class') === 'ph-part');
  const of = (rev) =>
    chips.filter((el) => all(stage).find((tr) => tr.attrs.get('data-rev') === rev && all(tr).includes(el)));
  const r3 = of('3')[0];
  assert.equal(r3.attrs.get('data-signed'), 'signed');
  assert.equal(r3.attrs.get('title'), 'Story was signed at r3');
  assert.ok(all(r3).some((el) => el.attrs.get('data-mark') === 'done'));
  const r5 = of('5')[0];
  assert.equal(r5.attrs.get('data-signed'), 'changed');
  assert.ok(all(r5).some((el) => el.attrs.get('data-mark') === 'changed'));
  // A part with no signature at that revision has no mark.
  const r2 = of('2');
  assert.deepEqual(
    r2.map((el) => [el.textContent, el.attrs.has('data-signed')]),
    [
      ['Story', false],
      ['Code', false],
      ['UI', false],
    ],
  );
});

test('historyStage: Diff on a changed part opens what changed between the revision and now', () => {
  const calls = [];
  const fx = { histRev: 3, histData: compared, diffTo: (key) => calls.push(key) };
  const closed = historyStage(session(), fx);
  // Only the parts that changed offer Diff.
  assert.ok(item(closed, 'cmp-diff:code'));
  assert.ok(item(closed, 'cmp-diff:ui'));
  assert.ok(!item(closed, 'cmp-diff:story'));
  click(item(closed, 'cmp-diff:code'));
  assert.deepEqual(calls, ['cmp:code:3']);

  const withFields = {
    ...compared,
    parts: {
      ...compared.parts,
      code: {
        ...compared.parts.code,
        changes: [
          {
            kind: 'file',
            key: 'src/a.mjs',
            change: 'changed',
            was: { delta: '+70', note: 'x' },
            now: { delta: '+96', note: 'y' },
          },
          { kind: 'interface', key: 'POST /pins', change: 'added', was: null, now: { note: 'orders the pins' } },
        ],
      },
    },
  };
  const code = historyStage(session(), { ...fx, histData: withFields, openDiff: 'cmp:code:3' });
  const lines = item(code, 'cmp-lines:code');
  assert.deepEqual(
    lines.children.map((li) => li.textContent),
    ['file a.mjs delta: +70 → +96note: x → y', 'interface POST /pins a new interface: orders the pins'],
  );
  assert.equal(item(code, 'cmp-diff:code').textContent, 'Hide');
  click(item(code, 'cmp-diff:code'));
  assert.deepEqual(calls, ['cmp:code:3', null]);

  // On UI the versions of the mockups that moved.
  const ui = historyStage(session(), { ...fx, openDiff: 'cmp:ui:3' });
  assert.deepEqual(
    item(ui, 'cmp-lines:ui').children.map((li) => li.textContent),
    ['mockup Home with the shelf v1 → v3'],
  );
  // A Diff opened at another revision stays closed here.
  assert.ok(!item(historyStage(session(), { ...fx, openDiff: 'cmp:ui:2' }), 'cmp-lines:ui'));
});

test('planFrame: the ask bar of the History asks the planner about the revision compared with now', () => {
  const sent = [];
  const fx = { history: true, histRev: 4, askSend: (...args) => sent.push(args) };
  const open = planFrame(session(), fx);
  const box = item(open, 'ask');
  assert.equal(box.attrs.get('placeholder'), 'Ask what changed between r4 and now, or what a restore would undo');
  assert.match(open.textContent, /@ r4/u);
  assert.match(item(open, 'ask-send').textContent, /Send to the planner/u);
  const form = all(open).find((el) => el.tag === 'form');
  form.on.submit({ preventDefault() {} });
  // The send names the History and the revision; the turn itself runs only once the owner sends it.
  assert.deepEqual(sent, [['history', 4, undefined]]);
  assert.match(planFrame(session(), { history: true }).textContent, /@ History/u);
});

test('the History ask bar shows the questions and answers, read only with their cost, and the one being answered', () => {
  const questions = [
    { question: 'Old one?', answer: 'Old answer.', rev: 2, costUsd: 0.01 },
    { question: 'What did the order field change?', answer: 'It sorts by room now.', rev: 4, costUsd: 0.03 },
    { question: 'And the whole plan?', answer: 'Three revisions changed the draft.', rev: null, costUsd: 0.02 },
  ];
  const open = planFrame(session({ questions }), { history: true, histRev: 4 });
  const turns = item(open, 'questions');
  assert.ok(turns, 'the dock lists the questions');
  const lines = all(turns).filter((el) => el.tag === 'li');
  assert.deepEqual(
    lines.map((li) => li.attrs.get('data-item')),
    ['question', 'answer', 'question', 'answer'],
    'the last two questions, each with its answer',
  );
  assert.match(lines[1].textContent, /Planner\s*It sorts by room now\.\s*about r4 \$0\.03 · read only, no revision/u);
  assert.match(lines[3].textContent, /about the History \$0\.02/u);
  assert.doesNotMatch(turns.textContent, /Old one/u);
  assert.match(open.textContent, /it changes nothing and does not restore/u);

  const now = questionTurns(session(), { asked: { question: 'Why r3?', rev: 3 } });
  assert.deepEqual(
    now.map((li) => li.attrs.get('data-item')),
    ['question', 'answering'],
  );
  assert.match(now[1].textContent, /Reading the history from r3…/u);
  assert.equal(questionTurns(session()).length, 0);
  assert.equal(item(planFrame(session(), { history: true }), 'questions'), undefined, 'no list with no question');
});
