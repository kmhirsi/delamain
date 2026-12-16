// The shell of the Delamain Web UI: the routes, the view model stream, the bars and the bottom panel. A view is the module
// `views/<view>/<view>.mjs` with `render(el, model, nav)`; the shell needs no change for what a view shows.
import { perform } from './actions.mjs';
import { alarm, listenAudio } from './alarm.mjs';
import { diffModel } from '../views/map/changes.mjs';
import * as stage from '../views/map/choreography.mjs';
import { commandBox } from './command-box.mjs';
import { openDelegate } from '../views/feature/delegate.mjs';
import { drawInboxTray } from './inbox-tray.mjs';
import { focusMark, listenKeys } from './keys.mjs';
import { h, icon } from './dom.mjs';
import { hold, listenPresses } from './pressed.mjs';
import { drawProviderMenu } from './provider-menu.mjs';
import { branchMenu, drawBranchButton, drawBranchNote } from './branch-menu.mjs';
import { repoMenu } from './repo-menu.mjs';
import { TURBO_WARNING } from '../views/feature/provider-pick.mjs';
import { popQuestions } from '../views/inbox/question-popup.mjs';
import { parseHash } from './router.mjs';
import { drawUsagePanel } from './usage-panel.mjs';
import { sourceRead, viewReady } from '../../server/webui-ready.mjs';
import { eventTime, healthMark, inboxCount, lead, pipelineDirty, refreshState, statusTexts } from './status.mjs';
import { failureOf, refusalWords } from './failure.mjs';

const byId = (id) => document.querySelector(`#${id}`);
// `focus` is the ticket of a new route that waits for its node.
const state = {
  model: null,
  route: parseHash(location.hash),
  tab: 'log',
  actions: new Map(),
  focus: null,
  refreshing: false,
};
/** The open event stream, and the run it asks for (undefined: the server picks one). */
const stream = { source: null, key: undefined };

/** What a view gets besides the model: its route, a way to another one, the inspector slot and a redraw. */
const navigation = () => ({
  ...state.route,
  go: (hash) => {
    location.hash = hash;
  },
  inspector: byId('inspector'),
  post,
  redraw: () => void renderView(),
});

async function renderView() {
  const { route } = state;
  const module = await import(`../views/${route.view}/${route.view}.mjs`);
  // The route may have changed while the module loaded.
  if (route !== state.route) {
    return;
  }
  const view = byId('view');
  view.dataset.view = route.view;
  drawBranchNote(byId('branch-note'), state.model?.webui.head, route.view, { changed: branchChanged });
  // A new draw replaces the nodes: the focus stays on the same one.
  const mark = focusMark(view);
  stage.before(view);
  module.render(view, state.model, navigation());
  stage.play(view);
  const wanted = state.focus ? view.querySelector(`:is(.mini, .node)[data-n="${CSS.escape(state.focus)}"]`) : null;
  if (wanted) {
    state.focus = null;
    wanted.focus();
  } else if (mark) {
    view.querySelector(mark)?.focus({ preventScroll: true });
  }
  // The page is ready once the sources of its view are read; the others show their own placeholder.
  if (state.model && viewReady(route.view, state.model.webui)) {
    document.body.dataset.ready = '';
  }
}

// A dead runner writes no more `beat`, so no new model comes: the age of a landing and `runner crashed` need a draw.
setInterval(() => {
  if (state.model?.features?.some((f) => f.landing?.state === 'run')) {
    void renderView();
  }
}, 30e3);

function markActivity() {
  const { view } = state.route;
  const current = view === 'feature' ? 'map' : view;
  for (const link of document.querySelectorAll('.activity a')) {
    if (link.hash === `#${current}`) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

/** The count of the Inbox, on the bell and on the tab of a phone. */
function inboxBadges(count) {
  for (const el of document.querySelectorAll('.inbox-count')) {
    el.textContent = count;
    el.hidden = count === 0;
  }
  byId('inbox-bell').setAttribute('aria-label', count > 0 ? `Inbox, ${count} need you` : 'Inbox');
}

/** The health score; `…` while the checks are not read yet, nothing once read with no result. */
function renderHealth(mark, pending) {
  const count = byId('health-count');
  count.hidden = !mark && !pending;
  count.textContent = mark?.score ?? (pending ? '…' : '');
  count.dataset.tone = mark?.tone ?? '';
  const title = pending ? 'Health: not checked yet' : 'Health';
  count.parentElement.title = mark ? `Health ${mark.score}: ${mark.text}` : title;
}

function renderRefresh() {
  const webui = state.model?.webui;
  const { disabled, text, failed, time } = refreshState(webui);
  const button = byId('refresh');
  // `refreshing` covers the time until the model says that the server reads.
  button.disabled = disabled || state.refreshing;
  button.title = [text, webui?.read?.error, 'Read GitHub and git again'].filter(Boolean).join(' · ');
  button.dataset.failed = String(failed);
  byId('refresh-time').textContent = time;
}

async function refresh() {
  state.refreshing = true;
  renderRefresh();
  await post('/refresh', {});
  state.refreshing = false;
  renderRefresh();
}

function renderBars() {
  const { model } = state;
  renderRefresh();
  // A repo with no tracker has no `owner/name`: the name of its folder stands for it.
  const folder = model?.webui.root?.split(/[\\/]/u).findLast(Boolean);
  byId('repo-name').textContent = model?.webui.repo || folder || 'Repos';
  drawBranchButton(byId('branch-name'), model?.webui.head);
  byId('brand').dataset.live = String((model?.status?.live ?? 0) > 0);
  inboxBadges(inboxCount(model));
  drawInboxTray(byId('inbox-tray'), model, { post });
  const read = model?.webui.read;
  renderHealth(healthMark(model), Boolean(read?.sources) && !sourceRead('health', read));
  byId('status-pipeline').hidden = !pipelineDirty(model);
  const originError = model?.webui.originError ?? null;
  byId('status-origin').hidden = !originError;
  byId('status-origin').title = originError ?? '';
  const first = lead(model);
  byId('lead').dataset.tone = first.tone;
  byId('lead-text').textContent = first.text;
  const { share, usageName, provider: badgeText, ...texts } = statusTexts(model);
  for (const [name, text] of Object.entries(texts)) {
    byId(`status-${name}`).textContent = text;
  }
  renderBadge(model, badgeText, { share, usageName });
}

/** The Provider badge: logo, name and mode, and the used share of the default Provider's plan; and its panel. */
function renderBadge(model, text, { share, usageName }) {
  const badgeEl = byId('status-provider');
  const id = model?.provider?.id ?? 'claude';
  if (badgeEl.dataset.provider !== id) {
    byId('status-logo').replaceChildren(icon(`provider-${id}`));
  }
  badgeEl.dataset.provider = id;
  byId('status-provider-name').textContent = text;
  const turbo = model?.provider?.mode === 'turbo';
  badgeEl.dataset.mode = model?.provider?.mode ?? '';
  const panel = drawUsagePanel(byId('usage-panel'), model);
  drawProviderMenu(byId('provider-choice'), model, post);
  // The plan reading of the default Provider; else the highest share any run read.
  const used = panel.badge ?? share;
  const percent = `${Math.round((used ?? 0) * 100)}%`;
  byId('usage').hidden = used === null;
  byId('usage-text').hidden = used === null;
  byId('usage').style.setProperty('--used', percent);
  const tones = [
    [0.9, 'red'],
    [0.75, 'amber'],
    [0, 'blue'],
  ];
  byId('usage').dataset.tone = tones.find(([from]) => (used ?? 0) >= from)[1];
  byId('usage-text').textContent = percent;
  const whose = panel.badge === null && usageName ? `${usageName} plan` : 'Plan';
  badgeEl.title = turbo
    ? TURBO_WARNING
    : `${used === null ? 'Plan usage' : `${whose} ${percent} used`} · the default Provider`;
}

const logText = () =>
  (state.model?.run?.events ?? [])
    .map(({ t, ticket, text }) => `${eventTime(t)} ${ticket ? `#${ticket} ` : ''}${text}`)
    .join('\n');

const outputText = () =>
  Array.from(state.actions.values(), ({ action, n, done, code, out }) => {
    const end = done ? `exit ${code}` : 'running';
    return `${action}${n ? ` #${n}` : ''} (${end})\n${out}`;
  }).join('\n');

function renderPanel() {
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === state.tab));
  }
  const text = state.tab === 'log' ? logText() : outputText();
  byId('panel-text').textContent = text || (state.tab === 'log' ? 'No log line.' : 'No output.');
}

function togglePanel() {
  const panel = byId('panel');
  panel.hidden = !panel.hidden;
}

function changeRoute() {
  if (/^#\/?health\/quality(?:\?|$)/u.test(location.hash)) {
    history.replaceState(null, '', '#codebase?lens=quality');
  }
  state.route = parseHash(location.hash);
  state.focus = state.route.query.sel ?? null;
  stage.clear();
  byId('view').replaceChildren();
  byId('inspector').replaceChildren();
  byId('inspector').hidden = true;
  markActivity();
  follow();
  void renderView();
}

/**
 * A request of a command: true when it ran. Its output comes with the stream; a refusal shows in the Output tab.
 * The control that was pressed is marked until the answer.
 */
const post = (path, body) => hold(send(path, body));

/** A short line at the corner, red for a refusal, with an optional way to the Output tab. */
function notice(text, tone, withOutput) {
  let box = document.querySelector('.toasts');
  if (!box) {
    box = h('div', { class: 'toasts', role: 'status' });
    document.body.append(box);
  }
  const el = h('div', { class: 'toast', 'data-tone': tone }, `${text} `);
  const close = () => el.remove();
  if (withOutput) {
    const show = h('button', { type: 'button' }, 'Show output');
    show.addEventListener('click', () => {
      byId('panel').hidden = false;
      close();
    });
    el.append(show);
  }
  box.append(el);
  setTimeout(close, withOutput ? 12_000 : 5000);
}

/** What a command that was taken says; the rest say only its name. */
const TAKEN = {
  pause: 'Paused: the running agents stop now.',
  drain: 'Finishing: the running agents finish, then the run ends.',
  resume: 'Resumed.',
  retry: 'Retry started.',
  catchup: 'Catching up with the base branch.',
  split: 'Split asked for: the new tickets show on the board when it is done.',
};

async function send(path, body) {
  let failure = null;
  try {
    const headers = { 'content-type': 'application/json' };
    const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      const { error } = await response.json();
      failure = { code: response.status, out: refusalWords(error) };
    }
  } catch (error) {
    failure = { code: 1, out: failureOf(error) };
  }
  if (failure) {
    const action = body.action ?? path.slice(1);
    state.actions.set(`refused-${state.actions.size}`, { action, done: true, ...failure });
    state.tab = 'output';
    renderPanel();
    notice(`${action} did not run.`, 'red', true);
  } else if (body.action) {
    notice(TAKEN[body.action] ?? `${body.action} sent.`, 'green', false);
  }
  return !failure;
}

const app = {
  go: (hash) => {
    location.hash = hash;
  },
  panel: togglePanel,
  repos: () => byId('repo-menu').showPopover(),
  branches: () => byId('branch-menu').showPopover(),
  post: (path, body) => post(path, body),
  delegate: (parent) => openDelegate(parent, { model: () => state.model }),
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

// A new branch to show draws the title bar and the view again: nothing else changes, and no other tab.
function branchChanged() {
  renderBars();
  void renderView();
}

function listenCommands() {
  const box = commandBox(() => state.model, app);
  byId('command').addEventListener('click', () => box.open());
  repoMenu(byId('repo-menu'));
  branchMenu(byId('branch-menu'), { head: () => state.model?.webui.head, changed: branchChanged });
  listenKeys({
    view: () => state.route.view,
    // An open modal dialog keeps its keys; the question pop-up does not block the page.
    busy: () => box.isOpen() || Boolean(document.querySelector('dialog[open]:not(.question-popup)')),
    perform: (action) => perform(action, { model: state.model, route: state.route, app, box }),
  });
}

function listen() {
  addEventListener('hashchange', changeRoute);
  listenCommands();
  byId('panel-close').addEventListener('click', togglePanel);
  byId('refresh').addEventListener('click', () => void refresh());
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.addEventListener('click', () => {
      state.tab = button.dataset.tab;
      renderPanel();
    });
  }
}

/** The run of a Feature route, when there is one: its agents, branches, slots and log come with it. */
function runOfRoute() {
  const { view, arg } = state.route;
  const key = `p${arg}`;
  return view === 'feature' && state.model?.runs.some((r) => r.key === key) ? key : undefined;
}

/** Reads the run of the route in a new stream, when the open one holds another run. */
function follow() {
  const key = runOfRoute();
  if (stream.source && key !== stream.key && (key === undefined || key !== state.model.webui.selected)) {
    connect(key);
  }
}

function connect(key) {
  stream.source?.close();
  const source = new EventSource(key ? `/events?${new URLSearchParams({ key })}` : '/events');
  stream.source = source;
  stream.key = key;
  source.addEventListener('message', (e) => {
    const prev = state.model;
    state.model = JSON.parse(e.data);
    stage.add(diffModel(prev, state.model), prev, state.model);
    alarm(state.model);
    popQuestions(state.model, post, state.route);
    renderBars();
    renderPanel();
    void renderView();
    follow();
  });
  source.addEventListener('action', (e) => {
    const action = JSON.parse(e.data);
    state.actions.set(action.id, action);
    renderPanel();
  });
}

/** The stored theme choice; with none, the system theme. */
function applyTheme() {
  const theme = localStorage.getItem('webui.theme');
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme;
  }
}

applyTheme();
listenPresses(document);
listenAudio();
listen();
changeRoute();
renderPanel();
connect();
