import { h } from '../../shell/dom.mjs';
import { glyph, mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const NAMES = {
  ux: { name: 'UX screens', station: 'story', many: true },
  ui: { name: 'UI rules', station: 'ui', many: true },
  map: { name: 'Architecture map', station: 'code', many: false },
};
const PARTS_OF = { story: 'ux', ui: 'ui', code: 'map' };
const LOST = new Set(['failed', 'stopped']);
const BUSY = new Set(['running', 'checking']);

export const dayWords = (at) =>
  at ? new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : 'an earlier day';

const needsOf = (views) => list(views?.needs).filter((name) => views.parts?.[name]);
const madeOf = (views) => needsOf(views).filter((name) => views.parts[name].state !== 'none');
const inState = (views, ...states) => needsOf(views).filter((name) => states.includes(views.parts[name].state));
const leftOf = (views) => madeOf(views).filter((name) => views.parts[name].state !== 'ok');

const named = (name) => `the ${NAMES[name].name}`;
const upper = (words) => words.replace(/^./u, (first) => first.toUpperCase());

function behindWords(views, end = '') {
  const behind = inState(views, 'behind');
  const made = madeOf(views).length;
  if (behind.length === 1) {
    return `${named(behind[0])} ${NAMES[behind[0]].many ? 'are' : 'is'} behind${end}`;
  }
  if (behind.length === made) {
    return `${made === 2 ? 'both' : `all ${made}`} views are behind${end}`;
  }
  return `${behind.length} of ${made} views are behind${end}`;
}

const percent = (views) => `${Math.min(99, Math.round((views.share ?? 0) * 100))}%`;

export function labelOf(views) {
  const made = madeOf(views);
  if (views.state === 'checking' || !views.parts) {
    return ['busy', '', 'checking the views'];
  }
  if (inState(views, 'running').length > 0) {
    return ['busy', '', `updating the views, ${inState(views, 'ok').length} of ${made.length} ready`];
  }
  if (views.old) {
    return ['alert', 'amber', 'drawn on old views'];
  }
  const lost = inState(views, 'failed', 'stopped');
  if (lost.length > 0) {
    const words = lost.length === 1 ? named(lost[0]) : `${lost.length} views`;
    return ['alert', 'red', `${words} ${views.parts[lost[0]].state === 'stopped' ? 'stopped' : 'failed'}`];
  }
  if (inState(views, 'behind').length > 0) {
    return ['alert', 'amber', behindWords(views)];
  }
  return made.length === 0 ? ['minus', 'grey', 'no views made yet'] : ['check', 'green', 'views up to date'];
}

const NONE = {
  ux: {
    'no-app': ['No app to photograph', 'This repo shows no page that Chrome can open, so there is nothing to compare.'],
    'not-made': ['Not made yet', 'The plan goes on without pictures. The UX view makes them.'],
  },
  ui: { 'no-ui': ['No screen in this repo', ''] },
  map: { 'not-made': ['Not made yet', 'The plan goes on without a map. The Architecture view makes it.'] },
};

const minutes = (seconds) => (seconds > 0 ? `about ${seconds < 90 ? '1 min' : `${Math.round(seconds / 60)} min`}` : '');

const stories = (n) => `${n} ${n === 1 ? 'story' : 'stories'}`;

function uxBehind(part) {
  const top = list(part.top)
    .map(({ name, commits }, at) => `${name}, ${at === 0 ? plural(commits, 'commit') : commits}`)
    .join(' · ');
  const which = !part.own
    ? 'The screens show an older app'
    : part.whole
      ? `All ${stories(part.total)} show an older app`
      : `${part.behind} of ${stories(part.total)} ${part.behind === 1 ? 'shows' : 'show'} an older app`;
  const how =
    part.whole && part.own
      ? 'The code behind every one of them changed, so all of them are captured again.'
      : part.own
        ? 'Only these are captured again.'
        : 'This app is captured as a whole.';
  return [which, minutes(part.seconds), [top ? `Most changed: ${top}.` : '', how].filter(Boolean).join(' ')];
}

function mapBehind({ missing = 0, gone = 0, files }) {
  const lines = [
    missing > 0 ? `${plural(missing, 'file')} ${missing === 1 ? 'is' : 'are'} on no part of the map` : '',
    gone > 0 ? `${plural(gone, 'file')} on the map ${gone === 1 ? 'is' : 'are'} gone` : '',
  ].filter(Boolean);
  return [lines.join(', '), '', list(files).length > 0 ? `For example ${files.join(', ')}` : ''];
}

const MAP_STEPS = {
  read: 'Reading the map',
  gaps: 'Finding the files that the map misses',
  agent: 'Placing the missing files on their parts',
  check: 'Checking: every file on one part',
  draw: 'Drawing the map',
};

const RUNNING = {
  ux({ own, now = {} }) {
    if (!own) {
      return [now.n > 0 ? `${plural(now.n, 'screen')} captured` : 'Chrome walks the app', ''];
    }
    return now.of > 0
      ? [
          `Story ${Math.min(now.of, now.n + 1)} of ${now.of}${now.name ? `: ${upper(now.name.replaceAll('-', ' '))}` : ''}`,
          `${now.n} done`,
        ]
      : ['Chrome opens the app', ''];
  },
  ui: () => ['Reading the rules from the code', ''],
  map: ({ now = {} }) => [
    MAP_STEPS[now.step] ?? MAP_STEPS.read,
    now.share > 0 ? `${Math.round(now.share * 100)}%` : '',
  ],
};

const OK = {
  ux: ({ did }) =>
    did?.stories > 0
      ? [`${stories(did.stories)} captured again`, 'just now', '']
      : ['Up to date', 'checked just now', ''],
  ui: ({ oldReport }) => [
    'Up to date',
    'read from the code just now',
    oldReport ? `The saved report ${oldReport} is older than the code. The designer reads the code.` : '',
  ],
  map: ({ did, draft }) => [
    did?.placed > 0 ? `${plural(did.placed, 'file')} placed` : 'Up to date',
    'checked just now',
    draft ? 'You see what changed on the map at the Architecture station.' : '',
  ],
};

const LOST_WORDS = { ux: 'No new screens were taken', ui: 'The rules were not read', map: 'The map was not updated' };
const KEPT = {
  ux: ({ since }) => `The screens of ${dayWords(since)}. They still count as behind.`,
  ui: () => 'The rules of the last drawing.',
  map: () => 'The map as it was before.',
};

function rowWords(name, part) {
  if (part.state === 'none') {
    const [fact, more] = NONE[name][part.cause] ?? ['This folder is not in git', ''];
    return [fact, '', more];
  }
  if (part.state === 'behind') {
    return name === 'ux' ? uxBehind(part) : mapBehind(part);
  }
  if (LOST.has(part.state)) {
    return [part.state === 'stopped' ? 'The update was cut off' : LOST_WORDS[name], '', ''];
  }
  return { ok: OK, running: RUNNING }[part.state]?.[name](part) ?? ['Being checked', '', ''];
}

const MARKS = { ok: 'ok', behind: 'need', failed: 'fail', stopped: 'fail' };

function whyList(name, part) {
  const why = part.state === 'stopped' ? 'Delamain closed while the update ran.' : part.why;
  const log = part.log
    ? h('details', { class: 'vf-log', 'data-keep': `log:${name}` }, h('summary', {}, 'The log'), h('pre', {}, part.log))
    : null;
  return h(
    'dl',
    { class: 'vf-why' },
    h('dt', {}, 'Why'),
    h('dd', {}, why ?? ''),
    h('dt', {}, 'What you have'),
    h('dd', {}, KEPT[name](part)),
    log ? h('dt', {}, 'More') : null,
    log ? h('dd', {}, log) : null,
  );
}

function row(name, part, { small = false } = {}) {
  const [fact, when, more] = rowWords(name, part);
  const busy = BUSY.has(part.state);
  return h(
    'li',
    { class: 'vf-row', 'data-state': part.state, 'data-item': `view:${name}` },
    busy
      ? h('span', { class: 'spinner', 'aria-hidden': 'true' })
      : part.state === 'none'
        ? glyph('minus')
        : mark(MARKS[part.state]),
    h('b', {}, NAMES[name].name),
    h('span', { class: 'vf-fact' }, fact),
    small ? null : h('span', { class: 'vf-when' }, when),
    more && !small ? h('span', { class: 'vf-more' }, more) : null,
    part.state === 'running'
      ? h('span', { class: 'vf-bar' }, h('i', { style: `--share:${part.now?.share ?? 0}` }))
      : null,
    LOST.has(part.state) && !small ? whyList(name, part) : null,
  );
}

const rows = (views, options) =>
  h('ul', { class: 'vf-list' }, ...needsOf(views).map((name) => row(name, views.parts[name], options)));

function closeMenus(event) {
  for (const menu of document.querySelectorAll('details.vf-menu[open]')) {
    if (event.type === 'keydown' ? event.key === 'Escape' : !menu.contains(event.target)) {
      menu.open = false;
    }
  }
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('pointerdown', closeMenus);
  document.addEventListener('keydown', closeMenus);
}

export function viewsMenu({ views }) {
  if (!views) {
    return h('span', { class: 'vf-menu', 'data-tone': 'grey' }, 'Contract');
  }
  const [icon, tone, words] = labelOf(views);
  const running = views.state === 'running';
  const calm = icon === 'check' || icon === 'minus';
  return h(
    'details',
    { class: 'vf-menu', 'data-tone': tone || null, 'data-keep': 'views', 'data-item': 'views' },
    h(
      'summary',
      { title: calm ? `UI, UX and Architecture open in any order. ${words}` : words },
      icon === 'busy' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : glyph(icon),
      h('span', { class: 'vf-pre' }, 'Contract · '),
      h('span', {}, calm ? 'open in any order' : words),
    ),
    h(
      'div',
      { class: 'vf-pop' },
      views.parts ? rows(views, { small: true }) : null,
      h(
        'p',
        {},
        running
          ? 'Runs beside your answers. Every plan of this repo uses the result.'
          : 'Checked when a plan starts and again before the contract.',
      ),
    ),
  );
}

export function viewWord({ views }, station) {
  const name = PARTS_OF[station];
  const part = views?.parts?.[name];
  if (!part || views.old || leftOf(views).length === 0 || !needsOf(views).includes(name)) {
    return null;
  }
  if (part.state === 'running') {
    const { n, of, share } = part.now ?? {};
    return [of > 0 ? `${n} of ${of}` : `${Math.round((share ?? 0) * 100)}%`, 'blue'];
  }
  if (LOST.has(part.state)) {
    return ['not updated', 'red'];
  }
  if (part.state === 'behind') {
    const files = (part.missing ?? 0) + (part.gone ?? 0);
    return ['behind', 'amber', name === 'map' ? plural(files, 'file') : plural(part.commits ?? 0, 'commit')];
  }
  return part.state === 'ok' ? ['up to date', 'green'] : null;
}

function loud(tone, icon, title, lines, act = null) {
  return h(
    'section',
    { class: 'banner vf-loud', 'data-tone': tone, role: 'status', 'data-item': 'views-note' },
    icon === 'busy' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : glyph(icon),
    h('div', {}, h('b', {}, title), ...lines.filter(Boolean).map((line) => h('p', {}, line))),
    act,
  );
}

function lineOf({ parts, needs }) {
  const { ux, map } = parts;
  if (list(needs).includes('ux') && !['ok', 'none'].includes(ux.state)) {
    const landed = ux.commits > 0 ? `${plural(ux.commits, 'commit')} landed since ${dayWords(ux.since)}. ` : '';
    return `${landed}A drawing made now would copy screens that no longer look like that.`;
  }
  const files = (map.missing ?? 0) + (map.gone ?? 0);
  return `${plural(files, 'file')} moved or came since the map was written. The planner would not know where they belong.`;
}

function waitsLine({ waits }) {
  const asks = list(waits)
    .map(({ ask }) => ask)
    .filter(Boolean);
  return asks.length > 0 ? `Your change waits too, and is not lost: “${asks.join('”, “')}”` : null;
}

function holdNote(session, empty) {
  const { views } = session;
  const nothing = empty ? 'Nothing is drawn yet' : 'The plan waits';
  if (views.state === 'running') {
    const next = 'The plan goes on by itself when all of them are ready. You can leave this page.';
    return loud('blue', 'busy', 'The views are being brought up to date', [next, waitsLine(views)]);
  }
  const lost = inState(views, 'failed', 'stopped');
  if (lost.length > 0) {
    const what = lost.length === 1 ? upper(named(lost[0])) : 'The views';
    return loud('red', 'alert', `${what} could not be brought up to date`, [
      `${nothing}: a drawing would copy ${lost.includes('ux') ? `the screens of ${dayWords(views.parts.ux.since)}` : 'the old map'}.`,
      waitsLine(views),
    ]);
  }
  return loud('amber', 'alert', `${nothing}: ${behindWords(views, ' the code')}`, [lineOf(views), waitsLine(views)]);
}

export function holdStage(session, { empty = true } = {}) {
  return h('div', { class: 'vf', 'data-empty': String(empty) }, holdNote(session, empty), rows(session.views));
}

export function oldNote(session, fx) {
  const { views } = session;
  const n = views?.drawnOld ?? 0;
  if (n === 0 || views.hold) {
    return null;
  }
  const all = list(session.mockups).filter((one) => list(one.versions).length > 0).length;
  const which = n === all ? `All ${n} drawings` : `${n} of ${all} drawings`;
  if (views.state === 'running') {
    return loud('blue', 'busy', 'The views are being brought up to date', [
      `${percent(views)} done. The drawings do not change.`,
    ]);
  }
  if (views.state === 'ok') {
    return loud(
      'amber',
      'alert',
      `The views are up to date now. ${n === 1 ? 'One drawing is' : `${n} drawings are`} not`,
      ['A drawing loses its mark when it is drawn again.'],
    );
  }
  const press = h(
    'button',
    { type: 'button', class: 'primary', 'data-item': 'update-views', disabled: fx.viewing ? true : null },
    fx.viewing ? 'Starting…' : 'Bring the views up to date',
  );
  press.addEventListener('click', () => fx.viewsAct?.('update'));
  return loud(
    'amber',
    'alert',
    `${n === 1 && all === 1 ? 'This drawing was' : `${which} were`} made on old views`,
    [lineOf(views)],
    press,
  );
}

export const oldOf = (mockup, v) => list(mockup?.versions).find(({ version }) => version === v)?.oldViews ?? null;

export const oldWords = ({ since }) => (since ? `the views of ${dayWords(since)}` : 'an old architecture map');

export function oldChip(mockup, v, words = 'Old views') {
  const old = oldOf(mockup, v);
  return old
    ? h(
        'span',
        {
          class: 'chip vf-old',
          'data-tone': 'amber',
          'data-fill': 'solid',
          title: `Made on ${oldWords(old)}${old.commits > 0 ? `, ${plural(old.commits, 'commit')} behind` : ''}`,
        },
        words,
      )
    : null;
}

export function keepOpen(old, next) {
  for (const kept of old.querySelectorAll('details[data-keep][open]')) {
    const same = next.querySelector(`details[data-keep="${CSS.escape(kept.dataset.keep)}"]`);
    if (same) {
      same.open = true;
    }
  }
}

export function viewsStep(session, fx) {
  const { views } = session;
  const lost = inState(views, 'failed', 'stopped');
  const left = leftOf(views);
  const map = needsOf(views).length === 1;
  const old = {
    item: 'old-views',
    words: fx.oldSure
      ? map
        ? 'Press again: the plan goes on with the old map'
        : 'Press again: every drawing gets the mark Old views'
      : map
        ? 'Go on with the old map'
        : 'Draw on the old views',
    sure: Boolean(fx.oldSure),
    off: Boolean(fx.viewing),
    act: () => fx.viewsAct?.('old'),
  };
  if (views.state === 'running' || fx.viewing === 'update') {
    return { state: 'running', share: views.share ?? 0, words: `Updating, ${percent(views)}`, old };
  }
  if (fx.viewing === 'old') {
    return { state: 'running', share: 0, words: 'Going on…', old: null };
  }
  if (views.state === 'failed') {
    const words = lost.length === 1 && left.length === 1 ? `Try ${named(lost[0])} again` : 'Try again';
    const made = madeOf(views).length;
    return { state: 'failed', words, lead: `${made - left.length} of ${made} views are up to date.`, old };
  }
  const all = left.length === 2 ? 'both' : `all ${left.length || ''}`.trim();
  const words = left.length === 1 ? `Bring ${named(left[0])} up to date` : `Bring ${all} up to date`;
  return { state: 'behind', words, lead: 'One press, then the plan goes on by itself.', old };
}

const LINE = { '+': 'add', '-': 'del' };
const diffs = new Map();

async function readDiff(id, placed, redraw) {
  const key = `${id}:${placed}`;
  if (!diffs.has(key)) {
    diffs.set(key, null);
    const text = await fetch(`/plan/views/map?id=${encodeURIComponent(id)}`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => body?.diff ?? '')
      .catch(() => '');
    diffs.set(key, text);
    redraw?.();
  }
}

export function mapNote(session, fx) {
  const part = session.views?.parts?.map;
  if (!part?.draft || part.state !== 'ok') {
    return null;
  }
  const placed = part.did?.placed ?? 0;
  void readDiff(session.id, placed, fx.refresh);
  const lines = (diffs.get(`${session.id}:${placed}`) ?? '')
    .split('\n')
    .filter((line) => /^[+-](?![+-]{2})/u.test(line));
  const save = h(
    'button',
    { type: 'button', class: 'primary', 'data-item': 'save-map', disabled: fx.saving ? true : null },
    fx.saving ? 'Saving…' : 'Save it in docs/MAP.md',
  );
  save.addEventListener('click', () => fx.saveMap?.());
  return h(
    'details',
    { class: 'pf-notice', 'data-tone': 'blue', 'data-keep': 'map', 'data-item': 'map-note' },
    h(
      'summary',
      {},
      `${placed > 0 ? `${plural(placed, 'file')} placed on the architecture map` : 'The architecture map was brought up to date'}. See what changed`,
    ),
    h(
      'div',
      { class: 'pf-notice-body' },
      h('p', {}, 'The plan reads the map with these lines already. Save them, so that the repo has them too.'),
      h('pre', { class: 'diff' }, ...lines.map((line) => h('span', { 'data-kind': LINE[line[0]] }, `${line}\n`))),
      h('p', {}, save),
    ),
  );
}
