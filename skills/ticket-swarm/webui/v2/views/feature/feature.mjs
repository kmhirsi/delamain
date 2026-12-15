// The Feature view of Web UI v2: the head with the run controls, and the graph of the tickets. SPEC section 5.2.
import { graphCanvas } from './canvas.mjs';
import { catchUpRow, updateCatchUpRow } from './catch-up.mjs';
import { dismissChat, restoreChat } from '../inspector/chat.mjs';
import { featureRuns, modelsOf, providerTags } from '../../shell/provider-mark.mjs';
import { h } from '../../shell/dom.mjs';
import { hiveBar } from '../../shell/hive.mjs';
import { showOrchestrator, showTicket } from '../inspector/inspector.mjs';
import { landingOf, laneInfo } from '../map/lanes.mjs';
import { money, orchOrb } from '../../shell/orch-cell.mjs';
import { elapsed, haltOf, ticketNode } from './node.mjs';
import { demoBadge, openProof } from '../inbox/proof-viewer.mjs';
import { issueUrl } from '../../shell/router.mjs';
import { chooseTab } from '../inspector/ticket-tabs.mjs';
import { targetWarning } from '../../shell/status.mjs';
import { viewReady } from '../../../server/webui-ready.mjs';
import { pendingNote, sourcePending } from '../../shell/pending.mjs';

const MINUTE = 60e3;

/** The canvas of each feature element. */
const canvases = new WeakMap();

/** The time since the stamp `HH:MM` of the last start of a run; empty with none. */
function since(stamp, now = new Date()) {
  const [hours, minutes] = String(stamp ?? '')
    .split(':')
    .map(Number);
  if (!Number.isInteger(minutes)) {
    return '';
  }
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  // A stamp later than now is of the day before.
  if (at > now) {
    at.setDate(at.getDate() - 1);
  }
  return elapsed(at.toISOString(), now.getTime());
}

function runnerChip(feature, model) {
  const info = laneInfo(feature, model);
  const own = model.webui?.selected === `p${feature.n}` ? model.run : null;
  // The chip of a landing has no run time: the PR node shows the age of its step.
  const time = info.live && own?.live && !landingOf(feature)?.chip ? since(own.startedAt) : '';
  const text = [info.chip.text, time].filter(Boolean).join(' ');
  return h('span', { class: 'chip', 'data-tone': info.chip.tone }, text);
}

function button(text, { disabled = false, title = null, kind = null, click }) {
  const el = h('button', { type: 'button', disabled, title, class: kind }, text);
  el.addEventListener('click', click);
  return el;
}

/** Resume for a paused run, else the Pause menu: now, or drain. */
function pauseControl(key, run, post) {
  const act = (action, args) => () => post('/action', { key, action, args });
  if (run?.pause) {
    return button('Resume', { click: act('resume', { all: Boolean(run.pause.all) }) });
  }
  if (!run?.live) {
    return h('button', { type: 'button', disabled: true, title: 'No live run' }, 'Pause');
  }
  const now = act('pause', { now: true });
  const drain = act('drain', {});
  const items = [
    button('Pause now', { click: now }),
    button('Finish, then stop', { title: 'The running agents finish, then the run ends', click: drain }),
  ];
  return h('details', { class: 'menu' }, h('summary', {}, 'Pause'), h('div', {}, ...items));
}

/** Opens the orchestrator chat of parent `n`; a second press closes it, as the bubble of a messenger does. */
function openOrchestrator(nav, n) {
  if (nav.query?.tab === 'orch' && !nav.query?.sel) {
    nav.inspector.replaceChildren();
    nav.inspector.hidden = true;
    nav.go(`#feature/${n}`);
    nav.redraw();
    return;
  }
  dismissChat(nav.inspector);
  // The tab shows at once, with a placeholder body until the feed fills it in.
  nav.inspector.replaceChildren(h('p', { class: 'orch-pending', role: 'status' }, `Loading Orchestrator #${n}…`));
  nav.inspector.hidden = false;
  chooseTab('Orchestrator');
  nav.go(`#feature/${n}?tab=orch`);
  nav.redraw();
}

/** The button that opens the orchestrator tab, with its orb and spend once it is delegated. */
function orchButton({ n, orchestrator }, model, nav) {
  const models = modelsOf(model, `p${n}`);
  const orch = orchestrator ?? { state: 'idle', model: null };
  const el = button('', { kind: 'orch-button', click: () => openOrchestrator(nav, n) });
  el.append(orchOrb(orch, { models, size: 20 }), 'Orchestrator');
  if (orchestrator) {
    el.append(h('span', { class: 'mono' }, money(orchestrator.costUsd)));
  }
  return el;
}

/** The demo of the PR of a feature, from its Inbox item; null with none. */
const prDemo = (n, model) => model.inbox?.find((i) => i.id === `p${n}|pr`)?.demo ?? null;

/** `See proof` and its badge once the feature has a PR. */
function proofControls({ n, pr }, model) {
  if (pr?.state !== 'OPEN') {
    return [];
  }
  const click = () => void openProof({ parent: n, milestone: 'pr' });
  return [button('See proof', { click }), demoBadge(prDemo(n, model))];
}

function headOf(feature, model, nav) {
  const { n, title, done, total, costUsd, optimizerUsd, base, behind } = feature;
  const key = `p${n}`;
  const run = model.runs?.find((r) => r.key === key);
  const catchUp = () => nav.post('/action', { key, action: 'catchup', args: {} });
  const wrong = targetWarning(feature);
  return [
    h('a', { class: 'crumb', href: '#map' }, 'Map'),
    h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '›'),
    h('h1', { title }, h('code', {}, `#${n}`), ' ', title ?? ''),
    runnerChip(feature, model),
    ...providerTags(featureRuns(feature, model)),
    wrong ? h('span', { class: 'chip', 'data-tone': 'amber' }, wrong) : null,
    h('span', { class: 'ref', title: 'The branch the feature lands on' }, base),
    h(
      'span',
      { class: 'numbers' },
      `${done} of ${total} done · $${(costUsd ?? 0).toFixed(2)}`,
      optimizerUsd ? ` · optimizer $${optimizerUsd.toFixed(2)}` : '',
    ),
    behind > 0 ? button(`${behind} behind main · Catch up`, { kind: 'behind', click: catchUp }) : null,
    ...proofControls(feature, model),
    pauseControl(key, run, nav.post),
    // With an orchestrator, its orb in the hive bar opens the chat; this is the way in before there is one.
    feature.orchestrator ? null : orchButton(feature, model, nav),
  ].filter(Boolean);
}

function shellOf(el, n) {
  const old = el.querySelector(':scope > .feature');
  if (old?.dataset.n === String(n)) {
    return old;
  }
  const canvas = graphCanvas();
  const box = h('div', { class: 'feature', 'data-n': n }, h('header', { class: 'feature-head' }), canvas.el);
  canvases.set(box, canvas);
  el.replaceChildren(box);
  return box;
}

/** The catch-up row between the head and the graph; none without a catch-up. */
function showCatchUp(box, catchUp, minute, open = false) {
  const old = box.querySelector(':scope > .catch-up');
  if (!catchUp) {
    old?.remove();
    return;
  }
  // Only a wait says how long it has taken.
  const seen = JSON.stringify([catchUp, catchUp.phase === 'waiting' ? minute : null]);
  // An unchanged row stays; a changed one is updated in place, so a panel or gate output the owner opened stays open.
  if (old?.dataset.seen === seen) {
    return;
  }
  if (old) {
    updateCatchUpRow(old, catchUp);
    old.dataset.seen = seen;
    return;
  }
  const row = catchUpRow(catchUp);
  row.dataset.seen = seen;
  // A click on the banner of the Map comes with `?catchup=open`: the panel starts open.
  if (open) {
    row.querySelector('details.cu-open')?.setAttribute('open', '');
  }
  box.querySelector(':scope > .feature-head').after(row);
}

/** The content for a number with no open feature; before the data has loaded, only that it loads. */
function missing(el, model, n) {
  const waits = !model || !viewReady('feature', model.webui);
  const url = waits || !n ? null : issueUrl(model.webui?.repo, n);
  // A shipped feature keeps the feed of its orchestrator.
  const feed = !waits && Boolean(model.webui?.orchestrators?.some((o) => o.parent === n));
  const seen = JSON.stringify([waits, n, url, feed]);
  // An unchanged message stays: a new one would drop the focus of its links.
  if (el.querySelector(':scope > .empty')?.dataset.seen === seen) {
    return;
  }
  const issue = url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, `Issue #${n}`) : null;
  const body = waits
    ? [h('p', {}, 'Loading')]
    : [
        h('h1', {}, n ? `No open feature #${n}` : 'No open feature'),
        h(
          'p',
          {},
          ...[
            h('a', { href: '#map' }, 'Map'),
            issue,
            feed ? h('a', { href: `#feature/${n}?tab=orch` }, `Orchestrator #${n}`) : null,
          ].filter(Boolean),
        ),
      ];
  el.replaceChildren(h('div', { class: 'empty', 'data-seen': seen }, ...body));
}

/** The proof that the route asked for last, so a closed viewer does not open again. */
let linked = null;

/** `?proof=<milestone>` of the route opens the viewer: a link to a proof. */
function openLinked(n, milestone) {
  const at = milestone ? `${n}|${milestone}` : null;
  if (at && at !== linked) {
    void openProof({ parent: n, milestone });
  }
  linked = at;
}

export function render(el, model, nav) {
  const n = Number(nav.arg);
  const feature = model?.features?.find((f) => f.n === n);
  if (!feature) {
    missing(el, model, n);
    hiveBar(el, model, { parent: n });
    if (model && n && nav.query?.tab === 'orch') {
      showOrchestrator(n, { model, nav });
    }
    return;
  }
  el.querySelector(':scope > .empty')?.remove();
  openLinked(n, nav.query?.proof);
  const box = shellOf(el, n);
  if (!box.isConnected) {
    el.prepend(box);
  }
  // A line with a time changes each minute.
  const minute = Math.floor(Date.now() / MINUTE);
  const run = model.runs?.find((r) => r.key === `p${n}`);
  const { orchestrator: orch } = feature;
  // The agents and waiting tickets of the selected run come from its parent board: until it is read, they may be
  // missing.
  const keys = featureRuns(feature, model).map((r) => r.key);
  const boardWaits = keys.includes(model.webui?.selected) && sourcePending('board', model);
  const seen = JSON.stringify([
    // The last action and the tokens change often and are not in the head.
    { ...feature, orchestrator: orch && [orch.state, orch.model, orch.costUsd] },
    minute,
    run?.live,
    run?.pause,
    model.run?.startedAt,
    featureRuns(feature, model).map((r) => r.provider),
    prDemo(n, model),
    boardWaits,
  ]);
  const head = box.querySelector(':scope > .feature-head');
  // An unchanged head stays: a new one would close the Pause menu.
  if (head.dataset.seen !== seen) {
    head.dataset.seen = seen;
    // `replaceChildren` writes a null as the text "null".
    head.replaceChildren(
      ...[...headOf(feature, model, nav), boardWaits && pendingNote(['board'], model)].filter(Boolean),
    );
  }
  showCatchUp(box, model.parents?.[n]?.catchUp, minute, nav.query?.catchup === 'open');
  const selected = Number(nav.query?.sel) || null;
  const mine = (model.hive?.agents ?? []).filter((a) => feature.tickets.some((t) => t.n === a.ticket));
  const halts = feature.tickets.map((t) => haltOf(t, model));
  const graph = JSON.stringify([
    feature,
    minute,
    selected,
    mine,
    model.run?.agents,
    run?.pause,
    halts,
    model.runs?.map((r) => r.provider),
  ]);
  const node = (ticket) => ticketNode(ticket, { feature, model, selected });
  const modelsFor = (t) => modelsOf(model, t.run ?? `p${n}`);
  canvases.get(box).update(feature, node, graph, modelsFor);
  const ticket = feature.tickets.find((t) => t.n === selected);
  if (ticket) {
    showTicket(ticket, { feature, model, nav });
  }
  hiveBar(el, model, { parent: n });
  // A selected ticket or the feed has the inspector; the chat comes back after it.
  if (!selected && nav.query?.tab === 'orch') {
    showOrchestrator(n, { model, nav });
  } else if (!selected) {
    restoreChat(nav, n);
  }
}
