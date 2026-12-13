// The permission that the owner allows, on the demo repo while an agent waits for it (`../demo.mjs`, scene `asks`):
// from the Inbox tray of the Map. A scene has one item, and an answer takes it
// out of the list, so this story answers it once. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const TRAY = { id: 'tray', name: 'The Inbox tray', in: 'map' };
const allow = '#inbox-tray button:has-text("Allow")';

export default {
  id: 'allow-tray',
  order: 42,
  category: 'answer',
  story: 'Allow a permission from the bell',
  about: 'An agent asks for a permission. The owner allows it in the tray of the bell, with no change of view.',
  scene: 'asks',
  start: 'map',
  steps: [
    {
      id: 'tray',
      action: 'clicks the bell',
      trigger: '#inbox-bell',
      go: ({ tap }) => tap('#inbox-bell'),
      settle: allow,
      // A phone has the Inbox as a tab of the bar at the bottom, and no bell.
      on: { 'web-mobile': { none: 'A phone has no Inbox tray: the Inbox tab has the same answers.' } },
      clip: true,
      caption: 'The tray has the answers of the question.',
      anchors: { allow },
      notes: [{ on: 'allow', text: 'Allows the command this once.' }],
    },
    {
      id: 'refused',
      action: 'presses Allow',
      place: TRAY,
      trigger: allow,
      go: async ({ press, scene }) => {
        await press(allow);
        await scene('review');
      },
      on: { 'web-mobile': { none: 'A phone has no Inbox tray.' } },
      clip: true,
      caption: 'The answer goes to the agent, and the ticket is no longer amber.',
      anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: '#inbox-bell' },
      notes: [
        { on: 'ticket', text: 'The agent runs its command.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
    },
  ],
};
