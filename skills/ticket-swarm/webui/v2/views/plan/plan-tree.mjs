// The drawing of the design tree (SPEC 5.5): one node per decision, and the idea before them. A click on a settled
// node changes its answer.
import { h, icon, s } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { answerText, label, titleOf } from './plan-session.mjs';
import { ask } from '../inspector/ticket-actions.mjs';
import { treeLayout } from './tree.mjs';

/** The size of a node and the step from one node to the next, in rem. */
const NODE = { width: 8.25, height: 2.75 };
const STEP = { x: 10.125, y: 3.5 };

const STATUSES = ['settled', 'asking', 'locked', 'lookup'];
const MARKS = {
  settled: () => icon('pass'),
  asking: () => icon('question'),
  locked: () => icon('lock'),
  lookup: () => orb({ role: 'reviewer', model: 'tier3', size: 16 }),
};

/** `check_registry` as `Check registry`. */
function nameOf(id) {
  const words = id.replaceAll(/[-_]+/gu, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function noteOf(node, byId) {
  if (node.status === 'settled') {
    return answerText(node.answer);
  }
  if (node.status === 'asking') {
    return 'asking now';
  }
  if (node.status === 'lookup') {
    return 'agent looks it up';
  }
  const open = node.after.filter((id) => byId.has(id) && byId.get(id).status !== 'settled');
  return `waits for ${open.map((id) => nameOf(id)).join(', ')}`;
}

/** The new answer first; then a confirm when the change opens other decisions again. */
function change(ui, node, reopened) {
  const field = h('textarea', { required: true, maxlength: 8000, rows: 3, 'aria-label': 'New answer' });
  field.value = node.answer;
  const choices = [...new Set([node.recommended, ...(node.options ?? [])])].filter(Boolean).map((text) => {
    const choice = h('button', { type: 'button' }, text);
    choice.addEventListener('click', () => {
      field.value = text;
    });
    return choice;
  });
  const submit = () => {
    const text = field.value.trim();
    if (!text || text === node.answer) {
      return;
    }
    const send = () => void ui.send({ [node.id]: text });
    if (reopened.length === 0) {
      send();
      return;
    }
    const count = `${reopened.length} ${reopened.length === 1 ? 'decision' : 'decisions'}`;
    const list = h('ul', {}, ...reopened.map((d) => h('li', {}, `${nameOf(d.id)}: ${d.question}`)));
    const body = [h('p', {}, 'The change removes the answers of the decisions after this one.'), list];
    // The confirm opens after the first dialog has closed.
    setTimeout(() => ask(`Reopen ${count}?`, body, { label: 'Change and reopen', submit: send }), 0);
  };
  const body = [h('p', {}, node.question), h('div', { class: 'tree-choices' }, ...choices), field];
  ask(`Change ${nameOf(node.id)}`, body, { label: 'Change answer', submit });
}

const place = ({ x, y }) => `left:${x}rem;top:${y}rem;width:${NODE.width}rem;height:${NODE.height}rem`;

function box({ status, title, note, hint, at, click = null, off = false, item = null }) {
  const props = { class: 'tree-node', 'data-status': status, title: hint, style: place(at) };
  const kids = [h('b', {}, MARKS[status](), h('span', {}, title)), h('small', {}, note)];
  if (!click) {
    return h('div', props, ...kids);
  }
  const el = h('button', { ...props, type: 'button', 'data-item': item, disabled: off }, ...kids);
  el.addEventListener('click', click);
  return el;
}

function curve(from, to, status) {
  const x = from.x + NODE.width;
  const y = from.y + NODE.height / 2;
  const end = to.y + NODE.height / 2;
  const half = (to.x - x) / 2;
  const d = `M${x} ${y}C${x + half} ${y} ${to.x - half} ${end} ${to.x} ${end}`;
  return s('path', { d, 'data-to': status });
}

/** The counts of the head: `4 settled`, `3 asking`, … */
function legend(nodes) {
  const counts = STATUSES.map((status) => {
    const count = nodes.filter((n) => n.status === status).length;
    const mark = status === 'lookup' ? null : MARKS[status]();
    return h('span', { 'data-status': status }, mark, `${count} ${status}`);
  });
  return h('p', { class: 'tree-legend' }, ...counts);
}

/** The place of each node and of the idea in rem, and the size of the whole drawing. */
function places(nodes) {
  const sizes = Map.groupBy(nodes, (n) => n.column);
  const tallest = Math.max(1, ...[...sizes.values()].map((list) => list.length));
  const middle = ((tallest - 1) * STEP.y) / 2;
  // The idea takes the first column.
  const at = new Map(
    nodes.map((n) => {
      const y = n.row * STEP.y + ((tallest - sizes.get(n.column).length) * STEP.y) / 2;
      return [n.id, { x: (n.column + 1) * STEP.x, y }];
    }),
  );
  const root = { x: 0, y: middle };
  const width = Math.max(0, ...[...at.values()].map((p) => p.x)) + NODE.width;
  const height = (tallest - 1) * STEP.y + NODE.height;
  return { at, root, width, height };
}

/** The box of each decision; a settled one is a button that changes its answer. */
function decisionBoxes({ ui, session, byId, reopens }, at) {
  const off = session.state === 'thinking' || ui.state.sending;
  return session.decisions.map((d) => {
    const n = byId.get(d.id);
    const asked = n.status === 'asking' && !n.lookup;
    const settled = n.status === 'settled';
    // Only a settled decision has an answer that the change removes.
    const reopened = () =>
      reopens(n.id)
        .map((id) => byId.get(id))
        .filter((other) => other.status === 'settled');
    return box({
      status: n.status,
      title: asked ? `${label(session, d)} ${nameOf(n.id)}` : nameOf(n.id),
      note: noteOf(n, byId),
      hint: settled ? `${n.question} ${answerText(n.answer)}` : n.question,
      at: at.get(n.id),
      click: settled ? () => change(ui, n, reopened()) : null,
      off,
      item: `node:${n.id}`,
    });
  });
}

/** The middle column with the design tree; `toggle` switches to the selected ticket, null with no draft. */
export function designTree(ui, session, toggle = null) {
  const { nodes, edges, reopens } = treeLayout(session.decisions);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const { at, root, width, height } = places(nodes);
  const paths = [
    ...nodes.filter((n) => n.column === 0).map((n) => curve(root, at.get(n.id), n.status)),
    ...edges.map(({ from, to }) => curve(at.get(from), at.get(to), byId.get(to).status)),
  ];
  const drawn = decisionBoxes({ ui, session, byId, reopens }, at);
  const idea = box({
    status: 'settled',
    title: titleOf(session),
    note: 'the idea',
    hint: session.idea ?? titleOf(session),
    at: root,
  });
  const lines = s('svg', { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' }, ...paths);
  const graph = h(
    'div',
    { class: 'tree-graph', style: `width:${width}rem;height:${height}rem` },
    lines,
    idea,
    ...drawn,
  );
  const help =
    'Each node is one decision. A locked node opens when the decisions it depends on are settled. ' +
    'Select a settled node to change its answer: the nodes after it open again.';
  return h(
    'section',
    { class: 'plan-tree', 'aria-label': 'Design tree' },
    toggle,
    h('header', {}, h('h2', {}, 'Design tree'), legend(nodes)),
    h('div', { class: 'tree-scroll' }, graph),
    h('p', { class: 'plan-note' }, help),
  );
}
