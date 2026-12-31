import { h, icon } from '../../shell/dom.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { branchActs } from './git-acts-branches.mjs';
import { commitBox, commitState, fileGroups } from './git-files.mjs';
import { fileActs } from './git-acts-files.mjs';
import { moreActs } from './git-acts-more.mjs';
import { boardClick, boardDown, boardMove, boardUp, boardWheel, panBoard, seatBoard } from './git-board.mjs';
import { TABS, banners, bodyOf, headBar, loudBanner, quietTab, tabBar } from './git-frame.mjs';
import { keepReading, onLoad, readAll, readOne, readView } from './git-load.mjs';
import { mapModel } from './git-model.mjs';
import { menuActs } from './git-menus.mjs';
import { dialogBox, menuBox, openMenu } from './git-overlay.mjs';
import { btn, many, small } from './git-parts.mjs';
import { branchWords, reposWires } from './git-repos.mjs';
import { onSend, whenFree } from './git-send.mjs';
import { agentWalk, mapDown, mapMove, mapUp, mapWheel, panMap, seatMap, worldFor } from './git-stage.mjs';
import { D, S, fam, files, locked, place, work } from './git-state.mjs';

const WIDE = 760;
const QUICK_AS = 1000;
const ARROWS = { ArrowLeft: [70, 0], ArrowRight: [-70, 0], ArrowUp: [0, 70], ArrowDown: [0, -70] };
const page = {
  host: null,
  root: null,
  main: null,
  over: null,
  walk: 0,
  queued: 0,
  after: null,
  dlg: null,
  wanted: null,
  close: null,
};

const shown = () => Boolean(page.root?.isConnected);

function goTab(tab) {
  S.tab = tab;
  const hash = tab === 'changes' ? '#git' : `#git/${tab}`;
  if (page.close) {
    location.hash = hash;
    return;
  }
  if (location.hash.split('?')[0] !== hash) {
    history.replaceState(history.state, '', hash);
  }
}

function tabOfHash() {
  const [, tab] = /^#\/?git(?:\/(?<tab>[a-z]+))?/u.exec(location.hash) ?? [];
  return TABS.some(([id]) => id === tab) ? tab : 'changes';
}

const acts = {};
Object.assign(
  acts,
  menuActs((el, menu) => openMenu(page.root, el, menu)),
  fileActs,
  branchActs,
  moreActs(goTab),
);

function keyOf(el) {
  if (!el || !page.root.contains(el)) {
    return null;
  }
  if (el.id) {
    return `#${CSS.escape(el.id)}`;
  }
  if (el.dataset.act) {
    return `[data-act="${el.dataset.act}"][data-arg="${CSS.escape(el.dataset.arg ?? '')}"]`;
  }
  return ['g-mp', 'g-bd'].filter((name) => el.classList.contains(name)).map((name) => `.${name}`)[0] ?? null;
}

function keepSpot(work1) {
  const on = document.activeElement;
  const key = keyOf(on);
  const spot = key && on.selectionStart !== undefined ? [on.selectionStart, on.selectionEnd] : null;
  const tops = new Map(
    [...page.root.querySelectorAll('[data-scroll]')].map((el) => [el.dataset.scroll, [el.scrollTop, el.scrollLeft]]),
  );
  work1();
  for (const el of page.root.querySelectorAll('[data-scroll]')) {
    [el.scrollTop, el.scrollLeft] = tops.get(el.dataset.scroll) ?? [el.scrollTop, el.scrollLeft];
  }
  const back = key ? page.root.querySelector(key) : null;
  if (back && back !== document.activeElement) {
    back.focus({ preventScroll: true });
  }
  if (back && spot && spot[0] !== null && back.setSelectionRange) {
    back.setSelectionRange(...spot);
  }
}

function seeTab() {
  const tab = page.root.querySelector('.g-tabs [aria-selected="true"]');
  const bar = tab?.parentElement;
  const hidden =
    tab && (tab.offsetLeft < bar.scrollLeft || tab.offsetLeft + tab.offsetWidth > bar.scrollLeft + bar.clientWidth);
  if (hidden) {
    bar.scrollLeft = tab.offsetLeft - 40;
  }
}

const waiting = () =>
  D.error
    ? h(
        'div',
        { class: 'g-empty' },
        icon('need'),
        h('h2', {}, 'Git could not be read'),
        h('p', { role: 'alert' }, D.error),
        btn('reload', '', 'Read again', { mark: 'refresh' }),
      )
    : h('div', { class: 'g-empty' }, h('p', {}, h('span', { class: 'spinner' }), 'Asking git…'));

const cleaning = () =>
  S.cleaning
    ? h(
        'p',
        { class: 'g-cleaning', role: 'status' },
        h('span', { class: 'spinner' }),
        `Removing ${S.cleaning.name}, ${S.cleaning.at} of ${S.cleaning.of}. Each is saved first.`,
      )
    : null;

function quickPanel() {
  const p = place();
  return [
    h(
      'header',
      { class: 'g-quick-head' },
      icon('branch'),
      h('strong', { class: 'mono' }, branchWords({ ...p, at: work().at })),
      small('openMap', '', 'layers', 'Open the map'),
      small('closeQuick', '', 'close', 'Close'),
    ),
    ...(locked(p) ? banners().filter(Boolean) : [commitBox()]),
    h(
      'div',
      { class: 'g-files', 'data-scroll': 'files' },
      ...fileGroups(),
      files().length === 0 ? h('p', { class: 'g-dim' }, 'Nothing to commit.') : null,
    ),
  ];
}

function drawMain() {
  if (!D.view) {
    page.main.replaceChildren(waiting());
    return;
  }
  if (page.close) {
    page.main.replaceChildren(...quickPanel());
    page.after = null;
    return;
  }
  if (S.box && !mapModel().waits && !mapModel().files.some((x) => x.path === S.box)) {
    S.box = null;
  }
  if (D.wide >= WIDE) {
    S.commit ??= S.tab === 'history' ? work().at : null;
    S.stash ??= S.tab === 'stashes' ? (fam().stashes[0]?.id ?? null) : null;
  }
  const body = bodyOf();
  const model = body.map ? mapModel() : null;
  const drawn = model ? worldFor(model) : null;
  page.root.dataset.tab = S.tab;
  page.main.replaceChildren(
    ...[
      headBar(),
      tabBar(),
      D.error ? h('p', { class: 'g-lost c-red', role: 'alert' }, icon('need'), D.error) : null,
      cleaning(),
      loudBanner(),
      quietTab() ? null : banners(),
      h('div', { class: 'g-in', 'data-tab': S.tab }, ...body.kids, body.map ? body.map(model, drawn?.world) : null),
    ].filter(Boolean),
  );
  page.after = { model, drawn, board: body.board };
}

function drawOver() {
  const fresh = Boolean(S.menu?.fresh || S.dlg?.fresh);
  const stays = S.dlg && S.dlg === page.dlg;
  if (!stays) {
    page.over.replaceChildren(...menuBox(), ...dialogBox());
  }
  page.dlg = S.dlg;
  page.main.inert = Boolean(S.menu || S.dlg);
  if (!fresh) {
    return;
  }
  Object.assign(S.menu ?? {}, { fresh: false });
  Object.assign(S.dlg ?? {}, { fresh: false });
  const first = S.dlg
    ? ['.g-dialog input[type="text"]', '.g-dialog button:not([aria-disabled])']
    : ['.g-menu button:not([aria-disabled]), .g-menu input'];
  first
    .map((one) => page.over.querySelector(one))
    .find(Boolean)
    ?.focus();
}

function sees() {
  const p = place();
  const n = files().length;
  petSees('git', {
    title: `Git, ${TABS.find(([id]) => id === S.tab)[1]}`,
    lines: [
      `${p.name}, ${p.path}`,
      `Branch: ${branchWords({ ...p, at: work().at })}`,
      n > 0 ? `${many(n, 'file')} not committed` : 'Nothing to commit',
      ...(S.tab === 'branches' ? [`${many(Object.keys(fam().heads).length, 'branch', 'branches')} on this PC`] : []),
    ],
    files: files()
      .slice(0, 40)
      .map((x) => x.path),
  });
}

function draw() {
  if (!shown()) {
    return;
  }
  D.wide = page.close ? QUICK_AS : page.root.clientWidth || D.wide;
  page.root.toggleAttribute('data-phone', D.wide < WIDE);
  keepSpot(() => {
    drawMain();
    drawOver();
  });
  seeTab();
  const { model, drawn, board } = page.after ?? {};
  if (D.view && !page.close) {
    seatMap(page.root, model, drawn);
    seatBoard(page.root, S.place, board);
    reposWires(page.root);
    void readOne();
    sees();
  }
}

function later() {
  page.queued ||= requestAnimationFrame(() => {
    page.queued = 0;
    draw();
  });
}

async function press(name, arg, el) {
  const done = acts[name]?.(arg, el);
  if (page.close && name === 'file') {
    goTab('changes');
  }
  later();
  await done;
  later();
  void readOne();
}

const SLOW_OK = new Set(['tab', 'place', 'file', 'mark', 'closeBox', 'stepFile', 'zoom', 'drawer', 'none', 'closeDlg']);

function onClick(event) {
  const el = event.target.closest('[data-act]:not(canvas)');
  if (!el || !page.root.contains(el) || el.matches('input')) {
    return;
  }
  const { act, arg = '' } = el.dataset;
  if (el.getAttribute('aria-disabled') === 'true' || (S.busy && !SLOW_OK.has(act))) {
    return;
  }
  if (S.menu && el.closest('.g-menu')) {
    S.menu = null;
  }
  void press(act, arg, el);
}

function onChange(event) {
  const { act, arg = '' } = event.target.dataset ?? {};
  if (event.target.matches('input[type="checkbox"][data-act]')) {
    void press(act, arg, event.target);
  }
}

function onInput({ target }) {
  if (target.id === 'git-message') {
    S.msg = target.value;
    later();
  } else if (['git-find', 'git-find-menu'].includes(target.id)) {
    S.find = target.value;
    later();
  } else if (S.dlg?.check && target.closest('.g-dialog')) {
    const why = S.dlg.check();
    const go = page.over.querySelector('[data-act="go"]');
    if (why) {
      go.setAttribute('aria-disabled', 'true');
      go.title = why;
    } else {
      go.removeAttribute('aria-disabled');
      go.removeAttribute('title');
    }
    const note = page.over.querySelector(`#${target.id}-why`);
    if (note) {
      note.textContent = target.dataset.want ? '' : why;
    }
  }
}

function moveInMenu(by) {
  const all = [...page.over.querySelectorAll('.g-menu :is(input, button):not([aria-disabled="true"])')];
  all[(all.indexOf(document.activeElement) + by + all.length) % all.length]?.focus();
}

function keepTab(event) {
  const all = [...page.over.querySelectorAll(':is(input, button):not([aria-disabled="true"])')];
  const at = all.indexOf(document.activeElement);
  if (at < 0 || (event.shiftKey ? at === 0 : at === all.length - 1)) {
    event.preventDefault();
    all.at(event.shiftKey ? -1 : 0)?.focus();
  }
}

function overKey(event) {
  const { key, target } = event;
  if (key === 'Escape') {
    event.preventDefault();
    void press(S.dlg ? 'closeDlg' : 'closeMenu', '');
  } else if (key === 'Tab') {
    keepTab(event);
  } else if (key === 'Enter' && target.matches('.g-dialog input[type="text"]')) {
    event.preventDefault();
    page.over.querySelector('[data-act="go"]')?.click();
  } else if (S.menu && ['ArrowDown', 'ArrowUp'].includes(key)) {
    event.preventDefault();
    moveInMenu(key === 'ArrowDown' ? 1 : -1);
  }
}

function pan(event, map, board) {
  const [dx, dy] = ARROWS[event.key];
  if (event.target === map) {
    event.preventDefault();
    panMap(dx, dy);
  } else if (event.target === board) {
    event.preventDefault();
    panBoard(dx, dy);
  }
}

function viewKey(event) {
  const { key } = event;
  const map = page.root.querySelector('.g-mp');
  const board = page.root.querySelector('.g-bd');
  if (ARROWS[key]) {
    pan(event, map, board);
    return;
  }
  const byKey = {
    n: map && ['stepFile', '1'],
    p: map && ['stepFile', '-1'],
    l: map && S.tab === 'changes' && ['drawer', ''],
    Escape: map && S.box && ['closeBox', ''],
    '+': ['zoom', 'in'],
    '=': ['zoom', 'in'],
    '-': ['zoom', 'out'],
    0: ['zoom', 'fit'],
  };
  const found = map || board ? byKey[key] : null;
  if (found) {
    event.preventDefault();
    event.stopPropagation();
    void press(...found);
  }
}

async function commitByKey() {
  await whenFree();
  if (!commitState().off) {
    await press('commit', '');
  }
}

function onKey(event) {
  if (!shown()) {
    return;
  }
  const inside = page.root.contains(event.target);
  if (S.dlg || S.menu) {
    overKey(event);
    event.stopPropagation();
    return;
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.target.id === 'git-message') {
    void commitByKey();
    return;
  }
  const typing = event.target.matches?.('input, textarea, select, [contenteditable]');
  const other = event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]');
  if (!typing && !other && (inside || event.target === document.body)) {
    viewKey(event);
  }
}

function onUp(event) {
  const dropped = boardUp(event);
  if (dropped) {
    void press('dropped', dropped);
  }
  const hit = mapUp(event);
  if (hit?.path) {
    void press('mark', hit.path);
  } else if (hit && S.box) {
    void press('closeBox', '');
  }
}

function bind(root) {
  root.addEventListener('click', boardClick, true);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  root.addEventListener('pointerdown', (event) => {
    mapDown(event);
    boardDown(event);
  });
  root.addEventListener(
    'wheel',
    (event) => {
      mapWheel(event);
      boardWheel(event);
    },
    { passive: false },
  );
  new ResizeObserver(later).observe(root);
}

function bindWindow() {
  addEventListener('pointermove', (event) => {
    if (shown()) {
      mapMove(event);
      boardMove(event);
    }
  });
  for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, (event) => {
      if (shown()) {
        onUp(event);
      }
    });
  }
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', () => {
    if (shown() && !document.hidden) {
      void readView();
    }
  });
}

function mount(host) {
  if (!page.root) {
    page.main = h('div', { class: 'g-frame' });
    page.over = h('div', { class: 'g-over' });
    page.root = h('section', { class: 'g-page', 'aria-label': 'Git' }, page.main, page.over);
    bind(page.root);
    bindWindow();
    onLoad(later, shown);
    onSend(later, goTab);
    Object.assign(acts, {
      reload: async () => readAll(),
      openMap: () => goTab('changes'),
      closeQuick: () => page.close?.(),
    });
  }
  page.host = host;
  host.replaceChildren(page.root);
  clearInterval(page.walk);
  page.walk = page.close ? 0 : agentWalk();
  page.root.toggleAttribute('data-quick', Boolean(page.close));
  draw();
  void readAll();
  keepReading(() => Boolean(S.busy || S.dlg));
}

export function openQuick(host, nav, close) {
  page.close = close;
  D.nav = nav;
  Object.assign(S, { tab: 'changes', box: null, menu: null, dlg: null });
  mount(host);
}

export function render(host, model, nav) {
  page.close = null;
  D.app = model;
  D.nav = nav;
  const tab = tabOfHash();
  const { place: wanted } = nav.query ?? {};
  if (wanted && wanted !== page.wanted) {
    page.wanted = wanted;
    S.place = wanted;
  }
  if (tab !== S.tab) {
    acts.tab(tab);
  }
  if (!shown() || page.root.parentElement !== host) {
    mount(host);
  } else {
    later();
  }
}
