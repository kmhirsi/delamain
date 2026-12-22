import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const popup = 'dialog.question-popup';
const tab = 'nav.activity a.phone[href="#inbox"]';
const INBOX = { id: 'inbox', name: 'Inbox', kind: 'view' };
const FEATURE_VIEW = { id: 'feature', name: 'Feature', kind: 'view' };
const info = 'main .inbox-info a[href="#feature/5"]';
const answerA = 'main [data-answer="A"]';

export default {
  id: 'question',
  order: 30,
  category: 'answer',
  story: 'Answer a question with options',
  about:
    'The orchestrator asks the owner to pick one of two answers. The question waits in the Inbox and pops up on the views.',
  scene: 'question',
  start: 'map',
  steps: [
    {
      id: 'asked',
      action: 'The orchestrator asks a question',
      caption: 'A question waits, and an earlier feature merged an hour ago.',
      anchors: { bell: '#inbox-bell', ticket: `${lane} .mini[data-n="13"]` },
      notes: [
        { on: 'bell', text: 'The bell counts only what needs an answer, on every view.' },
        { on: 'ticket', text: 'The question is about this ticket, so it turns amber.' },
      ],
      on: {
        'web-mobile': {
          anchors: { bell: tab, ticket: `${lane} .mini[data-n="13"]` },
          notes: [
            { on: 'bell', text: 'The Inbox tab counts only what needs an answer, on every view.' },
            { on: 'ticket', text: 'The question is about this ticket, so it turns amber.' },
          ],
        },
      },
    },
    {
      id: 'tray',
      action: 'clicks the bell',
      trigger: '#inbox-bell',
      go: ({ tap }) => tap('#inbox-bell'),
      settle: '.tray-counts',
      clip: true,
      caption: 'The tray: what needs the owner, then what is only for information.',
      anchors: {
        counts: '.tray-counts',
        options: '.tray-item .inbox-answers',
        words: '.tray-item a:has-text("Answer in words")',
        info: '.tray-item a[href="#feature/5"]',
      },
      notes: [
        { on: 'counts', text: 'One needs you, one is for information.' },
        { on: 'options', text: 'One click picks an answer. The green one is taken when the time runs out.' },
        { on: 'words', text: 'Or answer in your own words, in the Inbox.' },
        { on: 'info', text: 'For information: feature #5 merged. Nothing to answer.' },
      ],
      on: {
        'web-mobile': {
          action: 'taps the Inbox tab',
          trigger: tab,
          go: async ({ tap, show }) => {
            await tap(tab);
            await show(info);
          },
          place: INBOX,
          settle: info,
          caption: 'The Inbox: the question, and what is only for information at the end of the page.',
          anchors: {
            options: 'main .inbox-detail .inbox-answers',
            info,
          },
          notes: [
            { on: 'options', text: 'One click picks an answer. The green one is taken when the time runs out.' },
            { on: 'info', text: 'For information: feature #5 merged. Nothing to answer.' },
          ],
        },
      },
    },
    {
      id: 'popup',
      action: 'closes the tray and opens the feature',
      on: {
        'web-mobile': {
          action: 'taps the merged feature',
          trigger: info,
          go: ({ tap }) => tap(info),
          place: FEATURE_VIEW,
        },
      },
      go: async ({ page, open }) => {
        await page.keyboard.press('Escape');
        await open(`feature/${FEATURE}`);
      },
      settle: popup,
      clip: true,
      caption: 'On the other views the question pops up. It does not block the page.',
      anchors: {
        popup,
        default: `${popup} .question-option.primary`,
        note: `${popup} .question-note`,
        later: `${popup} .question-later`,
      },
      notes: [
        { on: 'popup', text: 'It shows once in this tab. The Map does not pop it up.' },
        { on: 'default', text: 'The default answer.' },
        { on: 'note', text: 'When the default is taken if nobody answers.' },
        { on: 'later', text: 'Closes the pop-up. The question stays in the Inbox.' },
      ],
    },
    {
      id: 'inbox',
      action: 'presses Answer later and opens the Inbox',
      trigger: `${popup} .question-later`,
      go: async ({ tap, open }) => {
        await tap(`${popup} .question-later`);
        await open('inbox');
      },
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'The question in the Inbox. Each answer has a letter.',
      anchors: { first: '[data-answer="A"]', second: '[data-answer="B"]', open: '[data-answer="O"]' },
      notes: [
        { on: 'first', text: 'A picks the first answer.' },
        { on: 'second', text: 'B picks the second one.' },
        { on: 'open', text: 'O opens the ticket in its feature.' },
      ],
      on: {
        'web-mobile': {
          settle: answerA,
          anchors: { first: answerA, second: 'main [data-answer="B"]', open: 'main [data-answer="O"]' },
          notes: [
            { on: 'first', text: 'The first answer picks it. One tap.' },
            { on: 'second', text: 'The second one picks it.' },
            { on: 'open', text: 'Open takes the ticket to its feature.' },
          ],
        },
      },
    },
    {
      id: 'answered',
      action: 'presses A',
      go: ({ keys }) => keys('a'),
      settle: 'body:not(:has(#inbox-bell[aria-label*="need you"]))',
      clip: true,
      caption: 'The answer goes to the orchestrator, and nothing waits any more.',
      anchors: { view: 'main', bell: '#inbox-bell' },
      notes: [
        { on: 'view', text: 'The item left the Inbox. #13 is built with a lighter blue.' },
        { on: 'bell', text: 'The count is gone from every view.' },
      ],
      on: {
        'web-mobile': {
          action: 'taps the first answer',
          trigger: answerA,
          go: ({ tap }) => tap(answerA),
          anchors: { view: 'main', bell: tab },
        },
      },
    },
  ],
};
