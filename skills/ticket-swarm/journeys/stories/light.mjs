// The views of the app in the light theme, on the demo repo while its feature runs (`../demo.mjs`, scene `tour`):
// the app follows the theme of the system, or the one stored in `webui.theme`. The shape of a step is in
// `idea-to-merge.mjs`; the theme of a story is in `../capture.mjs` (`contextOf`).
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const view = (name) => `nav.activity a[href="#${name}"]`;

export default {
  id: 'light',
  order: 20,
  category: 'around',
  story: 'The views in the light theme',
  about:
    'The same app with a light system theme: the Map, a feature, the Inbox, Plan, Insights, Agents, Codebase and Health.',
  scene: 'tour',
  start: 'map',
  theme: 'light',
  steps: [
    {
      id: 'map',
      action: 'The owner opens the app on a light system theme',
      caption: 'The Map in the light theme: the colours of the states keep their meaning.',
      anchors: { lane, legend: '.map-head .legend', nav: 'nav.activity' },
      notes: [
        { on: 'lane', text: 'A feature, its tickets, and the agents at work.' },
        { on: 'legend', text: 'Each state has its light colour.' },
        { on: 'nav', text: 'The views, as on the dark theme.' },
      ],
    },
    {
      id: 'feature',
      action: 'clicks the name of the feature',
      trigger: `${lane} a.lane-title`,
      go: ({ tap }) => tap(`${lane} a.lane-title`),
      settle: '.node[data-n="13"]',
      clip: true,
      caption: 'The Feature view: the graph of the tickets.',
      anchors: { graph: '.node[data-n="14"]', hive: '.hive' },
      notes: [
        { on: 'graph', text: 'A ticket at work, with its model and its round.' },
        { on: 'hive', text: 'The slots of the run.' },
      ],
    },
    {
      id: 'inbox',
      action: 'clicks "1 needs you"',
      trigger: '#lead',
      go: ({ tap }) => tap('#lead'),
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'Inbox: a question of an agent, with its answers.',
      anchors: { row: '.inbox-row', answers: '[data-answer="A"]' },
      notes: [
        { on: 'row', text: 'The item, with the time left before its default.' },
        { on: 'answers', text: 'The answers.' },
      ],
    },
    {
      id: 'plan',
      action: 'presses New feature',
      trigger: 'header a.primary[href="#plan"]',
      go: ({ tap }) => tap('header a.primary[href="#plan"]'),
      settle: '#plan-idea',
      clip: true,
      caption: 'Plan: an idea becomes a feature.',
      anchors: { idea: '#plan-idea' },
      notes: [{ on: 'idea', text: 'A plan session starts from one sentence.' }],
    },
    {
      id: 'insights',
      action: 'goes to Insights',
      trigger: view('insights'),
      go: ({ tap }) => tap(view('insights')),
      settle: '.table-toggle',
      clip: true,
      caption: 'Insights: the charts in the light theme.',
      anchors: { spend: 'h2:has-text("Spend per day")' },
      notes: [{ on: 'spend', text: 'The spend of each day, by Provider or by model.' }],
    },
    {
      id: 'agents',
      action: 'goes to Agents',
      trigger: view('agents'),
      go: ({ tap }) => tap(view('agents')),
      settle: '.pipe-editor',
      clip: true,
      caption: 'Agents: the ladder and the pipeline of a round.',
      anchors: { ladder: '.ladder-card', pipeline: '.pipe-editor' },
      notes: [
        { on: 'ladder', text: 'The ladder of the models.' },
        { on: 'pipeline', text: 'The stages of a round.' },
      ],
    },
    {
      id: 'codebase',
      action: 'goes to Codebase',
      trigger: view('codebase'),
      go: ({ tap }) => tap(view('codebase')),
      settle: '.cb-finding',
      rest: 2500,
      clip: true,
      caption: 'Codebase: the map of the repo, drawn for the light theme.',
      anchors: { findings: '.cb-finding' },
      notes: [{ on: 'findings', text: 'What to look at, the most important first.' }],
    },
    {
      id: 'health',
      action: 'goes to Health',
      trigger: view('health'),
      go: ({ tap }) => tap(view('health')),
      settle: 'text=Standards on main',
      clip: true,
      caption: 'Health: the score and the checks behind it.',
      anchors: { view: 'main', badge: view('health') },
      notes: [
        { on: 'view', text: 'Each check, with what it found.' },
        { on: 'badge', text: 'The score on every view.' },
      ],
    },
  ],
};
