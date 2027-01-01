import { perform } from './actions.mjs';
import { alarm, listenAudio } from './alarm.mjs';
import { diffModel, passedWords } from '../views/map/changes.mjs';
import { drawCue } from '../views/execution/cue.mjs';
import { commandBox } from './command-box.mjs';
import { openDelegate } from '../views/feature/delegate.mjs';
import { drawInboxTray } from './inbox-tray.mjs';
import { focusMark, listenKeys } from './keys.mjs';
import { h, icon } from './dom.mjs';
import { hold, listenPresses } from './pressed.mjs';
import { drawProviderMenu } from './provider-menu.mjs';
import { branchMenu, drawBranchButton, drawBranchNote } from './branch-menu.mjs';
import { repoMenu } from './repo-menu.mjs';
import { drawSetupNote } from './setup-note.mjs';
import { drawSetupBar, setupOpen, shutViews, startsHere } from './setup-bar.mjs';
import { drawPrivate } from './private-note.mjs';
import { jobs, kick, onJobs, stopJob, watchJobs } from './jobs.mjs';
import { TURBO_WARNING } from '../views/feature/provider-pick.mjs';
import { popQuestions } from '../views/inbox/question-popup.mjs';
import { VIEWS, parseHash } from './router.mjs';
import { leave } from './transition.mjs';
import { petDraft, petFold, petModel, petNew, petUpdate } from './pet.mjs';
import { chatChooser, opensChooser } from './chat-chooser.mjs';
import { foldPlain, newPlain, plainUpdate } from './plain-chats.mjs';
import { orbitPlans, orbitRoute, orbitTakes, orbitUpdate } from './orbit.mjs';
import { onPlans, takePlans } from './plan-feed.mjs';
import { redrawHead, redrawList } from './plan-orbs.mjs';
import { pressHold } from './press-hold.mjs';
import { drawUsagePanel } from './usage-panel.mjs';
import { sourceRead, viewReady } from '../../server/webui-ready.mjs';
import {
  eventTime,
  healthMark,
  inboxCount,
  lead,
  pipelineDirty,
  refreshState,
  repoName,
  statusTexts,
} from './status.mjs';
import { asksSheet, hereSheet, withSheet } from './here-sheet.mjs';
import { remoteMark } from './remote-mark.mjs';
import { startGitMark } from './git-mark.mjs';
import { failureOf, refusalWords } from './failure.mjs';
import { GONE } from './remote-panel.mjs';
import { isRemotePage, keepAboveKeyboard } from './device.mjs';
import { lostNote } from './lost-note.mjs';
import { loseStreams, pageStream, refuseStreams, tryStreams } from './stream.mjs';
import { takenWords } from './toast.mjs';
import { applyTheme } from './theme.mjs';
import { terminalRefusal, terminalSeat } from './terminal-seat.mjs';
import { seatEditor } from './editor-seat.mjs';
import { onPageActs } from './page-acts.mjs';
import { runApp } from './run-app.mjs';

const byId = (id) => document.querySelector(`#${id}`);
const state = {
  model: null,
  route: parseHash(location.hash),
  tab: 'log',
  actions: new Map(),
  focus: null,
  refreshing: false,
};
const followed = { key: undefined, text: null };
const away = () => isRemotePage(location, state.model);
const lost = lostNote(byId('lost-note'), { again: tryStreams, away });
const stream = pageStream({
  url: () => (followed.key ? `/events?${new URLSearchParams({ key: followed.key })}` : '/events'),
  onMessage: (type, text) => {
    if (type === 'message') {
      takeModel(text);
    } else if (type === 'action') {
      takeAction(JSON.parse(text));
    } else if (type === 'plans') {
      takePlans(JSON.parse(text));
    }
  },
  onState: lost.show,
});
let drawn = null;
let sheet = null;
const viewModule = (name) => import(`../views/${name}/${name}.mjs`);

const failures = (name, n) =>
  [...state.actions.values()].filter((one) => one.action === name && one.n === n && one.done && one.code !== 0).length;

const draft = (text, more) => petDraft(text, null, more);

const navigation = () => ({
  ...state.route,
  go: (hash) => {
    location.hash = hash;
  },
  inspector: byId('inspector'),
  jobs: { list: jobs, kick, on: onJobs, stop: stopJob },
  post,
  failures,
  draft,
  redraw: () => void renderView(),
  follow: branchChanged,
});

const holdsPress = pressHold(() => void renderView());

async function renderView() {
  const { route } = state;
  const module = await viewModule(route.view);
  if (route !== state.route || (drawn === route && holdsPress())) {
    return;
  }
  const view = byId('view');
  const entered = drawn === route ? null : leave(view, drawn, route);
  drawn = route;
  view.dataset.view = route.view;
  drawBranchNote(byId('branch-note'), state.model?.webui.head, route.view, { changed: branchChanged });
  drawSetup();
  const mark = focusMark(view);
  module.render(view, state.model, navigation());
  entered?.();
  const wanted = state.focus
    ? view.querySelector(`:is(.mini, .node, .ex-card)[data-n="${CSS.escape(state.focus)}"]`)
    : null;
  if (wanted) {
    state.focus = null;
    wanted.focus();
  } else if (mark) {
    view.querySelector(mark)?.focus({ preventScroll: true });
  }
  if (state.model && viewReady(route.view, state.model.webui)) {
    document.body.dataset.ready = '';
  }
}

setInterval(() => {
  if (['map', 'feature'].includes(state.route.view) && document.title !== 'Delamain') {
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
  const mark = byId('remote-mark');
  if (view === 'remote') {
    mark.setAttribute('aria-current', 'page');
  } else {
    mark.removeAttribute('aria-current');
  }
}

function inboxBadges(count) {
  for (const el of document.querySelectorAll('.inbox-count')) {
    el.textContent = count;
    el.hidden = count === 0;
  }
  byId('inbox-bell').setAttribute('aria-label', count > 0 ? `Inbox, ${count} need you` : 'Inbox');
}

function renderHealth(mark, pending) {
  const count = byId('health-count');
  count.hidden = (!mark && !pending) || Boolean(setupOpen(state.model) && !setupOpen(state.model).repair);
  count.textContent = mark?.count ?? (pending ? '…' : '');
  count.dataset.tone = mark?.tone ?? '';
  const title = pending ? 'Health: not checked yet' : 'Health';
  count.parentElement.title = mark ? `Health ${mark.count} set up: ${mark.text}` : title;
}

function renderRefresh() {
  const webui = state.model?.webui;
  const { disabled, text, failed, time } = refreshState(webui);
  const button = byId('refresh');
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

function drawSetup() {
  shutViews(document.querySelectorAll('.activity a'), state.model);
  if (setupOpen(state.model)) {
    byId('setup-note').hidden = !drawSetupBar(byId('setup-note'), state.model, state.route.view, { post });
    return;
  }
  drawSetupNote(byId('setup-note'), state.model, state.route.view, { draft, changed: drawSetup });
}

function renderBars() {
  const { model } = state;
  drawSetup();
  drawPrivate({ chip: byId('private-chip'), strip: byId('private-alert') }, model, { draft: petDraft });
  renderRefresh();
  byId('repo-name').textContent = repoName(model);
  remoteMark(byId('remote-mark'), model?.webui.remote);
  sheet?.update(model);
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
  byId('lead').hidden = first.tone !== 'red';
  byId('lead-text').textContent = first.text;
  const { share, usageName, provider: badgeText, ...texts } = statusTexts(model);
  for (const [name, text] of Object.entries(texts)) {
    byId(`status-${name}`).textContent = text;
  }
  renderBadge(model, badgeText, { share, usageName });
}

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
  const panel = drawUsagePanel(byId('usage-panel'), model, { chat: petModel() });
  drawProviderMenu(byId('provider-choice'), model, post);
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
  orbitRoute();
  state.route = parseHash(asksSheet(location.hash) ? withSheet(location.hash, false) : location.hash);
  state.focus = state.route.query.sel ?? null;
  byId('inspector').replaceChildren();
  byId('inspector').hidden = true;
  orbitUpdate(state.model, navigation());
  markActivity();
  cue();
  follow();
  void renderView();
}

const post = (path, body) => hold(send(path, body));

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

function jobToast({ head, stats, tone, href }) {
  let box = document.querySelector('.toasts');
  if (!box) {
    box = h('div', { class: 'toasts', role: 'status' });
    document.body.append(box);
  }
  const open = h('a', { href }, 'Open ›');
  const el = h(
    'div',
    { class: 'toast toast-job', 'data-tone': tone },
    h('p', {}, h('strong', {}, head), h('br'), h('span', {}, stats.join(' · '))),
    open,
  );
  const close = () => el.remove();
  open.addEventListener('click', close);
  box.append(el);
  setTimeout(close, 12_000);
}

const FAILED = {
  human: 'Your answer did not reach the ticket.',
  land: 'The landing did not go on.',
  slots: 'The number of agents did not change.',
  agentSlots: 'The number of agents did not change.',
  testSlots: 'The number of tests did not change.',
};

function refused(action, failure) {
  state.actions.set(`refused-${state.actions.size}`, { action, done: true, ...failure });
  state.tab = 'output';
  renderPanel();
}

async function send(path, body) {
  const action = body.action ?? path.slice(1);
  const reason = lost.reason();
  if (reason) {
    refused(action, { code: 1, out: reason });
    notice(`${action} did not run. ${reason}`, 'red', false);
    return false;
  }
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
    refused(action, failure);
    notice(`${action} did not run.`, 'red', true);
  } else if (body.action) {
    notice(takenWords(body.action), 'green', false);
  }
  return !failure;
}

const app = {
  go: (hash) => {
    location.hash = hash;
  },
  panel: togglePanel,
  log: () => {
    state.tab = 'log';
    byId('panel').hidden = false;
    renderPanel();
  },
  terminal: () => void terminal.toggle(),
  runApp: () => running.go(),
  chooseApp: () => running.choose(),
  repos: () => byId('repo-menu').showPopover(),
  branches: () => byId('branch-menu').showPopover(),
  chat: newPlain,
  post: (path, body) => post(path, body),
  delegate: (parent) => openDelegate(parent, { model: () => state.model }),
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

function branchChanged() {
  renderBars();
  void renderView();
}

const terminal = terminalSeat({
  dock: byId('terminal'),
  button: byId('terminal-open'),
  say: (words, tone = 'green') => notice(words, tone, false),
  draft: petDraft,
  runs: () => running,
});

async function startInTerminal(agent) {
  await terminal.startAgent(agent);
  if (byId('terminal').hasAttribute('data-whole')) {
    foldPlain();
    petFold();
  }
}

const running = runApp({
  host: byId('run-app'),
  menu: byId('run-menu'),
  wire: terminal.wire,
  dock: terminal,
  draft: petDraft,
  say: (words, tone = 'green') => notice(words, tone, false),
  away,
});
onPageActs({
  model: () => state.model,
  post: (path, body) => post(path, body),
  terminal: () => void terminal.reveal(),
  chooseApp: () => running.choose(),
  startApp: () => running.startPicked(),
});
terminal.start();

function listenCommands() {
  const box = commandBox(() => state.model, app);
  byId('command').addEventListener('click', () => box.open());
  opensChooser(byId('chat-new'));
  chatChooser(byId('chat-menu'), {
    plain: newPlain,
    delamain: petNew,
    feature: () => app.go('#plan'),
    terminal: { start: (agent) => void startInTerminal(agent), refusal: terminalRefusal },
  });
  repoMenu(byId('repo-menu'));
  sheet = hereSheet({ app });
  byId('brand-open').addEventListener('click', () => sheet.open());
  watchJobs({ toast: jobToast });
  branchMenu(byId('branch-menu'), { head: () => state.model?.webui.head, changed: branchChanged });
  listenKeys({
    view: () => state.route.view,
    busy: () => box.isOpen() || Boolean(document.querySelector('dialog[open]:not(.question-popup)')),
    perform: (action) => perform(action, { model: state.model, route: state.route, app, box }),
  });
}

function onlyTheSheet({ oldURL, newURL } = {}) {
  if (!oldURL || !newURL) {
    return false;
  }
  const [from, to] = [oldURL, newURL].map((url) => new URL(url).hash);
  return (asksSheet(from) || asksSheet(to)) && withSheet(from, false) === withSheet(to, false);
}

function listen() {
  addEventListener('hashchange', (event) => {
    if (!onlyTheSheet(event)) {
      changeRoute();
    }
  });
  document.addEventListener(GONE, () => refuseStreams('Remote control is off.'));
  addEventListener('offline', () => {
    if (away()) {
      loseStreams();
    }
  });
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

function cue() {
  const { view, arg } = state.route;
  drawCue(state.model, view === 'feature' ? Number(arg) : null);
}

function runOfRoute() {
  const { view, arg } = state.route;
  const key = `p${arg}`;
  return view === 'feature' && state.model?.runs.some((r) => r.key === key) ? key : undefined;
}

function follow() {
  const key = runOfRoute();
  if (key !== followed.key && (key === undefined || key !== state.model.webui.selected)) {
    connect(key);
  }
}

function connect(key) {
  followed.key = key;
  followed.text = null;
  stream.connect();
}

function takeModel(text) {
  if (text === followed.text) {
    return;
  }
  followed.text = text;
  const prev = state.model;
  state.model = JSON.parse(text);
  if (!prev) {
    seatEditor(state.model.webui.root);
  }
  if (!prev && startsHere(state.model, location.hash)) {
    location.hash = '#start';
  }
  for (const words of passedWords(diffModel(prev, state.model), state.model)) {
    notice(words, 'green', false);
  }
  cue();
  alarm(state.model);
  renderBars();
  renderPanel();
  petUpdate(state.model);
  plainUpdate(state.model);
  orbitUpdate(state.model, navigation());
  popQuestions(state.model, post, state.route, orbitTakes);
  void renderView();
  follow();
}

function takeAction(action) {
  state.actions.set(action.id, action);
  renderPanel();
  if (action.done && action.code !== 0) {
    state.tab = 'output';
    renderPanel();
    notice(FAILED[action.action] ?? `${action.action} failed.`, 'red', true);
    void renderView();
  }
}

function plansChanged() {
  orbitPlans();
  redrawHead();
  redrawList();
  if (state.model && ['home', 'plan'].includes(state.route.view)) {
    void renderView();
  }
}

function warm(name) {
  if (VIEWS.includes(name)) {
    void viewModule(name).catch(() => {});
  }
}

function preloadViews() {
  document.querySelector('.activity')?.addEventListener('pointerover', (e) => {
    warm(e.target.closest?.('a[href^="#"]')?.hash.slice(1));
  });
  document.querySelector('.activity')?.addEventListener('focusin', (e) => {
    warm(e.target.closest?.('a[href^="#"]')?.hash.slice(1));
  });
  const idle = globalThis.requestIdleCallback ?? ((fn) => setTimeout(fn, 1500));
  const all = () => {
    if (document.body.dataset.ready === undefined) {
      setTimeout(() => idle(all, { timeout: 4000 }), 500);
    } else {
      VIEWS.forEach(warm);
    }
  };
  idle(all, { timeout: 4000 });
}

onPlans(plansChanged);
applyTheme();
listenPresses(document);
listenAudio();
listen();
preloadViews();
if (globalThis.visualViewport) {
  keepAboveKeyboard(document.documentElement, visualViewport);
}
startGitMark(navigation);
changeRoute();
renderPanel();
connect();
