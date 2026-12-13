// A question with options, on the demo repo while the orchestrator asks the owner about #13 (`../demo.mjs`, scene
// `question`): the tray with an item for information, the pop-up, and an answer by its letter key. The answer
// only writes a file of the demo repo: no agent runs. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const popup = 'dialog.question-popup';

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
      anchors: { bell: '#inbox-bell', lead: '#lead', ticket: `${lane} .mini[data-n="13"]` },
      notes: [
        { on: 'bell', text: 'The bell counts only what needs an answer.' },
        { on: 'lead', text: 'The status bar says it on every view.' },
        { on: 'ticket', text: 'The question is about this ticket, so it turns amber.' },
      ],
    },
    {
      id: 'tray',
      action: 'clicks the bell',
      trigger: '#inbox-bell',
      go: ({ tap }) => tap('#inbox-bell'),
      settle: '.tray-counts',
      // A phone has the Inbox as a tab of the bar at the bottom, and no bell.
      on: { 'web-mobile': { none: 'A phone has no Inbox tray: the Inbox tab opens the full page.' } },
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
    },
    {
      id: 'popup',
      action: 'closes the tray and opens the feature',
      on: { 'web-mobile': { action: 'opens the feature' } },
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
    },
    {
      id: 'answered',
      action: 'presses A',
      go: ({ keys }) => keys('a'),
      settle: '#lead[data-tone="blue"]',
      clip: true,
      caption: 'The answer goes to the orchestrator, and nothing waits any more.',
      anchors: { view: 'main', bell: '#inbox-bell', lead: '#lead' },
      notes: [
        { on: 'view', text: 'The item left the Inbox. #13 is built with a lighter blue.' },
        { on: 'bell', text: 'The count is gone from every view.' },
        { on: 'lead', text: 'The status bar is back to the live run.' },
      ],
    },
  ],
};
