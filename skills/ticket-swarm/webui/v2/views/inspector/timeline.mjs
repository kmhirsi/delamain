import { h } from '../../shell/dom.mjs';
import { roundFlow } from './flow.mjs';
import { clockText, etaText, gateMark, updateGateMark } from '../feature/gate-mark.mjs';
import { orb, stepMark, tierBadge } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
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

function duration(ms) {
  const seconds = Math.round(ms / SECOND);
  if (seconds < MINUTE) {
    return `${seconds} s`;
  }
  const minutes = Math.round(seconds / MINUTE);
  return minutes < MINUTE ? `${minutes}m` : `${Math.floor(minutes / MINUTE)}h ${minutes % MINUTE}m`;
}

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

const row = (state, words, end = null) =>
  h(
    'li',
    { 'data-state': state },
    h('span', { class: 'ev-mark', role: 'img', 'aria-label': state }, MARKS[state]),
    h('span', { class: 'ev-text' }, ...words),
    end ? h('span', { class: 'ev-end' }, end) : null,
  );

const agentRow = (state, { role, ms, costUsd }) =>
  row(state === 'active' ? 'ok' : state, [h('b', {}, role)], `${duration(ms)} · $${(costUsd ?? 0).toFixed(2)}`);

const partRow = (state, name) => row(state, [h('b', {}, name), IDLE_TEXT[state] ? ` ${IDLE_TEXT[state]}` : '']);

function mergeRows(round) {
  const state = partState(round, 'merge');
  const mergers = round.agents.filter((a) => a.role === 'merger');
  return mergers.length > 0
    ? [partRow(state, 'merge'), ...mergers.map((a) => agentRow(state, a))]
    : [partRow(state, 'merge')];
}

const TICKER_KEEP = 6;
const shown = new WeakMap();
const panels = new Map();

const CHIPS = {
  pass: { tone: 'green', text: 'passed' },
  fail: { tone: 'red', text: 'failed' },
  waiting: { tone: 'amber', text: 'queued' },
};

function cmdState({ state }, at, i) {
  if (state === 'ok' || state === 'cached') {
    return 'done';
  }
  if (state === 'fail' || state === 'run') {
    return state;
  }
  return at === i ? 'wait' : 'todo';
}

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

const cmdRow = (state, words, end, pct) =>
  h(
    'li',
    { 'data-s': state },
    stepMark(state, words),
    h('span', { class: 'cmd' }, words),
    h('span', { class: 't' }, end),
    h('span', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: `--p: ${pct}%` })),
  );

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

function holderText(holder) {
  if (!holder) {
    return '';
  }
  if (Number.isInteger(holder.ticket)) {
    return `#${holder.ticket}`;
  }
  return holder.role ?? (holder.testing ? 'the runner' : '');
}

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

const lastCmds = (ticket) =>
  (ticket.history ?? [])
    .map((round) => (Array.isArray(round?.gates) ? round.gates.map((g) => g?.cmd).filter(Boolean) : []))
    .findLast((cmds) => cmds.length > 0) ?? [];

function waitingCmd(ticket) {
  const wait = ticket.lockWait;
  if (typeof wait.cmd === 'string' && wait.cmd) {
    return wait.cmd;
  }
  const cmds = lastCmds(ticket);
  return cmds.find((cmd) => /\btest\b/u.test(cmd)) ?? cmds[0] ?? `${lockOf(wait)} queue`;
}

const waitRow = (ticket) => cmdRow('wait', waitingCmd(ticket), 'lock', 0);

function subOf(ticket) {
  const { gate, lockWait } = ticket;
  if (!gate) {
    return `${lockOf(lockWait)} queue · ${lineOf(lockWait)} · waited ${waitedText(waitedMsOf(lockWait))}`;
  }
  const so = `${clockText(gate.sinceMs ?? gate.elapsedMs)} so far`;
  const left = gate.end ? '' : etaText(gate.eta);
  return [so, left].filter(Boolean).join(' · ');
}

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

const markGate = (ticket) => ticket.gate ?? { mode: 'waiting', ahead: ticket.lockWait?.ahead };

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

function liveRows(agents, stepAt, models) {
  return agents.map(({ key, ticket, role, model, tool, lockWait }) =>
    h(
      'li',
      { class: 'live' },
      orb({ model, models, role, size: 32, id: `${key}#${ticket}#${role}`, ...agentLook({ tool, lockWait }) }),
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

function waitedNote(waited) {
  if (!waited) {
    return null;
  }
  const { runnerMs, agentMs } = waited;
  const split = `runner ${duration(runnerMs)}, agents ${duration(agentMs)}`;
  return h('p', { class: 'muted' }, `Waited for locks: ${duration(runnerMs + agentMs)} (${split})`);
}

export function timeline(ticket, live, pipeline, models, post) {
  const history = ticket.history ?? [];
  const cards = history.map((round, i) => card(round, { ticket, next: history[i + 1], live, pipeline, models }));
  const none = h('p', { class: 'muted' }, 'No round has run yet.');
  const rows = cards.length > 0 ? cards.toReversed() : [none];
  const answers = (ticket.optimizer ?? []).toReversed().map((answer) => optimizerRow(answer, post));
  return h('div', { class: 'timeline' }, ...[waitedNote(ticket.waited), ...answers, ...rows].filter(Boolean));
}
