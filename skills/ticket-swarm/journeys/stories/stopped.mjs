// A ticket that stops, on the demo repo: the owner delegates the feature from the command box (scene `planned`),
// and later #15 stops (scene `stopped`). The Inbox item, the retry menu, the Debug dialog and the retry command are
// shown and none is used: no agent runs. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';
import { inOrder } from '../in-order.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const RETRY = { id: 'retry', name: 'Retry menu', in: 'ticket' };
const STOP = { id: 'stop', name: 'A stop in the Inbox', in: 'inbox' };
const retry = '#inspector summary[data-act="Retry"]';
const debug = '#inspector [data-act="Debug…"]';

export default {
  id: 'stopped',
  order: 32,
  category: 'run',
  story: 'Help a ticket that stopped',
  about:
    'A ticket fails review until its ladder is used up, and the runner stops it. The owner decides what comes next.',
  scene: 'planned',
  start: 'map',
  steps: [
    {
      id: 'delegate',
      action: 'The owner types "delegate" in the command box',
      go: async ({ tap, type }) => {
        await tap('#command');
        await type('dialog[open] input', 'delegate');
      },
      settle: `[data-id="start:${FEATURE}"]`,
      clip: true,
      caption: 'The command box delegates a feature whose tickets are ready.',
      anchors: { delegate: `[data-id="start:${FEATURE}"]` },
      notes: [{ on: 'delegate', text: 'Opens the Delegate dialog of #12, as the button on its lane does.' }],
    },
    {
      id: 'stopped',
      action: 'delegates, and comes back later',
      trigger: `[data-id="start:${FEATURE}"]`,
      go: async ({ page, press, scene, open }) => {
        await press(`[data-id="start:${FEATURE}"]`);
        await page.keyboard.press('Escape');
        await scene('stopped');
        await open('map');
      },
      settle: `${lane} .mini[data-n="15"][data-state="stopped"]`,
      // A lane of a phone has the bar of its tickets, and not each ticket.
      on: { 'web-mobile': { settle: '#lead:has-text("stopped")' } },
      clip: true,
      caption: 'Two tickets landed. The last one stopped, and the run ended.',
      anchors: { ticket: `${lane} .mini[data-n="15"]`, lead: '#lead', bell: '#inbox-bell' },
      notes: [
        { on: 'ticket', text: 'Red: the runner stopped this ticket.' },
        { on: 'lead', text: 'The status bar says it on every view. A click goes to the Inbox.' },
        { on: 'bell', text: 'A stop waits for the owner, like a question.' },
      ],
    },
    {
      id: 'inbox',
      place: STOP,
      action: 'clicks the status bar',
      trigger: '#lead',
      go: ({ tap }) => tap('#lead'),
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'The stop in the Inbox, with what the owner can do about it.',
      anchors: {
        retry: '[data-answer="A"]',
        model: '[data-answer="D"]',
        split: '[data-answer="E"]',
        hold: '[data-answer="F"]',
        where: 'main .node',
      },
      notes: [
        { on: 'retry', text: 'Retry from the branches the stop kept.' },
        { on: 'model', text: 'Or retry on a model the owner picks.' },
        { on: 'split', text: 'Ask the optimizer to split the ticket.' },
        { on: 'hold', text: 'Leave it stopped, and take it out of the Inbox.' },
        { on: 'where', text: 'The reviewer sent back both rounds, and the ladder allowed no more.' },
      ],
    },
    {
      id: 'inspector',
      action: 'presses Open the ticket',
      trigger: '[data-answer="O"]',
      go: ({ tap }) => tap('[data-answer="O"]'),
      settle: retry,
      clip: true,
      caption: 'The ticket in its feature: the inspector has the same actions.',
      anchors: { ladder: '#inspector .ladder', actions: '#inspector .insp-actions' },
      notes: [
        { on: 'ladder', text: 'The rungs of the ladder the ticket used. None is left before a stop.' },
        { on: 'actions', text: 'Retry, Debug, Ask for a split and Hold work here, and in the Inbox.' },
      ],
    },
    {
      id: 'retry',
      place: RETRY,
      action: 'opens the Retry menu',
      trigger: retry,
      go: ({ tap }) => tap(retry),
      settle: '#inspector details[open] [data-act="Retry on Tier 3"]',
      clip: true,
      caption: 'Retry now, or retry on a model.',
      anchors: { now: '#inspector [data-act="Retry now"]', tier3: '#inspector [data-act="Retry on Tier 3"]' },
      notes: [
        { on: 'now', text: 'The ticket gets one more round on its last model.' },
        { on: 'tier3', text: 'Starts the ladder again from the model picked here.' },
      ],
    },
    {
      id: 'retries',
      place: RETRY,
      action: 'presses Retry now, then Retry on each model, then Ask for a split',
      trigger: '#inspector [data-act="Retry now"]',
      go: async ({ tap }) => {
        await tap('#inspector [data-act="Retry now"]');
        await inOrder(['Tier 1', 'Tier 2', 'Tier 3'], async (model) => {
          await tap(retry);
          await tap(`#inspector [data-act="Retry on ${model}"]`);
        });
        await tap('#inspector [data-act="Ask for a split"]');
      },
      clip: true,
      caption:
        'Each press starts a job. The demo repo has a board file but no GitHub, so each job that reads GitHub ends with an error, a short note says so and the Output tab holds it, and no agent runs.',
      anchors: { actions: '#inspector .insp-actions' },
      notes: [{ on: 'actions', text: 'The ticket stays stopped until a real run says otherwise.' }],
    },
    {
      id: 'debug',
      action: 'closes the menu, presses Debug, picks a role and writes a prompt',
      trigger: debug,
      go: async ({ page, tap, type }) => {
        await tap(retry);
        await tap(debug);
        await page.locator('dialog.ask[open] select').first().selectOption({ index: 1 });
        await type('dialog.ask[open] textarea', 'Find why the theme is lost in a private window');
      },
      settle: 'dialog.ask[open]',
      clip: true,
      caption: 'Debug: one agent, with a prompt of the owner, in the worktree of the ticket.',
      anchors: {
        fields: 'dialog.ask[open] .fields',
        prompt: 'dialog.ask[open] textarea',
        next: 'dialog.ask[open] button[type="submit"]',
      },
      notes: [
        { on: 'fields', text: 'The role of the agent, its model and its effort. Ladder keeps those of the ticket.' },
        { on: 'prompt', text: 'What the agent must do.' },
        { on: 'next', text: 'Asks once more before the agent runs. It costs money.' },
      ],
    },
    {
      id: 'command',
      action: 'cancels, and types "retry" in the command box',
      trigger: 'dialog.ask[open] button:has-text("Cancel")',
      go: async ({ tap, type }) => {
        await tap('dialog.ask[open] button:has-text("Cancel")');
        await tap('#command');
        await type('dialog[open] input', 'retry');
      },
      settle: '[data-id="retry:15"]',
      clip: true,
      caption: 'Every stopped ticket has a Retry in the command box.',
      anchors: { retry: '[data-id="retry:15"]' },
      notes: [{ on: 'retry', text: 'Retry #15 from any view, with no pointer.' }],
    },
    {
      id: 'inbox-again',
      place: STOP,
      action: 'closes the command box and goes back to the Inbox',
      trigger: '#lead',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('#lead');
      },
      settle: '[data-answer="F"]',
      clip: true,
      caption: 'The stop is still in the Inbox: nothing was answered.',
      anchors: { hold: '[data-answer="F"]' },
      notes: [{ on: 'hold', text: 'Leave it stopped, and take it out of the Inbox.' }],
    },
    {
      id: 'inbox-runs',
      place: STOP,
      action: 'presses Retry on each model and Ask for a split in the Inbox',
      trigger: '[data-answer="B"]',
      go: async ({ tap }) => {
        await inOrder(['B', 'C', 'D', 'E'], (letter) => tap(`[data-answer="${letter}"]`));
      },
      clip: true,
      caption:
        'The same jobs from the Inbox. The demo repo has a board file but no GitHub, so the jobs that read GitHub end with an error.',
      anchors: { model: '[data-answer="D"]', split: '[data-answer="E"]' },
      notes: [],
    },
    {
      id: 'hold',
      place: { id: 'held', name: 'A ticket held', in: 'inbox' },
      action: 'presses Hold',
      trigger: '[data-answer="F"]',
      go: ({ tap }) => tap('[data-answer="F"]'),
      clip: true,
      caption: 'The ticket stays stopped, and the Inbox no longer lists it.',
      anchors: {},
      notes: [],
    },
  ],
};
