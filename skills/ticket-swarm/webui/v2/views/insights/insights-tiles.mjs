// The six tiles of the Insights view (SPEC section 5.7): a number, with the change to the span before where it
// helps, and their table view.
import { h } from '../../shell/dom.mjs';
import { card, money, percent, table } from './viz.mjs';

/** `better` is the direction of a good change: 1 up, -1 down. A tile with none shows no change. */
const TILES = {
  spend: { name: 'Spend', show: money, better: -1, tip: 'The cost of all agent runs in the range.' },
  landed: { name: 'Tickets landed', show: String, tip: 'The tickets that passed review in the range.' },
  firstPass: {
    name: 'First-pass rate',
    show: percent,
    better: 1,
    tip: 'The share of landed tickets that passed in round 1.',
  },
  roundsToPass: {
    name: 'Rounds to pass',
    show: (n) => n.toFixed(1),
    better: -1,
    tip: 'The mean number of rounds of a landed ticket.',
  },
  costPerLanded: {
    name: 'Cost per landed ticket',
    show: money,
    better: -1,
    tip: 'The spend of the range divided by the landed tickets.',
  },
  wasted: { name: 'Wasted spend', show: money, tip: 'The cost of the agent runs in failed rounds.' },
};

/** The size of a change: the spend in percent of the span before, a rate in points, the rest in its own unit. */
function sizeOf(id, delta, before) {
  if (id === 'spend') {
    return percent(delta / before);
  }
  return id === 'firstPass' ? `${Math.round(100 * delta)} points` : TILES[id].show(delta);
}

/** The difference to the span before, as a word with a sign. Null when there is nothing to compare. */
function changeOf(id, value, before) {
  const { better } = TILES[id];
  // A zero before means that the span before had no data. A rate or a mean of zero now means the same: only the
  // spend can fall to zero.
  if (better === undefined || !before || (!value && id !== 'spend') || value === before) {
    return null;
  }
  const delta = value - before;
  const sign = delta > 0 ? '+' : '−';
  const text = `${sign}${sizeOf(id, Math.abs(delta), before)}`;
  return { text, tone: Math.sign(delta) === better ? 'good' : 'bad' };
}

function notes(values, span) {
  const share = values.spend > 0 ? values.wasted / values.spend : 0;
  return {
    spend: span,
    landed: `in ${span}`,
    firstPass: 'passed in round 1',
    roundsToPass: 'mean per ticket',
    costPerLanded: 'spend per ticket',
    wasted: `${percent(share)} of the spend`,
  };
}

function listOf({ tiles, previous }, span) {
  const values = Object.fromEntries(tiles.map((t) => [t.id, t.value]));
  const before = Object.fromEntries((previous ?? []).map((t) => [t.id, t.value]));
  const words = notes(values, span);
  return tiles.map(({ id, value }) => {
    const change = changeOf(id, value, before[id]);
    return { id, name: TILES[id].name, shown: TILES[id].show(value), note: words[id], change };
  });
}

function tile({ id, name, shown, note, change }, span) {
  const versus = change ? ` ${change.text} against the ${span} before.` : '';
  const tip = `${TILES[id].tip}${versus}`;
  const word = change ? h('span', { class: change.tone }, ` · ${change.text}`) : null;
  return h(
    'div',
    {
      class: 'tile',
      'data-tile': id,
      'data-tip': tip,
      tabindex: '0',
      role: 'group',
      'aria-label': `${name} ${shown}. ${tip}`,
    },
    h('h2', {}, name),
    h('strong', {}, shown),
    h('p', {}, note, word),
  );
}

/** The tiles of the numbers `data` for a span in words, or their table when `tables` is true. */
export function tileBlock(data, span, tables) {
  const list = listOf(data, span);
  if (tables) {
    const rows = list.map((t) => [t.name, t.shown, t.change ? `${t.change.text} against the ${span} before` : '']);
    return card({ id: 'tiles', title: 'Numbers' }, [table(['Number', 'Value', 'Change'], rows)]);
  }
  return h('div', { class: 'tiles' }, ...list.map((t) => tile(t, span)));
}
