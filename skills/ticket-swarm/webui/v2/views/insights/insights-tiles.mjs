import { h } from '../../shell/dom.mjs';
import { mark, usd } from './insights-marks.mjs';
import { percent } from './viz.mjs';

const TILES = {
  spend: {
    name: 'Spend',
    show: usd,
    better: -1,
    tone: 'amber',
    icon: 'spend',
    to: 'spend',
    go: 'By agent',
    tip: 'The cost of all agent runs in the range.',
  },
  landed: {
    name: 'Tickets landed',
    show: String,
    tone: 'green',
    icon: 'features',
    to: 'features',
    go: 'By feature',
    tip: 'The tickets that passed review in the range.',
  },
  firstPass: {
    name: 'First-pass rate',
    show: percent,
    better: 1,
    tone: 'blue',
    icon: 'gate',
    to: 'rounds',
    go: 'Rounds',
    tip: 'The share of landed tickets that passed in round 1.',
  },
  roundsToPass: {
    name: 'Rounds to pass',
    show: (n) => n.toFixed(1),
    better: -1,
    tone: 'blue',
    icon: 'rounds',
    to: 'rounds',
    go: 'Rounds',
    tip: 'The mean number of rounds of a landed ticket.',
  },
  costPerLanded: {
    name: 'Cost per landed ticket',
    show: usd,
    better: -1,
    tone: 'amber',
    icon: 'tag',
    to: 'features',
    go: 'Costliest tickets',
    tip: 'The spend of the range divided by the landed tickets.',
  },
  wasted: {
    name: 'Wasted spend',
    show: usd,
    tone: 'red',
    icon: 'warn',
    to: 'rounds',
    go: 'Failed rounds',
    tip: 'The cost of the agent runs in failed rounds.',
  },
};

function sizeOf(id, delta, before) {
  if (id === 'spend') {
    return percent(delta / before);
  }
  return id === 'firstPass' ? `${Math.round(100 * delta)} points` : TILES[id].show(delta);
}

export function changeOf(id, value, before) {
  const { better } = TILES[id];
  if (better === undefined || !before || (!value && id !== 'spend') || value === before) {
    return null;
  }
  const delta = value - before;
  const sign = delta > 0 ? '+' : '−';
  return { text: `${sign}${sizeOf(id, Math.abs(delta), before)}`, tone: Math.sign(delta) === better ? 'good' : 'bad' };
}

function notesOf(data) {
  const { split = {}, landedFeatures = 0 } = data;
  return {
    spend: `${usd(split.swarm ?? 0)} swarms · ${usd(split.webui ?? 0)} Web UI`,
    landed: `in ${landedFeatures} features`,
    firstPass: 'passed in round 1',
    roundsToPass: 'mean per ticket',
    costPerLanded: 'spend per ticket',
    wasted: h('span', { class: 'bad' }, `${percent(split.wastedShare ?? 0)} of the swarm spend`),
  };
}

export function tile({ id, name, shown, note, tone, icon, href, go, tip }) {
  const head = h('h2', {}, icon ? h('span', { class: 'ti', 'aria-hidden': 'true' }, mark(icon)) : null, name);
  const props = { class: 'stat tile', 'data-tile': id ?? null, 'data-tone': tone ?? null, 'data-tip': tip ?? null };
  const kids = [head, h('strong', {}, shown), h('p', {}, note), go ? h('span', { class: 'go' }, `${go} →`) : null];
  return href ? h('a', { ...props, href }, ...kids) : h('div', props, ...kids);
}

export const tileRow = (tiles) =>
  h('div', { class: 'tiles', 'data-count': String(tiles.length) }, ...tiles.map((t) => tile(t)));

export function overviewTiles(data, { span, hrefOf }) {
  const before = Object.fromEntries((data.previous ?? []).map((t) => [t.id, t.value]));
  const notes = notesOf(data);
  const list = data.tiles.map(({ id, value }) => {
    const { name, show, tone, icon, to, go, tip } = TILES[id];
    const change = changeOf(id, value, before[id]);
    const versus = change ? ` ${change.text} against the ${span} before.` : '';
    return { id, name, shown: show(value), note: notes[id], tone, icon, href: hrefOf(to), go, tip: `${tip}${versus}` };
  });
  return tileRow(list);
}
