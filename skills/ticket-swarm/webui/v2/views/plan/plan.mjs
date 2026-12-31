import { openDelegate } from '../feature/delegate.mjs';
import { h } from '../../shell/dom.mjs';
import { seedIdea } from '../codebase/health-quality.mjs';
import { index, indexSeen } from './plan-index.mjs';
import { confirmModel, modelState, revertModel } from './plan-model.mjs';
import { pipelineUnits } from './plan-ticket.mjs';
import { agentFoot, agentPart, agentSees, planDock, planFrame } from './plan-frame.mjs';
import { planAgents } from './plan-agents.mjs';
import { partName } from './plan-rail.mjs';
import { syncPeek } from './plan-peek.mjs';
import { approvedNow, defaultShown } from './plan-takes.mjs';
import { deal, fly, renewFrame, still } from './plan-travel.mjs';
import { nowOf, STATION_IDS, stationFor, stationsOf, turnAfter } from '../../../plan/plan-stations.mjs';
import { syncSeat } from './plan-seat.mjs';
import { parseHash } from '../../shell/router.mjs';
import { answerText, changeTarget, thinking, ticketName } from './plan-session.mjs';
import { cardOf, followsOf, freshDeck, keyCard, movesOf } from './plan-ask.mjs';
import { stationWords } from './plan-track.mjs';
import { fieldBox, filesOf, plannerBox, seatDock, startBox, startPlanner } from './plan-box.mjs';
import { answerKeys } from './plan-keys.mjs';
import { inTextField } from '../../shell/keys.mjs';
import { sideOf } from '../../shell/side-grip.mjs';
import { planIndexContext, planSessionContext } from './plan-context.mjs';
import { plansNow, seePlan } from '../../shell/plan-feed.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const FRESH_MS = 1000;
const POLL_MS = 1500;
const APPROVED_MS = 520;
const VIEWS_MS = 3000;
const SURE_MS = 5000;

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
  idea: null,
  chosen: {},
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
  openDiff: null,
  deck: freshDeck(),
  asks: [],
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
  middle: null,
  edit: null,
  note: '',
  saving: false,
  stay: null,
  writes: 0,
  open: new Set(),
  publishing: false,
  pressing: null,
  cutting: false,
  drawingAll: false,
  viewing: null,
  oldSure: false,
  sureTimer: 0,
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
  landed: null,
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
    state.asks.length > 0 ||
    state.data?.asked?.length > 0 ||
    drawingNow(),
  );

export function withAnswers(session, given) {
  if (given.size === 0 || !Array.isArray(session?.decisions)) {
    return session;
  }
  const changed = session.decisions.filter(
    (d) => d.status === 'settled' && given.has(d.id) && d.answer !== given.get(d.id),
  );
  const again = new Set(changed.flatMap((d) => followsOf(session, d.id).map((one) => one.id)));
  const decisions = session.decisions.map((d) => {
    if (given.has(d.id)) {
      const answer = given.get(d.id);
      const moved = d.status === 'settled' && d.answer !== answer;
      return Object.assign({}, d, { status: 'settled', answer, again: undefined, changed: moved || d.changed });
    }
    return again.has(d.id) ? Object.assign({}, d, { status: 'locked', answer: null, again: true }) : d;
  });
  const goesOn = again.size === 0 && decisions.some((d) => d.status !== 'settled');
  return Object.assign({}, session, { decisions, error: null, state: goesOn ? session.state : 'thinking' });
}

function outdate() {
  state.writes += 1;
  state.at = 0;
}

export const staysAtQuestions = (was, next, part) =>
  part === null &&
  Array.isArray(was?.decisions) &&
  Array.isArray(next?.decisions) &&
  nowOf(was) === 'interview' &&
  nowOf(next) === 'spec';

export const staysAfterApproval = (stay, part, data) =>
  Boolean(stay && !part && data?.decisions && nowOf(data) !== stay && stationFor(data, stay) === stay);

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
    const next = withAnswers(data, state.given);
    state.part = staysAtQuestions(state.data, next, state.part) ? 'interview' : state.part;
    state.data = next;
    drawNext();
  }
  redraw();
}

function drawNext() {
  if (!state.drawsNext || !state.data?.decisions || state.data.impactRunning) {
    return;
  }
  state.drawsNext = false;
  if (turnAfter(state.data) === 'draw') {
    void drawUndrawn();
  }
}

function redraw() {
  if (document.querySelector('#view')?.dataset.view === 'plan') {
    state.nav.redraw();
  }
}

const viewsMove = () => ['running', 'checking'].includes(state.data?.views?.state);

function schedule() {
  clearTimeout(state.poll);
  const busy = waits();
  if (busy || viewsMove()) {
    state.poll = setTimeout(
      () => {
        state.at = 0;
        redraw();
      },
      busy ? POLL_MS : VIEWS_MS,
    );
  }
}

function sure(on) {
  clearTimeout(state.sureTimer);
  state.oldSure = on;
  if (on) {
    state.sureTimer = setTimeout(() => {
      state.oldSure = false;
      redraw();
    }, SURE_MS);
  }
}

async function viewsAct(act) {
  const { key } = state;
  if (state.viewing) {
    return;
  }
  if (act === 'old' && !state.oldSure) {
    sure(true);
    redraw();
    return;
  }
  sure(false);
  Object.assign(state, { viewing: act, note: '' });
  outdate();
  redraw();
  const { reply, error } = await postPlan('/plan/views', { act });
  if (state.key !== key) {
    return;
  }
  Object.assign(state, { viewing: null, note: error ?? '', data: reply ?? state.data });
  outdate();
  redraw();
  schedule();
}

const saveMap = () => lensPost('/codebase/map', { mode: 'update', dryRun: false });

const pressedAt = () => {
  const here = document.activeElement?.closest?.('.pf button, .pq-card .choice');
  const on = document.querySelector('#view .pq-card .choice[aria-selected="true"]');
  return (here ?? on)?.getBoundingClientRect() ?? null;
};

const answersIt = (id) =>
  (state.data?.decisions ?? []).some((d) => d.id === id && ['asking', 'settled'].includes(d.status));

async function send(answers, { next = null, attached = null } = {}) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  const ids = Object.keys(answers);
  const fast = ids.length > 0 && ids.every((id) => answersIt(id));
  if (fast) {
    state.flight = { from: pressedAt(), words: ids.map((id) => answerText(answers[id])).join(' · ') };
    state.deck.landed = ids.at(-1);
    for (const id of ids) {
      state.given.set(id, answers[id]);
    }
    state.data = withAnswers(state.data, state.given);
  }
  const quick = fast && !thinking(state.data);
  state.sending = !quick;
  state.target = next;
  outdate();
  redraw();
  schedule();
  const { given, nav } = state;
  const posted = state.posting.then(() =>
    nav.post('/plan/answer', { id: key, answers, ...(attached && { attached }) }),
  );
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

async function ask(comment, ticket, files = {}) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  schedule();
  const ok = await state.nav.post('/plan/change', { id: key, comment, ticket, ...files });
  state.sending = false;
  outdate();
  redraw();
  return ok;
}

async function question(text, { rev = null, about = null, files = {} }) {
  const { key } = state;
  const mine = { question: text, rev, about, attach: Object.values(files).flat() };
  state.asks = [...state.asks, mine];
  redraw();
  schedule();
  const ok = await state.nav.post('/plan/question', { id: key, question: text, rev, about, ...files });
  state.asks = state.asks.filter((one) => one !== mine);
  outdate();
  redraw();
  return ok;
}

async function designer(text, screen, { from = null, branch = false, files = {} } = {}) {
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
  const ok = await state.nav.post('/plan/mockup', { id: key, screen, ask: text, ...where, ...files });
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
  Object.assign(state, { pressing: { words: doing }, note: '', stay: null });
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
  impact: async () => {
    const { key } = state;
    if ((await impact('', {}, nowOf(state.data))) && state.key === key) {
      state.drawsNext = true;
    }
  },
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

async function impact(wanted, files = {}, lens = null) {
  state.designerText = '';
  return lensPost('/plan/impact', { ask: wanted, ...files, ...(lens && { lens }) }, 'impacting');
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

async function start(message) {
  if (state.starting) {
    return false;
  }
  const idea = message.text || 'See the attached files.';
  const starting = { idea, known: new Set((state.data?.sessions ?? []).map((s) => s.id)) };
  Object.assign(state, { starting, note: '' });
  redraw();
  schedule();
  const ok = await state.nav.post('/plan', { idea, ...filesOf(message), ...state.chosen });
  if (ok) {
    state.chosen = {};
  }
  if (state.starting === starting) {
    if (ok) {
      await followStart();
    }
    state.starting = null;
  }
  outdate();
  redraw();
  return Boolean(ok);
}

let beginning = null;

function startNow() {
  beginning ??= startBox({
    planner: () => startPlanner(state.data?.planner, state.chosen),
    pick: (wanted) => {
      state.chosen = { ...state.chosen, ...wanted };
    },
    send: start,
    fail: failed,
  });
  if (state.idea !== null) {
    beginning.box.input.value = state.idea;
    state.idea = null;
  }
  beginning.draw();
  return beginning.box.el;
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

const fields = new Map();

const fieldKey = (id, kind, at) => [state.key, id, kind, ...(kind === 'remark' ? [at] : [])].join('\n');

const failed = (text) => {
  state.note = text;
  redraw();
};

function field(d, kind, at) {
  const id = fieldKey(d.id, kind, at);
  if (!fields.has(id)) {
    const give = (message) => {
      const now = state.data?.decisions?.find((one) => one.id === d.id);
      const files = filesOf(message);
      const given = Object.keys(files).length > 0 ? files : null;
      return now ? movesOf(ui, state.data).written(now, kind, at, message, given) : false;
    };
    const own = kind === 'own';
    fields.set(
      id,
      fieldBox({
        item: `field:${d.id}:${kind}`,
        label: own ? `Your answer: ${d.question}` : `Your remark on this answer: ${d.question}`,
        words: own ? 'Your answer in your own words' : 'What should be different?',
        send: give,
        fail: failed,
      }),
    );
  }
  return fields.get(id);
}

function keptDraft(d, kind = null, at = null) {
  const kinds = kind
    ? [fieldKey(d.id, kind, at)]
    : [...fields.keys()].filter((id) => id.startsWith(`${state.key}\n${d.id}\n`));
  const box = kinds.map((id) => fields.get(id)).find((one) => one && !one.blank());
  return box ? box.input.value.trim() || 'files' : '';
}

const ui = {
  state,
  send,
  ask,
  fix,
  start: startNow,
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
  now: () => state.data,
  field,
  draft: keptDraft,
  askPlanner: () => {
    dockNow();
    askFocus();
  },
  other: () => askFocus(),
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

const CARD_GAP = 8;

const lastOf = (turns) =>
  turns?.matches('.pq-thread')
    ? `${turns.childElementCount} ${turns.querySelector('.pq-card')?.dataset.question}`
    : (turns?.lastElementChild?.textContent ?? null);

function chatAt(host) {
  const active = document.activeElement;
  const turns = host?.querySelector('.pf-turns');
  const kept = active?.id === 'plan-ask';
  const mark = host?.contains(active) && !kept ? active.dataset?.item : null;
  return {
    mark,
    at: mark && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null,
    top: turns?.scrollTop ?? 0,
    last: lastOf(turns),
    fresh: !turns,
  };
}

const chatSpot = { turns: null, top: 0, seen: null };

function toCard(turns) {
  const card = turns.querySelector('.pq-card');
  const end = turns.scrollHeight - turns.clientHeight;
  const gap = card ? card.getBoundingClientRect().top - turns.getBoundingClientRect().top + turns.scrollTop : end;
  turns.scrollTop = Math.min(end, Math.max(0, gap - CARD_GAP));
  chatSpot.top = turns.scrollTop;
  if (card && end <= 0) {
    card.scrollIntoView?.({ block: 'nearest' });
  }
}

function followCard(turns) {
  if (chatSpot.turns === turns || !globalThis.ResizeObserver) {
    return;
  }
  chatSpot.seen ??= new ResizeObserver(() => {
    if (chatSpot.turns.isConnected && Math.abs(chatSpot.turns.scrollTop - chatSpot.top) < 2) {
      toCard(chatSpot.turns);
    }
  });
  chatSpot.seen.disconnect();
  chatSpot.turns = turns;
  chatSpot.seen.observe(turns);
}

function chatBack(host, was) {
  const turns = host?.querySelector('.pf-turns');
  if (turns) {
    const stays = !was.fresh && (state.deck.changing || was.last === lastOf(turns));
    if (stays) {
      turns.scrollTop = was.top;
    } else {
      toCard(turns);
    }
    followCard(turns);
  }
  const again = was.mark ? host.querySelector(`[data-item="${CSS.escape(was.mark)}"]`) : null;
  again?.focus({ preventScroll: true });
  if (again && was.at && 'setSelectionRange' in again) {
    again.setSelectionRange(...was.at);
  }
}

const talks = new Map();

const pickPlanner = async (wanted) => {
  const { key } = state;
  const { reply, error } = await postPlan('/plan/planner', wanted);
  if (state.key !== key) {
    return;
  }
  if (error) {
    failed(error);
    return;
  }
  state.data = withAnswers(reply, state.given);
  outdate();
  redraw();
};

function talkNow() {
  const { key } = state;
  if (!talks.has(key)) {
    talks.set(
      key,
      plannerBox({
        planner: () => state.data?.planner,
        pick: pickPlanner,
        fail: failed,
      }),
    );
  }
  return talks.get(key);
}

const divider = { grid: null, fit: null };

function sideFor(grid, host) {
  if (divider.grid !== grid) {
    const { grip, fit } = sideOf(grid, host, {
      name: () => (grid.hasAttribute('data-asks') ? 'questions' : 'plan'),
      repo: () => state.model?.webui?.root,
    });
    grid.append(grip);
    Object.assign(divider, { grid, fit });
  }
  divider.fit();
}

const crews = new Map();

function crewNow() {
  const { key } = state;
  if (!crews.has(key)) {
    crews.set(
      key,
      planAgents({
        plan: key,
        planner: () => state.data?.planner,
        act: {
          show: ({ screen, version }) => {
            Object.assign(state, { part: 'ui', sub: null, history: false, screen, compare: null, opened: null });
            state.shown = { ...state.shown, [screen]: version };
            tabTo();
            redraw();
          },
          stopDrawing: (screen) => void lensPost('/plan/mockup/stop', { screen }),
          changed: () => void load(),
        },
        stage: () => stationWords(document.querySelector('#view .pf-track'), key),
      }),
    );
  }
  return crews.get(key);
}

let seated = null;

function seatAgent(host, data, fx, lens) {
  const crew = crewNow();
  if (crew.el.parentNode !== host) {
    host.replaceChildren(crew.el);
    seated = null;
  }
  crew.wake();
  const seat = `${state.key}:${lens}`;
  if (seated !== seat) {
    seated = seat;
    crew.open(lens);
  }
  crew.under(lens, agentSees(data, fx), () => agentFoot(data, fx));
}

const boxNow = () => (seated && crewNow().el.isConnected ? crewNow().box() : talkNow().box);

function seatChat(host, data, fx) {
  const lens = agentPart(data, fx);
  if (lens) {
    seatAgent(host, data, fx, lens);
    syncPeek(data, fx);
    return;
  }
  seated = null;
  const was = chatAt(host);
  seatDock(host, planDock(data, fx).el, talkNow().box.el);
  chatBack(host, was);
  syncPeek(data, fx);
}

function dockNow() {
  const { data, key } = state;
  const host = document.querySelector('#view .plan-chat');
  if (host && key && data?.decisions) {
    seatChat(host, data, frameActions(data));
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

function askTurn({ part, selected, from, text, files }, data) {
  const open = part === 'interview' ? cardOf(ui, data) : null;
  if (open) {
    return question(text, { about: open.id, files });
  }
  if (part === 'interview' || part === 'idea') {
    return ask(text, null, files);
  }
  if (part === 'history') {
    return question(text, { rev: selected ?? null, files });
  }
  if (part === 'spec') {
    return ask(aimed('spec', text), null, files);
  }
  if (part === 'tickets') {
    return ask(text, changeTarget(ui, data), files);
  }
  if (part === 'ui' && selected) {
    return designer(text, selected, { from, files });
  }
  return impact(`On the ${partName(part)} lens: ${aimed(part, text)}`, files, part);
}

function sentAbout(part, data) {
  const ticket = part === 'tickets' ? changeTarget(ui, data) : null;
  return ticket ? ticketName(data, ticket) : (state.aims[part]?.name ?? null);
}

const SEE_FILES = 'See the attached files.';

async function askSend(part, selected, from, message) {
  const { data } = state;
  const files = filesOf(message);
  const text = message.text || SEE_FILES;
  if (!data) {
    return false;
  }
  const aside = part === 'history' || (part === 'interview' && cardOf(ui, data));
  state.sent = aside ? state.sent : { part, about: sentAbout(part, data), text };
  const ok = await askTurn({ part, selected, from, text, files }, data);
  state.sent = aside ? state.sent : null;
  redraw();
  dockNow();
  return ok !== false;
}

function scrollTo(sub) {
  setTimeout(() => {
    const at =
      document.querySelector(`#view [data-anchor="${sub}"]`) ??
      document.querySelector(`#view [data-screen="${sub}"]`) ??
      document.querySelector(`#view [data-question="${sub}"]`) ??
      document.getElementById(`ui-lens-${sub}`);
    at?.scrollIntoView?.({ block: 'start', behavior: still() ? 'auto' : 'smooth' });
  }, 50);
}

const LOW = 0.55;

function showPage() {
  setTimeout(() => {
    const page = document.querySelector('#view .pf-seat .pc-page');
    const top = page?.getBoundingClientRect().top ?? 0;
    const low = top > globalThis.innerHeight * LOW;
    if (page && (top < 0 || low || page.closest('.ui')?.getBoundingClientRect().top > top)) {
      page.scrollIntoView({ block: 'start' });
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
  const { input } = boxNow();
  if (text === null && input.isConnected) {
    input.focus();
    return;
  }
  setTimeout(() => {
    const box = boxNow();
    if (text === null) {
      box.input.focus();
    } else {
      box.fill(text);
    }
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
    ui,
    part: state.part,
    sub: state.sub,
    side: state.side,
    area: state.area,
    openDiff: state.openDiff,
    talk: (to) => talkNow().aim(to),
    aims: state.aims,
    sent: state.sent,
    unaim,
    publishing: state.publishing,
    pressing: state.pressing && { words: state.pressing.words, done: Boolean(state.pressing.done) },
    stamped: state.pressing?.done && state.pressing.words === 'Approved' ? true : undefined,
    cutting: state.cutting,
    drawingAll: state.drawingAll,
    viewing: state.viewing,
    oldSure: state.oldSure,
    viewsAct,
    saveMap,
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
    asked: [...(data.asked ?? []), ...state.asks].findLast((one) => !one.about) ?? null,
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
    diffTo: (openDiff) => mine({ openDiff }),
    askSend: (part, selected, from, message) => askSend(part, selected, from ?? null, message),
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
    drawingTo: (sub, screen, station = {}) =>
      mine({
        ...station,
        sub,
        screen,
        aims: { ...state.aims, ui: null },
        adding: false,
        uiMenu: false,
        compare: null,
        opened: null,
      }),
    focus: (screen) => mine({ screen, uiMenu: false, compare: null, opened: null }),
    showV: (screen, v) => mine({ shown: { ...state.shown, [screen]: v }, compare: null, opened: null }),
    compareTo: (screen, a) => mine({ compare: a ? { screen, a } : null, opened: null }),
    swipeSet: (at) => {
      state.swipe = at;
    },
    menuTo: (uiMenu) => mine({ uiMenu }),
    redraw: (screen, from, text) => void designer(text, screen, { from }),
    askOpen: () => askFocus(),
    approve: (screen, version) => sayApproval({ screen, version }),
    unapprove: (screen, version) => sayApproval({ screen, version, on: false }),
    save: (screen, checks) => lensPost('/plan/checks', { screen, checks }),
    restoreVersion: (screen, v) => lensPost('/plan/mockup/restore', { screen, v }),
    branch: (screen, v) => {
      const { input } = boxNow();
      const text = input.value.trim();
      if (!text) {
        mine({ note: 'Say in the ask bar what the new take tries, then Branch.' });
        askFocus();
        return;
      }
      input.value = '';
      state.note = '';
      void designer(text, screen, { from: v, branch: true });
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
      mine({ screen, aims: { ...state.aims, ui: null } });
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

function sayApproval(body) {
  state.stay = state.data ? stationFor(state.data, state.part) : null;
  return lensPost('/plan/approve', body);
}

function settlePart() {
  const { part, data, stay } = state;
  if (staysAfterApproval(stay, part, data)) {
    Object.assign(state, { part: stay, stay: null });
    tabTo();
    return;
  }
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
  if (now.get('tab') === part && now.has('auto') === !state.part && !now.has('at')) {
    return;
  }
  const next = now.get('tab') === part ? now : new URLSearchParams({ tab: part });
  next.delete('auto');
  next.delete('at');
  if (!state.part) {
    next.set('auto', 'on');
  }
  history.replaceState(null, '', `${path}?${next}`);
}

const SPOTS = {
  question: (id) => ({ target: id }),
  screen: (id) => ({ screen: id, compare: null, opened: null }),
};

export function spotOf(text) {
  const [kind, ...rest] = String(text ?? '').split(':');
  const id = rest.join(':');
  if (kind === 'decisions') {
    return { patch: { sub: 'decisions' }, to: 'decisions' };
  }
  return id && Object.hasOwn(SPOTS, kind) ? { patch: SPOTS[kind](id), to: id } : null;
}

function goToSpot({ tab, at }) {
  const spot = spotOf(at);
  if (spot && tab === nowOf(state.data)) {
    Object.assign(state, spot.patch);
    scrollTo(spot.to);
  }
}

const asksNow = () =>
  Boolean(state.data?.decisions) && !state.history && stationFor(state.data, state.part) === 'interview';

const answerPress = answerKeys(() => {
  const { data, key } = state;
  return key && data?.decisions && !state.pressing ? keyCard(ui, data) : null;
});

const AWAY = 'dialog, .pet-panel, .side-grip, .ck-pop, [contenteditable]';

export function answersKey(target) {
  if (document.querySelector('#view')?.dataset.view !== 'plan' || document.querySelector('dialog[open]')) {
    return false;
  }
  if (inTextField(target) || target.closest?.(AWAY)) {
    return false;
  }
  return (
    Boolean(target.closest?.('.pq-card')) ||
    (asksNow() && (target === document.body || Boolean(target.closest?.('#view'))))
  );
}

document.addEventListener(
  'keydown',
  (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || !answersKey(e.target)) {
      return;
    }
    const onButton = Boolean(e.target.closest?.('button, a, summary'));
    if (answerPress(e.key, { shift: e.shiftKey, repeat: e.repeat, onButton })) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);

const VIEW_KEYS = { Digit1: 'ui', Digit2: 'story', Digit3: 'code' };

document.addEventListener('keydown', (e) => {
  const lens = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? VIEW_KEYS[e.code] : null;
  if (!lens || !state.data?.decisions || !document.querySelector('#view .plan-chat')) {
    return;
  }
  const station = stationsOf(state.data).find(({ id }) => id === lens);
  if (station?.open) {
    e.preventDefault();
    frameActions(state.data).pick(lens, null);
    crewNow().open(lens, { focus: true });
  }
});

document.addEventListener('keydown', (e) => {
  const at = e.key === 'Escape' && !e.defaultPrevented ? document.activeElement : null;
  const box = at?.closest?.('.plan-chat .ck-composer');
  if (!box) {
    return;
  }
  e.preventDefault();
  at.blur();
  if (box.closest('.pq-field')) {
    Object.assign(state.deck, { field: null, wants: 'card' });
    redraw();
  }
});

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
          { class: 'plan-focus plan-whole', 'data-asks': asksNow() ? '' : null },
          planFrame(data, fx),
          h('div', { class: 'plan-chat' }),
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
  const card = el.querySelector('.pq-thread .pq-card:not([data-change])');
  const asked = card ? `${state.key}:${card.dataset.question}` : null;
  if (asked && state.dealt?.startsWith(`${state.key}:`) && asked !== state.dealt) {
    deal(card);
  }
  state.dealt = asked ?? state.dealt;
  wantNow(el);
}

function sheetBack(el, top) {
  const sheet = el.querySelector('.pf-stage:not(.pf-gone) .pq-scope');
  const line = sheet?.querySelector('.pf-lines > [data-now]') ?? sheet?.querySelector('[data-land]');
  if (!line) {
    return;
  }
  sheet.scrollTop = top;
  const at = line.querySelector('[data-item]').dataset.item;
  const moved = state.deck.line !== at;
  state.deck.line = at;
  const box = sheet.getBoundingClientRect();
  const spot = line.getBoundingClientRect();
  if (moved && (spot.top < box.top || spot.bottom > box.bottom)) {
    const to = top + spot.top - box.top - box.height / 3;
    sheet.scrollTo({ top: to, behavior: still() || !top ? 'auto' : 'smooth' });
  }
}

function wantNow(el) {
  const { wants } = state.deck;
  state.deck.wants = null;
  const card = wants ? el.querySelector('.pq-card') : null;
  if (wants === 'field') {
    const input = card?.querySelector('.pq-field .ck-input');
    input?.focus({ preventScroll: true });
    input?.setSelectionRange?.(input.value.length, input.value.length);
  }
  if (wants === 'card' && document.activeElement?.matches?.('.pq-line, .pq-change, .pq-strip > button')) {
    document.activeElement.blur();
  }
  if (wants || state.deck.changing) {
    card?.scrollIntoView({ block: 'nearest' });
  }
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
    Object.assign(state, { part: null, stay: null, sub: null, side: null, area: null, openDiff: null });
    Object.assign(state, { deck: freshDeck(), asks: [] });
    Object.assign(state, { shown: {}, compare: null, swipe: 50, uiMenu: false });
    Object.assign(state, { takesView: null, foldMenu: false, options: null, aims: {} });
    Object.assign(state, { history: false, histRev: null, histPart: null, histData: null, histError: '' });
    state.sending = false;
    state.loading = false;
    sure(false);
    Object.assign(state, {
      viewing: null,
      impacting: false,
      cutting: false,
      drawingAll: false,
      drawsNext: false,
      pressing: null,
      flight: null,
    });
    Object.assign(state, { given: new Map(), posting: Promise.resolve() });
  }
  tabFrom();
  settlePart();
  if (!asksNow()) {
    state.deck.changing = null;
  }
  if (key && state.data?.decisions && state.landed !== nav.query) {
    state.landed = nav.query;
    goToSpot(nav.query ?? {});
  }
  if (key) {
    seePlan(key);
  }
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
    [state.pressing, state.cutting, state.drawingAll, state.viewing, state.oldSure],
    key && state.data?.published ? started(state.data.published.parent) : null,
    state.quickMade,
    state.quickOpen,
    state.doneOpen,
    [...state.started],
    key ? null : [indexSeen(model), plansNow()],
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
    [state.part, state.sub, state.side, state.area, state.openDiff],
    [{ ...state.deck, wants: null, line: null }, state.asks],
    [state.shown, state.compare, state.uiMenu],
    [state.takesView, state.foldMenu, state.options && { ...state.options, hints: null }],
    [state.history, state.histRev, state.histPart, state.histData, state.histError],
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
  const sheetTop = el.querySelector('.pq-scope')?.scrollTop ?? 0;
  const next = h('div', { class: key ? 'plan session' : 'plan', 'data-seen': seen, 'data-key': key }, ...parts());
  const old = el.querySelector(':scope > .plan');
  if (old?.dataset.key === key && old.querySelector('.pf') && next.querySelector('.pf')) {
    renewFrame(old.querySelector('.pf'), next.querySelector('.pf'));
    old.querySelector('.plan-whole').toggleAttribute('data-asks', asksNow());
    old.dataset.seen = seen;
  } else {
    const at = document.activeElement;
    el.replaceChildren(next);
    if (at !== document.activeElement && next.contains(at)) {
      at.focus({ preventScroll: true });
    }
  }
  tabTo();
  const host = el.querySelector('.plan-chat');
  if (host) {
    seatChat(host, state.data, frameActions(state.data));
    sideFor(host.parentElement, host);
  }
  sheetBack(el, sheetTop);
  land(el);
  const log = el.querySelector('.focus-log');
  if (log) {
    log.scrollTop = log.scrollHeight;
  }
}
