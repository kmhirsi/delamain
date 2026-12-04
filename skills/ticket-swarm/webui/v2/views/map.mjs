// The Map view of Web UI v2: `main` as a trunk, one lane per feature, the loose tickets and the shipped features.
// SPEC section 5.1.
import { issueUrl } from '../commands.mjs';
import { h, icon } from '../dom.mjs';
import { hiveBar } from '../hive.mjs';
import { age, blockingFailOf, FILTERS, laneInfo, STATES, ticketState } from '../lanes.mjs';
import { featureGraph, looseNodes } from '../mini-graph.mjs';
import { pickerState } from '../provider-pick.mjs';
import { providerPicker } from '../provider-picker.mjs';
import { featureRuns, modelsOf, providerTags } from '../provider-mark.mjs';
import { targetWarning } from '../status.mjs';

const LEGEND = ['blocked', 'ready', 'progress', 'review', 'done', 'need'];

/**
 * What stays between two draws: the filter, the last draw, the start request, the picked Provider and backup switch of each parent,
 * the failing blocking check, and the Providers of the model.
 */
const view = {
  filter: 'all',
  draw: null,
  sent: new Map(),
  picked: new Map(),
  backups: new Map(),
  blocker: null,
  providers: {},
};

/** The Provider picker of `feature`; null with a model that names no Providers. */
function pickOf(feature) {
  const { providers, defaultProvider, defaultBackup } = view.providers;
  const { n, lockedProvider } = feature;
  const backup = view.backups.get(n) ?? feature.backup;
  const selected = view.picked.get(n);
  return providers
    ? pickerState({ providers, defaultProvider, lockedProvider, selected, backup, defaultBackup })
    : null;
}

/**
 * The picker of the live run of `feature`: each choice goes to `swarm.mjs provider` and applies from the next ticket
 * attempt. Null with no live run.
 */
function livePicker(feature, { model, nav }) {
  const key = `p${feature.n}`;
  const run = model.runs?.find((r) => r.key === key && r.live);
  const { providers, defaultProvider, defaultBackup } = view.providers;
  if (!run || !providers) {
    return null;
  }
  const selected = feature.lockedProvider ?? run.provider?.id;
  const state = pickerState({
    providers,
    defaultProvider,
    selected,
    backup: feature.backup,
    defaultBackup,
  });
  const change = (args) => void nav.post('/action', { key, action: 'provider', args });
  return providerPicker(
    feature.n,
    state,
    (priority) => change({ priority }),
    (backup) => {
      // The run's choice is now the newer one: it must win over a switch moved before the start.
      view.backups.delete(feature.n);
      change({ backup });
    },
  );
}

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

/**
 * Starts the orchestrator of `parent`. Start swarm goes through `/action`, which checks the blocking checks; a
 * failing one is overridden here by the click. Restart runner goes to `/orch`: it restarts a dead runner.
 */
async function start(parent, action, provider) {
  // Only a switch that the operator moved is sent: else the saved one or the repo default applies.
  const backup = view.backups.get(parent);
  // A refused start is one of the checks of the Provider, too: the next click overrides it.
  const override = action === 'start' && (view.blocker || view.sent.get(parent)?.refused) ? { override: true } : {};
  view.sent.set(parent, { busy: true });
  view.draw();
  const request =
    action === 'start'
      ? [
          '/action',
          {
            action: 'start',
            parent,
            model: 'opus',
            ...(provider && { provider }),
            ...(backup !== undefined && { backup }),
            ...override,
          },
        ]
      : ['/orch', { action: 'start', parent, model: 'opus' }];
  try {
    const response = await fetch(request[0], {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(request[1]),
    });
    if (response.ok) {
      view.sent.delete(parent);
      // The run holds the switch now: a later change there must not be reverted by the next start.
      view.backups.delete(parent);
    } else {
      const { error } = await response.json();
      view.sent.set(parent, { error, refused: response.status === 409 });
    }
  } catch (error) {
    view.sent.set(parent, { error: error.message });
  }
  view.draw();
}

/** The text of the lane button: Start swarm, Start anyway after or before a refusal, or Restart runner. */
function startLabel(action, anyway) {
  if (anyway) {
    return 'Start anyway';
  }
  return action === 'start' ? 'Start swarm' : 'Restart runner';
}

function actionOf(feature, action) {
  if (action === 'review') {
    const { url } = feature.pr;
    const href = /^https?:/u.test(url) ? url : null;
    return h('a', { class: 'button accent', href, target: '_blank', rel: 'noopener' }, 'Review PR');
  }
  const sent = view.sent.get(feature.n);
  // A failing blocking check turns Start off: the button says which one, and one click starts anyway.
  const why = action === 'start' && view.blocker ? `Start off: "${view.blocker.title}" fails` : null;
  const pick = action === 'start' ? pickOf(feature) : null;
  const button = h(
    'button',
    {
      type: 'button',
      class: action === 'start' ? 'primary' : null,
      disabled: sent?.busy || pick?.canStart === false,
      title: why,
      'aria-label': why,
    },
    startLabel(action, why || sent?.refused),
  );
  button.addEventListener('click', () => void start(feature.n, action, pick?.selected));
  const reason = why ? h('span', { class: 'chip', 'data-tone': 'amber' }, `Off: ${view.blocker.id}`) : null;
  const choose = (map, value) => {
    map.set(feature.n, value);
    view.sent.delete(feature.n);
    view.draw();
  };
  const picker = pick
    ? providerPicker(
        feature.n,
        pick,
        (id) => choose(view.picked, id),
        (on) => choose(view.backups, on),
      )
    : null;
  const error = sent?.error ? h('span', { class: 'lane-error', role: 'alert' }, sent.error) : null;
  return [reason, picker, button, error];
}

function stateBar(tickets) {
  const states = tickets.map((t) => ticketState(t, tickets));
  const parts = Object.entries(STATES).flatMap(([id, { word, color }]) => {
    const count = states.filter((state) => state === id).length;
    if (count === 0) {
      return [];
    }
    const part = h('i', { title: `${count} ${word}` });
    part.style.flex = String(count);
    part.style.background = `var(--${color})`;
    return [part];
  });
  return h('div', { class: 'state-bar', role: 'img', 'aria-label': parts.map((p) => p.title).join(', ') }, ...parts);
}

/** The chip of a parent PR with a wrong target; null with none. */
function targetChip(parent) {
  const text = targetWarning(parent);
  return text ? h('span', { class: 'chip', 'data-tone': 'amber' }, text) : null;
}

function laneHead(feature, info, model) {
  const { n, title, done, total, costUsd, base } = feature;
  const numbers = [`${done} of ${total} done`, money(costUsd), info.agents ? plural(info.agents, 'agent') : null];
  return h(
    'div',
    { class: 'lane-head' },
    h(
      'a',
      { class: 'lane-title', href: `#feature/${n}` },
      icon(info.kind),
      h('b', {}, `#${n}`),
      h('span', {}, title ?? ''),
    ),
    h(
      'div',
      { class: 'chips' },
      h('span', { class: 'chip', 'data-tone': info.chip.tone }, info.chip.text),
      info.needs ? h('span', { class: 'chip', 'data-tone': 'amber' }, `${info.needs} needs you`) : null,
      targetChip(feature),
      ...providerTags(featureRuns(feature, model)),
    ),
    stateBar(feature.tickets),
    h('div', { class: 'lane-numbers' }, `${numbers.filter(Boolean).join(' · ')} · `, h('code', {}, base)),
  );
}

function lane(feature, info, { model, nav }) {
  const action = info.action ? [actionOf(feature, info.action)].flat() : [];
  const el = h(
    'section',
    { class: 'lane', 'data-n': feature.n, 'data-kind': info.kind, 'data-needs': info.needs > 0 },
    laneHead(feature, info, model),
    featureGraph(feature, (t) => modelsOf(model, t.run ?? `p${feature.n}`)),
    h('div', { class: 'lane-go' }, livePicker(feature, { model, nav }), ...action),
  );
  el.addEventListener('click', (event) => {
    if (!event.target.closest('a, button, .provider-pick')) {
      nav.go(`#feature/${feature.n}`);
    }
  });
  return el;
}

function looseLane(tickets, model) {
  const mark = icon('planned');
  const name = h('span', {}, 'Loose tickets');
  const base = h('code', {}, 'main');
  const head = h(
    'div',
    { class: 'lane-head' },
    h('div', { class: 'lane-title' }, mark, name),
    h('div', { class: 'lane-numbers' }, 'Tickets with no parent feature. Base: ', base),
    h('div', { class: 'chips' }, ...providerTags(featureRuns({ tickets }, model))),
  );
  return h(
    'section',
    { class: 'lane', 'data-kind': 'loose' },
    head,
    looseNodes(tickets, (t) => modelsOf(model, t.run)),
  );
}

function shippedLine(line, model) {
  const { n, title, total, rounds, costUsd, closedAt } = line;
  const merged = age(closedAt);
  const numbers = [plural(total, 'ticket'), plural(rounds, 'round'), money(costUsd), merged && `merged ${merged}`];
  // With no repo known there is no issue to open: the line is not a link.
  const url = issueUrl(model.webui?.repo, n);
  return h(
    url ? 'a' : 'div',
    {
      class: 'commit',
      'data-n': n,
      href: url,
      target: url && '_blank',
      rel: url && 'noopener noreferrer',
    },
    h('code', {}, `#${n}`),
    h('b', {}, title ?? ''),
    h('span', {}, numbers.filter(Boolean).join(' · ')),
    targetChip(line),
    ...providerTags(featureRuns(line, model)),
    url ? icon('external') : null,
  );
}

function header(counts) {
  const filters = FILTERS.map(({ id, name }) => {
    const button = h(
      'button',
      { type: 'button', 'data-filter': id, 'aria-pressed': String(view.filter === id) },
      `${name} ${counts[id]}`,
    );
    button.addEventListener('click', () => {
      view.filter = id;
      view.draw();
    });
    return button;
  });
  const legend = LEGEND.map((id) => {
    const dot = h('i');
    dot.style.background = `var(--${STATES[id].color})`;
    return h('span', {}, dot, STATES[id].word);
  });
  return h(
    'header',
    { class: 'map-head' },
    h('h1', {}, 'Map'),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Filters' }, ...filters),
    h('div', { class: 'legend' }, ...legend),
  );
}

const noFeature = () =>
  h(
    'div',
    { class: 'no-feature' },
    h('h2', {}, 'No feature yet'),
    h('a', { class: 'primary', href: '#plan' }, 'New feature'),
  );

/** The lanes the filter keeps, then the loose tickets and the shipped lines. */
function trunk(model, lanes, nav) {
  const { features = [], loose = [], shipped = [] } = model;
  const { filter } = view;
  const { keeps } = FILTERS.find((f) => f.id === filter);
  const kept = lanes.filter(([feature, info]) => keeps(feature, info));
  const lines = ['all', 'shipped'].includes(filter) ? shipped : [];
  return h(
    'div',
    { class: 'trunk' },
    h('div', { class: 'trunk-head' }, h('span', { class: 'ref' }, 'main')),
    features.length === 0 ? noFeature() : null,
    ...kept.map(([feature, info]) => lane(feature, info, { model, nav })),
    filter === 'all' && loose.length > 0 ? looseLane(loose, model) : null,
    lines.length > 0 ? h('h2', { class: 'caps' }, 'Shipped') : null,
    ...lines.map((line) => shippedLine(line, model)),
  );
}

/** The number each filter shows: its lanes, and for `shipped` the shipped features. */
function countsOf(lanes, shipped) {
  const counts = {};
  for (const { id, keeps } of FILTERS) {
    counts[id] = lanes.filter(([feature, info]) => keeps(feature, info)).length;
  }
  return { ...counts, shipped };
}

function draw(el, model, nav) {
  view.blocker = blockingFailOf(model);
  const { providers, defaultProvider, defaultBackup } = model ?? {};
  view.providers = { providers, defaultProvider, defaultBackup };
  // Before the first read of the server, an empty list means nothing.
  const waits = !model || (model.webui?.ready === false && !model.features?.length);
  const features = model?.features ?? [];
  const lanes = features.map((feature) => [feature, laneInfo(feature, model)]);
  const counts = countsOf(lanes, model?.shipped?.length ?? 0);
  const body = waits ? h('p', { class: 'no-feature' }, 'Loading') : trunk(model, lanes, nav);
  const map = h('div', { class: 'map' }, header(counts), body);
  // The hive bar stays in place: a moved or new one would drop the focus of its stepper.
  const old = el.querySelector(':scope > .map');
  if (old) {
    old.replaceWith(map);
  } else {
    el.replaceChildren(map);
  }
  hiveBar(el, model);
}

export function render(el, model, nav) {
  view.draw = () => draw(el, model, nav);
  view.draw();
}
