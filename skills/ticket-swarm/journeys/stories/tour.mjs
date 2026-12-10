// A tour of the views, on the demo repo while its feature runs (`../demo.mjs`, scene `review`): where each view
// is, and what the owner reads there. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const view = (name) => `nav.activity a[href="#${name}"]`;

export default {
  id: 'tour',
  story: 'A tour of the views',
  about: 'The main views of the app from the Map, on a repo with one feature in progress.',
  scene: 'review',
  start: 'map',
  steps: [
    {
      id: 'map',
      action: 'The owner opens the app',
      caption: 'The Map: every feature of the repo as a lane on the trunk of main.',
      anchors: { lane, filters: '.map-head .seg', nav: 'nav.activity', status: 'footer' },
      notes: [
        { on: 'lane', text: 'A feature, its tickets, and where the run is.' },
        { on: 'filters', text: 'Only the live features, those that wait for the owner, the planned or the shipped.' },
        { on: 'nav', text: 'The other views. Each is one key away: g then a letter.' },
        { on: 'status', text: 'The Provider, the runs and what today cost.' },
      ],
    },
    {
      id: 'feature',
      action: 'clicks the name of the feature',
      trigger: `${lane} a[href^="#feature"]`,
      go: ({ tap }) => tap(`${lane} a[href^="#feature"]`),
      settle: '.node[data-n="13"]',
      clip: true,
      caption: 'The Feature view: the tickets as a graph, in the order they can run.',
      anchors: { graph: '.node[data-n="14"]', head: '.feature-head', back: '.feature-head a[href="#map"]' },
      notes: [
        { on: 'graph', text: 'A ticket: its step, its model, its round and its cost. A click opens the inspector.' },
        { on: 'head', text: 'Pause the run, or talk to the orchestrator.' },
        { on: 'back', text: 'Back to the Map.' },
      ],
    },
    {
      id: 'palette',
      action: 'presses Ctrl K',
      trigger: '#command',
      lands: 'dialog[open]',
      go: ({ tap }) => tap('#command'),
      settle: 'dialog[open]',
      clip: true,
      caption: 'The command palette: any ticket, any view, any command.',
      anchors: { palette: 'dialog[open]' },
      notes: [{ on: 'palette', text: 'Type a ticket number or the name of a command.' }],
    },
    {
      id: 'agents',
      action: 'goes to Agents',
      trigger: view('agents'),
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap(view('agents'));
      },
      settle: '.pipe-editor',
      clip: true,
      caption: 'Agents: the pipeline of a round, and who works in each stage.',
      anchors: { ladder: '.ladder-card', pipeline: '.pipe-editor' },
      notes: [
        {
          on: 'ladder',
          text: 'The ladder: a ticket starts at its planned model, and climbs one step when a round fails.',
        },
        { on: 'pipeline', text: 'The stages of a round. Each can be changed, and a stage can be added.' },
      ],
    },
    {
      id: 'health',
      action: 'goes to Health',
      trigger: view('health'),
      go: ({ tap }) => tap(view('health')),
      settle: 'text=What must be green',
      clip: true,
      caption: 'Health: is the repo ready for agents? A score, and the checks behind it.',
      anchors: { view: 'main', badge: view('health') },
      notes: [
        { on: 'view', text: 'Each check, with what it found. A blocking check stops new runs.' },
        { on: 'badge', text: 'The score shows on every view.' },
      ],
    },
  ],
};
