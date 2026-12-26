import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { TreeElement, installPage, nothing } from '../../../../fixtures/attr-test-dom.mjs';

function matches(el, part) {
  const tag = /^[a-z][\w-]*/iu.exec(part)?.[0];
  const classes = [...part.matchAll(/\.([\w-]+)/gu)].map((m) => m[1]);
  const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/gu)];
  return (
    (!tag || el.tagName === tag.toUpperCase()) &&
    classes.every((name) => el.classList.contains(name)) &&
    attrs.every(([, name, value]) => (value === undefined ? el.attrs.has(name) : el.attrs.get(name) === value))
  );
}

class FakeEl extends TreeElement {
  get classList() {
    return {
      contains: (n) => this.className.split(/\s+/u).includes(n),
      add: nothing,
      remove: nothing,
      toggle: nothing,
    };
  }

  append(...kids) {
    for (const kid of kids) {
      if (kid instanceof FakeEl) {
        kid.parentElement?.remove(kid);
        kid.parentElement = this;
      }
      this.childNodes.push(kid instanceof FakeEl ? kid : String(kid));
    }
  }

  remove(kid) {
    this.childNodes = this.childNodes.filter((c) => c !== kid);
  }

  replaceChildren(...kids) {
    for (const kid of this.children) {
      kid.parentElement = null;
    }
    this.childNodes = [];
    this.append(...kids);
  }

  contains(other) {
    return other === this || this.all().includes(other);
  }

  querySelectorAll(selector) {
    return selector.split(',').flatMap((one) => {
      const own = one.trim().startsWith(':scope >');
      const part = one.replace(':scope >', '').trim().split(/\s+/u).at(-1);
      return (own ? this.children : this.all()).filter((c) => matches(c, part));
    });
  }

  click() {
    for (const listener of this.listeners.get('click') ?? []) {
      listener({ preventDefault: nothing, stopPropagation: nothing });
    }
  }
}

installPage((tag) => new FakeEl(tag));

const PIPELINE = {
  version: 1,
  stages: [
    {
      id: 'build',
      kind: 'work',
      agents: [
        { role: 'coder', agent: 'swarm-coder', owns: 'source' },
        { role: 'tester', agent: 'swarm-tester', owns: 'tests' },
      ],
    },
    { id: 'merge', kind: 'merge', order: ['base', 'coder', 'tester'], resolver: 'swarm-merger' },
    { id: 'gates', kind: 'gates', commands: ['npm run check'], fail: 'soft' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], fail: 'hard' },
    { id: 'land', kind: 'land' },
  ],
  back: { to: 'build', who: 'roles-in-findings' },
  ladder: { softFailsPerTier: 3, pin: {} },
  agents: { 'swarm-coder': { budgetUsd: 3, autocompact: 200_000 } },
  profiles: {
    light: { about: 'One worker.', remove: ['tester'], ladder: { models: ['tier1', 'tier2'] } },
  },
};

globalThis.fetch = async () => {
  await Promise.resolve();
  const answer = { pipeline: structuredClone(PIPELINE), agents: ['swarm-coder'], errors: [], file: true, diff: '' };
  return { ok: true, json: async () => Promise.resolve(answer) };
};

const hooks = `const STUB = {
  url: 'data:text/javascript,export const agentEditor = () => null; export const agentCanvas = () => null; export const markAgentFields = () => {};',
  shortCircuit: true,
};
export const resolve = (name, context, next) =>
  /agent-(?:editor|canvas)\\.mjs$/u.test(name) ? STUB : next(name, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { render, stepOut } = await import('./agents.mjs');

const tierEntries = (labels) =>
  ['tier1', 'tier2', 'tier3'].map((tier, i) => ({ tier, model: `${labels[i].toLowerCase()}-id`, label: labels[i] }));
const CLAUDE = { id: 'claude', displayName: 'Claude Code', models: tierEntries(['Haiku', 'Sonnet', 'Opus']) };
const ANTIGRAVITY = {
  id: 'antigravity',
  displayName: 'Antigravity',
  models: tierEntries(['Hydrogen', 'Neon', 'Carbon']),
};

const modelEntry = (model) => ({
  model,
  tier: `tier${model.slice(-1)}`,
  meanCost: 0.5,
  passed: 1,
  rounds: 2,
  planWhen: 'The work is small.',
});

const roleEntry = (role, more = {}) => ({
  role,
  definition: role === 'orchestrator' ? 'orchestrator' : `swarm-${role}`,
  description: 'Ticket-swarm agent. Does the work.',
  access: role === 'orchestrator' ? 'repo root, no worktree' : 'read-only',
  pinned: null,
  file: `agents/swarm-${role}.md`,
  runs: 0,
  meanMs: 0,
  meanCost: 0,
  compactions: 0,
  spawnTokens: null,
  ...more,
});

const pageModel = (active = CLAUDE, more = {}) => ({
  roster: {
    models: ['Tier 1', 'Tier 2', 'Tier 3'].map((m) => modelEntry(m)),
    roles: [
      roleEntry('coder', { runs: 3, meanMs: 120_000, meanCost: 0.25, spawnTokens: 18_230, compactions: 1.26 }),
      roleEntry('merger', { pinned: 'tier2' }),
      roleEntry('optimizer'),
      roleEntry('orchestrator'),
    ],
  },
  hive: { agents: [], free: [] },
  status: { agents: 0, free: 0 },
  provider: active,
  providers: [CLAUDE, ANTIGRAVITY],
  ...more,
});

const settle = async () => {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
};

async function draw(model, page = { el: new FakeEl('main'), aside: new FakeEl('aside'), calls: [] }, query = {}) {
  const deps = {
    agentEditor: (agent, ctx) => {
      page.calls.push({ editor: agent.role, ctx });
      return new FakeEl('section');
    },
    markAgentFields: (el, errors) => {
      page.calls.push({ marked: errors });
    },
    agentCanvas: (kind, ctx) => {
      page.calls.push({ canvas: kind, ctx });
      return new FakeEl('section');
    },
  };
  const nav = { inspector: page.aside, query, redraw: () => render(page.el, page.model, nav, deps) };
  page.model = model;
  nav.redraw();
  await settle();
  await settle();
  return page;
}

const boxOf = (el) => el.querySelector('.ag-box');
const find = (el, wanted) => el.all().find((c) => wanted(c));
const byAttr = (el, name, value) => find(el, (c) => c.getAttribute(name) === value);
const button = (el, text) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.trim() === text);
const rowText = (el, role) => byAttr(el, 'data-agent', role).textContent;
const factText = (el, tier) => byAttr(el, 'data-model', tier).textContent;
const lastOf = (page, key) => page.calls.findLast((c) => c[key]);

const badgesOf = (el) =>
  el
    .all()
    .filter((c) => c.getAttribute('role') === 'img' && / · (?:medium|high|xhigh)$/u.test(c.title))
    .map((c) => c.textContent);

const thrice = (list) => list.flatMap((item) => [item, item, item]);

void test('the head says who is at work and how many slots are free', async () => {
  const hive = {
    agents: [
      { role: 'coder', model: 'tier2' },
      { role: 'coder', model: 'tier2' },
    ],
    free: [{ key: 'p1' }],
  };
  const { el } = await draw(pageModel(CLAUDE, { hive, status: { agents: 2, free: 1 } }));
  assert.match(el.querySelector('.ag-head').textContent, /2 at work.*1 free slot(?!s)/u);
  assert.equal(el.querySelector('.ex-state').getAttribute('data-live'), 'true');
  assert.match(rowText(el, 'coder'), /2 at work/u);
});

void test('with no agent at work the head is quiet', async () => {
  const { el } = await draw(pageModel());
  assert.match(el.querySelector('.ex-state').textContent, /Nobody at work/u);
  assert.equal(el.querySelector('.ex-state').getAttribute('data-live'), 'false');
});

void test('the roles that are not in the team are on call, and a click opens one', async () => {
  const { el } = await draw(pageModel());
  const call = el.querySelector('.ag-call');
  assert.match(call.textContent, /On callOptimizerOrchestrator$/u);
  byAttr(el, 'data-item', 'call-optimizer').click();
  assert.equal(boxOf(el).hidden, false);
  assert.equal(byAttr(el, 'data-item', 'call-optimizer').getAttribute('aria-pressed'), 'true');
  byAttr(el, 'data-item', 'call-optimizer').click();
  assert.equal(boxOf(el).hidden, true);
});

void test('the small ladder names the Provider and its backup, and opens the ladder of the sheet', async () => {
  const { el } = await draw(pageModel(CLAUDE, { defaultBackup: 'antigravity' }));
  const mini = el.querySelector('.ag-mini');
  assert.match(mini.title, /Runs on Claude Code, and on Antigravity after a usage limit/u);
  const sheet = el.querySelector('.ag-sheet');
  assert.equal(sheet.hidden, true);
  mini.click();
  assert.equal(sheet.hidden, false);
  assert.equal(el.querySelector('.ag-ladder-slot').hidden, false);
  assert.equal(el.querySelector('.ag-units-slot').hidden, true);
  byAttr(el, 'data-item', 'sheet-units').click();
  assert.equal(el.querySelector('.ag-units-slot').hidden, false);
  assert.equal(stepOut(), true, 'Escape closes the sheet');
  assert.equal(sheet.hidden, true);
  assert.equal(stepOut(), false, 'then nothing is left to close');
});

void test('Edit team shows what a unit changes, and Escape leaves it with the draft kept', async () => {
  const page = await draw(pageModel());
  button(page.el, 'light').click();
  assert.equal(page.el.querySelector('.ag-changes').hidden, true);
  button(page.el, 'Edit team').click();
  assert.match(page.el.querySelector('.ag-changes').textContent, /removed agent tester.*Restore tester/u);
  assert.match(page.el.querySelector('.pipe-status').textContent, /Press \+ to add/u);
  assert.equal(button(page.el, 'Edit team'), undefined);
  assert.ok(button(page.el, 'Done'));
  assert.equal(stepOut(), true);
  assert.ok(button(page.el, 'Edit team'));
  button(page.el, 'Default').click();
});

void test('the box of an agent at work links to its tickets', async () => {
  const features = [{ n: 40, tickets: [{ n: 44, title: 'Draw the notices' }] }];
  const hive = { agents: [{ role: 'coder', model: 'tier2', key: 'p40', ticket: 44 }], free: [] };
  const page = await draw(pageModel(CLAUDE, { hive, features }));
  byAttr(page.el, 'data-agent', 'coder').click();
  const { work, close } = lastOf(page, 'editor').ctx;
  assert.equal(work.hidden, false);
  assert.equal(work.querySelector('a').getAttribute('href'), '#feature/40?sel=44');
  assert.match(work.textContent, /Draw the noticesTier 2/u);
  close();
});

void test('the ladder names each tier by its number, whatever the Provider, beside the model of the Provider', async () => {
  const { el } = await draw(pageModel(ANTIGRAVITY));
  assert.deepEqual(badgesOf(el), thrice(['T1', 'T2', 'T3']));
  assert.match(factText(el, 'tier1'), /^Tier 1/u);
  assert.match(factText(el, 'tier1'), /hydrogen-id/u);
  assert.match(factText(el, 'tier2'), /\$0\.50per run/u);
  assert.match(factText(el, 'tier2'), /50%1 of 2/u);
  assert.match(el.querySelector('.stop').textContent, /after Tier 3/u);
  assert.match(factText(el, 'tier2'), /Merger is pinned here/u);
});

void test('the header of the ladder says after how many soft FAILs a tier climbs', async () => {
  const { el } = await draw(pageModel());
  assert.match(el.querySelector('.ladder-card').textContent, /or 3 with small fixes, climbs one step/u);
});

void test('the Provider switch shows the models of the other Provider, without the numbers of the first', async () => {
  const { el } = await draw(pageModel());
  assert.match(factText(el, 'tier3'), /^Tier 3/u);
  button(el, 'Antigravity').click();
  assert.match(factText(el, 'tier3'), /^Tier 3.*carbon-id/u);
  assert.doesNotMatch(factText(el, 'tier3'), /\$0\.50/u);
  assert.equal(button(el, 'Antigravity').getAttribute('aria-pressed'), 'true');
  button(el, 'Claude Code').click();
  assert.match(factText(el, 'tier3'), /\$0\.50/u);
});

void test('a row says where the agent runs, its context at spawn, its compactions and its numbers', async () => {
  const { el } = await draw(pageModel(ANTIGRAVITY));
  assert.match(rowText(el, 'coder'), /ladder tier/u);
  assert.match(rowText(el, 'coder'), /18\.2k/u);
  assert.match(rowText(el, 'coder'), /1\.3/u);
  assert.match(rowText(el, 'coder'), /3 · 2m · \$0\.25/u);
  assert.match(rowText(el, 'coder'), /Does the work\./u);
  assert.match(rowText(el, 'merger'), /Tier 2pinned/u);
  assert.match(rowText(el, 'merger'), /–/u, 'a dash stands for no context record');
  assert.match(rowText(el, 'optimizer'), /Tier 2own tier/u);
  assert.match(rowText(el, 'orchestrator'), /session model/u);
  assert.match(rowText(el, 'orchestrator'), /repo rootno worktree/u);
});

void test('a row has a chip for each run setting of its definition in the pipeline', async () => {
  const { el } = await draw(pageModel());
  assert.match(rowText(el, 'coder'), /cap \$3\.00autocompact 200k/u);
  assert.match(rowText(el, 'merger'), /defaults/u);
});

void test('a click on a row opens the inspector of that agent on the pipeline draft', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-agent', 'coder').click();
  const { editor, ctx } = lastOf(page, 'editor');
  assert.equal(editor, 'coder');
  assert.equal(ctx.tab, 'limits');
  assert.deepEqual(ctx.draft.agents, PIPELINE.agents);
  assert.equal(boxOf(page.el).hidden, false);
  assert.ok(byAttr(page.el, 'data-agent', 'coder').classList.contains('on'));
  ctx.onTab('context');
  lastOf(page, 'editor').ctx.close();
  assert.equal(boxOf(page.el).hidden, true);
  assert.equal(boxOf(page.el).children.length, 0);
});

void test('a change of tab keeps the inspector, so what is typed in it stays', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-agent', 'coder').click();
  const [shown] = boxOf(page.el).children;
  lastOf(page, 'editor').ctx.onTab('permissions');
  await settle();
  assert.equal(page.calls.filter((c) => c.editor).length, 1);
  assert.equal(boxOf(page.el).children[0], shown);
  byAttr(page.el, 'data-agent', 'merger').click();
  assert.equal(lastOf(page, 'editor').ctx.tab, 'permissions', 'the next agent opens on the chosen tab');
});

void test('a change in the inspector shows in the row and in the save bar', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-agent', 'merger').click();
  const { ctx } = lastOf(page, 'editor');
  ctx.draft.agents['swarm-merger'] = { mcp: [] };
  ctx.onChange();
  await settle();
  await settle();
  assert.match(rowText(page.el, 'merger'), /no MCP/u);
  const bar = page.el.querySelector('.pipe-bar');
  assert.equal(bar.hidden, false);
  assert.match(bar.textContent, /Changes not saved/u);
  assert.equal(page.calls.filter((c) => c.editor).length, 1);
  assert.deepEqual(lastOf(page, 'marked').marked, [], 'the inspector gets the errors of each check');
  assert.equal(ctx.dirty(), true);
  button(page.el, 'Discard').click();
  await settle();
  await settle();
  assert.match(rowText(page.el, 'merger'), /defaults/u);
});

void test('the inspector gets the picked unit, the Providers, the save bar and the way to the canvas', async () => {
  const page = await draw(pageModel());
  button(page.el, 'light').click();
  byAttr(page.el, 'data-agent', 'coder').click();
  const { ctx } = lastOf(page, 'editor');
  assert.equal(ctx.unit, 'light');
  assert.deepEqual(
    ctx.providers.map((p) => p.id),
    ['claude', 'antigravity'],
  );
  assert.equal(ctx.dirty(), false);
  assert.equal(typeof ctx.save, 'function');
  assert.equal(typeof ctx.discard, 'function');
  button(page.el, 'Default').click();
  assert.equal(lastOf(page, 'editor').ctx.unit, null, 'another unit draws the inspector again');
  ctx.assist('swarm-coder');
  assert.equal(lastOf(page, 'canvas').canvas, 'agent');
  assert.equal(lastOf(page, 'canvas').ctx.target, 'swarm-coder');
  lastOf(page, 'canvas').ctx.close();
  await settle();
});

void test('New agent, New unit and Ask an agent replace the page with the canvas', async () => {
  const page = await draw(pageModel());
  button(page.el, 'New agent').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'agent');
  assert.equal(page.el.querySelector('.ag-page'), null);
  assert.equal(lastOf(page, 'canvas').ctx.roster, page.model.roster);
  lastOf(page, 'canvas').ctx.close();
  await settle();
  assert.ok(page.el.querySelector('.ag-page'), 'close shows the roster again');
  button(page.el, 'New unit').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'unit');
  assert.equal(lastOf(page, 'canvas').ctx.target, undefined);
  lastOf(page, 'canvas').ctx.close();
  await settle();
  button(page.el, 'light').click();
  button(page.el, 'Ask an agent…').click();
  assert.equal(lastOf(page, 'canvas').canvas, 'unit');
  assert.equal(lastOf(page, 'canvas').ctx.target, 'light');
  lastOf(page, 'canvas').ctx.close();
  await settle();
  button(page.el, 'Default').click();
});

void test('the agent that is open stays open after Ask an agent or Duplicate closes the canvas', async () => {
  const page = await draw(pageModel());
  if (!byAttr(page.el, 'data-agent', 'coder').classList.contains('on')) {
    byAttr(page.el, 'data-agent', 'coder').click();
  }
  const { ctx } = lastOf(page, 'editor');
  ctx.duplicate('swarm-coder');
  assert.equal(lastOf(page, 'canvas').canvas, 'agent');
  lastOf(page, 'canvas').ctx.close();
  await settle();
  assert.equal(
    byAttr(page.el, 'data-agent', 'coder').classList.contains('on'),
    true,
    'the row of the agent is still picked',
  );
});

void test('a unit with its own ladder dims the rungs outside it', async () => {
  const page = await draw(pageModel());
  byAttr(page.el, 'data-unit', 'light').click();
  const off = page.el.querySelectorAll('.step').filter((c) => c.classList.contains('off'));
  assert.deepEqual(
    off.map((c) => c.getAttribute('data-rung')),
    ['7', '8', '9'],
  );
  assert.match(page.el.querySelector('.ladder-card').textContent, /Unit light: Tier 1, then Tier 2/u);
  assert.match(page.el.querySelector('.stop').textContent, /after Tier 2/u);
  assert.ok(byAttr(page.el, 'data-unit', 'light').classList.contains('on'));
  assert.match(byAttr(page.el, 'data-unit', 'light').textContent, /−tester · ladder Tier 1, then Tier 2/u);
  byAttr(page.el, 'data-unit', 'default').click();
  assert.equal(page.el.querySelectorAll('.step').filter((c) => c.classList.contains('off')).length, 0);
});

void test('the same model does not draw the page again', async () => {
  const page = await draw(pageModel(ANTIGRAVITY));
  const row = byAttr(page.el, 'data-agent', 'coder');
  await draw(pageModel(ANTIGRAVITY), page);
  assert.equal(byAttr(page.el, 'data-agent', 'coder'), row);
  await draw(pageModel(CLAUDE), page);
  assert.notEqual(byAttr(page.el, 'data-agent', 'coder'), row);
});
