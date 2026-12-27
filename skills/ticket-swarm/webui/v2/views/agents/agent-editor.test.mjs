import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonOf, fakeFetch, FakeEl, fieldOf, find, settle, typeIn } from './agent-test-dom.mjs';

const { agentEditor, markAgentFields } = await import('./agent-editor.mjs');

const NOTE = 'Saved in pipeline.json. The runner applies it when it supports the setting.';
const FILE = '---\nname: swarm-coder\ndescription: Writes the source.\nmodel: haiku\n---\n\n# Coder\n\nDo the work.\n';

const pipeline = () => ({
  stages: [
    { id: 'build', kind: 'work', agents: [{ role: 'coder', agent: 'swarm-coder', owns: 'source' }] },
    { id: 'merge', kind: 'merge', order: ['base', 'coder'], resolver: 'swarm-merger' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], fail: 'hard' },
    { id: 'land', kind: 'land' },
  ],
});

const entry = (role, more = {}) => ({
  role,
  definition: role === 'orchestrator' ? 'orchestrator' : `swarm-${role}`,
  description: 'Does the work.',
  access: 'own worktree',
  file: `agents/swarm-${role}.md`,
  runs: 12,
  meanMs: 300_000,
  meanCost: 0.24,
  compactions: 0.4,
  spawnTokens: null,
  ...more,
});

function open(role, tab, more = {}) {
  const seen = { changes: 0, tabs: [], closed: 0 };
  const ctx = {
    draft: pipeline(),
    tab,
    onTab: (name) => seen.tabs.push(name),
    onChange: () => {
      seen.changes += 1;
    },
    close: () => {
      seen.closed += 1;
    },
    ...more,
  };
  return { el: agentEditor(entry(role, more.entry), ctx), ctx, seen };
}

const inputOf = (el, path) => find(fieldOf(el, path), (c) => c.tagName === 'INPUT');
const selectOf = (el, path) => find(fieldOf(el, path), (c) => c.tagName === 'SELECT');
const optionsOf = (select) => select.children.map((o) => o.textContent);

function choose(select, value) {
  select.value = value;
  select.fire('change');
}

void test('the head names the agent and its definition, and the footer says where the settings go', () => {
  const { el, seen } = open('coder', 'limits');
  assert.equal(find(el, (c) => c.tagName === 'H2').textContent, 'Coder');
  assert.match(el.textContent, /swarm-coder/u);
  assert.match(el.textContent, /12 runs · 5m · \$0\.24 · 0\.4 compactions/u);
  assert.equal(find(el, (c) => c.classList.contains('ae-foot')).textContent.includes(NOTE), true);
  find(el, (c) => c.getAttribute('aria-label') === 'Close').fire('click');
  assert.equal(seen.closed, 1);
});

void test('the tabs are Prompt, Limits, Permissions and Context, and a click tells the view', () => {
  const { el, seen } = open('coder', 'limits');
  const tabs = el.querySelectorAll('[role="tab"]');
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ['Prompt', 'Limits', 'Permissions', 'Context'],
  );
  assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
  tabs[2].fire('click');
  assert.deepEqual(seen.tabs, ['permissions']);
  assert.ok(fieldOf(el, 'agents.swarm-coder.permissionMode'), 'the Permissions tab shows');
});

void test('a limit edits its key of agents.<definition>, and an empty field removes it', () => {
  const { el, ctx, seen } = open('coder', 'limits');
  typeIn(inputOf(el, 'agents.swarm-coder.budgetUsd'), '3.00');
  typeIn(inputOf(el, 'agents.swarm-coder.tokenCap'), '800k');
  typeIn(inputOf(el, 'agents.swarm-coder.autocompact'), '200k');
  assert.deepEqual(ctx.draft.agents, { 'swarm-coder': { budgetUsd: 3, tokenCap: 800_000, autocompact: 200_000 } });
  assert.equal(seen.changes, 3);
  typeIn(inputOf(el, 'agents.swarm-coder.budgetUsd'), '');
  typeIn(inputOf(el, 'agents.swarm-coder.tokenCap'), '');
  typeIn(inputOf(el, 'agents.swarm-coder.autocompact'), '');
  assert.equal(Object.hasOwn(ctx.draft, 'agents'), false, 'an empty map is removed');
});

void test('the helper lines have the numbers of the roster entry, and none without runs', () => {
  const withRuns = open('coder', 'limits').el;
  assert.match(
    fieldOf(withRuns, 'agents.swarm-coder.budgetUsd').textContent,
    /mean run of the last 30 days cost \$0\.24/u,
  );
  assert.match(fieldOf(withRuns, 'agents.swarm-coder.autocompact').textContent, /0\.4 compactions per run/u);
  const none = open('coder', 'limits', { entry: { runs: 0, compactions: undefined } }).el;
  assert.doesNotMatch(fieldOf(none, 'agents.swarm-coder.budgetUsd').textContent, /mean run/u);
  assert.doesNotMatch(none.textContent, /95%|compactions per run/u);
});

void test('at a cap, an agent asks the optimizer by default and the second field follows the choice', () => {
  const { el, ctx } = open('coder', 'limits');
  const select = selectOf(el, 'agents.swarm-coder.atCap');
  assert.equal(optionsOf(select)[0], 'Ask the optimizer (default)');
  assert.ok(fieldOf(el, 'agents.swarm-coder.afterKeep'));
  choose(select, 'stop');
  assert.equal(ctx.draft.agents['swarm-coder'].atCap, 'stop');
  assert.equal(fieldOf(el, 'agents.swarm-coder.afterKeep'), undefined);
});

void test('the optimizer, the merger and the orchestrator stop the ticket and cannot ask the optimizer', () => {
  for (const role of ['optimizer', 'merger', 'orchestrator']) {
    const { el } = open(role, 'limits');
    const name = role === 'orchestrator' ? 'orchestrator' : `swarm-${role}`;
    const options = optionsOf(selectOf(el, `agents.${name}.atCap`));
    assert.equal(options[0], 'Stop the ticket (default)', role);
    assert.equal(options.includes('Ask the optimizer'), false, role);
    assert.equal(fieldOf(el, `agents.${name}.afterKeep`), undefined, role);
  }
});

void test('the tools are chips, and a click writes the list', () => {
  const { el, ctx } = open('coder', 'permissions');
  const chip = (name) => buttonOf(fieldOf(el, 'agents.swarm-coder.tools'), name);
  assert.equal(chip('Bash').getAttribute('aria-pressed'), 'true');
  assert.equal(chip('WebFetch').getAttribute('aria-pressed'), 'false');
  chip('WebFetch').fire('click');
  assert.equal(ctx.draft.agents['swarm-coder'].tools.includes('WebFetch'), true);
  assert.equal(chip('WebFetch').getAttribute('aria-pressed'), 'true');
  buttonOf(el, 'Use the default').fire('click');
  assert.equal(Object.hasOwn(ctx.draft, 'agents'), false);
});

void test('an allow rule and a deny rule are added and removed', () => {
  const { el, ctx } = open('coder', 'permissions');
  const add = (key, rule) => {
    const box = fieldOf(el, `agents.swarm-coder.${key}`);
    find(box, (c) => c.tagName === 'INPUT').value = rule;
    buttonOf(box, 'Add rule').fire('click');
  };
  add('allow', 'Bash(npm run test:unit:*)');
  add('deny', 'Bash(npm install:*)');
  assert.deepEqual(ctx.draft.agents['swarm-coder'], {
    allow: ['Bash(npm run test:unit:*)'],
    deny: ['Bash(npm install:*)'],
  });
  find(el, (c) => c.getAttribute('aria-label') === 'Remove Bash(npm install:*)').fire('click');
  assert.deepEqual(ctx.draft.agents['swarm-coder'], { allow: ['Bash(npm run test:unit:*)'] });
});

void test('the base deny list is locked: the note always, the rules when the view has them', () => {
  const without = open('coder', 'permissions').el;
  assert.match(without.textContent, /The base deny list of the runner always stays/u);
  assert.doesNotMatch(without.textContent, /git push/u);
  const withList = open('coder', 'permissions', { baseDeny: ['Bash(git push:*)'] }).el;
  assert.match(withList.textContent, /Bash\(git push:\*\)/u);
});

void test('the Context tab shows what is measured, the MCP servers and the stable prefix', () => {
  const { el, ctx } = open('coder', 'context', { mcpServers: ['notes'] });
  assert.match(el.textContent, /Not measured yet/u);
  const server = find(fieldOf(el, 'agents.swarm-coder.mcp'), (c) => c.getAttribute('type') === 'checkbox');
  assert.equal(server.checked, true, 'with no list the agent gets the servers of the run');
  server.checked = false;
  server.fire('change');
  assert.deepEqual(ctx.draft.agents['swarm-coder'].mcp, [], 'no server is a value');
  buttonOf(el, 'Use the default').fire('click');
  assert.equal(Object.hasOwn(ctx.draft, 'agents'), false);
  const prefix = find(fieldOf(el, 'agents.swarm-coder.staticPrompt'), (c) => c.getAttribute('type') === 'checkbox');
  prefix.checked = true;
  prefix.fire('change');
  assert.deepEqual(ctx.draft.agents, { 'swarm-coder': { staticPrompt: true } });
});

void test('the context at spawn shows its tokens, and its parts only when the entry has them', () => {
  const plain = open('coder', 'context', { entry: { spawnTokens: 18_200 } }).el;
  assert.match(plain.textContent, /18\.2k tokens/u);
  assert.equal(plain.querySelector('.ae-ctxbar'), null);
  const parts = [
    ['Agent prompt', 2400],
    ['Rest', 15_800],
  ];
  const full = open('coder', 'context', { entry: { spawnTokens: 18_200, spawnParts: parts } }).el;
  assert.equal(full.querySelector('.ae-ctxbar').children.length, 2);
  assert.match(full.textContent, /Agent prompt2\.4k/u);
});

void test('with a unit, the settings go to the unit and the base value is the placeholder', () => {
  const draft = { ...pipeline(), agents: { 'swarm-coder': { budgetUsd: 3 } }, profiles: { ui: { when: 'ui' } } };
  const { el } = open('coder', 'limits', { draft, unit: 'ui' });
  const input = inputOf(el, 'profiles.ui.settings.swarm-coder.budgetUsd');
  assert.equal(input.getAttribute('placeholder'), '3');
  assert.equal(input.value, '');
  typeIn(input, '5');
  assert.deepEqual(draft.profiles.ui.settings, { 'swarm-coder': { budgetUsd: 5 } });
  assert.deepEqual(draft.agents, { 'swarm-coder': { budgetUsd: 3 } });
});

void test('an error of the check marks the most exact field', () => {
  const { el } = open('coder', 'limits');
  markAgentFields(el, [{ field: 'agents.swarm-coder.attempts', message: 'must be 1 to 5' }]);
  const field = fieldOf(el, 'agents.swarm-coder.attempts');
  assert.equal(field.hasAttribute('data-invalid'), true);
  assert.equal(field.title, 'must be 1 to 5');
  assert.equal(fieldOf(el, 'agents.swarm-coder.budgetUsd').hasAttribute('data-invalid'), false);
  assert.match(el.querySelector('.ae-field-errors').textContent, /must be 1 to 5/u);
});

void test('an error stands in the row of its field, and goes with the error', () => {
  const { el } = open('coder', 'limits');
  const path = 'agents.swarm-coder.autocompact';
  markAgentFields(el, [{ field: path, message: 'must be auto or at least 100000' }]);
  assert.equal(fieldOf(el, path).querySelectorAll('.ae-field-error').length, 1);
  assert.match(fieldOf(el, path).querySelector('.ae-field-error').textContent, /at least 100000/u);
  markAgentFields(el, [{ field: path, message: 'must be auto or at least 100000' }]);
  assert.equal(fieldOf(el, path).querySelectorAll('.ae-field-error').length, 1, 'a second check adds no second line');
  markAgentFields(el, []);
  assert.equal(fieldOf(el, path).querySelector('.ae-field-error'), null);
});

void test('Use the default is on the tools from the start, and works once a list is set', () => {
  const { el, ctx } = open('coder', 'permissions');
  const reset = buttonOf(el, 'Use the default');
  assert.equal(reset.disabled, true, 'nothing to go back from yet');
  buttonOf(fieldOf(el, 'agents.swarm-coder.tools'), 'WebFetch').fire('click');
  assert.equal(buttonOf(el, 'Use the default').disabled, false);
  assert.ok(ctx.draft.agents['swarm-coder'].tools);
});

void test('the Limits tab says where the model and the Provider are, and the way there', () => {
  const { el, seen } = open('coder', 'limits');
  buttonOf(el, 'Open the Prompt tab').fire('click');
  assert.deepEqual(seen.tabs, ['prompt']);
});

void test('a setting of one Provider says why in its title', () => {
  const { el } = open('coder', 'limits');
  const marks = el.querySelectorAll('.ae-only');
  assert.ok(marks.length >= 3);
  for (const mark of marks) {
    assert.ok(mark.getAttribute('title'), mark.textContent);
  }
});

void test('the Prompt tab reads the file, and a save is a dry run with the diff, then the write', async () => {
  const calls = fakeFetch({
    'GET /agent-file': () => ({ file: '.claude/agents/swarm-coder.md', text: FILE }),
    'POST /agent-file': ({ dryRun }) => ({ errors: [], diff: dryRun ? '+More.' : '+More.' }),
  });
  const { el } = open('coder', 'prompt');
  await settle();
  assert.deepEqual(calls[0], { key: 'GET /agent-file', body: { role: 'coder' } });
  const area = find(el, (c) => c.tagName === 'TEXTAREA');
  assert.equal(area.value, FILE);
  assert.match(el.textContent, /10 lines · about \d+ tokens/u);
  assert.equal(buttonOf(el, 'Save file…').disabled, true, 'nothing to save yet');
  typeIn(area, `${FILE}More.\n`);
  buttonOf(el, 'Save file…').fire('click');
  await settle();
  assert.deepEqual(calls[1].body, { name: 'swarm-coder', text: `${FILE}More.\n`, dryRun: true });
  assert.equal(el.querySelector('.ae-diff').textContent, '+More.');
  buttonOf(el, 'Write file').fire('click');
  await settle();
  assert.equal(calls[2].body.dryRun, false);
  assert.match(el.textContent, /Saved\. The file is not committed\./u);
  assert.equal(el.querySelector('.ae-diff'), null);
});

void test('a dry run with errors shows them and does not offer the write', async () => {
  fakeFetch({
    'GET /agent-file': () => ({ file: '.claude/agents/swarm-tester.md', text: FILE }),
    'POST /agent-file': () => ({ errors: ['The frontmatter needs a description.'], diff: '-x' }),
  });
  const { el } = open('tester', 'prompt');
  await settle();
  typeIn(
    find(el, (c) => c.tagName === 'TEXTAREA'),
    'broken',
  );
  buttonOf(el, 'Save file…').fire('click');
  await settle();
  assert.match(el.textContent, /The frontmatter needs a description\./u);
  assert.equal(buttonOf(el, 'Write file').disabled, true);
});

void test('Preview shows the Markdown of the text', async () => {
  fakeFetch({ 'GET /agent-file': () => ({ file: 'agents/swarm-reviewer.md', text: FILE }) });
  const { el } = open('reviewer', 'prompt');
  await settle();
  buttonOf(el, 'Preview').fire('click');
  assert.equal(
    find(el, (c) => c.tagName === 'TEXTAREA'),
    undefined,
  );
  assert.equal(find(el, (c) => c.tagName === 'H1').textContent, 'Coder');
});

void test('the orchestrator has no definition file: a note and no editor', async () => {
  const calls = fakeFetch({});
  const { el } = open('orchestrator', 'prompt');
  await settle();
  assert.equal(calls.length, 0);
  assert.equal(
    find(el, (c) => c.tagName === 'TEXTAREA'),
    undefined,
  );
  assert.match(el.textContent, /no definition file/u);
});

void test('Model and Effort edit the entry of the agent in its stage, Provider its run settings', async () => {
  fakeFetch({ 'GET /agent-file': () => ({ file: 'agents/swarm-reviewer.md', text: FILE }) });
  const { el, ctx } = open('reviewer', 'prompt');
  await settle();
  choose(selectOf(el, 'stages[2].agents[0].model'), 'sonnet');
  choose(selectOf(el, 'stages[2].agents[0].effort'), 'high');
  assert.deepEqual(ctx.draft.stages[2].agents[0], {
    role: 'reviewer',
    agent: 'swarm-reviewer',
    model: 'sonnet',
    effort: 'high',
  });
  assert.match(el.textContent, /sonnet · high, fixed/u);
  choose(selectOf(el, 'agents.swarm-reviewer.provider'), 'antigravity');
  assert.deepEqual(ctx.draft.agents, { 'swarm-reviewer': { provider: 'antigravity' } });
  choose(selectOf(el, 'stages[2].agents[0].model'), '');
  assert.equal(Object.hasOwn(ctx.draft.stages[2].agents[0], 'model'), false);
});

void test('the head opens the file of the agent and starts a copy of it, when the view gives the means', () => {
  const copies = [];
  const { el } = open('coder', 'limits', {
    root: 'C:\\repos\\app',
    duplicate: (name) => copies.push(name),
    entry: { file: 'agents/swarm-coder.md' },
  });
  const link = find(el, (c) => c.tagName === 'A' && c.textContent === 'Open file');
  assert.equal(link.getAttribute('href'), 'vscode://file/C:/repos/app/agents/swarm-coder.md');
  buttonOf(el, 'Duplicate').fire('click');
  assert.deepEqual(copies, ['swarm-coder']);
  const plain = open('coder', 'limits').el;
  assert.equal(
    find(plain, (c) => c.textContent === 'Open file'),
    undefined,
  );
  assert.equal(buttonOf(plain, 'Duplicate'), undefined);
  const skill = open('orchestrator', 'limits', { duplicate: () => {}, entry: { definition: 'orchestrator' } }).el;
  assert.equal(buttonOf(skill, 'Duplicate'), undefined);
});

void test('on a remote page Open file shows the file of the agent in the viewer', async (t) => {
  t.after(() => {
    globalThis.location = { hash: '' };
  });
  FakeEl.prototype.showModal = () => {};
  globalThis.location = { hash: '', hostname: 'studio-pc.example.ts.net' };
  const calls = fakeFetch({
    'GET /pet/file': ({ path }) => ({ path, size: 9, kind: 'text', text: '# Coder\n', lines: 1 }),
  });
  const { el } = open('coder', 'limits', { root: 'C:\\repos\\app', entry: { file: 'agents/swarm-coder.md' } });
  const link = find(el, (c) => c.tagName === 'A' && c.textContent === 'Open file');
  assert.equal(link.getAttribute('href'), '#');
  link.fire('click');
  await settle();
  assert.equal(document.body.children.at(-1).getAttribute('aria-label'), 'agents/swarm-coder.md');
  assert.deepEqual(calls, [{ key: 'GET /pet/file', body: { path: 'agents/swarm-coder.md' } }]);
});

void test('Save and Discard are on only while a change of the draft waits', () => {
  let dirty = false;
  const { el } = open('coder', 'limits', {
    dirty: () => dirty,
    save: () => {},
    discard: () => {},
    onChange: () => {
      dirty = true;
    },
  });
  assert.equal(buttonOf(el, 'Save…').disabled, true);
  assert.equal(buttonOf(el, 'Discard').disabled, true);
  assert.doesNotMatch(el.textContent, /Changes not saved/u);
  typeIn(inputOf(el, 'agents.swarm-coder.budgetUsd'), '3');
  assert.equal(buttonOf(el, 'Save…').disabled, false);
  assert.match(el.textContent, /Changes not saved/u);
  dirty = false;
  markAgentFields(el, []);
  assert.equal(buttonOf(el, 'Save…').disabled, true);
  assert.doesNotMatch(el.textContent, /Changes not saved/u);
});

void test('zero compactions show as 0, and another mean with one decimal', () => {
  const zero = open('coder', 'limits', { entry: { compactions: 0 } }).el;
  assert.match(zero.textContent, /\$0\.24 · 0 compactions/u);
  assert.match(fieldOf(zero, 'agents.swarm-coder.autocompact').textContent, /: 0 compactions per run/u);
  const one = open('coder', 'context', { entry: { compactions: 1 } }).el;
  assert.match(one.textContent, /1\.0 compactions/u);
});

const chip = (el, name) => buttonOf(fieldOf(el, 'agents.swarm-coder.tools'), name);

void test('the base lists of the runner are a list, or a map by the kind of the agent', () => {
  const lists = {
    baseDeny: { worker: ['Bash(git push:*)'], reviewer: ['Edit', 'Write'] },
    baseTools: { worker: ['Bash', 'Read', 'Edit'], reviewer: ['Bash', 'Read'] },
  };
  const worker = open('coder', 'permissions', { ...lists, entry: { access: 'own worktree' } });
  assert.match(worker.el.textContent, /Bash\(git push:\*\)/u);
  assert.equal(chip(worker.el, 'Edit').getAttribute('aria-pressed'), 'true');
  assert.equal(chip(worker.el, 'Grep').getAttribute('aria-pressed'), 'false', 'not a default tool of the runner');
  const reviewer = open('coder', 'permissions', { ...lists, entry: { access: 'read-only' } });
  assert.doesNotMatch(reviewer.el.textContent, /git push/u);
  assert.equal(chip(reviewer.el, 'Edit').getAttribute('aria-pressed'), 'false');
  chip(reviewer.el, 'Grep').fire('click');
  assert.deepEqual(new Set(reviewer.ctx.draft.agents['swarm-coder'].tools), new Set(['Bash', 'Read', 'Grep']));
  const flat = open('coder', 'permissions', { baseTools: ['Read'] }).el;
  assert.equal(chip(flat, 'Bash').getAttribute('aria-pressed'), 'false');
});

void test('a locked rule shows an absolute path as its file name, and the orchestrator gets no list', async () => {
  const { shortRule } = await import('./agent-tabs.mjs');
  const rule = 'Bash(node C:\\Users\\me\\repo\\skills\\ticket-swarm\\swarm.mjs:*)';
  assert.equal(shortRule(rule), 'Bash(node swarm.mjs:*)');
  assert.equal(shortRule('Bash(node /home/me/repo/swarm.mjs gc)'), 'Bash(node swarm.mjs gc)');
  assert.equal(shortRule('Bash(git push:*)'), 'Bash(git push:*)');
  const { el } = open('coder', 'permissions', { baseDeny: [rule] });
  const row = find(el, (c) => c.getAttribute('title') === rule);
  assert.equal(row.textContent, 'Bash(node swarm.mjs:*)');
  const skill = open('orchestrator', 'permissions', { baseDeny: [rule], entry: { definition: 'orchestrator' } }).el;
  assert.doesNotMatch(skill.textContent, /delamain swarm|swarm\.mjs/u);
  assert.match(skill.textContent, /The base deny list of the runner always stays/u);
});
