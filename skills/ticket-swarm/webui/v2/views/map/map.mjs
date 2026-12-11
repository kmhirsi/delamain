// The Map view of Web UI v2: `main` as a trunk, one lane per feature, the loose tickets and the shipped features.
// SPEC section 5.1.
import { openDelegate } from '../feature/delegate.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { hiveBar } from '../../shell/hive.mjs';
import { age, blockingFailOf, catchUpBanner, FILTERS, laneInfo, runsOf, STATES, ticketState } from './lanes.mjs';
import { featureGraph, looseNodes } from './mini-graph.mjs';
import { pickerState } from '../feature/provider-pick.mjs';
import { showOrchestrator } from '../inspector/inspector.mjs';
import { issueUrl } from '../../shell/router.mjs';
import { providerPicker } from '../feature/provider-picker.mjs';
import { featureRuns, modelsOf, providerTags } from '../../shell/provider-mark.mjs';
import { targetWarning } from '../../shell/status.mjs';
import { viewReady } from '../../../server/webui-ready.mjs';
import { pendingNote } from '../../shell/pending.mjs';

const LEGEND = ['blocked', 'ready', 'progress', 'review', 'done', 'need'];

/** The Shipped lines the filter `All` shows before `Show more`. */
const SHIPPED_SHOWN = 8;

/**
 * What stays between two draws: the filter, the last draw and model, the restart request of each parent,
 * the failing blocking check, the Providers of the model, whether all Shipped lines show, and whether a pointer
 * is down in a lane hive.
 */
const view = {
  filter: 'all',
  draw: null,
  model: null,
  blocker: null,
  providers: {},
  allShipped: false,
  held: false,
};

/** The view elements that tell the Map when a pointer is released. */
const listening = new WeakSet();

/** The keys of the runs of `feature`: its own and its catch-up, and each run that holds one of its tickets. */
const keysOf = (feature, model) =>
  new Set([`p${feature.n}`, `p${feature.n}-catchup`, ...runsOf(feature, model.runs ?? []).map((r) => r.key)]);

const pick = (list = [], keeps) => list.filter((entry) => keeps(entry));

/** The part of the hive of `model` that `keepsKey` and `keepsParent` keep, with the selected run when it is one. */
function hivePart(model, keepsKey, keepsParent) {
  const { hive, run, webui } = model;
  const part = {
    agents: pick(hive.agents, (a) => keepsKey(a.key)),
    optimizers: pick(hive.optimizers, (o) => keepsKey(o.key)),
    free: pick(hive.free, (f) => keepsKey(f.key)),
    runners: pick(hive.runners, (r) => keepsKey(r.key)),
    orchestrators: pick(hive.orchestrators, (o) => keepsParent(o.parent)),
  };
  // A run that is over takes no slot change: its stepper says nothing.
  const selected = run?.live && keepsKey(webui?.selected) ? run : null;
  const empty = !selected && Object.values(part).every((list) => list.length === 0);
  return empty ? null : { ...model, run: selected, hive: part };
}

/**
 * The hive of a lane: the orchestrator of `parent`, the slot stepper of the selected run and the slots of the runs
 * `keys`. The orb of an agent is at its ticket. Null with nothing to show.
 */
function laneHive(model, keys, parent) {
  const part = model.hive
    ? hivePart(
        model,
        (key) => keys.has(key),
        (n) => n === parent,
      )
    : null;
  if (!part) {
    return null;
  }
  const strip = h('div', { class: 'lane-hive' });
  // The plan usage is in the status bar.
  hiveBar(strip, { ...part, status: { ...part.status, usageProvider: null } }, { parent, away: true });
  // A redraw between press and release would take the click of a button: the Map waits for the release.
  strip.addEventListener('pointerdown', () => {
    view.held = true;
  });
  return strip;
}

function release() {
  if (view.held) {
    view.held = false;
    setTimeout(() => view.draw?.(), 0);
  }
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
    (backup) => change({ backup }),
  );
}

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

function actionOf(feature, action) {
  if (action === 'review') {
    const { url } = feature.pr;
    const href = /^https?:/u.test(url) ? url : null;
    return h('a', { class: 'button accent', href, target: '_blank', rel: 'noopener' }, 'Review PR');
  }
  // A failing blocking check is named here; the dialog asks to delegate anyway.
  const why = view.blocker ? `"${view.blocker.title}" fails` : null;
  const button = h('button', { type: 'button', class: 'primary', title: why }, 'Delegate');
  button.addEventListener('click', () => openDelegate(feature.n, { model: () => view.model }));
  const reason = why ? h('span', { class: 'chip', 'data-tone': 'amber' }, `Off: ${view.blocker.id}`) : null;
  return [reason, button];
}

/** Delegate of a parent that a terminal orchestrates: it is off. */
function lockedDelegate() {
  const title = 'This feature is orchestrated from a terminal';
  return h('button', { type: 'button', class: 'primary', disabled: true, title }, 'Delegate');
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

/** The catch-up banner in place of the chip while the parent catches up; a click opens its panel in the Feature view. */
function bannerOf(feature, info) {
  if (!info.catchUp) {
    return h('span', { class: 'chip', 'data-tone': info.chip.tone }, info.chip.text);
  }
  const banner = catchUpBanner(info.catchUp);
  banner.setAttribute('href', `#feature/${feature.n}?catchup=open`);
  return banner;
}

function laneHead(feature, info, { model }) {
  const { n, title, done, total, costUsd, base, behind } = feature;
  const numbers = [`${done} of ${total} done`, money(costUsd), behind > 0 ? `${behind} behind` : null];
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
      bannerOf(feature, info),
      info.needs ? h('span', { class: 'chip', 'data-tone': 'amber' }, `${info.needs} needs you`) : null,
      targetChip(feature),
      ...providerTags(featureRuns(feature, model)),
    ),
    stateBar(feature.tickets),
    h('div', { class: 'lane-numbers' }, `${numbers.filter(Boolean).join(' · ')} · `, h('code', {}, base)),
  );
}

function lane(feature, info, { model, nav }) {
  const due = info.action ? [actionOf(feature, info.action)].flat() : [];
  const action = info.terminal ? [lockedDelegate(), ...due] : due;
  const keys = keysOf(feature, model);
  const props = {
    class: 'lane',
    'data-n': feature.n,
    'data-kind': info.kind,
    'data-needs': info.needs > 0,
    'data-orch': feature.orchestrator?.state ?? null,
  };
  const el = h(
    'section',
    props,
    laneHead(feature, info, { model }),
    featureGraph(feature, (t) => modelsOf(model, t.run ?? `p${feature.n}`), model),
    h('div', { class: 'lane-go' }, livePicker(feature, { model, nav }), ...action),
    laneHive(model, keys, feature.n),
    // The agents and waiting tickets of the selected run come from its parent board.
    keys.has(model.webui?.selected) ? pendingNote(['board'], model) : null,
  );
  el.addEventListener('click', (event) => {
    if (!event.target.closest('a, button, .provider-pick, .q, .lane-hive')) {
      nav.go(`#feature/${feature.n}`);
    }
  });
  return el;
}

/** The keys of the runs that hold a loose ticket. */
const looseKeys = (tickets) => new Set(tickets.map((t) => t.run).filter(Boolean));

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
    looseNodes(tickets, (t) => modelsOf(model, t.run), model),
    laneHive(model, looseKeys(tickets), null),
  );
}

function shippedLine(line, model) {
  const { n, title, total, rounds, costUsd, closedAt } = line;
  const merged = age(closedAt);
  // One column each: the numbers of all lines are in line.
  const numbers = [plural(total, 'ticket'), plural(rounds, 'round'), money(costUsd), merged ? `merged ${merged}` : ''];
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
    ...numbers.map((text) => h('span', { class: 'num' }, text)),
    targetChip(line),
    ...providerTags(featureRuns(line, model)),
    url ? icon('external') : null,
  );
  // The line is a link itself, so the way to the feed of the orchestrator is beside it.
  const orchestrated = model.webui?.orchestrators?.some((o) => o.parent === n);
  const name = `Orchestrator #${n}`;
  const feed = orchestrated
    ? h(
        'a',
        { class: 'commit-orch', href: `#feature/${n}?tab=orch`, title: name, 'aria-label': name },
        icon('question'),
      )
    : null;
  return h('div', { class: 'shipped-line' }, commit, feed);
}

/** The Shipped lines to show, and the button for the rest when the filter `All` hides some. */
function shippedLines(shipped, model) {
  const all = view.allShipped || view.filter === 'shipped' || shipped.length <= SHIPPED_SHOWN;
  const lines = (all ? shipped : shipped.slice(0, SHIPPED_SHOWN)).map((line) => shippedLine(line, model));
  if (all) {
    return lines;
  }
  const more = h(
    'button',
    { type: 'button', class: 'ghost shipped-more' },
    `Show ${shipped.length - SHIPPED_SHOWN} more`,
  );
  more.addEventListener('click', () => {
    view.allShipped = true;
    view.draw();
  });
  return [...lines, more];
}

function header(counts) {
  const filters = FILTERS.map(({ id, name }) => {
    // A filter that keeps nothing is dim.
    const empty = counts[id] === 0;
    const button = h(
      'button',
      { type: 'button', 'data-filter': id, 'data-empty': empty, 'aria-pressed': String(view.filter === id) },
      `${name} `,
      h('b', {}, counts[id]),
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
    return h('span', { title: STATES[id].word }, dot, h('span', { class: 'sr-only' }, STATES[id].word));
  });
  return h(
    'header',
    { class: 'map-head' },
    h('h1', { class: 'sr-only' }, 'Map'),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Filters' }, ...filters),
    h('div', { class: 'legend', role: 'group', 'aria-label': 'Ticket states' }, ...legend),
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
    ...shippedLines(lines, model),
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
  if (view.held && el.querySelector(':scope > .map')) {
    return;
  }
  view.model = model;
  view.blocker = blockingFailOf(model);
  const { providers, defaultProvider, defaultBackup } = model ?? {};
  view.providers = { providers, defaultProvider, defaultBackup };
  // Before the runs and features are read, an empty list means nothing. The leftover worktrees (the cleanup items
  // of the Inbox) and the board of the selected run show their own placeholder; health has its own in the bar.
  const waits = !model || (!viewReady('map', model.webui) && !model.features?.length);
  const features = model?.features ?? [];
  const lanes = features.map((feature) => [feature, laneInfo(feature, model)]);
  const counts = countsOf(lanes, model?.shipped?.length ?? 0);
  const body = waits ? h('p', { class: 'no-feature' }, 'Loading') : trunk(model, lanes, nav);
  const map = h('div', { class: 'map' }, header(counts), waits ? null : pendingNote(['stale'], model), body);
  // The hive bar stays in place: a moved or new one would drop the focus of its stepper.
  const old = el.querySelector(':scope > .map');
  if (old) {
    old.replaceWith(map);
  } else {
    el.replaceChildren(map);
  }
  restHive(el, model);
}

/** The hive bar under the Map holds only what no lane shows: the runs and orchestrators of no feature. */
function restHive(el, model) {
  if (!model?.hive) {
    return;
  }
  const features = model.features ?? [];
  const claimed = new Set([...features.flatMap((f) => [...keysOf(f, model)]), ...looseKeys(model.loose ?? [])]);
  const parents = new Set(features.map((f) => f.n));
  const rest = hivePart(
    model,
    (key) => !claimed.has(key),
    (n) => !parents.has(n),
  );
  if (rest) {
    hiveBar(el, rest, { compact: true });
  } else {
    el.querySelector(':scope > .hive')?.remove();
  }
}

export function render(el, model, nav) {
  if (!listening.has(el)) {
    listening.add(el);
    // A pointer that leaves the view is released for the Map.
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
      el.addEventListener(type, release);
    }
  }
  view.draw = () => draw(el, model, nav);
  view.draw();
  // `#map?chat=<parent>`: the chat window of that orchestrator, over the lanes.
  const chat = Number(nav.query?.chat) || null;
  if (chat && model) {
    showOrchestrator(chat, { model, nav });
  }
}
