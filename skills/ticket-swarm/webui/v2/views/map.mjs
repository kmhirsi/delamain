// The Map view of Web UI v2: `main` as a trunk, one lane per feature, the loose tickets and the shipped features.
// SPEC section 5.1.
import { issueUrl } from '../commands.mjs';
import { openDelegate } from '../delegate.mjs';
import { h, icon } from '../dom.mjs';
import { hiveBar } from '../hive.mjs';
import { age, blockingFailOf, FILTERS, laneInfo, STATES, ticketState } from '../lanes.mjs';
import { orchLetter, orchOrb } from '../orch-cell.mjs';
import { featureGraph, looseNodes } from '../mini-graph.mjs';
import { pickerState } from '../provider-pick.mjs';
import { questionCard } from '../question-card.mjs';
import { providerPicker } from '../provider-picker.mjs';
import { featureRuns, modelsOf, providerTags } from '../provider-mark.mjs';
import { targetWarning } from '../status.mjs';

const LEGEND = ['blocked', 'ready', 'progress', 'review', 'done', 'need'];

/**
 * What stays between two draws: the filter, the last draw and model, the restart request of each parent,
 * the failing blocking check, and the Providers of the model.
 */
const view = {
  filter: 'all',
  draw: null,
  model: null,
  sent: new Map(),
  blocker: null,
  providers: {},
};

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
    (backup) => change({ backup }),
  );
}

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

/** Restarts the dead runner of `parent`: its orchestrator starts again. */
async function restart(parent) {
  view.sent.set(parent, { busy: true });
  view.draw();
  try {
    const response = await fetch('/orch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'start', parent }),
    });
    if (response.ok) {
      view.sent.delete(parent);
    } else {
      const { error } = await response.json();
      view.sent.set(parent, { error });
    }
  } catch (error) {
    view.sent.set(parent, { error: error.message });
  }
  view.draw();
}

function actionOf(feature, action) {
  if (action === 'review') {
    const { url } = feature.pr;
    const href = /^https?:/u.test(url) ? url : null;
    return h('a', { class: 'button accent', href, target: '_blank', rel: 'noopener' }, 'Review PR');
  }
  if (action === 'start') {
    // A failing blocking check is named here; the dialog asks to delegate anyway.
    const why = view.blocker ? `"${view.blocker.title}" fails` : null;
    const button = h('button', { type: 'button', class: 'primary', title: why }, 'Delegate');
    button.addEventListener('click', () => openDelegate(feature.n, { model: () => view.model }));
    const reason = why ? h('span', { class: 'chip', 'data-tone': 'amber' }, `Off: ${view.blocker.id}`) : null;
    return [reason, button];
  }
  const sent = view.sent.get(feature.n);
  const button = h('button', { type: 'button', disabled: sent?.busy }, 'Restart runner');
  button.addEventListener('click', () => void restart(feature.n));
  const error = sent?.error ? h('span', { class: 'lane-error', role: 'alert' }, sent.error) : null;
  return [button, error];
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

/** The mark of a lane: the orb during a turn of its orchestrator, else the state icon and the model letter. */
function laneMark({ n, orchestrator }, info, model) {
  if (!orchestrator) {
    return [icon(info.kind)];
  }
  const models = modelsOf(model, `p${n}`);
  return orchestrator.state === 'turn'
    ? [orchOrb(orchestrator, { models, size: 20 })]
    : [icon(info.kind), orchLetter(orchestrator, models)];
}

function laneHead(feature, info, { model, nav }) {
  const { n, title, done, total, costUsd, base } = feature;
  const numbers = [`${done} of ${total} done`, money(costUsd), info.agents ? plural(info.agents, 'agent') : null];
  return h(
    'div',
    { class: 'lane-head' },
    h(
      'a',
      { class: 'lane-title', href: `#feature/${n}` },
      ...laneMark(feature, info, model),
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
    ...lanePrompts(n, model, nav),
  );
}

/** The open questions of the orchestrator of parent `n`, each answered in its lane. */
function lanePrompts(n, model, nav) {
  return (model.inbox ?? [])
    .filter((i) => i.popup && i.key === `p${n}`)
    .map((i) => questionCard({ ...i, text: i.detail }, nav.post));
}

function lane(feature, info, { model, nav }) {
  const action = info.action ? [actionOf(feature, info.action)].flat() : [];
  const el = h(
    'section',
    { class: 'lane', 'data-n': feature.n, 'data-kind': info.kind, 'data-needs': info.needs > 0 },
    laneHead(feature, info, { model, nav }),
    featureGraph(feature, (t) => modelsOf(model, t.run ?? `p${feature.n}`)),
    h('div', { class: 'lane-go' }, livePicker(feature, { model, nav }), ...action),
  );
  el.addEventListener('click', (event) => {
    if (!event.target.closest('a, button, .provider-pick, .q')) {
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
  const commit = h(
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
  // The line is a link itself, so the way to the feed of the orchestrator is beside it.
  const orchestrated = model.webui?.orchestrators?.some((o) => o.parent === n);
  const feed = orchestrated
    ? h('a', { class: 'commit-orch', href: `#feature/${n}?tab=orch` }, `Orchestrator #${n}`)
    : null;
  return [commit, feed].filter(Boolean);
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
    ...lines.flatMap((line) => shippedLine(line, model)),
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
  view.model = model;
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
  hiveBar(el, model, { compact: true });
}

export function render(el, model, nav) {
  view.draw = () => draw(el, model, nav);
  view.draw();
}
