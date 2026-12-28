import assert from 'node:assert/strict';
import { test } from 'node:test';

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.on = {};
    this.disabled = false;
    this.parent = null;
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }
  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof El) {
        kid.parent = this;
      }
    }
    this.children.push(...kids);
  }
  remove() {
    this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  addEventListener(name, fn) {
    this.on[name] = fn;
  }
  get textContent() {
    return this.children.map((c) => (c instanceof El ? c.textContent : String(c))).join('');
  }
}

const body = new El('body');
globalThis.document = {
  createElement: (tag) => new El(tag),
  createElementNS: (_ns, tag) => new El(tag),
  body,
  querySelector: (selector) => all(body).find((one) => one.attrs.get('class') === selector.slice(1)) ?? null,
};

const all = (el) => [el, ...el.children.filter((c) => c instanceof El).flatMap(all)];
const byClass = (el, name) => all(el).filter((one) => (one.attrs.get('class') ?? '').split(' ').includes(name));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const { indexSeen, plans, removePlan, standing } = await import('./plan-index.mjs');
const { plansNow, takePlans } = await import('../../shell/plan-feed.mjs');

const settled = { id: 'one', question: 'One?', status: 'settled', answer: 'yes' };

function session(id, over = {}) {
  return {
    id,
    idea: `Plan ${id}`,
    state: 'done',
    updatedAt: '2026-12-20T10:00:00Z',
    decisions: [settled],
    draft: { title: id, tickets: [{ id: 'a', title: 'A' }] },
    signoff: { story: true, code: true },
    ...over,
  };
}

const SESSIONS = [
  session('draft', { signoff: {} }),
  session('ready'),
  session('live', { published: { parent: 10, created: [11, 12] } }),
  session('old', { published: { parent: 20, created: [21] } }),
];

function uiOf(over = {}) {
  const posts = [];
  const went = [];
  const ok = over.ok ?? true;
  const ui = {
    redraws: 0,
    state: {
      key: '',
      at: 5,
      doneOpen: false,
      model: { features: [{ n: 10 }], shipped: [{ n: 20 }] },
      nav: {
        post: async (path, payload) => {
          posts.push([path, payload]);
          return ok;
        },
        go: (hash) => went.push(hash),
      },
      ...over.state,
    },
    outdate() {
      ui.state.at = 0;
    },
    redraw() {
      ui.redraws += 1;
    },
  };
  return { ui, posts, went };
}

const NOW = Date.parse('2026-12-20T10:05:00Z');

test('the plans list shows the non-empty groups in order, with a muted count, and folds the shipped ones', () => {
  const { ui } = uiOf();
  const el = plans(ui, SESSIONS, NOW);
  const heads = all(el).filter((one) => one.tag === 'h2');
  assert.deepEqual(
    heads.map((one) => one.textContent),
    ['Drafting1', 'Waiting for your go1', 'On the board1'],
  );
  assert.deepEqual(
    heads.map((one) => byClass(one, 'plan-count')[0].textContent),
    ['1', '1', '1'],
  );
  const fold = byClass(el, 'plan-fold')[0];
  assert.equal(fold.textContent, 'Show 1 shipped plan');
  assert.equal(fold.attrs.get('aria-expanded'), 'false');
  assert.equal(all(el).filter((one) => one.tag === 'li').length, 3);
  fold.on.click();
  assert.equal(ui.state.doneOpen, true);
  const open = plans(ui, SESSIONS, NOW);
  assert.equal(all(open).filter((one) => one.tag === 'li').length, 4);
  assert.equal(byClass(open, 'plan-fold')[0].textContent, 'Hide shipped plans');
});

test('each row keeps its title, status and time, with a pie that fills by group', () => {
  const { ui } = uiOf({ state: { doneOpen: true } });
  const rows = all(plans(ui, SESSIONS, NOW)).filter((one) => one.tag === 'li');
  const link = rows[2].children[0];
  assert.equal(link.attrs.get('href'), '#plan/live');
  assert.equal(byClass(link, 'plan-state')[0].textContent, '2 tickets on the board');
  assert.ok(link.textContent.includes('Plan live'));
  const pies = rows.map((row) =>
    all(row)
      .find((one) => one.tag === 'path')
      .attrs.get('d'),
  );
  assert.equal(new Set(pies).size, 4);
  assert.equal(byClass(rows[0], 'chip').length, 0);
});

test('the trash button names what it does, drafts and published plans apart', () => {
  const { ui } = uiOf({ state: { doneOpen: true } });
  const bins = byClass(plans(ui, SESSIONS, NOW), 'plan-bin');
  assert.deepEqual(
    bins.map((one) => one.attrs.get('aria-label')),
    [
      'Delete this draft',
      'Delete this draft',
      'Remove from the list. The tickets stay on the board',
      'Remove from the list. The tickets stay on the board',
    ],
  );
  assert.deepEqual(
    bins.map((one) => one.attrs.get('title')),
    bins.map((one) => one.attrs.get('aria-label')),
  );
  assert.equal(bins[0].attrs.get('type'), 'button');
});

test('deleting hides the plan, posts the delete and offers an Undo that restores it', async () => {
  const { ui, posts } = uiOf();
  const bin = byClass(plans(ui, SESSIONS, NOW), 'plan-bin')[0];
  bin.on.click();
  assert.equal(bin.disabled, true);
  assert.deepEqual(indexSeen(ui.state.model)[0], ['draft']);
  const left = all(plans(ui, SESSIONS, NOW)).filter((one) => one.tag === 'li');
  assert.equal(left.length, 2);
  await flush();
  assert.deepEqual(posts, [['/plan/delete', { id: 'draft' }]]);
  assert.equal(ui.state.at, 0);
  const toast = byClass(body, 'toast-undo')[0];
  assert.equal(toast.children[0].textContent, 'Deleted “Plan draft”');
  const undo = toast.children[1];
  assert.equal(undo.textContent, 'Undo');
  ui.state.at = 5;
  undo.on.click();
  await flush();
  assert.deepEqual(posts.at(-1), ['/plan/undelete', { id: 'draft' }]);
  assert.deepEqual(indexSeen(ui.state.model)[0], []);
  assert.equal(ui.state.at, 0);
  assert.equal(byClass(body, 'toast-undo').length, 0);
});

test('a refused delete brings the row back and offers no Undo', async () => {
  const { ui } = uiOf({ ok: false });
  removePlan(ui, SESSIONS[1]);
  await flush();
  assert.deepEqual(indexSeen(ui.state.model)[0], []);
  assert.equal(byClass(body, 'toast-undo').length, 0);
});

test('deleting the open plan goes back to the plans list', async () => {
  const { ui, went } = uiOf({ state: { key: 'ready' } });
  removePlan(ui, SESSIONS[1]);
  assert.deepEqual(went, ['#plan']);
  await flush();
  byClass(body, 'toast-undo')[0].children[1].on.click();
  await flush();
});

test('the index redraws when the shipped features change', () => {
  assert.deepEqual(indexSeen({ shipped: [{ n: 20 }, { n: 7 }] }), [[], [20, 7]]);
});

test('a plan not on the board says which step comes next', () => {
  const impact = { story: { stories: [] }, places: [], ways: [], files: [], waits: [] };
  const open = [{ id: 'one', question: 'One?', status: 'asking' }];
  assert.equal(standing(session('s', { draft: null, decisions: open })), 'Q1 asks you');
  assert.equal(standing(session('s', { draft: { title: 's', tickets: [] }, signoff: {} })), 'Next: Scope');
  assert.equal(standing(session('s', { impact, signoff: {} })), 'Next: UX');
  assert.equal(standing(session('s', { impact, signoff: { story: true } })), 'Next: Architecture');
  assert.equal(standing(session('s', { impact })), 'Ready for the board');
});

test('a plan in planning says the words of its orb, and leaves the feed with a delete until its Undo', async () => {
  const one = {
    id: 'draft',
    idea: 'Plan draft',
    state: 'done',
    createdAt: '2026-12-20T10:00:00Z',
    updatedAt: '2026-12-20T10:00:00Z',
    decisions: [{ id: 'one', question: 'One?', status: 'asking' }],
  };
  takePlans([one]);
  assert.equal(standing(session('draft', { signoff: {} })), plansNow()[0].word);
  const { ui } = uiOf();
  removePlan(ui, session('draft'));
  assert.deepEqual(plansNow(), []);
  await flush();
  byClass(body, 'toast')
    .at(-1)
    .children.find((el) => el.tag === 'button')
    .on.click();
  assert.equal(plansNow().length, 1);
  takePlans([]);
});

test('a plan is listed by its short name, and its whole idea is the hint', () => {
  const idea = 'The new feature, orchestrator and delamain chat boxes are not the same. Make them the same.';
  const el = plans(uiOf().ui, [session('named', { idea, name: 'Chat boxes' }), session('older', { idea })], NOW);
  assert.deepEqual(
    all(el)
      .filter((one) => one.attrs.get('title') === idea)
      .map((one) => one.textContent),
    ['Chat boxes', 'Orchestrator and delamain chat'],
  );
});
