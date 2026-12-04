// The 'Code search vs grep' block of the Insights view (#132): the calls per day of code search against Grep and
// Glob in the selected range, as a chart and as a table. The view is drawn on a small fake DOM.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { insights } from './webui-insights.mjs';

const DAY = 24 * 3600e3;
const NOON1 = Date.parse('2026-11-10T12:00:00Z');
const NOON2 = NOON1 + DAY;
const TITLE = /^\s*code search vs grep\s*$/iu;

const record = (ms, tools) => ({
  t: new Date(ms).toISOString(),
  key: 'p1',
  ticket: 1,
  role: 'coder',
  model: 'haiku',
  effort: 'medium',
  costUsd: 1,
  usage: { input: 1, output: 1 },
  tools,
});

/** Day 1: 3 search calls, 7 of Grep and Glob. Day 2: 11 and 13. One record is long before the range. */
const USAGE = [
  record(NOON1 - 40 * DAY, { 'mcp__cocoindex-code__search': 97, Grep: 89 }),
  record(NOON1, { 'mcp__cocoindex-code__search': 1, Grep: 5, Read: 40 }),
  record(NOON1 + 1000, { mcp__plugin_cocoindex__find: 2, Glob: 2, mcp__other__search: 50 }),
  record(NOON2, { 'mcp__cocoindex-code__search': 11, Grep: 4, Glob: 9 }),
];

const dataName = (name) => `data-${String(name).replaceAll(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.attrs = new Map();
    this.childNodes = [];
    this.parentElement = null;
    this.listeners = new Map();
    this.style = {};
    this.dataset = new Proxy(
      {},
      {
        get: (_, name) => this.attrs.get(dataName(name)),
        set: (_, name, value) => {
          this.attrs.set(dataName(name), String(value));
          return true;
        },
      },
    );
  }

  get children() {
    return this.childNodes.filter((c) => c instanceof El);
  }

  get className() {
    return this.attrs.get('class') ?? '';
  }

  set className(value) {
    this.attrs.set('class', value);
  }

  get textContent() {
    return this.childNodes.map((c) => (c instanceof El ? c.textContent : c)).join(' ');
  }

  set textContent(text) {
    this.replaceChildren(String(text));
  }

  setAttribute(name, value) {
    this.attrs.set(name, String(value));
  }

  getAttribute(name) {
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name) {
    this.attrs.delete(name);
  }

  toggleAttribute(name, force = !this.attrs.has(name)) {
    if (force) {
      this.attrs.set(name, '');
    } else {
      this.attrs.delete(name);
    }
    return force;
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof El) {
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof El ? kid : String(kid));
    }
  }

  appendChild(kid) {
    this.append(kid);
    return kid;
  }

  prepend(...kids) {
    const rest = this.childNodes.splice(0);
    this.append(...kids);
    this.childNodes.push(...rest);
  }

  replaceChildren(...kids) {
    this.childNodes = [];
    this.append(...kids);
  }

  /** Only `:scope > .class`, which the view uses to find its drawn body. */
  querySelector(selector) {
    const name = selector.split('.').at(-1);
    return this.children.find((c) => c.className.split(' ').includes(name)) ?? null;
  }

  addEventListener(type, fn) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
}

const all = (el) => [el, ...el.children.flatMap((c) => all(c))];

async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await tick();
  }
}

/** Draws the Insights view on the numbers of USAGE from `from`; returns the root element. */
async function draw(t, range, from) {
  globalThis.document = {
    createElement: (tag) => new El(tag),
    createElementNS: (_, tag) => new El(tag),
  };
  const data = { ...insights({ usage: USAGE, from, to: NOON2 + DAY }), previous: null };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const body = String(url).startsWith('/insights') ? data : { lessons: [], retro: null };
    return { ok: true, status: 200, json: async () => structuredClone(body) };
  });
  const { render } = await import('./v2/views/insights.mjs');
  const el = new El('div');
  const nav = { query: { range, scope: 'repo' }, redraw: () => render(el, {}, nav) };
  render(el, {}, nav);
  await settle();
  return el;
}

const headingOf = (el) => all(el).find((e) => TITLE.test(e.textContent));

/** Presses or releases the 'Table view' button of the page. */
async function toggleTables(el) {
  const button = all(el).find((e) => e.tagName === 'BUTTON' && /table view/iu.test(e.textContent));
  assert.ok(button, 'the page has a Table view button');
  for (const fn of button.listeners.get('click') ?? []) {
    fn({ type: 'click', target: button, currentTarget: button, preventDefault: () => {} });
  }
  await settle();
}

/** The table of the block: the one in the nearest element around its heading that holds a table. */
function tableOf(el) {
  let node = headingOf(el);
  assert.ok(node, 'the Code search vs grep block is there');
  while (node && !all(node).some((e) => e.tagName === 'TABLE')) {
    node = node.parentElement;
  }
  assert.ok(node && !/spend per day/iu.test(node.textContent), 'the block has its own table view');
  return all(node).find((e) => e.tagName === 'TABLE');
}

/** The numbers of each body row of a table, without its first cell (the day). */
const rowsOf = (table) =>
  all(table)
    .filter((e) => e.tagName === 'TR' && e.children.some((c) => c.tagName === 'TD'))
    .map((tr) => tr.children.slice(1).map((c) => Number(c.textContent)));

/** The row that holds the search count and the Grep+Glob count of one day. */
const hasDay = (rows, search, grep) => rows.some((r) => r.includes(search) && r.includes(grep));

void test('the Insights view has the Code search vs grep block', async (t) => {
  const el = await draw(t, '7d', NOON1 - DAY);
  assert.ok(headingOf(el), 'a block is headed Code search vs grep');
});

void test('the table view of the block gives the calls per day of search and of Grep+Glob', async (t) => {
  const el = await draw(t, '30d', NOON1 - DAY);
  await toggleTables(el);
  const rows = rowsOf(tableOf(el));
  await toggleTables(el);
  assert.ok(hasDay(rows, 3, 7), `day 1 has 3 search and 7 Grep+Glob calls: ${JSON.stringify(rows)}`);
  assert.ok(hasDay(rows, 11, 13), `day 2 has 11 search and 13 Grep+Glob calls: ${JSON.stringify(rows)}`);
  assert.ok(!rows.flat().includes(97) && !rows.flat().includes(89), 'a day before the range is left out');
});

void test('the block follows the selected range', async (t) => {
  const el = await draw(t, '24h', NOON2 - 1000);
  await toggleTables(el);
  const rows = rowsOf(tableOf(el));
  await toggleTables(el);
  assert.ok(hasDay(rows, 11, 13), `the day in the range is there: ${JSON.stringify(rows)}`);
  assert.ok(!hasDay(rows, 3, 7), 'the day before the range is left out');
});
