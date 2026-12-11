// The Health view links the CI run of a repo-gates outcome, as the health checks send it to the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from './views/health.mjs';

const RUN_URL = 'https://github.com/acme/widget/actions/runs/4242';
const ROW = { id: 'repo-gates', group: 'standards', title: 'Repo gates green on main', blocking: true, url: RUN_URL };
const OUTCOMES = {
  green: { status: 'pass', detail: 'CI green at abcdef12' },
  failed: {
    status: 'fail',
    detail: `CI job "test (windows-latest)" failed at abcdef12: ${RUN_URL}`,
    fix: { command: 'gh run view 4242 --log-failed' },
  },
  pending: { status: 'pending', detail: 'CI is running at abcdef12' },
};

/** Just enough of an element for the view. */
class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = new Map();
    this.children = [];
    this.dataset = {};
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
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

  addEventListener() {}

  querySelector() {
    return null;
  }
}

const all = (node) => (node instanceof El ? [node, ...node.children.flatMap(all)] : []);

/** The Health view of the outcomes `health`, as its elements. */
function view(t, health) {
  const before = globalThis.document;
  globalThis.document = { createElement: (tag) => new El(tag), createElementNS: (_, tag) => new El(tag) };
  t.after(() => {
    globalThis.document = before;
  });
  const el = new El('main');
  render(el, { health, warnings: [] }, { post: () => Promise.resolve(true) });
  return all(el);
}

for (const [name, outcome] of Object.entries(OUTCOMES)) {
  void test(`the Health view links the CI run of the repo gates: ${name}`, (t) => {
    const health = JSON.parse(JSON.stringify({ score: 50, blocking: 1, checks: [{ ...ROW, ...outcome }] }));
    const row = view(t, health).find((e) => e.attrs.get('data-check') === 'repo-gates');
    assert.ok(row, 'no repo-gates row');
    const links = all(row).filter((e) => e.tag === 'a');
    assert.ok(
      links.some((a) => a.attrs.get('href') === RUN_URL),
      `no link to the run: ${JSON.stringify(links.map((a) => a.attrs.get('href')))}`,
    );
  });
}
