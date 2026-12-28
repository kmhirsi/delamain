import { h } from '../../shell/dom.mjs';
import { checksList } from './plan-checks.mjs';
import { stationFor } from '../../../plan/plan-stations.mjs';
import {
  actOf,
  button,
  cell,
  cells,
  isWide,
  plain,
  sheetOf,
  signChip,
  statusOf,
  todayWords,
} from './plan-part-view.mjs';
import { countWords, marksKnown, partsIn, sidesOf, versionSides, whereWords } from './plan-parts.mjs';
import { seatHost } from './plan-seat.mjs';
import { repaint, sampleOf } from './plan-sheet.mjs';
import { overlayOf, swipeOf, swipeTags } from './plan-shot.mjs';
import { vLabel } from './plan-takes.mjs';
import { noScreenToday, partOfScreen, screenSides } from './plan-today.mjs';
import { checksNote, unlikeBar, viewsOf } from './plan-ui.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const MODES = [
  ['side', 'Side by side'],
  ['swipe', 'Swipe'],
  ['overlay', 'Overlay'],
];

const look = { back: null, mode: 'side', theme: null, against: null, at: 50, wanted: null, returning: false };
let now = null;
let wired = false;

const drawnParts = (session, { whole }) =>
  whole ? viewsOf(session).map(partOfScreen) : partsIn(session).changed.filter(({ drawing }) => drawing);

const openedIn = (session, fx) => {
  if (fx.sub === 'today') {
    const screen = viewsOf(session).find(({ id }) => id === fx.focusScreen);
    return screen ? partOfScreen(screen) : null;
  }
  if (![null, undefined, 'components'].includes(fx.sub) || !fx.focusScreen) {
    return null;
  }
  const { changed, same } = partsIn(session);
  return [...changed, ...same].find(({ drawing }) => drawing?.id === fx.focusScreen) ?? null;
};

const NAMED = '[data-uc], [data-item]';
const nameIn = (el) => el.dataset.item ?? el.dataset.uc;

const namedIn = (session, chat, name) =>
  [
    ...((chat ? document.querySelector('#view .plan-chat') : seatHost(session, 'ui'))?.querySelectorAll(NAMED) ?? []),
  ].filter((one) => nameIn(one) === name);

function placeOf(session, trigger) {
  const tops = new Map();
  for (const from of [trigger ?? document.activeElement, seatHost(session, 'ui')?.querySelector('.ui')]) {
    for (let at = from; at; at = at.parentElement) {
      if (at.scrollTop > 0) {
        tops.set(at, at.scrollTop);
      }
    }
  }
  const el = trigger?.closest?.(NAMED) ?? null;
  const chat = Boolean(el?.closest('.plan-chat'));
  const alike = el ? namedIn(session, chat, nameIn(el)) : [];
  return { tops, chat, name: el ? nameIn(el) : null, nth: Math.max(0, alike.indexOf(el)) };
}

function goBack(session, { tops, chat, name, nth }) {
  for (const [el, top] of tops) {
    if (el.isConnected) {
      el.scrollTop = top;
    }
  }
  const alike = name ? namedIn(session, chat, name) : [];
  look.returning = true;
  alike[nth]?.focus({ preventScroll: true });
  look.returning = false;
  return !name || Boolean(alike[nth]);
}

const BACK_MS = 1500;

function comeBack(session, wanted, until = performance.now() + BACK_MS) {
  const found = goBack(session, wanted);
  const held = document.activeElement && document.activeElement !== document.body;
  if (!found && !held && !now && performance.now() < until) {
    requestAnimationFrame(() => comeBack(session, { ...wanted, tops: new Map() }, until));
  }
}

export const returning = () => look.returning;

export function openPart(session, fx, part, trigger = document.activeElement) {
  if (!part.drawing || stationFor(session, 'ui') !== 'ui') {
    return false;
  }
  const here = !fx.history && stationFor(session, fx.part) === 'ui';
  if (!here || !openedIn(session, fx)) {
    look.back = {
      sub: fx.sub ?? null,
      screen: fx.focusScreen ?? null,
      station: here ? {} : { part: fx.part ?? null, history: Boolean(fx.history) },
      place: placeOf(session, trigger),
    };
  }
  look.against = null;
  const ui = here ? {} : { part: 'ui', history: false };
  fx.drawingTo?.(part.whole ? 'today' : 'components', part.drawing.id, ui);
  return true;
}

export function closeCompare() {
  if (!now) {
    return false;
  }
  const { fx, session, layer } = now;
  const away = Object.hasOwn(look.back?.station ?? {}, 'part');
  look.wanted = look.back?.place ?? { tops: new Map(), chat: false, name: null, nth: 0 };
  fx.drawingTo?.(look.back?.sub ?? 'all', look.back?.screen ?? '', look.back?.station);
  look.back = null;
  if (away) {
    now = null;
    shut(session, layer.parentElement);
  }
  return true;
}

const cellPair = (sheets, one, which) => {
  const state = one[which];
  const size = one.next ?? one.today;
  const { title, note } = one;
  if (state) {
    return cell(sheets[which], { ...state, title, note });
  }
  return h(
    'figure',
    { class: 'uc-cell', 'data-wide': size.width > 440 },
    h(
      'span',
      { class: 'uc-pic', 'data-empty': '' },
      h('span', { class: 'uc-win', style: `aspect-ratio: ${size.width} / ${size.height}; --w: ${size.width}px` }),
      h('span', { class: 'uc-gone' }, which === 'today' ? 'Not there today' : 'Goes away'),
    ),
    h('figcaption', {}, h('b', {}, title), note ? h('span', {}, ` ${note}`) : null),
  );
};

const bothOf = (sides) => [...sides.pairs, ...sides.same.map((one) => ({ ...one, today: one, next: one }))];

const layered = (sheets, sides, which) =>
  h(
    'div',
    { class: 'uc-sheet', 'data-wide': isWide(bothOf(sides)) },
    ...bothOf(sides).map((one) => cellPair(sheets, one, which)),
  );

function whyFlat(sides) {
  if (sides.pairs.length === 0) {
    return 'The drawing does not say which states are new, so there is nothing to lay over today.';
  }
  return bothOf(sides).some(({ today }) => today)
    ? null
    : 'The drawing holds no state as it is today, so there is nothing to lay it over.';
}

const CHANGED = { changed: 'Changed', removed: 'Goes away', new: 'New' };

const stateRow = (sheets, one, names, whole) =>
  h(
    'section',
    { class: 'uc-row' },
    whole ? null : h('h3', {}, one.title, h('span', { class: 'chip', 'data-tone': 'blue' }, CHANGED[one.change])),
    ...['today', 'next'].map((which, i) =>
      h(
        'div',
        { class: 'uc-half' },
        h('h4', {}, names[i]),
        one[which] ? cell(sheets[which], one[which], { words: false }) : plain(i === 0 ? 'Not there.' : 'Goes away.'),
      ),
    ),
  );

function loosePart(sheets, { loose }) {
  if (loose.length === 0) {
    return null;
  }
  return h(
    'section',
    { class: 'uc-loose' },
    h('h3', {}, `${plural(loose.length, 'state')} not marked`),
    h('p', {}, 'The drawing does not say if these are as today or new, so Swipe and Overlay leave them out.'),
    cells(sheets.next, loose),
  );
}

function sideBySide(part, sheets, sides, names, host) {
  const rows = sides.pairs.filter(({ change }) => change !== 'new');
  const fresh = sides.pairs.filter(({ change }) => change === 'new').map(({ next }) => next);
  const none = (part.whole || part.change === 'new') && sides.pairs.length === fresh.length && sides.same.length === 0;
  const live = names[0] === 'Today' ? sampleOf(host, part.name) : null;
  const kids = rows.map((one) => stateRow(sheets, one, names, part.whole));
  if (none) {
    kids.push(plain(part.whole ? noScreenToday(part.drawing) : todayWords(part)), cells(sheets.next, fresh));
  } else if (fresh.length + sides.same.length > 0 || live) {
    kids.push(
      h(
        'div',
        { class: 'uc-two', 'data-wide': isWide([...fresh, ...sides.same]) },
        h(
          'div',
          { class: 'uc-half' },
          h('h4', {}, names[0]),
          live ? h('div', { class: 'uc-pic', 'data-live': '' }, live) : null,
          sides.same.length > 0 ? cells(sheets.next, sides.same) : null,
          !live && sides.same.length === 0 ? plain(todayWords(part)) : null,
        ),
        h(
          'div',
          { class: 'uc-half' },
          h('h4', {}, fresh.length > 0 ? `New in ${names[1]}` : names[1]),
          fresh.length > 0 ? cells(sheets.next, fresh) : plain('No state is marked as new.'),
        ),
      ),
    );
  }
  return [...kids, loosePart(sheets, sides)];
}

function picturesOf(part, sheets, sides, names, host) {
  if (look.mode === 'side' || whyFlat(sides)) {
    return sideBySide(part, sheets, sides, names, host);
  }
  const given = {
    under: layered(sheets, sides, 'today'),
    over: layered(sheets, sides, 'next'),
    at: look.at,
    names,
    set: (at) => {
      look.at = at;
    },
  };
  return look.mode === 'swipe'
    ? [swipeTags(...names), swipeOf(given), loosePart(sheets, sides)]
    : [overlayOf(given), loosePart(sheets, sides)];
}

const againstOf = (st) =>
  list(st.mockup.versions).some(({ version }) => version === look.against) ? look.against : null;

function sidesFor({ session, fx, part, st }, against) {
  if (part.whole) {
    return screenSides(fx.id ?? session.id, session, st, against);
  }
  const next = sheetOf(session, fx, st);
  const was = against ? sheetOf(session, fx, { ...st, v: against }) : null;
  return {
    wait: Promise.all([next.wait, was?.wait]),
    read: () => {
      const error = next.error ?? was?.error;
      if (error || !next.value || (was && !was.value)) {
        return { error };
      }
      const sheets = { next: next.value, today: was?.value ?? next.value };
      return { sheets, sides: was ? versionSides(was.value, next.value) : sidesOf(next.value.states) };
    },
  };
}

function modesEl(part, sides, redo) {
  const why = sides ? whyFlat(sides) : null;
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'How to compare' },
    ...MODES.map(([key, name]) =>
      button(
        `mode:${key}`,
        () => {
          look.mode = key;
          redo();
        },
        {
          'aria-pressed': String((why ? 'side' : look.mode) === key),
          disabled: key !== 'side' && (why !== null || !sides),
          title: key === 'side' ? null : why,
        },
        name,
      ),
    ),
  );
}

const themeNow = () => {
  const own = getComputedStyle(document.documentElement).colorScheme;
  const dark = own === 'dark' || (own !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  return look.theme ?? (dark ? 'dark' : 'light');
};

function themesEl(layer) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Theme of the pictures' },
    ...['dark', 'light'].map((theme) =>
      button(
        `theme:${theme}`,
        (e) => {
          look.theme = theme;
          const body = layer.querySelector('.uc-body');
          body.dataset.theme = theme;
          repaint(body);
          for (const one of e.currentTarget.parentElement.children) {
            one.setAttribute('aria-pressed', String(one === e.currentTarget));
          }
        },
        { 'aria-pressed': String(themeNow() === theme) },
        theme === 'dark' ? 'Dark' : 'Light',
      ),
    ),
  );
}

function againstEl(st, fx, redo) {
  const versions = list(st.mockup.versions).map(({ version }) => version);
  if (versions.length < 2) {
    return null;
  }
  const names = (v) => vLabel(st.mockup, v);
  const was = h(
    'select',
    { 'aria-label': 'Compare with', 'data-item': 'against' },
    h('option', { value: '' }, 'Today'),
    ...versions.filter((v) => v !== st.v).map((v) => h('option', { value: String(v) }, names(v))),
  );
  was.value = String(againstOf(st) ?? '');
  was.addEventListener('change', () => {
    look.against = Number(was.value) || null;
    redo();
  });
  const next = h(
    'select',
    { 'aria-label': 'Version', 'data-item': 'version' },
    ...versions.map((v) => h('option', { value: String(v) }, names(v))),
  );
  next.value = String(st.v);
  next.addEventListener('change', () => fx.showV?.(st.screen.id, Number(next.value)));
  return h('span', { class: 'uc-against' }, was, 'against', next);
}

const nextToDo = (session, fx, part) => {
  const all = drawnParts(session, part);
  const at = all.findIndex(({ name }) => name === part.name);
  return (
    [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))].find((one) =>
      ['ready', 'todo'].includes(statusOf(session, fx, one).kind),
    ) ?? null
  );
};

function headEl({ session, fx, part, st, layer, sides, redo }) {
  const all = drawnParts(session, part);
  const at = all.findIndex(({ name }) => name === part.name);
  const go = (by) => openPart(session, fx, all[(at + by + all.length) % all.length]);
  return h(
    'header',
    { class: 'uc-head' },
    button(
      'compare-back',
      closeCompare,
      { class: 'ghost', title: 'Back to the plan (Esc)' },
      '← Back',
      h('kbd', {}, 'Esc'),
    ),
    h('h2', {}, part.name),
    part.whole && part.change !== 'new' ? null : signChip(part),
    st.v > 0 ? againstEl(st, fx, redo) : null,
    h('span', { class: 'uc-grow' }),
    st.v > 0 ? modesEl(part, sides, redo) : null,
    st.v > 0 && !part.whole ? themesEl(layer) : null,
    all.length > 1 && at !== -1
      ? h(
          'span',
          { class: 'uc-steps' },
          button('part-prev', () => go(-1), { 'aria-label': 'Previous drawing' }, '‹'),
          h('span', {}, `${at + 1} of ${all.length}`),
          button('part-next', () => go(1), { 'aria-label': 'Next drawing' }, '›'),
        )
      : null,
  );
}

function footWords(st, part) {
  const { kind, mockup, v } = st;
  const name = part.whole ? 'This screen at' : part.name;
  const holds = part.whole ? '' : ' It then holds for each screen that uses it.';
  if (kind === 'approved') {
    return `${name} ${vLabel(mockup, v)} is approved.${holds.replace(' then', '')}`;
  }
  if (kind === 'drawing') {
    return 'The new version shows here when the designer is done.';
  }
  return kind === 'todo' ? 'It is not drawn yet.' : `${name} ${vLabel(mockup, v)} is to approve.${holds}`;
}

function footEl({ session, fx, part, st }) {
  const next = st.kind === 'approved' ? nextToDo(session, fx, part) : null;
  return h(
    'footer',
    { class: 'uc-foot' },
    h('p', { role: 'status' }, footWords(st, part)),
    fx.note ? h('p', { class: 'uc-note', role: 'alert' }, fx.note) : null,
    session.published ? null : button('ask-change', () => fx.askOpen?.(), {}, 'Ask for a change'),
    actOf(session, fx, part, st, { full: !part.whole }),
    st.kind === 'approved'
      ? button(
          'compare-next',
          () => (next ? openPart(session, fx, next) : closeCompare()),
          { class: 'primary' },
          next ? `Next: ${next.name}` : 'Back to the plan',
        )
      : null,
  );
}

function leadEl({ session, part }, sides, sheets = null) {
  const schemes = sheets?.next?.schemes ?? [];
  const one = schemes.length === 1 ? schemes[0] : null;
  const where = whereWords(part, marksKnown(session));
  const on = where && !part.whole ? `${where.lead} ${part.on.map(({ title }) => title).join(' · ')}` : null;
  return h(
    'div',
    { class: 'uc-lead' },
    part.say ? h('p', {}, part.say) : null,
    on ? h('p', { class: 'uc-on' }, on.trim(), where.older ? `. ${where.older}`.replace('.. ', '. ') : '') : null,
    sides && !part.whole ? h('p', { class: 'uc-on' }, countWords(sides)) : null,
    one ? h('p', { class: 'uc-on' }, `The drawing shows the ${one} theme only.`) : null,
  );
}

function notesOf({ session, fx, st }) {
  const { screen, mockup, v } = st;
  return [v > 0 ? unlikeBar(session, fx, screen, mockup, v) : null, checksNote(fx, screen, mockup)].filter(Boolean);
}

const checksOf = ({ session, fx, st: { screen, mockup, v } }) =>
  mockup.approved && mockup.approved === v && !mockup.checking && !mockup.checksMissing
    ? checksList(screen, mockup.checks, { ...fx, published: Boolean(session.published), dropped: mockup.dropped })
    : null;

const swap = (layer, tag, next) => {
  const old = layer.querySelector(tag);
  const held = old.contains(document.activeElement) ? document.activeElement.dataset.item : null;
  old.replaceWith(next);
  if (held) {
    const found = [...next.querySelectorAll('[data-item]')].find((one) => one.dataset.item === held && !one.disabled);
    (found ?? layer).focus({ preventScroll: true });
  }
};

function drawBody(at, given) {
  const { part, st, layer, against } = at;
  const names = [against ? vLabel(st.mockup, against) : 'Today', vLabel(st.mockup, st.v)];
  const pictures = layer.querySelector('.uc-pictures');
  if (given.error) {
    pictures.replaceChildren(plain(`The drawing cannot be read. ${given.error}`));
    return;
  }
  layer.querySelector('.uc-lead').replaceWith(leadEl(at, given.sides, given.sheets));
  pictures.replaceChildren(
    ...picturesOf(part, given.sheets, given.sides, names, seatHost(at.session, 'ui')).filter(Boolean),
  );
}

function draw(at) {
  const { session, part, st, layer, redo } = at;
  const against = st.v > 0 ? againstOf(st) : null;
  const bodyKey = JSON.stringify([session.id, st.screen.id, st.v, against, look.mode]);
  const fresh = layer.dataset.key !== bodyKey;
  const same = layer.dataset.part === part.name;
  layer.dataset.part = part.name;
  layer.setAttribute('aria-label', `${part.name}, today and proposed`);
  const load = st.v > 0 ? sidesFor(at, against) : null;
  const given = load?.read() ?? {};
  swap(layer, '.uc-head', headEl({ ...at, sides: given.sides ?? null, redo }));
  swap(layer, '.uc-foot', footEl(at));
  const body = layer.querySelector('.uc-body');
  body.querySelector('.uc-notes').replaceChildren(...notesOf(at));
  body.querySelector('.uc-checks').replaceChildren(...[checksOf(at)].filter(Boolean));
  if (!fresh) {
    return;
  }
  layer.dataset.key = bodyKey;
  if (!same) {
    body.scrollTop = 0;
  }
  body.querySelector('.uc-lead').replaceWith(leadEl(at, null));
  if (!load) {
    body
      .querySelector('.uc-pictures')
      .replaceChildren(plain(st.kind === 'drawing' ? 'The designer is drawing it.' : 'Not drawn yet.'));
    return;
  }
  if (given.sheets || given.error) {
    drawBody({ ...at, against }, given);
    return;
  }
  body.querySelector('.uc-pictures').replaceChildren(plain('Reading the drawing…'));
  void load.wait.then(() => {
    if (layer.isConnected && layer.dataset.key === bodyKey) {
      const read = load.read();
      swap(layer, '.uc-head', headEl({ ...at, sides: read.sides ?? null, redo }));
      drawBody({ ...at, against }, read);
    }
  });
}

function fit(layer) {
  const whole = layer.parentElement;
  const view = whole?.querySelector('.pf-view');
  const page = whole?.closest('#view')?.getBoundingClientRect();
  if (!view || !page) {
    return;
  }
  const top = view.getBoundingClientRect().top - whole.getBoundingClientRect().top;
  const set = (name, px) => layer.style.setProperty(name, `${Math.round(px)}px`);
  set('--from', top);
  set('--page-top', page.top);
  set('--page-left', page.left);
  set('--page-width', page.width);
  set('--page-height', page.height);
}

function layerIn(whole) {
  const found = whole.querySelector('.uc-layer');
  if (found) {
    return found;
  }
  const layer = h(
    'section',
    { class: 'uc-layer', role: 'dialog', tabindex: -1 },
    h('header', { class: 'uc-head' }),
    h(
      'div',
      { class: 'uc-body', 'data-theme': look.theme },
      h('div', { class: 'uc-lead' }),
      h('div', { class: 'uc-notes' }),
      h('div', { class: 'uc-pictures' }),
      h('div', { class: 'uc-checks' }),
    ),
    h('footer', { class: 'uc-foot' }),
  );
  whole.append(layer);
  const size = new ResizeObserver(() => (layer.isConnected ? fit(layer) : size.disconnect()));
  size.observe(whole);
  size.observe(whole.closest('#view'));
  if (!wired) {
    wired = true;
    document.addEventListener('keydown', onKey);
  }
  layer.focus({ preventScroll: true });
  return layer;
}

function onKey(e) {
  if (
    e.key !== 'Escape' ||
    e.defaultPrevented ||
    !now?.layer.checkVisibility() ||
    document.querySelector('dialog[open]')
  ) {
    return;
  }
  e.preventDefault();
  closeCompare();
}

function shut(session, whole) {
  whole.querySelector('.uc-layer')?.remove();
  const host = seatHost(session, 'ui');
  if (host) {
    host.inert = false;
  }
  const { wanted } = look;
  if (wanted) {
    look.wanted = null;
    goBack(session, wanted);
    requestAnimationFrame(() => comeBack(session, wanted));
  }
}

export function syncCompare(whole, session, fx) {
  const part = openedIn(session, fx);
  if (!part) {
    now = null;
    shut(session, whole);
    return;
  }
  const host = seatHost(session, 'ui');
  if (host) {
    host.inert = true;
  }
  const layer = layerIn(whole);
  now = { session, fx, layer };
  const redo = () => now && syncCompare(whole, now.session, now.fx);
  draw({ session, fx, part, st: statusOf(session, fx, part), layer, redo });
  fit(layer);
}
