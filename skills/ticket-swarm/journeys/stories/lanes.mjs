import { FEATURE } from '../demo.mjs';
import { HEAD, OPEN, ROW, card } from '../marks.mjs';

const behind = `${HEAD} .ex-behind`;
const BUSY = { id: 'busy', name: 'A long feature', in: 'map' };
const STOPPED = { id: 'stopped-feature', name: 'A stopped ticket, in its feature', in: 'feature' };

export default {
  id: 'lanes',
  order: 45,
  category: 'run',
  story: 'Catch up a feature, and read a long one',
  about:
    'The default branch moved ahead of a feature: the owner catches the feature up. A long feature is still one line.',
  scene: 'behind',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'behind',
      place: { id: 'behind', name: 'A feature behind main', in: 'feature' },
      action: 'The owner opens a feature that is behind main',
      caption: 'The head of the feature counts the commits of main that it does not have yet.',
      anchors: { behind },
      notes: [{ on: 'behind', text: 'Three commits behind. A press merges them into the feature.' }],
    },
    {
      id: 'catch-up',
      place: { id: 'behind', name: 'A feature behind main', in: 'feature' },
      action: 'presses the arrow with the 3',
      trigger: behind,
      go: ({ tap }) => tap(behind),
      clip: true,
      caption:
        'The runner merges the default branch into the feature. The demo repo has no GitHub, so it stops with an error.',
      anchors: { head: HEAD },
      notes: [{ on: 'head', text: 'On a real repo the merge, the tests and the push show step by step.' }],
    },
    {
      id: 'busy',
      place: BUSY,
      action: 'opens Execution in a repo with a long feature',
      go: async ({ scene, open }) => {
        await scene('busy');
        await open('map');
      },
      settle: card(26),
      clip: true,
      caption: 'Seven tickets, and still one line: a dot for each ticket, and the count beside the name.',
      anchors: { row: ROW, count: `${ROW} .ex-count` },
      notes: [
        { on: 'row', text: 'The feature. A click zooms in on its tickets.' },
        { on: 'count', text: 'How many of its tickets are done.' },
      ],
    },
    {
      id: 'fold',
      place: { id: 'feature', name: 'Feature', kind: 'view' },
      action: 'clicks the feature',
      trigger: `${ROW} .ex-link`,
      go: ({ tap }) => tap(`${ROW} .ex-link`),
      settle: OPEN,
      clip: true,
      caption: 'The line opens in place: each dot grows into the card of its ticket.',
      anchors: { head: HEAD },
      notes: [{ on: 'head', text: 'The arrow, Esc, or a pinch goes back to every feature.' }],
    },
    {
      id: 'stopped-lead',
      place: STOPPED,
      action: 'comes back later, when a ticket of the feature has stopped',
      go: async ({ scene, open }) => {
        await scene('stopped');
        await open(`feature/${FEATURE}`);
      },
      settle: '#lead:has-text("stopped")',
      clip: true,
      caption: 'The status bar is red on every view while a ticket stands stopped.',
      anchors: { lead: '#lead' },
      notes: [{ on: 'lead', text: 'A click goes to the Inbox, where the stop waits for the owner.' }],
    },
    {
      id: 'lead',
      place: STOPPED,
      action: 'presses the red segment of the status bar',
      trigger: '#lead',
      go: ({ tap }) => tap('#lead'),
      clip: true,
      caption: 'The Inbox opens on the stop.',
      anchors: {},
      notes: [],
    },
  ],
};
