import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const full = 'a[href="#inbox"]:has-text("Open full page")';
const tab = 'nav.activity a.phone[href="#inbox"]';
const INBOX = { id: 'inbox', name: 'Inbox', kind: 'view' };
const row = 'main .inbox-list .inbox-row';
const answerA = 'main [data-answer="A"]';

export default {
  id: 'answer',
  order: 6,
  category: 'answer',
  story: 'Answer what an agent asks',
  about: 'An agent needs a permission. The owner sees it on every view, answers it in the Inbox, and the run goes on.',
  scene: 'asks',
  start: 'map',
  steps: [
    {
      id: 'asked',
      action: 'An agent asks for a permission',
      caption: 'The question shows in two places at once.',
      anchors: {
        bell: '#inbox-bell',
        ticket: `${lane} .mini[data-n="14"]`,
        needs: '[data-filter="needs"]',
      },
      notes: [
        {
          on: 'bell',
          text: 'The bell counts what waits, on every view. It also sounds, and can notify on the desktop.',
        },
        { on: 'ticket', text: 'The ticket that asks turns amber on its lane.' },
        { on: 'needs', text: 'The filter that keeps only the features that wait for the owner.' },
      ],
      on: {
        'web-mobile': {
          anchors: {
            bell: tab,
            ticket: `${lane} .mini[data-n="14"]`,
            needs: 'main [data-filter="needs"]',
          },
          notes: [
            {
              on: 'bell',
              text: 'The Inbox tab counts what waits, on every view. It also sounds, and can notify on the desktop.',
            },
            { on: 'ticket', text: 'The ticket that asks turns amber on its lane.' },
            { on: 'needs', text: 'The filter that keeps only the features that wait for the owner.' },
          ],
        },
      },
    },
    {
      id: 'tray',
      action: 'clicks the bell',
      trigger: '#inbox-bell',
      go: ({ tap }) => tap('#inbox-bell'),
      settle: full,
      clip: true,
      caption: 'The Inbox tray: the question, and its answers, with no change of view.',
      anchors: { counts: '.tray-counts', allow: 'button:has-text("Allow")', full },
      notes: [
        { on: 'counts', text: 'What needs an answer, and what is only for information.' },
        { on: 'allow', text: 'A short question is answered right here.' },
        { on: 'full', text: 'The Inbox view has the detail.' },
      ],
      on: {
        'web-mobile': {
          action: 'taps the Inbox tab',
          trigger: tab,
          go: ({ tap }) => tap(tab),
          place: INBOX,
          settle: row,
          caption: 'The Inbox: the question, and its answers, with what is only for information below.',
          anchors: { list: 'main .inbox-list', allow: 'main .inbox-detail button:has-text("Allow")' },
          notes: [
            { on: 'list', text: 'What needs an answer. The oldest is first.' },
            { on: 'allow', text: 'A short question is answered right here.' },
          ],
        },
      },
    },
    {
      id: 'item',
      action: 'opens the full page',
      trigger: full,
      go: ({ tap }) => tap(full),
      on: {
        'web-mobile': {
          action: 'opens the item from its row',
          trigger: row,
          go: ({ tap }) => tap(row),
          settle: answerA,
          caption: 'The item: what the agent wants to run, and on which ticket.',
          anchors: {
            row,
            allow: answerA,
            deny: 'main [data-answer="B"]',
            open: 'main [data-answer="O"]',
            where: 'main .node',
            notify: 'main button:has-text("Allow desktop notifications")',
          },
          notes: [
            { on: 'row', text: 'The items, the oldest first. A tap opens one.' },
            { on: 'allow', text: 'Allow the command this once.' },
            { on: 'deny', text: 'Deny it. It is also the answer when the time runs out.' },
            { on: 'open', text: 'Open the ticket in its feature.' },
            { on: 'where', text: 'Where the ticket is: round 2, in review.' },
            { on: 'notify', text: 'A desktop notification for each new item.' },
          ],
        },
      },
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'The item: what the agent wants to run, and on which ticket.',
      anchors: {
        row: '.inbox-row',
        allow: '[data-answer="A"]',
        deny: '[data-answer="B"]',
        open: '[data-answer="O"]',
        where: 'main .node',
        notify: 'button:has-text("Allow desktop notifications")',
      },
      notes: [
        { on: 'row', text: 'The items, the oldest first. J and K move in the list.' },
        { on: 'allow', text: 'Allow the command this once. The letter on a button is its key.' },
        { on: 'deny', text: 'Deny it. It is also the answer when the time runs out.' },
        { on: 'open', text: 'Open the ticket in its feature.' },
        { on: 'where', text: 'Where the ticket is: round 2, in review.' },
        { on: 'notify', text: 'A desktop notification for each new item.' },
      ],
    },
    {
      id: 'answered',
      action: 'presses Allow',
      trigger: '[data-answer="A"]',
      go: async ({ press, scene }) => {
        await press('[data-answer="A"]');
        await scene('review');
      },
      clip: true,
      caption: 'The answer goes to the agent, and the Inbox is empty.',
      anchors: { view: 'main', bell: '#inbox-bell' },
      notes: [
        { on: 'view', text: 'Nothing waits. The agent runs its command and the round goes on.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
      on: {
        'web-mobile': {
          trigger: answerA,
          go: async ({ press, scene }) => {
            await press(answerA);
            await scene('review');
          },
          anchors: { view: 'main', bell: tab },
        },
      },
    },
  ],
};
