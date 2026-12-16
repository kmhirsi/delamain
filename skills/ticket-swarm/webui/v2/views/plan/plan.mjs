// The Plan view of Web UI v2 (SPEC 5.5): the saved sessions, the rounds of one session as question cards, the design
// tree and the spec outline beside them. `#plan` starts a feature; `#plan/<id>` is one session.
import { openDelegate } from '../feature/delegate.mjs';
import { h } from '../../shell/dom.mjs';
import { seedIdea } from '../codebase/health-quality.mjs';
import { preview } from './plan-draft.mjs';
import { editForm } from './plan-edit.mjs';
import { index } from './plan-index.mjs';
import { confirmModel, modelState, revertModel } from './plan-model.mjs';
import { pipelineUnits, switcher, ticketView } from './plan-ticket.mjs';
import { mockupsStep } from './plan-mockups.mjs';
import { planFrame } from './plan-frame.mjs';
import { gateOf, partName } from './plan-rail.mjs';
import { mockupsLeft } from './plan-lenses.mjs';
import { asking, conversation, currentStep, outline, stepBar, thinking, titleOf } from './plan-session.mjs';
import { designTree } from './plan-tree.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

/** How old the data may be before a draw reads it again, and the wait between two reads of a running turn. */
const FRESH_MS = 1000;
const POLL_MS = 1500;

const state = {
  nav: null,
  /** The view model of the last draw. */
  model: null,
  /** The route that the data belongs to: a session id, or '' for the list. */
  key: null,
  data: null,
  at: 0,
  loading: false,
  poll: 0,
  /** True while an answer is on its way, until the session shows a turn or the request ends. */
  sending: false,
  /** A new session: its idea, and the ids that were there before it. Null for none. */
  starting: null,
  /** The text of the idea box and of the answer box; a new draw keeps them. */
  idea: '',
  reply: '',
  /** The seed of the route that filled the idea box; null for none. */
  seeded: null,
  /** The question that the answer box answers; null for the first one. */
  target: null,
  /** True when the change box targets the whole draft and not the selected ticket. */
  whole: false,
  /** The selected draft ticket; null for the first one. */
  ticket: null,
  /** The step the owner picked in the step bar; null for the step of the session. */
  step: null,
  /** The Review step: its tab (null: Mockups with screens, else Story), the selected screen, the open version, the screen with its versions listed. */
  mtab: null,
  screen: null,
  opened: null,
  listed: null,
  adding: false,
  /** What the change box of the Mockups step holds. */
  designerText: '',
  /** True while this page waits for an impact turn (SPEC 5.12); a count that grows when a mockup delta is read. */
  impacting: false,
  lensTick: 0,
  /**
   * The frame of a session (`plan-frame.mjs`): the part picked on the rail and its row (null: the part of the next
   * thing), the tab of the side panel, the area of the code map, Thread or Graph for the Interview, the change whose
   * diff is open, and the text of the ask bar.
   */
  part: null,
  sub: null,
  side: null,
  area: null,
  iview: null,
  openDiff: null,
  askText: '',
  /**
   * The UI part of the frame (`plan-ui.mjs`): the version shown of each screen (none: its newest), the swipe that
   * compares two versions of one screen `{ screen, a }`, where its bar stands, and whether the caret menu is open.
   */
  shown: {},
  compare: null,
  swipe: 50,
  uiMenu: false,
  /**
   * The takes of a mockup (`plan-takes-view.mjs`): Compare of the takes of one screen `{ screen, mode, a, b, pick,
   * off }`, whether the menu of the folded takes is open, and the Options of the ask bar `{ screen, n, from, hints }`.
   */
  takesView: null,
  foldMenu: false,
  options: null,
  /**
   * The History of the whole plan (`plan-history.mjs`): whether it is open in place of the stage, the revision
   * compared with now, the part its table is filtered to, the answer of `GET /plan/compare` and its error.
   */
  history: false,
  histRev: null,
  histPart: null,
  histData: null,
  histError: '',
  histLoading: false,
  /** The question about the History being answered now, as `{ question, rev }`; null for none. */
  asked: null,
  /** What the middle column shows: 'tree', 'ticket', or null for the default of the session. */
  middle: null,
  /** The open edit form of a draft ticket (`plan-edit.mjs`); null for none. */
  edit: null,
  /** What the last drop changed; empty for none. */
  note: '',
  /** True while a direct edit is on its way. */
  saving: false,
  /** The folded rounds that are open, as `<session>:<round>`. */
  open: new Set(),
  /** True while a tracker write runs. */
  publishing: false,
  /** The parents whose swarm this page started. */
  started: new Set(),
  /** The fields of the quick ticket; a new draw keeps them. */
  quick: { title: '', body: '', model: 'Sonnet', unit: '' },
  /** The pending state of the planned model select of the quick ticket. */
  modelState: modelState('Sonnet'),
  modelError: '',
  /** What the last quick ticket made. */
  quickMade: '',
  /** The warnings of the quick ticket, as `POST /ticket/warnings` replied them; empty for none. */
  quickWarnings: [],
};

async function read(key) {
  const response = await fetch(key ? `/plan?id=${encodeURIComponent(key)}` : '/plan');
  const body = await response.json();
  return response.ok ? body : { error: body.error };
}

/** A new session shows in the list while its first turn still runs: the view then moves to it. */
async function followStart() {
  const { starting } = state;
  const { sessions = [] } = await read('');
  const made = sessions.find((s) => !starting.known.has(s.id) && s.idea === starting.idea);
  if (made && state.starting === starting) {
    state.starting = null;
    state.nav.go(`#plan/${made.id}`);
  }
}

const drawingNow = () => Boolean(state.data?.mockups?.some((m) => m.running));
const waits = () =>
  Boolean(
    state.starting ||
    state.sending ||
    state.impacting ||
    state.data?.impactRunning ||
    (state.data?.decisions && thinking(state.data)) ||
    drawingNow(),
  );

async function load() {
  const { key } = state;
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
  state.at = Date.now();
  if (state.key === key) {
    state.data = data;
  }
  redraw();
}

function redraw() {
  // The shell draws the view of its route: a read that ends after a route change draws that view again.
  if (document.querySelector('#view')?.dataset.view === 'plan') {
    state.nav.redraw();
  }
}

/** Reads again later while a turn runs: no file of the repo changes then. */
function schedule() {
  clearTimeout(state.poll);
  if (waits()) {
    state.poll = setTimeout(() => {
      state.at = 0;
      redraw();
    }, POLL_MS);
  }
}

/** Sends `answers` as `{ id: text }`. The request ends after the turn of Claude, when the round is complete. */
async function send(answers) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  await state.nav.post('/plan/answer', { id: key, answers });
  state.sending = false;
  state.at = 0;
  redraw();
}

/** Asks for a change of draft ticket `ticket`, or of the whole draft for null. The request ends after the turn. */
async function ask(comment, ticket) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  redraw();
  schedule();
  await state.nav.post('/plan/change', { id: key, comment, ticket });
  state.sending = false;
  state.at = 0;
  redraw();
}

/**
 * Asks the planner a question about the History, about revision `rev` compared with now when given. The turn reads
 * the plan and changes nothing of it; the answer comes back with the session. The request ends after the turn.
 */
async function question(text, rev) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  state.asked = { question: text, rev: rev ?? null };
  redraw();
  schedule();
  await state.nav.post('/plan/question', { id: key, question: text, rev: rev ?? null });
  state.sending = false;
  state.asked = null;
  state.at = 0;
  redraw();
}

/** Sends one designer turn: `text` asks a change of mockup `screen`; the request ends after the turn. */
async function designer(text, screen, from = null, branch = false) {
  const { key } = state;
  if (state.sending) {
    return;
  }
  state.sending = true;
  state.designerText = '';
  state.screen = screen;
  // The new version shows once it is drawn: the stepper goes back to the newest.
  state.shown = { ...state.shown, [screen]: undefined };
  state.compare = null;
  redraw();
  schedule();
  // A change goes on in the take of the version shown, from that version; a branch sends `from` alone, which starts
  // a new take from it.
  const take = from && !branch ? takeOf(screen, from) : null;
  const where = from ? Object.assign({ from }, take ? { take } : {}) : {};
  await state.nav.post('/plan/mockup', { id: key, screen, ask: text, ...where });
  state.sending = false;
  state.at = 0;
  redraw();
}

/** The take of version `v` of mockup `screen`, as the server reads it: take A for a version that names none. */
function takeOf(screen, v) {
  const mockup = (state.data?.mockups ?? []).find((m) => m.screen === screen);
  return mockup?.versions?.find((x) => x.version === v)?.take ?? 'A';
}

/** Draws every mockup with no version and no turn: one designer turn each; the request ends after the turns. */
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
  state.at = 0;
  redraw();
}

/** Posts `body` to a route of the lenses (SPEC 5.12); a refusal shows as the note, and the session is read again. */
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
  state.at = 0;
  redraw();
}

/** One impact turn: the planner writes the lenses again, with `wanted` as the owner's change. */
async function impact(wanted) {
  state.designerText = '';
  await lensPost('/plan/impact', { ask: wanted }, 'impacting');
}

/** Adds a screen with the fields of the form and starts one designer turn for it. */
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
  state.at = 0;
  redraw();
}

/** Asks Claude to fix the warnings of draft ticket `ticket`, or of every ticket for null. */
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
  state.at = 0;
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
  state.at = 0;
  redraw();
}

/** The `Y` key: accepts the recommended answer of the card in focus, else of the first card. */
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
  // The shell draws after this event: the focus moves to the box of the new draw.
  setTimeout(focusReply, 50);
}

/** Runs a tracker write: one at a time, then reads the data again. */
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
    state.at = 0;
    redraw();
  }
}

/** Opens the Delegate dialog of the published `parent`; `then` runs after its start. */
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

/**
 * Creates the tickets of session `id`; the swarm does not start. With `andDelegate`, the Delegate dialog of the new
 * parent then opens, and its start moves to the Map.
 */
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

/** The wait after the last key of the quick ticket before its warnings are asked. */
const QUICK_WARN_MS = 400;
let quickTimer = 0;
let quickAsked = 0;

/** The reply came: the planned model is confirmed, or the old one is back with the error. */
function settleQuickModel(failed) {
  if (!state.modelState.pending) {
    return;
  }
  state.modelState = failed ? revertModel(state.modelState, failed) : confirmModel(state.modelState);
  state.quick.model = state.modelState.value;
  state.modelError = failed ?? '';
}

/** Asks the warnings of the quick ticket once typing stops. A reply to an older ask is replaced by the newer one. */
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

/** Shows the design tree or draft ticket `id` in the middle column. */
function show(middle, id) {
  Object.assign(state, { middle, ticket: id, whole: false });
  redraw();
}

/** The note of a drop: the dropped ticket and the tickets whose blockers changed. */
function dropNote({ draft, changed }, ticket) {
  const gone = draft.dropped.find((t) => t.id === ticket);
  const names = changed.map((id) => draft.tickets.find((t) => t.id === id)?.title ?? id);
  const more = names.length > 0 ? ` Removed from the blockers of: ${names.join(', ')}.` : '';
  return `Dropped "${gone?.title ?? ticket}".${more}`;
}

/** Saves a direct edit, a drop or an undo of a drop; a refusal shows in the open form, else as the note. */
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
    // The reply is the merged session: it shows at once.
    state.data = reply;
    state.edit = body.edit ? null : state.edit;
    state.note = body.drop ? dropNote(reply, body.ticket) : '';
  }
  state.at = 0;
  redraw();
}

/** Opens the edit form of draft ticket `id`; `section` names the heading of the text that takes the cursor. */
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
  /** Drops map ticket `ticket` before Create (`drop` true), or keeps it again. */
  mapTicket: (ticket, drop) => lensPost('/plan/map-ticket', { ticket, drop }),
  redraw,
  other: answerBoxFocus,
};

/**
 * The middle column and the spec outline. With a draft, the column shows the selected ticket once no decision is
 * open in the tree, until the owner picks the other side of its toggle.
 */
function columns(data) {
  const tickets = data.draft?.tickets ?? [];
  if (tickets.length === 0) {
    return [designTree(ui, data), outline(data, preview(ui, data))];
  }
  const id = tickets.some((t) => t.id === state.ticket) ? state.ticket : tickets[0].id;
  const settled = data.decisions.every((d) => d.status === 'settled');
  const middle = state.middle ?? (settled ? 'ticket' : 'tree');
  const editing = state.edit?.id === id && !data.published;
  const one = () => (editing ? editForm(ui, data, id) : ticketView(ui, data, id));
  const column = middle === 'ticket' ? one() : designTree(ui, data, switcher(ui, data, id, 'tree'));
  const selected = middle === 'ticket' || state.ticket ? id : null;
  return [column, outline(data, preview(ui, data, selected))];
}

/** What the Mockups step reads and does (`plan-mockups.mjs`). */
function mockupActions(data) {
  const head = () =>
    h(
      'div',
      { class: 'mockup-head' },
      h('a', { class: 'back', href: '#plan' }, 'All sessions'),
      h('h1', {}, titleOf(data)),
      stepBar(ui, data),
    );
  const mine = (patch) => {
    Object.assign(state, patch);
    redraw();
  };
  return {
    id: state.key,
    // `''` is no screen selected: the change box of the UI lens then goes to the planner.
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

/** The `N` key: goes to the next thing that needs the owner, as the Next button of the rail does. */
export function nextPart() {
  const next = document.querySelector('#view [data-item="next"]');
  if (!next || next.disabled) {
    return false;
  }
  next.click();
  return true;
}

/**
 * Sends what the ask bar holds, scoped to part `part`: an answer, a change of the draft, a question about the
 * History, a designer or an impact turn.
 */
function askSend(part, selected, from = null) {
  const text = state.askText.trim();
  const data = state.data;
  if (!text || state.sending || state.impacting || !data) {
    return;
  }
  state.askText = '';
  const open = part === 'interview' ? asking(data)[0] : null;
  if (open) {
    void send({ [open.id]: text });
  } else if (part === 'interview') {
    void ask(text, null);
  } else if (part === 'history') {
    // `selected` is the revision compared with now: the question goes to the planner about it, and changes nothing.
    void question(text, selected);
  } else if (part === 'ui' && selected) {
    void designer(text, selected, from);
  } else {
    void impact(`On the ${partName(part)} lens: ${text}`);
  }
}

/** Moves the view to the row `sub` of the stage once it is drawn: an anchor of the stage, or a section of the UI lens. */
function scrollTo(sub) {
  setTimeout(() => {
    const at = document.querySelector(`#view [data-anchor="${sub}"]`) ?? document.getElementById(`ui-lens-${sub}`);
    at?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, 50);
}

/**
 * Reads revision `state.histRev` compared with the plan as it stands (`GET /plan/compare`); the answer is kept with
 * the revision of the plan it was read at, so a new revision reads it again.
 */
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

/** What the frame of a session reads and does (`plan-frame.mjs`): the actions of the lenses, and its own. */
function frameActions(data) {
  const base = mockupActions(data);
  // A restore or a turn makes a new revision: what the compare read is then old, and is read again.
  if (state.history && state.histRev && state.histData && state.histData.at !== data.rev) {
    void loadCompare();
  }
  const mine = (patch) => {
    Object.assign(state, patch);
    redraw();
  };
  return {
    ...base,
    ui: { ...ui, other: () => setTimeout(() => document.querySelector('#plan-ask')?.focus(), 50) },
    part: state.part,
    sub: state.sub,
    side: state.side,
    area: state.area,
    iview: state.iview,
    openDiff: state.openDiff,
    askText: state.askText,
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
      const picked = { part, sub, openDiff: null, uiMenu: false, history: false };
      mine({ ...picked, ...at, ...(part === state.part ? {} : { area: null }) });
      if (sub) {
        scrollTo(sub);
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
    // The History of the whole plan (`plan-history.mjs`): open at a revision, pick one, filter, close.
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
    // The UI part (`plan-ui.mjs`).
    focus: (screen) => mine({ screen, uiMenu: false, compare: null, opened: null }),
    showV: (screen, v) => mine({ shown: { ...state.shown, [screen]: v }, compare: null, opened: null }),
    compareTo: (screen, a) => mine({ compare: a ? { screen, a } : null, opened: null }),
    // The bar of the swipe moves the view itself: where it stands is kept, with no draw.
    swipeSet: (at) => {
      state.swipe = at;
    },
    menuTo: (uiMenu) => mine({ uiMenu }),
    approve: (screen, version) => lensPost('/plan/approve', { screen, version }),
    save: (screen, checks) => lensPost('/plan/checks', { screen, checks }),
    restoreVersion: (screen, v) => lensPost('/plan/mockup/restore', { screen, v }),
    // Branch: a new take from version `v`, with what the ask bar says; with nothing typed, the ask bar asks for it.
    branch: (screen, v) => {
      const text = state.askText.trim();
      if (!text) {
        mine({ note: 'Say in the ask bar what the new take tries, then Branch.' });
        setTimeout(() => document.querySelector('#plan-ask')?.focus(), 50);
        return;
      }
      Object.assign(state, { askText: '', note: '' });
      void designer(text, screen, v, true);
    },
    // The takes of a mockup (SPEC 5.12).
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
    // Continue with a take: the others fold, its newest version shows, and Compare closes.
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
    // Typing in a line of the Options keeps it with no draw, as the ask bar does.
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
    // A fix fills the ask bar and points it at the screen; nothing is sent until the owner sends it.
    prefill: (screen, text) => {
      mine({ askText: text, screen });
      setTimeout(() => {
        const box = document.querySelector('#plan-ask');
        if (box) {
          box.value = text;
          box.focus();
        }
      }, 50);
    },
    // The gate of Create opens the Tickets step: the tickets, their edits and Create on the board are behind it.
    create: () => {
      if (signedAll(data)) {
        mine({ step: 'tickets' });
      }
    },
  };
}

/** True when every part of the plan is signed and every mockup approved: the Tickets step may open. */
const signedAll = (data) => {
  const gate = gateOf(data);
  return gate.signed === gate.of && mockupsLeft(data).length === 0;
};

/**
 * True when session `data` shows in the frame: it has a draft not yet on the board, and it is at Review, or its
 * impact is in and the owner picked no step (a question that asks again, or every part signed, stays in the frame).
 */
function framed(data) {
  if (!data.draft || data.published) {
    return false;
  }
  // The tickets are not shown before every part is signed: until then a draft always opens in the frame.
  return !(state.step === 'tickets' && signedAll(data));
}

function parts() {
  const { data, key } = state;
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
  if (data.decisions && framed(data)) {
    return [planFrame(data, frameActions(data))];
  }
  if (data.decisions && currentStep(ui, data) === 'review') {
    return [mockupsStep(data, mockupActions(data))];
  }
  return [conversation(ui, data), ...columns(data)];
}

/** A seed in the route fills the idea box once, so a later draw keeps what the owner writes. */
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
    Object.assign(state, { takesView: null, foldMenu: false, options: null });
    Object.assign(state, { history: false, histRev: null, histPart: null, histData: null, histError: '' });
    state.sending = false;
    state.loading = false;
  }
  if (Date.now() - state.at >= FRESH_MS) {
    void load();
  }
  schedule();
  const busy = [state.sending, Boolean(state.starting), state.publishing, state.quickMade, [...state.started]];
  // The title and the text of the edit form are left out: typing does not draw the view again.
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
    // The lines of the Options are left out, as the text of the ask bar is.
    [state.takesView, state.foldMenu, state.options && { ...state.options, hints: null }],
    [state.history, state.histRev, state.histPart, state.histData, state.histError, state.asked],
    edits,
    state.quickWarnings,
    state.modelState,
    state.modelError,
    // A late read of the units draws the selects again.
    pipelineUnits(redraw),
  ]);
  // An unchanged view stays, so that a box keeps its text cursor and a button its focus.
  if (el.querySelector(':scope > .plan')?.dataset.seen === seen) {
    return;
  }
  el.replaceChildren(h('div', { class: key ? 'plan session' : 'plan', 'data-seen': seen }, ...parts()));
  // The newest question about the History and its answer show at the foot of the dock.
  const asked = el.querySelector('[data-item="questions"]');
  if (asked) {
    asked.scrollTop = asked.scrollHeight;
  }
}
