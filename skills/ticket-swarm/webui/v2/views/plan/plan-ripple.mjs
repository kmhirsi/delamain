import { h } from '../../shell/dom.mjs';
import { askedOf } from './plan-history.mjs';
import { lensesIn } from './plan-lenses.mjs';

const ORDER = ['spec', 'story', 'ui', 'code', 'tickets'];
const NAME = { code: 'Architecture', story: 'UX', ui: 'UI', spec: 'Scope', tickets: 'Tickets' };
const MARK = { queued: '·', running: '⟳', done: '✓', skipped: '–', stopped: '✕' };
const WORD = {
  queued: 'waits',
  running: 'is being revised',
  done: 'is updated',
  skipped: 'needed no change',
  stopped: 'did not finish',
};

const list = (value) => (Array.isArray(value) ? value : []);

export function rippleOf(session, id) {
  return session.cascade?.steps?.[id] ?? null;
}

export const rippling = (session) => session.cascade?.state === 'running';

function cost(session) {
  const from = session.cascade?.from ?? 0;
  const usd = list(session.revisions)
    .filter((r) => r.n > from)
    .reduce((sum, r) => sum + (Number(r.costUsd) || 0), 0);
  return usd > 0 ? `$${usd.toFixed(2)}` : '';
}

function chip(id, status) {
  return h(
    'li',
    { class: 'pf-ripple-step', 'data-step': id, 'data-status': status, title: `${NAME[id]} ${WORD[status] ?? status}` },
    h('span', { class: 'pf-ripple-mark', 'aria-hidden': 'true' }, MARK[status] ?? '·'),
    NAME[id],
  );
}

const WORDS = 52;
const DID = {
  answer: 'You answered',
  choice: 'You chose',
  ask: 'You asked:',
};
const THEN = {
  offered: 'Update the plan to match?',
  running: 'The rest of the plan follows.',
  done: 'The rest of the plan followed.',
};

function firstWords(text) {
  const line = String(text ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
    .replace(/\.$/u, '');
  if (line.length <= WORDS) {
    return line;
  }
  const cut = line.slice(0, WORDS);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,;:.]+$/u, '')}…`;
}

function changed({ kind, what }) {
  const asked = askedOf({ what });
  const did = DID[asked ? 'ask' : kind];
  if (did && what) {
    return `${did} "${firstWords(asked?.text ?? what)}".`;
  }
  return kind === 'impact' ? 'The impact is newer than the tickets.' : 'The plan changed.';
}

export const rippleWords = (cascade) => `${changed(cascade)} ${THEN[cascade.state ?? 'done']}`;

function act(item, text, click, props = {}) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, text);
  el.addEventListener('click', click);
  return el;
}

export function rippleStrip(session, fx) {
  const c = session.cascade;
  if (!c || session.published) {
    return null;
  }
  const state = c.state ?? 'done';
  const latest = list(session.revisions).at(-1)?.n ?? 0;
  const undoable = state === 'done' && latest > c.from;
  if (state === 'done' && !undoable && !c.error) {
    return null;
  }
  const shown = new Set(lensesIn(session));
  const ids = ORDER.filter((id) => c.steps?.[id] && (!['code', 'story', 'ui'].includes(id) || shown.has(id)));
  const money = cost(session);
  const off = fx.saving ? true : null;
  const buttons =
    state === 'offered'
      ? [
          act('ripple-accept', 'Update the plan', () => fx.cascade?.(true), {
            class: 'primary',
            disabled: off,
            title: 'The planner revises the tiles listed here. Nothing runs until you press this.',
          }),
          act('ripple-decline', 'Not now', () => fx.cascade?.(false), { class: 'ghost', disabled: off }),
        ]
      : undoable
        ? [act('ripple-undo', 'Undo cascade', () => fx.restore?.({ rev: c.from }), { class: 'ghost', disabled: off })]
        : [];
  const meta = state === 'running' ? 'the planner is on it' : '';
  return h(
    'div',
    {
      class: 'pf-ripple',
      role: 'status',
      'data-item': 'ripple',
      'data-state': c.error ? 'error' : state,
    },
    h('span', { class: 'pf-ripple-what', title: askedOf({ what: c.what })?.text ?? c.what }, rippleWords(c)),
    h(
      'ol',
      { class: 'pf-ripple-steps', 'aria-label': 'What the change updates' },
      ...ids.map((id) => chip(id, c.steps[id])),
    ),
    h('span', { class: 'pf-ripple-meta' }, [money, meta].filter(Boolean).join(' · ')),
    c.error ? h('span', { class: 'pf-ripple-error' }, c.error) : null,
    buttons.length > 0 ? h('span', { class: 'pf-ripple-acts' }, ...buttons) : null,
  );
}
