import { btn } from './code-block.mjs';
import { h, icon } from './dom.mjs';

const ROWS_MAX = 8;
const ACTS = { add: ['Adds', 'green'], change: ['Changes', 'amber'], drop: ['Drops', 'red'] };
const WAITS = { accept: 'Accepting…', discard: 'Dropping…', undo: 'Undoing…' };
const list = (value) => (Array.isArray(value) ? value : []);
const PLANNED = new Set(['name', 'scope', 'ticket']);
const othersOf = (item) =>
  list(item.lines).some(({ noun }) => PLANNED.has(noun))
    ? 'Nothing changes until you accept'
    : 'The other two views keep their approval';

const plural = (n, noun) => {
  const many = noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  return `${n} ${n === 1 ? noun : many}`;
};

const spin = () => h('span', { class: 'spinner' });

const line = (state, mark, ...words) =>
  h('p', { class: 'talk-answered talk-draft-line', 'data-state': state }, icon(mark), h('span', {}, ...words));

export const cardHead = (strong, title, { tone = 'blue', mark = 'pencil' } = {}) =>
  h(
    'header',
    {},
    h('span', { class: 'ck-ico', 'data-tone': tone }, icon(mark)),
    h('strong', {}, strong),
    h('span', {}, title),
  );

export function changeFacts(lines) {
  const counts = new Map();
  for (const { act, noun } of list(lines)) {
    const key = `${act}\n${noun}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, n]) => {
    const [act, noun] = key.split('\n');
    const [word, tone] = ACTS[act];
    return { tone, text: `${word} ${noun === 'user story' ? 'the user story' : plural(n, noun)}` };
  });
}

const rowOf = ({ act, noun, name, note }) =>
  h(
    'li',
    { 'data-act': act },
    h('span', { class: 'chip', 'data-tone': ACTS[act][1] }, ACTS[act][0]),
    h(
      'span',
      { class: 'talk-change-what' },
      h(noun === 'file' || noun === 'asset' ? 'code' : 'b', { title: name }, name),
      note ? h('span', { class: 'muted' }, ` ${note}`) : null,
    ),
  );

function rows(lines) {
  const all = list(lines);
  const more = all.slice(ROWS_MAX);
  return [
    h('ul', { class: 'talk-change-rows' }, ...all.slice(0, ROWS_MAX).map(rowOf)),
    more.length > 0
      ? h(
          'details',
          { class: 'talk-change-more' },
          h('summary', {}, `${more.length} more`),
          h('ul', { class: 'talk-change-rows' }, ...more.map(rowOf)),
        )
      : null,
  ];
}

const baseName = (file) => String(file).split('/').at(-1);

function unreadLine(unread) {
  const names = list(unread).map(baseName);
  return names.length > 0
    ? h(
        'p',
        { class: 'banner', 'data-size': 'line', 'data-tone': 'amber' },
        `It did not open ${names.join(', ')} first.`,
      )
    : null;
}

const props = (item, label) => ({
  class: 'talk-ask talk-draft talk-change',
  'data-state': item.state,
  'data-change': item.id,
  role: 'group',
  'aria-label': label,
});

function open(item, onChange, acting) {
  const button = (act, label, cls) =>
    btn(label, acting === act ? [spin(), WAITS[act]] : label, () => onChange?.(act, item.id), {
      cls,
      props: { 'data-draft': act, disabled: Boolean(acting) },
    });
  return h(
    'div',
    props(item, 'A change to this view'),
    cardHead('Change', item.title),
    h(
      'div',
      { class: 'talk-draft-facts' },
      ...changeFacts(item.lines).map((fact) => h('span', { class: 'chip', 'data-tone': fact.tone }, fact.text)),
      h('span', { class: 'chip', 'data-tone': 'grey' }, othersOf(item)),
    ),
    ...rows(item.lines),
    unreadLine(item.unread),
    h(
      'div',
      { class: 'talk-ask-row' },
      button('accept', 'Accept', 'primary'),
      button('discard', 'Discard', 'ghost'),
      h('span', { class: 'ck-meta talk-draft-hint' }, 'Nothing changes until you accept. Reply to change it.'),
    ),
  );
}

function accepted(item, onChange, acting) {
  return h(
    'div',
    { class: 'talk-change-done' },
    line('yes', 'pass', `In the contract: ${item.title}`),
    btn('Undo', acting === 'undo' ? [spin(), WAITS.undo] : 'Undo', () => onChange?.('undo', item.id), {
      cls: 'ghost',
      title: 'Put this view back as it was before this change',
      props: { 'data-draft': 'undo', disabled: Boolean(acting) },
    }),
  );
}

export function changeCard(item, onChange, ctx) {
  const acting = ctx?.acting?.(item.id) ?? null;
  switch (item.state) {
    case 'building':
      return h(
        'div',
        props(item, 'The agent prepares a change'),
        cardHead('Change', item.title),
        h('p', { class: 'ck-meta' }, spin(), ' Checking it…'),
      );
    case 'open':
      return open(item, onChange, acting);
    case 'accepted':
      return accepted(item, onChange, acting);
    case 'undone':
      return line('no', 'back', `Undone: ${item.title}`);
    case 'discarded':
      return line('no', 'died', `Discarded: ${item.title}. Nothing changed.`);
    case 'replaced':
      return line('gone', 'skip', `Replaced by a newer change: ${item.title}`);
    default:
      return h(
        'p',
        { class: 'talk-note', 'data-tone': 'bg' },
        `A change was not offered: ${String(item.error ?? '').split('\n')[0]}`,
      );
  }
}

export function drawingCard(item, onChange) {
  const name = item.title || item.screen;
  switch (item.state) {
    case 'drawing':
      return h(
        'div',
        props(item, 'The designer draws'),
        cardHead('Drawing', name, { mark: 'layers', tone: 'purple' }),
        h('p', { class: 'ck-meta' }, spin(), ` ${item.ask}`),
        h(
          'div',
          { class: 'talk-ask-row' },
          btn('Stop drawing', 'Stop', () => onChange?.('stop-drawing', item.screen), { cls: 'ghost' }),
          h('span', { class: 'ck-meta talk-draft-hint' }, 'It goes on by itself. You can keep talking.'),
        ),
      );
    case 'drawn':
      return h(
        'div',
        props(item, 'A new version of a drawing'),
        cardHead('Drawn', `${name}, version ${item.version}`, { mark: 'layers', tone: 'green' }),
        h(
          'div',
          { class: 'talk-ask-row' },
          btn('Look at it', 'Look at it', () => onChange?.('show', item), { cls: 'primary' }),
          h('span', { class: 'ck-meta talk-draft-hint' }, 'The versions before it are kept.'),
        ),
      );
    case 'stopped':
      return line('no', 'died', `Stopped: the drawing of ${name}`);
    default:
      return h(
        'p',
        { class: 'banner', 'data-size': 'line', 'data-tone': 'red', role: 'status' },
        `${name} was not drawn: ${item.error}`,
      );
  }
}
