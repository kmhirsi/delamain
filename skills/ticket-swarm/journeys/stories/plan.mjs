import { SESSION } from '../demo.mjs';

const saved = `a[href="#plan/${SESSION}"]`;

export default {
  id: 'plan',
  order: 3,
  category: 'build',
  story: 'Shape a draft before it goes to the board',
  about:
    'The Plan view past the questions: a quick ticket, the saved sessions, the signed parts, the design tree and the draft editor.',
  scene: 'draft',
  start: 'plan',
  steps: [
    {
      id: 'index',
      action: 'The owner opens Plan',
      caption:
        'Plan: one box for the idea, one ticket written by hand, and the plans of the repo with where each stands.',
      anchors: { idea: '#plan-idea', start: '[data-item="start"]', quick: '[data-item="quick-open"]', saved },
      notes: [
        { on: 'idea', text: 'The idea of a new feature.' },
        { on: 'start', text: 'Starts a plan session with an agent.' },
        { on: 'quick', text: 'One ticket with no plan session: a title and a text.' },
        { on: 'saved', text: 'A plan can be left and opened again: its answers and its cost stay.' },
      ],
    },
    {
      id: 'quick',
      place: { id: 'quick', name: 'Write one ticket', in: 'plan' },
      action: 'writes a quick ticket',
      trigger: '[data-item="quick-open"]',
      go: async ({ tap, type }) => {
        await tap('[data-item="quick-open"]');
        await tap('#quick-title');
        await type('#quick-title', 'Fix the typo in the empty state');
        await type('#quick-body', 'The empty state of the Notes page says "No note yets".');
      },
      clip: true,
      caption: 'A quick ticket: for a change too small to plan.',
      anchors: { title: '#quick-title', body: '#quick-body', create: '[data-item="quick"]' },
      notes: [
        { on: 'body', text: 'What to change, in the words of the owner.' },
        { on: 'create', text: 'Creates the ticket on the board, ready for an agent.' },
      ],
    },
    {
      id: 'model',
      action: 'picks the planned model',
      trigger: '#quick-model',
      go: async ({ tap, page }) => {
        await tap('#quick-model');
        await page.selectOption('#quick-model', 'Tier 3');
      },
      clip: true,
      caption: 'The planned model of the ticket: the first one that tries it.',
    },
    {
      id: 'unit',
      action: 'opens the unit picker',
      trigger: '[data-item="quick-unit"]',
      go: ({ tap }) => tap('[data-item="quick-unit"]'),
      clip: true,
      caption: 'The unit: the pipeline that builds the ticket.',
    },
    {
      id: 'created',
      action: 'creates it, and opens the Map',
      trigger: '[data-item="quick"]',
      go: async ({ press, scene, open }) => {
        await press('[data-item="quick"]');
        await scene('loose');
        await open('map');
      },
      settle: '.lane[data-kind="loose"]',
      clip: true,
      caption: 'The Map: a ticket of no feature waits under Loose tickets.',
      anchors: { lane: '.lane[data-kind="loose"] .lane-head', ticket: '.lane[data-kind="loose"] .mini[data-n="17"]' },
      notes: [
        { on: 'lane', text: 'Tickets with no parent feature. They branch from main.' },
        { on: 'ticket', text: 'The quick ticket, ready for an agent.' },
      ],
    },
    {
      id: 'session',
      action: 'goes back to Plan and opens the saved session',
      trigger: saved,
      go: async ({ open, tap }) => {
        await open('plan');
        await tap(saved);
      },
      settle: '[data-item="gate-create"]',
      clip: true,
      caption: 'The session, part by part: every part is signed, so the tickets can be made.',
      anchors: {
        story: '[data-item="part:story"]',
        code: '[data-item="part:code"]',
        bar: '.pf-gatebar',
        gate: '[data-item="gate-create"]',
      },
      notes: [
        { on: 'story', text: 'The story the feature serves, signed by the owner.' },
        { on: 'code', text: 'The files the feature changes, signed by the owner.' },
        { on: 'bar', text: 'One mark per part: signed, changed since, or open.' },
        { on: 'gate', text: 'Opens the Tickets step once every part is signed.' },
      ],
    },
    {
      id: 'tickets',
      place: { id: 'tickets', name: 'Tickets step', in: 'session' },
      action: 'presses Create 3 tickets',
      trigger: '[data-item="gate-create"]',
      go: ({ tap }) => tap('[data-item="gate-create"]'),
      settle: '[data-item="create"]',
      clip: true,
      caption: 'The Tickets step: the spec, the tickets, and one ticket in full.',
      anchors: {
        toggle: '[aria-label="Middle column"]',
        ticket: '[data-item="edit"]',
        drop: '[data-item="drop"]',
        preview: '.draft-open',
        create: '[data-item="create"]',
        delegate: '[data-item="delegate"]',
        target: '[data-item="change-target"]',
      },
      notes: [
        { on: 'toggle', text: 'The design tree of the session, or the tickets of the draft.' },
        { on: 'ticket', text: 'Edit the ticket by hand.' },
        { on: 'drop', text: 'Take the ticket out of the draft.' },
        { on: 'preview', text: 'The tickets drawn as the run will build them. A click opens one.' },
        { on: 'create', text: 'Writes the feature and its tickets to GitHub and the board.' },
        { on: 'delegate', text: 'Creates the tickets and hands the feature to an orchestrator at once.' },
        { on: 'target', text: 'What a change request is about: the whole draft, or the open ticket.' },
      ],
    },
    {
      id: 'tree',
      place: { id: 'tree', name: 'Design tree', in: 'session' },
      action: 'opens the design tree',
      trigger: '[data-item="middle:tree"]',
      go: ({ tap }) => tap('[data-item="middle:tree"]'),
      settle: '.tree-graph',
      clip: true,
      caption: 'The design tree: each decision of the session, and its answer.',
      anchors: { tree: '.tree-graph', legend: '.tree-legend', node: '[data-item="node:default"]' },
      notes: [
        { on: 'tree', text: 'The idea, and the decisions under it.' },
        { on: 'legend', text: 'Settled, asking, locked until another closes, or a lookup of the agent.' },
        { on: 'node', text: 'A settled decision opens again with a click.' },
      ],
    },
    {
      id: 'edit',
      place: { id: 'edit', name: 'Edit a ticket', in: 'session' },
      action: 'opens the ticket and presses Edit',
      trigger: '[data-item="middle:ticket"]',
      go: async ({ tap }) => {
        await tap('[data-item="middle:ticket"]');
        await tap('[data-item="edit"]');
      },
      settle: '#edit-title',
      clip: true,
      caption: 'The draft editor: the title, the planned model, the blockers and the text of the ticket.',
      anchors: {
        title: '#edit-title',
        model: '.edit-model',
        blockers: '.edit-blockers',
        tabs: '[aria-label="Text view"]',
        save: '[data-item="save"]',
      },
      notes: [
        { on: 'model', text: 'The planned model, with the rubric that says which fits.' },
        { on: 'blockers', text: 'The tickets that must land before this one.' },
        { on: 'tabs', text: 'Write the text, or preview it as the agent will read it.' },
        { on: 'save', text: 'Keeps the edit in the draft. Nothing is on GitHub yet.' },
      ],
    },
    {
      id: 'change',
      place: { id: 'change', name: 'Ask for a change', in: 'session' },
      action: 'asks the agent for a change instead',
      trigger: '#plan-reply',
      go: async ({ tap, type }) => {
        await tap('[data-item="cancel"]');
        await tap('#plan-reply');
        await type('#plan-reply', 'Split the contrast check into its own ticket');
      },
      clip: true,
      caption: 'A change request: the agent rewrites the draft, or the one ticket that is its target.',
      anchors: { reply: '#plan-reply', target: '[data-item="change-target"]' },
      notes: [
        { on: 'reply', text: 'Enter sends it. The agent answers with a new draft.' },
        { on: 'target', text: 'The target of the request: here the open ticket.' },
      ],
    },
    {
      id: 'warning',
      place: { id: 'warning', name: 'Ticket with a warning', in: 'session' },
      action: 'opens a ticket of a draft with a warning',
      trigger: '[data-item="ticket:c"]',
      go: async ({ page, scene, tap }) => {
        await page.locator('#plan-reply').fill('');
        await scene('warned');
        await tap('[data-item="ticket:c"]');
      },
      settle: '[data-item="fix"]',
      clip: true,
      caption: 'A warning: this ticket says what to build, but not how to test it.',
      anchors: {
        warning: 'p.draft-warn',
        fix: '[data-item="fix"]',
        write: '[data-item="write"]',
        count: '[data-item="warning-count"]',
        all: '[data-item="fix-all"]',
      },
      notes: [
        { on: 'warning', text: 'The app checks each ticket of the draft: here it has no Test seam section.' },
        { on: 'fix', text: 'The agent rewrites the ticket to answer the warning.' },
        { on: 'write', text: 'Opens the editor at the Test seam section.' },
        { on: 'count', text: 'The warnings of the whole draft. A warning never blocks Create.' },
        { on: 'all', text: 'The agent answers every warning in one turn.' },
      ],
    },
    {
      id: 'fix',
      action: 'presses Fix',
      trigger: '[data-item="fix"]',
      go: async ({ press, scene }) => {
        await press('[data-item="fix"]');
        await scene('fixed');
      },
      settle: '[data-item="keep"]',
      clip: true,
      caption: 'The fix of the agent is only a suggestion: the ticket keeps its text until the owner keeps it.',
      anchors: {
        rewrite: '.draft-suggestion >> nth=0',
        keep: '[data-item="keep"]',
        discard: '[data-item="discard"]',
      },
      notes: [
        { on: 'rewrite', text: 'The suggested rewrite, with a Test seam section.' },
        { on: 'keep', text: 'Keeps the rewrite as an edit of the owner.' },
        { on: 'discard', text: 'Drops it. The ticket stays as it was.' },
      ],
    },
    {
      id: 'keep',
      action: 'presses Keep',
      trigger: '[data-item="keep"]',
      go: ({ tap }) => tap('[data-item="keep"]'),
      clip: true,
      caption: 'The ticket has its test seam, and the warning is gone.',
      anchors: { create: '[data-item="create"]' },
      notes: [{ on: 'create', text: 'No warning is left: the draft is ready for the board.' }],
    },
  ],
};
