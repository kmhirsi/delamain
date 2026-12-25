import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buttonOf, fakeFetch, find, settle, typeIn } from './agent-test-dom.mjs';

const { agentCanvas, withName } = await import('./agent-canvas.mjs');

const text = (line) =>
  `---\nname: swarm-a11y\ndescription: Checks the UI. Read-only.\nmodel: sonnet\n---\n\n# A11y\n\n${line}\n`;

const pipeline = () => ({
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
    { id: 'gates', kind: 'gates', commands: ['npm test'], fail: 'soft' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer', agent: 'swarm-reviewer' }], fail: 'hard' },
    { id: 'land', kind: 'land' },
  ],
  profiles: { light: { when: 'light', remove: ['tester'] } },
});

const roster = { roles: [{ role: 'coder', definition: 'swarm-coder' }] };

function open(kind, more = {}) {
  const seen = { closed: 0, kept: 0 };
  const ctx = {
    target: null,
    draft: pipeline(),
    roster,
    close: () => {
      seen.closed += 1;
    },
    kept: () => {
      seen.kept += 1;
    },
    ...more,
  };
  return { el: agentCanvas(kind, ctx), seen };
}

async function say(el, message) {
  typeIn(
    find(el, (c) => c.getAttribute('aria-label') === 'Message to the assistant'),
    message,
  );
  find(el, (c) => c.tagName === 'BUTTON' && c.getAttribute('aria-label') === 'Send').fire('click');
  await settle();
}

const keepOf = (el) => find(el, (c) => c.tagName === 'BUTTON' && c.textContent.startsWith('Keep'));
const areaOf = (el, label) => find(el, (c) => c.tagName === 'TEXTAREA' && c.getAttribute('aria-label') === label);
const cellOf = (el, key) => find(el, (c) => c.getAttribute('data-key') === key && c.tagName === 'LABEL');

function agentTurns() {
  const proposals = [
    { kind: 'agent', name: 'swarm-a11y', text: text('Take your own screenshots.'), settings: { tokenCap: 400_000 } },
    {
      kind: 'agent',
      name: 'swarm-a11y',
      text: text('Use the screenshots of the ui-reviewer.'),
      settings: { tokenCap: 400_000, budgetUsd: 0.5 },
    },
  ];
  let turn = 0;
  return () => {
    const proposal = proposals[turn];
    turn += 1;
    return { id: 's1', reply: `Reply ${turn}.`, proposal, errors: [], cost: 0.05 };
  };
}

void test('a message goes to the assistant, and its proposal shows as Draft 1 with nothing written', async () => {
  const calls = fakeFetch({ 'POST /agents/assist': agentTurns() });
  const { el } = open('agent');
  assert.match(el.textContent, /No draft yet · nothing is written/u);
  assert.equal(keepOf(el).disabled, true);
  assert.doesNotMatch(el.textContent, /null|undefined/u);
  await say(el, 'A reviewer for accessibility.');
  assert.deepEqual(calls, [
    { key: 'POST /agents/assist', body: { kind: 'agent', message: 'A reviewer for accessibility.' } },
  ]);
  assert.match(el.textContent, /Draft 1 · nothing is written/u);
  assert.match(el.textContent, /A reviewer for accessibility\./u);
  assert.match(el.textContent, /Reply 1\./u);
  assert.match(el.textContent, /1 turn · \$0\.05/u);
  assert.equal(areaOf(el, 'Definition file').value, text('Take your own screenshots.'));
  assert.equal(find(cellOf(el, 'tokenCap'), (c) => c.tagName === 'INPUT').value, '400000');
  assert.equal(keepOf(el).textContent, 'Keep: write 2 files');
});

void test('the second draft marks the changed lines and keys, and the switch shows the first again', async () => {
  const calls = fakeFetch({ 'POST /agents/assist': agentTurns() });
  const { el } = open('agent');
  await say(el, 'First.');
  await say(el, 'Second.');
  assert.deepEqual(calls[1].body, { kind: 'agent', message: 'Second.', id: 's1' });
  assert.match(el.textContent, /Draft 2 · nothing is written/u);
  assert.match(el.textContent, /2 turns · \$0\.10/u);
  const marked = el
    .querySelector('.ac-lines')
    .children.filter((line) => line.getAttribute('data-mark'))
    .map((line) => `${line.getAttribute('data-mark')}: ${line.children[1].textContent}`);
  assert.deepEqual(marked, ['old: Take your own screenshots.', 'new: Use the screenshots of the ui-reviewer.']);
  assert.equal(cellOf(el, 'budgetUsd').hasAttribute('data-changed'), true);
  assert.equal(cellOf(el, 'tokenCap').hasAttribute('data-changed'), false);
  buttonOf(el, 'Draft 1').fire('click');
  assert.match(el.textContent, /Draft 1 · nothing is written/u);
  assert.equal(areaOf(el, 'Definition file').value, text('Take your own screenshots.'));
  assert.equal(keepOf(el).disabled, true, 'only the last draft can be kept');
});

void test('an edit of the owner goes with the next message as the draft', async () => {
  const calls = fakeFetch({ 'POST /agents/assist': agentTurns() });
  const { el } = open('agent');
  await say(el, 'First.');
  typeIn(
    find(cellOf(el, 'budgetUsd'), (c) => c.tagName === 'INPUT'),
    '0.75',
  );
  typeIn(areaOf(el, 'Definition file'), text('Mine.'));
  await say(el, 'Second.');
  assert.deepEqual(calls[1].body.draft, {
    kind: 'agent',
    name: 'swarm-a11y',
    text: text('Mine.'),
    settings: { tokenCap: 400_000, budgetUsd: 0.75 },
  });
  assert.match(el.textContent, /Draft 3 · nothing is written/u, 'the edit of the owner is a draft of its own');
});

void test('Keep of a new agent makes the file, writes the text of the draft, then its settings', async () => {
  const written = ['.claude/agents/swarm-a11y.md', 'docs/agents/pipeline.json'];
  const calls = fakeFetch({
    'POST /agents/assist': agentTurns(),
    'POST /agents/new': () => ({ file: written[0] }),
    'POST /agent-file': () => ({ errors: [], diff: '+x', file: written[0] }),
    'GET /pipeline': () => ({ pipeline: pipeline(), agents: [], errors: [] }),
    'POST /pipeline': () => ({ errors: [], diff: '+y' }),
    'GET /repo/commit': () => ({ branch: 'main', message: 'Update 2 files', files: written }),
  });
  const { el, seen } = open('agent');
  await say(el, 'First.');
  keepOf(el).fire('click');
  await settle();
  await settle();
  assert.deepEqual(
    calls.slice(1).map((c) => c.key),
    ['POST /agents/new', 'POST /agent-file', 'GET /pipeline', 'POST /pipeline', 'GET /repo/commit'],
  );
  assert.match(el.textContent, /swarm-a11y\.md and docs\/agents\/pipeline\.json are written, and not committed yet\./u);
  assert.match(el.textContent, /Draft 1 · written/u);
  assert.equal(buttonOf(el, 'Commit now').disabled, false, 'the commit is offered where the files were kept');
  assert.deepEqual(calls[1].body, {
    name: 'swarm-a11y',
    kind: 'reviewer',
    description: 'Checks the UI. Read-only.',
    model: 'sonnet',
    prompt: '',
  });
  assert.deepEqual(calls[2].body, { name: 'swarm-a11y', text: text('Take your own screenshots.'), dryRun: false });
  assert.equal(calls[4].body.dryRun, false);
  assert.deepEqual(calls[4].body.pipeline.agents, { 'swarm-a11y': { tokenCap: 400_000 } });
  assert.equal(seen.kept, 1);
  assert.equal(buttonOf(el, 'Kept').disabled, true, 'a kept draft waits for the next change');
});

void test('Keep is off while the proposal has errors, and a refused write shows its reason', async () => {
  let errors = ['The name is taken.'];
  fakeFetch({
    'POST /agents/assist': () => ({
      id: 's1',
      reply: 'Done.',
      proposal: { kind: 'agent', name: 'swarm-a11y', text: text('x'), settings: {} },
      errors,
      cost: 0,
    }),
    'POST /agents/new': () => ({ status: 409, body: { error: '.claude/agents/swarm-a11y.md exists already.' } }),
  });
  const { el, seen } = open('agent');
  await say(el, 'First.');
  assert.equal(keepOf(el).disabled, true);
  assert.match(el.textContent, /The name is taken\./u);
  errors = [];
  await say(el, 'Again.');
  assert.equal(keepOf(el).disabled, false);
  assert.equal(keepOf(el).textContent, 'Keep: write 1 file');
  keepOf(el).fire('click');
  await settle();
  assert.match(el.textContent, /swarm-a11y\.md exists already\./u);
  assert.equal(seen.kept, 0);
});

void test('a turn with no proposal keeps the draft, and a refused turn shows its reason', async () => {
  const answers = [
    {
      id: 's1',
      reply: 'One.',
      proposal: { kind: 'agent', name: 'swarm-a11y', text: text('x'), settings: {} },
      errors: [],
      cost: 0.02,
    },
    { id: 's1', reply: 'Only words.', proposal: null, errors: [], cost: 0.01 },
    { status: 502, body: { error: 'The turn failed.' } },
  ];
  fakeFetch({ 'POST /agents/assist': () => answers.shift() });
  const { el } = open('agent');
  await say(el, 'First.');
  await say(el, 'Why?');
  assert.match(el.textContent, /Draft 1 · nothing is written/u);
  assert.match(el.textContent, /Only words\./u);
  await say(el, 'More.');
  assert.match(el.textContent, /The turn failed\./u);
  assert.match(el.textContent, /3 turns · \$0\.03/u);
});

void test('with a target, the agent opens as Draft 0 and Keep writes only what changed', async () => {
  const calls = fakeFetch({
    'GET /agent-file': () => ({ file: 'agents/swarm-coder.md', text: text('Now.') }),
    'POST /agent-file': () => ({ errors: [], diff: '+x' }),
  });
  const { el, seen } = open('agent', { target: 'swarm-coder' });
  await settle();
  assert.deepEqual(calls[0], { key: 'GET /agent-file', body: { role: 'coder' } });
  assert.match(el.textContent, /Draft 0 · nothing is written/u);
  assert.match(el.textContent, /Change agent/u);
  assert.equal(keepOf(el).disabled, true, 'nothing changed yet');
  typeIn(areaOf(el, 'Definition file'), text('Changed.'));
  assert.equal(keepOf(el).textContent, 'Keep: write 1 file');
  keepOf(el).fire('click');
  await settle();
  assert.deepEqual(
    calls.slice(1).map((c) => c.key),
    ['POST /agent-file'],
  );
  assert.deepEqual(calls[1].body, { name: 'swarm-coder', text: text('Changed.'), dryRun: false });
  assert.equal(seen.kept, 1);
});

void test('a message about a target names it', async () => {
  const calls = fakeFetch({
    'POST /agents/assist': () => ({ id: 's2', reply: 'Done.', proposal: null, errors: [], cost: 0 }),
  });
  const { el } = open('unit', { target: 'light' });
  await settle();
  await say(el, 'Drop the review.');
  assert.deepEqual(calls[0].body, { kind: 'unit', message: 'Drop the review.', target: 'light' });
});

void test('a unit shows its team, its changes in words and its JSON, and Keep saves the pipeline', async () => {
  const unit = { when: 'docs', remove: ['tester'], drop: ['review'], stages: { gates: { commands: ['npm run fmt'] } } };
  const calls = fakeFetch({
    'POST /agents/assist': () => ({
      id: 's3',
      reply: 'A unit.',
      proposal: { kind: 'unit', name: 'docs', unit },
      errors: [],
      cost: 0.03,
    }),
    'GET /pipeline': () => ({ pipeline: pipeline(), agents: [], errors: [] }),
    'POST /pipeline': () => ({ errors: [], diff: '+docs' }),
    'GET /repo/commit': () => ({ files: [] }),
  });
  const { el, seen } = open('unit');
  await say(el, 'A unit for docs.');
  assert.match(
    el.querySelector('.ac-changes').textContent,
    /The agent tester is removed\..*The review stage is dropped\./u,
  );
  assert.deepEqual(JSON.parse(areaOf(el, 'Unit as JSON').value), unit);
  typeIn(areaOf(el, 'Unit as JSON'), '{ "when": ');
  assert.match(el.textContent, /The JSON does not parse/u);
  assert.equal(keepOf(el).disabled, true);
  typeIn(areaOf(el, 'Unit as JSON'), JSON.stringify({ when: 'docs', remove: ['tester'] }));
  assert.equal(keepOf(el).disabled, false);
  assert.equal(keepOf(el).textContent, 'Keep: save the pipeline');
  keepOf(el).fire('click');
  await settle();
  const saved = calls.findLast((c) => c.key === 'POST /pipeline').body;
  assert.equal(saved.dryRun, false);
  assert.match(el.textContent, /docs\/agents\/pipeline\.json is written, and not committed yet\./u);
  assert.deepEqual(saved.pipeline.profiles.docs, { when: 'docs', remove: ['tester'] });
  assert.deepEqual(saved.pipeline.profiles.light, { when: 'light', remove: ['tester'] });
  assert.equal(seen.kept, 1);
});

void test('Discard and the crumb go back to the roster view', () => {
  fakeFetch({});
  const { el, seen } = open('unit');
  buttonOf(el, 'Discard').fire('click');
  buttonOf(el, 'Agents').fire('click');
  assert.equal(seen.closed, 2);
});

void test('a copy opens the file and the settings of an agent as Draft 0 of a new agent with no name', async () => {
  const coder = text('Now.').replace('swarm-a11y', 'swarm-coder');
  const calls = fakeFetch({
    'GET /agent-file': () => ({ file: 'agents/swarm-coder.md', text: coder }),
    'POST /agents/assist': () => ({ id: 's3', reply: 'Done.', proposal: null, errors: [], cost: 0 }),
    'POST /agents/new': () => ({ file: '.claude/agents/swarm-docs.md' }),
    'GET /repo/commit': () => ({ files: [] }),
    'POST /agent-file': () => ({ errors: [], diff: '+x' }),
    'GET /pipeline': () => ({ pipeline: pipeline(), agents: [], errors: [] }),
    'POST /pipeline': () => ({ errors: [], diff: '+y' }),
  });
  const draft = { ...pipeline(), agents: { 'swarm-coder': { budgetUsd: 3 } } };
  const { el } = open('agent', { from: 'swarm-coder', draft });
  await settle();
  assert.deepEqual(calls[0], { key: 'GET /agent-file', body: { role: 'coder' } });
  assert.match(el.textContent, /New agent/u);
  assert.match(el.textContent, /Draft 0 · a copy of swarm-coder · nothing is written/u);
  assert.equal(areaOf(el, 'Definition file').value, coder);
  assert.equal(find(cellOf(el, 'budgetUsd'), (c) => c.tagName === 'INPUT').value, '3');
  assert.equal(keepOf(el).disabled, true, 'the copy has no name yet');
  assert.equal(keepOf(el).getAttribute('title'), 'Give the draft a name');
  const name = find(el, (c) => c.tagName === 'INPUT' && c.parentElement.classList.contains('ae-inp'));
  assert.equal(name.value, '');
  typeIn(name, 'swarm-docs');
  assert.equal(areaOf(el, 'Definition file').value, coder.replace('swarm-coder', 'swarm-docs'));
  assert.equal(keepOf(el).textContent, 'Keep: write 2 files');
  await say(el, 'Only docs.');
  const { body } = calls.at(-1);
  assert.equal(body.target, undefined);
  assert.equal(body.draft.name, 'swarm-docs');
  assert.deepEqual(body.draft.settings, { budgetUsd: 3 });
  keepOf(el).fire('click');
  await settle();
  const kept = calls.slice(calls.findIndex((c) => c.key === 'POST /agents/new'));
  assert.deepEqual(
    kept.map((c) => c.key),
    ['POST /agents/new', 'POST /agent-file', 'GET /pipeline', 'POST /pipeline', 'GET /repo/commit'],
  );
  assert.equal(kept[0].body.name, 'swarm-docs');
  assert.deepEqual(kept[3].body.pipeline.agents, { 'swarm-docs': { budgetUsd: 3 } });
});

void test('withName changes the name of the frontmatter only', () => {
  assert.equal(withName('---\nname: a\nmodel: b\n---\n\nname: a\n', 'c'), '---\nname: c\nmodel: b\n---\n\nname: a\n');
  assert.equal(withName('# No frontmatter\nname: a\n', 'c'), '# No frontmatter\nname: a\n');
});
