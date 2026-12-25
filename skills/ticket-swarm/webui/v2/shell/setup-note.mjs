import { agentButton } from './agent-button.mjs';
import { h } from './dom.mjs';

export const SETUP_LATER_KEY = 'webui.setup-later';
export const SETUP_ASKS = 'The agent asks you before it writes a file or installs anything.';

const CHOOSE = 'choose';
const pageStorage = () => globalThis.localStorage ?? null;

function laterOf(storage) {
  try {
    return JSON.parse(storage?.getItem(SETUP_LATER_KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

export function setupLater(root, left, storage = pageStorage()) {
  try {
    storage?.setItem(SETUP_LATER_KEY, JSON.stringify({ ...laterOf(storage), [root ?? '']: left }));
  } catch {
    return;
  }
}

export function setupNote(model, view, storage = pageStorage()) {
  if (model?.webui?.choose) {
    const root = model.webui.root ?? '';
    return view === 'health' || laterOf(storage)[root] === CHOOSE ? null : { root, choose: true };
  }
  const health = model?.health;
  const left = health?.left ?? 0;
  if (view === 'health' || left === 0 || !health?.setup) {
    return null;
  }
  const root = model?.webui?.root ?? '';
  const put = laterOf(storage)[root];
  if (typeof put === 'number' && left <= put) {
    return null;
  }
  return { root, left, prompt: health.setup };
}

function laterButton(root, left, storage, changed) {
  const later = h('button', { type: 'button', class: 'btn ghost' }, 'Later');
  later.addEventListener('click', () => {
    setupLater(root, left, storage);
    changed();
  });
  return later;
}

const choiceNote = (root, storage, changed) => [
  h(
    'div',
    { class: 'setup-note-text' },
    h('b', {}, 'Choose how Delamain lives in this repo'),
    h('p', {}, 'Others push to it. Set it up just for you, or for the team. Nothing is created until you choose.'),
  ),
  h(
    'div',
    { class: 'setup-note-acts' },
    h('a', { class: 'button primary', href: '#health/private' }, 'Choose'),
    laterButton(root, CHOOSE, storage, changed),
  ),
];

export function drawSetupNote(strip, model, view, { draft, storage = pageStorage(), changed = () => {} } = {}) {
  const note = setupNote(model, view, storage);
  strip.hidden = !note;
  if (!note) {
    strip.replaceChildren();
    return;
  }
  if (note.choose) {
    strip.replaceChildren(...choiceNote(note.root, storage, changed));
    return;
  }
  const things = note.left === 1 ? 'thing' : 'things';
  const later = laterButton(note.root, note.left, storage, changed);
  strip.replaceChildren(
    h(
      'div',
      { class: 'setup-note-text' },
      h('b', {}, `${note.left} ${things} left to set up`),
      h('p', {}, `Delamain can write the missing files, install the tools and run the gates. ${SETUP_ASKS}`),
    ),
    h(
      'div',
      { class: 'setup-note-acts' },
      agentButton('Let Delamain set it up', note.prompt, draft, { primary: true }),
      later,
    ),
  );
}
