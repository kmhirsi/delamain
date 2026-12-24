import { FEATURE } from '../demo.mjs';
import { BOX, OPEN, ROW, boxOf, card, fold, lens } from '../marks.mjs';

const DEMO = { id: 'proof', name: 'Demo of the feature', in: 'feature' };
const more = `${BOX} summary[title="More"]`;
const jobs = `${BOX} button:has-text("Test files at once")`;
const dialog = 'dialog.ask[open]';
const openFold = (part) => `${fold(part)} > summary`;
const demo = '.ex-lens[data-lens="demo"]';

export default {
  id: 'inspect',
  order: 5,
  category: 'read',
  story: 'Read what happened to a ticket',
  about: 'The box of a ticket: who works on it now, its rounds, its brief, its changes and its transcripts.',
  scene: 'review',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'open',
      action: 'The owner clicks the ticket in review',
      trigger: card(14),
      lands: '.ex-box',
      go: ({ tap }) => tap(card(14)),
      settle: `${boxOf(14)} h2`,
      clip: true,
      caption: 'The card grows into the box of the ticket: its team first, then the agent at work.',
      anchors: {
        state: `${BOX} .ex-box-head p`,
        team: `${BOX} .ex-team`,
        live: `${BOX} .ex-live`,
        numbers: `${BOX} .ex-box-foot`,
      },
      notes: [
        { on: 'state', text: 'What happens now, in words, and the round.' },
        { on: 'team', text: 'The team of the ticket. The bright orb works; a line back is a round that failed.' },
        { on: 'live', text: 'What the agent does right now, step by step.' },
        { on: 'numbers', text: 'The tier it runs on, the planned one, its Provider and its cost.' },
      ],
    },
    {
      id: 'timeline',
      place: { id: 'tl', name: 'Ticket: Rounds', in: 'ticket' },
      action: 'reads the rounds before',
      trigger: openFold('rounds'),
      go: async ({ page, tap }) => {
        if ((await page.locator(`${fold('rounds')}[open]`).count()) === 0) {
          await tap(openFold('rounds'));
        }
      },
      settle: `${BOX} .ex-rounds li`,
      clip: true,
      caption: 'One line per round, with its verdict, its cost and its tier.',
      anchors: { round: `${BOX} .ex-rounds li` },
      notes: [{ on: 'round', text: 'Round 1 failed the review. Its finding went back to the coder.' }],
    },
    {
      id: 'actions',
      place: { id: 't-actions', name: 'Ticket: More', in: 'ticket' },
      action: 'opens More',
      trigger: more,
      go: ({ tap }) => tap(more),
      settle: jobs,
      clip: true,
      caption: 'What the owner seldom needs is behind the dots.',
      anchors: { jobs },
      notes: [{ on: 'jobs', text: 'How many test files this ticket runs at once.' }],
    },
    {
      id: 'jobs',
      place: { id: 't-actions', name: 'Ticket: More', in: 'ticket' },
      action: 'presses "Test files at once", and sets it',
      trigger: jobs,
      go: async ({ tap }) => {
        await tap(jobs);
        await tap(`${dialog} button[type="submit"]`);
      },
      clip: true,
      caption: 'The ticket takes the number of test files of the whole run, or one of its own.',
      anchors: { box: BOX },
      notes: [],
    },
    {
      id: 'brief',
      place: { id: 't-brief', name: 'Ticket: Brief', in: 'ticket' },
      action: 'opens Brief',
      trigger: openFold('brief'),
      go: ({ tap }) => tap(openFold('brief')),
      settle: `${fold('brief')}[open]`,
      clip: true,
      caption: 'Brief: the text of the ticket and its acceptance list.',
      anchors: { body: fold('brief') },
      notes: [
        {
          on: 'body',
          text: 'What the coder and the tester were told. A ticket that has not started can be edited here.',
        },
      ],
    },
    {
      id: 'diff',
      place: { id: 't-diff', name: 'Ticket: Changes', in: 'ticket' },
      action: 'opens Changes',
      trigger: openFold('changes'),
      go: ({ tap }) => tap(openFold('changes')),
      settle: `${fold('changes')}[open]`,
      clip: true,
      caption: 'Changes: the files that the branch of the ticket changes, and where they sit in the code.',
      anchors: { body: fold('changes') },
      notes: [{ on: 'body', text: 'A file opens its diff. A place opens the Codebase there.' }],
    },
    {
      id: 'transcripts',
      place: { id: 't-streams', name: 'Ticket: Transcripts', in: 'ticket' },
      action: 'opens Transcripts',
      trigger: openFold('streams'),
      go: ({ tap }) => tap(openFold('streams')),
      settle: `${fold('streams')}[open]`,
      clip: true,
      caption: 'Transcripts: the file of each agent, by round.',
      anchors: { streams: fold('streams') },
      notes: [{ on: 'streams', text: 'A click opens the file in the editor.' }],
    },
    {
      id: 'done',
      action: 'clicks the ticket that is done',
      trigger: card(13),
      go: ({ tap }) => tap(card(13)),
      on: {
        'web-mobile': {
          action: 'closes the box and taps the ticket that is done',
          go: async ({ tap }) => {
            await tap(`${BOX} a[aria-label="Close"]`);
            await tap(card(13));
          },
        },
      },
      settle: `${boxOf(13)} h2`,
      clip: true,
      caption: 'A ticket that landed in one round, on its planned model.',
      anchors: { team: `${BOX} .ex-team`, state: `${BOX} .ex-box-head p` },
      notes: [
        { on: 'state', text: 'How many rounds it took, and what they cost.' },
        { on: 'team', text: 'Every step passed, and the ticket was squashed onto the feature branch.' },
      ],
    },
    {
      id: 'close',
      action: 'presses Esc',
      go: ({ keys }) => keys('Escape'),
      clip: true,
      caption: 'Esc closes the box, back into its card.',
      anchors: { graph: OPEN },
      notes: [{ on: 'graph', text: 'The arrow keys move between the tickets, and Enter opens one.' }],
    },
    {
      id: 'zoom',
      place: { id: 'map', name: 'Execution', kind: 'view' },
      action: 'pinches out: holds Ctrl and turns the wheel',
      go: async ({ page }) => {
        await page.mouse.move(640, 420);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, 400);
        await page.keyboard.up('Control');
      },
      settle: `${ROW} .ex-title`,
      clip: true,
      caption: 'A pinch out goes back to every feature: the cards shrink to dots. A pinch in opens one again.',
      anchors: { row: ROW },
      notes: [{ on: 'row', text: 'The same tickets, one dot each.' }],
    },
    {
      id: 'proof',
      place: DEMO,
      action: 'opens Demo once the pull request is open',
      trigger: lens('Demo'),
      go: async ({ scene, open, tap }) => {
        await scene('pr');
        await open(`feature/${FEATURE}`);
        await tap(lens('Demo'));
      },
      settle: `${demo} .ex-pair`,
      clip: true,
      caption: 'The work of the demonstrator: each story of the feature, before and after it.',
      anchors: { shot: `${demo} .ex-shot`, list: `${demo} .ex-side` },
      notes: [
        { on: 'shot', text: 'The video, and the page before and after. A drag of the line compares the two.' },
        { on: 'list', text: 'The stories that were recorded, and the gaps if the demonstrator found any.' },
      ],
    },
  ],
};
