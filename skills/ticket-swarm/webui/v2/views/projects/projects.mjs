import { h, icon, labelled } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { crumbsOf } from '../../shell/repo-menu.mjs';

const WAYS = [
  { id: 'open', name: 'Open a folder', mark: 'folder', words: 'A project that is on this computer already' },
  { id: 'new', name: 'Start a new project', mark: 'plus', words: 'An empty folder, ready for the first feature' },
  { id: 'clone', name: 'Clone from GitHub', mark: 'download', words: 'Bring a repo from GitHub, or any git address' },
];

const RECENT = 6;
const state = {
  el: null,
  all: false,
  repos: null,
  way: null,
  place: null,
  picked: null,
  name: '',
  address: '',
  busy: null,
  error: null,
};

async function ask(path, body) {
  const sent = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : { cache: 'no-store' };
  const response = await fetch(path, sent);
  const answer = await response.json();
  if (!response.ok) {
    throw new Error(answer.error);
  }
  return answer;
}

const nameOf = (dir) => String(dir).split(/[\\/]/u).findLast(Boolean) ?? String(dir);

async function during(words, act) {
  Object.assign(state, { busy: words, error: null });
  draw();
  try {
    await act();
  } catch (error) {
    state.error = failureOf(error);
  }
  state.busy = null;
  draw();
}

async function go(root) {
  state.busy = `Starting Delamain in ${nameOf(root)}…`;
  draw();
  const { url } = await ask('/repos/open', { root });
  location.assign(url);
  await new Promise(() => {});
}

const open = async (root) => during(`Opening ${nameOf(root)}…`, async () => go(root));

const make = async (words, path, body) => during(words, async () => go((await ask(path, body)).root));

const parentOf = (root) => root.replace(/[\\/][^\\/]+[\\/]?$/u, '');

export function usualFolder(repos) {
  const counts = new Map();
  for (const { root } of repos) {
    const parent = parentOf(root);
    counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const [most] = [...counts].toSorted((a, b) => b[1] - a[1]);
  return most?.[1] > 1 ? most[0] : null;
}

async function browse(dir) {
  try {
    state.place = await ask(`/repos/folders${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`);
    state.error = null;
  } catch (error) {
    state.error = failureOf(error);
  }
  draw();
}

function button(words, click, { primary = false, quiet = false, disabled = false, act } = {}) {
  const cls = [primary && 'primary', quiet && 'ghost'].filter(Boolean).join(' ');
  const el = h(
    'button',
    { type: 'button', class: cls || null, disabled: disabled || state.busy !== null, 'data-act': act },
    words,
  );
  el.addEventListener('click', click);
  return el;
}

function known(repo) {
  const el = h(
    'button',
    { type: 'button', disabled: state.busy !== null || repo.current, 'data-root': repo.root },
    h('b', {}, repo.name),
    h('span', { class: 'mono' }, repo.root),
    repo.running ? h('span', { class: 'chip', 'data-tone': 'green' }, repo.current ? 'Open here' : 'Running') : null,
  );
  el.addEventListener('click', () => void open(repo.root));
  return h('li', {}, el);
}

function moreRow(count) {
  return button(
    state.all ? 'Show the latest only' : `Show all ${count}`,
    () => {
      state.all = !state.all;
      draw();
    },
    { quiet: true, act: 'all' },
  );
}

function wayCard(way) {
  const el = h(
    'button',
    { type: 'button', class: 'card pj-way', 'aria-pressed': String(state.way === way.id), 'data-way': way.id },
    icon(way.mark),
    h('b', {}, way.name),
    h('span', {}, way.words),
  );
  el.disabled = state.busy !== null;
  el.addEventListener('click', () => {
    Object.assign(state, { way: way.id, error: null });
    draw();
    state.el.querySelector('.pj-form').scrollIntoView({ block: 'nearest' });
    if (!state.place) {
      void browse(usualFolder(state.repos ?? []));
    }
  });
  return el;
}

function folderRow(folder) {
  const into = h(
    'button',
    { type: 'button', title: folder.path, 'data-repo': String(folder.repo), disabled: state.busy !== null },
    icon('folder'),
    h('span', {}, folder.name),
    folder.repo ? h('span', { class: 'chip' }, 'git repo') : null,
  );
  into.addEventListener('click', () => void browse(folder.path));
  return h('li', {}, into);
}

function folders(label) {
  const { place } = state;
  if (!place) {
    return [h('p', { class: 'pj-wait', role: 'status' }, h('span', { class: 'spinner' }), 'Reading your folders…')];
  }
  const trail = crumbsOf(place.dir);
  const drives = place.parent
    ? []
    : place.roots
        .filter((one) => one.toLowerCase() !== place.dir.toLowerCase())
        .map((one) => ({ name: one, path: one, repo: false }));
  const rows = [...drives, ...place.folders];
  return [
    h('b', { class: 'pj-label' }, label),
    h(
      'nav',
      { class: 'pj-crumbs', 'aria-label': 'Folder' },
      ...trail.map((crumb) => {
        const el = h('button', { type: 'button', class: 'ghost', title: crumb.path }, crumb.name);
        el.addEventListener('click', () => void browse(crumb.path));
        return el;
      }),
    ),
    h(
      'ul',
      { class: 'pj-folders', 'aria-label': 'Folders' },
      ...rows.map(folderRow),
      rows.length === 0 ? h('li', { class: 'pj-none' }, 'No folders in here.') : null,
    ),
  ];
}

function field(label, key, placeholder, submit) {
  const input = h('input', { type: 'text', value: state[key], placeholder, spellcheck: 'false', autocomplete: 'off' });
  input.addEventListener('input', () => {
    const was = state[key].trim() === '';
    state[key] = input.value;
    if (was !== (input.value.trim() === '')) {
      draw();
      const again = state.el.querySelector(`[data-field="${key}"]`);
      again.focus();
      again.setSelectionRange(again.value.length, again.value.length);
    }
  });
  input.dataset.field = key;
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value.trim()) {
      submit();
    }
  });
  return labelled(label, input);
}

function opening() {
  const { place } = state;
  const name = place ? nameOf(place.dir) : '';
  const plain = place && !place.repo;
  return [
    ...folders('Go to the folder of the project'),
    plain
      ? h(
          'p',
          { class: 'pj-say' },
          h('b', {}, name),
          ' is not a git repo yet. Delamain needs git to keep your work safe: it can make it one, and save what is in it now as the first commit, on this computer only.',
        )
      : null,
    h(
      'div',
      { class: 'pj-acts' },
      place?.repo
        ? button(`Open ${name}`, () => void open(place.dir), { primary: true, act: 'open' })
        : button(
            `Make ${name || 'it'} a git repo and open it`,
            () => void make(`Saving ${name} as a git repo…`, '/repos/init', { dir: place.dir }),
            { primary: true, disabled: !place, act: 'init' },
          ),
    ),
  ];
}

function starting() {
  const parent = state.place?.dir;
  const name = state.name.trim();
  const submit = () => void make(`Making ${name}…`, '/repos/new', { parent, name });
  return [
    field('Name of the project', 'name', 'my-app', submit),
    ...folders('Where to put it'),
    h(
      'div',
      { class: 'pj-acts' },
      button(name ? `Create ${name}` : 'Create it', submit, { primary: true, disabled: !name || !parent, act: 'new' }),
    ),
  ];
}

function cloning() {
  const parent = state.place?.dir;
  const address = state.address.trim();
  const submit = () =>
    void make(`Cloning ${address}. A large repo takes a few minutes…`, '/repos/clone', { parent, address });
  return [
    field('Address, or owner/name on GitHub', 'address', 'owner/name', submit),
    ...folders('Where to put it'),
    h(
      'div',
      { class: 'pj-acts' },
      button('Clone and open it', submit, { primary: true, disabled: !address || !parent, act: 'clone' }),
    ),
  ];
}

const FORMS = { open: opening, new: starting, clone: cloning };

function draw() {
  const { el, repos, way, busy, error } = state;
  if (!el?.isConnected) {
    return;
  }
  const list = el.querySelector('.pj-folders');
  const top = list?.scrollTop ?? 0;
  const from = list?.dataset.dir;
  const others = repos ?? [];
  el.replaceChildren(
    h(
      'div',
      { class: 'pj' },
      h(
        'header',
        {},
        h('img', { src: '/v2/shell/logos/delamain.svg', alt: '' }),
        h('h1', {}, others.length > 0 ? 'Which project today?' : 'Choose a project to begin'),
        h('p', {}, 'Delamain works in one project at a time, and keeps the others running beside it.'),
      ),
      others.length > 0
        ? h(
            'section',
            { class: 'pj-known', 'aria-label': 'Your projects' },
            h('ul', { class: 'card' }, ...(state.all ? others : others.slice(0, RECENT)).map(known)),
            others.length > RECENT ? moreRow(others.length) : null,
          )
        : null,
      h('div', { class: 'pj-ways', role: 'group', 'aria-label': 'Another project' }, ...WAYS.map(wayCard)),
      busy
        ? h('p', { class: 'banner', 'data-tone': 'blue', role: 'status' }, h('span', { class: 'spinner' }), busy)
        : null,
      error ? h('p', { class: 'banner', 'data-tone': 'red', role: 'alert' }, error) : null,
      way ? h('section', { class: 'card pj-form' }, ...FORMS[way]()) : null,
    ),
  );
  const now = el.querySelector('.pj-folders');
  if (now && state.place) {
    now.dataset.dir = state.place.dir;
    now.scrollTop = from === state.place.dir ? top : 0;
  }
}

export function render(el) {
  const first = state.el !== el || !el.querySelector(':scope > .pj');
  state.el = el;
  if (!first) {
    return;
  }
  draw();
  ask('/repos').then(
    ({ repos }) => {
      state.repos = repos;
      draw();
    },
    (error) => {
      state.error = failureOf(error);
      draw();
    },
  );
}
