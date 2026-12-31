import {
  fitCamera,
  focusCamera,
  glideCamera,
  levelOf,
  marksCamera,
  rectCamera,
  tierCamera,
  zoomAt,
} from './codebase-camera.mjs';
import { badgeSpots } from './codebase-badges.mjs';
import { drawWorld, hasLinks } from './codebase-draw.mjs';
import { boxesOf, hashOf, hitAt, knownPlace, placeOf, placeRect } from './codebase-focus.mjs';
import { filesOf, languageShares } from './codebase-language.mjs';
import {
  GROUP_ROWS,
  ACCEPTED,
  acceptedGroup,
  acceptedLine,
  filesOf as findingFiles,
  groupsOf,
  isHint,
  isHintOpen,
  isOpen,
  keptOf,
  keyOf,
  seedOf,
  showsItself,
  titleOf,
  traceOf,
} from './codebase-findings.mjs';
import { PIN_SCALE, layoutPins, layoutWorld } from './codebase-layout.mjs';
import { changeItems, changeLook, changedWorld, changesFor, changesOn } from './codebase-changes.mjs';
import { isTests, productWorld } from './codebase-calm.mjs';
import { placeItems, wholeItems } from './codebase-box.mjs';
import { NO_PANEL, goWith, lookOf, makeHead, plural, tierSeg } from './codebase-head.mjs';
import { draftShown, hasDraft, joinRun, mapButton, mapPanel, onDraft, seeChatDraft } from './codebase-map.mjs';
import {
  agreedMarks,
  impactBounds,
  impactSpots,
  pickBounds,
  rectsOf,
  spotAt,
  touchedParts,
  withPlaces,
} from './codebase-impact.mjs';
import { liveRun, readingWork, runBox, runShown, watchRuns } from './codebase-runs.mjs';
import {
  filesIn,
  acceptedOf,
  findingsOf,
  lensWorld,
  pathCamera,
  qualityHead,
  repinned,
  withWork,
  worldFor,
} from './codebase-lens.mjs';
import { outlineOf } from './codebase-outline.mjs';
import {
  AGAIN_MS,
  TRUST_MS,
  askedOf,
  behindNote,
  drawNote,
  isApart,
  isBehind,
  isDue,
  nextWait,
} from './codebase-fresh.mjs';
import { drawPanel, panelOf } from './codebase-panel.mjs';
import { paintWorld, tipAt } from './codebase-paint.mjs';
import { agreedNow, branchSeen, firstLens, routeNow } from './codebase-seat.mjs';
import { storyItems } from './codebase-stories.mjs';
import { onAudits } from '../../shell/audits.mjs';
import { threatStage } from './codebase-threat-stage.mjs';
import { codeLine, isDrawn, threatModelOf } from './codebase-threats.mjs';
import { workOf, workRow } from './codebase-work.mjs';
import { contractBox, countOf } from '../contract/contract-box.mjs';
import { pinch } from '../../shell/pinch.mjs';
import { closeMenus, iconButton } from '../../shell/canvas-kit.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { designButton } from './codebase-design-ask.mjs';
import { planAll } from './codebase-plan-all.mjs';
import { seedIdea } from './health-quality.mjs';
import { parseHash } from '../../shell/router.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { openFileItems } from './codebase-open.mjs';
import { fileMarks, onFileMarks, openFile, tellMapFacts } from '../../shell/editor-seat.mjs';
import { petRect } from '../../shell/pet-ask.mjs';
import { onSpot } from '../../shell/arrival.mjs';
import { PHONE } from '../../shell/device.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { architectureContext } from './codebase-context.mjs';
import { branchQuery } from '../../shell/branch-menu.mjs';

const STEP = 1.25;
const WHEEL = 0.0015;
const GLIDE_MS = 500;
const CONTROLS_ROOM = 60;
const EDGE = 16;
const LEAST_ROOM = 240;
const SLIP = 4;

const read = {
  snapshot: null,
  world: null,
  asked: null,
  measured: null,
  pending: false,
  error: null,
  behind: false,
  wait: AGAIN_MS,
  again: 0,
  timer: null,
  trusted: null,
  until: 0,
};
const coverage = { pending: false, error: null };
const view = { camera: null, fitted: true, size: '', place: '', frame: '', tier: 'front' };
const syncs = new WeakMap();
const drawn = new WeakMap();
const page = { root: null, seat: '', first: null };
const draftWorlds = new WeakMap();
const folds = { part: 'look' };
const runsSeen = { open: false, shut: null };
let repaint = () => {};
let redrawAll = () => {};

if (globalThis.document) {
  const themed = () => repaint();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themed);
  new MutationObserver(themed).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

globalThis.addEventListener?.('hashchange', () => {
  if (routeNow().view !== 'codebase') {
    view.camera = null;
    read.error = null;
  }
});

const LAYING = { layout: layoutWorld, pins: layoutPins };

async function fetchCodebase(viewed, atOnce) {
  const query = branchQuery(viewed);
  const response = await fetch(`/codebase${query}${atOnce ? `${query ? '&' : '?'}now=1` : ''}`);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body.error);
  }
  Object.assign(read, { snapshot: body, world: worldFor(body, LAYING), error: null });
  return body;
}

async function load(viewed, asked, redraw) {
  const wait = asked === read.asked ? nextWait(read.wait) : AGAIN_MS;
  Object.assign(read, { asked, pending: true });
  try {
    const { updating } = await fetchCodebase(viewed, read.snapshot === null);
    if (updating) {
      redraw();
      await fetchCodebase(viewed, false);
    }
    Object.assign(read, { trusted: asked, until: Date.now() + TRUST_MS });
  } catch (error) {
    read.error = failureOf(error);
  }
  Object.assign(read, { pending: false, wait, again: Date.now() + wait });
  redraw();
}

function lookAgain(redraw, at) {
  clearTimeout(read.timer);
  read.timer = setTimeout(
    () => {
      if (page.root?.isConnected) {
        redraw();
      }
    },
    Math.max(0, at - Date.now()),
  );
}

function readFor(model, redraw) {
  const head = model.webui?.head;
  const viewed = branchSeen(head);
  const sha = viewed.checkedOut ? (head?.work ?? viewed.sha) : viewed.sha;
  const asked = askedOf(viewed.query, sha);
  const now = Date.now();
  const { snapshot } = read;
  read.behind = isBehind({ snapshot, asked, sha, read, now });
  const behind = read.behind || (read.snapshot === null && read.error !== null && sha !== null);
  const due = isDue({ behind, asked, read, now });
  const none = read.snapshot === null && read.error === null;
  const at = model.quality?.at(-1)?.coverageAt ?? null;
  const measured = at !== null && at !== read.measured;
  if (!read.pending && !due && (behind || isApart(snapshot, asked, sha))) {
    lookAgain(redraw, behind ? read.again : read.until);
  }
  if (!read.pending && (none || due || measured)) {
    read.measured = at;
    if (read.snapshot && (read.snapshot.branch ?? null) !== viewed.query) {
      Object.assign(read, { snapshot: null, world: null });
      view.camera = null;
    }
    void load(viewed, asked, redraw);
  }
}

function worldPoint(at) {
  const { x, y, scale } = view.camera;
  return { x: (at.x - x) / scale, y: (at.y - y) / scale };
}

const insideOf = (r, p) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

const SEVERITY_TONES = { warning: 'amber', error: 'red', info: 'blue' };

const inStories = (query) => query.lens === 'stories' || Boolean(query.story);

const trace = (id) => goWith({ ...NO_PANEL, lens: 'stories', story: id }, null);

function lensOf(query) {
  if (inStories(query)) {
    return 'stories';
  }
  if (query.lens === 'contract' && agreedNow()) {
    return 'contract';
  }
  return ['quality', 'security', 'changes'].includes(query.lens) ? query.lens : 'structure';
}

const problemsOnly = (world, place) =>
  place
    ? world
    : { ...world, pins: world.pins.filter((pin) => (pin.findings ?? [pin.finding]).some((one) => !isHint(one))) };

const languages = () => (read.world ? languageShares(filesOf(read.world)) : []);

const langOf = (query) => (languages().some((one) => one.id === query.lang) ? query.lang : null);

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
    h('span', { class: 'cb-graded' }, words.filter(Boolean).join(' · ')),
    ...coverageItems(records.at(-1), redraw),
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
  const fingers = pinch(canvas, {
    zoom,
    move: (dx, dy) => {
      if (view.camera) {
        const { x, y, scale } = view.camera;
        move({ x: x + dx, y: y + dy, scale });
      }
    },
    start: () => {
      from = null;
      press = null;
    },
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && !fingers.active()) {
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

function closePanel() {
  const route = routeNow();
  location.hash = hashOf(placeOf(route.arg), { ...route.query, ...NO_PANEL });
}

const PULSE_MS = 4000;

const showFacts = (file) => goWith({ ...NO_PANEL, file });

function panelSlot(snapshot, code) {
  const el = h('div', {});
  let shownFor = '';
  const show = (target) => {
    const key = JSON.stringify(target);
    if (key !== shownFor) {
      shownFor = key;
      const panel = target && panelOf(snapshot, target);
      el.replaceChildren(...(panel ? [drawPanel(panel, closePanel, code)] : []));
    }
  };
  return { el, show };
}

function seeArchitecture(snapshot, place, query) {
  const files = filesIn(snapshot, place).map((file) => file.path);
  petSees('codebase', architectureContext({ place, files, query }));
}

function panelTarget(query) {
  if (query.file) {
    return { file: query.file };
  }
  if (query.out) {
    return { outside: query.out };
  }
  return query.data ? { data: query.data } : null;
}

const list = {
  query: '',
  picked: new Map(),
  more: new Set(),
  row: null,
  hold: () => {},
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
  const said = acceptedLine(finding);
  const copy = h('button', { type: 'button' }, 'Copy the fix for an agent');
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(seedIdea(seed)).then(() => {
      copy.textContent = 'Copied';
    });
  });
  return h(
    'div',
    { class: 'cb-finding-detail' },
    said ? h('p', { class: 'cb-accepted' }, said) : null,
    h('p', { class: 'cb-finding-text', title: finding.text }, finding.text),
    detailList(finding.kind === 'design' ? 'Kind' : 'Names', finding.names ?? []),
    finding.spots
      ? detailList('Places', finding.spots, fileLine)
      : detailList('Files', findingFiles(finding), fileLine),
    finding.accepted
      ? null
      : h(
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
        'data-fill': finding.accepted ? null : 'solid',
        'data-tone': finding.accepted ? null : (SEVERITY_TONES[finding.severity] ?? 'amber'),
      },
      finding.accepted ? '✓' : (finding.n ?? '–'),
    ),
    h('span', { class: 'cb-finding-title' }, titleOf(finding)),
    finding.measure ? h('span', { class: 'cb-finding-measure' }, finding.measure) : null,
  );
  row.addEventListener('click', () => {
    list.row = open ? null : keyOf(finding);
    list.draw();
    list.hold(!open && showsItself(finding) ? finding : null);
    if (!open && finding.at && !showsItself(finding)) {
      location.hash = hashOf(finding.at, { ...routeNow().query, ...NO_PANEL });
    }
  });
  row.addEventListener('pointerenter', () => list.point(finding));
  row.addEventListener('pointerleave', () => list.point(null));
  return h(
    'li',
    {},
    row,
    open ? findingDetail(finding) : h('p', { class: 'cb-finding-text', hidden: true }, finding.text),
    mapButton(finding, list.stories),
  );
}

function hintsHead(rows) {
  return h(
    'header',
    { class: 'cb-hints' },
    h('h3', {}, 'Hints ', h('span', { class: 'chip cb-count' }, rows)),
    h('p', { class: 'cb-group-why' }, 'No faults: good to know when you change these files.'),
  );
}

function findingGroup(groups, at, hint = false) {
  const group = groups[at];
  const open =
    group.kind === ACCEPTED
      ? (list.picked.get(ACCEPTED) ?? false)
      : (hint ? isHintOpen : isOpen)(groups, at, list.picked);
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
  const found = findingsOf(snapshot, lens, place);
  const left = acceptedOf(snapshot, lens, place);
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
  const plan = planAll(snapshot, { place, lens, found, scope });
  list.draw = () => {
    const all = keptOf(found, list.query);
    const problems = all.filter((one) => !isHint(one));
    plan.draw(list.query);
    const groups = groupsOf(problems);
    const hints = groupsOf(all.filter(isHint));
    const accepted = [acceptedGroup(left, list.query)].filter((group) => group.rows.length > 0);
    body.replaceChildren(
      ...(all.length > 0 ? [] : [h('p', {}, found.length > 0 ? 'No finding matches.' : 'Nothing to look at here.')]),
      ...groups.map((_, at) => findingGroup(groups, at)),
      ...(hints.length > 0 ? [hintsHead(all.length - problems.length)] : []),
      ...hints.map((_, at) => findingGroup(hints, at, true)),
      ...accepted.map((_, at) => findingGroup(accepted, at)),
    );
  };
  filter.addEventListener('input', () => {
    list.query = filter.value;
    list.draw();
  });
  list.draw();
  return h(
    'div',
    { class: 'cb-findings', role: 'group', 'aria-label': 'Findings' },
    found.length > 0 ? h('label', { class: 'field cb-find', 'data-size': 'small' }, filter) : null,
    body,
    found.length > 0 ? plan.el : null,
    lens === 'structure' && (snapshot.branch ?? null) === null
      ? h('p', { class: 'cb-plan' }, designButton(place))
      : null,
  );
}

function refill(box, items) {
  const { scrollTop } = box;
  const { keep } = box.contains(document.activeElement) ? document.activeElement.dataset : {};
  box.replaceChildren(...items);
  box.scrollTop = scrollTop;
  if (keep) {
    box.querySelector(`[data-keep="${keep}"]`)?.focus({ preventScroll: true });
  }
}

function confirmed(threatModel) {
  read.snapshot = { ...read.snapshot, threatModel };
  redrawAll();
}

onAudits((news) => {
  if (read.snapshot && read.snapshot.branch === null) {
    read.snapshot = { ...read.snapshot, ...news };
    redrawAll();
  }
});

function agreedOn() {
  const extras = agreedNow();
  const marks = agreedMarks(extras.impact, extras.items);
  return { extras, marks, says: JSON.stringify(marks) };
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
  let lens = 'structure';
  let story = null;
  let seen = laid;
  let query = {};
  let hover = null;
  let pointed = null;
  let held = null;
  let layer = false;
  let lang = null;
  let agreed = null;
  let spots = new Map();
  let contract = null;
  let pulsed = null;
  const own = { at: null };
  const canvas = h('canvas', { class: 'cb-canvas' });
  const narrow = matchMedia(PHONE);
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
  const box = h('aside', { class: 'cb-box kit-float', 'aria-label': 'In focus', hidden: true });
  const runs = h(
    'aside',
    { class: 'cb-agent kit-float', 'aria-label': 'What the agent does', hidden: true },
    iconButton('close', 'Close', () => {
      Object.assign(runsSeen, { open: false, shut: liveRun() });
      sync();
    }),
  );
  runs.firstChild.classList.add('kit-bare');
  const head = makeHead();
  const elsewhere = () => snapshot.branch ?? null;
  const side = panelSlot(snapshot, (file) => openCode(file));
  const size = () => ({ width: canvas.clientWidth, height: canvas.clientHeight, bottom: CONTROLS_ROOM });
  const sized = () => canvas.clientWidth > 0 && canvas.clientHeight > 0;
  const apply = () => {
    const { scale } = view.camera;
    canvas.dataset.level = levelOf(scale);
    label.textContent = `${Math.round(scale * 100)}%`;
    paintWorld(canvas, items, view.camera);
    threats.place();
  };
  const move = (camera, fitted = false) => {
    cancelAnimationFrame(frame);
    Object.assign(view, { camera, fitted });
    apply();
  };
  let changes = null;
  let marked = null;
  const inContract = () => agreed !== null && place === null;
  const heldNow = () => agreed.extras.held ?? own;
  const heldRects = () =>
    rectsOf(
      spots,
      agreed.extras.items?.find(({ key }) => key === heldNow().at),
    );
  const holdsTests = (whole) => {
    const names = agreed ? touchedParts(whole, agreed.marks) : new Set();
    return whole.parts.some((part) => names.has(part.name) && isTests(part));
  };
  const threatDraft = draft?.name === 'threats' ? draft : null;
  const inThreats = () => lens === 'security' && place === null && (draft === null || threatDraft !== null);
  const worldOf = () => {
    const laidOut = lensWorld(world, lens);
    marked = changes?.data ? changesOn(world, { ...changes.data, fresh: changes.fresh ?? [] }) : null;
    const whole = marked ? changedWorld(laidOut, marked) : problemsOnly(laidOut, place);
    const focus = world.parts.find((part) => part.name === place?.part);
    const all = query.dev === 'on' || (draft && !threatDraft) || isTests(focus) || holdsTests(whole);
    const shownWorld = all ? { ...whole, fold: null } : productWorld(whole);
    return inThreats() ? threats.worldOf(shownWorld) : shownWorld;
  };
  const redraw = () => {
    seen = worldOf();
    const focus = {
      place,
      layer,
      stories,
      story,
      hover,
      work,
      trace: pointed ?? (place ? null : held),
      lang,
      draft: draft?.changes,
      impact: agreed?.marks ?? null,
    };
    const calm = query.wires !== 'all' && !layer;
    const numbered = place !== null || query.look === 'on';
    const looks = { quality: lens === 'quality', calm, numbered, logos: lang !== null, changes: marked };
    items = drawWorld(seen, snapshot, { ...focus, ...looks });
    items.push(...openFileItems(seen, fileMarks(), pulsed));
    if (inContract()) {
      spots = impactSpots(seen, agreed.marks);
      items.push(...heldRects().map((rect) => ({ kind: 'rect', cls: 'cb-pick', rect, radius: 1 })));
    }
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
    const p = worldPoint(at);
    const holds = ({ rect: r, tags = [] }) => [r, ...tags.map((tag) => tag.rect)].some((one) => insideOf(one, p));
    return [...seen.parts, ...(seen.outside ?? []), ...(seen.data ?? [])].find(holds)?.name ?? null;
  };
  const badgeAt = (at) => {
    const p = worldPoint(at);
    for (const part of seen.parts) {
      const badge = badgeSpots(part, view.camera.scale).find((one) => insideOf(one.rect, p));
      if (badge) {
        return { part, badge };
      }
    }
    return null;
  };
  const tracedAt = (at) => {
    const found = badgeAt(at);
    if (found?.badge.id === 'ban') {
      return { part: found.part.name, kind: 'forbidden', ...(marked ? { pairs: marked.pairs } : {}) };
    }
    const p = worldPoint(at);
    const part = seen.parts.find((one) => insideOf(one.body, p));
    if (!part) {
      const name = partAt(at);
      return name ? { part: name } : null;
    }
    const file = part.areas.flatMap((area) => area.files).find((one) => insideOf(one.rect, p));
    return file && hasLinks(seen, file.path) ? { file: file.path } : null;
  };
  const boxAt = (at) => {
    const name = partAt(at);
    if ((world.outside ?? []).some((one) => one.name === name)) {
      return { out: name };
    }
    return (world.data ?? []).some((one) => one.name === name) ? { data: name } : null;
  };
  const traceTo = (next) => {
    if (JSON.stringify(next) !== JSON.stringify(pointed)) {
      pointed = next;
      redraw();
      if (view.camera) {
        apply();
      }
    }
  };
  const holdTo = (next) => {
    held = next;
    redraw();
    if (view.camera) {
      apply();
    }
  };
  list.point = (finding) => traceTo(traceOf(finding));
  list.hold = (finding) => holdTo(traceOf(finding));
  const below = h('div', { class: 'cb-draft-below' });
  const storyAt = (at) => {
    if (inThreats() || (!stories && levelOf(view.camera.scale) === 1)) {
      return null;
    }
    const p = worldPoint(at);
    return world.stories.find((one) => insideOf(one.rect, p))?.id ?? null;
  };
  onSpot((wanted) => {
    if (wanted.view !== 'codebase' || routeNow().view !== 'codebase' || !canvas.isConnected || !view.camera || !place) {
      return null;
    }
    const files = boxesOf(world, place.part).flatMap((part) => part.areas.flatMap((area) => area.files));
    const rect = files.find((one) => one.path === wanted.file)?.rect ?? placeRect(world, place);
    const { left, top } = canvas.getBoundingClientRect();
    const { x, y, scale } = view.camera;
    return {
      x: left + rect.x * scale + x,
      y: top + rect.y * scale + y,
      width: rect.width * scale,
      height: rect.height * scale,
    };
  });
  const roomNow = () => {
    const { width, height, bottom } = size();
    const shownBox = contract?.el ?? box;
    const over = !narrow.matches && shownBox.getBoundingClientRect().top < canvas.getBoundingClientRect().bottom;
    const left = shownBox.hidden || !over ? 0 : shownBox.offsetWidth + EDGE;
    return { left, right: width - chatCover(width - left), bottom: height - bottom };
  };
  const framed = (make) => {
    const inset = threats.insets();
    const { left, right, bottom } = roomNow();
    const from = left + inset.left;
    const { height } = size();
    const camera = make({
      width: Math.max(1, right - inset.right - from),
      height,
      bottom: height - bottom + inset.bottom,
    });
    return { ...camera, x: camera.x + from };
  };
  const chatCover = (room) => {
    const chat = narrow.matches ? null : petRect();
    const mine = canvas.getBoundingClientRect();
    const over = chat ? mine.right - chat.left + EDGE : 0;
    return over > 0 && room - over >= LEAST_ROOM ? over : 0;
  };
  const target = () => {
    view.size = `${canvas.clientWidth}x${canvas.clientHeight}`;
    if (inContract()) {
      const rects = heldRects();
      const bounds = rects.length > 0 ? pickBounds(rects) : impactBounds(seen, agreed.marks);
      return framed((room) => rectCamera(bounds, room));
    }
    if (narrow.matches && !place && !story && !(inThreats() && query.threat) && view.tier) {
      return tierCamera(seen, view.tier, size());
    }
    if (inThreats()) {
      return framed((room) => threats.camera(room));
    }
    if (draft?.changes?.parts && !place && !story) {
      return framed((room) => marksCamera(seen, draft.changes, room));
    }
    return framed((room) => (place || !story ? focusCamera(seen, place, room) : pathCamera(seen, story, room)));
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
  const columns = h('div', { class: 'cb-columns' });
  const drawColumns = () => {
    const pick = (tier) => {
      view.tier = tier;
      drawColumns();
      glide(target());
    };
    columns.hidden = place !== null || story !== null || inContract();
    columns.replaceChildren(...[tierSeg(world, view.tier, pick)].filter(Boolean));
  };
  const fitAll = () => {
    view.tier = null;
    drawColumns();
    move(
      framed((room) => (inThreats() ? threats.whole(room) : fitCamera(seen, room))),
      place === null && story === null && !inContract(),
    );
  };
  const zoom = (factor, point) => {
    const { width, height } = size();
    move(zoomAt(view.camera, point ?? { x: width / 2, y: height / 2 }, factor));
  };
  const click = (point) => {
    if (!view.camera) {
      return;
    }
    const agreedAt = contract ? spotAt(spots, worldPoint(point)) : null;
    if (agreedAt) {
      contract.hit(agreedAt);
      return;
    }
    const tagged = storyAt(point);
    if (tagged) {
      trace(tagged);
      return;
    }
    const route = routeNow();
    if (!stories && !inThreats() && insideOf(world.user, worldPoint(point))) {
      goWith({ ...NO_PANEL, lens: 'stories' }, null);
      return;
    }
    if (seen.fold && insideOf(seen.fold.rect, worldPoint(point))) {
      goWith({ dev: 'on' }, null);
      return;
    }
    const badge = tracedAt(point);
    if (badge?.kind) {
      holdTo(JSON.stringify(held) === JSON.stringify(badge) ? null : badge);
      return;
    }
    if (held) {
      holdTo(null);
    }
    const opened = boxAt(point);
    if (opened) {
      location.hash = hashOf(place, { ...route.query, ...NO_PANEL, ...opened });
      return;
    }
    const numbers = place !== null || query.look === 'on' ? seen.pins : [];
    const grown = Math.max(1, PIN_SCALE / view.camera.scale);
    const hit = hitAt({ ...seen, pins: numbers }, worldPoint(point), grown);
    if (hit?.file) {
      openCode(hit.file);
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
  const listFor = () => listItems(snapshot, place, lens);
  const boxItems = (records) => {
    const drafted = draft && !narrow.matches && !inThreats() ? [draft.box] : [];
    if (drafted.length > 0 && !place && !(stories && draft.name === 'stories')) {
      return drafted;
    }
    if (place) {
      const plain = ['stories', 'changes', 'contract'].includes(lens) ? 'structure' : lens;
      const { n, tone } = lookOf(snapshot, plain, place);
      const found = plain !== lens ? listItems(snapshot, place, 'structure') : listFor();
      return [...drafted, ...placeItems(folds, { snapshot, place, lens, count: { count: n, tone }, list: found })];
    }
    if (stories) {
      const stored = draft?.name === 'stories' ? draft : null;
      return [...drafted, ...storyItems(snapshot, { story, hover: pointTo, pick: trace, draft: stored, query })];
    }
    if (changes) {
      return [...drafted, ...changeItems({ snapshot, world, changes, rowOf: findingRow })];
    }
    if (inThreats()) {
      return threats.items({ list: listFor(), others: findingsOf(snapshot, 'security').length });
    }
    const quality = lens === 'quality' ? qualityLine(records, () => sync()) : null;
    return [
      ...drafted,
      ...wholeItems({ snapshot, world, lens, quality, measured: records?.length > 0, list: listFor() }),
    ];
  };
  const pickItem = (one) => {
    redraw();
    if (view.camera && sized()) {
      glide(target());
    }
    agreed.extras.onPick?.(one);
  };
  const showContract = (on) => {
    const scrolled = contract?.el.querySelector('.ct-list')?.scrollTop ?? 0;
    contract?.el.remove();
    contract = null;
    if (on) {
      const { title = 'Architecture', lead, items: given = [], top, foot } = agreed.extras;
      const listed = withPlaces(spots, given);
      const slots = { top: top?.() ?? [], foot: foot?.() ?? [] };
      contract = contractBox({ title, lead, items: listed, held: heldNow(), pick: pickItem, ...slots });
      box.before(contract.el);
      Object.assign(contract.el.querySelector('.ct-list') ?? {}, { scrollTop: scrolled });
    }
  };
  const toggle = () => {
    if (inContract() || inThreats()) {
      goWith({ look: query.look === 'off' ? null : 'off' });
    } else if (place) {
      folds.part = folds.part === 'look' ? null : 'look';
      drawnFor = null;
      sync();
    } else {
      goWith({ look: query.look === 'on' ? null : 'on' });
    }
  };
  const runsRow = () => {
    if (!runShown()) {
      return null;
    }
    const el = h('button', { type: 'button', class: 'kit-row ghost' }, icon('clock'), 'Agent runs');
    el.addEventListener('click', () => {
      runsSeen.open = true;
      sync();
    });
    return el;
  };
  const showRuns = () => {
    const live = liveRun();
    const on = runShown() && !narrow.matches && (runsSeen.open || (live !== null && live !== runsSeen.shut));
    if (on && runBox().parentNode !== runs) {
      runs.append(runBox());
    }
    runs.hidden = !on;
    below.replaceChildren(
      ...(runShown() && narrow.matches ? [runBox()] : []),
      ...(draft && narrow.matches && !inThreats() ? [draft.box] : []),
    );
  };
  const agreedLook = () => {
    if (!inContract()) {
      return null;
    }
    const { tone, words } = countOf(agreed.extras.items ?? []);
    return { n: 0, tone, none: words };
  };
  let records = null;
  const sync = (latest) => {
    records = latest ?? records;
    const route = routeNow();
    if (route.view !== 'codebase') {
      return;
    }
    ({ query } = route);
    place = knownPlace(world, placeOf(route.arg));
    layer = query.layer === 'interfaces';
    stories = inStories(query);
    lens = lensOf(query);
    changes = lens === 'changes' && !draft ? changesFor(snapshot, query.since ?? null, () => sync()) : null;
    story = world.storyPaths[query.story] ? query.story : null;
    lang = langOf(query);
    if (lens !== 'contract' || draft) {
      agreed = null;
    } else if (agreed?.extras.key === agreedNow().key) {
      agreed.extras = agreedNow();
    } else {
      agreed = agreedOn();
    }
    let key = place ? `${place.part}\n${place.area ?? ''}` : '';
    if (!place && story) {
      key = `story\n${story}`;
    }
    if (inThreats()) {
      key = `threats\n${query.threat ?? ''}\n${isDrawn(threatModelOf(snapshot))}`;
    }
    const looks = inContract() || inThreats() ? query.look !== 'off' : query.look === 'on';
    const open = place !== null || story !== null || looks || draft !== null || narrow.matches;
    const moved = key !== view.place || (view.open !== open && view.fitted);
    const went = view.hash !== location.hash;
    Object.assign(view, { place: key, open, hash: location.hash });
    if (query.panel === 'numbers' && place) {
      folds.part = 'numbers';
    }
    const keepHeld = view.shown === `${key}\n${lens}`;
    view.shown = `${key}\n${lens}`;
    const shows = JSON.stringify([
      key,
      layer,
      stories,
      lens,
      story,
      lang,
      open,
      query.wires,
      query.dev,
      query.look,
      changes?.key,
      agreed?.says,
      inThreats() && [threats.key(), query.who],
    ]);
    const says = JSON.stringify([shows, records?.at(-1)?.sha, records?.length, coverage, agreed?.extras.key]);
    if (drawnFor !== shows) {
      drawnFor = shows;
      hover = null;
      held = keepHeld ? held : null;
      redraw();
      view.says = null;
      threats.sync({ snapshot, seen, query, on: inThreats(), narrow: narrow.matches });
    }
    if (view.says !== says) {
      view.says = says;
      showContract(open && inContract());
      box.hidden = !open || inContract();
      box.classList.toggle('cb-side', stories && !place);
      box.toggleAttribute('data-whole', !place && !story);
      refill(box, box.hidden ? [] : boxItems(records));
      threats.reach(box);
    }
    const bounds = inContract() ? JSON.stringify(impactBounds(seen, agreed.marks)) : '';
    const turned = bounds !== view.frame && (view.fitted || (went && bounds !== ''));
    view.frame = bounds;
    const on = place ? folds.part === 'look' : looks;
    const whole = changes ? changeLook(changes) : null;
    const look = (changes || agreed) && place ? lookOf(snapshot, 'structure', place) : (whole ?? agreedLook());
    const now = { snapshot, world, place, lens, story, lang, query, look, open: on };
    head.show({ ...now, hover: pointTo, toggle, runs: runsRow() });
    showRuns();
    drawColumns();
    side.show(panelTarget(query));
    seeArchitecture(snapshot, place, query);
    if (!sized()) {
      return;
    }
    if (view.camera !== null && (moved || turned)) {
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
  const openCode = (file, line = codeLine(snapshot, file, query)) => {
    const known = snapshot.files.some((one) => one.path === file);
    openFile(file, {
      line,
      more: known ? { name: 'About the file', mark: 'eye', act: () => showFacts(file) } : null,
      branch: elsewhere(),
    });
  };
  const threats = threatStage({
    base: canvas,
    camera: () => view.camera,
    room: roomNow,
    open: openCode,
    again: () => {
      drawnFor = null;
      sync();
    },
    draft: threatDraft,
    changed: (threatModel) => {
      if (threatDraft) {
        confirmed(threatModel);
        return;
      }
      Object.assign(base, { threatModel });
      snapshot = { ...snapshot, threatModel };
      drawnFor = null;
      sync();
    },
  });
  const repaintMarks = () => {
    if (canvas.isConnected && view.camera) {
      redraw();
      apply();
    }
  };
  const forgetMarks = onFileMarks(() => (page.root && !drawn.has(page.root) ? forgetMarks() : repaintMarks()));
  if (!draft) {
    tellMapFacts({
      snapshot,
      about: (file) => {
        if (canvas.isConnected) {
          showFacts(file);
        } else {
          location.hash = hashOf(null, { file });
        }
      },
      show: (file) => {
        const { part, area } = base.files.find((one) => one.path === file) ?? {};
        location.hash = hashOf(part ? { part, area } : null, {});
        pulsed = file;
        repaintMarks();
        setTimeout(() => {
          pulsed = null;
          repaintMarks();
        }, PULSE_MS);
      },
    });
  }
  canvas.addEventListener('fit', fitAll);
  canvas.addEventListener('pointermove', (e) => {
    const { left, top } = canvas.getBoundingClientRect();
    const at = { x: e.clientX - left, y: e.clientY - top };
    if (view.camera && !('drag' in canvas.dataset)) {
      pointTo(storyAt(at));
      traceTo(tracedAt(at));
    }
    canvas.title = view.camera ? (badgeAt(at)?.badge.says ?? tipAt(items, view.camera, at)) : '';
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
  const tools = h(
    'div',
    { class: 'seg kit-tools', role: 'group', 'aria-label': 'Zoom' },
    iconButton('less', 'Zoom out', () => zoom(1 / STEP)),
    label,
    iconButton('more', 'Zoom in', () => zoom(STEP)),
    iconButton('fit', 'Fit', fitAll),
  );
  const map = h('div', { class: 'cb-stage' }, canvas, threats.el, columns, tools, side.el);
  const column = h('div', { class: 'cb-column' }, box);
  return {
    head: head.el,
    column,
    el: h('div', { class: 'cb-body' }, map, column, runs),
    below,
    row: row.el,
    sync,
    working,
  };
}

function routeOf(href) {
  const own = href.startsWith('?') ? `#codebase${href}` : href;
  if (!routeNow().host) {
    return own;
  }
  const { arg, query } = parseHash(own);
  return hashOf(placeOf(arg), query);
}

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
  const tree = outlineOf(snapshot);
  return h(
    'nav',
    { class: 'cb-outline', 'aria-label': 'Codebase outline' },
    ...tree.children.map((group) => h('section', {}, h('h2', {}, group.label), outlineList(group.children))),
  );
}

function takeSeat() {
  const { host } = routeNow();
  const seat = host ? `${host.view}/${host.id}` : '';
  if (page.seat !== seat) {
    Object.assign(view, { camera: null, fitted: true, place: '', frame: '', tier: 'front' });
    Object.assign(list, { query: '', row: null });
    folds.part = 'look';
  }
  if (page.seat !== seat || page.first !== firstLens()) {
    Object.assign(page, { root: null, seat, first: firstLens() });
  }
}

export function render(el, model, nav) {
  takeSeat();
  if (model) {
    readFor(model, () => nav.redraw());
  }
  redrawAll = () => nav.redraw();
  onDraft(redrawAll);
  seeChatDraft();
  watchRuns({ redraw: () => nav.redraw(), join: joinRun, hasDraft });
  const draft = read.snapshot ? draftShown() : null;
  const shown = draft?.snapshot ?? read.snapshot;
  const shows = shown ?? read.error;
  const noteOf = () => (read.world ? behindNote(read) : null);
  if (page.root && shown && drawn.get(page.root) === shows) {
    if (page.root.parentNode !== el) {
      el.replaceChildren(page.root);
    }
    syncs.get(page.root)?.(model);
    drawNote(page.root, noteOf());
    return;
  }
  const next = h('div', { class: 'codebase kit' });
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
        next.querySelector('.cb-column > .cb-outline').replaceWith(outline(snapshot));
      },
      draft,
    );
    const sync = (latest) => {
      if (latest) {
        made.working([...workOf(latest), ...readingWork()]);
      }
      made.sync(latest?.quality ?? null);
    };
    canvas = { sync };
    syncs.set(next, sync);
    made.column.append(outline(shown));
    next.append(made.head, mapPanel(read.snapshot), made.el, made.below, made.row);
  } else {
    next.append(h('header', { class: 'cb-head' }, h('h1', {}, 'Architecture')));
  }
  if (!read.world) {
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
  closeMenus(next);
  view.says = null;
  page.root = next;
  el.replaceChildren(next);
  canvas?.sync(model);
  drawNote(next, noteOf());
}
