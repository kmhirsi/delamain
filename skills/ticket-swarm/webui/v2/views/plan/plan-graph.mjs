import { h } from '../../shell/dom.mjs';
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
  Object.assign(el.dataset, { item: `node:${t.id}` });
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

export function ticketGraph(ui, session, { selected, pick, open }) {
  const { published } = session;
  const todo = published?.complete && !ui.state.started.has(published.parent);
  const feature = draftFeature(session, todo ? 'Todo' : null);
  const canvas = graphCanvas({ floor: READABLE, wheel: true, fill: true });
  let last = { id: null, at: 0 };
  const acts = {
    selected,
    open,
    pick: (id) => {
      last = { id, at: performance.now() };
      pick(id);
    },
  };
  canvas.update(feature, full(feature, acts), JSON.stringify(feature), null, small(acts));
  canvas.el.addEventListener('dblclick', () => {
    if (last.id && performance.now() - last.at < DOUBLE_MS) {
      open(last.id);
    }
  });
  return {
    el: canvas.el,
    show: (id) => {
      if (canvas.el.dataset.cut === 'true') {
        canvas.show(feature.tickets.find((t) => t.id === id)?.n ?? null);
      }
      for (const node of canvas.el.querySelectorAll('[data-n]')) {
        node.setAttribute('aria-current', String(node.dataset.item === `node:${id}`));
      }
    },
  };
}
