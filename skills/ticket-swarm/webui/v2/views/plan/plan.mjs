import { openDelegate } from '../feature/delegate.mjs';
import { h } from '../../shell/dom.mjs';
import { seedIdea } from '../codebase/health-quality.mjs';
import { index, indexSeen } from './plan-index.mjs';
import { confirmModel, modelState, revertModel } from './plan-model.mjs';
import { pipelineUnits } from './plan-ticket.mjs';
import { planDock, planFrame } from './plan-frame.mjs';
import { partName } from './plan-rail.mjs';
import { approvedNow, defaultShown } from './plan-takes.mjs';
import { deal, fly, renewFrame } from './plan-travel.mjs';
import { nowOf, STATION_IDS, stationFor, turnAfter } from '../../../plan/plan-stations.mjs';
import { syncSeat } from './plan-seat.mjs';
import { parseHash } from '../../shell/router.mjs';
import { asking, changeTarget, focused, thinking, ticketName } from './plan-session.mjs';
import { designTree } from './plan-tree.mjs';
import { planIndexContext, planSessionContext } from './plan-context.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const FRESH_MS = 1000;
const POLL_MS = 1500;
const APPROVED_MS = 520;

const state = {
  nav: null,
  model: null,
  key: null,
  data: null,
  at: 0,
  loading: false,
  poll: 0,
  sending: false,
  drawing: new Set(),
  starting: null,
  idea: '',
  reply: '',
  seeded: null,
  target: null,
  whole: false,
  aims: {},
  sent: null,
  ticket: null,
  mtab: null,
  screen: null,
  opened: null,
  listed: null,
  adding: false,
  designerText: '',
  impacting: false,
  lensTick: 0,
  part: null,
  sub: null,
  side: null,
  area: null,
  iview: null,
  openDiff: null,
  askText: '',
  shown: {},
  compare: null,
  swipe: 50,
  uiMenu: false,
  takesView: null,
  foldMenu: false,
  options: null,
  history: false,
  histRev: null,
  histPart: null,
  histData: null,
  histError: '',
  histLoading: false,
  asked: null,
  middle: null,
  edit: null,
  note: '',
  saving: false,
  writes: 0,
  open: new Set(),
  publishing: false,
  pressing: null,
  cutting: false,
  drawingAll: false,
  given: new Map(),
  posting: Promise.resolve(),
  flight: null,
  started: new Set(),
  quick: { title: '', body: '', model: 'Tier 2', unit: '' },
  modelState: modelState('Tier 2'),
  modelError: '',
  quickMade: '',
  quickOpen: false,
  doneOpen: false,
  quickWarnings: [],
  split: false,
  contract: null,
};

async function read(key) {
  const response = await fetch(key ? `/plan?id=${encodeURIComponent(key)}` : '/plan');
  const body = await response.json();
  return response.ok ? body : { error: body.error };
}

async function followStart() {
  const { starting } = state;
  const { sessions = [] } = await read('');
  const made = sessions.find((s) => !starting.known.has(s.id) && s.idea === starting.idea);
  if (made && state.starting === starting) {
    state.starting = null;
    state.nav.go(`#plan/${made.id}`);
  }
}

const drawingNow = () => Boolean(state.data?.mockups?.some((m) => m.running || m.checking));
const waits = () =>
  Boolean(
    state.starting ||
    state.sending ||
    state.impacting ||
    state.cutting ||
    state.publishing ||
    state.given.size > 0 ||
    state.data?.publishing ||
    state.data?.impactRunning ||
    state.data?.cascade?.state === 'running' ||
    (state.data?.decisions && thinking(state.data)) ||
    drawingNow(),
  );

export function withAnswers(session, given) {
  if (given.size === 0 || !Array.isArray(session?.decisions)) {
    return session;
  }
  const decisions = session.decisions.map((d) =>
    given.has(d.id) && d.status !== 'settled'
      ? Object.assign({}, d, { status: 'settled', answer: given.get(d.id) })
      : d,
  );
  const left = decisions.some((d) => d.status !== 'settled');
  return Object.assign({}, session, { decisions, error: null, state: left ? session.state : 'thinking' });
}

function outdate() {
  state.writes += 1;
  state.at = 0;
}

async function load() {
  const { key, writes } = state;
  if (state.loading) {
    return;
  }
  state.loading = true;
  let data;
  try {
    if (state.starting) {
      await followStart();
    }
    data = await read(key);
  } catch (error) {
    data = { error: failureOf(error) };
  }
  state.loading = false;
  if (state.writes !== writes || state.pressing) {
    redraw();
    return;
  }
  state.at = Date.now();
  if (state.key === key) {
    state.data = withAnswers(data, state.given);
  }
  redraw();
}

function redraw() {
  if (document.querySelector('#view')?.dataset.view === 'plan') {
    state.nav.redraw();
  }
}

function schedule() {
  clearTimeout(state.poll);
  if (waits()) {
    state.poll = setTimeout(() => {
      state.at = 0;
      redraw();
    }, POLL_MS);
  }
}

const pressedAt = () => {
  const here = document.activeElement?.closest?.('.pf button, .pf-compose');
  return (here ?? document.querySelector('#view [data-accept]'))?.getBoundingClientRect() ?? null;
};

const firstAnswer = (id) => (state.data?.decisions ?? []).some((d) => d.id === id && d.status === 'asking');

async function send(answers) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  const ids = Object.keys(answers);
  const fast = ids.length > 0 && ids.every((id) => firstAnswer(id));
  if (fast) {
    state.flight = { from: pressedAt(), words: ids.map((id) => answers[id]).join(' · ') };
    for (const id of ids) {
      state.given.set(id, answers[id]);
    }
    state.data = withAnswers(state.data, state.given);
  }
  const quick = fast && asking(state.data).length > 0;
  state.sending = !quick;
  state.target = null;
  outdate();
  redraw();
  schedule();
  const { given, nav } = state;
  const posted = state.posting.then(() => nav.post('/plan/answer', { id: key, answers }));
  state.posting = posted;
  const ok = await posted;
  for (const id of ids) {
    given.delete(id);
  }
  if (state.key !== key) {
    return ok;
  }
  state.sending = quick ? state.sending : false;
  outdate();
  redraw();
  return ok;
}

async function ask(comment, ticket) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  schedule();
  const ok = await state.nav.post('/plan/change', { id: key, comment, ticket });
  state.sending = false;
  outdate();
  redraw();
  return ok;
}

async function question(text, rev) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  state.asked = { question: text, rev: rev ?? null };
  redraw();
  schedule();
  const ok = await state.nav.post('/plan/question', { id: key, question: text, rev: rev ?? null });
  state.sending = false;
  state.asked = null;
  outdate();
  redraw();
  return ok;
}

async function designer(text, screen, from = null, branch = false) {
  const { key } = state;
  if (state.sending || state.drawing.has(screen)) {
    return false;
  }
  state.drawing.add(screen);
  state.designerText = '';
  state.screen = screen;
  state.shown = { ...state.shown, [screen]: undefined };
  state.compare = null;
  redraw();
  schedule();
  const take = from && !branch ? takeOf(screen, from) : null;
  const where = from ? Object.assign({ from }, take ? { take } : {}) : {};
  const ok = await state.nav.post('/plan/mockup', { id: key, screen, ask: text, ...where });
  state.drawing.delete(screen);
  outdate();
  redraw();
  return ok;
}

function takeOf(screen, v) {
  const mockup = (state.data?.mockups ?? []).find((m) => m.screen === screen);
  return mockup?.versions?.find((x) => x.version === v)?.take ?? 'A';
}

async function drawUndrawn() {
  const { key } = state;
  if (state.sending) {
    return;
  }
  Object.assign(state, { sending: true, drawingAll: true });
  redraw();
  schedule();
  await state.nav.post('/plan/mockup', { id: key, undrawn: true });
  Object.assign(state, { sending: false, drawingAll: false });
  outdate();
  redraw();
}

async function postPlan(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: state.key, ...body }),
    });
    const reply = await response.json().catch(() => ({}));
    return response.ok ? { reply } : { error: refusalWords(reply.error) };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

async function lensPost(path, body, flag = 'saving') {
  const { key } = state;
  if (state[flag]) {
    return;
  }
  state[flag] = true;
  state.note = '';
  redraw();
  schedule();
  const { error } = await postPlan(path, body);
  if (state.key !== key) {
    return;
  }
  state[flag] = false;
  state.note = error ?? '';
  outdate();
  redraw();
  return !error;
}

const pause = (ms) =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

const HERE = { part: null, sub: null, history: false, openDiff: null, uiMenu: false };

async function press(words, run, doing = 'Approving…') {
  const { key } = state;
  if (state.pressing) {
    return;
  }
  Object.assign(state, { pressing: { words: doing }, note: '' });
  redraw();
  const { reply, error } = await run();
  if (state.key !== key) {
    return;
  }
  if (error) {
    Object.assign(state, { pressing: null, note: error });
    outdate();
    redraw();
    return;
  }
  state.pressing = { words, done: true };
  redraw();
  await pause(APPROVED_MS);
  if (state.key !== key) {
    return;
  }
  Object.assign(state, HERE, { pressing: null, data: reply });
  tabTo();
  outdate();
  follow();
  redraw();
}

const NEXT_TURN = {
  impact: () => impact(''),
  draw: () => drawUndrawn(),
  cut: () => cut(),
};

function follow() {
  const turn = turnAfter(state.data);
  if (turn) {
    void NEXT_TURN[turn]();
  }
}

const cut = () => lensPost('/plan/tickets', {}, 'cutting');

const approveScope = () => press('Approved', () => postPlan('/plan/scope', { on: true }));

const sayShows = (shows) => press('Saved', () => postPlan('/plan/shows', { shows }), 'Saving…');

const approvePart = (lens) => press('Approved', () => postPlan('/plan/signoff', { lens, on: true }));

async function approveEach(screens) {
  const [screen, ...rest] = screens;
  if (!screen) {
    return postPlan('/plan/signoff', { lens: 'ui', on: true });
  }
  const mockup = state.data.mockups.find((m) => m.screen === screen.id);
  const version = state.shown[screen.id] ?? defaultShown(mockup);
  const out = await postPlan('/plan/approve', { screen: screen.id, version });
  return out.error ? out : approveEach(rest);
}

function approveDrawings() {
  const { screens = [], mockups = [] } = state.data;
  const left = screens.filter(({ id }) => !approvedNow(mockups.find((m) => m.screen === id)));
  return press('Approved', () => approveEach(left));
}

async function takeBack(part) {
  const [path, body] = part === 'spec' ? ['/plan/scope', {}] : ['/plan/signoff', { lens: part }];
  if (await lensPost(path, { ...body, on: false })) {
    Object.assign(state, HERE);
    tabTo();
    redraw();
  }
}

async function impact(wanted) {
  state.designerText = '';
  return lensPost('/plan/impact', { ask: wanted }, 'impacting');
}

async function addScreen(screen) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  state.adding = false;
  redraw();
  schedule();
  await state.nav.post('/plan/screen', { id: key, screen });
  state.sending = false;
  outdate();
  redraw();
}

async function fix(ticket) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  schedule();
  await state.nav.post('/plan/fix', { id: key, ...(ticket && { ticket }) });
  state.sending = false;
  outdate();
  redraw();
}

async function start() {
  const idea = state.idea.trim();
  if (!idea || state.starting) {
    return;
  }
  const starting = { idea, known: new Set((state.data?.sessions ?? []).map((s) => s.id)) };
  state.starting = starting;
  redraw();
  schedule();
  const ok = await state.nav.post('/plan', { idea });
  if (ok) {
    state.idea = '';
  }
  if (state.starting === starting) {
    if (ok) {
      await followStart();
    }
    state.starting = null;
  }
  outdate();
  redraw();
}

export function accept() {
  const cards = [...document.querySelectorAll('#view [data-accept]')];
  const card = document.activeElement?.closest('[data-question]');
  const choice = card ? card.querySelector('[data-accept]') : cards[0];
  if (!choice || choice.disabled) {
    return false;
  }
  choice.click();
  return true;
}

const focusReply = () => {
  document.querySelector('#plan-reply')?.focus();
};

function answerBoxFocus(id) {
  state.target = id;
  redraw();
  setTimeout(focusReply, 50);
}

async function write(run) {
  if (state.publishing) {
    return;
  }
  state.publishing = true;
  redraw();
  try {
    await run();
  } finally {
    state.publishing = false;
    outdate();
    redraw();
  }
}

function delegate(parent, then) {
  openDelegate(parent, {
    model: () => state.model,
    done: () => {
      state.started.add(parent);
      redraw();
      then();
    },
  });
}

const publish = async (id, withoutMockups = false) =>
  write(() => state.nav.post('/plan/publish', { id, confirm: true, ...(withoutMockups ? { withoutMockups } : {}) }));

const quick = async () =>
  write(async () => {
    state.quickMade = '';
    if (await state.nav.post('/ticket/quick', { ...state.quick, confirm: true })) {
      state.quickMade = `Created "${state.quick.title.trim()}" on the board.`;
      Object.assign(state.quick, { title: '', body: '', unit: '' });
      state.quickWarnings = [];
    }
  });

const QUICK_WARN_MS = 400;
let quickTimer = 0;
let quickAsked = 0;

function settleQuickModel(failed) {
  if (!state.modelState.pending) {
    return;
  }
  state.modelState = failed ? revertModel(state.modelState, failed) : confirmModel(state.modelState);
  state.quick.model = state.modelState.value;
  state.modelError = failed ?? '';
}

function warnQuick() {
  clearTimeout(quickTimer);
  quickTimer = setTimeout(async () => {
    const asked = ++quickAsked;
    const { title, body, model, unit } = state.quick;
    let warnings = [];
    let failed = null;
    try {
      const headers = { 'content-type': 'application/json' };
      const response = await fetch('/ticket/warnings', {
        method: 'POST',
        headers,
        body: JSON.stringify({ title, body, model, unit }),
      });
      warnings = response.ok ? ((await response.json()).warnings ?? []) : [];
      failed = response.ok ? null : `The planned model was not accepted (${response.status}).`;
    } catch (error) {
      warnings = [];
      failed = failureOf(error);
    }
    if (asked === quickAsked) {
      settleQuickModel(failed);
      state.quickWarnings = warnings;
      redraw();
    }
  }, QUICK_WARN_MS);
}

function show(middle, id) {
  Object.assign(state, { middle, ticket: id, whole: false });
  redraw();
}

function dropNote({ draft, changed }, ticket) {
  const gone = draft.dropped.find((t) => t.id === ticket);
  const names = changed.map((id) => draft.tickets.find((t) => t.id === id)?.title ?? id);
  const more = names.length > 0 ? ` Removed from the blockers of: ${names.join(', ')}.` : '';
  return `Dropped "${gone?.title ?? ticket}".${more}`;
}

async function change(body) {
  const { key } = state;
  if (state.saving) {
    return;
  }
  state.saving = true;
  state.note = '';
  redraw();
  let reply;
  try {
    const response = await fetch('/plan/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: key, ...body }),
    });
    reply = await response.json();
    reply = response.ok ? reply : { error: reply.error };
  } catch (error) {
    reply = { error: failureOf(error) };
  }
  state.saving = false;
  if (state.key !== key) {
    return;
  }
  if (reply.error && state.edit && body.edit) {
    state.edit.error = reply.error;
  } else if (reply.error) {
    state.note = reply.error;
  } else {
    state.data = reply;
    state.edit = body.edit ? null : state.edit;
    state.note = body.drop ? dropNote(reply, body.ticket) : '';
  }
  outdate();
  redraw();
}

function edit(id, section) {
  Object.assign(state, { middle: 'ticket', ticket: id, edit: { id, section }, note: '' });
  redraw();
}

function cancel() {
  state.edit = null;
  redraw();
}

const ui = {
  state,
  send,
  ask,
  fix,
  start,
  publish,
  delegate,
  quick,
  warnQuick,
  show,
  edit,
  cancel,
  change,
  outdate,
  mapTicket: (ticket, drop) => lensPost('/plan/map-ticket', { ticket, drop }),
  redraw,
  other: answerBoxFocus,
  aimTo,
  wire: (part, go) => goes.set(part, go),
};

function mockupActions(data) {
  const mine = (patch) => {
    Object.assign(state, patch);
    redraw();
  };
  return {
    id: state.key,
    selected: state.screen === '' ? null : (state.screen ?? data.screens?.[0]?.id ?? null),
    tab: state.mtab,
    opened: state.opened,
    listed: state.listed,
    adding: state.adding,
    sending: state.sending,
    impacting: state.impacting,
    saving: state.saving,
    note: state.note,
    text: state.designerText,
    tree: () => designTree(ui, data),
    select: (screen) => {
      const now = state.screen === '' ? null : (state.screen ?? data.screens?.[0]?.id ?? null);
      mine({ screen: now === screen ? '' : screen });
    },
    tabTo: (mtab) => mine({ mtab }),
    open: (screen, v) => mine({ opened: { screen, v }, screen }),
    close: () => mine({ opened: null }),
    versions: (screen) => mine({ listed: state.listed === screen ? null : screen }),
    type: (text) => {
      state.designerText = text;
    },
    send: designer,
    draw: (screen) => designer('', screen),
    drawUndrawn,
    openScreen: () => mine({ adding: true }),
    cancelScreen: () => mine({ adding: false }),
    addScreen,
    impact,
    signoff: (lens, on) => lensPost('/plan/signoff', { lens, on }),
    choose: (decision, option) => lensPost('/plan/choose', { decision, option }),
    refresh: () => mine({ lensTick: state.lensTick + 1 }),
  };
}

export function nextPart() {
  const next = document.querySelector('#view [data-item="next"]');
  if (!next || next.disabled) {
    return false;
  }
  next.click();
  return true;
}

function chatAt(host) {
  const active = document.activeElement;
  const turns = host?.querySelector('.pf-turns');
  const mark = host?.contains(active) ? active.dataset?.item : null;
  return {
    mark,
    at: mark && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null,
    top: turns?.scrollTop ?? 0,
    last: turns?.lastElementChild?.textContent ?? null,
  };
}

function chatBack(host, was) {
  const turns = host?.querySelector('.pf-turns');
  if (turns) {
    turns.scrollTop = was.last === turns.lastElementChild?.textContent ? was.top : turns.scrollHeight;
  }
  const again = was.mark ? host.querySelector(`[data-item="${CSS.escape(was.mark)}"]`) : null;
  again?.focus({ preventScroll: true });
  if (again && was.at && 'setSelectionRange' in again) {
    again.setSelectionRange(...was.at);
  }
}

function dockNow() {
  const { data, key } = state;
  const host = document.querySelector('#view .plan-chat');
  if (host && key && data?.decisions) {
    const was = chatAt(host);
    host.replaceChildren(planDock(data, frameActions(data)).el);
    chatBack(host, was);
  }
}

const goes = new Map();

const fullName = ({ name, title }) => (!title || title.includes(name) ? (title ?? name) : `${name} (${title})`);

function aimTo(part, one) {
  state.aims = { ...state.aims, [part]: one ? { name: one.name, full: fullName(one) } : null };
  dockNow();
}

function unaim(part) {
  const go = goes.get(part);
  if (go) {
    go(null);
  } else {
    aimTo(part, null);
  }
}

const aimed = (part, text) => {
  const about = state.aims[part]?.full;
  return about ? `About "${about}": ${text}` : text;
};

function askTurn(part, selected, from, text, data) {
  const open = part === 'interview' ? focused(ui, data) : null;
  if (open) {
    return send({ [open.id]: text });
  }
  if (part === 'interview' || part === 'idea') {
    return ask(text, null);
  }
  if (part === 'history') {
    return question(text, selected);
  }
  if (part === 'spec') {
    return ask(aimed('spec', text), null);
  }
  if (part === 'tickets') {
    return ask(text, changeTarget(ui, data));
  }
  if (part === 'ui' && selected) {
    return designer(text, selected, from);
  }
  return impact(`On the ${partName(part)} lens: ${aimed(part, text)}`);
}

function sentAbout(part, data) {
  const ticket = part === 'tickets' ? changeTarget(ui, data) : null;
  return ticket ? ticketName(data, ticket) : (state.aims[part]?.name ?? null);
}

async function askSend(part, selected, from = null) {
  const text = state.askText.trim();
  const { data, key } = state;
  if (!text || state.sending || state.impacting || !data) {
    return;
  }
  state.askText = '';
  state.sent = { part, about: sentAbout(part, data), text };
  const ok = await askTurn(part, selected, from, text, data);
  state.sent = null;
  redraw();
  dockNow();
  if (ok === false && state.key === key && !state.askText) {
    state.askText = text;
    redraw();
    dockNow();
  }
}

function scrollTo(sub) {
  setTimeout(() => {
    const at =
      document.querySelector(`#view [data-anchor="${sub}"]`) ??
      document.querySelector(`#view [data-screen="${sub}"]`) ??
      document.getElementById(`ui-lens-${sub}`);
    at?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, 50);
}

const LOW = 0.55;

function showPage() {
  setTimeout(() => {
    const page = document.querySelector('#view .pf-seat .pc-page');
    const top = page?.getBoundingClientRect().top ?? 0;
    const low = top > globalThis.innerHeight * LOW;
    if (page && (top < 0 || low || page.closest('.ui')?.getBoundingClientRect().top > top)) {
      page.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }, 120);
}

async function loadCompare() {
  const { key, histRev: rev } = state;
  const at = state.data?.rev ?? 0;
  if (!rev || state.histLoading) {
    return;
  }
  state.histLoading = true;
  let data = null;
  let error = '';
  try {
    const response = await fetch(`/plan/compare?id=${encodeURIComponent(key)}&rev=${rev}`);
    const body = await response.json().catch(() => ({}));
    data = response.ok ? body : null;
    error = response.ok ? '' : refusalWords(body.error);
  } catch (e) {
    error = failureOf(e);
  }
  state.histLoading = false;
  if (state.key !== key || state.histRev !== rev) {
    return;
  }
  Object.assign(state, { histData: data ? { ...data, at } : null, histError: error });
  redraw();
}

function askFocus(text = null) {
  setTimeout(() => {
    const box = document.querySelector('#plan-ask');
    if (box && text !== null) {
      box.value = text;
    }
    box?.focus();
  }, 50);
}

function openBuild(parent) {
  state.nav.go(`#feature/${parent}`);
}

function started(parent) {
  const feature = state.model?.features?.find((one) => one.n === parent);
  return state.started.has(parent) || (feature?.tickets ?? []).some((t) => t.run || t.status === 'Done');
}

function frameActions(data) {
  const base = mockupActions(data);
  if (state.history && state.histRev && state.histData && state.histData.at !== data.rev) {
    void loadCompare();
  }
  const mine = (patch) => {
    Object.assign(state, patch);
    if (Object.hasOwn(patch, 'part')) {
      tabTo();
    }
    redraw();
  };
  return {
    ...base,
    shell: true,
    model: () => state.model,
    ui: { ...ui, other: () => askFocus() },
    part: state.part,
    sub: state.sub,
    side: state.side,
    area: state.area,
    iview: state.iview,
    openDiff: state.openDiff,
    askText: state.askText,
    aims: state.aims,
    sent: state.sent,
    unaim,
    publishing: state.publishing,
    pressing: state.pressing && { words: state.pressing.words, done: Boolean(state.pressing.done) },
    stamped: state.pressing?.done && state.pressing.words === 'Approved' ? true : undefined,
    cutting: state.cutting,
    drawingAll: state.drawingAll,
    approveScope,
    sayShows,
    approvePart,
    approveDrawings,
    takeBack,
    cut,
    started,
    startBuild: (parent) => delegate(parent, () => openBuild(parent)),
    openBuild,
    focusScreen: state.screen,
    shown: state.shown,
    compare: state.compare,
    swipe: state.swipe,
    uiMenu: state.uiMenu,
    history: state.history,
    histRev: state.histRev,
    histPart: state.histPart,
    histData: state.histData,
    histError: state.histError,
    asked: state.asked,
    pick: (part, sub, screen) => {
      const at = screen ? { screen, compare: null, opened: null } : {};
      const picked = { part, sub: sub ?? null, openDiff: null, uiMenu: false, history: false };
      mine({ ...picked, ...at, ...(part === state.part ? {} : { area: null }) });
      if (screen ?? sub) {
        scrollTo(screen ?? sub);
      }
    },
    sideTo: (side) => mine({ side: state.side === side && side !== 'signoff' ? null : side }),
    areaTo: (area) => mine({ area }),
    iviewTo: (iview) => mine({ iview }),
    diffTo: (openDiff) => mine({ openDiff }),
    askType: (text) => {
      state.askText = text;
    },
    askSend: (part, selected = base.selected, from = null) => askSend(part, selected, from),
    restore: (body) => lensPost('/plan/restore', body),
    cascade: (yes) => lensPost('/plan/cascade', { accept: yes }),
    historyOpen: (rev = null, part = null) => {
      mine({ history: true, histRev: rev, histPart: part, histData: null, histError: '' });
      void loadCompare();
    },
    histPick: (rev) => {
      mine({ histRev: rev, histData: null, histError: '' });
      void loadCompare();
    },
    histFilter: (histPart) => mine({ histPart }),
    historyClose: () => mine({ history: false }),
    rowTo: (sub, screen, name = null) => {
      mine({
        sub,
        screen: screen ?? state.screen,
        aims: { ...state.aims, ui: name ? { name, full: name } : null },
        adding: false,
        uiMenu: false,
        compare: null,
        opened: null,
      });
      showPage();
    },
    focus: (screen) => mine({ screen, uiMenu: false, compare: null, opened: null }),
    showV: (screen, v) => mine({ shown: { ...state.shown, [screen]: v }, compare: null, opened: null }),
    compareTo: (screen, a) => mine({ compare: a ? { screen, a } : null, opened: null }),
    swipeSet: (at) => {
      state.swipe = at;
    },
    menuTo: (uiMenu) => mine({ uiMenu }),
    redraw: (screen, from, text) => void designer(text, screen, from),
    askOpen: () => askFocus(),
    approve: (screen, version) => lensPost('/plan/approve', { screen, version }),
    save: (screen, checks) => lensPost('/plan/checks', { screen, checks }),
    restoreVersion: (screen, v) => lensPost('/plan/mockup/restore', { screen, v }),
    branch: (screen, v) => {
      const text = state.askText.trim();
      if (!text) {
        mine({ note: 'Say in the ask bar what the new take tries, then Branch.' });
        askFocus();
        return;
      }
      Object.assign(state, { askText: '', note: '' });
      void designer(text, screen, v, true);
    },
    takesView: state.takesView,
    foldMenu: state.foldMenu,
    options: state.options,
    takesTo: (screen, patch) => {
      const now = state.takesView?.screen === screen ? state.takesView : { screen, mode: 'side' };
      const pick = patch.pick ? { ...now.pick, ...patch.pick } : now.pick;
      mine({ takesView: { ...now, off: false, ...patch, pick }, opened: null, compare: null });
    },
    foldMenuTo: (foldMenu) => mine({ foldMenu }),
    foldTake: (screen, take, folded) => {
      state.foldMenu = false;
      void lensPost('/plan/mockup/fold', { screen, take, folded });
    },
    continueWith: (screen, take, v) => {
      Object.assign(state, {
        shown: { ...state.shown, [screen]: v },
        takesView: { screen, mode: 'side', off: true },
        opened: null,
      });
      void lensPost('/plan/mockup/fold', { screen, keep: take });
    },
    stopTake: (screen) => lensPost('/plan/mockup/stop', { screen }),
    optionsTo: (screen) => mine({ options: screen ? { screen, n: null, from: 'shown', hints: [] } : null }),
    optionsSet: (patch) => mine({ options: { ...state.options, ...patch } }),
    optionsType: (i, text) => {
      if (state.options) {
        const hints = [...(state.options.hints ?? [])];
        hints[i] = text;
        state.options = { ...state.options, hints };
      }
    },
    drawTakes: (screen, { n, from, hints }) => {
      Object.assign(state, {
        options: null,
        takesView: { screen, mode: 'side' },
        shown: { ...state.shown, [screen]: undefined },
        compare: null,
      });
      const takes = Array.from({ length: n }, (_, i) => ({ hint: String(hints?.[i] ?? '').trim() }));
      void lensPost('/plan/mockup', { screen, takes, from }, 'sending');
    },
    prefill: (screen, text) => {
      mine({ askText: text, screen, aims: { ...state.aims, ui: null } });
      askFocus(text);
    },
    create: () => void publish(state.key),
  };
}

const TABS = new Set(STATION_IDS);

function tabFrom() {
  const { query } = parseHash(globalThis.location?.hash ?? '');
  if (TABS.has(query.tab) && !query.auto && query.tab !== state.part) {
    Object.assign(state, { part: query.tab, sub: null, history: false });
  }
}

function settlePart() {
  const { part, data } = state;
  if (part && data?.decisions && (part === nowOf(data) || stationFor(data, part) !== part)) {
    state.part = null;
    tabTo();
  }
}

function tabTo() {
  const { hash } = globalThis.location ?? {};
  const part = state.data?.decisions ? stationFor(state.data, state.part) : null;
  if (!state.key || !TABS.has(part) || !hash) {
    return;
  }
  const [path, search = ''] = hash.split('?', 2);
  const now = new URLSearchParams(search);
  if (now.get('tab') === part && now.has('auto') === !state.part) {
    return;
  }
  const next = now.get('tab') === part ? now : new URLSearchParams({ tab: part });
  next.delete('auto');
  if (!state.part) {
    next.set('auto', 'on');
  }
  history.replaceState(null, '', `${path}?${next}`);
}

function parts() {
  const { data, key } = state;
  const fx = key && data?.decisions ? frameActions(data) : null;
  if (!data) {
    return [h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'Reading the plan sessions.')];
  }
  if (data.error && !data.decisions) {
    return [
      h(
        'p',
        { class: 'banner', 'data-tone': 'red', role: 'alert' },
        data.error,
        ' ',
        h('a', { href: '#plan' }, 'All sessions'),
      ),
    ];
  }
  if (!key) {
    return [index(ui, data.sessions ?? [])];
  }
  return fx
    ? [
        h(
          'div',
          { class: 'plan-focus plan-whole' },
          planFrame(data, fx),
          h('div', { class: 'plan-chat' }, planDock(data, fx).el),
        ),
      ]
    : [h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'Reading the plan session.')];
}

function seed(query) {
  const idea = seedIdea(query);
  if (idea !== null && idea !== state.seeded) {
    state.idea = idea;
  }
  state.seeded = idea;
}

function land(el) {
  const { flight } = state;
  state.flight = null;
  if (flight) {
    fly(flight.from, flight.words, el.querySelector('[data-land]'));
  }
  const card = el.querySelector('.pf-q[data-status="asking"]');
  const asked = card ? `${state.key}:${card.dataset.question}` : null;
  if (asked && state.dealt?.startsWith(`${state.key}:`) && asked !== state.dealt) {
    deal(card);
  }
  state.dealt = asked ?? state.dealt;
}

export function render(el, model, nav) {
  state.nav = nav;
  state.model = model;
  seed(nav.query);
  const key = nav.arg ?? '';
  if (key !== state.key) {
    Object.assign(state, { key, data: null, at: 0, reply: '', target: null, ticket: null, middle: null, whole: false });
    Object.assign(state, { screen: null, opened: null, listed: null, adding: false, designerText: '' });
    Object.assign(state, { edit: null, note: '', saving: false });
    Object.assign(state, { part: null, sub: null, side: null, area: null, iview: null, openDiff: null, askText: '' });
    Object.assign(state, { shown: {}, compare: null, swipe: 50, uiMenu: false });
    Object.assign(state, { takesView: null, foldMenu: false, options: null, aims: {} });
    Object.assign(state, { history: false, histRev: null, histPart: null, histData: null, histError: '' });
    state.sending = false;
    state.loading = false;
    Object.assign(state, { impacting: false, cutting: false, drawingAll: false, pressing: null, flight: null });
    Object.assign(state, { given: new Map(), posting: Promise.resolve() });
  }
  tabFrom();
  settlePart();
  const session = state.data && !state.data.error ? state.data : null;
  petSees('plan', key ? planSessionContext({ session, part: state.part }) : planIndexContext(session?.sessions));
  if (!state.pressing && Date.now() - state.at >= FRESH_MS) {
    void load();
  }
  schedule();
  const busy = [
    state.sending,
    Boolean(state.starting),
    state.publishing,
    [state.pressing, state.cutting, state.drawingAll],
    key && state.data?.published ? started(state.data.published.parent) : null,
    state.quickMade,
    state.quickOpen,
    state.doneOpen,
    [...state.started],
    key ? null : indexSeen(model),
  ];
  const { id, tab, rev, error } = state.edit ?? {};
  const edits = [id, tab, rev, error, state.note, state.saving];
  const seen = JSON.stringify([
    key,
    state.data,
    busy,
    state.target,
    state.ticket,
    state.whole,
    state.middle,
    [state.mtab, state.screen, state.opened, state.listed, state.adding, state.impacting, state.lensTick],
    [state.part, state.sub, state.side, state.area, state.iview, state.openDiff],
    [state.shown, state.compare, state.uiMenu],
    [state.takesView, state.foldMenu, state.options && { ...state.options, hints: null }],
    [state.history, state.histRev, state.histPart, state.histData, state.histError, state.asked],
    edits,
    state.quickWarnings,
    state.modelState,
    state.modelError,
    pipelineUnits(redraw),
  ]);
  if (el.querySelector(':scope > .plan')?.dataset.seen === seen) {
    syncSeat();
    return;
  }
  const was = chatAt(el.querySelector('.plan-chat'));
  const next = h('div', { class: key ? 'plan session' : 'plan', 'data-seen': seen, 'data-key': key }, ...parts());
  const old = el.querySelector(':scope > .plan');
  if (old?.dataset.key === key && old.querySelector('.pf') && next.querySelector('.pf')) {
    renewFrame(old.querySelector('.pf'), next.querySelector('.pf'));
    old.querySelector('.plan-chat').replaceWith(next.querySelector('.plan-chat'));
    old.dataset.seen = seen;
  } else {
    el.replaceChildren(next);
  }
  tabTo();
  land(el);
  chatBack(el.querySelector('.plan-chat'), was);
  const log = el.querySelector('.focus-log');
  if (log) {
    log.scrollTop = log.scrollHeight;
  }
}
