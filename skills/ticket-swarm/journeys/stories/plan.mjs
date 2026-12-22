import { SESSION } from '../demo.mjs';

const QUICK = { id: 'quick', name: 'Write one ticket', in: 'plan' };
const saved = `a[href="#plan/${SESSION}"]`;

export default {
  id: 'plan',
  order: 3,
  category: 'build',
  story: 'Shape a draft before it goes to the board',
  about:
    'The Plan view past the questions: a quick ticket, the saved sessions, the signed tabs, the design tree and the draft editor.',
  scene: 'draft',
  start: 'plan',
  steps: [
    {
      id: 'index',
      action: 'The owner opens Plan',
      caption: 'Plan: one box for the idea, a link to write one ticket by hand, and the plans in groups.',
      anchors: { idea: '#plan-idea', start: '[data-item="start"]', quick: '[data-item="quick-open"]', saved },
      notes: [
        { on: 'idea', text: 'The idea of a new feature.' },
        { on: 'start', text: 'Starts a plan session with an agent.' },
        { on: 'quick', text: 'One ticket with no plan session: a title and a text.' },
        {
          on: 'saved',
          text: 'Plans are grouped by where they stand. One can be left and opened again: its answers and cost stay.',
        },
      ],
    },
    {
      id: 'quick',
      place: QUICK,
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
      place: QUICK,
      action: 'picks the planned model',
      trigger: '#quick-model',
      go: ({ tap }) => tap('#quick-model label:has(input[value="Tier 3"])'),
      clip: true,
      caption: 'How hard the ticket is: four cards, one per tier. The tier picks the first model that tries it.',
    },
    {
      id: 'unit',
      place: QUICK,
      action: 'opens the unit picker',
      trigger: '[data-item="quick-unit"]',
      go: ({ tap }) => tap('[data-item="quick-unit"]'),
      clip: true,
      caption: 'The unit: the pipeline that builds the ticket.',
    },
    {
      id: 'created',
      place: { id: 'map', name: 'Map', kind: 'view' },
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
      go: async ({ page, open, tap }) => {
        await open('plan');
        const close = page.locator('[data-item="quick-close"]');
        await page.waitForTimeout(400);
        if (await close.isVisible()) {
          await tap('[data-item="quick-close"]');
        }
        await tap(saved);
      },
      settle: '[data-item="gate-create"]',
      clip: true,
      caption: 'The session, tab by tab: every part is signed, so the tickets can be made.',
      anchors: {
        tabs: '.focus-tabs [role="tablist"]',
        signoff: '[data-item="signoff:code"]',
        dock: 'aside.pf-dock',
        gate: '[data-item="gate-create"]',
      },
      notes: [
        { on: 'tabs', text: 'One tab per part of the plan. A check mark: the owner signed that part.' },
        { on: 'signoff', text: 'Take back reopens a signed part for a change.' },
        { on: 'dock', text: 'The Planner chat: ask about the open tab, or for a change to it.' },
        { on: 'gate', text: 'Opens the Tickets tab once every part is signed.' },
      ],
    },
    {
      id: 'tree',
      place: { id: 'tree', name: 'Design tree', in: 'session' },
      action: 'opens the Questions tab as a graph',
      trigger: '[data-item="tile:interview"]',
      go: async ({ tap }) => {
        await tap('[data-item="tile:interview"]');
        await tap('[data-item="view:graph"]');
      },
      settle: '.tree-graph',
      clip: true,
      caption: 'The design tree: each decision of the session, and its answer.',
      anchors: {
        view: '[aria-label="View"]',
        tree: '.tree-graph',
        legend: '.tree-legend',
        node: '[data-item="node:default"]',
      },
      notes: [
        { on: 'view', text: 'The questions as a thread, or as a graph.' },
        { on: 'tree', text: 'The idea, and the decisions under it.' },
        { on: 'legend', text: 'Settled, asking, locked until another closes, or a lookup of the agent.' },
        { on: 'node', text: 'A settled decision opens again with a click.' },
      ],
    },
    {
      id: 'tickets',
      place: { id: 'tickets', name: 'Tickets step', in: 'session' },
      action: 'presses Next: create 3 tickets',
      trigger: '[data-item="gate-create"]',
      go: ({ tap }) => tap('[data-item="gate-create"]'),
      settle: '[data-item="create"]',
      clip: true,
      caption: 'The Tickets tab: the tickets, and the graph the run will build them as.',
      anchors: {
        list: '.pc-list',
        ticket: '[data-item="ticket:a"]',
        graph: '.pc-map',
        preview: '.draft-open >> nth=0',
        create: '[data-item="create"]',
        delegate: '[data-item="delegate"]',
        target: '.pf-scope',
      },
      notes: [
        { on: 'list', text: 'The tickets of the draft, with the one that is open marked.' },
        { on: 'ticket', text: 'A click shows the ticket on the graph. A second click reads it.' },
        { on: 'graph', text: 'The tickets drawn as the run will build them. A dashed line is a blocker.' },
        { on: 'preview', text: 'A ticket on the graph. A click picks it, a double click reads it.' },
        { on: 'create', text: 'Writes the feature and its tickets to GitHub and the board.' },
        { on: 'delegate', text: 'Creates the tickets and hands the feature to an orchestrator at once.' },
        { on: 'target', text: 'What a change request is about: all the tickets, or the open one.' },
      ],
    },
    {
      id: 'edit',
      place: { id: 'edit', name: 'Edit a ticket', in: 'session' },
      action: 'opens the first ticket and presses Edit',
      trigger: '[data-item="ticket:a"]',
      go: async ({ tap }) => {
        await tap('[data-item="ticket:a"]');
        await tap('[data-item="open-ticket"]');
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
      trigger: '#plan-ask',
      go: async ({ tap, type }) => {
        await tap('[data-item="cancel"]');
        await tap('#plan-ask');
        await type('#plan-ask', 'Split the contrast check into its own ticket');
      },
      clip: true,
      caption: 'A change request: the agent rewrites the draft, or the one ticket that is its target.',
      anchors: { reply: '#plan-ask', target: '.pf-scope' },
      notes: [
        { on: 'reply', text: 'Enter sends it. The agent answers with a new draft.' },
        { on: 'target', text: 'The target of the request: here the open ticket. The cross asks about all of them.' },
      ],
    },
    {
      id: 'warning',
      place: { id: 'warning', name: 'Ticket with a warning', in: 'session' },
      action: 'opens a ticket of a draft with a warning',
      trigger: '[data-item="ticket:c"]',
      go: async ({ page, scene, tap }) => {
        await page.locator('#plan-ask').fill('');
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
