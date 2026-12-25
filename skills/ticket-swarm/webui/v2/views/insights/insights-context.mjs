const NAMES = {
  spend: 'Spend',
  landed: 'Tickets landed',
  firstPass: 'First-pass rate',
  roundsToPass: 'Rounds to pass',
  costPerLanded: 'Cost per landed ticket',
  wasted: 'Wasted spend',
};

const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const percent = (n) => `${Math.round(100 * n)}%`;

const SHOW = {
  spend: money,
  costPerLanded: money,
  wasted: money,
  firstPass: percent,
  roundsToPass: (n) => Number(n).toFixed(1),
};

const TABS = {
  overview: 'the overview',
  spend: 'the spend',
  rounds: 'the rounds',
  agents: 'the agents',
  features: 'the features',
  lessons: 'the lessons of the retro',
};

export function insightsContext({ range, scope, data, error, tab = 'overview', split = 'provider' }) {
  const tiles = data?.tiles ?? [];
  const head = `${range} for ${scope === 'all' ? 'all repos' : 'this repo'}`;
  const parts = data?.split;
  return {
    title: 'Insights',
    items: [
      {
        id: 'range',
        icon: 'clock',
        label: 'The time range and scope',
        detail: head,
        lines: [`The owner looks at ${TABS[tab] ?? tab}, for ${head}.`, `The spend per day is split by ${split}.`],
      },
      {
        id: 'tiles',
        icon: 'gauge',
        label: 'The numbers on top',
        detail: tiles.length > 0 ? `${tiles.length} numbers` : 'Not read',
        lines: error
          ? [`The numbers could not be read: ${error}`]
          : tiles.map((t) => `${NAMES[t.id] ?? t.id}: ${(SHOW[t.id] ?? String)(t.value)}.`),
      },
      {
        id: 'split',
        icon: 'provider',
        label: 'Swarm and Web UI spend',
        detail: parts ? `${money(parts.swarm)} swarms` : 'Not read',
        lines: parts
          ? [
              `Swarms cost ${money(parts.swarm)} and the Web UI ${money(parts.webui)}.`,
              `Failed rounds took ${percent(parts.wastedShare)} of the swarm spend.`,
            ]
          : [],
      },
    ],
  };
}
