import { openDelegate } from '../feature/delegate.mjs';
import { h } from '../../shell/dom.mjs';
import { seedIdea } from '../codebase/health-quality.mjs';
import { confirmCreate, preview } from './plan-draft.mjs';
import { index, indexSeen } from './plan-index.mjs';
import { confirmModel, modelState, revertModel } from './plan-model.mjs';
import { pipelineUnits } from './plan-ticket.mjs';
import { planDock, planFrame } from './plan-frame.mjs';
import { gateOf, partName } from './plan-rail.mjs';
import { mockupsLeft } from './plan-lenses.mjs';
import { syncSeat } from './plan-seat.mjs';
import { parseHash } from '../../shell/router.mjs';
import { planHead } from './plan-shell.mjs';
import { asking, changeTarget, outline, thinking, ticketName } from './plan-session.mjs';
import { designTree } from './plan-tree.mjs';
import { planIndexContext, planSessionContext } from './plan-context.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const FRESH_MS = 1000;
const POLL_MS = 1500;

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
  step: null,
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
    state.data?.impactRunning ||
    state.data?.cascade?.state === 'running' ||
    (state.data?.decisions && thinking(state.data)) ||
    drawingNow(),
  );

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
  if (state.writes !== writes) {
    redraw();
    return;
  }
  state.at = Date.now();
  if (state.key === key) {
    state.data = data;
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

async function send(answers) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  schedule();
  const ok = await state.nav.post('/plan/answer', { id: key, answers });
  state.sending = false;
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
  state.sending = true;
  redraw();
  schedule();
  await state.nav.post('/plan/mockup', { id: key, undrawn: true });
  state.sending = false;
  outdate();
  redraw();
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
  let error = null;
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: key, ...body }),
    });
    error = response.ok ? null : refusalWords((await response.json().catch(() => ({}))).error);
  } catch (e) {
    error = failureOf(e);
  }
  state[flag] = false;
  if (state.key !== key) {
    return;
  }
  state.note = error ?? '';
  outdate();
  redraw();
  return !error;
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
  const focused = document.activeElement?.closest('[data-question]');
  const choice = focused ? focused.querySelector('[data-accept]') : cards[0];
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

function delegate(parent, then = () => {}) {
  openDelegate(parent, {
    model: () => state.model,
    done: () => {
      state.started.add(parent);
      redraw();
      then();
    },
  });
}

const publish = async (id, andDelegate = false, withoutMockups = false) =>
  write(async () => {
    if (
      (await state.nav.post('/plan/publish', { id, confirm: true, ...(withoutMockups ? { withoutMockups } : {}) })) &&
      andDelegate
    ) {
      const { published } = await read(id);
      delegate(published.parent, () => state.nav.go('#map'));
    }
  });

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

const STEP_PART = { grill: 'interview', spec: 'spec', review: null, tickets: 'tickets', start: 'tickets' };
const PART_STEP = { interview: 'grill', spec: 'spec', tickets: 'tickets' };

const PART_KEY = 'delamain.plan.part';

function keptPart(key) {
  try {
    return JSON.parse(globalThis.sessionStorage?.getItem(PART_KEY) ?? '{}')[key] ?? null;
  } catch {
    return null;
  }
}

function keepPart() {
  try {
    const all = JSON.parse(globalThis.sessionStorage?.getItem(PART_KEY) ?? '{}');
    globalThis.sessionStorage?.setItem(PART_KEY, JSON.stringify({ ...all, [state.key]: state.part }));
  } catch {
    globalThis.sessionStorage?.removeItem(PART_KEY);
  }
}

function stepTo(step) {
  const framed = state.data?.draft ? { part: STEP_PART[step], sub: null, history: false } : {};
  Object.assign(state, { step, ...framed });
  keepPart();
  redraw();
}

const ui = {
  state,
  stepTo,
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
  const head = () => planHead(ui, data);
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
    head,
    tree: () => designTree(ui, data),
    outline: (...more) => outline(data, ...more),
    preview: () => (data.draft ? preview(ui, data) : null),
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
  const open = part === 'interview' ? asking(data)[0] : null;
  if (open) {
    return send({ [open.id]: text });
  }
  if (part === 'interview') {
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

function showPage() {
  setTimeout(() => {
    const page = document.querySelector('#view .pf-seat .pc-page');
    const top = page?.getBoundingClientRect().top ?? 0;
    if (page && (top < 0 || page.closest('.ui')?.getBoundingClientRect().top > top)) {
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

function frameActions(data) {
  const base = mockupActions(data);
  if (state.history && state.histRev && state.histData && state.histData.at !== data.rev) {
    void loadCompare();
  }
  const mine = (patch) => {
    Object.assign(state, patch);
    if (Object.hasOwn(patch, 'part')) {
      keepPart();
      tabTo(state.part);
    }
    redraw();
  };
  return {
    ...base,
    shell: true,
    model: () => state.model,
    ui: { ...ui, other: () => askFocus() },
    part: state.part ?? (data.published ? 'tickets' : null),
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
      const picked = { part, sub, openDiff: null, uiMenu: false, history: false, step: PART_STEP[part] ?? 'review' };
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
    create: () => {
      const here = !state.history && (state.part ?? (data.published ? 'tickets' : null)) === 'tickets';
      if (here) {
        confirmCreate(ui, data);
      } else if (signedAll(data)) {
        mine({ step: 'tickets', part: 'tickets', sub: null, history: false });
      }
    },
  };
}

const signedAll = (data) => {
  const gate = gateOf(data);
  return gate.signed === gate.of && mockupsLeft(data).length === 0;
};

const TABS = new Set(['interview', 'code', 'story', 'ui', 'spec', 'tickets']);

function tabFrom() {
  const { query } = parseHash(globalThis.location?.hash ?? '');
  if (TABS.has(query.tab) && !query.auto && query.tab !== state.part) {
    Object.assign(state, { part: query.tab, sub: null, history: false, step: PART_STEP[query.tab] ?? 'review' });
    keepPart();
  }
}

function tabTo(part) {
  const { hash } = globalThis.location ?? {};
  if (!state.key || !TABS.has(part) || !hash) {
    return;
  }
  const [path, search = ''] = hash.split('?', 2);
  const now = new URLSearchParams(search);
  if (now.get('tab') !== part || now.has('auto') !== !state.part) {
    history.replaceState(null, '', `${path}?tab=${part}${state.part ? '' : '&auto=on'}`);
  }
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

export function render(el, model, nav) {
  state.nav = nav;
  state.model = model;
  seed(nav.query);
  const key = nav.arg ?? '';
  if (key !== state.key) {
    Object.assign(state, { key, data: null, at: 0, reply: '', target: null, ticket: null, middle: null, whole: false });
    Object.assign(state, { step: null, screen: null, opened: null, listed: null, adding: false, designerText: '' });
    Object.assign(state, { edit: null, note: '', saving: false });
    Object.assign(state, { part: null, sub: null, side: null, area: null, iview: null, openDiff: null, askText: '' });
    Object.assign(state, { shown: {}, compare: null, swipe: 50, uiMenu: false });
    Object.assign(state, { takesView: null, foldMenu: false, options: null, aims: {} });
    Object.assign(state, { history: false, histRev: null, histPart: null, histData: null, histError: '' });
    state.sending = false;
    state.loading = false;
    state.part = keptPart(key);
  }
  tabFrom();
  const session = state.data && !state.data.error ? state.data : null;
  petSees('plan', key ? planSessionContext({ session, part: state.part }) : planIndexContext(session?.sessions));
  if (Date.now() - state.at >= FRESH_MS) {
    void load();
  }
  schedule();
  const busy = [
    state.sending,
    Boolean(state.starting),
    state.publishing,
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
    [state.step, state.mtab, state.screen, state.opened, state.listed, state.adding, state.impacting, state.lensTick],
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
  el.replaceChildren(h('div', { class: key ? 'plan session' : 'plan', 'data-seen': seen }, ...parts()));
  tabTo(el.querySelector('.pf')?.dataset.part);
  chatBack(el.querySelector('.plan-chat'), was);
  const log = el.querySelector('.focus-log');
  if (log) {
    log.scrollTop = log.scrollHeight;
  }
}
