// The permission that the owner refuses, on the demo repo while an agent waits for it (`../demo.mjs`, scene `asks`):
// once from the Inbox tray of the Map, and once from the Inbox page. A scene has one item, and an answer takes it
// out of the list, so each story answers it once. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const TRAY = { id: 'tray', name: 'The Inbox tray', in: 'map' };
const deny = '#inbox-tray button:has-text("Deny")';

export default {
  id: 'deny',
  order: 40,
  category: 'answer',
  story: 'Refuse a permission from the bell',
  about: 'An agent asks for a permission. The owner refuses it in the tray of the bell, with no change of view.',
  scene: 'asks',
  start: 'map',
  steps: [
    {
      id: 'tray',
      action: 'clicks the bell',
      trigger: '#inbox-bell',
      go: ({ tap }) => tap('#inbox-bell'),
      settle: deny,
      // A phone has the Inbox as a tab of the bar at the bottom, and no bell.
      on: { 'web-mobile': { none: 'A phone has no Inbox tray: the Inbox tab has the same answers.' } },
      clip: true,
      caption: 'The tray has the answers of the question.',
      anchors: { deny },
      notes: [{ on: 'deny', text: 'Refuses the command. It is also the answer when the time runs out.' }],
    },
    {
      id: 'refused',
      action: 'presses Deny',
      place: TRAY,
      trigger: deny,
      go: async ({ press, scene }) => {
        await press(deny);
        await scene('review');
      },
      on: { 'web-mobile': { none: 'A phone has no Inbox tray.' } },
      clip: true,
      caption: 'The answer goes to the agent, and the ticket is no longer amber.',
      anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: '#inbox-bell' },
      notes: [
        { on: 'ticket', text: 'The agent goes on without the command.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
    },
  ],
};
