// The Provider usage panel of the status bar badge: the plan windows of each Provider, what a percent costs and
// when the swarm stops. The figures come from `usage-panel-model.mjs`.
import { h, icon } from './dom.mjs';
import { usagePanel } from './usage-panel-model.mjs';

const NOTE =
  'The dollar figures are estimates: the API price of what the swarm spent in the window, divided by the percent ' +
  'the window moved. Your own use of the plan outside the swarm makes 1% look cheaper.';

/** The Provider whose tab is open, and what the panel shows now. */
const state = { chosen: null, seen: null };

function tabs(el, panel, model) {
  const buttons = panel.tabs.map((tab) => {
    let note = null;
    if (tab.isDefault) {
      note = h('span', { class: 'tab-default' }, 'default');
    } else if (tab.percent !== null) {
      note = h('span', { class: 'tab-note' }, `${tab.percent}%`);
    }
    const button = h(
      'button',
      { type: 'button', 'data-provider': tab.id, 'aria-pressed': String(tab.id === panel.provider) },
      icon(`provider-${tab.id}`),
      tab.name,
      note,
    );
    button.addEventListener('click', () => {
      state.chosen = tab.id;
      drawUsagePanel(el, model);
    });
    return button;
  });
  return h('div', { class: 'seg', 'data-fill': true, role: 'group', 'aria-label': 'Provider' }, ...buttons);
}

function windowBlock(w) {
  const bar = h(
    'div',
    {
      class: 'progress',
      'data-tone': w.tone,
      role: 'meter',
      'aria-label': w.label,
      'aria-valuemin': '0',
      'aria-valuemax': '100',
      'aria-valuenow': String(w.percent),
    },
    h('i'),
    w.pauseAt < 100 ? h('span', { class: 'usage-stop', title: `The swarm pauses at ${w.pauseAt}%` }) : null,
  );
  bar.style.setProperty('--used', `${w.used * 100}%`);
  bar.style.setProperty('--stop', `${w.pauseAt}%`);
  return h(
    'section',
    { class: 'usage-window' },
    h('div', { class: 'usage-row' }, h('span', { class: 'caps' }, w.label), h('span', {}, w.resets)),
    bar,
    h('div', { class: 'usage-row' }, h('strong', {}, `${w.percent}% used`), h('span', {}, w.price)),
    w.stop
      ? h('div', { class: 'usage-row usage-stop-line' }, h('span', {}, w.stop.text), h('span', {}, w.stop.at))
      : null,
  );
}

/**
 * Draws the usage panel of `model` in `el`. An unchanged panel stays. A `sample` is a picture of the panel in the
 * UI view, of the Provider `chosen`: it reads and writes none of the state of the real panel.
 */
export function drawUsagePanel(el, model, { sample = false, chosen = null } = {}) {
  const panel = usagePanel(model, sample ? chosen : state.chosen);
  if (!sample) {
    const seen = JSON.stringify(panel);
    if (state.seen === seen && el.childElementCount > 0) {
      return panel;
    }
    state.seen = seen;
  }
  const name = panel.tabs.find((t) => t.id === panel.provider)?.name ?? panel.provider;
  const windows =
    panel.windows.length > 0
      ? panel.windows.map(windowBlock)
      : [h('p', { class: 'empty', 'data-size': 'line' }, `No plan usage reading for ${name} yet.`)];
  const history = h('a', { href: '#insights' }, 'Usage history');
  history.addEventListener('click', () => el.closest('[popover]')?.hidePopover());
  // `replaceChildren` writes a null as the text "null": a single Provider has no tabs.
  el.replaceChildren(
    ...(panel.tabs.length > 1 ? [tabs(el, panel, model)] : []),
    ...windows,
    h('div', { class: 'usage-row usage-week' }, h('span', {}, 'Swarm spend this week'), h('strong', {}, panel.week)),
    h('p', { class: 'usage-note' }, NOTE),
    h(
      'div',
      { class: 'usage-row usage-foot' },
      h('span', {}, panel.backup ? `Backup when usage runs out: ${panel.backup}` : 'No backup Provider'),
      history,
    ),
  );
  return panel;
}
