import { h } from '../../shell/dom.mjs';
import { tierBadge, unitMark } from '../../shell/marks.mjs';
import { graphCanvas } from '../feature/canvas.mjs';
import { ticketNode } from '../feature/node.mjs';
import { miniNode } from '../map/mini-graph.mjs';
import { unitInBody } from './plan-ticket.mjs';
import { numberOf } from './plan-draft.mjs';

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

function notesOf(ticket, published, status) {
  const open = ticket.warnings?.length ?? 0;
  const warned = open > 0 ? `${open} warning${open === 1 ? '' : 's'}` : null;
  if (published) {
    return [status, warned].filter(Boolean);
  }
  return [
    warned,
    ticket.suggestion ? 'suggested rewrite' : null,
    ticket.marks?.includes('rewriting') ? 'rewriting' : null,
    ticket.marks?.includes('edited') ? 'edited by you' : null,
  ].filter(Boolean);
}

function opener(el, ui, t, selected) {
  el.removeAttribute('href');
  Object.assign(el.dataset, { item: `ticket:${t.id}` });
  el.classList.add('draft-open');
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-current', selected === t.id ? 'true' : 'false');
  el.title = `${t.name} ${t.title}`;
  el.querySelector('b').textContent = t.name;
  const open = (event) => {
    event.preventDefault();
    ui.show('ticket', t.id);
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      open(event);
    }
  });
  return el;
}

function full(ui, feature, selected) {
  return (t) => {
    const el = opener(ticketNode(t, { feature, model: {}, selected: null }), ui, t, selected);
    el.querySelector('.node-phase').replaceChildren(t.after);
    el.querySelector('.node-foot')?.remove();
    if (t.notes.length > 0) {
      el.append(h('div', { class: 'node-foot note' }, h('span', { class: 'cut' }, t.notes.join(' · '))));
    }
    return el;
  };
}

function small(ui, selected) {
  const draw = (t, siblings) => {
    const el = opener(miniNode(t, siblings, { feature: null }), ui, t, selected);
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

export function ticketGraph(ui, session, selected) {
  const { draft, published } = session;
  const todo = published?.complete && !ui.state.started.has(published.parent);
  const feature = draftFeature(session, todo ? 'Todo' : null);
  const canvas = graphCanvas({ floor: READABLE });
  const size = (text, title, event) =>
    h(
      'button',
      {
        type: 'button',
        class: 'ghost',
        title,
        'data-item': `graph-${event}`,
        onclick: () => canvas.el.dispatchEvent(new Event(event)),
      },
      text,
    );
  const seen = JSON.stringify([feature, selected]);
  canvas.update(feature, full(ui, feature, selected), seen, null, small(ui, selected));
  const count = feature.total === 1 ? '1 ticket' : `${feature.total} tickets`;
  const parent = published?.parent;
  const note = parent
    ? `On the board under #${parent} ${draft.title}: ${count}`
    : `What you sign up for: ${count}, one PR to main`;
  return h(
    'section',
    { class: 'plan-graph', 'aria-label': 'Ticket graph' },
    h(
      'p',
      { class: 'plan-note' },
      h('span', {}, note),
      h('small', {}, 'Drag to move, Ctrl + wheel to zoom'),
      h(
        'span',
        { class: 'plan-graph-size' },
        size('Readable', 'Show the tickets at a readable size', 'fit'),
        size('Whole graph', 'Fit all the tickets in the frame', 'whole'),
      ),
    ),
    canvas.el,
  );
}
