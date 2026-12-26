import { h } from '../../shell/dom.mjs';
import { fenced, markdown } from '../inspector/ticket-markdown.mjs';
import { asks, heldOf, pane } from './plan-pane.mjs';
import { glyph, mark } from './plan-rail.mjs';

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

function rowsOf(session, sections) {
  const tickets = list(session.draft?.tickets);
  return sections.map(({ name }) => {
    const into = tickets.flatMap((t, i) => (list(t.from?.sections).includes(name) ? [`T${i + 1}`] : []));
    const none = tickets.length > 0 ? 'No ticket names this section.' : 'Ask in the chat to change it.';
    return {
      key: name,
      item: 'section',
      lead: mark('done'),
      name,
      says: into.length > 0 ? `Goes into ${into.join(', ')}.` : none,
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

const stamp = () => h('span', { class: 'pf-stamp' }, glyph('check'), 'Approved');

const still = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function specWork(session, ui = null, stamped = session.scopeState === 'approved') {
  const sections = sectionsOf(session.draft?.body ?? '');
  const held = heldOf(session, 'spec');
  const rows = rowsOf(session, sections);
  if (!rows.some((one) => one.key === held.at)) {
    held.at = rows[0]?.key ?? null;
  }
  const page = h(
    'div',
    { class: 'pc-page pc-read', tabindex: '-1' },
    ...sections.map(({ name, text }) =>
      h('section', { 'data-section': name, 'aria-label': name }, h('h2', {}, name), markdown(text)),
    ),
  );
  const sheet = h(
    'article',
    { class: 'pf-sheet', 'data-sheet': '', 'data-full': '', 'data-ok': stamped ? 'true' : null, 'aria-label': 'Scope' },
    h('header', {}, h('h2', {}, session.draft?.title ?? 'Scope'), stamped ? stamp() : null),
    page,
  );
  let hold = null;
  const view = pane({
    groups: [{ name: 'Sections', rows }],
    held,
    main: sheet,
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
