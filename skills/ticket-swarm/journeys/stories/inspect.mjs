// The inspector of a ticket, on the demo repo while a ticket is in review (`../demo.mjs`, scene `review`): the
// ladder rail, the actions and the tabs. Then the zoom of the graph, and once the pull request is
// open (scene `pr`), the proof of the demonstrator. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

// A ticket on the graph of the Feature view: a node on a wide screen, a smaller card on a phone.
const PROOF = { id: 'proof', name: 'Proof of the demonstrator', in: 'feature' };
const node = (n) => `.feature :is(.node, .mini)[data-n="${n}"]`;
const insp = '#inspector';
const tab = (name) => `${insp} [data-act="tab:${name}"]`;
const proof = '.feature-head button:has-text("See proof")';

export default {
  id: 'inspect',
  order: 5,
  category: 'read',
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
      place: { id: 'tl', name: 'Ticket: Timeline', in: 'ticket' },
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
      place: { id: 't-actions', name: 'Ticket actions', in: 'ticket' },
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
        { on: 'split', text: 'Ask the optimizer to split a ticket that stopped. It stays off while the ticket runs.' },
        { on: 'hold', text: 'Answer a stop of the ticket with Hold: it leaves the Inbox and nothing runs.' },
        { on: 'jobs', text: 'How many test files this ticket runs at once.' },
      ],
    },
    {
      id: 'brief',
      place: { id: 't-brief', name: 'Ticket: Brief', in: 'ticket' },
      action: 'opens Brief',
      trigger: tab('Brief'),
      go: async ({ tap }) => {
        await tap(`${insp} summary[data-act="Test files at once"]`);
        await tap(tab('Brief'));
      },
      settle: `${insp} [data-tab-body="Brief"]`,
      clip: true,
      caption: 'Brief: the text of the ticket and its acceptance list.',
      anchors: { body: `${insp} [data-tab-body="Brief"]` },
      notes: [
        {
          on: 'body',
          text: 'What the coder and the tester were told. A ticket that has not started can be edited here.',
        },
      ],
    },
    {
      id: 'jobs',
      place: { id: 't-actions', name: 'Ticket actions', in: 'ticket' },
      action: 'picks "Default (run-wide value)"',
      trigger: `${insp} summary[data-act="Test files at once"]`,
      go: async ({ page, tap, press }) => {
        await tap(`${insp} summary[data-act="Test files at once"]`);
        await press(`${insp} details.menu[open] button:has-text("Default (run-wide value)")`);
        // The menu stays open after the pick, over the tabs.
        await page.evaluate(() => document.querySelector('#inspector details.menu[open]')?.removeAttribute('open'));
      },
      clip: true,
      caption: 'The ticket takes the number of test files of the whole run again.',
      anchors: { jobs: `${insp} summary[data-act="Test files at once"]` },
      notes: [{ on: 'jobs', text: 'Default follows the limit of the run; a number is for this ticket alone.' }],
    },
    {
      id: 'diff',
      place: { id: 't-diff', name: 'Ticket: Diff', in: 'ticket' },
      action: 'opens Diff',
      trigger: tab('Diff'),
      go: ({ tap }) => tap(tab('Diff')),
      settle: `${insp} [data-tab-body="Diff"]`,
      clip: true,
      caption: 'Diff: what the branch of the ticket changes against its base.',
      anchors: { body: `${insp} [data-tab-body="Diff"]` },
      notes: [{ on: 'body', text: 'The first 2000 lines of the diff.' }],
    },
    {
      id: 'transcripts',
      place: { id: 't-streams', name: 'Ticket: Transcripts', in: 'ticket' },
      action: 'opens Transcripts',
      trigger: tab('Transcripts'),
      go: ({ tap }) => tap(tab('Transcripts')),
      settle: `${insp} .streams`,
      clip: true,
      caption: 'Transcripts: the stream of each agent, by round.',
      anchors: { streams: `${insp} .streams` },
      notes: [{ on: 'streams', text: 'A click opens the file of the stream in the editor.' }],
    },
    {
      id: 'orchestrator',
      place: { id: 't-feed', name: 'Ticket: Orchestrator feed', in: 'ticket' },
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
      // The inspector of a phone covers the graph: the owner closes it to reach another ticket.
      on: {
        'web-mobile': {
          action: 'closes the inspector and taps the ticket that is done',
          go: async ({ tap }) => {
            await tap(`${insp} .insp-head button.ghost`);
            await tap(node(13));
          },
        },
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
    {
      id: 'zoom',
      place: { id: 'zoom', name: 'Zoomed graph', in: 'feature' },
      action: 'holds Ctrl and turns the wheel on the graph',
      go: async ({ page }) => {
        await page.mouse.move(640, 420);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, 400);
        await page.keyboard.up('Control');
      },
      settle: '.canvas .mini',
      clip: true,
      caption: 'Ctrl and the wheel zoom the graph. Below 70%, each ticket is a small card.',
      anchors: { mini: '.canvas .mini[data-n="14"]' },
      notes: [{ on: 'mini', text: 'A small card: the number, the title and the state of the ticket. 0 fits again.' }],
    },
    {
      id: 'proof',
      place: PROOF,
      action: 'presses 0, and clicks See proof once the pull request is open',
      trigger: proof,
      go: async ({ keys, scene, tap }) => {
        await keys('0');
        await scene('pr');
        await tap(proof);
      },
      settle: 'dialog.proof .proof-row',
      clip: true,
      caption: 'The proof of the demonstrator: the story of the feature, before and after it.',
      anchors: {
        attempt: 'dialog.proof select',
        verdict: 'dialog.proof .proof-badge',
        again: 'dialog.proof button.primary',
        before: 'dialog.proof figure.proof-side[data-side="before"]',
        after: 'dialog.proof figure.proof-side[data-side="after"]',
        diff: 'dialog.proof pre.proof-diff',
      },
      notes: [
        { on: 'attempt', text: 'Each attempt of the demonstrator, with its verdict.' },
        { on: 'verdict', text: 'PASS, GAPS or BLOCKED, for the commit beside it.' },
        { on: 'again', text: 'Runs the demonstrator again.' },
        { on: 'before', text: 'Before: the base branch. The story was not there yet.' },
        { on: 'after', text: 'After: the branch of the feature. A click on a picture shows it large.' },
        { on: 'diff', text: 'What the page said before and after, as a diff.' },
      ],
    },
    {
      id: 'demonstrate',
      place: PROOF,
      action: 'presses Demonstrate now',
      trigger: 'dialog.proof button.primary',
      go: ({ press }) => press('dialog.proof button.primary'),
      clip: true,
      caption: 'The demonstrator starts again on the branch. The stand-in agent answers, so nothing costs.',
      anchors: { again: 'dialog.proof button.primary', verdict: 'dialog.proof .proof-badge' },
      notes: [
        { on: 'again', text: 'Waits for the run that is going.' },
        { on: 'verdict', text: 'The badge says running until the attempt ends.' },
      ],
    },
  ],
};
