import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const TRAY = { id: 'tray', name: 'The Inbox tray', in: 'map' };
const INBOX = { id: 'inbox', name: 'Inbox', kind: 'view' };
const tab = 'nav.activity a.phone[href="#inbox"]';
const deny = '#inbox-tray button:has-text("Deny")';
const phoneDeny = 'main .inbox-detail button:has-text("Deny")';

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
      clip: true,
      caption: 'The tray has the answers of the question.',
      anchors: { deny },
      notes: [{ on: 'deny', text: 'Refuses the command. It is also the answer when the time runs out.' }],
      on: {
        'web-mobile': {
          action: 'taps the Inbox tab',
          trigger: tab,
          go: ({ tap }) => tap(tab),
          place: INBOX,
          settle: phoneDeny,
          caption: 'The Inbox has the answers of the question.',
          anchors: { deny: phoneDeny },
          notes: [{ on: 'deny', text: 'Refuses the command. It is also the answer when the time runs out.' }],
        },
      },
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
      clip: true,
      caption: 'The answer goes to the agent, and the ticket is no longer amber.',
      anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: '#inbox-bell' },
      notes: [
        { on: 'ticket', text: 'The agent goes on without the command.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
      on: {
        'web-mobile': {
          place: INBOX,
          trigger: phoneDeny,
          go: async ({ press, scene }) => {
            await press(phoneDeny);
            await scene('review');
          },
          anchors: { ticket: `${lane} .mini[data-n="14"]`, bell: tab },
        },
      },
    },
  ],
};
