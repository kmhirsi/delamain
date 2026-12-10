// The inspector of a ticket, on the demo repo while a ticket is in review (`../demo.mjs`, scene `review`): the
// ladder rail, the actions and the tabs. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const node = (n) => `.node[data-n="${n}"]`;
const insp = '#inspector';
const tab = (name) => `${insp} [data-act="tab:${name}"]`;

export default {
  id: 'inspect',
  order: 5,
  story: 'Read what happened to a ticket',
  about: 'The inspector of a ticket: its place on the ladder, its rounds, its transcripts and what the owner can do.',
  scene: 'review',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'open',
      action: 'The owner clicks the ticket in review',
      trigger: node(14),
      lands: insp,
      go: ({ tap }) => tap(node(14)),
      settle: `${insp}:not([hidden]) .insp-head`,
      clip: true,
      caption: 'The inspector: one ticket, from its model to its rounds.',
      anchors: {
        state: `${insp} .insp-state`,
        ladder: `${insp} .ladder`,
        numbers: `${insp} .insp-numbers`,
        actions: `${insp} .insp-actions`,
        tabs: `${insp} .tabs`,
      },
      notes: [
        { on: 'state', text: 'The state of the ticket, in words.' },
        {
          on: 'ladder',
          text: 'The ladder rail: nine steps from Haiku to Opus. Round 1 failed on a step; round 2 runs one step up.',
        },
        { on: 'numbers', text: 'The round, a pip per round, the cost, and the model that was planned.' },
        { on: 'actions', text: 'What the owner can do with the ticket.' },
        { on: 'tabs', text: 'Timeline, Brief, Diff, Transcripts, and the feed of the orchestrator.' },
      ],
    },
    {
      id: 'timeline',
      action: 'reads the Timeline',
      caption: 'The Timeline: each round as the stages of the pipeline, the newest first.',
      anchors: {
        round: `${insp} .timeline section.round`,
        before: `${insp} .timeline section.round >> nth=1`,
      },
      notes: [
        {
          on: 'round',
          text: 'Round 2: the coder and the tester, the merge and the gate passed. The reviewer reads now.',
        },
        { on: 'before', text: 'Round 1 failed the review. Its finding went back to the coder.' },
      ],
    },
    {
      id: 'actions',
      action: 'opens "Test files at once"',
      trigger: `${insp} summary[data-act="Test files at once"]`,
      go: ({ tap }) => tap(`${insp} summary[data-act="Test files at once"]`),
      clip: true,
      caption: 'The actions of a ticket.',
      anchors: {
        retry: `${insp} [data-act="Retry"]`,
        debug: `${insp} [data-act="Debug…"]`,
        split: `${insp} [data-act="Ask for a split"]`,
        hold: `${insp} [data-act="Hold"]`,
        jobs: `${insp} details.menu[open]`,
      },
      notes: [
        { on: 'retry', text: 'Retry a ticket that stopped, on its step of the ladder or on a model the owner picks.' },
        { on: 'debug', text: 'Run one agent on the ticket with a prompt of the owner: a role, a model, an effort.' },
        { on: 'split', text: 'Ask the optimizer to split the ticket. Not yet in the app.' },
        { on: 'hold', text: 'Answer a stop of the ticket with Hold: it leaves the Inbox and nothing runs.' },
        { on: 'jobs', text: 'How many test files this ticket runs at once.' },
      ],
    },
    {
      id: 'transcripts',
      action: 'opens Transcripts',
      trigger: tab('Transcripts'),
      go: async ({ tap }) => {
        await tap(`${insp} summary[data-act="Test files at once"]`);
        await tap(tab('Transcripts'));
      },
      settle: `${insp} .streams`,
      clip: true,
      caption: 'Transcripts: the stream of each agent, by round.',
      anchors: { streams: `${insp} .streams` },
      notes: [{ on: 'streams', text: 'A click opens the file of the stream in the editor.' }],
    },
    {
      id: 'orchestrator',
      action: 'opens the Orchestrator tab',
      trigger: tab('Orchestrator'),
      go: ({ tap }) => tap(tab('Orchestrator')),
      settle: `${insp} .orch-feed`,
      clip: true,
      caption: 'The feed of the orchestrator of the feature, beside the ticket.',
      anchors: { feed: `${insp} .orch-feed` },
      notes: [{ on: 'feed', text: 'What the orchestrator decided about this feature, and a chat with it.' }],
    },
    {
      id: 'done',
      action: 'clicks the ticket that is done',
      trigger: node(13),
      go: async ({ tap }) => {
        await tap(tab('Timeline'));
        await tap(node(13));
      },
      settle: `${insp} .ticket[data-n="13"]`,
      clip: true,
      caption: 'A ticket that landed in one round, on its planned model.',
      anchors: { ladder: `${insp} .ladder`, round: `${insp} .timeline section.round` },
      notes: [
        { on: 'ladder', text: 'It never left the step it started on.' },
        { on: 'round', text: 'One round: every stage passed, and the ticket was squashed onto the feature branch.' },
      ],
    },
    {
      id: 'close',
      action: 'presses Esc',
      go: ({ keys }) => keys('Escape'),
      clip: true,
      caption: 'Esc closes the inspector. The graph is whole again.',
      anchors: { graph: '.graph' },
      notes: [{ on: 'graph', text: 'The arrow keys move between the tickets, and Enter opens one.' }],
    },
  ],
};
