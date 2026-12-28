import { setupButton } from './agent-button.mjs';
import { h } from './dom.mjs';
import { noteParts } from './note-parts.mjs';
import { repairWords } from './repair-words.mjs';

export const SETUP_LATER_KEY = 'webui.setup-later';
export const SETUP_ACTS =
  'Its chat opens on Acts alone, so it works without a question for each file. Nothing starts until you press Enter.';

const CHOOSE = 'choose';
const QUIET_VIEWS = new Set(['plan', 'feature']);
const OWN_VIEWS = new Set(['health', 'start']);

const pageStorage = () => globalThis.localStorage ?? null;

function laterOf(storage) {
  try {
    return JSON.parse(storage?.getItem(SETUP_LATER_KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

const failing = ({ checks }) =>
  (Array.isArray(checks) ? checks : [])
    .filter((c) => !c.optional && !c.extra && ['warn', 'fail'].includes(c.status))
    .map(({ id, provider }) => [id, provider].filter(Boolean).join(':'));

export function setupLater(root, checks, storage = pageStorage()) {
  try {
    storage?.setItem(SETUP_LATER_KEY, JSON.stringify({ ...laterOf(storage), [root ?? '']: checks }));
  } catch {
    return;
  }
}

export const laterSetup = (model, storage = pageStorage()) =>
  setupLater(model?.webui?.root, failing(model?.health ?? {}), storage);

export function setupNote(model, view, storage = pageStorage()) {
  if (model?.webui?.choose) {
    const root = model.webui.root ?? '';
    return OWN_VIEWS.has(view) || laterOf(storage)[root] === CHOOSE ? null : { root, choose: true };
  }
  const health = model?.health;
  const left = health?.left ?? 0;
  if (OWN_VIEWS.has(view) || left === 0 || !health?.setup) {
    return null;
  }
  const root = model?.webui?.root ?? '';
  const shared = model?.webui?.private?.sharedRepo;
  const repair = model?.webui?.repair?.left > 0 ? repairWords(model.webui.repair) : null;
  const note = {
    root,
    left,
    blocking: health.blocking ?? 0,
    checks: failing(health),
    prompt: health.setup,
    ...(shared && { shared }),
    ...(repair && { repair }),
  };
  if (note.blocking > 0) {
    return note;
  }
  const put = laterOf(storage)[root];
  const known = Array.isArray(put) && note.checks.every((id) => put.includes(id));
  return known || QUIET_VIEWS.has(view) ? null : note;
}

const offer = (shared) =>
  shared
    ? `Delamain can write your private files. Nothing is added to ${shared}.`
    : `Delamain can write the missing files, install the tools and run the gates. ${SETUP_ACTS}`;

function laterButton(root, put, storage, changed) {
  const later = h('button', { type: 'button', class: 'btn ghost' }, 'Later');
  later.addEventListener('click', () => {
    setupLater(root, put, storage);
    changed();
  });
  return later;
}

const choiceNote = (root, storage, changed) =>
  noteParts(
    'Choose how Delamain lives in this repo',
    'Others push to it. Set it up just for you, or for the team. Nothing is created until you choose.',
    h('a', { class: 'button primary', href: '#health/private' }, 'Choose'),
    laterButton(root, CHOOSE, storage, changed),
  );

export const stepsLink = (big = false) =>
  h('a', { class: `button primary${big ? ' big' : ''}`, href: '#start' }, 'Fix it step by step');

export function drawSetupNote(strip, model, view, { draft, storage = pageStorage(), changed = () => {} } = {}) {
  const note = setupNote(model, view, storage);
  strip.hidden = !note;
  if (!note) {
    strip.replaceChildren();
    return;
  }
  const loud = note.choose || note.blocking > 0;
  strip.dataset.tone = note.blocking > 0 ? 'red' : 'amber';
  strip.dataset.kind = loud ? 'loud' : 'strip';
  if (note.choose) {
    strip.replaceChildren(...choiceNote(note.root, storage, changed));
    return;
  }
  const title = `${note.left} ${note.left === 1 ? 'thing' : 'things'} left to set up`;
  const agent = setupButton(note.repair ? 'Let a chat do all of it' : 'Let Delamain set it up', note.prompt, draft, {
    primary: loud && !note.repair,
  });
  const steps = note.repair ? stepsLink() : null;
  if (loud) {
    const stops = `${note.blocking} of them ${note.blocking === 1 ? 'blocks' : 'block'} Start.`;
    strip.replaceChildren(...noteParts(title, `${stops} ${note.repair ?? offer(note.shared)}`, steps, agent));
    return;
  }
  const safe = note.shared ? `Nothing is blocked. Nothing is added to ${note.shared}.` : 'Nothing is blocked.';
  const quiet = note.repair ?? safe;
  strip.replaceChildren(
    h(
      'div',
      { class: 'setup-note-text' },
      h('b', {}, title),
      h('span', { title: note.repair ? safe : SETUP_ACTS }, quiet),
    ),
    h('div', { class: 'setup-note-acts' }, steps ?? agent, laterButton(note.root, note.checks, storage, changed)),
  );
}
