// The tabs of the inspector: Timeline, Brief, Diff and Transcripts. The last three come from `GET /ticket`.
// SPEC section 5.3.
import { codeLink } from './branches.mjs';
import { h } from './dom.mjs';
import { timeline } from './timeline.mjs';

const TABS = ['Timeline', 'Brief', 'Diff', 'Transcripts'];
/** The detail of each ticket: `{ stamp, data, draw }`; `data` is null while the first read runs. */
const cache = new Map();
let chosen = 'Timeline';

/** The tab the inspector shows. */
export const chosenTab = () => chosen;

async function read({ key, n }) {
  try {
    const response = await fetch(`/ticket?${new URLSearchParams({ key, n })}`);
    const data = await response.json();
    return response.ok ? data : { error: data.error };
  } catch (error) {
    return { error: error.message };
  }
}

async function refresh(entry, ticket) {
  entry.data = await read(ticket);
  entry.draw(entry.data);
}

/** Calls `draw` with the detail of the ticket: what was read before, and again when its `stamp` changed. */
function withDetail({ key, n, stamp }, draw) {
  const id = `${key}/${n}`;
  const entry = cache.get(id) ?? { data: null, stamp: null };
  cache.set(id, entry);
  entry.draw = draw;
  draw(entry.data);
  if (entry.stamp !== stamp) {
    entry.stamp = stamp;
    void refresh(entry, { key, n });
  }
}

const note = (text) => h('p', { class: 'muted' }, text);
const part = (title, ...kids) => h('section', {}, h('h3', {}, title), ...kids);
const prose = (text, none) => (text ? h('div', { class: 'prose' }, text) : note(none));

function ticketLinks(numbers, { feature }) {
  if (numbers.length === 0) {
    return note('None');
  }
  const links = numbers.map((n) => h('a', { href: `#feature/${feature}?sel=${n}` }, `#${n}`));
  return h('p', { class: 'links' }, ...links);
}

function brief({ brief: b }, at) {
  const items = b.acceptance.map(({ text, done }) =>
    h(
      'li',
      { 'data-done': String(done) },
      h('span', { role: 'img', 'aria-label': done ? 'met' : 'open' }, done ? '✓' : '○'),
      h('span', {}, text),
    ),
  );
  return [
    b.error ? note(b.error) : null,
    part('Ticket', prose(b.body, 'No text.')),
    part('Acceptance', items.length > 0 ? h('ul', { class: 'accept' }, ...items) : note('None')),
    part('Test seam', prose(b.seam, 'None')),
    part('Blocked by', ticketLinks(b.blockedBy, at)),
    part('Blocks', ticketLinks(b.blocks, at)),
  ];
}

function lineKind(line) {
  if (/^(?:diff |index |--- |\+\+\+ )/u.test(line)) {
    return 'file';
  }
  return { '+': 'add', '-': 'del', '@': 'hunk' }[line[0]] ?? null;
}

function diff({ diff: d }) {
  if (!d.text) {
    return [note('No diff: the ticket has no integration branch and no commit.')];
  }
  const lines = d.text.split('\n').map((line) => h('span', { 'data-kind': lineKind(line) }, `${line}\n`));
  const cut = d.cut ? h('p', { class: 'cut-note' }, 'The diff is cut: only the first 2000 lines show.') : null;
  return [cut, h('pre', { class: 'diff', tabindex: '0' }, ...lines)];
}

function transcripts({ transcripts: list }, { root }) {
  if (list.length === 0) {
    return [note('No transcript.')];
  }
  const rounds = Map.groupBy(list, (t) => t.round);
  return Array.from(rounds, ([round, streams]) => {
    const rows = streams.map(({ role, path }) => {
      const file = h('code', {}, path.split('/').at(-1));
      return h('li', {}, h('b', {}, role), h('a', { href: codeLink(root, path), title: path }, file));
    });
    return part(`Round ${round}`, h('ul', { class: 'streams' }, ...rows));
  });
}

const DRAW = { Brief: brief, Diff: diff, Transcripts: transcripts };

function tabBar(redraw) {
  const buttons = TABS.map((name) => {
    const props = { type: 'button', role: 'tab', 'data-act': `tab:${name}`, 'aria-selected': String(name === chosen) };
    const button = h('button', props, name);
    button.addEventListener('click', () => {
      chosen = name;
      redraw();
    });
    return button;
  });
  return h('div', { class: 'tabs', role: 'tablist' }, ...buttons);
}

/** The content of the body for what was read of the ticket. */
function content(data, at) {
  if (!data) {
    return [note('Loading…')];
  }
  return data.error ? [note(data.error)] : DRAW[chosen](data, at).filter(Boolean);
}

/**
 * The tab bar and the body of the chosen tab. `at` holds the run `key`, the `live` agents, the `pipeline` of the
 * ticket, the repo `root`, the parent number (`feature`) and `redraw`.
 */
export function ticketTabs(ticket, at) {
  const bar = tabBar(at.redraw);
  if (chosen === 'Timeline') {
    return [bar, timeline(ticket, at.live, at.pipeline, at.models)];
  }
  const body = h('div', { class: 'tab-body', 'data-tab-body': chosen });
  const stamp = JSON.stringify([ticket.phase, ticket.step, ticket.round, ticket.commit, at.live.length]);
  withDetail({ key: at.key, n: ticket.n, stamp }, (data) => {
    // A later tab has its own body.
    if (body.dataset.tabBody === chosen) {
      body.replaceChildren(...content(data, at));
    }
  });
  return [bar, body];
}
