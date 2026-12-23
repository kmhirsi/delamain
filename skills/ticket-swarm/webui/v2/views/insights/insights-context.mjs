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

const compact = (n) => new Intl.NumberFormat('en', { notation: 'compact' }).format(n ?? 0);

export function insightsContext({ range, scope, data, error, tables }) {
  const tiles = data?.tiles ?? [];
  const providers = data?.providers ?? [];
  const head = `${range} for ${scope === 'all' ? 'all repos' : 'this repo'}`;
  return {
    title: 'Insights',
    items: [
      {
        id: 'range',
        icon: 'clock',
        label: 'The time range and scope',
        detail: head,
        lines: [`The owner looks at the numbers of ${head}.`, tables ? 'The charts show as tables.' : null].filter(
          Boolean,
        ),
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
        id: 'providers',
        icon: 'provider',
        label: 'Spend by provider',
        detail: providers.length > 0 ? `${providers.length} providers` : 'None',
        lines: providers.map((p) => `Provider ${p.provider}: ${money(p.costUsd)}, ${compact(p.tokens)} tokens.`),
      },
    ],
  };
}
