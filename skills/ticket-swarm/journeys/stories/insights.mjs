// The story `Read what the runs cost and learn from them` of docs/STORIES.md, on the demo repo with one shipped
// feature and one that runs (`../demo.mjs`, scene `tour`). The retro is shown and not run: it starts an agent.
// The shape of a step is in `idea-to-merge.mjs`.
const title = (text) => `main h2:has-text("${text}")`;
const range = (name) => `a[href="#insights?range=${name}&scope=repo"]`;

export default {
  id: 'insights',
  order: 7,
  category: 'read',
  story: 'Read what the runs cost',
  about: 'The spend and the results of the runs: the tiles, the charts, the table view and the retro.',
  scene: 'tour',
  start: 'insights',
  steps: [
    {
      id: 'tiles',
      action: 'The owner opens Insights',
      caption: 'The numbers of the last seven days, for this repo.',
      anchors: {
        range: range('30d'),
        scope: 'a[href="#insights?range=7d&scope=all"]',
        usage: title('Plan usage'),
        spend: title('Spend'),
        first: title('First-pass rate'),
        rounds: title('Rounds to PASS'),
        cost: title('Cost per landed ticket'),
        wasted: title('Wasted spend'),
      },
      notes: [
        { on: 'range', text: 'The range: a day, a week, a month, or all.' },
        { on: 'scope', text: 'This repo, or every repo of the machine.' },
        { on: 'usage', text: 'How much of the plan of each Provider is used.' },
        { on: 'spend', text: 'What the agents cost in the range.' },
        { on: 'first', text: 'The share of the tickets that passed in round 1.' },
        { on: 'rounds', text: 'The mean number of rounds a ticket needs.' },
        { on: 'cost', text: 'The spend per ticket that landed.' },
        { on: 'wasted', text: 'The spend of the rounds that failed.' },
      ],
    },
    {
      id: 'stack',
      place: { id: 'stack', name: 'Cost by model', in: 'insights' },
      action: 'presses Stack by model',
      trigger: '.stack-toggle',
      go: ({ tap }) => tap('.stack-toggle'),
      clip: true,
      caption: 'The spend per day, split by model.',
      anchors: { chart: title('Spend per day'), toggle: '.stack-toggle', passed: title('Round that passed') },
      notes: [
        { on: 'chart', text: 'One bar per day of the range.' },
        { on: 'toggle', text: 'By Provider, or by model.' },
        { on: 'passed', text: 'In which round the tickets passed. Most pass in round 1.' },
      ],
    },
    {
      id: 'month',
      action: 'picks 30 d',
      trigger: range('30d'),
      go: ({ tap }) => tap(range('30d')),
      settle: '.table-toggle',
      clip: true,
      caption: 'The same numbers over thirty days.',
      anchors: { range: range('30d') },
      notes: [{ on: 'range', text: 'The range is in the address: a link to this view keeps it.' }],
    },
    {
      id: 'why',
      place: { id: 'why', name: 'Why it cost', in: 'insights' },
      action: 'scrolls down',
      go: ({ show }) => show(title('Code search vs grep')),
      clip: true,
      caption: 'Why rounds fail, and whether the planned model was the right one.',
      anchors: {
        fail: title('Why rounds fail'),
        model: title('Planned model'),
        tokens: title('Tokens per agent run'),
        search: title('Code search vs grep'),
      },
      notes: [
        { on: 'fail', text: 'The stage that sent each failed round back: a gate, or the review.' },
        { on: 'model', text: 'The model a ticket was planned on, against the one that passed it.' },
        { on: 'tokens', text: 'How many tokens a run of each role reads.' },
        { on: 'search', text: 'How often the agents search the code by meaning, and how often by text.' },
      ],
    },
    {
      id: 'retro',
      place: { id: 'retro', name: 'Retro', in: 'insights' },
      action: 'scrolls to the Retro',
      go: ({ show }) => show('main button:has-text("Run retro")'),
      clip: true,
      caption: 'The Retro: an agent reads the rounds and comes back with lessons.',
      anchors: { card: title('Retro'), run: 'main button:has-text("Run retro")' },
      notes: [
        { on: 'card', text: 'Each lesson can be applied: it becomes a rule in the docs of the repo.' },
        { on: 'run', text: 'Starts the agent. It costs a little, and reads the rounds of the range.' },
      ],
    },
    {
      id: 'table',
      place: { id: 'table', name: 'Table view', in: 'insights' },
      action: 'presses Table view',
      trigger: '.table-toggle',
      go: async ({ show, tap }) => {
        await show('.table-toggle');
        await tap('.table-toggle');
      },
      clip: true,
      caption: 'Every chart as a table: the same numbers, to read or to copy.',
      anchors: { toggle: '.table-toggle', table: 'main table' },
      notes: [
        { on: 'toggle', text: 'Back to the charts.' },
        { on: 'table', text: 'One table per chart.' },
      ],
    },
  ],
};
