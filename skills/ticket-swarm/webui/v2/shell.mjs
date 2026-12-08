// The shell of Web UI v2: the routes, the view model stream, the bars and the bottom panel. A view is the module
// `views/<view>.mjs` with `render(el, model, nav)`; the shell needs no change for what a view shows.
import { perform } from './actions.mjs';
import { alarm, listenAudio } from './alarm.mjs';
import { diffModel } from './changes.mjs';
import * as stage from './choreography.mjs';
import { commandBox } from './command-box.mjs';
import { openDelegate } from './delegate.mjs';
import { drawInboxTray } from './inbox-tray.mjs';
import { focusMark, listenKeys } from './keys.mjs';
import { drawProviderMenu } from './provider-menu.mjs';
import { TURBO_WARNING } from './provider-pick.mjs';
import { popQuestions } from './question-popup.mjs';
import { parseHash } from './router.mjs';
import { eventTime, healthMark, inboxCount, lead, pipelineDirty, refreshState, statusTexts } from './status.mjs';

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
  const module = await import(`./views/${route.view}.mjs`);
  // The route may have changed while the module loaded.
  if (route !== state.route) {
    return;
  }
  const view = byId('view');
  view.dataset.view = route.view;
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
  if (state.model?.webui.ready) {
    document.body.dataset.ready = '';
  }
}

// A dead runner writes no more `beat`, so no new model comes: the age of a landing and `runner died` need a draw.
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

function renderHealth(mark) {
  const count = byId('health-count');
  count.hidden = !mark;
  count.textContent = mark?.score ?? '';
  count.dataset.tone = mark?.tone ?? '';
  count.parentElement.title = mark ? `Health ${mark.score}: ${mark.text}` : 'Health';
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
  byId('repo-name').textContent = model?.webui.repo ?? '';
  inboxBadges(inboxCount(model));
  drawInboxTray(byId('inbox-tray'), model, { post });
  renderHealth(healthMark(model));
  byId('status-pipeline').hidden = !pipelineDirty(model);
  const originError = model?.webui.originError ?? null;
  byId('status-origin').hidden = !originError;
  byId('status-origin').title = originError ?? '';
  const first = lead(model);
  byId('lead').dataset.tone = first.tone;
  byId('lead-text').textContent = first.text;
  const { share, usageName, ...texts } = statusTexts(model);
  for (const [name, text] of Object.entries(texts)) {
    byId(`status-${name}`).textContent = text;
  }
  const badgeEl = byId('status-provider');
  badgeEl.dataset.provider = model?.provider?.id ?? 'claude';
  const turbo = model?.provider?.mode === 'turbo';
  badgeEl.dataset.mode = model?.provider?.mode ?? '';
  badgeEl.title = turbo ? TURBO_WARNING : 'Default Provider of the repo';
  drawProviderMenu(byId('provider-menu'), model, post);
  byId('usage').hidden = share === null;
  byId('usage-name').textContent = usageName;
  byId('usage-meter').value = share ?? 0;
  byId('usage-text').textContent = `${Math.round((share ?? 0) * 100)}%`;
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

/** A request of a command: true when it ran. Its output comes with the stream; a refusal shows in the Output tab. */
async function post(path, body) {
  let failure = null;
  try {
    const headers = { 'content-type': 'application/json' };
    const response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      const { error } = await response.json();
      failure = { code: response.status, out: error };
    }
  } catch (error) {
    failure = { code: 1, out: error.message };
  }
  if (failure) {
    const action = body.action ?? path.slice(1);
    state.actions.set(`refused-${state.actions.size}`, { action, done: true, ...failure });
    state.tab = 'output';
    byId('panel').hidden = false;
    renderPanel();
  }
  return !failure;
}

const app = {
  go: (hash) => {
    location.hash = hash;
  },
  panel: togglePanel,
  post: (path, body) => post(path, body),
  delegate: (parent) => openDelegate(parent, { model: () => state.model }),
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

function listenCommands() {
  const box = commandBox(() => state.model, app);
  byId('command').addEventListener('click', () => box.open());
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
listenAudio();
listen();
changeRoute();
renderPanel();
connect();
