import { h } from '../../shell/dom.mjs';
import { fenced, markdown } from '../inspector/ticket-markdown.mjs';
import { asks, heldOf, pane } from './plan-pane.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const HEADING = /^##\s+(?<name>.+?)\s*#*\s*$/u;

export function sectionsOf(body) {
  const sections = [];
  for (const { line, code } of fenced(body)) {
    const name = code ? null : HEADING.exec(line)?.groups.name;
    if (name) {
      sections.push({ name, lines: [] });
    } else if (sections.length > 0) {
      sections.at(-1).lines.push(line);
    } else if (line.trim() !== '' && !line.startsWith('# ')) {
      sections.push({ name: 'Start', lines: [line] });
    }
  }
  return sections.map(({ name, lines }) => ({ name, text: lines.join('\n') }));
}

const STATE = { done: 'done', waiting: 'waiting', locked: 'locked' };
const WORDS = { done: 'Settled.', waiting: 'Waits for an answer.', locked: 'Waits for the questions before it.' };

function rowsOf(session, sections) {
  if (sections.length === 0) {
    return list(session.outline).map(({ title, status }) => ({
      key: title,
      item: 'section',
      lead: mark(STATE[status] ?? 'locked'),
      name: title,
      says: WORDS[status] ?? WORDS.locked,
    }));
  }
  const tickets = list(session.draft.tickets);
  return sections.map(({ name }) => {
    const into = tickets.flatMap((t, i) => (list(t.from?.sections).includes(name) ? [`T${i + 1}`] : []));
    return {
      key: name,
      item: 'section',
      lead: mark('done'),
      name,
      says: into.length > 0 ? `Goes into ${into.join(', ')}.` : 'No ticket names this section.',
    };
  });
}

function follow(page, held, view) {
  let mine = true;
  for (const event of ['wheel', 'pointerdown', 'touchstart']) {
    page.addEventListener(event, () => (mine = false), { passive: true });
  }
  page.addEventListener('scroll', () => {
    held.read = page.scrollTop;
    if (mine) {
      return;
    }
    const top = page.getBoundingClientRect().top + page.clientHeight / 4;
    const now = [...page.querySelectorAll('[data-section]')].findLast((el) => el.getBoundingClientRect().top <= top);
    if (now && now.dataset.section !== held.at) {
      held.at = now.dataset.section;
      view.tell();
      view.reveal();
    }
  });
  return () => {
    mine = true;
  };
}

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function specWork(session, ui = null) {
  const sections = sectionsOf(session.draft?.body ?? '');
  const held = heldOf(session, 'spec');
  const rows = rowsOf(session, sections);
  if (!rows.some((one) => one.key === held.at)) {
    held.at = rows[0]?.key ?? null;
  }
  const page = h(
    'div',
    { class: 'pc-page pc-read', tabindex: '-1' },
    ...(sections.length > 0
      ? sections.map(({ name, text }) =>
          h('section', { 'data-section': name, 'aria-label': name }, h('h2', {}, name), markdown(text)),
        )
      : [
          h(
            'p',
            { class: 'plan-note' },
            rows.length > 0
              ? 'The text comes when the questions are settled.'
              : 'The outline comes with the first round.',
          ),
        ]),
  );
  let hold = null;
  const view = pane({
    groups: [{ name: 'Sections', rows }],
    held,
    main: page,
    keep: true,
    label: 'Sections',
    ask: asks({ ui }, 'spec'),
    anchors: ['sections', 'text'],
    says: (one) => [h('b', {}, one.name), h('span', {}, one.says)],
    show: (one) => {
      hold();
      const el = [...page.querySelectorAll('[data-section]')].find((x) => x.dataset.section === one.key);
      el?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth', block: 'start' });
    },
  });
  hold = follow(page, held, view);
  globalThis.requestAnimationFrame?.(() => {
    page.scrollTop = held.read ?? 0;
  });
  return view.el;
}
