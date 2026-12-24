import { h } from '../../shell/dom.mjs';
import { clockText, etaText, gateMark, updateGateMark } from '../feature/gate-mark.mjs';
import { stepMark } from '../../shell/marks.mjs';
import { placeText, waitedText } from '../../shell/status.mjs';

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

const TICKER_KEEP = 6;
const shown = new WeakMap();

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
