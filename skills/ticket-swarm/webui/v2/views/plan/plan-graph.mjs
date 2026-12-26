import { h } from '../../shell/dom.mjs';
import { EASE, MOVE } from '../../shell/motion.mjs';
import { tierBadge, unitMark } from '../../shell/marks.mjs';
import { graphCanvas } from '../feature/canvas.mjs';
import { ticketNode } from '../feature/node.mjs';
import { miniNode } from '../map/mini-graph.mjs';
import { unitInBody } from './plan-ticket.mjs';
import { editNote, numberOf } from './plan-draft.mjs';

const READABLE = 0.72;

const label = (published, t, i) => {
  const number = numberOf(published, t.id);
  return number ? `#${number}` : `T${i + 1}`;
};

export function draftFeature({ id, draft, published }, status = null) {
  const index = new Map(draft.tickets.map((t, i) => [t.id, i + 1]));
  const tickets = draft.tickets.map((t, i) => ({
    n: i + 1,
    id: t.id,
    name: label(published, t, i),
    made: Boolean(numberOf(published, t.id)),
    title: t.title,
    blockedBy: (t.blockedBy ?? []).map((b) => index.get(b)).filter(Boolean),
    planned: t.model,
    unit: t.unit ?? unitInBody(t.body),
    agents: [],
    run: 'plan',
    notes: notesOf(t, published, status),
  }));
  const names = new Map(tickets.map((t) => [t.n, t.name]));
  for (const t of tickets) {
    t.after = t.blockedBy.length > 0 ? `after ${t.blockedBy.map((n) => names.get(n)).join(' and ')}` : 'starts first';
  }
  return { n: `plan:${id}`, tickets, total: tickets.length };
}

const splitNote = ({ added = [] }) => (added.length > 0 ? `rewritten, and ${added.length} new` : 'rewritten');

function notesOf(ticket, published, status) {
  const open = ticket.warnings?.length ?? 0;
  const warned = open > 0 ? `${open} warning${open === 1 ? '' : 's'}` : null;
  if (published) {
    return [status, warned].filter(Boolean);
  }
  return [
    ticket.suggestion ? null : warned,
    ticket.suggestion ? splitNote(ticket.suggestion) : null,
    ticket.marks?.includes('rewriting') ? 'rewriting' : null,
    editNote(ticket),
  ].filter(Boolean);
}

function opener(el, t, { selected, pick, open }) {
  el.removeAttribute('href');
  Object.assign(el.dataset, { item: `node:${t.id}`, made: String(t.made) });
  el.classList.add('draft-open');
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-current', String(selected() === t.id));
  el.title = `${t.name} ${t.title}`;
  el.querySelector('b').textContent = t.name;
  el.addEventListener('click', (event) => {
    event.preventDefault();
    if (event.detail < 2) {
      pick(t.id);
    }
  });
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(t.id);
    }
  });
  return el;
}

function full(feature, acts) {
  return (t) => {
    const el = opener(ticketNode(t, { feature, model: {}, selected: null }), t, acts);
    el.querySelector('.node-phase').replaceChildren(t.after);
    el.querySelector('.node-foot')?.remove();
    if (t.notes.length > 0) {
      el.append(h('div', { class: 'node-foot note' }, h('span', { class: 'cut' }, t.notes.join(' · '))));
    }
    return el;
  };
}

function small(acts) {
  const draw = (t, siblings) => {
    const el = opener(miniNode(t, siblings, { feature: null }), t, acts);
    el.classList.add('tall');
    const unit = unitMark(t.unit);
    const words = [t.after, ...t.notes].join(' · ');
    el.querySelector('.mini-meta').replaceChildren(
      tierBadge(null, t.planned, { mini: true }),
      ...(unit ? [' ', unit] : []),
      ` ${words}`,
    );
    return el;
  };
  return { draw, tall: true };
}

const DOUBLE_MS = 500;
const RISE_GAP_MS = 60;
const RISE_MAX_MS = 600;

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const nodesIn = (el) => [...el.querySelectorAll('[data-n]')];

function pop(el, made) {
  for (const node of nodesIn(el).filter((one) => made.has(one.dataset.item))) {
    node.animate([{ scale: '1' }, { scale: '1.06' }, { scale: '1' }], { duration: MOVE.travel, easing: EASE.spring });
  }
}

function rise(el) {
  if (still()) {
    return;
  }
  el.dataset.rise = 'true';
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      delete el.dataset.rise;
      for (const [i, node] of nodesIn(el).entries()) {
        node.animate(
          [
            { opacity: 0, translate: '0 10px' },
            { opacity: 1, translate: '0 0' },
          ],
          {
            duration: MOVE.glide,
            delay: Math.min(RISE_MAX_MS, i * RISE_GAP_MS),
            easing: EASE.out,
            fill: 'backwards',
          },
        );
      }
    }),
  );
}

function canvasOf(held) {
  if (held.graph) {
    return held.graph;
  }
  const canvas = graphCanvas({ floor: READABLE, wheel: true, fill: true });
  const graph = { canvas, last: { id: null, at: 0 }, made: null, acts: null };
  canvas.el.addEventListener('dblclick', () => {
    const { id, at } = graph.last;
    if (id && performance.now() - at < DOUBLE_MS) {
      graph.acts.open(id);
    }
  });
  held.graph = graph;
  return graph;
}

function markIn(el, id) {
  for (const node of nodesIn(el)) {
    node.setAttribute('aria-current', String(node.dataset.item === `node:${id}`));
  }
}

export function ticketGraph(ui, session, { held = {}, selected, pick, open }) {
  const { published } = session;
  const todo = published?.complete && !ui.state.started.has(published.parent);
  const feature = draftFeature(session, todo ? 'Todo' : null);
  const graph = canvasOf(held);
  const { canvas } = graph;
  graph.acts = { selected, pick, open };
  const acts = {
    selected: () => graph.acts.selected(),
    open: (id) => graph.acts.open(id),
    pick: (id) => {
      graph.last = { id, at: performance.now() };
      graph.acts.pick(id);
    },
  };
  canvas.update(feature, full(feature, acts), JSON.stringify(feature), null, small(acts));
  markIn(canvas.el, selected());
  const made = new Set(feature.tickets.filter((t) => t.made).map((t) => `node:${t.id}`));
  if (graph.made === null) {
    rise(canvas.el);
  } else if (!still()) {
    pop(canvas.el, new Set([...made].filter((item) => !graph.made.has(item))));
  }
  graph.made = made;
  return {
    el: canvas.el,
    show: (id) => {
      if (canvas.el.dataset.cut === 'true') {
        canvas.show(feature.tickets.find((t) => t.id === id)?.n ?? null);
      }
      markIn(canvas.el, id);
    },
  };
}
