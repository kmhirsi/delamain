import { isRemotePage, PHONE } from '../../shell/device.mjs';
import { h, icon } from '../../shell/dom.mjs';
import {
  findInFiles as openFind,
  keepEditor,
  keptEditor,
  mapFacts,
  onMapFacts,
  quickOpen as openQuick,
  tellFileMarks,
  tellFilesEdge,
} from '../../shell/editor-seat.mjs';
import { keptSide, sideGrip } from '../../shell/side-grip.mjs';
import { undoToast } from '../../shell/toast.mjs';
import { draggable } from '../../shell/drag.mjs';
import { call } from './api.mjs';
import { beforeSave, checkNow, onChecks, teachChecks } from './checks.mjs';
import { teachConflicts } from './conflicts.mjs';
import { keysOf } from './keys.mjs';
import {
  allDocs,
  dirtyDocs,
  docAt,
  isDirty,
  onDocs,
  openDoc,
  openDrafts,
  pathOf,
  saveDoc,
  seatDocs,
  watchDisk,
} from './docs.mjs';
import { engine } from './engine.mjs';
import { findPanel, quickOpen as quickBox } from './find.mjs';
import { makeGroup } from './group.mjs';
import { dropOutside, teachLanguages, teachSchemas } from './language.mjs';
import {
  closeTab,
  emptyLayout,
  focused,
  focusGroup,
  keepTab,
  moveTab,
  openPaths,
  openTab,
  readLayout,
  showTab,
  sizedPair,
  splitTo,
} from './layout.mjs';
import { onServers, onSettled, openServers } from './servers.mjs';
import { onSettings, setSetting, settings, SWITCHES } from './settings.mjs';

const RECENT_MAX = 12;
const EDGE = 0.25;
const SPLIT_WIDE = 480;
const phone = matchMedia(PHONE);
const away = isRemotePage(globalThis.location);
const rootOf = () => document.documentElement.dataset.repo ?? '';

const state = {
  layout: emptyLayout(),
  open: false,
  full: false,
  recent: [],
  trust: null,
  drag: null,
  find: null,
};
const groups = new Map();

const button = (content, words, run, props = {}) => {
  const el = h('button', { type: 'button', title: words, ...props }, ...[content].flat());
  if (!el.querySelector('span') && !el.textContent.trim()) {
    el.setAttribute('aria-label', words);
  }
  el.addEventListener('click', run);
  return el;
};

const field = h('div', { class: 'ed-field' });
const bar = h('header', { class: 'ed-bar' });
const dock = h('section', { id: 'files', class: 'ed-dock', 'aria-label': 'Files', hidden: true });
const status = button([icon('file'), h('span', {})], 'Show the open files', () => show(!state.open), {
  class: 'ghost ed-status',
  hidden: true,
});

const usual = () =>
  Math.round(Math.max(420, (document.querySelector('#view')?.parentElement.clientWidth ?? 1200) * 0.46));
const setWidth = (width) =>
  document.documentElement.style.setProperty('--files-w', `${width ?? keptSide(rootOf(), 'files') ?? usual()}px`);
const roomNow = () =>
  dock.getBoundingClientRect().right - document.querySelector('.activity').getBoundingClientRect().right;

const grip = sideGrip({
  name: () => 'files',
  repo: rootOf,
  what: 'the files',
  width: () => dock.getBoundingClientRect().width,
  room: roomNow,
  set: setWidth,
});

const remember = () => {
  keepEditor(rootOf(), { layout: state.layout, open: state.open, full: state.full, recent: state.recent });
};

const marksNow = () => {
  const files = new Map();
  const at = focused(state.layout).at;
  for (const path of state.open ? openPaths(state.layout) : []) {
    files.set(path, { open: true, at: path === at, dirty: false, agents: 0 });
  }
  for (const doc of allDocs()) {
    const dirty = isDirty(doc);
    const agents = doc.editors.length;
    if (dirty || agents > 0) {
      files.set(doc.path, { open: false, at: false, ...files.get(doc.path), dirty, agents });
    }
  }
  return files;
};

let told = '';
const tellMarks = () => {
  const files = marksNow();
  const key = JSON.stringify([...files]);
  if (key !== told) {
    told = key;
    tellFileMarks(files);
  }
};

function drawStatus() {
  const count = openPaths(state.layout).length;
  const dirty = dirtyDocs().length;
  status.hidden = count + dirty === 0;
  status.querySelector('span').textContent = [
    `${count} ${count === 1 ? 'file' : 'files'}`,
    dirty > 0 ? `${dirty} unsaved` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  status.dataset.dirty = String(dirty > 0);
}

function unsavedMenu() {
  const dirty = dirtyDocs();
  if (dirty.length === 0) {
    return null;
  }
  return h(
    'details',
    { class: 'menu ed-menu', name: 'ed-menu' },
    h('summary', { title: 'Unsaved files' }, h('i', { class: 'ed-dot' }), `${dirty.length} unsaved`),
    h(
      'div',
      {},
      button('Save all', keysOf('Save all (Ctrl+Alt+S)'), () => void saveAll(), { class: 'primary' }),
      ...dirty.map((doc) =>
        button(doc.path.split('/').at(-1), `Open ${doc.path}`, () => void open(doc.path), { class: 'ghost ed-long' }),
      ),
    ),
  );
}

function settingsMenu() {
  const rows = SWITCHES.map(([name, words]) => {
    const box = h('input', { type: 'checkbox', role: 'switch', checked: settings()[name] });
    box.addEventListener('change', () => setSetting(name, box.checked));
    return h('label', { class: 'switch' }, box, words);
  });
  const trust = h('input', { type: 'checkbox', role: 'switch', checked: state.trust === 'yes', disabled: away });
  trust.addEventListener('change', () => void setTrust(trust.checked ? 'yes' : 'no'));
  return h(
    'details',
    { class: 'menu ed-menu', name: 'ed-menu' },
    h('summary', { title: 'Settings of the editor', 'aria-label': 'Settings of the editor' }, icon('steer')),
    h(
      'div',
      {},
      ...rows,
      h('hr'),
      h('label', { class: 'switch' }, trust, 'Trust the tools of this repo'),
      away
        ? null
        : button(
            [icon('plug'), h('span', {}, 'Help for languages')],
            'Language servers: installed, missing, install and remove',
            () => void openServers(),
            { class: 'ghost' },
          ),
    ),
  );
}

function drawBar() {
  const was = bar.querySelector('details[open] > summary')?.title;
  bar.replaceChildren(
    ...[
      button(
        [icon('file'), h('span', {}, 'Open a file'), h('kbd', {}, keysOf('Ctrl P'))],
        keysOf('Open a file (Ctrl+P)'),
        () => openQuick(),
        {
          class: 'ghost ed-search',
        },
      ),
      button(icon('search'), keysOf('Find in the repo (Ctrl+Shift+F)'), () => openFind(), {
        class: 'ghost toggle',
        'aria-pressed': String(state.find !== null),
      }),
      unsavedMenu(),
      settingsMenu(),
      phone.matches
        ? null
        : button(
            icon(state.full ? 'less' : 'fit'),
            state.full ? 'Back beside the map' : 'Full width',
            () => {
              state.full = !state.full;
              place();
              drawBar();
            },
            { class: 'ghost' },
          ),
      button(icon('close'), 'Hide the files. Nothing is lost', () => show(false), { class: 'ghost' }),
    ].filter(Boolean),
  );
  const again = was ? [...bar.querySelectorAll('summary')].find((one) => one.title === was) : null;
  if (again) {
    again.parentElement.open = true;
  }
}

const tellEdge = () => {
  const { left, width } = dock.getBoundingClientRect();
  tellFilesEdge(state.open && width > 0 && !phone.matches ? Math.round(left) : null);
};

function place() {
  const page = document.documentElement;
  page.toggleAttribute('data-files', state.open);
  page.toggleAttribute('data-files-full', state.open && state.full);
  dock.hidden = !state.open;
  remember();
  tellMarks();
  tellEdge();
}

function show(on) {
  state.open = on;
  place();
  draw();
  if (on) {
    groups.get(focused(state.layout).id)?.focusEditor();
  }
}

const divider = (kind, before) => {
  const el = h('div', { class: `ed-divider ed-${kind}`, role: 'separator', 'data-no-drag': '' });
  let from = null;
  draggable(el, {
    onMove: (dx, dy) => {
      const a = before().getBoundingClientRect();
      const b = el.nextElementSibling.getBoundingClientRect();
      const [size, both, by] =
        kind === 'across' ? [a.width, a.width + b.width, dx] : [a.height, a.height + b.height, dy];
      from ??= size;
      el.resize((from + by) / both);
    },
    onEnd: () => {
      from = null;
      remember();
    },
  });
  return el;
};

function drawField() {
  const { columns } = state.layout;
  const shown = phone.matches ? [{ size: 1, groups: [focused(state.layout)] }] : columns;
  const kept = new Set(shown.flatMap((column) => column.groups.map((group) => group.id)));
  for (const [id, group] of groups) {
    if (!kept.has(id)) {
      group.close();
      groups.delete(id);
    }
  }
  const shape = JSON.stringify(shown.map((column) => column.groups.map((group) => group.id)));
  if (field.dataset.shape !== shape) {
    field.dataset.shape = shape;
    const cells = shown.map((column, c) => {
      const cell = h('div', { class: 'ed-column' });
      for (const [g, group] of column.groups.entries()) {
        if (!groups.has(group.id)) {
          groups.set(group.id, makeGroup(group.id, host));
        }
        if (g > 0) {
          const line = divider('down', () => line.previousElementSibling);
          line.resize = (share) => {
            const sizes = sizedPair(
              state.layout.columns[c].groups.map((one) => one.size),
              g - 1,
              share,
            );
            state.layout = {
              ...state.layout,
              columns: state.layout.columns.with(c, {
                ...state.layout.columns[c],
                groups: state.layout.columns[c].groups.map((one, i) => ({ ...one, size: sizes[i] })),
              }),
            };
            sizeField();
          };
          cell.append(line);
        }
        cell.append(groups.get(group.id).el);
      }
      return cell;
    });
    field.replaceChildren(
      ...cells.flatMap((cell, c) => {
        if (c === 0) {
          return [cell];
        }
        const line = divider('across', () => line.previousElementSibling);
        line.resize = (share) => {
          const sizes = sizedPair(
            state.layout.columns.map((one) => one.size),
            c - 1,
            share,
          );
          state.layout = {
            ...state.layout,
            columns: state.layout.columns.map((one, i) => ({ ...one, size: sizes[i] })),
          };
          sizeField();
        };
        return [line, cell];
      }),
    );
  }
  sizeField();
  for (const group of shown.flatMap((column) => column.groups)) {
    if (group.at) {
      void groups.get(group.id).show(group, group.id === state.layout.focus);
    }
  }
}

function sizeField() {
  for (const [c, cell] of [...field.querySelectorAll('.ed-column')].entries()) {
    const column = state.layout.columns[c];
    cell.style.setProperty('--ed-share', String(column.size));
    for (const group of column.groups) {
      groups.get(group.id)?.el.style.setProperty('--ed-share', String(group.size));
    }
  }
}

function draw() {
  drawBar();
  drawStatus();
  tellMarks();
  if (state.open && openPaths(state.layout).length > 0) {
    drawField();
  } else if (state.open && !state.find) {
    state.open = false;
    place();
  }
}

const move = (layout) => {
  state.layout = layout;
  remember();
  draw();
};

async function open(path, { line = null, peek = false, find = null, range = null, group = null, focus = true } = {}) {
  const already = focused(state.layout);
  const again = peek && already.at === path && already.tabs.some((tab) => tab.path === path && tab.peek);
  state.recent = [path, ...state.recent.filter((one) => one !== path)].slice(0, RECENT_MAX);
  if (!state.open) {
    state.open = true;
    place();
  }
  move(openTab(state.layout, path, { peek: peek && !again && !(docAt(path) && isDirty(docAt(path))), group }));
  const doc = await openDoc(path);
  state.trust = doc.trust ?? state.trust;
  draw();
  const panel = groups.get(focused(state.layout).id);
  if (focused(state.layout).at !== path || !panel) {
    return;
  }
  await panel.show(focused(state.layout), true);
  if (line || find || range) {
    await panel.goTo({ line, find, range });
  }
  if (focus) {
    panel.focusEditor();
  }
}

async function saveAll() {
  for (const group of groups.values()) {
    group.say('');
  }
  const done = await Promise.allSettled(dirtyDocs().map((doc) => saveDoc(doc)));
  const bad = done.find((one) => one.status === 'rejected');
  if (bad) {
    groups.get(state.layout.focus)?.say(bad.reason.message);
  }
  draw();
}

async function readHelp(docs) {
  const monaco = await engine();
  await Promise.all(
    docs
      .filter((doc) => doc.model)
      .map(async (doc) => {
        const { tools, language, offer, trust } = await call('open', { path: doc.path });
        Object.assign(doc, { trust, tools, language, offer });
        checkNow(monaco, doc);
      }),
  );
  draw();
}

async function setTrust(value) {
  const { trust } = await call('trust', { answer: value });
  state.trust = trust;
  await readHelp(allDocs());
}

async function helpChanged(id) {
  if (id === 'json') {
    teachSchemas(await engine());
  }
  await readHelp(allDocs().filter((doc) => doc.language?.id === id));
}

function sideOfDrop(e, el) {
  const { left, top, width, height } = el.getBoundingClientRect();
  if (e.clientX > left + width * (1 - EDGE)) {
    return 'right';
  }
  return e.clientY > top + height * (1 - EDGE) ? 'below' : 'in';
}

function listenDrops() {
  const clear = () => {
    for (const one of field.querySelectorAll('[data-drop]')) {
      delete one.dataset.drop;
    }
  };
  field.addEventListener('dragover', (e) => {
    const el = e.target.closest('.ed-group');
    if (state.drag && el) {
      e.preventDefault();
      clear();
      el.dataset.drop = e.target.closest('.ed-head') ? 'in' : sideOfDrop(e, el);
    }
  });
  field.addEventListener('dragleave', (e) => {
    if (!field.contains(e.relatedTarget)) {
      clear();
    }
  });
  field.addEventListener('drop', (e) => {
    const el = e.target.closest('.ed-group');
    clear();
    if (state.drag && el) {
      e.preventDefault();
      const side = e.target.closest('.ed-head') ? 'in' : sideOfDrop(e, el);
      move(moveTab(state.layout, { ...state.drag, to: Number(el.dataset.id), side }));
    }
    state.drag = null;
  });
  bar.addEventListener('keydown', (e) => {
    const menu = e.key === 'Escape' ? e.target.closest('details[open]') : null;
    if (menu) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    for (const menu of bar.querySelectorAll('details[open]')) {
      menu.open = menu.contains(e.target);
    }
  });
  field.addEventListener('dragend', () => {
    state.drag = null;
    field.removeAttribute('data-dragging');
    clear();
  });
}

const host = {
  root: rootOf,
  open,
  redraw: draw,
  saveAll,
  trust: setTrust,
  close: (id, path) => {
    const doc = docAt(path);
    move(closeTab(state.layout, id, path));
    if (doc && isDirty(doc) && !openPaths(state.layout).includes(path)) {
      undoToast(`${path.split('/').at(-1)} is closed. Its unsaved work is kept.`, () => open(path));
    }
  },
  show: (id, path) => {
    move(showTab(state.layout, id, path));
    groups.get(id)?.focusEditor();
  },
  keep: (path) => move(keepTab(state.layout, path)),
  split: (id, path, side) => {
    const view = groups.get(id)?.view();
    if (side === 'right' && !state.full && !phone.matches) {
      const wide = dock.getBoundingClientRect().width;
      setWidth(Math.max(wide, Math.min(roomNow() - SPLIT_WIDE, SPLIT_WIDE * (state.layout.columns.length + 1))));
    }
    move(splitTo(state.layout, id, path, side));
    const made = groups.get(state.layout.focus);
    void made?.show(focused(state.layout), true).then(() => made.focusEditor(view));
  },
  focus: (id) => {
    if (state.layout.focus !== id) {
      state.layout = focusGroup(state.layout, id);
      for (const [one, group] of groups) {
        group.el.toggleAttribute('data-focus', one === id);
      }
      remember();
      tellMarks();
    }
  },
  drag: (e, from, path) => {
    state.drag = { from, path };
    field.dataset.dragging = '';
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', path);
  },
  showOnMap: (path) => {
    if (phone.matches) {
      show(false);
    } else if (state.full) {
      state.full = false;
      place();
      drawBar();
    }
    mapFacts().show?.(path);
  },
};

function renamed(paths) {
  const shown = new Set(openPaths(state.layout));
  const more = paths.filter((path) => !shown.has(path));
  if (more.length > 0) {
    groups
      .get(state.layout.focus)
      ?.say(
        keysOf(`${paths.length} files changed, ${more.length} of them not open. Save all writes them (Ctrl+Alt+S).`),
      );
  }
}

async function teach() {
  const monaco = await engine();
  teachLanguages(monaco, { renamed, showOnMap: host.showOnMap });
  if (!away) {
    teachSchemas(monaco);
  }
  teachChecks(monaco);
  teachConflicts(monaco);
  monaco.editor.registerEditorOpener({
    openCodeEditor: (_, uri, at) => {
      const path = pathOf(uri);
      const range = at && 'startLineNumber' in at ? at : null;
      if (path === null) {
        const from = monaco.editor.getModel(uri);
        if (from) {
          void openOutside(monaco, from, at);
        }
        return Boolean(from);
      }
      void open(path, { peek: true, range, line: at?.lineNumber ?? null });
      return true;
    },
  });
  setInterval(() => dropOutside(monaco), 60e3);
}

async function openOutside(monaco, model, at) {
  const stage = h('div', { class: 'ed-code' });
  const dialog = h(
    'dialog',
    { class: 'fv ed-outside', 'aria-label': model.uri.path },
    h(
      'header',
      { class: 'fv-head' },
      icon('lock'),
      h(
        'div',
        { class: 'fv-name' },
        h('strong', {}, model.uri.path.split('/').at(-1)),
        h('span', {}, 'Outside the repo, read only'),
      ),
      button(icon('close'), 'Close (Esc)', () => dialog.close(), { class: 'ghost' }),
    ),
    stage,
  );
  document.body.append(dialog);
  dialog.showModal();
  const one = monaco.editor.create(stage, { model, readOnly: true, theme: 'delamain', automaticLayout: true });
  const line = at?.startLineNumber ?? at?.lineNumber;
  if (line) {
    one.revealLineInCenter(line);
  }
  dialog.addEventListener('close', () => {
    one.dispose();
    dialog.remove();
  });
}

function hearDocs() {
  let waiting = 0;
  const soon = () => {
    cancelAnimationFrame(waiting);
    waiting = requestAnimationFrame(draw);
  };
  let dirty = '';
  onDocs((what, doc) => {
    const now = dirtyDocs()
      .map((one) => one.path)
      .join('\n');
    if (what === 'edited' && isDirty(doc)) {
      state.layout = keepTab(state.layout, doc.path);
    }
    if (what !== 'edited' || now !== dirty || doc.merged) {
      dirty = now;
      soon();
    }
  });
  onChecks((path) => {
    for (const group of state.layout.columns.flatMap((column) => column.groups)) {
      if (group.at === path) {
        groups.get(group.id)?.foot();
      }
    }
  });
  onMapFacts(soon);
  onServers(soon);
  onSettled((id) => void helpChanged(id));
  new ResizeObserver(tellEdge).observe(dock);
  onSettings(() => {
    for (const group of groups.values()) {
      group.options();
    }
  });
  phone.addEventListener('change', soon);
  addEventListener('focus', () => {
    for (const doc of allDocs().filter((one) => one.committed !== undefined)) {
      doc.committed = undefined;
    }
  });
}

function seat() {
  const kept = keptEditor(rootOf());
  state.layout = readLayout(kept?.layout);
  state.recent = Array.isArray(kept?.recent) ? kept.recent.filter((one) => typeof one === 'string') : [];
  state.full = kept?.full === true;
  seatDocs({ root: rootOf(), shown: () => openPaths(state.layout), before: beforeSave });
  document.head.append(h('link', { rel: 'stylesheet', href: new URL('editor.css', import.meta.url).href }));
  dock.append(grip, bar, h('div', { class: 'ed-main' }, field));
  document.querySelector('.app').append(dock);
  const last = document.querySelector('#status-last');
  last.before(status);
  setWidth(null);
  listenDrops();
  hearDocs();
  watchDisk();
  void openDrafts().then(draw);
  return teach();
}

const seated = seat();

export async function restoreEditor() {
  await seated;
  if (openPaths(state.layout).length > 0) {
    state.open = true;
    place();
    draw();
    await Promise.all(openPaths(state.layout).map(openDoc));
    state.trust = docAt(focused(state.layout).at)?.trust ?? null;
    draw();
  }
}

export async function openInEditor(path, { line = null, peek = true, find = null } = {}) {
  await seated;
  await open(path, { line, peek, find });
}

export async function quickOpen(start = '') {
  await seated;
  if (document.querySelector('.ed-quick')) {
    return;
  }
  quickBox({
    start,
    recent: state.recent,
    open: (path, options) => void open(path, options),
    run: (what, line) => {
      const group = groups.get(state.layout.focus);
      if (what === 'line') {
        void group?.goTo({ line });
        group?.focusEditor();
      } else {
        group?.run('editor.action.quickOutline');
      }
    },
  });
}

export async function findInFiles() {
  await seated;
  const words = groups.get(state.layout.focus)?.selected() ?? '';
  if (!state.find) {
    state.find = findPanel({
      open: (path, options) => void open(path, options),
      close: () => {
        state.find?.el.remove();
        state.find = null;
        draw();
      },
      away,
    });
    dock.querySelector('.ed-main').prepend(state.find.el);
  }
  state.open = true;
  place();
  draw();
  state.find.focus(words);
}
