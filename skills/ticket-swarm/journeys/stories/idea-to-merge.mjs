import { FEATURE, SESSION } from '../demo.mjs';
import { BOX, DELEGATE_ON_PHONE, HEAD, ROW, boxOf, card, lens } from '../marks.mjs';

const merge = `${HEAD} button:has-text("Merge")`;
const shipped = `.ex-past[data-n="${FEATURE}"]`;
const CREATE = '[data-item="gate-create"]';
const OWN = '[data-item="field:default:own"]';
const start = `${ROW} .ex-due button`;

export default {
  id: 'idea-to-merge',
  order: 2,
  category: 'build',
  story: 'From an idea to a merged feature',
  about:
    'The whole life of one feature: the owner writes an idea, answers the questions, and hands the tickets to the agents.',
  scene: 'empty',
  start: 'map',
  steps: [
    {
      id: 'empty-map',
      action: 'The owner runs delamain webui',
      caption: 'Execution, in a repo with no feature yet.',
      anchors: { nav: 'nav', start: '.no-feature a.primary', command: '#command' },
      notes: [
        { on: 'start', text: 'Every feature starts here, with an idea.' },
        { on: 'nav', text: 'The views of the app.' },
        { on: 'command', text: 'Ctrl K goes to any ticket or runs any command.' },
      ],
    },
    {
      id: 'idea',
      action: 'presses New feature and writes the idea',
      trigger: '.no-feature a.primary',
      lands: '.plan-new',
      go: async ({ tap, type }) => {
        await tap('.no-feature a.primary');
        await type('.plan-new textarea', 'Dark mode for the app');
      },
      settle: '.plan-new',
      clip: true,
      caption: 'The Plan view: one box for the idea, in the words of the owner.',
      anchors: { idea: '.plan-new textarea', go: '.plan-new [data-item="start"]' },
      notes: [
        { on: 'idea', text: 'One sentence is enough. The agent asks for the rest.' },
        { on: 'go', text: 'Starts a plan session: an agent reads the code and comes back with questions.' },
      ],
    },
    {
      id: 'questions',
      action: 'presses Start planning',
      trigger: '.plan-new [data-item="start"]',
      go: async ({ press, scene, open }) => {
        await press('.plan-new [data-item="start"]');
        await scene('asking');
        await open(`plan/${SESSION}`);
      },
      settle: '.pf-dock',
      clip: true,
      caption: 'The agent asks what it cannot decide alone, and the Planner chat keeps the question at hand.',
      anchors: {
        card: '.pq-card',
        accept: '[data-accept] >> nth=0',
        track: '.pf-track',
        dock: 'aside.pf-dock',
      },
      notes: [
        { on: 'card', text: 'A question with its options. The agent says which it would pick.' },
        { on: 'accept', text: 'Y accepts the recommended answer.' },
        {
          on: 'track',
          text: 'The steps of a plan: the questions, the scope, UX, UI, Architecture, the tickets and the build.',
        },
        { on: 'dock', text: 'The one chat of the plan: the question, and a box to ask the planner about it.' },
      ],
    },
    {
      id: 'other',
      place: { id: 'other', name: 'Other answer', in: 'session' },
      action: 'writes an answer of their own on the card',
      trigger: '[data-item="other:default"]',
      lands: OWN,
      go: async ({ tap, type }) => {
        await tap('[data-item="other:default"]');
        await type(OWN, 'Light, unless the device is dark');
      },
      settle: OWN,
      clip: true,
      caption: 'None of the options fits: the owner answers in their own words.',
      anchors: { other: '[data-item="other:default"]', reply: OWN },
      notes: [
        { on: 'other', text: 'The last line of the card is the own answer. To type on the card opens it too.' },
        {
          on: 'reply',
          text: 'Enter answers this question. The box under the chat is to the planner, and answers none.',
        },
      ],
    },
    {
      id: 'draft',
      place: { id: 'draft', name: 'Draft', in: 'session' },
      action: 'thinks again, accepts the recommended answers, and approves each step up to the tickets',
      trigger: '[data-item="pick:default:0"]',
      go: async ({ page, press, scene, open }) => {
        await page.fill(OWN, '');
        await press('[data-item="pick:default:0"]');
        await scene('draft');
        await open('plan');
        await open(`plan/${SESSION}`);
      },
      settle: CREATE,
      clip: true,
      caption: 'The draft: the feature as three tickets, each with its model and what blocks it.',
      anchors: { create: CREATE, list: '.pc-list', graph: '.pc-map' },
      notes: [
        { on: 'list', text: 'The tickets of the draft, in order.' },
        { on: 'graph', text: 'The same tickets drawn as the run will build them: a dashed line is a blocker.' },
        { on: 'create', text: 'Writes the feature and its tickets to GitHub and the board.' },
      ],
    },
    {
      id: 'planned',
      place: { id: 'planned', name: 'Tickets on the board', in: 'session' },
      action: 'presses Create 3 tickets',
      trigger: CREATE,
      lands: '.ex-row',
      go: async ({ press, scene, open }) => {
        await press(CREATE);
        await scene('planned');
        await open('map');
      },
      settle: start,
      clip: true,
      caption: 'Back on Execution: the feature is one line, and its tickets wait.',
      anchors: { row: ROW, start, ticket: card(13) },
      notes: [
        { on: 'row', text: 'One line per feature, off the trunk of main.' },
        { on: 'ticket', text: 'A dot per ticket, in the order they can run.' },
        { on: 'start', text: 'Hands the feature to an orchestrator.' },
      ],
      on: {
        'web-mobile': {
          settle: ROW,
          anchors: { row: ROW, ticket: card(13) },
          notes: [
            { on: 'row', text: 'One line per feature. A tap opens it.' },
            { on: 'ticket', text: 'A dot per ticket, in the order they can run.' },
          ],
        },
      },
    },
    {
      id: 'delegate',
      action: 'presses Delegate',
      trigger: start,
      lands: 'dialog.delegate',
      go: ({ tap }) => tap(start),
      settle: 'dialog.delegate[open]',
      clip: true,
      caption: 'The Delegate dialog: who runs the feature, and how far it may go alone.',
      anchors: {
        dialog: 'dialog.delegate',
        health: '.delegate-health',
        confirm: 'dialog.delegate button[type="submit"]',
      },
      notes: [
        { on: 'dialog', text: 'The Provider and the model of the orchestrator.' },
        { on: 'health', text: 'The health checks that must pass before a run starts.' },
        { on: 'confirm', text: 'From here the agents work, and the owner watches.' },
      ],
      on: { 'web-mobile': DELEGATE_ON_PHONE },
    },
    {
      id: 'running',
      action: 'confirms',
      trigger: 'dialog.delegate button[type="submit"]',
      go: async ({ page, press, scene, open }) => {
        await press('dialog.delegate button[type="submit"]');
        await page.keyboard.press('Escape');
        await scene('running');
        await open(`feature/${FEATURE}`);
      },
      settle: card(13),
      clip: true,
      caption: 'The feature, open: its tickets in the order they run. Two are built at the same time.',
      anchors: { building: card(13), waiting: card(15), head: HEAD },
      notes: [
        { on: 'building', text: 'A coder and a tester work on this ticket, each in a worktree of its own.' },
        { on: 'waiting', text: 'Blocked until the two tickets before it are done.' },
        { on: 'head', text: 'The feature: its progress, its cost, Pause and its settings.' },
      ],
    },
    {
      id: 'review',
      action: 'waits while the agents work',
      go: ({ scene }) => scene('review'),
      settle: `${card(13)}[data-look="done"]`,
      clip: true,
      caption: 'One ticket is done. The reviewer sent the other back once, and reads round 2.',
      anchors: { done: card(13), review: card(14) },
      notes: [
        { on: 'done', text: 'Passed the gates and the review in one round.' },
        { on: 'review', text: 'In review. A click opens what happened in each round.' },
      ],
    },
    {
      id: 'inspector',
      action: 'clicks the ticket in review',
      trigger: card(14),
      lands: '.ex-box',
      go: ({ tap }) => tap(card(14)),
      settle: `${boxOf(14)} h2`,
      clip: true,
      caption: 'The box of the ticket: its team, the agent at work, and its rounds.',
      anchors: { head: `${BOX} .ex-box-head`, team: `${BOX} .ex-team` },
      notes: [
        { on: 'head', text: 'What happens now, and in which round.' },
        { on: 'team', text: 'Round 1 failed the review with one finding; round 2 fixed it.' },
      ],
    },
    {
      id: 'pull-request',
      place: { id: 'land', name: 'Landing box', in: 'feature' },
      action: 'waits for the last ticket, and for the one notice',
      go: async ({ scene, open }) => {
        await scene('ready');
        await open('map');
      },
      settle: `${ROW} .ex-due a:has-text("Review")`,
      clip: true,
      caption: 'The review is complete: CI is green, the demo is recorded, and the feature waits for the owner.',
      anchors: { row: ROW, review: `${ROW} .ex-due a` },
      notes: [
        { on: 'row', text: 'Three tickets done, and a pull request that every check passes.' },
        { on: 'review', text: 'The one thing the agents leave to a person: the look, and the merge.' },
      ],
      on: {
        'web-mobile': {
          settle: `${ROW} .ex-count:has-text("Ready")`,
          anchors: { row: ROW },
          notes: [{ on: 'row', text: 'Ready: three tickets done, and a pull request that every check passes.' }],
        },
      },
    },
    {
      id: 'review-demo',
      place: { id: 'review-lens', name: 'Review of a feature', in: 'feature' },
      action: 'presses Review',
      trigger: `${ROW} .ex-due a`,
      go: ({ tap }) => tap(`${ROW} .ex-due a`),
      settle: '.ex-lens[data-lens="demo"] .ex-pair',
      clip: true,
      caption: 'The review opens on the demo: the story of the feature, before and after.',
      anchors: { shot: '.ex-lens .ex-shot', merge },
      notes: [{ on: 'merge', text: 'Beside it: the story, the screens and the code that changed.' }],
      on: {
        'web-mobile': {
          action: 'opens the feature and its demo',
          trigger: `${ROW} .ex-link`,
          go: async ({ tap }) => {
            await tap(`${ROW} .ex-link`);
            await tap(lens('Demo'));
          },
        },
      },
    },
    {
      id: 'shipped',
      place: { id: 'map', name: 'Execution', kind: 'view' },
      action: 'presses Merge and confirms',
      trigger: merge,
      lands: '.ex-shelf',
      go: async ({ page, tap, press, scene, open }) => {
        await tap(merge);
        await press('dialog.ask[open] button[type="submit"]');
        await page.keyboard.press('Escape');
        await scene('shipped');
        await open('map');
      },
      settle: shipped,
      clip: true,
      caption: 'The feature is on main, under Shipped.',
      anchors: { shipped, start: '#chat-new' },
      notes: [
        { on: 'shipped', text: 'The feature that merged, on the trunk of main.' },
        { on: 'start', text: 'And the next idea starts here, with New feature or in a chat.' },
      ],
    },
  ],
};
