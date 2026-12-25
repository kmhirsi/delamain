import { FEATURE } from '../demo.mjs';
import { BOX, OPEN, boxOf } from '../marks.mjs';

export default {
  id: 'keys',
  order: 11,
  category: 'around',
  story: 'Use the app from the keyboard',
  about: 'Every view and every ticket with no pointer: the g chords, the arrows, Enter, Esc and the command box.',
  scene: 'tour',
  on: { 'web-mobile': { none: 'A phone has no keyboard: the chords, the arrows and Ctrl K are for a PC.' } },
  start: 'map',
  steps: [
    {
      id: 'map',
      action: 'The owner is on Execution',
      caption: 'No key acts while the owner types in a field. Everywhere else, the keys below work.',
      anchors: { command: '#command kbd', nav: 'nav.activity' },
      notes: [
        { on: 'command', text: 'Ctrl K opens the command box.' },
        {
          on: 'nav',
          text: 'g then m, a, n or h goes to Execution, Agents, Insights or Health. g i is the Inbox, g p is Plan.',
        },
      ],
    },
    {
      id: 'features',
      action: 'presses Down',
      go: ({ keys }) => keys('ArrowDown'),
      settle: '.ex-link:focus',
      clip: true,
      caption: 'Up and Down move between the features.',
      anchors: { focus: '.ex-link:focus' },
      notes: [{ on: 'focus', text: 'The feature in focus.' }],
    },
    {
      id: 'zoom',
      action: 'presses Enter',
      go: ({ keys }) => keys('Enter'),
      settle: OPEN,
      clip: true,
      caption: 'Enter zooms in on the tickets of the feature.',
      anchors: { graph: '.ex-canvas' },
      notes: [
        {
          on: 'graph',
          text: 'Here 0 puts the tickets back in place, R retries the ticket in focus and Space pauses the run.',
        },
      ],
    },
    {
      id: 'arrows',
      action: 'presses Right twice',
      go: ({ keys }) => keys('ArrowRight', 'ArrowRight'),
      settle: `${OPEN} .ex-card:focus`,
      clip: true,
      caption: 'The arrows move the focus along the lines between the tickets.',
      anchors: { focus: `${OPEN} .ex-card:focus` },
      notes: [
        { on: 'focus', text: 'The ticket in focus. Left and Right follow what blocks what; Up and Down change row.' },
      ],
    },
    {
      id: 'enter',
      action: 'presses Enter',
      go: ({ keys }) => keys('Enter'),
      settle: `${BOX} h2`,
      clip: true,
      caption: 'Enter opens the box of the ticket, beside the tickets.',
      anchors: { box: BOX },
      notes: [{ on: 'box', text: 'Esc closes it. Esc again goes back to every feature.' }],
    },
    {
      id: 'inbox',
      action: 'presses Esc, then g and i',
      go: ({ keys }) => keys('Escape', 'g', 'i'),
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'g i: the Inbox. Each answer has a letter.',
      anchors: { answers: '[data-answer="A"] kbd', hint: 'main kbd' },
      notes: [
        { on: 'answers', text: 'A allows, B denies, O opens the ticket.' },
        { on: 'hint', text: 'J and K move in the list.' },
      ],
    },
    {
      id: 'insights',
      action: 'presses g and n',
      go: ({ keys }) => keys('g', 'n'),
      settle: 'main [data-block="spend"]',
      clip: true,
      caption: 'g n: Insights.',
      anchors: { view: 'nav.activity a[href="#insights"]' },
      notes: [{ on: 'view', text: 'The second key must come within a second and a half.' }],
    },
    {
      id: 'command',
      action: 'presses Ctrl K and types 14',
      go: async ({ keys, type }) => {
        await keys('Control+k');
        await type('dialog[open] input', '14');
      },
      settle: '[data-id="ticket:14"]',
      clip: true,
      caption: 'The command box finds a ticket by its number or its title.',
      anchors: { hit: '[data-id="ticket:14"]', input: 'dialog[open] input' },
      notes: [
        { on: 'input', text: 'A number finds the tickets that start with it. Words find titles and commands.' },
        { on: 'hit', text: 'Enter goes to the ticket, wherever the owner is.' },
      ],
    },
    {
      id: 'ticket',
      action: 'presses Enter',
      go: ({ keys }) => keys('Enter'),
      settle: `${boxOf(14)} h2`,
      clip: true,
      caption: 'From Insights to the ticket in two keys.',
      anchors: { box: `${BOX} h2` },
      notes: [{ on: 'box', text: `Ticket #14, open in feature #${FEATURE}.` }],
    },
    {
      id: 'panel',
      action: 'presses Esc, then Ctrl J',
      go: ({ keys }) => keys('Escape', 'Control+j'),
      clip: true,
      settle: '#panel:not([hidden])',
      caption: 'Ctrl J opens and closes the Panel: the log of the run and the output of its agents.',
      anchors: { tabs: '#panel .tabs', text: '#panel-text' },
      notes: [
        { on: 'tabs', text: 'Log or Output, and Close.' },
        { on: 'text', text: 'What the runner wrote, the newest last.' },
      ],
    },
  ],
};
