import { counts } from '../../shell/chat-steps.mjs';
import { h } from '../../shell/dom.mjs';
import { doneItems, leaveAfterCommit } from '../../shell/draft-done.mjs';
import { acceptedOn, actingOn, draftAct, draftOn, onDrafts } from '../../shell/drafts.mjs';
import { parseHash } from '../../shell/router.mjs';

const OWN = /(?:^|\/)webui\/v2\/(?<rest>[\w./-]+\.css)$/u;
const SHOWN = 12;
const ROOTS = new Set(['', ':root', 'html', ':root, :host']);

const LOAD_MS = 8000;

const worn = { id: null, sheets: [] };
let last = Promise.resolve();
const seen = { self: false, redraw: () => {} };
let slot = null;

export const ownSheet = (file) => OWN.exec(file)?.groups.rest ?? null;

export const servedPath = (pathname) => pathname.replace(/^\/@[^/]+(?=\/)/u, '');

export const whereWords = (where) => (ROOTS.has(where ?? '') ? '' : where);

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function swatch(value) {
  if (!value || !globalThis.CSS?.supports?.('color', value)) {
    return null;
  }
  return h('i', { class: 'ui-spec-swatch', style: `--c: ${value}`, 'aria-hidden': 'true' });
}

const valueOf = (value, none) =>
  value === null ? h('span', { class: 'ui-draft-none' }, none) : h('span', {}, swatch(value), h('code', {}, value));

function tokenRow(token) {
  const where = whereWords(token.where);
  return h(
    'li',
    { 'data-mark': token.before === null ? 'new' : token.after === null ? 'removed' : 'changed' },
    h('code', { class: 'ui-draft-name' }, `--${token.name}`),
    where ? h('small', { title: 'The rule that sets it' }, where) : null,
    valueOf(token.before, 'Not set'),
    h('span', { class: 'ui-draft-to', 'aria-hidden': 'true' }, '→'),
    valueOf(token.after, 'Removed'),
  );
}

function fileRow(file) {
  return h(
    'li',
    {},
    h('code', { class: 'ui-draft-name' }, file.path),
    file.fresh ? h('span', { class: 'chip', 'data-tone': 'green' }, 'New file') : null,
    h('small', { class: 'ck-meta' }, ...counts(file.edit)),
  );
}

function boxItems(draft) {
  const tokens = draft.preview?.tokens ?? [];
  const acting = actingOn(draft.id);
  const button = (act, label, cls) => {
    const el = h(
      'button',
      { type: 'button', class: cls, 'data-draft': act, disabled: acting !== null },
      acting === act ? `${label}…` : label,
    );
    el.addEventListener('click', () => void draftAct(act, draft.id));
    return el;
  };
  const wears = worn.id === draft.id && worn.sheets.length > 0;
  const live = wears
    ? 'This page is drawn with the draft while you look at this view.'
    : 'The colours below are the values before and after.';
  return [
    h('p', { class: 'banner', 'data-tone': 'blue', role: 'status' }, `Draft: ${draft.title}`),
    draft.facts?.length > 0
      ? h(
          'div',
          { class: 'ui-draft-facts' },
          ...draft.facts.map((fact) => h('span', { class: 'chip', 'data-tone': fact.tone }, fact.text)),
        )
      : null,
    tokens.length > 0
      ? h(
          'ul',
          { class: 'ui-draft-tokens', 'aria-label': 'Tokens the draft changes' },
          ...tokens.slice(0, SHOWN).map(tokenRow),
        )
      : null,
    tokens.length > SHOWN
      ? h('p', { class: 'ui-draft-hint' }, `And ${plural(tokens.length - SHOWN, 'more token')}.`)
      : null,
    h('ul', { class: 'ui-draft-files', 'aria-label': 'Files the draft changes' }, ...draft.files.map(fileRow)),
    h('p', { class: 'ui-draft-hint' }, `${live} Nothing is written until you accept. Reply in the chat to change it.`),
    h('div', { class: 'ui-draft-acts' }, button('accept', 'Accept', 'primary'), button('discard', 'Discard', '')),
  ].filter(Boolean);
}

function paint() {
  if (!slot) {
    return;
  }
  const draft = draftOn('ui');
  const done = draft ? null : acceptedOn('ui');
  slot.hidden = !draft && !done;
  slot.dataset.state = draft ? 'open' : 'accepted';
  slot.replaceChildren(...(draft ? boxItems(draft) : done ? doneItems(done, { after: 'This view shows it.' }) : []));
}

const linkOf = (rest) =>
  [...document.querySelectorAll('link[rel="stylesheet"]:not([data-draft-sheet])')].find(
    (link) => servedPath(new URL(link.href, location.href).pathname) === `/v2/${rest}`,
  ) ?? null;

const loaded = (link) =>
  new Promise((done) => {
    link.addEventListener('load', () => done(true), { once: true });
    link.addEventListener('error', () => done(false), { once: true });
    setTimeout(() => done(false), LOAD_MS);
  });

async function wear(draft) {
  const made = [];
  for (const file of draft.files) {
    const rest = ownSheet(file.path);
    const link = rest ? linkOf(rest) : null;
    if (link) {
      const href = `/pet/draft/sheet?id=${encodeURIComponent(draft.id)}&path=${encodeURIComponent(file.path)}`;
      const sheet = h('link', { rel: 'stylesheet', href, 'data-draft-sheet': rest });
      const ready = loaded(sheet);
      link.after(sheet);
      made.push({ link, sheet, ready });
    }
  }
  const ok = await Promise.all(made.map((one) => one.ready));
  return made.filter((one, at) => {
    if (!ok[at]) {
      one.sheet.remove();
    }
    return ok[at];
  });
}

async function reread(link) {
  if (!link.isConnected) {
    return;
  }
  const url = new URL(link.href, location.href);
  url.searchParams.set('at', String(Date.now()));
  const next = link.cloneNode();
  next.href = `${url.pathname}${url.search}`;
  next.disabled = false;
  const ready = loaded(next);
  link.after(next);
  if (await ready) {
    link.remove();
  } else {
    next.remove();
    link.disabled = false;
  }
}

async function change() {
  const onUi = parseHash(location.hash).view === 'ui';
  const open = draftOn('ui');
  const draft = seen.self && onUi ? open : null;
  const want = draft?.id ?? null;
  if (want === worn.id) {
    paint();
    return;
  }
  const old = worn.sheets;
  if (worn.id !== null && open?.id !== worn.id) {
    await Promise.all(old.map(({ link }) => reread(link)));
  } else {
    for (const { link } of old) {
      link.disabled = false;
    }
  }
  const sheets = draft ? await wear(draft) : [];
  for (const { sheet } of old) {
    sheet.remove();
  }
  for (const { link } of sheets) {
    link.disabled = true;
  }
  Object.assign(worn, { id: want, sheets });
  paint();
  if ((old.length > 0 || sheets.length > 0) && onUi) {
    seen.redraw();
  }
}

function sync() {
  last = last.then(change, change);
  return last;
}

export function draftSlot({ self, redraw }) {
  Object.assign(seen, { self, redraw });
  if (!slot) {
    slot = h('section', { class: 'ui-draft', 'aria-label': 'Draft from the chat', hidden: true });
    leaveAfterCommit('ui');
    onDrafts(() => void sync());
    globalThis.addEventListener('hashchange', () => void sync());
  }
  void sync();
  return slot;
}
