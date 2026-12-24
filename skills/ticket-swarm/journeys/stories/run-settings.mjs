import { FEATURE } from '../demo.mjs';
import { BOX, HEAD, boxOf, card, fold } from '../marks.mjs';

const dialog = 'dialog.ask[open]';
const place = `${fold('changes')} p.links a`;
const more = `${BOX} summary[title="More"]`;
const debug = `${BOX} button:has-text("Debug with one agent")`;
const pick = async ({ page, tap }, n) => {
  await tap(`${dialog} select >> nth=${n}`);
  await page.locator(`${dialog} select`).nth(n).selectOption({ index: 1 });
};

export default {
  id: 'run-settings',
  order: 44,
  category: 'run',
  story: 'Set up one agent on a ticket',
  about: 'Where a ticket changes the code, then the Debug dialog of a stopped ticket: its role, model and effort.',
  scene: 'running',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'places',
      action: 'clicks the ticket at work and opens Changes',
      trigger: card(14),
      lands: '.ex-box',
      go: async ({ tap }) => {
        await tap(card(14));
        await tap(`${fold('changes')} > summary`);
      },
      settle: place,
      clip: true,
      caption: 'Changes lists the places of the ticket: each is a part and an area of the repo.',
      anchors: { places: `${fold('changes')} p.links` },
      notes: [
        { on: 'places', text: 'The part and the area that the ticket changes. A click opens it in the Codebase.' },
      ],
    },
    {
      id: 'to-code',
      action: 'clicks the first place of the ticket',
      trigger: place,
      go: ({ tap }) => tap(place),
      settle: '.cb-look',
      clip: true,
      caption: 'The Codebase opens on the area of the ticket.',
      anchors: { pick: '.kit-pick' },
      notes: [{ on: 'pick', text: 'The area the ticket changes. The menu goes to any other part.' }],
    },
    {
      id: 'stopped',
      action: 'goes back to the feature when #15 has stopped',
      go: async ({ open, scene }) => {
        await open(`feature/${FEATURE}`);
        await scene('stopped');
      },
      settle: `${card(15)}[data-look="stopped"]`,
      clip: true,
      caption: 'The run ended: #15 stopped, so the owner may run one agent on it.',
      anchors: { ticket: card(15) },
      notes: [{ on: 'ticket', text: 'Red: the runner stopped this ticket.' }],
    },
    {
      id: 'open',
      action: 'clicks the ticket that stopped and opens its More menu',
      trigger: card(15),
      lands: '.ex-box',
      go: async ({ tap }) => {
        await tap(card(15));
        await tap(`${boxOf(15)} summary[title="More"]`);
      },
      settle: debug,
      clip: true,
      caption: 'More has what the owner seldom needs.',
      anchors: { debug, menu: more },
      notes: [{ on: 'debug', text: 'Runs one agent on the ticket, with a prompt of the owner.' }],
    },
    {
      id: 'debug',
      action: 'presses Debug, then picks a role, a model and an effort',
      trigger: debug,
      go: async (hands) => {
        await hands.tap(debug);
        await hands.page.locator(dialog).waitFor();
        await pick(hands, 0);
        await pick(hands, 1);
        await pick(hands, 2);
        await hands.type(`${dialog} textarea`, 'Find why the theme is lost in a private window');
      },
      settle: dialog,
      clip: true,
      caption:
        'One agent: a role (coder, tester or merger), a model and an effort. The ladder keeps those of the ticket.',
      anchors: { fields: `${dialog} .fields`, prompt: `${dialog} textarea`, next: `${dialog} button[type="submit"]` },
      notes: [
        { on: 'fields', text: 'The role is one of coder, tester and merger. Ladder in a list means no choice.' },
        { on: 'next', text: 'Asks once more before the agent runs, because it costs money. Cancel runs none.' },
      ],
    },
    {
      id: 'cancel',
      action: 'presses Next, cancels the confirmation and closes the box',
      trigger: `${dialog} button:has-text("Cancel")`,
      go: async ({ page, tap, keys }) => {
        await tap(`${dialog} button[type="submit"]`);
        await page.locator(`${dialog} button:has-text("Run agent")`).waitFor();
        await tap(`${dialog} button:has-text("Cancel")`);
        await keys('Escape');
      },
      clip: true,
      caption: 'Cancel runs no agent. Esc closes the box.',
      anchors: { head: HEAD },
      notes: [{ on: 'head', text: 'The feature, with every ticket in view again.' }],
    },
  ],
};
