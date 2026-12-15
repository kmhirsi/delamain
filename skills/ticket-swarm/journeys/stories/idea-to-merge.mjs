// The journey from an idea to a merged feature, on the demo repo (`../demo.mjs`): the stories `Plan a feature
// from an idea` and `Delegate a feature and watch it run` of docs/STORIES.md, end to end.
//
// A step: what the owner does (`action`, `go`), what they then see (`caption`), the elements a note can point at
// (`anchors`: name to selector) and the notes. `trigger` is the element of the frame before that the owner acts
// on, and `lands` is what it opens in this frame. `clip: true` keeps the transition into the step as a clip.
// In `go`, `tap` clicks for real; `press` only shows the click, and `scene` moves the demo repo to what the
// click leads to: no agent runs.
import { FEATURE, SESSION } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
// A ticket on the graph of the Feature view: a node on a wide screen, a smaller card on a phone.
const node = (n) => `.feature :is(.node, .mini)[data-n="${n}"]`;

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
      caption: 'The Map of a repo with no feature yet.',
      anchors: { nav: 'nav', start: '.no-feature a.primary', command: '#command' },
      notes: [
        { on: 'start', text: 'Every feature starts here, with an idea.' },
        { on: 'nav', text: 'The views of the app. The Map is the first.' },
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
      action: 'presses Start the grill session',
      trigger: '.plan-new [data-item="start"]',
      go: async ({ press, scene, open }) => {
        await press('.plan-new [data-item="start"]');
        await scene('asking');
        await open(`plan/${SESSION}`);
      },
      settle: '.question',
      clip: true,
      caption: 'The agent asks what it cannot decide alone, one card per question.',
      anchors: { card: '.question', accept: '[data-accept]', tree: '.tree-node', outline: '.plan-outline' },
      notes: [
        { on: 'card', text: 'A question with its options. The agent says which it would pick.' },
        { on: 'accept', text: 'Y accepts the recommended answer.' },
        { on: 'tree', text: 'The design tree: each decision, and what depends on it.' },
        { on: 'outline', text: 'The spec fills in as the questions close.' },
      ],
    },
    {
      id: 'other',
      place: { id: 'other', name: 'Other answer', in: 'session' },
      action: 'presses Other and writes an answer of their own',
      trigger: '[data-item="other:default"]',
      lands: '#plan-reply',
      go: async ({ tap, type }) => {
        await tap('[data-item="other:default"]');
        await type('#plan-reply', 'Light, unless the device is dark');
      },
      settle: '#plan-reply',
      clip: true,
      caption: 'None of the options fits: the owner answers in their own words.',
      anchors: { other: '[data-item="other:default"]', reply: '#plan-reply' },
      notes: [
        { on: 'other', text: 'Other opens the answer box on this question.' },
        { on: 'reply', text: 'Enter sends the answer to the agent, which asks again or settles the decision.' },
      ],
    },
    {
      id: 'draft',
      place: { id: 'draft', name: 'Draft', in: 'session' },
      action: 'thinks again, and accepts the recommended answers',
      trigger: '[data-accept]',
      go: async ({ page, press, scene, open }) => {
        // The answer of the step before is not sent: an agent would read it.
        await page.fill('#plan-reply', '');
        await press('[data-accept]');
        await scene('draft');
        await open('plan');
        await open(`plan/${SESSION}`);
      },
      settle: 'button:has-text("on the board")',
      clip: true,
      caption: 'The draft: the feature as three tickets, each with its model and what blocks it.',
      anchors: { create: 'button:has-text("on the board")', outline: '.plan-outline', estimate: 'text=Estimate' },
      notes: [
        { on: 'outline', text: 'The spec is complete: every section is done.' },
        { on: 'estimate', text: 'What the run should cost, once the repo has runs to compare with.' },
        { on: 'create', text: 'Writes the feature and its tickets to GitHub and the board.' },
      ],
    },
    {
      id: 'planned',
      place: { id: 'planned', name: 'Tickets on the board', in: 'session' },
      action: 'presses Create 3 tickets on the board',
      trigger: 'button:has-text("on the board")',
      lands: lane,
      go: async ({ press, scene, open }) => {
        await press('button:has-text("on the board")');
        await scene('planned');
        await open('map');
      },
      settle: lane,
      clip: true,
      caption: 'Back on the Map: the feature has a lane, and its tickets wait.',
      anchors: { lane, delegate: `${lane} button.primary`, tickets: `${lane} .mini` },
      notes: [
        { on: 'lane', text: 'One lane per feature, on the trunk of main.' },
        { on: 'tickets', text: 'The tickets in the order they can run. A dashed one waits for another.' },
        { on: 'delegate', text: 'Hands the feature to an orchestrator.' },
      ],
    },
    {
      id: 'delegate',
      action: 'presses Delegate',
      trigger: `${lane} button.primary`,
      lands: 'dialog.delegate',
      go: ({ tap }) => tap(`${lane} button.primary`),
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
      settle: node(13),
      clip: true,
      caption: 'The Feature view: the graph of the tickets. Two are built at the same time.',
      anchors: { building: node(13), waiting: node(15), head: '.feature-head' },
      notes: [
        { on: 'building', text: 'A coder and a tester work on this ticket, each in a worktree of its own.' },
        { on: 'waiting', text: 'Blocked until the two tickets before it are done.' },
        { on: 'head', text: 'The feature: its progress, its cost, Pause and the orchestrator.' },
      ],
    },
    {
      id: 'review',
      action: 'waits while the agents work',
      go: ({ scene }) => scene('review'),
      settle: `${node(13)}[data-state="done"], ${node(14)}`,
      clip: true,
      caption: 'One ticket is done. The reviewer sent the other back once, and reads round 2.',
      anchors: { done: node(13), review: node(14) },
      notes: [
        { on: 'done', text: 'Passed the gates and the review in one round.' },
        { on: 'review', text: 'In review. A click opens what happened in each round.' },
      ],
    },
    {
      id: 'inspector',
      action: 'clicks the ticket in review',
      trigger: node(14),
      lands: '#inspector',
      go: ({ tap }) => tap(node(14)),
      settle: '#inspector:not([hidden]) .insp-head',
      clip: true,
      caption: 'The inspector: the rounds of the ticket, its agents, gates and findings.',
      anchors: { head: '#inspector .insp-head', inspector: '#inspector' },
      notes: [
        { on: 'head', text: 'The state, the rounds and the cost of the ticket.' },
        { on: 'inspector', text: 'Round 1 failed the review with one finding; round 2 fixed it.' },
      ],
    },
    {
      id: 'pull-request',
      place: { id: 'pr', name: 'Pull request', in: 'feature' },
      action: 'waits for the last ticket',
      go: async ({ scene, open }) => {
        await scene('pr');
        await open('map');
      },
      settle: `${lane} a.primary[href]`,
      clip: true,
      caption: 'Every ticket is done. The feature is one pull request, ready for the owner.',
      anchors: { lane, review: `${lane} a.primary[href]` },
      notes: [
        { on: 'lane', text: 'Three tickets done, with what the run cost.' },
        { on: 'review', text: 'The one thing the agents leave to a person: the merge.' },
      ],
    },
    {
      id: 'shipped',
      action: 'merges the pull request on GitHub',
      trigger: `${lane} a.primary[href]`,
      lands: '.shipped-line',
      go: async ({ press, scene }) => {
        await press(`${lane} a.primary[href]`);
        await scene('shipped');
      },
      settle: '.shipped-line',
      clip: true,
      caption: 'The feature is on main. The Map keeps it under Shipped.',
      anchors: { shipped: '.shipped-line', start: 'text=New feature' },
      notes: [
        { on: 'shipped', text: 'The merged feature, with its tickets, rounds and cost.' },
        { on: 'start', text: 'And the next idea starts here.' },
      ],
    },
  ],
};
