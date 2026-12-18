import { branchQuery } from '../../shell/branch-menu.mjs';
import { h } from '../../shell/dom.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { failureOf } from '../../shell/failure.mjs';

const PAGES = {
  rules: 'Rules',
  map: 'Map',
  glossary: 'Glossary',
  adr: 'ADRs',
  standards: 'Coding standards',
  studies: 'Studies',
};
const TERM = /^\*\*(?<name>[^*]+)\*\*[ \t]*:/u;

export const slug = (term) =>
  term
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, '-')
    .replaceAll(/^-|-$/gu, '');

const decoded = (part) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

const nameOf = (file) => file.split('/').at(-1).replace(/\.md$/u, '');

function parts(text) {
  const out = [{ term: null, lines: [] }];
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const name = TERM.exec(line)?.groups.name.trim();
    const last = out.at(-1);
    if (name) {
      out.push({ term: name, lines: [line] });
    } else if (last.term && (!line.trim() || line.startsWith('#'))) {
      out.push({ term: null, lines: [line] });
    } else {
      last.lines.push(line);
    }
  }
  return out.map(({ term, lines }) => ({ term, text: lines.join('\n') }));
}

function glossary(doc, wanted) {
  const terms = [];
  const body = parts(doc.text).flatMap(({ term, text }) => {
    if (!term) {
      return renderMarkdown(text);
    }
    const anchor = slug(term);
    const nodes = renderMarkdown(text.replaceAll(/\n(?=_Avoid_)/gu, '\n\n'));
    const target = anchor === wanted ? true : null;
    const el = h('article', { class: 'term', id: `term-${anchor}`, 'data-target': target }, ...nodes);
    el.append(h('a', { href: `#health/docs/glossary/${anchor}`, 'aria-label': `Link to ${term}` }, '#'));
    terms.push({ el, anchor, words: text.toLowerCase() });
    return [el];
  });
  const search = h('input', { type: 'search', class: 'docs-search', 'aria-label': 'Search the terms' });
  search.setAttribute('placeholder', 'Search the terms');
  const none = h('p', { class: 'docs-empty' }, 'No term matches.');
  none.hidden = true;
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    for (const { el, words } of terms) {
      el.hidden = !words.includes(query);
    }
    none.hidden = terms.some(({ el }) => !el.hidden);
  });
  const target = terms.find(({ anchor }) => anchor === wanted)?.el;
  return { nodes: [search, none, ...body], target };
}

function adrList(docs) {
  const rows = docs.map((doc) =>
    h(
      'li',
      {},
      h('a', { href: `#health/docs/adr/${nameOf(doc.path)}` }, doc.title),
      h('span', { class: 'adr-meta' }, `${doc.status ?? 'no status'} · ${doc.date ?? 'no date'}`),
    ),
  );
  return h('ul', { class: 'adr-list' }, ...rows);
}

function article(doc) {
  const meta = doc.kind === 'adr' ? `${doc.path} · ${doc.status ?? 'no status'} · ${doc.date ?? 'no date'}` : doc.path;
  return h('article', { 'data-doc': doc.path }, h('p', { class: 'docs-path' }, meta), ...renderMarkdown(doc.text));
}

let onBranch = '';

async function read(query) {
  const response = await fetch(`/context-docs${query}${query ? onBranch.replace('?', '&') : onBranch}`);
  const body = await response.json();
  if (body.error) {
    throw new Error(body.error);
  }
  return body;
}

const readDoc = (doc) => read(`?path=${encodeURIComponent(doc.path)}`);

function source(doc, wanted) {
  let fenced = false;
  const rows = doc.text
    .replaceAll('\r\n', '\n')
    .split('\n')
    .map((text, at) => {
      if (/^[ \t]*(?:```|~~~)/u.test(text)) {
        fenced = !fenced;
      }
      const level = fenced ? 0 : (/^(#{1,6})[ \t]/u.exec(text)?.[1].length ?? 0);
      const body = level ? h(`h${level}`, {}, text) : text;
      return h('li', { 'data-line': at + 1, 'data-target': at + 1 === wanted ? true : null }, body);
    });
  const el = h('article', { 'data-doc': doc.path }, h('p', { class: 'docs-path' }, doc.path));
  el.append(h('ol', { class: 'docs-lines' }, ...rows));
  return { nodes: [el], target: rows[wanted - 1] };
}

async function content(page, item, line) {
  if (page === 'lines') {
    return source(await readDoc({ path: item }), Number(line));
  }
  const { docs } = await read('');
  if (!Object.hasOwn(PAGES, page)) {
    const links = docs.map((doc) => {
      const tail = doc.kind === 'adr' || doc.kind === 'studies' ? `${doc.kind}/${nameOf(doc.path)}` : doc.kind;
      return h('li', {}, h('a', { href: `#health/docs/${tail}` }, doc.title));
    });
    return { nodes: [h('ul', {}, ...links)] };
  }
  const mine = docs.filter((doc) => doc.kind === page);
  const listed = page === 'adr' || page === 'studies';
  const one = listed && item ? mine.find((doc) => nameOf(doc.path) === item) : null;
  if (mine.length === 0 || (listed && item && !one)) {
    return { nodes: [h('p', { class: 'docs-empty' }, 'This repo has no such doc.')] };
  }
  if (page === 'adr') {
    return { nodes: [one ? article(await readDoc(one)) : adrList(mine)] };
  }
  if (page === 'studies') {
    return { nodes: [article(await readDoc(one ?? mine[0]))] };
  }
  const full = await Promise.all(mine.map((doc) => readDoc(doc)));
  return page === 'glossary' ? glossary(full[0], slug(item)) : { nodes: full.map((doc) => article(doc)) };
}

function navigation(page) {
  const links = Object.entries(PAGES).map(([id, title]) =>
    h('a', { href: `#health/docs/${id}`, 'aria-current': id === page ? 'page' : null }, title),
  );
  return h('nav', { class: 'docs-nav', 'aria-label': 'Docs' }, h('a', { href: '#health' }, 'Back to Health'), ...links);
}

async function fill(box, page, item, line) {
  let shown;
  try {
    shown = await content(page, item, line);
  } catch (error) {
    shown = { nodes: [h('p', {}, failureOf(error))] };
  }
  box.replaceChildren(...shown.nodes);
  shown.target?.scrollIntoView({ block: 'start' });
}

export function renderDocs(el, [page = '', item = '', line = ''], viewed = { query: null }) {
  if (page === '') {
    location.replace('#health/docs/rules');
    return;
  }
  const wanted = decoded(item);
  onBranch = branchQuery(viewed);
  const seen = `${page}/${wanted}/${line}${onBranch}`;
  if (el.querySelector(':scope > .docs')?.dataset.seen === seen) {
    return;
  }
  const head = h('header', { class: 'health-head' }, h('h1', {}, PAGES[page] ?? 'Docs'), h('p', {}, 'Health docs'));
  const box = h('div', {}, h('p', { class: 'docs-empty' }, 'Reading.'));
  el.replaceChildren(head, h('div', { class: 'docs', 'data-seen': seen }, navigation(page), box));
  void fill(box, page, wanted, line);
}
