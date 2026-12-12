// A tour of the eight views, on the demo repo while its feature runs (`../demo.mjs`, scene `tour`): where each
// view is, how the owner gets there, and what they read. The shape of a step is in `idea-to-merge.mjs`.
import { FEATURE } from '../demo.mjs';

const lane = `.lane[data-n="${FEATURE}"]`;
const view = (name) => `nav.activity a[href="#${name}"]`;

export default {
  id: 'tour',
  order: 1,
  category: 'around',
  story: 'A tour of the views',
  about: 'The eight views of the app and the way to each, on a repo with one feature in progress.',
  scene: 'tour',
  start: 'map',
  steps: [
    {
      id: 'map',
      action: 'The owner opens the app',
      caption: 'The Map: every feature of the repo as a lane on the trunk of main.',
      anchors: {
        lane,
        filters: '.map-head .seg',
        legend: '.map-head .legend',
        nav: 'nav.activity',
        bell: '#inbox-bell',
        refresh: '#refresh',
        status: 'footer',
        shipped: '.shipped-line',
      },
      notes: [
        { on: 'lane', text: 'A feature, its tickets, and the agents at work in its slots.' },
        { on: 'filters', text: 'Only the live features, those that wait for the owner, the planned or the shipped.' },
        { on: 'legend', text: 'The colour of each ticket state.' },
        { on: 'nav', text: 'Map, Agents, Insights, Codebase and Health. Each is one key away: g then a letter.' },
        { on: 'bell', text: 'The Inbox: what waits for the owner.' },
        { on: 'refresh', text: 'Reads GitHub and git again, with the time of the last read.' },
        { on: 'status', text: 'What needs the owner, the Provider, the runs, the agents and what today cost.' },
        { on: 'shipped', text: 'A feature that is merged, with its tickets, rounds and cost.' },
      ],
    },
    {
      id: 'feature',
      action: 'clicks the name of the feature',
      trigger: `${lane} a.lane-title`,
      go: ({ tap }) => tap(`${lane} a.lane-title`),
      settle: '.feature :is(.node, .mini)[data-n="13"]',
      clip: true,
      caption: 'The Feature view: the tickets as a graph, in the order they can run.',
      anchors: {
        graph: '.feature :is(.node, .mini)[data-n="14"]',
        land: '.land',
        head: '.feature-head',
        back: '.feature-head a[href="#map"]',
        hive: '.hive',
      },
      notes: [
        { on: 'graph', text: 'A ticket: its step, its model, its round and its cost. A click opens the inspector.' },
        { on: 'land', text: 'The pull request to main opens when every ticket is done.' },
        { on: 'head', text: 'Pause the run, or talk to the orchestrator.' },
        { on: 'hive', text: 'The hive bar: the slots of the run and the agent in each.' },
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
      caption: 'The command box: any ticket, any view, any command.',
      anchors: { palette: 'dialog[open]', pause: '[data-id^="pause:"]', views: '[data-id="view:insights"]' },
      notes: [
        { on: 'palette', text: 'Type a ticket number, a title, or the name of a command.' },
        { on: 'pause', text: 'A command of the run: pause, resume, retry or delegate, when it is due.' },
        { on: 'views', text: 'Every view by name.' },
      ],
    },
    {
      id: 'plan',
      action: 'presses New feature',
      trigger: 'header a.primary[href="#plan"]',
      go: async ({ page, tap }) => {
        await page.keyboard.press('Escape');
        await tap('header a.primary[href="#plan"]');
      },
      settle: '#plan-idea',
      clip: true,
      caption: 'Plan: an idea becomes a feature here, or one ticket alone.',
      anchors: { idea: '#plan-idea', quick: '#quick-title', saved: 'a[href^="#plan/"]' },
      notes: [
        { on: 'idea', text: 'A plan session starts from one sentence.' },
        { on: 'quick', text: 'A quick ticket: one ticket with no session.' },
        { on: 'saved', text: 'The sessions of the repo, with their answers and cost.' },
      ],
    },
    {
      id: 'inbox',
      action: 'clicks "1 needs you"',
      trigger: '#lead',
      go: ({ tap }) => tap('#lead'),
      settle: '[data-answer="A"]',
      clip: true,
      caption: 'Inbox: what an agent asks, with its answers.',
      anchors: { row: '.inbox-row', answers: '[data-answer="A"]', where: 'main .node' },
      notes: [
        { on: 'row', text: 'One item per question or permission, with the time left before its default.' },
        { on: 'answers', text: 'An answer is one click, or the letter on its button.' },
        { on: 'where', text: 'The ticket the question comes from.' },
      ],
    },
    {
      id: 'agents',
      action: 'goes to Agents',
      trigger: view('agents'),
      go: ({ tap }) => tap(view('agents')),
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
      id: 'insights',
      action: 'goes to Insights',
      trigger: view('insights'),
      go: ({ tap }) => tap(view('insights')),
      settle: '.table-toggle',
      clip: true,
      caption: 'Insights: what the runs cost, and how often a round passes.',
      anchors: { tiles: 'h2:has-text("First-pass rate")', spend: 'h2:has-text("Spend per day")' },
      notes: [
        { on: 'tiles', text: 'The numbers of the range: spend, tickets landed, first-pass rate.' },
        { on: 'spend', text: 'The spend of each day, by Provider or by model.' },
      ],
    },
    {
      id: 'codebase',
      action: 'goes to Codebase',
      trigger: view('codebase'),
      go: ({ tap }) => tap(view('codebase')),
      settle: '.cb-finding',
      // A phone shows the map and the lenses, and no list of findings.
      on: { 'web-mobile': { settle: 'button[data-lens="stories"]' } },
      rest: 2500,
      clip: true,
      caption: 'Codebase: the repo as its parts, from the user inward, with what to look at.',
      anchors: { lenses: 'button[data-lens="stories"]', findings: '.cb-finding', zoom: 'button[aria-label="Fit"]' },
      notes: [
        { on: 'lenses', text: 'Four ways to read the repo: structure, stories, code quality and security.' },
        { on: 'findings', text: 'What to look at, the most important first. A click flies to it.' },
        { on: 'zoom', text: 'Zoom, fit, and how much of each part shows.' },
      ],
    },
    {
      id: 'health',
      action: 'goes to Health',
      trigger: view('health'),
      go: ({ tap }) => tap(view('health')),
      settle: 'text=Standards on main',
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
