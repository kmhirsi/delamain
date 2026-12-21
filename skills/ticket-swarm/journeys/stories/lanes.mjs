import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const fold = `${lane} .mini.fold`;
const head = `${lane} .lane-head`;
const title = `${lane} .lane-title`;

export default {
  id: 'lanes',
  order: 45,
  category: 'run',
  story: 'Catch up a feature, and read a long lane',
  about:
    'The default branch moved ahead of a feature: the owner catches the feature up. A long lane folds its done tickets.',
  scene: 'behind',
  start: `feature/${FEATURE}`,
  steps: [
    {
      id: 'catch-up',
      place: { id: 'behind', name: 'A feature behind main', in: 'feature' },
      action: 'presses "3 behind main · Catch up" in the head of the feature',
      trigger: 'button:has-text("behind main")',
      go: ({ tap }) => tap('button:has-text("behind main")'),
      clip: true,
      caption:
        'The runner merges the default branch into the feature. The demo repo has no GitHub, so it stops with an error.',
      anchors: { head: '.feature-head', output: '#output' },
      notes: [{ on: 'head', text: 'The button says how far behind the feature is.' }],
    },
    {
      id: 'busy',
      place: { id: 'busy', name: 'A long lane', in: 'map' },
      action: 'opens the Map in a repo with a long feature',
      go: async ({ scene, open }) => {
        await scene('busy');
        await open('map');
      },
      settle: fold,
      clip: true,
      caption: 'Five tickets in a row are done. The lane folds them into one node, so the open tickets stay in view.',
      anchors: { fold, lane },
      notes: [
        { on: 'fold', text: 'The done tickets of the lane. A click opens the Feature view, with a card for each.' },
      ],
      on: {
        'web-mobile': {
          settle: head,
          caption: 'Five tickets in a row are done. The lane head counts them, so the open tickets stay in view.',
          anchors: { head, lane },
          notes: [
            {
              on: 'head',
              text: 'The lane head counts the done tickets. A tap opens the Feature view, with a card for each.',
            },
          ],
        },
      },
    },
    {
      id: 'fold',
      place: { id: 'busy', name: 'A long lane', in: 'map' },
      action: 'clicks the folded node',
      trigger: fold,
      go: ({ tap }) => tap(fold),
      clip: true,
      caption: 'The folded node opens the Feature view, where each done ticket has its card.',
      anchors: { head: '.feature-head' },
      notes: [],
      on: {
        'web-mobile': {
          action: 'taps the title of the lane',
          place: { id: 'feature', name: 'Feature', kind: 'view' },
          trigger: title,
          go: ({ tap }) => tap(title),
          caption: 'The lane title opens the Feature view, where each done ticket has its card.',
        },
      },
    },
    {
      id: 'stopped-lead',
      place: { id: 'stopped-feature', name: 'A stopped ticket, on the Feature view', in: 'feature' },
      action: 'comes back later, when a ticket of the feature has stopped',
      go: async ({ scene, open }) => {
        await scene('stopped');
        await open(`feature/${FEATURE}`);
      },
      settle: '#lead:has-text("stopped")',
      clip: true,
      caption: 'The status bar is red on every view while a ticket stands stopped.',
      anchors: { lead: '#lead' },
      notes: [{ on: 'lead', text: 'A click goes to the Inbox, where the stop waits for the owner.' }],
    },
    {
      id: 'lead',
      place: { id: 'stopped-feature', name: 'A stopped ticket, on the Feature view', in: 'feature' },
      action: 'presses the red segment of the status bar',
      trigger: '#lead',
      go: ({ tap }) => tap('#lead'),
      clip: true,
      caption: 'The Inbox opens on the stop.',
      anchors: {},
      notes: [],
    },
  ],
};
