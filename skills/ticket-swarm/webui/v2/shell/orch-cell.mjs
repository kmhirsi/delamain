// The orchestrator in Web UI v2: its cell in the hive, full or compact, and its mark.
import { orb, tierBadge } from './marks.mjs';
import { modelsOf } from './provider-mark.mjs';
import { failureOf, refusalWords } from './failure.mjs';

/** How many compact cells the Map shows. */
const SHOWN = 3;

/** What the cell of an orchestrator says of each of its states. */
export const STATUS = { turn: 'taking a turn', idle: 'idle', stopped: 'stopped', dead: 'ended with no result' };

/** The error of the last Bring back of each parent. */
const refused = new Map();

function element(tag, className, ...kids) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...kids);
  return el;
}

export const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

function tokensText(n = 0) {
  if (n >= 1e6) {
    return `${(n / 1e6).toFixed(1)}M tokens`;
  }
  return n >= 1e3 ? `${Math.round(n / 1e3)}k tokens` : `${n} tokens`;
}

/** The orb of an orchestrator: it moves during a turn, drifts while idle, and is still when stopped or dead. */
export const orchOrb = ({ state, model }, { models, size }) =>
  orb({
    model,
    models,
    role: 'orchestrator',
    size,
    still: state !== 'turn' && state !== 'idle',
    idle: state === 'idle',
  });

/** The letter of the model of an orchestrator. */
export const orchLetter = ({ model }, models) => tierBadge({ model }, null, { mini: true, models });

/** The orb in its ring: grey when stopped, red when dead. */
function ring(orch, options) {
  const el = element('span', 'orch-ring', orchOrb(orch, options));
  el.dataset.state = orch.state;
  return el;
}

async function bringBack({ parent }, redraw) {
  refused.delete(parent);
  try {
    const response = await fetch('/orch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'bring-back', parent }),
    });
    if (!response.ok) {
      const { error } = await response.json();
      refused.set(parent, refusalWords(error));
    }
  } catch (error) {
    refused.set(parent, failureOf(error));
  }
  redraw();
}

/** The chat of the orchestrator over the Map, or in its feature anywhere else; a second click closes it. */
function toggleChat(parent) {
  const onMap = /^#?\/?(map)?(\?|$)/u.test(location.hash);
  const chat = onMap ? `#map?chat=${parent}` : `#feature/${parent}?tab=orch`;
  location.hash = location.hash.replace(/^#\/?/u, '#') === chat ? (onMap ? '#map' : `#feature/${parent}`) : chat;
}

function fullCell(orch, { models, redraw }) {
  const head = element('b', '', `orchestrator · #${orch.parent}`);
  const spend = `${tokensText(orch.tokens)} · ${money(orch.costUsd)}`;
  const last = element('small', 'mono', orch.lastAction ?? 'no action yet');
  last.title = last.textContent;
  const who = element(
    'span',
    'who',
    head,
    element('small', 'orch-status', STATUS[orch.state]),
    element('small', 'mono', spend),
    last,
  );
  const el = element('div', 'orch', ring(orch, { models, size: 40 }), who);
  el.dataset.state = orch.state;
  el.dataset.parent = orch.parent;
  // The whole cell, the orb first, opens the chat.
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  el.title = `Chat with the orchestrator of #${orch.parent}`;
  el.setAttribute('aria-label', `Orchestrator #${orch.parent}: open the chat`);
  el.addEventListener('click', (event) => {
    if (!event.target.closest('button')) {
      toggleChat(orch.parent);
    }
  });
  el.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target === el) {
      event.preventDefault();
      toggleChat(orch.parent);
    }
  });
  if (orch.question) {
    el.append(element('i', 'ask-dot'));
  }
  if (orch.state === 'dead') {
    const back = element('button', '', 'Bring back');
    back.type = 'button';
    back.addEventListener('click', () => void bringBack(orch, redraw));
    el.append(back);
    if (refused.has(orch.parent)) {
      const error = element('span', 'c-red', refused.get(orch.parent));
      error.setAttribute('role', 'alert');
      el.append(error);
    }
  }
  return el;
}

function compactCell(orch, { models }) {
  const el = element(
    'a',
    'orch compact',
    ring(orch, { models, size: 28 }),
    element('b', '', `#${orch.parent}`),
    element('small', 'mono', money(orch.costUsd)),
  );
  el.setAttribute('href', `#feature/${orch.parent}`);
  el.dataset.state = orch.state;
  el.dataset.parent = orch.parent;
  const question = orch.question ? ' · has a question' : '';
  el.title = `Orchestrator of #${orch.parent}: ${STATUS[orch.state]} · ${money(orch.costUsd)}${question}`;
  if (orch.question) {
    const dot = element('i', 'ask-dot');
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', 'Has a question');
    el.append(dot);
  }
  return el;
}

/**
 * The orchestrator cells of the hive and the divider after them; empty with no orchestrator. `compact` gives at
 * most three small cells and `+N`; `parent` keeps that feature alone. `redraw` draws the bar again.
 */
export function orchCells(model, { compact = false, parent, redraw }) {
  const all = model.hive.orchestrators ?? [];
  const list = parent === undefined ? all : all.filter((o) => o.parent === parent);
  if (list.length === 0) {
    return [];
  }
  const modelsFor = (o) => modelsOf(model, `p${o.parent}`);
  const shown = compact ? list.slice(0, SHOWN) : list;
  const cell = compact ? compactCell : fullCell;
  const cells = shown.map((o) => cell(o, { models: modelsFor(o), redraw }));
  if (list.length > shown.length) {
    cells.push(element('span', 'orch-more', `+${list.length - shown.length}`));
  }
  return [...cells, element('span', 'orch-divider')];
}
