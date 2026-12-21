import { fitCamera, focusCamera, glideCamera, levelOf, zoomAt } from './codebase-camera.mjs';
import { drawWorld } from './codebase-draw.mjs';
import { hashOf, hitAt, interfaceSentence, knownPlace, placeOf, stepOut } from './codebase-focus.mjs';
import { slug } from '../health/docs.mjs';
import { filesOf, languageShares, logoOf, shareText } from './codebase-language.mjs';
import {
  GROUP_ROWS,
  batchSeedOf,
  filesOf as findingFiles,
  groupsOf,
  isOpen,
  keptOf,
  keyOf,
  seedOf,
  titleOf,
} from './codebase-findings.mjs';
import { layoutPins, layoutWorld } from './codebase-layout.mjs';
import { legendOf } from './codebase-legend.mjs';
import { MARKS } from './codebase-marks.mjs';
import { draftShown, hasDraft, joinRun, mapButton, mapPanel, onDraft } from './codebase-map.mjs';
import { readingWork, runBox, runShown, watchRuns } from './codebase-runs.mjs';
import {
  filesIn,
  findingsOf,
  healthShares,
  lensWorld,
  modularSentence,
  pathCamera,
  qualityBar,
  qualityHead,
  repinned,
  securitySentence,
  withWork,
  worldFor,
} from './codebase-lens.mjs';
import { outlineOf } from './codebase-outline.mjs';
import { drawPanel, panelOf } from './codebase-panel.mjs';
import { reviewSection } from './codebase-review.mjs';
import { paintWorld, tipAt } from './codebase-paint.mjs';
import { storyPanel } from './codebase-stories.mjs';
import { workOf, workRow } from './codebase-work.mjs';
import { h, icon, s } from '../../shell/dom.mjs';
import { seedIdea } from './health-quality.mjs';
import { parseHash } from '../../shell/router.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { branchPill, branchQuery, viewedBranch } from '../../shell/branch-menu.mjs';

const STEP = 1.25;
const WHEEL = 0.0015;
const GLIDE_MS = 500;
const CONTROLS_ROOM = 60;
const SLIP = 4;
const NARROW = '(max-width: 899px)';

const read = { snapshot: null, world: null, asked: null, measured: null, pending: false, error: null };
const coverage = { pending: false, error: null };
const view = { camera: null, fitted: true, size: '', place: '' };
const syncs = new WeakMap();
const drawn = new WeakMap();
const draftWorlds = new WeakMap();
const legend = { open: false };
let repaint = () => {};

if (globalThis.document) {
  const themed = () => repaint();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
  new MutationObserver(themed).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

globalThis.addEventListener?.('hashchange', () => {
  if (parseHash(location.hash).view !== 'codebase') {
    view.camera = null;
    read.error = null;
  }
});

const LAYING = { layout: layoutWorld, pins: layoutPins };

const askedOf = (branch, sha) => `${branch ?? ''}@${sha}`;

async function load(viewed, asked, redraw) {
  Object.assign(read, { asked, pending: true, error: null });
  try {
    const response = await fetch(`/codebase${branchQuery(viewed)}`);
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error);
    }
    Object.assign(read, { snapshot: body, world: worldFor(body, LAYING) });
  } catch (error) {
    read.error = failureOf(error);
  }
  read.pending = false;
  redraw();
}

function readFor(model, redraw) {
  const head = model.webui?.head;
  const viewed = viewedBranch(head);
  const sha = viewed.checkedOut ? (head?.work ?? viewed.sha) : viewed.sha;
  const asked = askedOf(viewed.query, sha);
  const snapshot = read.snapshot && askedOf(read.snapshot.branch ?? null, read.snapshot.sha);
  const moved = sha !== null && asked !== read.asked && asked !== snapshot;
  const none = read.snapshot === null && read.error === null;
  const at = model.quality?.at(-1)?.coverageAt ?? null;
  const measured = at !== null && at !== read.measured;
  if (!read.pending && (none || moved || measured)) {
    read.measured = at;
    void load(viewed, asked, redraw);
  }
}

const SEVERITY_TONES = { warning: 'amber', error: 'red', info: 'blue' };

const plural = (value, word) => `${value.toLocaleString('en-US')} ${word}${value === 1 ? '' : 's'}`;

function sizeLine(world) {
  const files = world.parts.flatMap((part) => part.areas.flatMap((area) => area.files));
  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  const stories = world.stories.length;
  return [
    plural(world.parts.length, 'part'),
    plural(files.length, 'file'),
    plural(lines, 'line'),
    `${stories} ${stories === 1 ? 'story' : 'stories'}`,
  ].join(' · ');
}

function crumbs(model, arg) {
  const repo = model?.webui?.repo?.split('/').at(-1) || 'repo';
  const place = placeOf(arg);
  const { lens } = parseHash(location.hash).query;
  const viewed = viewedBranch(model?.webui?.head);
  const links = [
    h('a', { href: hashOf(null, { lens }) }, repo),
    ...(viewed.sha ? [' ', ...branchPill(viewed, 'The branch the map is of')] : []),
  ];
  if (place) {
    links.push(' › ', h('a', { href: hashOf({ part: place.part }, { lens }) }, place.part));
  }
  if (place?.area) {
    links.push(' › ', h('a', { href: hashOf(place, { lens }) }, place.area));
  }
  return h('nav', { class: 'cb-crumbs', 'aria-label': 'Breadcrumb' }, ...links);
}

const inStories = (query) => query.lens === 'stories' || Boolean(query.story);

function trace(id) {
  const { query } = parseHash(location.hash);
  location.hash = hashOf(null, { lens: 'stories', story: id, layer: query.layer });
}

function lensOf(query) {
  if (inStories(query)) {
    return 'stories';
  }
  return ['quality', 'security'].includes(query.lens) ? query.lens : null;
}

function pressNow(el) {
  for (const one of el.parentElement?.querySelectorAll(':scope > button') ?? []) {
    one.setAttribute('aria-pressed', String(one === el));
  }
}

function lensCount(value) {
  const snapshot = read.snapshot;
  if (!snapshot) {
    return null;
  }
  if (value === 'stories') {
    return { n: (snapshot.stories ?? []).length, tone: null, word: 'stories' };
  }
  const found = snapshot.lenses?.[value ?? 'structure'] ?? [];
  const worst = ['error', 'warning'].find((severity) => found.some((one) => one.severity === severity));
  return { n: found.length, tone: { error: 'red', warning: 'amber' }[worst] ?? null, word: 'to look at' };
}

function lensSwitch() {
  const on = lensOf(parseHash(location.hash).query);
  const lens = (label, value) => {
    const count = lensCount(value);
    const el = h(
      'button',
      { type: 'button', 'aria-pressed': String(on === value), 'data-lens': value ?? 'structure' },
      icon(value ?? 'structure'),
      h('span', {}, label),
      count && count.n > 0
        ? h(
            'span',
            { class: 'chip cb-count', 'data-tone': count.tone, title: `${count.n} ${count.word}` },
            `${count.n}`,
          )
        : null,
    );
    el.addEventListener('click', () => {
      pressNow(el);
      const route = parseHash(location.hash);
      location.hash = hashOf(placeOf(route.arg), { ...route.query, lens: value, story: null });
    });
    return el;
  };
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Lens' },
    lens('Structure', null),
    lens('Stories', 'stories'),
    lens('Code quality', 'quality'),
    lens('Security', 'security'),
  );
}

const languages = () => (read.world ? languageShares(filesOf(read.world)) : []);

const langOf = (query) => (languages().some((one) => one.id === query.lang) ? query.lang : null);

function langSwitch() {
  const found = languages();
  if (found.length < 2) {
    return null;
  }
  const on = langOf(parseHash(location.hash).query);
  const pick = (id, ...kids) => {
    const el = h('button', { type: 'button', 'aria-pressed': String(on === id), 'data-lang': id ?? 'all' }, ...kids);
    el.addEventListener('click', () => {
      const route = parseHash(location.hash);
      location.hash = hashOf(placeOf(route.arg), { ...route.query, lang: id });
    });
    return el;
  };
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Language' },
    pick(null, h('span', {}, 'All')),
    ...found.map((one) =>
      pick(
        one.id,
        h('img', { class: 'cb-logo', src: logoOf(one.id), alt: '', width: 16, height: 16 }),
        h('span', {}, one.name),
        h('span', { class: 'cb-share', title: `${one.lines.toLocaleString('en-US')} lines` }, shareText(one.share)),
      ),
    ),
  );
}

function legendSample(one) {
  if (one.mark) {
    const { path, tone } = MARKS[one.mark];
    return s(
      'svg',
      { class: 'cb-key', 'data-tone': tone, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      s('path', { d: path }),
    );
  }
  return h('i', { class: 'cb-key', 'data-key': one.key, 'aria-hidden': 'true' });
}

function legendItems(lens) {
  return legendOf(lens).map((section) =>
    h(
      'section',
      {},
      h('h3', {}, section.title),
      h('ul', {}, ...section.rows.map((one) => h('li', {}, legendSample(one), h('span', {}, one.says)))),
    ),
  );
}

function legendPanel() {
  const el = h('aside', { class: 'cb-legend', id: 'cb-legend', 'aria-label': 'Legend', hidden: !legend.open });
  const toggle = h(
    'button',
    { type: 'button', 'aria-expanded': String(legend.open), 'aria-controls': 'cb-legend' },
    'Legend',
  );
  toggle.addEventListener('click', () => {
    legend.open = !legend.open;
    el.hidden = !legend.open;
    toggle.setAttribute('aria-expanded', String(legend.open));
  });
  const show = (lens) => el.replaceChildren(...legendItems(lens));
  return { el, toggle, show };
}

function changeText(change) {
  if (change === null) {
    return null;
  }
  if (change === 0) {
    return 'no change in a week';
  }
  return `${Math.abs(change)} ${change < 0 ? 'fewer' : 'more'} than a week ago`;
}

async function measure(redraw) {
  Object.assign(coverage, { pending: true, error: null });
  redraw();
  try {
    const response = await fetch('/codebase/coverage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error);
    }
  } catch (error) {
    coverage.error = failureOf(error);
  }
  coverage.pending = false;
  redraw();
}

function coverageText({ sha, coverageGrade, coverageSha, coverageAt, coverageNote }) {
  const measured = coverageSha
    ? [
        `Coverage ${coverageGrade ?? '–'}, measured at ${coverageSha.replace(/^checkout-/u, '').slice(0, 8)} on ${coverageAt.slice(0, 10)}`,
        coverageSha === sha ? null : 'older than the grades',
      ]
    : [];
  return [...measured, coverageNote].filter(Boolean).join(' · ');
}

function coverageItems(record, redraw) {
  const act = h(
    'button',
    { type: 'button', disabled: coverage.pending },
    coverage.pending ? 'Measuring coverage…' : 'Measure coverage',
  );
  act.addEventListener('click', () => void measure(redraw));
  const text = [record ? coverageText(record) : '', coverage.error].filter(Boolean).join(' · ');
  return [h('span', { class: 'cb-coverage' }, text), act];
}

function qualityLine(records, redraw) {
  if (!records?.length) {
    return h('span', { class: 'cb-quality' }, 'No code quality record yet.', ...coverageItems(null, redraw));
  }
  const { grade, issues, change } = qualityHead(records);
  const words = [
    issues === null ? null : plural(issues, 'issue'),
    changeText(change),
    `at ${String(records.at(-1).head ?? records.at(-1).sha).slice(0, 8)}`,
  ];
  const label = grade ? `Grade ${grade}` : 'No grade';
  return h(
    'span',
    { class: 'cb-quality' },
    h('span', { class: 'grade', 'data-grade': grade ?? 'none', role: 'img', 'aria-label': label }, grade ?? '–'),
    h('span', {}, words.filter(Boolean).join(' · ')),
    ...coverageItems(records.at(-1), redraw),
  );
}

const sizeNote = () => h('span', { class: 'cb-size' }, read.world ? sizeLine(read.world) : '');

function header(model, nav) {
  return h(
    'header',
    { class: 'cb-head' },
    h('h1', {}, 'Codebase'),
    crumbs(model, nav.arg),
    lensSwitch(),
    langSwitch(),
    lensOf(parseHash(location.hash).query) === 'quality' ? qualityLine(model?.quality, nav.redraw) : sizeNote(),
  );
}

function listen(canvas, { move, zoom, click }) {
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { left, top } = canvas.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoom(Math.exp(-delta * WHEEL), { x: e.clientX - left, y: e.clientY - top });
    },
    { passive: false },
  );
  let from = null;
  let press = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) {
      from = { x: e.clientX, y: e.clientY };
      press = from;
      canvas.setPointerCapture(e.pointerId);
      canvas.dataset.drag = '';
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) {
      press = null;
    }
    if (from && view.camera) {
      const { x, y, scale } = view.camera;
      move({ x: x + e.clientX - from.x, y: y + e.clientY - from.y, scale });
      from = { x: e.clientX, y: e.clientY };
    }
  });
  canvas.addEventListener('pointerup', (e) => {
    if (press && e.button === 0) {
      const { left, top } = canvas.getBoundingClientRect();
      click({ x: e.clientX - left, y: e.clientY - top });
    }
  });
  for (const end of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(end, () => {
      from = null;
      press = null;
      delete canvas.dataset.drag;
    });
  }
}

function button(label, name, act) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name }, label);
  el.addEventListener('click', act);
  return el;
}

function termsLine(snapshot, names) {
  if (!names?.length) {
    return null;
  }
  const meaning = new Map((snapshot.terms ?? []).map((one) => [one.term, one.meaning]));
  return h(
    'p',
    { class: 'cb-terms' },
    h('span', {}, 'Glossary'),
    ...names.map((term) =>
      h('span', {}, h('a', { href: `#health/docs/glossary/${slug(term)}` }, term), ` ${meaning.get(term) ?? ''}`),
    ),
  );
}

const NO_PANEL = { file: null, panel: null, out: null, data: null };

function numbersButton() {
  const el = h('button', { type: 'button' }, 'Details');
  el.addEventListener('click', () => {
    const route = parseHash(location.hash);
    location.hash = hashOf(placeOf(route.arg), { ...route.query, ...NO_PANEL, panel: 'numbers' });
  });
  return el;
}

function closePanel() {
  const route = parseHash(location.hash);
  location.hash = hashOf(placeOf(route.arg), { ...route.query, ...NO_PANEL });
}

function panelSlot(snapshot) {
  const el = h('div', {});
  let shownFor = '';
  const show = (target) => {
    const key = JSON.stringify(target);
    if (key !== shownFor) {
      shownFor = key;
      const panel = target && panelOf(snapshot, target);
      const review = panel?.kind === 'part' ? reviewSection({ ...target, branch: snapshot.branch ?? null }) : null;
      el.replaceChildren(...(panel ? [drawPanel(panel, closePanel, review)] : []));
    }
  };
  return { el, show };
}

const SEEN_FILES = 40;

function seeArchitecture(snapshot, place, query) {
  const where = place ? [place.part, place.area].filter(Boolean).join(' / ') : 'the whole repo';
  const inside = filesIn(snapshot, place).map((file) => file.path);
  const files = [...new Set([query.file, ...inside].filter(Boolean))].slice(0, SEEN_FILES);
  const lens = query.lens ? `Lens: ${query.lens}` : null;
  petSees('codebase', {
    title: `Architecture: ${query.file ?? where}`,
    lines: [
      `The owner looks at ${where} on the architecture map.`,
      lens,
      query.file ? `Open file: ${query.file}` : null,
    ].filter(Boolean),
    files,
  });
}

function panelTarget(query, place) {
  if (query.file) {
    return { file: query.file };
  }
  if (query.out || query.data) {
    return query.out ? { outside: query.out } : { data: query.data };
  }
  return query.panel && place ? { part: place.part, area: place.area } : null;
}

function healthBar(snapshot, place) {
  const shares = healthShares(filesIn(snapshot, place));
  const states = [
    ['green', 'Healthy'],
    ['amber', 'Some debt'],
    ['red', 'Needs work'],
  ];
  const label = states
    .map(([tint, word]) => `${word} ${Math.round((100 * shares[tint]) / (shares.lines || 1))}%`)
    .join(', ');
  return h(
    'div',
    { class: 'cb-health', role: 'img', 'aria-label': label, title: label },
    ...states.map(([tint]) => h('i', { 'data-state': tint, style: `flex:${shares[tint]} 0 0` })),
  );
}

function barItems(snapshot, place, lens) {
  const debt = lens === 'quality' ? qualityBar(snapshot, place) : null;
  if (!place && lens === 'security') {
    return [h('p', { class: 'cb-modular' }, securitySentence(snapshot))];
  }
  if (!place) {
    return debt
      ? [h('p', { class: 'cb-modular' }, h('strong', {}, debt.issues), ` ${debt.work}`), healthBar(snapshot, place)]
      : [h('p', { class: 'cb-modular' }, modularSentence(snapshot))];
  }
  const facts = place.area
    ? (snapshot.areas ?? []).find((one) => one.part === place.part && one.name === place.area)
    : (snapshot.parts ?? []).find((one) => one.name === place.part);
  const out = h('button', { type: 'button' }, 'Zoom out');
  out.addEventListener('click', () => {
    location.hash = stepOut(parseHash(location.hash)) ?? '#codebase';
  });
  return [
    h(
      'div',
      { class: 'cb-about' },
      h(
        'p',
        {},
        h('strong', {}, place.area ?? place.part),
        ` `,
        h('span', { class: 'cb-purpose' }, facts?.purpose ?? ''),
        ` `,
        h('span', {}, debt ? `${debt.issues} ${debt.work}` : interfaceSentence(snapshot, place.part)),
      ),
      termsLine(snapshot, facts?.terms),
    ),
    ...(debt ? [healthBar(snapshot, place)] : []),
    numbersButton(),
    out,
  ];
}

const list = {
  query: '',
  picked: new Map(),
  more: new Set(),
  row: null,
  stories: true,
  draw: () => {},
  point: () => {},
};

const DETAIL_MOST = 8;

function detailList(label, items, show = (one) => one) {
  if (items.length === 0) {
    return null;
  }
  const rest = items.length - DETAIL_MOST;
  return h(
    'div',
    {},
    h('h4', {}, label),
    h(
      'ul',
      {},
      ...items.slice(0, DETAIL_MOST).map((one) => h('li', { title: one }, show(one))),
      rest > 0 ? h('li', { class: 'cb-finding-rest' }, `and ${rest} more`) : null,
    ),
  );
}

const fileLine = (file) => {
  const at = file.lastIndexOf('/');
  return h('span', {}, h('code', {}, file.slice(at + 1)), at > 0 ? h('small', {}, file.slice(0, at)) : null);
};

function findingDetail(finding) {
  const seed = seedOf(finding);
  const copy = h('button', { type: 'button' }, 'Copy the fix for an agent');
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(seedIdea(seed)).then(() => {
      copy.textContent = 'Copied';
    });
  });
  return h(
    'div',
    { class: 'cb-finding-detail' },
    h('p', { class: 'cb-finding-text', title: finding.text }, finding.text),
    detailList('Names', finding.names ?? []),
    detailList('Files', findingFiles(finding), fileLine),
    h(
      'div',
      { class: 'cb-finding-acts' },
      h('a', { class: 'primary cb-finding-plan', href: `#plan?${new URLSearchParams(seed)}` }, 'Plan a fix'),
      copy,
    ),
  );
}

function findingRow(finding) {
  const open = list.row === keyOf(finding);
  const row = h(
    'button',
    { type: 'button', class: 'cb-finding', 'aria-expanded': String(open) },
    h(
      'span',
      {
        class: `chip cb-n ${finding.severity ?? 'warning'}`,
        'data-fill': 'solid',
        'data-tone': SEVERITY_TONES[finding.severity] ?? 'amber',
      },
      finding.n ?? '–',
    ),
    h('span', { class: 'cb-finding-title' }, titleOf(finding)),
    finding.measure ? h('span', { class: 'cb-finding-measure' }, finding.measure) : null,
  );
  row.addEventListener('click', () => {
    list.row = open ? null : keyOf(finding);
    list.draw();
    if (!open && finding.at) {
      location.hash = hashOf(finding.at, { ...parseHash(location.hash).query, ...NO_PANEL });
    }
  });
  row.addEventListener('pointerenter', () => list.point(finding.at?.part ?? null));
  row.addEventListener('pointerleave', () => list.point(null));
  return h(
    'li',
    {},
    row,
    open ? findingDetail(finding) : h('p', { class: 'cb-finding-text', hidden: true }, finding.text),
    mapButton(finding, list.stories),
  );
}

function findingGroup(groups, at) {
  const group = groups[at];
  const open = isOpen(groups, at, list.picked);
  const head = h(
    'button',
    { type: 'button', class: 'cb-group', 'aria-expanded': String(open) },
    h('span', { class: 'cb-group-name' }, group.name),
    h('span', { class: 'chip cb-count' }, group.rows.length),
  );
  head.addEventListener('click', () => {
    list.picked.set(group.kind, !open);
    list.draw();
  });
  const all = list.more.has(group.kind) || group.rows.length <= GROUP_ROWS + 1;
  const rows = all ? group.rows : group.rows.slice(0, GROUP_ROWS);
  const more = all
    ? null
    : h('button', { type: 'button', class: 'ghost cb-more' }, `Show ${group.rows.length - rows.length} more`);
  more?.addEventListener('click', () => {
    list.more.add(group.kind);
    list.draw();
  });
  return h(
    'section',
    {},
    h('h3', {}, head),
    ...(open
      ? [
          group.why ? h('p', { class: 'cb-group-why' }, group.why) : null,
          h('ol', {}, ...rows.map((one) => findingRow(one))),
          more,
        ]
      : []),
  );
}

function listItems(snapshot, place, lens) {
  const found = findingsOf(snapshot, lens ?? 'structure', place);
  list.stories = (snapshot.stories ?? []).length > 0;
  const filter = h('input', {
    type: 'search',
    class: 'cb-filter',
    placeholder: 'Filter by part, file or word',
    'aria-label': 'Filter the findings',
  });
  filter.value = list.query;
  const body = h('div', { class: 'cb-groups' });
  const scope = place ? (place.area ?? place.part) : 'the whole repo';
  const planAll = h('a', { class: 'button cb-plan-all', 'data-act': 'plan-findings' });
  list.draw = () => {
    const kept = keptOf(found, list.query);
    planAll.hidden = kept.length === 0;
    planAll.textContent = list.query ? `Plan the fix of these ${kept.length}` : `Plan the fix of all ${kept.length}`;
    planAll.href = `#plan?${new URLSearchParams(batchSeedOf(kept, scope))}`;
    planAll.title = 'Open a new feature with these findings written as the idea. Nothing is created until you send it.';
    const groups = groupsOf(found, list.query);
    body.replaceChildren(
      ...(groups.length > 0
        ? groups.map((_, at) => findingGroup(groups, at))
        : [h('p', {}, found.length > 0 ? 'No finding matches.' : 'Nothing to look at here.')]),
    );
  };
  filter.addEventListener('input', () => {
    list.query = filter.value;
    list.draw();
  });
  list.draw();
  return [
    h(
      'div',
      { class: 'cb-list-head' },
      h('h2', {}, 'To look at', h('span', { class: 'chip cb-count' }, found.length)),
      h('span', { class: 'cb-scope' }, place ? (place.area ?? place.part) : 'Whole repo'),
    ),
    found.length > 0 ? h('label', { class: 'field cb-find', 'data-size': 'small' }, filter) : null,
    found.length > 0 ? h('p', { class: 'cb-plan' }, planAll) : null,
    body,
  ];
}

function layerButton(label, layer) {
  const el = h('button', { type: 'button', 'aria-pressed': 'false' }, label);
  el.addEventListener('click', () => {
    pressNow(el);
    const route = parseHash(location.hash);
    location.hash = hashOf(placeOf(route.arg), { ...route.query, layer });
  });
  return el;
}

function layerSwitch() {
  const all = layerButton('Everything', null);
  const only = layerButton('Interfaces only', 'interfaces');
  const el = h('div', { class: 'seg', role: 'group', 'aria-label': 'Layer' }, all, only);
  const show = (layer) => {
    all.setAttribute('aria-pressed', String(!layer));
    only.setAttribute('aria-pressed', String(layer));
  };
  return { el, show };
}

function stage(base, laid, changed, draft = null) {
  let snapshot = base;
  let world = laid;
  let work = [];
  let items = [];
  let place = null;
  let drawnFor = null;
  let frame = 0;
  let stories = false;
  let quality = false;
  let lens = null;
  let story = null;
  let hover = null;
  let pointed = null;
  let layer = false;
  let lang = null;
  const canvas = h('canvas', { class: 'cb-canvas' });
  const narrow = matchMedia(NARROW);
  const hideFromAssistive = () => {
    if (narrow.matches) {
      canvas.setAttribute('aria-hidden', 'true');
    } else {
      canvas.removeAttribute('aria-hidden');
    }
  };
  hideFromAssistive();
  narrow.addEventListener('change', hideFromAssistive);
  const label = h('output', { class: 'cb-scale', 'aria-label': 'Scale' });
  const bar = h('section', { class: 'cb-bar', 'aria-label': 'In focus' });
  const findings = h('aside', { class: 'cb-findings', 'aria-label': 'Findings' });
  const layers = layerSwitch();
  const mapKey = legendPanel();
  const side = panelSlot(snapshot);
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight, bottom: CONTROLS_ROOM });
  const sized = () => canvas.clientWidth > 0 && canvas.clientHeight > 0;
  const apply = () => {
    const { scale } = view.camera;
    canvas.dataset.level = levelOf(scale);
    label.textContent = `${Math.round(scale * 100)}%`;
    paintWorld(canvas, items, view.camera);
  };
  const move = (camera, fitted = false) => {
    cancelAnimationFrame(frame);
    Object.assign(view, { camera, fitted });
    apply();
  };
  const shownWorld = () => lensWorld(world, lens);
  const redraw = () => {
    const focus = { place, layer, stories, story, hover, quality, work, trace: pointed, lang, draft: draft?.changes };
    items = drawWorld(shownWorld(), snapshot, focus);
  };
  const pointTo = (id) => {
    if (id !== hover) {
      hover = id;
      redraw();
      if (view.camera) {
        apply();
      }
    }
  };
  const partAt = (at) => {
    const { x, y, scale } = view.camera;
    const [px, py] = [(at.x - x) / scale, (at.y - y) / scale];
    const holds = ({ rect: r, tags = [] }) =>
      [r, ...tags.map((tag) => tag.rect)].some(
        (one) => px >= one.x && px <= one.x + one.width && py >= one.y && py <= one.y + one.height,
      );
    return [...world.parts, ...(world.outside ?? []), ...(world.data ?? [])].find(holds)?.name ?? null;
  };
  const boxAt = (at) => {
    const name = partAt(at);
    if ((world.outside ?? []).some((one) => one.name === name)) {
      return { out: name };
    }
    return (world.data ?? []).some((one) => one.name === name) ? { data: name } : null;
  };
  const traceTo = (name) => {
    if (name !== pointed) {
      pointed = name;
      redraw();
      if (view.camera) {
        apply();
      }
    }
  };
  list.point = traceTo;
  const panel = storyPanel(snapshot, { hover: pointTo, pick: trace, draft: draft?.name === 'stories' ? draft : null });
  const below = h('div', { class: 'cb-draft-below' });
  const mapDraft = () => (draft?.name === 'map' && !narrow.matches ? [draft.box] : []);
  const storyAt = (at) => {
    const { x, y, scale } = view.camera;
    const [px, py] = [(at.x - x) / scale, (at.y - y) / scale];
    const tag = world.stories.find(
      ({ rect: r }) => px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height,
    );
    return tag?.id ?? null;
  };
  const target = () => {
    view.size = `${canvas.clientWidth}x${canvas.clientHeight}`;
    if (place || !story) {
      return focusCamera(world, place, size());
    }
    const top = panel.bar.offsetHeight;
    const camera = pathCamera(world, story, {
      width: Math.max(1, canvas.clientWidth - panel.list.offsetWidth),
      height: Math.max(1, canvas.clientHeight - top),
    });
    return { ...camera, y: camera.y + top };
  };
  const glide = (to) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(to, true);
      return;
    }
    cancelAnimationFrame(frame);
    const from = view.camera;
    const began = performance.now();
    view.fitted = true;
    const step = (now) => {
      if (!canvas.isConnected) {
        return;
      }
      const t = Math.max(0, (now - began) / GLIDE_MS);
      view.camera = glideCamera(from, to, size(), t);
      apply();
      if (t < 1) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
  };
  const fitAll = () => move(fitCamera(world, size()), place === null && story === null);
  const zoom = (factor, point) => {
    const { width, height } = size();
    move(zoomAt(view.camera, point ?? { x: width / 2, y: height / 2 }, factor));
  };
  const click = (point) => {
    if (!view.camera) {
      return;
    }
    const tagged = storyAt(point);
    if (tagged) {
      trace(tagged);
      return;
    }
    const route = parseHash(location.hash);
    const opened = boxAt(point);
    if (opened) {
      location.hash = hashOf(place, { ...route.query, ...NO_PANEL, ...opened });
      return;
    }
    const { x, y, scale } = view.camera;
    const hit = hitAt(shownWorld(), { x: (point.x - x) / scale, y: (point.y - y) / scale });
    if (hit?.file) {
      location.hash = hashOf(place, { ...route.query, ...NO_PANEL, file: hit.file });
    } else if (hit) {
      location.hash = hashOf(hit.place, { ...route.query, ...NO_PANEL });
    }
  };
  const shown = () => {
    if (!sized()) {
      return;
    }
    const resized = view.size !== `${canvas.clientWidth}x${canvas.clientHeight}`;
    if (view.camera === null || (view.fitted && resized)) {
      move(target(), true);
    } else {
      apply();
    }
  };
  const sync = () => {
    const route = parseHash(location.hash);
    if (route.view !== 'codebase') {
      return;
    }
    place = knownPlace(world, placeOf(route.arg));
    layer = route.query.layer === 'interfaces';
    stories = inStories(route.query);
    quality = lensOf(route.query) === 'quality';
    lens = stories ? null : lensOf(route.query);
    story = world.storyPaths[route.query.story] ? route.query.story : null;
    lang = langOf(route.query);
    let key = place ? `${place.part}\n${place.area ?? ''}` : '';
    if (!place && story) {
      key = `story\n${story}`;
    }
    const moved = key !== view.place;
    view.place = key;
    panel.show(stories, story, !narrow.matches);
    bar.hidden = stories && place === null;
    const running = runShown() && !narrow.matches;
    findings.hidden = stories && !running;
    const shows = `${key}
${running}
${layer}
${stories}
${lens}
${story}
${lang}`;
    if (drawnFor !== shows) {
      drawnFor = shows;
      hover = null;
      redraw();
      bar.replaceChildren(...(bar.hidden ? [] : barItems(snapshot, place, lens)));
      findings.replaceChildren(
        ...(running ? [runBox()] : []),
        ...(stories ? [] : [...mapDraft(), ...listItems(snapshot, place, lens)]),
      );
      layers.show(layer);
      mapKey.show(stories ? 'stories' : lens);
    }
    below.replaceChildren(
      ...(runShown() && narrow.matches ? [runBox()] : []),
      ...(draft && narrow.matches ? [draft.box] : []),
    );
    side.show(panelTarget(route.query, place));
    seeArchitecture(snapshot, place, route.query);
    if (!sized()) {
      return;
    }
    if (view.camera !== null && moved) {
      glide(target());
    } else {
      shown();
    }
  };
  const row = workRow();
  const working = (next) => {
    if (JSON.stringify(next) === JSON.stringify(work)) {
      return;
    }
    work = next;
    const tickets = work.filter((one) => !one.tag);
    snapshot = withWork(base, tickets);
    world = repinned(world, snapshot, layoutPins);
    drawnFor = null;
    row.show(tickets);
    changed(snapshot);
  };
  narrow.addEventListener('change', () => {
    drawnFor = null;
    if (canvas.isConnected) {
      sync();
    }
  });
  canvas.addEventListener('fit', fitAll);
  canvas.addEventListener('pointermove', (e) => {
    const { left, top } = canvas.getBoundingClientRect();
    const at = { x: e.clientX - left, y: e.clientY - top };
    if (view.camera && !('drag' in canvas.dataset)) {
      pointTo(storyAt(at));
      traceTo(partAt(at));
    }
    canvas.title = view.camera ? tipAt(items, view.camera, at) : '';
  });
  canvas.addEventListener('pointerleave', () => {
    pointTo(null);
    traceTo(null);
  });
  repaint = () => {
    if (canvas.isConnected && view.camera) {
      apply();
    }
  };
  listen(canvas, { move, zoom, click });
  new ResizeObserver(shown).observe(canvas);
  const controls = h(
    'div',
    { class: 'cb-controls' },
    button('−', 'Zoom out', () => zoom(1 / STEP)),
    label,
    button('+', 'Zoom in', () => zoom(STEP)),
    button('Fit', 'Fit', fitAll),
    layers.el,
    mapKey.toggle,
  );
  const map = h('div', { class: 'cb-stage' }, canvas, panel.bar, panel.list, mapKey.el, controls, side.el);
  return { bar, el: h('div', { class: 'cb-body' }, map, findings), below, row: row.el, sync, working };
}

const routeOf = (href) => (href.startsWith('?') ? `#codebase${href}` : href);

function outlineList(nodes) {
  return h(
    'ul',
    {},
    ...nodes.map((node) =>
      h(
        'li',
        {},
        node.href ? h('a', { href: routeOf(node.href) }, node.label) : h('span', {}, node.label),
        node.children.length > 0 ? outlineList(node.children) : null,
      ),
    ),
  );
}

function outline(snapshot) {
  const quality = lensOf(parseHash(location.hash).query) === 'quality';
  const tree = outlineOf(snapshot, quality ? snapshot.lenses?.quality : snapshot.lenses);
  return h(
    'nav',
    { class: 'cb-outline', 'aria-label': 'Codebase outline' },
    ...tree.children.map((group) => h('section', {}, h('h2', {}, group.label), outlineList(group.children))),
  );
}

export function render(el, model, nav) {
  if (model) {
    readFor(model, () => nav.redraw());
  }
  onDraft(() => nav.redraw());
  watchRuns({ redraw: () => nav.redraw(), join: joinRun, hasDraft });
  const draft = read.snapshot ? draftShown() : null;
  const shown = draft?.snapshot ?? read.snapshot;
  const shows = read.error ?? shown;
  const root = el.querySelector(':scope > .codebase');
  if (root && drawn.get(root) === shows) {
    root.querySelector('.cb-head').replaceWith(header(model, nav));
    syncs.get(root)?.(model);
    return;
  }
  const next = h('div', { class: 'codebase' }, header(model, nav));
  drawn.set(next, shows);
  let canvas = null;
  if (read.world) {
    if (draft && !draftWorlds.has(draft.snapshot)) {
      draftWorlds.set(draft.snapshot, worldFor(draft.snapshot, LAYING));
    }
    const world = draft ? draftWorlds.get(draft.snapshot) : read.world;
    const made = stage(
      shown,
      world,
      (snapshot) => {
        next.querySelector(':scope > .cb-outline').replaceWith(outline(snapshot));
      },
      draft,
    );
    const sync = (latest) => {
      if (latest) {
        made.working([...workOf(latest), ...readingWork()]);
      }
      made.sync();
    };
    canvas = { sync };
    syncs.set(next, sync);
    next.append(mapPanel(read.snapshot), made.bar, made.el, made.below, made.row, outline(shown));
  }
  if (read.error || !read.world) {
    next.append(
      read.error
        ? h(
            'p',
            { class: 'banner cb-note', 'data-tone': 'red', role: 'alert' },
            `The codebase was not read: ${read.error}`,
          )
        : h('p', { class: 'empty cb-note' }, 'Reading the codebase…'),
    );
  }
  el.replaceChildren(next);
  canvas?.sync(model);
}
