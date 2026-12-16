// The Fix button of the Brief tab: it asks for a proposed ticket text (`POST /ticket/fix`) and shows the sections
// it changes, to discard or to save through `POST /ticket/edit`. SPEC section 5.3.
import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';

/** The fix of each ticket: `{ busy, body, updatedAt, error }`; `body` is null until a proposal came. */
const fixes = new Map();

export const dropFix = (id) => fixes.delete(id);

export function actionButton(label, act, run, props = {}) {
  const el = h('button', { type: 'button', 'data-act': `ticket:${act}`, ...props }, label);
  el.addEventListener('click', run);
  return el;
}

async function post(path, data) {
  try {
    const headers = { 'content-type': 'application/json' };
    const response = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...data, confirm: true }),
    });
    const reply = await response.json();
    return response.ok ? reply : { error: reply.error };
  } catch (error) {
    return { error: failureOf(error) };
  }
}

/** Saves `edit` of the ticket; resolves to the error, or null. */
export async function sendEdit(at, edit, updatedAt) {
  const reply = await post('/ticket/edit', { key: at.key, n: at.n, edit, updatedAt });
  return reply.error ?? null;
}

async function ask(b, at) {
  const fix = { busy: true, body: null, updatedAt: b.updatedAt, error: null };
  fixes.set(at.id, fix);
  at.again();
  const reply = await post('/ticket/fix', { key: at.key, n: at.n });
  fix.busy = false;
  fix.body = reply.body ?? null;
  fix.error = reply.error ?? null;
  at.again();
}

async function keep(fix, at) {
  fix.busy = true;
  fix.error = null;
  at.again();
  fix.error = await sendEdit(at, { body: fix.body }, fix.updatedAt);
  fix.busy = false;
  if (fix.error) {
    at.again();
    return;
  }
  fixes.delete(at.id);
  at.reread();
}

export function fixButton(b, at) {
  const fix = fixes.get(at.id);
  const waiting = Boolean(fix?.busy && fix.body === null);
  const run = () => void ask(b, at);
  const label = waiting ? 'Fixing…' : 'Fix';
  return h('div', { class: 'edit-buttons' }, actionButton(label, 'fix', run, { disabled: Boolean(fix?.busy) }));
}

/** The text of each section of an issue body, by its heading; the text before the first heading is `Ticket`. */
function sectionsOf(body) {
  const sections = new Map();
  let title = 'Ticket';
  for (const line of String(body ?? '').split(/\r?\n/u)) {
    const heading = /^#{1,6}\s+(?<title>.+)$/u.exec(line)?.groups.title.trim();
    if (heading) {
      title = heading;
    }
    sections.set(title, `${sections.get(title) ?? ''}${heading ? '' : `${line}\n`}`);
  }
  return new Map(Array.from(sections, ([name, text]) => [name, text.trim()]));
}

/** The sections that differ between two bodies, as `[heading, new text]`. */
function changedSections(was, next) {
  const before = sectionsOf(was);
  const after = sectionsOf(next);
  const changed = [...after].filter(([name, text]) => (before.get(name) ?? '') !== text);
  const removed = [...before].filter(([name, text]) => !after.has(name) && text);
  return [...changed, ...removed.map(([name]) => [name, '(removed)'])];
}

/** The nodes of the proposal of the ticket, or of why there is none; none before Fix ran. */
export function proposalOf(b, at) {
  const fix = fixes.get(at.id);
  if (!fix) {
    return [];
  }
  const error = fix.error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, fix.error) : null;
  if (fix.body === null) {
    return [error];
  }
  const changed = changedSections(b.body, fix.body);
  const sections = changed.map(([name, text]) =>
    h('section', { class: 'proposal' }, h('h3', {}, `${name} · proposed by Fix`), h('div', { class: 'prose' }, text)),
  );
  const discard = () => {
    fixes.delete(at.id);
    at.again();
    // A refused save may mean the ticket changed since it was read.
    at.reread();
  };
  const buttons = h(
    'div',
    { class: 'edit-buttons' },
    actionButton('Discard', 'fix-discard', discard, { disabled: fix.busy }),
    actionButton(fix.busy ? 'Saving…' : 'Keep and save', 'fix-keep', () => void keep(fix, at), {
      class: 'primary',
      disabled: fix.busy || changed.length === 0,
    }),
  );
  const none = changed.length === 0 ? h('p', { class: 'muted' }, 'Fix proposes no change.') : null;
  return [...sections, none, error, buttons];
}
