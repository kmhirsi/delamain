// The Plan view past the questions, on the demo repo with a draft (`../demo.mjs`, scene `draft`): the quick
// ticket, the saved sessions, the design tree, and the edit of a draft ticket before it goes to the board.
// The shape of a step is in `idea-to-merge.mjs`.
import { SESSION } from '../demo.mjs';

const saved = `a[href="#plan/${SESSION}"]`;

export default {
  id: 'plan',
  order: 3,
  story: 'Shape a draft before it goes to the board',
  about: 'The Plan view past the questions: a quick ticket, the saved sessions, the design tree and the draft editor.',
  scene: 'draft',
  start: 'plan',
  steps: [
    {
      id: 'index',
      action: 'The owner opens Plan',
      caption: 'Plan: a new session, a quick ticket, and the sessions of the repo.',
      anchors: { idea: '#plan-idea', start: '[data-item="start"]', quick: '#quick-title', saved },
      notes: [
        { on: 'idea', text: 'The idea of a new feature.' },
        { on: 'start', text: 'Starts a plan session with an agent.' },
        { on: 'quick', text: 'One ticket with no session: a title and a text.' },
        { on: 'saved', text: 'A session can be left and opened again: its answers and its cost stay.' },
      ],
    },
    {
      id: 'quick',
      action: 'writes a quick ticket',
      trigger: '#quick-title',
      go: async ({ tap, type }) => {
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
      id: 'session',
      action: 'opens the saved session',
      trigger: saved,
      go: ({ tap }) => tap(saved),
      settle: '[data-item="create"]',
      clip: true,
      caption: 'The session with its draft: the spec, the tickets, and one ticket in full.',
      anchors: {
        toggle: '.plan-toggle',
        ticket: '[data-item="edit"]',
        drop: '[data-item="drop"]',
        preview: '.draft-open',
        create: '[data-item="create"]',
        delegate: '[data-item="delegate"]',
        target: '[data-item="change-target"]',
      },
      notes: [
        { on: 'toggle', text: 'The middle column: the design tree, or the ticket that is open.' },
        { on: 'ticket', text: 'Edit the ticket by hand.' },
        { on: 'drop', text: 'Take the ticket out of the draft.' },
        { on: 'preview', text: 'The tickets of the draft. A click opens one.' },
        { on: 'create', text: 'Writes the feature and its tickets to GitHub and the board.' },
        { on: 'delegate', text: 'Creates the tickets and hands the feature to an orchestrator at once.' },
        { on: 'target', text: 'What a change request is about: the whole draft, or the open ticket.' },
      ],
    },
    {
      id: 'tree',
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
        tabs: '.edit-tabs',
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
  ],
};
