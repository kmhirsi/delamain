import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const TRAY = { id: 'tray', name: 'The Inbox tray', in: 'map' };
const INBOX = { id: 'inbox', name: 'Inbox', kind: 'view' };
const tab = 'nav.activity a.phone[href="#inbox"]';
const allow = '#inbox-tray button:has-text("Allow")';
const phoneAllow = 'main .inbox-detail button:has-text("Allow")';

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
      clip: true,
      caption: 'The tray has the answers of the question.',
      anchors: { allow },
      notes: [{ on: 'allow', text: 'Allows the command this once.' }],
      on: {
        'web-mobile': {
          action: 'taps the Inbox tab',
          trigger: tab,
          go: ({ tap }) => tap(tab),
          place: INBOX,
          settle: phoneAllow,
          caption: 'The Inbox has the answers of the question.',
          anchors: { allow: phoneAllow },
          notes: [{ on: 'allow', text: 'Allows the command this once.' }],
        },
      },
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
      clip: true,
      caption: 'The answer goes to the agent, and the ticket is no longer amber.',
      anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: '#inbox-bell' },
      notes: [
        { on: 'ticket', text: 'The agent runs its command.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
      on: {
        'web-mobile': {
          place: INBOX,
          trigger: phoneAllow,
          go: async ({ press, scene }) => {
            await press(phoneAllow);
            await scene('review');
          },
          anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: tab },
        },
      },
    },
  ],
};
