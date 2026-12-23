import { STATES, ticketState } from './lanes.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LISTED = 10;

function laneLine(feature, info) {
  const states = new Map();
  for (const ticket of feature.tickets ?? []) {
    const word = STATES[ticketState(ticket, feature.tickets)].word;
    states.set(word, (states.get(word) ?? 0) + 1);
  }
  const spread = [...states].map(([word, n]) => `${n} ${word}`).join(', ');
  const needs = info.needs > 0 ? `, ${info.needs} need you` : '';
  return `Feature #${feature.n} ${feature.title ?? ''}: ${info.chip.text}, ${feature.done} of ${feature.total} tickets done${spread ? ` (${spread})` : ''}${needs}.`;
}

export function mapContext({ lanes, filterName, shipped, loose, blocker }) {
  const listed = lanes.slice(0, LISTED).map(([feature, info]) => laneLine(feature, info));
  const needing = lanes.filter(([, info]) => info.needs > 0);
  const failing = lanes.filter(([, info]) => info.kind === 'died');
  return {
    title: 'Execution',
    items: [
      {
        id: 'features',
        icon: 'structure',
        label: 'The features on the map',
        detail: plural(lanes.length, 'feature', 'features'),
        lines:
          lanes.length === 0
            ? ['The map has no feature yet.']
            : [...listed, lanes.length > LISTED ? `${lanes.length - LISTED} more features.` : null].filter(Boolean),
      },
      {
        id: 'waits',
        icon: 'need',
        label: 'What waits for you or failed',
        detail: `${needing.length} waiting, ${failing.length} crashed`,
        lines: [
          ...needing.map(
            ([feature, info]) => `Feature #${feature.n} waits for you on ${plural(info.needs, 'thing', 'things')}.`,
          ),
          ...failing.map(([feature]) => `The runner of feature #${feature.n} crashed.`),
          blocker ? `A blocking check fails, so Delegate is off: ${blocker.title}.` : null,
        ].filter(Boolean),
      },
      {
        id: 'filter',
        icon: 'search',
        label: 'The filter and the rest',
        detail: filterName,
        lines: [
          `The map shows the filter ${filterName}.`,
          shipped > 0 ? `${plural(shipped, 'feature', 'features')} shipped.` : null,
          loose > 0 ? `Loose tickets with no parent feature: ${loose}.` : null,
        ].filter(Boolean),
      },
    ],
  };
}
