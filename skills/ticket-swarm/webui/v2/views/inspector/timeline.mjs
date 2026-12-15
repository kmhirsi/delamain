// The timeline of the inspector: one card per round of a ticket, newest first. SPEC section 5.3.
import { h } from '../../shell/dom.mjs';
import { roundFlow } from './flow.mjs';
import { clockText, etaText, gateMark, updateGateMark } from '../feature/gate-mark.mjs';
import { orb, stepMark, tierBadge } from '../../shell/marks.mjs';
import { elapsed, gatePlace } from '../feature/node.mjs';
import { optimizerRow } from './optimizer-row.mjs';
import { placeText, waitedText } from '../../shell/status.mjs';

const STAGES = ['build', 'merge', 'gates', 'review'];

const VERDICTS = {
  pass: { tone: 'green', text: '✓ Passed' },
  fail: { tone: 'red', text: '✕ Failed' },
  soft: { tone: 'amber', text: '≈ Small fixes' },
};

const MARKS = { ok: '✓', bad: '✕', active: '●', todo: '○', skip: '⊖' };
const SECOND = 1000;
const MINUTE = 60;

/** `25 s`, `5m`, `1h 12m`. */
function duration(ms) {
  const seconds = Math.round(ms / SECOND);
  if (seconds < MINUTE) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / MINUTE);
  return minutes < MINUTE ? `${minutes}m` : `${Math.floor(minutes / MINUTE)}h ${minutes % MINUTE}m`;
}

/** What became of the part `stage` in `round`. */
function partState({ verdict, stage: stopped }, stage) {
  const at = STAGES.indexOf(stopped ?? 'build');
  const own = STAGES.indexOf(stage);
  if (verdict === 'pass' || own < at) {
    return 'ok';
  }
  const running = verdict === 'running';
  if (own === at) {
    return running ? 'active' : 'bad';
  }
  return running ? 'todo' : 'skip';
}

const IDLE_TEXT = { todo: 'to do', skip: 'not run', active: 'running' };

/** A row: its mark, its words, and at the right its time and cost. */
const row = (state, words, end = null) =>
  h(
    'li',
    { 'data-state': state },
    h('span', { class: 'ev-mark', role: 'img', 'aria-label': state }, MARKS[state]),
    h('span', { class: 'ev-text' }, ...words),
    end ? h('span', { class: 'ev-end' }, end) : null,
  );

/** The row of a recorded agent. It finished, so it does not show running while its part still does. */
const agentRow = (state, { role, ms, costUsd }) =>
  row(state === 'active' ? 'ok' : state, [h('b', {}, role)], `${duration(ms)} · $${(costUsd ?? 0).toFixed(2)}`);

/** The row of a part with no entry of its own. */
const partRow = (state, name) => row(state, [h('b', {}, name), IDLE_TEXT[state] ? ` ${IDLE_TEXT[state]}` : '']);

function mergeRows(round) {
  const state = partState(round, 'merge');
  const mergers = round.agents.filter((a) => a.role === 'merger');
  return mergers.length > 0
    ? [partRow(state, 'merge'), ...mergers.map((a) => agentRow(state, a))]
    : [partRow(state, 'merge')];
}

/** The most files the ticker of a gate panel keeps on screen. */
const TICKER_KEEP = 6;
/** The files each ticker has shown, so a file never shows twice. */
const shown = new WeakMap();
/** The panels on screen, by ticket: a redraw of the inspector takes its panel again. */
const panels = new Map();

const CHIPS = {
  pass: { tone: 'green', text: 'passed' },
  fail: { tone: 'red', text: 'failed' },
  waiting: { tone: 'amber', text: 'queued' },
};

/** The state of the row of command `c` at index `at`, while the gate is at command `i` (from 0). */
function cmdState({ state }, at, i) {
  if (state === 'ok' || state === 'cached') {
    return 'done';
  }
  if (state === 'fail' || state === 'run') {
    return state;
  }
  return at === i ? 'wait' : 'todo';
}

/** What the end of a command row says: its time, `cached`, `failed`, its count or time left, `lock`. */
function cmdEnd(c, state, gate) {
  if (state === 'done') {
    return c.state === 'cached' ? 'cached' : duration(c.ms);
  }
  if (state === 'fail') {
    return 'failed';
  }
  if (state === 'wait') {
    return 'lock';
  }
  if (state === 'todo') {
    return '';
  }
  if (gate.mode === 'count') {
    return `${gate.done}/${gate.total}`;
  }
  return gate.mode === 'estimate' ? etaText(gate.eta) || 'estimated' : clockText(gate.elapsedMs);
}

const ORDER = { done: 0, fail: 0, run: 1, wait: 1, todo: 2 };

/** A row of the panel: the state mark of its step, its words, its end and its own bar. */
const cmdRow = (state, words, end, pct) =>
  h(
    'li',
    { 'data-s': state },
    stepMark(state, words),
    h('span', { class: 'cmd' }, words),
    h('span', { class: 't' }, end),
    h('span', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `--p: ${pct}%` })),
  );

/** One row per command of `gate`: done and cached first, then the running one, then those to come. */
function cmdRows(gate) {
  const i = (Number(gate.i) || 1) - 1;
  const cmds = Array.isArray(gate.cmds) && gate.cmds.length > 0 ? gate.cmds : [{ cmd: gate.cmd, state: 'run', ms: 0 }];
  const rows = cmds.map((c, at) => {
    const state = cmdState(c, at, i);
    const pct = { done: 100, fail: Math.round(Number(gate.pct) || 0), run: Math.round(Number(gate.pct) || 0) };
    return { state, row: cmdRow(state, c.cmd, cmdEnd(c, state, gate), pct[state] ?? 0) };
  });
  return rows.toSorted((a, b) => ORDER[a.state] - ORDER[b.state]).map(({ row: r }) => r);
}

/** Who holds the lock a wait is in line for: `#318`, the role, or the runner. */
function holderText(holder) {
  if (!holder) {
    return '';
  }
  if (Number.isInteger(holder.ticket)) {
    return `#${holder.ticket}`;
  }
  return holder.role ?? (holder.testing ? 'the runner' : '');
}

/** `2nd in line behind #318`; `waiting` with no place in line. */
function lineOf(wait) {
  if (!Number.isInteger(wait.ahead)) {
    return 'waiting';
  }
  const behind = holderText(wait.holder);
  return `${placeText(wait.ahead)} in line${behind ? ` behind ${behind}` : ''}`;
}

const lockOf = (wait) => (wait.name === 'browser' ? 'browser' : 'test');

const waitedMsOf = (wait) =>
  Number.isFinite(wait.waitedMs) ? wait.waitedMs : Math.max(0, Date.now() - (Date.parse(wait.since) || Date.now()));

/** The gate commands of the last round of `ticket` that ran any, else none. */
const lastCmds = (ticket) =>
  (ticket.history ?? [])
    .map((round) => (Array.isArray(round?.gates) ? round.gates.map((g) => g?.cmd).filter(Boolean) : []))
    .findLast((cmds) => cmds.length > 0) ?? [];

/** The command that waits for the lock: the wait's own, else the test command of the last gates, else the lock. */
function waitingCmd(ticket) {
  const wait = ticket.lockWait;
  if (typeof wait.cmd === 'string' && wait.cmd) {
    return wait.cmd;
  }
  const cmds = lastCmds(ticket);
  return cmds.find((cmd) => /\btest\b/u.test(cmd)) ?? cmds[0] ?? `${lockOf(wait)} queue`;
}

/** The amber dashed row of the command that waits for the lock, `lock` at its end. */
const waitRow = (ticket) => cmdRow('wait', waitingCmd(ticket), 'lock', 0);

/** The line under the head: the time so far and the time left, or the place in line and how long it has waited. */
function subOf(ticket) {
  const { gate, lockWait } = ticket;
  if (!gate) {
    return `${lockOf(lockWait)} queue · ${lineOf(lockWait)} · waited ${waitedText(waitedMsOf(lockWait))}`;
  }
  const so = `${clockText(gate.sinceMs ?? gate.elapsedMs)} so far`;
  const left = gate.end ? '' : etaText(gate.eta);
  return [so, left].filter(Boolean).join(' · ');
}

/** Adds the files of `recent` the ticker has not shown, in order; the oldest leave past the last few. */
function tick(ticker, recent) {
  const seen = shown.get(ticker) ?? new Set();
  shown.set(ticker, seen);
  for (const { file, ok } of Array.isArray(recent) ? recent : []) {
    if (!file || seen.has(file)) {
      continue;
    }
    seen.add(file);
    const good = ok !== false;
    ticker.append(h('div', { class: good ? 'ok' : 'ko', 'data-file': file }, `${good ? '✔' : '✖'} ${file}`));
  }
  while (ticker.children.length > TICKER_KEEP) {
    ticker.children[0].remove();
  }
}

/** The mark of the panel: the gate, or the waiting ring. */
const markGate = (ticket) => ticket.gate ?? { mode: 'waiting', ahead: ticket.lockWait?.ahead };

/**
 * Puts the live gate of `ticket` on panel `el` in place: its mark, head, rows and ticker change; the elements and the
 * files the ticker showed stay. With neither `gate` nor `lockWait`, the panel hides.
 */
export function updateGatePanel(el, ticket) {
  const live = Boolean(ticket?.gate || ticket?.lockWait);
  el.toggleAttribute?.('hidden', !live);
  if (!live) {
    return el;
  }
  const mode = ticket.gate ? 'gate' : 'waiting';
  el.setAttribute('data-mode', mode);
  updateGateMark(el.querySelector('.gate'), markGate(ticket));
  const chip = CHIPS[ticket.gate ? ticket.gate.mode : 'waiting'] ?? { tone: 'blue', text: 'running' };
  const chipEl = el.querySelector('.chip');
  chipEl.setAttribute('data-tone', chip.tone);
  chipEl.textContent = chip.text;
  el.querySelector('.gp-title').textContent = `Gates · round ${ticket.round ?? 1}`;
  el.querySelector('.gp-sub').textContent = subOf(ticket);
  el.querySelector('.cmds').replaceChildren(...(ticket.gate ? cmdRows(ticket.gate) : [waitRow(ticket)]));
  const ticker = el.querySelector('.ticker');
  ticker.toggleAttribute?.('hidden', !ticket.gate);
  if (ticket.gate) {
    tick(ticker, ticket.gate.recent);
  }
  return el;
}

/** The live gate panel of `ticket` while the runner tests it or it waits for the lock; null with neither. */
export function gatePanel(ticket) {
  if (!ticket?.gate && !ticket?.lockWait) {
    return null;
  }
  const el = h(
    'section',
    { class: 'gate-panel', 'aria-label': 'Live gate' },
    gateMark(markGate(ticket), { size: 'big' }),
    h(
      'div',
      { class: 'gp-main' },
      h('div', { class: 'gp-head' }, h('b', { class: 'gp-title' }), ' ', h('span', { class: 'chip' })),
      h('p', { class: 'gp-sub' }),
      h('ul', { class: 'cmds', 'aria-label': 'Gate commands' }),
    ),
    h('div', { class: 'ticker', 'aria-label': 'Last files', 'aria-live': 'polite' }),
  );
  return updateGatePanel(el, ticket);
}

/** The panel of `ticket` drawn before, updated, else a new one; null and forgotten with no live gate. */
function keptPanel(ticket) {
  const key = gatePlace(ticket);
  const old = panels.get(key);
  if (!ticket.gate && !ticket.lockWait) {
    panels.delete(key);
    return null;
  }
  if (old) {
    return updateGatePanel(old, ticket);
  }
  const el = gatePanel(ticket);
  panels.set(key, el);
  return el;
}

function gateRows(round, ticket) {
  const panel = round.verdict === 'running' && ticket ? keptPanel(ticket) : null;
  if (panel) {
    return [h('li', { class: 'gate-live' }, panel)];
  }
  if (round.gates.length === 0) {
    return [partRow(partState(round, 'gates'), 'gates')];
  }
  return round.gates.map(({ cmd, ok, ms }) =>
    row(ok ? 'ok' : 'bad', ['gate ', h('code', {}, cmd), ok ? '' : ' failed'], duration(ms)),
  );
}

function reviewRows(round) {
  const state = partState(round, 'review');
  const reviewers = round.agents.filter((a) => a.role === 'reviewer');
  return reviewers.length > 0 ? reviewers.map((a) => agentRow(state, a)) : [partRow(state, 'review')];
}

/** The rows of a round in the order of the loop. The optimizer works after the verdict. */
function rowsOf(round, ticket) {
  const after = new Set(['merger', 'reviewer', 'optimizer']);
  return [
    ...round.agents.filter((a) => !after.has(a.role)).map((a) => agentRow('ok', a)),
    ...mergeRows(round),
    ...gateRows(round, ticket),
    ...reviewRows(round),
    ...round.agents.filter((a) => a.role === 'optimizer').map((a) => agentRow('ok', a)),
  ];
}

/** The agents that work now, each with its orb and its last tool. */
function liveRows(agents, stepAt, models) {
  return agents.map(({ role, model, tool }) =>
    h(
      'li',
      { class: 'live' },
      orb({ model, models, role, size: 32 }),
      h(
        'span',
        { class: 'ev-text' },
        h('b', {}, role),
        ' ',
        h('code', {}, tool ? `${tool.name} ${tool.target}` : 'no tool call yet'),
      ),
      h('span', { class: 'ev-end' }, elapsed(stepAt)),
    ),
  );
}

function findingList(findings) {
  if (findings.length === 0) {
    return null;
  }
  const items = findings.map(({ role, severity, text }) =>
    h(
      'li',
      {},
      h('span', { class: 'chip' }, role),
      severity ? h('span', { class: 'chip', 'data-tone': 'amber', 'data-severity': severity }, severity) : null,
      h('span', { class: 'finding' }, text),
    ),
  );
  return h('ul', { class: 'findings', 'aria-label': 'Findings' }, ...items);
}

const sameTier = (a, b) => a.model === b.model && a.effort === b.effort;

/** Why a soft FAIL leaves the tier where it is; `next` is the round after it. */
function softNote(round, next) {
  if (round.verdict !== 'soft') {
    return null;
  }
  if (next && !sameTier(next.tier, round.tier)) {
    return h(
      'p',
      { class: 'banner soft-note', 'data-size': 'line' },
      'Small fixes in a row: the next round uses a stronger model.',
    );
  }
  const cause =
    round.stage === 'gates'
      ? 'a repo gate failed, mostly a mismatch of coder and tester, not a weak model'
      : 'the review found only small, new findings';
  return h('p', { class: 'banner soft-note', 'data-size': 'line' }, `The tier does not climb: ${cause}.`);
}

function verdictChip({ verdict, stage }) {
  const own = VERDICTS[verdict] ?? {
    tone: stage === 'review' ? 'purple' : 'blue',
    text: `Running · ${stage ?? 'build'}`,
  };
  return h('span', { class: 'chip', 'data-tone': own.tone }, own.text);
}

function card(round, { ticket, next, live, pipeline, models }) {
  const { planned, stepAt } = ticket;
  const running = round.verdict === 'running';
  return h(
    'section',
    { class: 'round', 'data-verdict': round.verdict },
    h(
      'header',
      {},
      h('h3', {}, `Round ${round.round}`),
      tierBadge(round.tier, planned, { models }),
      h('span', { class: 'grow' }),
      verdictChip(round),
    ),
    softNote(round, next),
    running ? roundFlow(ticket, { agents: live, pipeline, models }) : null,
    h('ul', { class: 'events' }, ...rowsOf(round, ticket), ...(running ? liveRows(live, stepAt, models) : [])),
    findingList(round.findings),
  );
}

/** The total the ticket waited for the test locks; null with no record. */
function waitedNote(waited) {
  if (!waited) {
    return null;
  }
  const { runnerMs, agentMs } = waited;
  const split = `runner ${duration(runnerMs)}, agents ${duration(agentMs)}`;
  return h('p', { class: 'muted' }, `Waited for locks: ${duration(runnerMs + agentMs)} (${split})`);
}

/**
 * The cards of the rounds of `ticket`, newest first.
 * @param {import('../../../model/webui-features.mjs').Ticket} ticket
 * @param {{ role: string, model: string | null, tool: { name: string, target: string } | null }[]} live the
 * agents that work on the ticket now
 * @param {import('../../../agents/webui-stages.mjs').WebuiPipeline | null} [pipeline] that of the ticket
 * @param {{ tier: string, label: string }[]} [models] those of the Provider of its run
 * @param {(path: string, body: object) => unknown} [post] sends the Undo of an optimizer answer
 */
export function timeline(ticket, live, pipeline, models, post) {
  const history = ticket.history ?? [];
  const cards = history.map((round, i) => card(round, { ticket, next: history[i + 1], live, pipeline, models }));
  const none = h('p', { class: 'muted' }, 'No round has run yet.');
  const rows = cards.length > 0 ? cards.toReversed() : [none];
  const answers = (ticket.optimizer ?? []).toReversed().map((answer) => optimizerRow(answer, post));
  return h('div', { class: 'timeline' }, ...[waitedNote(ticket.waited), ...answers, ...rows].filter(Boolean));
}
