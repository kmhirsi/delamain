// A place of a ticket at work links to the Codebase. Then #15 stops (scene `stopped`) and the owner opens its Debug
// dialog: the role, the model and the effort of one agent. Last, the small cards of the zoomed graph. Nothing is sent:
// the dialog is cancelled. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const node = (n) => `.feature :is(.node, .mini)[data-n="${n}"]`;
const insp = '#inspector';
const dialog = 'dialog.ask[open]';
/** Taps a list of the Debug dialog, and picks its second value. */
const pick = async ({ page, tap }, n) => {
  await tap(`${dialog} select >> nth=${n}`);
  await page.locator(`${dialog} select`).nth(n).selectOption({ index: 1 });
};

export default {
  id: 'run-settings',
  order: 44,
  category: 'run',
  story: 'Set up one agent on a ticket',
  about: 'The Debug dialog of a stopped ticket: its role, its model and its effort. Then the cards of the graph.',
  scene: 'running',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'places',
      action: 'clicks the ticket at work',
      trigger: node(14),
      lands: insp,
      go: ({ tap }) => tap(node(14)),
      settle: `${insp} .insp-places a`,
      clip: true,
      caption: 'The inspector lists the places of the ticket: each is a part and an area of the repo.',
      anchors: { places: `${insp} .insp-places` },
      notes: [
        {
          on: 'places',
          text: 'The part and the area that the ticket changes. A click opens that area in the Codebase.',
        },
      ],
    },
    {
      id: 'to-code',
      action: 'clicks the first place of the ticket',
      trigger: `${insp} .insp-places a`,
      go: ({ tap }) => tap(`${insp} .insp-places a`),
      settle: '.cb-crumbs',
      clip: true,
      caption: 'The link leaves the Feature view: the Codebase opens on the area of the ticket.',
      anchors: { crumbs: '.cb-crumbs' },
      notes: [{ on: 'crumbs', text: 'The repo, the part and the area, each a link back up.' }],
    },
    {
      id: 'stopped',
      action: 'goes back to the feature when #15 has stopped',
      go: async ({ open, scene }) => {
        await open(`feature/${FEATURE}`);
        await scene('stopped');
      },
      settle: `${node(15)}[data-state="stopped"]`,
      clip: true,
      caption: 'The run ended: #15 stopped, so the owner may run one agent on it.',
      anchors: { ticket: node(15), graph: '.graph' },
      notes: [{ on: 'ticket', text: 'Red: the runner stopped this ticket.' }],
    },
    {
      id: 'open',
      action: 'clicks the ticket that stopped',
      trigger: node(15),
      lands: insp,
      go: ({ tap }) => tap(node(15)),
      settle: `${insp} .ticket[data-n="15"] [data-act="Debug…"]`,
      clip: true,
      caption: 'The inspector of #15 has Debug among its actions.',
      anchors: { debug: `${insp} [data-act="Debug…"]`, actions: `${insp} .insp-actions` },
      notes: [{ on: 'debug', text: 'Runs one agent on the ticket, with a prompt of the owner.' }],
    },
    {
      id: 'debug',
      action: 'presses Debug, then picks a role, a model and an effort',
      trigger: `${insp} [data-act="Debug…"]`,
      go: async (hands) => {
        // The first press only opens the dialog; the lists are pressed once it is open.
        await hands.tap(`${insp} [data-act="Debug…"]`);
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
      action: 'presses Next, cancels the confirmation and closes the inspector',
      trigger: `${dialog} button:has-text("Cancel")`,
      go: async ({ page, tap, keys }) => {
        await tap(`${dialog} button[type="submit"]`);
        await page.locator(`${dialog} button:has-text("Run agent")`).waitFor();
        await tap(`${dialog} button:has-text("Cancel")`);
        await keys('Escape');
      },
      clip: true,
      caption: 'Cancel runs no agent. Esc closes the inspector, and the graph is whole again.',
      anchors: { graph: '.graph' },
      notes: [{ on: 'graph', text: 'The cards of the graph are the tickets of the feature.' }],
    },
    {
      id: 'cards',
      place: { id: 'zoom', name: 'Zoomed graph', in: 'feature' },
      action: 'zooms out with Ctrl and the wheel, and taps the small cards',
      go: async ({ page, tap, keys }) => {
        await page.mouse.move(640, 420);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, 400);
        await page.keyboard.up('Control');
        await page.locator('.canvas .mini').first().waitFor();
        await tap('.canvas .mini[data-n="14"]');
        await keys('Escape');
        await tap('.canvas .mini[data-n="13"]');
        await keys('Escape');
      },
      clip: true,
      caption: 'Below 70% each ticket is a small card; a tap on it opens the same inspector.',
      anchors: { mini: '.canvas .mini[data-n="13"]' },
      notes: [
        { on: 'mini', text: 'The number, the title and the state of the ticket. The key 0 fits the graph again.' },
      ],
    },
  ],
};
