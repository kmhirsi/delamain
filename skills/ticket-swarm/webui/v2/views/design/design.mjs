import { pinch } from '../../shell/pinch.mjs';
import { h, icon, menuOf, s } from '../../shell/dom.mjs';
import { extrasFor, seatOf } from '../../shell/seat.mjs';
import { glideCamera, zoomAt } from '../codebase/codebase-camera.mjs';
import {
  categoryOf,
  findStories,
  focusOf,
  hashOf,
  litOf,
  pathPlaces,
  spotHash,
  startOf,
  stepHash,
  variantOf,
  walkOf,
  wordsOf,
} from './design-focus.mjs';
import { BUBBLE, frameCamera, layoutMap, lineFrom, rectOf } from './design-layout.mjs';
import {
  agoOf,
  andList,
  dayOf,
  folderLabel,
  freshMode,
  hideKey,
  plural,
  redoneOf,
  short,
  staleOf,
  staleRanked,
  staleWords,
} from './design-fresh.mjs';
import { chipsOf, loadOf, loadsOf, saidOf, speedOf, timeOf, waysOf } from './design-perf.mjs';
import {
  askLine,
  askPrompt,
  askedOf,
  behindOf,
  gapLine,
  gapOf,
  redoOf,
  variantsKey,
  variantsWords,
} from './design-variants.mjs';
import { agedOf, runningOf, stripOf } from './design-strip.mjs';
import { boxHead, closeMenus, foldEl, foldOf, kitRow, segOf } from '../../shell/canvas-kit.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { petPrompt } from '../../shell/pet-ask.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { divergeLine, divergeSeed, divergeWords, divergencesOf, planHref } from './design-diverge.mjs';
import { walkFailed, walkNotes } from './design-walk.mjs';
import { captureBox, paintCapture } from './design-run.mjs';
import { switchRow } from '../feature/delegate.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { designContext } from './design-context.mjs';
import { draftBox, seeDraft } from './design-draft.mjs';
import { pictureMade } from '../plan/plan-shot.mjs';
import { STATES, contractBox } from '../contract/contract-box.mjs';
import { contractItems } from '../contract/contract-items.mjs';
import { contractOn, wayWords } from './design-contract.mjs';

const REPORT = '/journeys/index.html';
const POLL = 2000;
const GLIDE_MS = 450;
const WHEEL = 0.0015;
const MOST = 2.5;
const SLIP = 4;
const FAR = 0.5;
const ROOM = { whole: 110, path: 90, step: 200, place: 110, item: 260 };
const EDGE = 16;
const LABEL = 20;
const NARROW = 900;
const SLIM = 640;
const ALONE = 'alone';
const ZOOM_BY = 1.4;
const CATEGORY_ICONS = {
  build: 'package',
  run: 'steer',
  answer: 'question',
  read: 'clock',
  repo: 'folder',
  around: 'compass',
};
const TARGET_ICONS = { desktop: 'browser', 'web-pc': 'desktop', 'web-mobile': 'phone', mobile: 'phone' };

const view = {
  root: null,
  at: null,
  map: null,
  layout: null,
  nodes: null,
  camera: null,
  shown: null,
  fitted: true,
  head: null,
  data: null,
  variant: null,
  perf: null,
  speed: new Map(),
  ways: new Map(),
  status: null,
  redraw: null,
  marked: null,
  aged: null,
  more: false,
  running: false,
  part: 'for',
  seat: ALONE,
  shape: null,
  given: null,
  contract: null,
  on: true,
  wide: false,
};
let timer = null;
let turns = 0;
let glides = 0;
let plays = 0;
let pending = null;
const film = { reel: null, bar: null };
const HOLD = 250;
const auto = { on: false, turn: 0, pause: 800, at: null };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function status() {
  try {
    const response = await fetch('/journeys/status', { cache: 'no-store' });
    return response.ok ? await response.json() : { report: false, running: false };
  } catch {
    return { report: false, running: false };
  }
}

async function readMap(at) {
  try {
    const response = await fetch(`/journeys/map.json?at=${encodeURIComponent(at ?? '')}`, { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function readPerf() {
  try {
    const response = await fetch('/journeys/perf.json', { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function run(stories = []) {
  const response = await fetch('/journeys/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(stories.length > 0 ? { stories } : {}),
  });
  if (!response.ok && response.status !== 409) {
    throw new Error((await response.json()).error);
  }
}

const shotOf = (file) => `/journeys/${file}?at=${encodeURIComponent(view.at ?? '')}`;
const go = (hash) => {
  location.hash = hash;
};

const nameOf = (id) => view.map?.places.find((one) => one.id === id)?.name ?? titled(id);
const kindOf = (id) => view.map?.places.find((one) => one.id === id)?.kind;

function ageLine(state) {
  const mode = freshMode(state);
  const fresh = state.freshness;
  if (mode === 'running') {
    const { what, how } = runningOf(state.capture, view.map?.stories.length ?? 0);
    return h(
      'span',
      { class: 'dz-age', 'data-state': 'running' },
      h('i', { class: 'spinner', 'aria-hidden': 'true' }),
      h('span', {}, h('b', {}, what), how ? h('span', { class: 'dz-sub' }, ` ${how}`) : null),
    );
  }
  if (mode === 'none') {
    return h('span', { class: 'dz-note' }, state.at ? `Captured ${new Date(state.at).toLocaleString()}.` : '');
  }
  const at = fresh?.stamp ? [' at ', h('code', {}, short(fresh.stamp.commit))] : [];
  const [mark, title, words] = {
    unknown: ['needs', 'Age unknown', 'age unknown'],
    fresh: ['done', 'Up to date', 'up to date'],
    stale: ['needs', 'Changed since', `${plural(fresh?.commitsSince ?? 0, 'commit')} since`],
  }[mode];
  return h(
    'span',
    { class: 'dz-age', 'data-state': mode },
    stateMark(mark, title),
    h('span', {}, `Captured ${agoOf(fresh?.stamp?.at ?? state.at)}`, ...at, ` · ${words}`),
  );
}

function runBar(state, redraw) {
  const again = state.capture?.stories?.length > 0;
  const start = h(
    'button',
    { type: 'button', class: 'primary', disabled: state.running, 'data-act': 'run-journeys' },
    state.running ? (again ? 'Capturing again…' : 'Capturing the screens…') : 'Capture the screens',
  );
  const note = ageLine(state);
  start.addEventListener('click', async () => {
    start.disabled = true;
    try {
      await run();
    } catch (error) {
      note.textContent = `Could not start the capture: ${failureOf(error)}`;
    }
    redraw();
  });
  return [note, start];
}

const HIDDEN = {
  fresh: 'webui.design.fresh-hidden',
  variants: 'webui.design.variants-hidden',
  diverged: 'webui.design.diverge-hidden',
  walk: 'webui.design.walk-hidden',
  run: 'webui.design.run-hidden',
};
const hiddenAs = (name, key) => globalThis.localStorage?.getItem(HIDDEN[name]) === key;

function runFrom(el, stories, redraw) {
  el.addEventListener('click', async () => {
    el.disabled = true;
    try {
      await run(stories);
    } catch (error) {
      el.title = `Could not start the capture: ${failureOf(error)}`;
      el.disabled = false;
    }
    redraw();
  });
  return el;
}

const storyHref = (id) =>
  view.map?.stories?.some((one) => one.id === id) ? hashOf({ ...view.shown, story: id, step: 0 }, view.map) : null;

const seated = () => view.seat !== ALONE;

const draftFloat = () =>
  seated()
    ? null
    : draftBox({
        capture: run,
        hrefOf: storyHref,
        redraw: () => view.redraw?.(),
        running: () => Boolean(view.status?.running || view.status?.run?.status === 'running'),
      });

const askButton = (gaps, label) =>
  agentButton(label, askPrompt(gaps), petPrompt, { props: { 'data-act': 'ask-delamain' } });

const partOf = (kind, ...text) => h('section', { class: 'dz-part', 'data-part': kind }, ...text.flat().filter(Boolean));

const linesOf = (lines, more) => [
  ...lines.map((one) => h('p', {}, h('b', {}, `${one.name}: `), one.line)),
  more > 0 ? h('p', { class: 'dz-note' }, `and ${more} more`) : null,
];

function changedList(fresh) {
  return h(
    'ul',
    { class: 'dz-fresh-list' },
    ...staleRanked(fresh, kindOf).map((one) =>
      h(
        'li',
        {},
        h('a', { href: hashOf({ ...view.shown, story: null, place: one.id }, view.map) }, nameOf(one.id)),
        h('small', {}, `${plural(one.commits, 'commit')} · ${plural(one.files.length, 'file')}`),
      ),
    ),
  );
}

function agePart(state) {
  const mode = freshMode(state);
  const fresh = state.freshness;
  if ((mode !== 'stale' && mode !== 'unknown') || hiddenAs('fresh', hideKey(fresh))) {
    return null;
  }
  const title = h('b', {}, 'This map may be out of date.');
  if (mode === 'unknown') {
    return partOf(
      'age',
      title,
      fresh?.stamp
        ? [' It was captured at ', h('code', {}, short(fresh.stamp.commit)), ', a commit git cannot read here,']
        : ' It was captured before captures were stamped,',
      ' so the Design view cannot tell which places changed since.',
      h('p', {}, 'Capture the screens once to update every story (a few minutes).'),
    );
  }
  const words = staleWords(fresh, nameOf, kindOf);
  return partOf(
    'age',
    title,
    ` ${words.commits} landed since it was captured at `,
    h('code', {}, words.at),
    `, and ${words.count} of its places changed.`,
    h(
      'p',
      {},
      `Their shots show the app as it was on ${words.day}. Capture the screens again to update them (a few minutes).`,
    ),
    changedList(fresh),
  );
}

function variantsPart(state, redraw) {
  const words = variantsWords(state);
  if ((words.count === 0 && words.asked === 0) || hiddenAs('variants', variantsKey(state))) {
    return null;
  }
  const again = h(
    'button',
    { type: 'button', 'data-act': 'recapture-variants' },
    `Re-capture the ${plural(words.count, 'story', 'stories')}`,
  );
  return partOf(
    'variants',
    h('b', {}, words.title),
    words.count > 0
      ? [
          ' The four variants of a story should be captured together; these were not, so the map shows other paths in them.',
          ...linesOf(words.lines, words.more),
        ]
      : null,
    words.asked > 0
      ? [
          h(
            'p',
            { class: 'dz-note' },
            words.count > 0
              ? 'These need a change of the story or the app; capturing again will not fix them:'
              : 'Capturing again does not fix this: the story or the app needs a change.',
          ),
          ...linesOf(words.asks, words.askMore),
        ]
      : null,
    h(
      'div',
      { class: 'dz-acts' },
      words.count > 0 ? runFrom(again, redoOf(state), redraw) : null,
      words.asked > 0 ? askButton(askedOf(state), 'Ask Delamain to fix them') : null,
    ),
  );
}

const divergeKey = (found) => `${view.variant?.target}|${found.map((one) => one.key).join(',')}`;

const firstName = () => view.data.kinds.find((kind) => kind.target)?.name ?? 'the first screen';

const planLink = (found, kind = 'button') =>
  h(
    'a',
    {
      class: kind,
      href: planHref(divergeSeed(found, { target: targetName(), first: firstName() })),
      'data-act': 'plan-diverged',
      title: 'Open a new feature with this written as the idea. Nothing is created until you send it.',
    },
    `Plan the fix of ${plural(found.length, 'thing')}`,
  );

function divergePart(found) {
  if (found.length === 0 || hiddenAs('diverged', divergeKey(found))) {
    return null;
  }
  const words = divergeWords(found, targetName());
  return partOf(
    'diverged',
    h('b', {}, words.title),
    ' The walk could not press these on this screen. This is a difference in the app, not a capture to run again.',
    ...linesOf(words.lines, words.more),
    h('div', { class: 'dz-acts' }, planLink(found)),
  );
}

function walkSaid(found) {
  const failed = walkFailed(found);
  const notes = failed ? [] : walkNotes(found);
  if ((!failed && notes.length === 0) || hiddenAs('walk', found.at)) {
    return null;
  }
  const tone = failed ? failed.tone : ['red', 'amber', 'blue'].find((one) => notes.some((note) => note.tone === one));
  const text = failed
    ? [h('b', {}, failed.title), h('p', {}, failed.text)]
    : [
        h('b', {}, `The walk of the app found ${plural(notes.length, 'thing')} to know.`),
        ...notes.map((note) => h('p', { 'data-tone': note.tone }, h('b', {}, note.title), ` ${note.text}`)),
      ];
  return { failed: failed?.title ?? null, notes: notes.length, tone, text };
}

function walkBanner(found) {
  const said = walkSaid(found);
  return said
    ? h(
        'div',
        { class: 'banner dz-walk', role: said.failed ? 'alert' : 'status', 'data-tone': said.tone },
        h('div', { class: 'dz-text' }, ...said.text),
      )
    : null;
}

function toggleOf(label, on, act) {
  const el = h('button', { type: 'button', 'aria-expanded': String(on) }, label);
  el.addEventListener('click', act);
  return el;
}

const repaint = () => freshen(view.status, view.redraw, true);

function showRun(on) {
  view.running = on;
  repaint();
}

const keep = (name, key) => globalThis.localStorage?.setItem(HIDDEN[name], key);

function hideStrip(state, found) {
  keep('fresh', hideKey(state.freshness));
  keep('variants', variantsKey(state));
  keep('diverged', divergeKey(found));
  if (state.walk?.at) {
    keep('walk', state.walk.at);
  }
  if (state.run?.status === 'failed') {
    keep('run', state.run.startedAt);
  }
}

function runningStrip(state) {
  const { share } = runningOf(state.capture, view.map?.stories.length ?? 0);
  return h(
    'div',
    { class: 'banner dz-strip', role: 'status', 'data-tone': 'blue', 'data-state': 'running' },
    ageLine(state),
    h(
      'div',
      { class: 'dz-acts' },
      toggleOf('Details', view.running, () => showRun(!view.running)),
    ),
    h('span', { class: 'progress dz-strip-bar', style: `--used: ${(share * 100).toFixed(1)}%` }, h('i')),
  );
}

function stripAct(act, state, found, redraw) {
  if (act === 'plan') {
    return planLink(found, 'button primary');
  }
  if (act === 'ask') {
    return askButton(askedOf(state), 'Ask Delamain to fix them');
  }
  if (act !== 'capture' && act !== 'variants') {
    return null;
  }
  const redo = redoOf(state);
  const stories =
    act === 'variants'
      ? redo
      : freshMode(state) === 'stale'
        ? [...new Set([...(state.freshness.stale ?? []), ...redo])]
        : [];
  const words = act === 'variants' ? `Re-capture the ${plural(redo.length, 'story', 'stories')}` : 'Capture again';
  return runFrom(
    h('button', { type: 'button', class: 'primary', 'data-act': 'recapture' }, icon('camera'), words),
    stories,
    redraw,
  );
}

const marking = () => view.marked ?? view.aged?.ids.length > 0;

function markStale(on) {
  view.marked = on;
  if (on) {
    glideTo(cameraOn(view.aged?.ids ?? staleOf(view.status?.freshness).map((one) => one.id)));
  }
  repaint();
}

const markToggle = () => toggleOf(marking() ? 'Unmark them' : 'Show them', marking(), () => markStale(!marking()));

function agedStrip({ ids, stories, text, more }, redraw) {
  const again = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'recapture' },
    icon('camera'),
    'Capture the screens',
  );
  return h(
    'div',
    { class: 'banner dz-strip', role: 'status', 'data-tone': 'amber', 'data-state': 'aged' },
    icon('need'),
    h('div', { class: 'dz-said' }, h('b', {}, 'Out of date: '), text, h('p', {}, more)),
    h('div', { class: 'dz-acts' }, ids.length > 0 ? markToggle() : null, runFrom(again, stories, redraw)),
  );
}

function warnings(state, redraw) {
  if (state.running) {
    return [runningStrip(state)];
  }
  return [view.aged ? agedStrip(view.aged, redraw) : null, ...warningStrip(state, redraw)].filter(Boolean);
}

function warningStrip(state, redraw) {
  const found = divergencesOf(view.map);
  const age = view.aged ? null : agePart(state);
  const variants = variantsPart(state, redraw);
  const diverged = divergePart(found);
  const walked = walkSaid(state.walk);
  const words = variantsWords(state);
  const failed = state.run?.status === 'failed' && !hiddenAs('run', state.run.startedAt);
  const strip = failed
    ? { tone: 'red', title: 'The capture stopped', text: state.run.error ?? 'It did not finish.', act: 'capture' }
    : stripOf({
        mode: age ? freshMode(state) : 'fresh',
        fresh: state.freshness,
        total: placesNow().length,
        apart: variants ? words.count : 0,
        asked: variants ? words.asked : 0,
        diverged: diverged ? found.length : 0,
        target: targetName(),
        walk: walked,
      });
  if (!strip) {
    return [];
  }
  const close = button(icon('close'), 'Hide until something changes', () => {
    hideStrip(state, found);
    view.more = false;
    repaint();
  });
  close.classList.add('kit-bare');
  const details = failed
    ? toggleOf('Details', view.running, () => showRun(!view.running))
    : toggleOf('Details', view.more, () => {
        view.more = !view.more;
        repaint();
      });
  const marks = age && freshMode(state) === 'stale' && !failed ? markToggle() : null;
  const line = h(
    'div',
    { class: 'banner dz-strip', role: strip.tone === 'red' ? 'alert' : 'status', 'data-tone': strip.tone },
    icon('need'),
    h('span', { class: 'dz-said' }, h('b', {}, `${strip.title}: `), strip.text),
    h('div', { class: 'dz-acts' }, details, marks, stripAct(strip.act, state, found, redraw), close),
  );
  if (!view.more || failed) {
    return [line];
  }
  const parts = [age, variants, diverged, walked ? partOf('walk', walked.text) : null];
  return [line, h('div', { class: 'dz-more' }, ...parts.filter(Boolean))];
}

function staleMarks(state) {
  const fresh = state.freshness;
  const stale = new Map(staleOf(fresh).map((one) => [one.id, one]));
  const redone = state.running ? redoneOf(fresh, state.capture) : new Set();
  for (const [id, card] of view.nodes.cards) {
    card.querySelector('.dz-badge')?.remove();
    const one = stale.get(id);
    if (!one) {
      card.removeAttribute('data-stale');
      continue;
    }
    const running = redone.has(id);
    card.setAttribute('data-stale', running ? 'running' : '');
    card.querySelector('.dz-screen').append(
      h(
        'span',
        {
          class: 'chip dz-badge',
          'data-fill': 'solid',
          'data-tone': running ? 'blue' : 'amber',
          'data-state': running ? 'running' : 'stale',
          title: `${plural(one.commits, 'commit')} changed ${plural(one.files.length, 'file')} of ${andList(one.folders.map(folderLabel))} since ${short(fresh.stamp.commit)}`,
        },
        running ? 'Re-capturing…' : `${plural(one.commits, 'commit')} since capture`,
      ),
    );
  }
}

function freshen(state, redraw, moved) {
  const { nodes } = view;
  view.aged = agedOf(state, view.given?.impact, seatOf().host, nameOf);
  const key = JSON.stringify([
    state.freshness,
    state.capture,
    state.running,
    state.run?.status,
    state.walk,
    variantsKey(state),
    divergeKey(divergencesOf(view.map)),
    Object.values(HIDDEN).map((name) => globalThis.localStorage?.getItem(name)),
    view.more,
    view.marked,
    view.running,
    view.aged,
  ]);
  if (nodes.fresh === key) {
    return;
  }
  const first = nodes.fresh === undefined;
  nodes.fresh = key;
  nodes.strip.replaceChildren(...warnings(state, redraw));
  nodes.stage.toggleAttribute('data-marked', marking());
  nodes.run.hidden = !view.running;
  staleMarks(state);
  if (!moved && !first) {
    drawSide(view.shown);
    drawRail(view.shown);
  }
}

function emptyPage(el, state, redraw) {
  const text = state.report
    ? h(
        'p',
        { class: 'empty dz-empty' },
        'This report was captured before the map of the journeys. Run the journeys again to draw it, or ',
        h('a', { href: REPORT, target: '_blank', rel: 'noopener' }, 'open the report'),
        '.',
      )
    : h('p', { class: 'empty dz-empty' }, 'No journeys yet. Run them to capture what a person does with the app.');
  const box = h('div', { class: 'dz-contract' });
  el.replaceChildren(
    h(
      'section',
      { class: 'design kit', 'data-seated': seated() },
      h('header', { class: 'dz-head' }, h('h1', {}, 'UX'), h('span', { class: 'dz-fill' }), ...runBar(state, redraw)),
      captureBox(),
      walkBanner(state.walk) ?? text,
      draftFloat(),
      box,
    ),
  );
  Object.assign(view, { root: null, map: null, variant: null, contract: null, redraw, nodes: { box }, boxKey: null });
  drawBox(view.given ? itemsOf(view.given) : []);
}

const viewport = () => {
  const { stage } = view.nodes;
  return { width: stage.clientWidth, height: stage.clientHeight };
};

function place(camera) {
  view.camera = camera;
  const { world, stage } = view.nodes;
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  world.style.setProperty('--dz-grow', String(Math.min(3, Math.max(1, 0.8 / camera.scale))));
  world.style.setProperty('--dz-inv', String(1 / camera.scale));
  world.style.setProperty('--dz-thin', String(Math.min(4, 1 / camera.scale)));
  stage.toggleAttribute('data-far', camera.scale < FAR);
}

function glideTo(to, fitted = false) {
  glides += 1;
  view.fitted = fitted;
  const from = view.camera;
  if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    place(to);
    return;
  }
  const mine = glides;
  const size = viewport();
  const began = performance.now();
  const tick = (now) => {
    if (mine !== glides || !view.root?.isConnected) {
      return;
    }
    const t = Math.min(1, (now - began) / GLIDE_MS);
    place(glideCamera(from, to, size, t));
    if (t < 1) {
      requestAnimationFrame(tick);
    }
  };
  requestAnimationFrame(tick);
}

function boxWidth() {
  const wide = view.nodes.box.firstElementChild?.offsetWidth ?? 0;
  return wide > 0 ? wide + EDGE : 0;
}

function framed(rect, options) {
  const { width, height } = viewport();
  const { side, dock } = view.nodes;
  const wide = width >= NARROW;
  const left = wide && !side.hidden ? side.offsetWidth + EDGE : 0;
  const right = width >= SLIM ? boxWidth() : 0;
  const sheets = [dock, ...(wide ? [] : [side])].filter((one) => !one.hidden);
  const under = sheets.reduce((sum, one) => sum + one.offsetHeight + EDGE, LABEL);
  const camera = frameCamera(rect, { width: width - left - right, height: height - under }, options);
  return { ...camera, x: camera.x + left, y: camera.y + LABEL };
}

function cameraOn(ids, room = ROOM.whole) {
  const all = [...view.layout.places.keys()];
  const rect = rectOf(view.layout, ids.length > 0 ? ids : all) ?? rectOf(view.layout, all);
  return rect ? framed(rect, { room }) : { x: 0, y: 0, scale: 1 };
}

function home() {
  const story = view.map.stories.find((one) => one.id === view.shown?.story);
  if (story) {
    return cameraOn(pathPlaces(story, view.map), ROOM.path);
  }
  return cameraOn(view.wide ? [] : (view.contract?.ids ?? []));
}

function zoom(by) {
  const { width, height } = viewport();
  const next = zoomAt(view.camera, { x: width / 2, y: height / 2 }, by);
  if (next.scale <= MOST) {
    glideTo(next);
  }
}

const fitAll = () => glideTo(home(), true);

function fitNext() {
  view.wide = view.fitted && !view.wide;
  fitAll();
}

function jumpTo(camera) {
  glides += 1;
  view.fitted = false;
  place(camera);
}

function zoomUnder(point, factor) {
  const next = zoomAt(view.camera, point, factor);
  if (next.scale <= MOST) {
    jumpTo(next);
  }
}

function listen(stage) {
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { left, top } = stage.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomUnder({ x: e.clientX - left, y: e.clientY - top }, Math.exp(-delta * WHEEL));
    },
    { passive: false },
  );
  let near = null;
  stage.addEventListener('pointerover', (e) => {
    const id = e.target.closest('.dz-place')?.dataset.id ?? null;
    if (id === near) {
      return;
    }
    near = id;
    for (const { key, from: start, to } of view.map.edges) {
      view.nodes.ways.get(key).group.toggleAttribute('data-near', id !== null && (start === id || to === id));
    }
  });
  let from = null;
  let press = null;
  const fingers = pinch(stage, {
    zoom: (factor, at) => {
      if (view.camera) {
        zoomUnder(at, factor);
      }
    },
    move: (dx, dy) => {
      if (view.camera) {
        const { x, y, scale } = view.camera;
        jumpTo({ x: x + dx, y: y + dy, scale });
      }
    },
    start: () => {
      from = null;
      press = null;
    },
  });
  stage.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && !fingers.active() && !e.target.closest('a, button')) {
      from = { x: e.clientX, y: e.clientY };
      press = { ...from, id: e.target.closest('.dz-place')?.dataset.id ?? null };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLIP) {
      press = null;
      stage.setPointerCapture(e.pointerId);
      stage.dataset.drag = '';
    }
    if (from && !press) {
      const { x, y, scale } = view.camera;
      jumpTo({ x: x + e.clientX - from.x, y: y + e.clientY - from.y, scale });
      from = { x: e.clientX, y: e.clientY };
    }
  });
  stage.addEventListener('pointerup', () => {
    if (press?.id) {
      pick(press.id);
    }
  });
  for (const end of ['pointerup', 'pointercancel']) {
    stage.addEventListener(end, () => {
      from = null;
      press = null;
      delete stage.dataset.drag;
    });
  }
  stage.addEventListener('click', (e) => {
    const spot = e.target.closest('.dz-spot');
    if (spot?.matches('.dz-next')) {
      walk(1);
    } else if (spot) {
      stopAuto();
      const id = spot.closest('.dz-place').dataset.id;
      const { spots } = view.map.places.find((one) => one.id === id);
      const one = spots[Number(spot.dataset.spot)];
      const story = view.map.stories.find((each) => each.id === one.story);
      void move(spotHash(view.shown, view.map, id, one), story?.steps.find((each) => each.id === one.step)?.clip, id);
    }
  });
  stage.addEventListener('fit', fitNext);
  new ResizeObserver(() => {
    if (view.fitted && view.root?.isConnected && view.camera) {
      glides += 1;
      place(home());
    }
  }).observe(stage);
}

const placeItem = (id) => view.contract?.items.find((one) => one.kind === 'place' && one.at[0] === id) ?? null;

function chooseItem(item) {
  const held = view.given?.held;
  const at = item?.key ?? null;
  if (!held || held.at === at) {
    return;
  }
  if (view.box) {
    view.quiet = true;
    view.box.choose(item);
    view.quiet = false;
  } else {
    held.at = at;
  }
}

function outline(item) {
  const { cards, ways } = view.nodes;
  for (const [id, card] of cards) {
    card.toggleAttribute('data-picked', item?.kind === 'place' && item.at[0] === id);
  }
  for (const [key, way] of ways) {
    way.group.toggleAttribute('data-picked', item?.kind === 'way' && item.at.join('>') === key);
  }
}

function cameraFor(item) {
  if (item.kind === 'story') {
    const story = view.map.stories.find((one) => one.story === item.name);
    return story ? cameraOn(pathPlaces(story, view.map), ROOM.path) : null;
  }
  const ids = item.at.filter((id) => view.layout.places.has(id));
  return ids.length === item.at.length && ids.length > 0 ? cameraOn(ids, ROOM.item) : null;
}

function pickItem(item) {
  view.boxAt = item?.key ?? null;
  if (view.map) {
    outline(item);
    const to = item && !view.quiet ? cameraFor(item) : null;
    if (to) {
      glideTo(to);
    }
  }
  view.given.onPick?.(item);
}

function pick(id) {
  const { map, shown } = view;
  const story = map.stories.find((one) => one.id === shown.story);
  if (story) {
    chooseItem(placeItem(id));
    const step = story.steps.findIndex((one) => one.place === id);
    if (step !== -1) {
      go(hashOf({ ...shown, step }, map));
    }
    return;
  }
  go(hashOf({ ...shown, place: shown.place === id ? null : id }, map));
}

function stopAuto() {
  if (auto.on) {
    auto.on = false;
    auto.turn += 1;
    view.head?.();
  }
}

const samePlace = (a, b) => JSON.stringify(seatOf(a)) === JSON.stringify(seatOf(b));

async function autoplay() {
  const { map, shown } = view;
  auto.turn += 1;
  const mine = auto.turn;
  Object.assign(auto, { on: true, at: null });
  view.head?.();
  if (!stepHash(shown, map, 1)) {
    auto.at = hashOf({ ...shown, step: 0 }, map);
    go(auto.at);
    await wait(GLIDE_MS + auto.pause);
  }
  const next = async () => {
    if (mine !== auto.turn || (auto.at && !samePlace(location.hash, auto.at))) {
      return;
    }
    const moved = advance(1);
    auto.at = pending;
    if (moved) {
      await moved;
      await wait(auto.pause);
      await next();
    }
  };
  await next();
  if (mine === auto.turn) {
    stopAuto();
  }
}

export function walk(by) {
  stopAuto();
  return Boolean(advance(by));
}

function advance(by) {
  const focus = view.root?.isConnected ? focusOf(seatOf(pending ?? location.hash), view.map) : null;
  const hash = focus ? stepHash(focus, view.map, by) : null;
  if (!hash) {
    return null;
  }
  const steps = view.map.stories.find((one) => one.id === focus.story)?.steps ?? [];
  return move(hash, by === 1 ? steps[focus.step + 1]?.clip : null, steps[focus.step]?.place);
}

const pct = (share) => `${(share * 100).toFixed(2)}%`;

function spotButton(spot, n, map) {
  const { x, y, w, h: high } = spot.box;
  const to = map.places.find((one) => one.id === spot.to)?.name;
  return h('button', {
    type: 'button',
    class: 'dz-spot',
    'data-spot': String(n),
    'data-to': spot.to,
    'data-way': spot.way,
    'data-shell': spot.shell,
    title: to ? `${spot.label}: goes to ${to}` : `${spot.label}: stays here`,
    'aria-label': to ? `${spot.label}, goes to ${to}` : spot.label,
    style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
  });
}

function gapBox(gap) {
  const { x, y, w, h: high } = gap.box;
  return h('i', {
    class: 'dz-gap',
    'data-shell': gap.shell,
    title: `${gap.label}: no story presses this`,
    style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
  });
}

const placesNow = () => view.map.places.filter((one) => !one.ghost);

const targetName = () => view.data.kinds.find((kind) => kind.id === view.variant.target)?.name ?? view.variant.target;

function placeCard(one, rect, map) {
  return h(
    'figure',
    {
      class: 'dz-place',
      'data-id': one.id,
      'data-kind': one.kind,
      'data-absent': Boolean(one.absent),
      'data-ghost': Boolean(one.ghost),
      tabindex: '0',
      style: `left: ${rect.x - rect.width / 2}px; top: ${rect.y - rect.height / 2}px; width: ${rect.width}px`,
    },
    h(
      'div',
      { class: 'dz-screen', style: `height: ${rect.height - BUBBLE}px` },
      one.shot ? h('img', { src: shotOf(one.shot), alt: '', draggable: 'false', loading: 'lazy' }) : null,
      one.absent
        ? h('p', { class: 'empty dz-ghost' }, 'No story reaches this place on ', h('b', {}, targetName()))
        : null,
      one.ghost ? h('p', { class: 'empty dz-ghost' }, 'New place') : null,
      ...(one.gaps ?? []).map(gapBox),
      ...(one.spots ?? []).map((spot, n) => spotButton(spot, n, map)),
    ),
    h(
      'figcaption',
      { class: 'dz-bubble' },
      h('span', { class: 'dz-nums' }),
      h('b', {}, one.name),
      one.absent ? h('small', {}, `Not reached on ${targetName()}`) : null,
      h('span', { class: 'dz-chips' }),
    ),
  );
}

const titled = (id) => id[0].toUpperCase() + id.slice(1);

const SPEED_TONES = { ok: 'green', warn: 'amber', bad: 'red' };

const speedChip = (chip) =>
  h(
    'span',
    { class: 'chip', 'data-fill': 'solid', 'data-tone': SPEED_TONES[chip.state], 'data-state': chip.state },
    chip.text,
  );

function pressMark(problem) {
  const { x, y, w, h: high } = problem.box;
  return h('i', {
    class: 'dz-press',
    'data-state': problem.state,
    title: `${problem.label}: ${saidOf(problem)}`,
    style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
  });
}

function speed(focus) {
  const { map, nodes, perf } = view;
  const load = loadOf({ load: focus.load }, perf);
  view.speed = speedOf(map, perf?.loads[load]);
  view.ways = waysOf(map, perf?.loads[load], focus.story);
  for (const [id, card] of nodes.cards) {
    const one = view.speed.get(id);
    for (const old of card.querySelectorAll('.dz-press')) {
      old.remove();
    }
    card.querySelector('.dz-chips').replaceChildren(...(one ? chipsOf(one) : []).map(speedChip));
    if (one?.worst && one.worst !== 'ok') {
      card.dataset.speed = one.worst;
    } else {
      delete card.dataset.speed;
    }
    card.querySelector('.dz-screen').append(...(one?.problems ?? []).filter((p) => p.box).map(pressMark));
  }
}

const pressRows = (problems) =>
  problems.map((p) =>
    h(
      'li',
      { class: 'dz-slow', 'data-state': p.state },
      h('span', {}, p.count > 1 ? `${p.label} (${p.count})` : p.label, p.via ? h('small', {}, `in ${p.via}`) : null),
      h('small', {}, saidOf(p)),
    ),
  );

function speedSide(one, focus) {
  const load = loadOf({ load: focus.load }, view.perf);
  const mine = view.speed.get(one.id);
  if (!load || !mine || (!mine.ready && !mine.paint && mine.problems.length === 0 && mine.pressed === 0)) {
    return { count: 0, rows: [] };
  }
  const slow = mine.problems.reduce((sum, p) => sum + p.count, 0);
  const said = [
    mine.ready ? `Ready in ${mine.ready.ms} ms.` : null,
    mine.paint
      ? `One paint of the canvas takes ${Math.round(mine.paint.ms)} ms at its slowest (${mine.paint.gesture}, ${mine.paint.scale}).`
      : null,
    mine.pressed > 0 ? `${mine.instant} of ${mine.pressed} presses answer at once.` : null,
    slow > 0
      ? `${slow} ${slow === 1 ? 'press does' : 'presses do'} not answer at once: no change on screen until the reply, or a late one.`
      : null,
  ].filter(Boolean);
  return {
    count: slow > 0 ? `${slow} slow` : mine.ready ? `${mine.ready.ms} ms` : 'at once',
    rows: [h('p', { class: 'dz-note' }, `On ${titled(load)}: ${said.join(' ')}`), ...listOf(pressRows(mine.problems))],
  };
}

function speedWhole(focus) {
  const load = loadOf({ load: focus.load }, view.perf);
  if (!load) {
    return [];
  }
  const rows = view.map.places
    .map((one) => ({ one, mine: view.speed.get(one.id) }))
    .filter(({ mine }) => mine?.worst && mine.worst !== 'ok')
    .map(({ one, mine }) =>
      h(
        'li',
        { class: 'dz-slow', 'data-state': mine.worst === 'bad' ? 'silent' : 'waits' },
        h('a', { href: hashOf({ ...focus, place: one.id }, view.map) }, one.name),
        h(
          'small',
          {},
          chipsOf(mine)
            .filter((chip) => chip.state !== 'ok')
            .map((chip) => chip.text)
            .join(' · '),
        ),
      ),
    );
  const { at, cpu } = view.perf.loads[load];
  const when = `Timed ${new Date(at).toLocaleString()}${cpu > 1 ? `, the page slowed ${cpu} times` : ''}.`;
  return [
    h('h3', {}, `Speed on ${titled(load)}`, h('small', {}, `${rows.length} of ${placesNow().length} places`)),
    h(
      'p',
      { class: 'dz-note' },
      rows.length > 0 ? `${when} These places have a number over its budget:` : `${when} Every place is in its budget.`,
    ),
    rows.length > 0 ? h('ul', {}, ...rows) : null,
  ];
}

const JUDGED = new Set(['respected', 'missing', 'off', 'extra']);

const stateOfMark = ({ state }) => (JUDGED.has(state) ? stateMark(...STATES[state]) : null);

const mockupsOf = (names) => `Mockup${names.length === 1 ? '' : 's'}: ${names.join(', ')}`;

const DRAWN_MAX = 3;

function drawnPicture({ src, title }) {
  const img = h('img', { src, alt: `The drawing of ${title}`, draggable: 'false' });
  img.addEventListener(
    'error',
    () =>
      void pictureMade(src).then(
        (made) => img.setAttribute('src', made),
        () => img.replaceWith(h('p', { class: 'empty dz-ghost' }, title)),
      ),
    { once: true },
  );
  return img;
}

function drawnButton(id, one, onDrawing) {
  const stands = one.approved ? 'approved' : 'to approve';
  const face = h(
    'button',
    { type: 'button', 'data-drawing': id, title: `${one.title}, ${stands}. Open the drawing.` },
    drawnPicture(one),
  );
  face.addEventListener('click', (event) => {
    event.stopPropagation();
    onDrawing?.(id);
  });
  return face;
}

function drawnOn(card, at, { impact, drawings = {}, onDrawing } = {}) {
  card.querySelector('.dz-drawn')?.remove();
  const placed = (view.contract ? (impact?.screens ?? []) : []).filter((one) => one.place === at);
  const own = placed.map((one) => one.id).filter((id) => Object.hasOwn(drawings, id));
  card.toggleAttribute('data-drawn', own.length > 0);
  if (own.length > 0) {
    const more = own.length - DRAWN_MAX;
    const faces = own.slice(0, DRAWN_MAX).map((id) => drawnButton(id, drawings[id], onDrawing));
    card
      .querySelector('.dz-screen')
      .append(h('div', { class: 'dz-drawn' }, ...faces, more > 0 ? h('span', { class: 'chip' }, `+${more}`) : null));
  }
}

function markCards({ places, screens: drawn }) {
  for (const [id, card] of view.nodes.cards) {
    for (const old of card.querySelectorAll('.dz-change, .dz-agreed')) {
      old.remove();
    }
    const mark = places.get(id);
    const mockups = drawn.get(id);
    drawnOn(card, id, view.given ?? {});
    card.toggleAttribute('data-agreed', Boolean(mark ?? mockups));
    if (mark) {
      card.dataset.tone = mark.tone;
      card.append(
        h(
          'span',
          { class: 'chip dz-change', 'data-fill': 'solid', 'data-tone': mark.tone, 'data-change': mark.change },
          stateOfMark(mark),
          `${mark.sign} ${mark.word}`,
        ),
      );
    } else {
      delete card.dataset.tone;
    }
    card
      .querySelector('.dz-bubble')
      .append(
        ...[mark?.note, mark?.only, mockups ? mockupsOf(mockups) : null]
          .filter(Boolean)
          .map((words) => h('small', { class: 'dz-agreed' }, words)),
      );
  }
}

function markWays({ ways }) {
  for (const [key, way] of view.nodes.ways) {
    const mark = ways.get(key);
    way.group.toggleAttribute('data-agreed', Boolean(mark));
    if (mark) {
      way.group.dataset.tone = mark.tone;
      way.group.dataset.change = mark.change;
    } else {
      delete way.group.dataset.tone;
      delete way.group.dataset.change;
    }
  }
}

function wayLine(edge, line, map) {
  const path = s('path', { d: line.d, 'marker-start': 'url(#dz-dot)', 'marker-end': 'url(#dz-head)' });
  path.style.setProperty('--dz-wide', String(1 + Math.min(4, new Set(edge.uses.map((use) => use.story)).size) * 0.5));
  const words = s('text', { x: line.mid.x, y: line.mid.y - 7 });
  const time = s('text', { class: 'dz-time', x: line.mid.x, y: line.mid.y + 30 });
  const marks = s('g', { class: 'dz-marks' });
  const group = s(
    'g',
    { class: 'dz-way', 'data-key': edge.key, 'data-shell': edge.shell, 'data-absent': Boolean(edge.absent) },
    path,
    words,
    time,
    marks,
  );
  return { group, path, words, time, marks, category: edge.shell ? null : categoryOf(edge, map) };
}

function groupsLayer(layout) {
  const shapes = [...layout.groups.values()];
  const tints = shapes.map((group, i) =>
    s('path', { d: group.d, class: 'dz-group', 'data-group': group.id, style: `--dz-hue:${(i * 47 + 210) % 360}` }),
  );
  const names = shapes.map((group, i) =>
    s(
      'text',
      { x: group.label.x, y: group.label.y, class: 'dz-group-name', style: `--dz-hue:${(i * 47 + 210) % 360}` },
      group.name,
    ),
  );
  return s(
    'svg',
    { class: 'dz-groups', width: '1', height: '1', 'aria-hidden': 'true' },
    s(
      'defs',
      {},
      s(
        'filter',
        { id: 'dz-soft', x: '-5%', y: '-5%', width: '110%', height: '110%' },
        s('feGaussianBlur', { stdDeviation: '9' }),
      ),
    ),
    s('g', { filter: 'url(#dz-soft)' }, ...tints),
    ...names,
  );
}

function build(el, map) {
  const layout = layoutMap(map);
  const head = h('header', { class: 'dz-head' });
  const find = h('input', {
    type: 'search',
    class: 'kit-find',
    placeholder: 'Find a story, a place or an action',
    'aria-label': 'Find a story, a place or an action',
  });
  const list = h('div', { class: 'kit-list' });
  const lacks = h('p', { class: 'dz-lacks' });
  const picked = h('span', { class: 'kit-picked' });
  const pickMenu = menuOf(
    { kind: 'kit-pick', name: 'dz-menu', title: 'Pick a story' },
    [icon('stories'), picked],
    find,
    lacks,
    list,
  );
  pickMenu.dataset.align = 'start';
  const side = h('aside', { class: 'dz-side kit-float', 'aria-label': 'What is singled out' });
  const shut = button(icon('close'), 'Close', () => showRun(false));
  shut.classList.add('kit-bare');
  const runBox = h('aside', { class: 'dz-running kit-float', 'aria-label': 'The capture' }, shut, captureBox());
  const dock = h('div', { class: 'dz-dock kit-float', role: 'group', 'aria-label': 'Walk the story' });
  const strip = h('div', { class: 'dz-strips' });
  const layers = menuOf({ kind: 'kit-icon', name: 'dz-menu', title: 'What the map shows' }, [icon('layers')]);
  const capture = menuOf({ kind: 'kit-icon', name: 'dz-menu', title: 'Capture' }, [icon('camera')]);
  const variants = h('span', { class: 'dz-variant' });
  const box = h('div', { class: 'dz-contract' });
  const agreed = switchRow('Contract', view.on, switchContract, 'What was agreed, on the map');
  const tools = h(
    'div',
    { class: 'seg kit-tools', role: 'group', 'aria-label': 'Zoom' },
    button(icon('less'), 'Zoom out', () => zoom(1 / ZOOM_BY)),
    button(icon('more'), 'Zoom in', () => zoom(ZOOM_BY)),
    button(icon('fit'), 'Fit (0)', fitNext),
  );
  const report = h(
    'a',
    {
      class: 'button kit-square',
      href: REPORT,
      target: '_blank',
      rel: 'noopener',
      title: 'Coverage report',
      'aria-label': 'Coverage report',
    },
    icon('report'),
  );
  head.append(h('h1', {}, 'UX'), pickMenu, h('span', { class: 'dz-fill' }), agreed, variants, layers, capture, report);
  const wires = s(
    'svg',
    { class: 'dz-wires', width: '1', height: '1', 'aria-hidden': 'true' },
    s(
      'defs',
      {},
      s(
        'marker',
        {
          id: 'dz-head',
          viewBox: '0 0 10 10',
          refX: '9',
          refY: '5',
          markerWidth: '6',
          markerHeight: '6',
          orient: 'auto',
        },
        s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'context-stroke' }),
      ),
      s(
        'marker',
        { id: 'dz-dot', viewBox: '0 0 10 10', refX: '5', refY: '5', markerWidth: '4', markerHeight: '4' },
        s('circle', { cx: '5', cy: '5', r: '4', fill: 'context-stroke' }),
      ),
    ),
  );
  const ways = new Map(map.edges.map((edge) => [edge.key, wayLine(edge, layout.edges.get(edge.key), map)]));
  wires.append(...[...ways.values()].map((way) => way.group));
  const cards = new Map(map.places.map((one) => [one.id, placeCard(one, layout.places.get(one.id), map)]));
  const world = h('div', { class: 'dz-world' }, groupsLayer(layout), ...cards.values(), wires);
  const stage = h('div', { class: 'dz-stage' }, world);
  const root = h(
    'section',
    { class: 'design kit', 'data-seated': seated() },
    head,
    strip,
    h('div', { class: 'dz-body' }, stage, side, runBox, draftFloat(), box, dock, tools),
  );
  closeMenus(root);
  el.replaceChildren(root);
  Object.assign(view, {
    root,
    map,
    layout,
    camera: null,
    shown: null,
    nodes: {
      head,
      find,
      list,
      lacks,
      picked,
      pickMenu,
      variants,
      layers,
      capture,
      strip,
      side,
      run: runBox,
      dock,
      stage,
      world,
      ways,
      cards,
      box,
      agreed,
    },
    marked: null,
    more: false,
    boxKey: null,
  });
  listen(stage);
  find.addEventListener('input', () => drawRail(view.shown));
  for (const [id, card] of cards) {
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.stopPropagation();
        pick(id);
      }
    });
  }
}

function paint(focus) {
  const { map, nodes } = view;
  const lit = litOf(map, focus);
  const story = map.stories.find((one) => one.id === focus.story);
  nodes.stage.toggleAttribute('data-focus', lit.places.size > 0);
  nodes.stage.toggleAttribute('data-spots', focus.spots);
  nodes.stage.toggleAttribute('data-noshell', !focus.shell);
  nodes.stage.toggleAttribute('data-timed', Boolean(focus.load));
  for (const [id, card] of nodes.cards) {
    card.toggleAttribute('data-lit', lit.places.has(id));
    card.toggleAttribute('data-at', lit.at === id);
    card.setAttribute('aria-current', String(lit.at === id || focus.place === id));
    for (const spot of card.querySelectorAll('.dz-spot')) {
      spot.toggleAttribute('data-live', lit.live.has(spot.dataset.way));
    }
    card
      .querySelector('.dz-nums')
      .replaceChildren(...(lit.numbers.get(id) ?? []).map(({ n, now }) => h('i', { 'data-now': now }, String(n))));
  }
  for (const edge of map.edges) {
    const way = nodes.ways.get(edge.key);
    way.group.toggleAttribute('data-lit', lit.edges.has(edge.key));
    way.group.toggleAttribute('data-live', lit.live.has(edge.key));
    const category = story && lit.edges.has(edge.key) ? story.category : way.category;
    if (category) {
      way.group.dataset.category = category;
    } else {
      delete way.group.dataset.category;
    }
    const start = startOf(edge, map, focus);
    const { d, mid } = start ? lineFrom(view.layout, edge, start) : view.layout.edges.get(edge.key);
    way.path.setAttribute('d', d);
    way.words.setAttribute('x', mid.x);
    way.words.setAttribute('y', mid.y - 7);
    const agreed = view.contract?.ways.get(edge.key);
    way.words.textContent = lit.words.get(edge.key) ?? (agreed ? wayWords(agreed) : wordsOf(edge));
    const took = view.ways?.get(edge.key);
    way.time.setAttribute('x', mid.x);
    way.time.setAttribute('y', mid.y + 30);
    way.time.textContent = took ? timeOf(took) : '';
    if (took) {
      way.time.dataset.state = took.state;
    } else {
      delete way.time.dataset.state;
    }
    way.marks.replaceChildren(
      ...(lit.marks.get(edge.key) ?? []).flatMap((n, i) => {
        const x = mid.x + i * 22;
        return [s('circle', { cx: x, cy: mid.y + 10, r: '9' }), s('text', { x, y: mid.y + 14 }, String(n))];
      }),
    );
  }
}

const flagged = (story) => {
  const { broken, diverged } = walkOf(story);
  return broken > 0 || diverged > 0 || Boolean(gapOf(view.status, story.id));
};

function storyLink(story, focus) {
  const { map, nodes } = view;
  const { steps, walked, none, broken, diverged } = walkOf(story);
  const gap = gapOf(view.status, story.id);
  const lacks = [
    broken > 0 ? ['failed', `${broken} not walked on ${targetName()}`] : null,
    diverged > 0 ? ['diverged', `${diverged} not reachable on ${targetName()}`] : null,
    story.none ? ['none', `Not on ${targetName()}: ${story.none}`] : null,
    !story.none && none > 0 ? ['none', `${none} not on ${targetName()}`] : null,
    gap
      ? [
          'variants',
          gap.fix ? 'Variants captured apart' : 'Needs a change to be walked',
          [gap.fix ? gapLine(gap) : null, gap.ask ? askLine(gap) : null].filter(Boolean).join(' · '),
        ]
      : null,
  ].filter(Boolean);
  const el = h(
    'a',
    {
      class: 'dz-story',
      href: hashOf({ ...focus, story: story.id, step: 0 }, map),
      title: story.about,
      'aria-current': String(story.id === focus.story),
    },
    h('span', {}, story.story),
    h('small', { class: 'kit-count', title: 'Steps' }, walked === steps ? String(steps) : `${walked}/${steps}`),
    ...lacks.map(([state, words, title]) => h('small', { 'data-state': state, title }, words)),
  );
  el.addEventListener('click', () => {
    nodes.pickMenu.open = false;
  });
  return el;
}

function wholeLink(focus) {
  const el = h(
    'a',
    {
      class: 'kit-whole',
      href: hashOf({ ...focus, story: null, place: null }, view.map),
      'aria-current': String(!focus.story && !focus.place),
    },
    icon('structure'),
    'Whole app',
  );
  el.addEventListener('click', () => {
    view.nodes.pickMenu.open = false;
  });
  return el;
}

function drawRail(focus) {
  const { map, nodes } = view;
  const asked = nodes.find.value.trim() !== '';
  const found = findStories(map, nodes.find.value);
  const open = map.stories.find((one) => one.id === focus.story)?.category ?? null;
  const shown = map.categories
    .map((category) => ({ category, stories: found.filter((one) => one.category === category.id) }))
    .filter(({ stories }) => stories.length > 0);
  nodes.list.replaceChildren(
    ...(asked ? [] : [wholeLink(focus)]),
    ...shown.map(({ category, stories }) =>
      foldEl(
        {
          'data-category': category.id,
          'data-flag': stories.some(flagged),
          name: asked ? null : 'dz-category',
          open: asked || category.id === open,
        },
        { mark: CATEGORY_ICONS[category.id] ?? 'stories', title: category.name, count: stories.length },
        ...stories.map((one) => storyLink(one, focus)),
      ),
    ),
    ...(found.length === 0 ? [h('p', { class: 'dz-note' }, 'No story has these words.')] : []),
  );
}

function button(label, name, act, disabled = false) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name, disabled }, label);
  el.addEventListener('click', act);
  return el;
}

const goWith = (change) => () => go(hashOf({ ...view.shown, ...change }, view.map));

function targetSeg() {
  const { kinds, schemes, maps } = view.data;
  const behind = behindOf(view.status);
  const mine = kinds.filter((kind) => kind.target);
  return segOf(
    'Target',
    mine.map((kind) => {
      const captured = schemes.some((one) => maps[`${kind.id}-${one}`]);
      const mark = TARGET_ICONS[kind.id];
      const alone = mark && mine.filter((one) => TARGET_ICONS[one.id] === mark).length === 1;
      return {
        mark,
        words: alone ? null : kind.name,
        name: captured ? `The app on ${kind.name}` : `${kind.name}: not captured yet`,
        on: kind.id === view.variant.target,
        act: goWith({ target: kind.id === mine[0].id ? null : kind.id }),
        disabled: !captured,
        late: Math.max(0, ...schemes.map((one) => behind.get(`${kind.id}-${one}`) ?? 0)),
      };
    }),
  );
}

function schemeSeg() {
  const { schemes, maps } = view.data;
  const { target, scheme } = view.variant;
  const behind = behindOf(view.status);
  const marks = { dark: 'moon', light: 'sun' };
  return segOf(
    'Colour scheme',
    schemes.map((one) => {
      const captured = Boolean(maps[`${target}-${one}`]);
      return {
        mark: marks[one],
        words: marks[one] ? null : titled(one),
        name: captured ? `The ${one} scheme` : `The ${one} scheme: not captured yet`,
        on: one === scheme,
        act: goWith({ scheme: one === schemes[0] ? null : one }),
        disabled: !captured,
        late: behind.get(`${target}-${one}`) ?? 0,
      };
    }),
  );
}

function layerSwitch(mark, words, title, name) {
  const row = switchRow(words, false, (on) => goWith({ [name]: on })(), title);
  Object.assign(row.querySelector('input').dataset, { layer: name, item: `layer-${name}` });
  row.classList.add('kit-row');
  row.prepend(icon(mark));
  return row;
}

function speedSeg(focus) {
  const speeds = loadsOf(view.perf).have.map((id) => ({
    words: titled(id),
    name: `The speed of the app on the ${id} repo`,
    on: id === focus.load,
    act: goWith({ load: id }),
  }));
  const off = { words: 'Off', name: 'No speed on the map', on: !focus.load, act: goWith({ load: null }) };
  return segOf('Speed', [off, ...speeds]);
}

function showLayers(focus) {
  const { layers } = view.nodes;
  const rows = layers.lastElementChild;
  if (rows.childElementCount === 0) {
    rows.append(
      layerSwitch(
        'browser',
        'Bars of every view',
        'The ways and the controls of the bars of every view: grey, the ways dashed',
        'shell',
      ),
      layerSwitch(
        'control',
        'Control boxes',
        'A box over each control: one a story presses, one of the shell (grey), one no story presses (dashed)',
        'spots',
      ),
      kitRow('gauge', 'Speed', h('span', { class: 'dz-speeds' })),
    );
  }
  for (const input of rows.querySelectorAll('[data-layer]')) {
    input.checked = focus[input.dataset.layer];
  }
  const speeds = speedSeg(focus);
  rows.lastElementChild.hidden = speeds === null;
  rows.querySelector('.dz-speeds').replaceChildren(...(speeds ? [speeds] : []));
  layers.toggleAttribute('data-on', focus.shell || focus.spots || Boolean(focus.load));
}

function captureRows(state, redraw) {
  const [note, start] = runBar(state, redraw);
  if (state.running) {
    return [start];
  }
  const last = state.run
    ? toggleOf('The last capture', view.running, () => {
        view.nodes.capture.open = false;
        showRun(true);
      })
    : null;
  return [note, start, last].filter(Boolean);
}

function lacksOf(focus) {
  const { map } = view;
  const count = (name) => map.stories.reduce((sum, one) => sum + walkOf(one)[name], 0);
  const broken = count('broken');
  const none = count('none');
  const diverged = divergencesOf(map).length;
  const absent = [
    map.absent?.places > 0 ? plural(map.absent.places, 'place') : null,
    map.absent?.ways > 0 ? plural(map.absent.ways, 'way') : null,
  ].filter(Boolean);
  const first = map.stories.find((one) => walkOf(one).broken > 0);
  return [
    absent.length > 0 ? `${absent.join(' and ')} not reached on ${targetName()}` : null,
    none > 0 ? `${plural(none, 'step')} not on ${targetName()}` : null,
    diverged > 0 ? `${plural(diverged, 'thing')} ${targetName()} cannot do` : null,
    broken > 0
      ? h(
          'a',
          {
            href: hashOf({ ...focus, story: first.id, step: 0 }, map),
            title: 'Open the first story with steps not walked: why, and what to do about it',
          },
          `${plural(broken, 'step')} not walked`,
        )
      : null,
  ].filter(Boolean);
}

function drawDock(focus) {
  const { map, nodes } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  nodes.dock.hidden = !story;
  if (!story) {
    return;
  }
  const step = story.steps[focus.step];
  const play = auto.on
    ? button(icon('pause'), 'Stop the walk', stopAuto)
    : button(icon('play'), 'Walk the story to its end, each step with its clip', () => void autoplay());
  play.classList.add('dz-play');
  const used = ((focus.step + 1) / story.steps.length) * 100;
  nodes.dock.dataset.category = story.category;
  nodes.dock.replaceChildren(
    button(icon('back'), 'Step back (Left)', () => walk(-1), !stepHash(focus, map, -1)),
    play,
    button(icon('next'), 'Next step (Right)', () => walk(1), !stepHash(focus, map, 1)),
    h('p', {}, h('b', {}, step.action), h('small', { title: step.caption }, step.caption)),
    h('span', { class: 'dz-note' }, `${focus.step + 1} / ${story.steps.length}`),
    h('span', { class: 'progress', style: `--used: ${used.toFixed(1)}%` }, h('i')),
  );
}

function drawHead(focus, state, redraw) {
  const { map, nodes } = view;
  const lacks = lacksOf(focus);
  const story = map.stories.find((one) => one.id === focus.story);
  nodes.picked.textContent = story?.story ?? (focus.place ? nameOf(focus.place) : 'Whole app');
  nodes.pickMenu.toggleAttribute('data-lacks', lacks.length > 0 || map.stories.some(flagged));
  nodes.lacks.replaceChildren(...lacks.flatMap((one, n) => (n === 0 ? [one] : [' · ', one])));
  nodes.lacks.hidden = lacks.length === 0;
  nodes.variants.replaceChildren(...[targetSeg(), schemeSeg()].filter(Boolean));
  showLayers(focus);
  nodes.capture.lastElementChild.replaceChildren(...captureRows(state, redraw));
  drawDock(focus);
}

const section = (title, count, ...rows) =>
  rows.length > 0
    ? [h('h3', {}, title, count === null ? null : h('small', {}, String(count))), h('ul', {}, ...rows)]
    : [];

function featureRows(features, focus) {
  const { map } = view;
  return features.map((feature) => {
    const [story, step] = (feature.at ?? '').split('/');
    const index = map.stories.find((one) => one.id === story)?.steps.findIndex((one) => one.id === step) ?? -1;
    const text =
      index === -1
        ? h('span', {}, feature.feature, feature.gap ? h('small', {}, feature.gap) : null)
        : h('a', { href: hashOf({ ...focus, story, step: index }, map) }, feature.feature);
    return h('li', { 'data-shown': index !== -1 }, text);
  });
}

function seeDesign(focus, map) {
  petSees('design', designContext(focus, map));
}

function variantsSide(story) {
  const gap = gapOf(view.status, story.id);
  if (!gap) {
    return null;
  }
  const running = Boolean(view.status?.running);
  const again = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'recapture-story', disabled: running },
    running ? 'Capturing…' : 'Re-capture this story in every variant',
  );
  const lines = [
    gap.fix ? `Captured apart: ${gapLine(gap)}.` : null,
    gap.ask ? `Needs a change: ${askLine(gap)}.` : null,
  ].filter(Boolean);
  return h(
    'section',
    { class: 'banner dz-variants', 'data-state': 'variants' },
    ...lines.map((line) => h('p', { class: 'dz-state', 'data-state': 'variants' }, line)),
    h(
      'div',
      { class: 'dz-acts' },
      gap.fix ? runFrom(again, [story.id], view.redraw) : null,
      gap.ask ? askButton([gap], 'Ask Delamain to fix it') : null,
    ),
  );
}

function divergeSide(story, step) {
  const found = divergencesOf({
    stories: [{ ...story, steps: [step, ...story.steps.filter((one) => one.behind === step.id)] }],
  });
  if (found.length === 0) {
    return null;
  }
  const seed = divergeSeed(found, { target: targetName(), first: firstName() });
  return h(
    'p',
    {},
    h('a', { class: 'button', href: planHref(seed), 'data-act': 'plan-diverged-step' }, 'Plan the fix of this'),
    ' ',
    h('span', { class: 'dz-note' }, divergeLine(found[0])),
  );
}

const wholeHref = (focus) => hashOf({ ...focus, story: null, place: null }, view.map);

const listOf = (rows) => (rows.length > 0 ? [h('ul', {}, ...rows)] : []);

function storySide(story, focus) {
  const { map } = view;
  const names = new Map(map.places.map((one) => [one.id, one.name]));
  const step = story.steps[focus.step];
  const state = step.state ?? 'walked';
  const said = {
    none: `Not on ${targetName()}: ${step.why}`,
    failed: `Not walked on ${targetName()}: the capture stopped here. ${step.why ?? ''}`,
    unreached: step.behind
      ? `Not walked on ${targetName()}: it comes after a step ${targetName()} cannot do.`
      : `Not walked on ${targetName()}: a step before it stopped the capture.`,
    diverged: `${targetName()} cannot do this: ${step.why}`,
  }[state];
  const now = h(
    'div',
    { class: 'dz-now' },
    said
      ? h('p', { class: 'dz-state', 'data-state': state === 'unreached' && step.behind ? 'none' : state }, said)
      : null,
    state === 'diverged' ? divergeSide(story, step) : null,
    step.here.length > 0 ? h('p', { class: 'dz-note' }, `With no change of place: ${step.here.join(', ')}`) : null,
    h(
      'a',
      { href: `/journeys/${story.base ?? story.id}/index.html#${step.id}`, target: '_blank', rel: 'noopener' },
      'Open the frame and its notes',
    ),
  );
  return [
    boxHead(story.story, {
      mark: CATEGORY_ICONS[story.category] ?? 'stories',
      href: wholeHref(focus),
      off: 'Whole app (Esc)',
    }),
    variantsSide(story),
    h(
      'ul',
      { class: 'dz-steps' },
      ...story.steps.map((one, index) =>
        h(
          'li',
          {},
          h(
            'a',
            {
              class: 'dz-step',
              'data-state': one.state ?? 'walked',
              href: hashOf({ ...focus, step: index }, map),
              title: `${one.action} (${names.get(one.place)})`,
              'aria-current': String(index === focus.step),
            },
            h('i', {}, String(index + 1)),
            h('span', {}, one.action),
          ),
          index === focus.step ? now : null,
        ),
      ),
    ),
  ];
}

const LOGGED = 6;

function freshSide(one) {
  const state = view.status;
  const fresh = state?.freshness;
  const mine = staleOf(fresh).find((p) => p.id === one.id);
  if (!mine) {
    return null;
  }
  const redone = state.running && redoneOf(fresh, state.capture).has(one.id);
  const again = h(
    'button',
    { type: 'button', class: 'primary', 'data-act': 'recapture-place', disabled: state.running },
    redone ? 'Re-capturing…' : `Re-capture its ${plural(mine.stories.length, 'story', 'stories')}`,
  );
  const more = mine.log.length - LOGGED;
  return h(
    'section',
    { class: 'dz-fresh', 'data-state': redone ? 'running' : 'stale' },
    h(
      'p',
      {},
      `This shot is from ${dayOf(fresh.stamp.at)} at `,
      h('code', {}, short(fresh.stamp.commit)),
      '. Since then these commits changed ',
      ...mine.folders.flatMap((folder, n) => [
        n === 0 ? '' : n === mine.folders.length - 1 ? ' and ' : ', ',
        h('code', {}, folderLabel(folder)),
      ]),
      ':',
    ),
    h(
      'ul',
      {},
      ...mine.log
        .slice(0, LOGGED)
        .map((commit) =>
          h('li', {}, h('code', {}, short(commit.sha)), h('span', { title: commit.subject }, commit.subject)),
        ),
      more > 0 ? h('li', {}, h('code', {}), h('span', { class: 'dz-note' }, `and ${more} more`)) : null,
    ),
    mine.files.length > 0
      ? h(
          'details',
          {},
          h(
            'summary',
            {},
            `${plural(mine.files.length, 'file')}: ${mine.files
              .slice(0, 3)
              .map((file) => file.split('/').at(-1))
              .join(', ')}${mine.files.length > 3 ? '…' : ''}`,
          ),
          h(
            'ul',
            {},
            ...mine.files.map((file) => h('li', { class: 'dz-file' }, h('span', { title: file }, folderLabel(file)))),
          ),
        )
      : null,
    h('div', { class: 'dz-acts' }, runFrom(again, mine.stories, view.redraw)),
  );
}

function agreedSide(id) {
  const mark = view.contract?.places.get(id);
  return mark
    ? h(
        'p',
        { class: 'dz-side-agreed' },
        h('b', { 'data-tone': mark.tone }, [mark.word, mark.says].filter(Boolean).join(', ')),
        [mark.note, mark.only].filter(Boolean).join('. '),
      )
    : null;
}

const plainRow = (words) => h('li', {}, words);

function placeSide(one, focus) {
  const { map } = view;
  const names = new Map(map.places.map((p) => [p.id, p.name]));
  const way = (edge, other) =>
    h(
      'li',
      { 'data-shell': edge.shell },
      h(
        'span',
        {},
        [...new Set(edge.uses.map((use) => use.label))].join(' / ') || view.contract?.ways.get(edge.key)?.label,
        h('a', { class: 'dz-tag', href: hashOf({ ...focus, place: other }, map) }, names.get(other)),
      ),
    );
  const out = map.edges.filter((edge) => edge.from === one.id && (focus.shell || !edge.shell));
  const into = map.edges.filter((edge) => edge.to === one.id && (focus.shell || !edge.shell));
  const through = map.stories.filter((story) => story.steps.some((step) => step.place === one.id));
  const shown = one.features.filter((feature) => feature.at).length;
  const old = staleOf(view.status?.freshness).find((each) => each.id === one.id);
  const slow = speedSide(one, focus);
  const gaps = [...new Set(one.gaps.filter((gap) => focus.shell || !gap.shell).map((gap) => gap.label))];
  const storyRow = (story) => {
    const step = story.steps.findIndex((each) => each.place === one.id);
    const href = hashOf({ ...focus, story: story.id, step }, map);
    return h('li', { 'data-category': story.category }, h('a', { href }, story.story));
  };
  const features = listOf(featureRows(one.features, focus));
  return [
    boxHead(one.name, { tag: one.ghost ? 'new' : one.kind, href: wholeHref(focus), off: 'Whole app (Esc)' }),
    agreedSide(one.id),
    old
      ? foldOf(
          view,
          {
            id: 'fresh',
            mark: 'need',
            title: 'Changed since capture',
            count: plural(old.commits, 'commit'),
            tone: 'amber',
          },
          freshSide(one),
        )
      : null,
    foldOf(
      view,
      { id: 'for', mark: 'pass', title: 'What it is for', count: `${shown} of ${one.features.length}` },
      ...features,
    ),
    foldOf(
      view,
      { id: 'done', mark: 'steer', title: 'What is done here', count: one.actions.length },
      ...listOf(one.actions.map(plainRow)),
    ),
    foldOf(
      view,
      { id: 'through', mark: 'stories', title: 'Stories through it', count: through.length },
      ...listOf(through.map(storyRow)),
    ),
    foldOf(
      view,
      { id: 'out', mark: 'leave', title: 'Ways out', count: out.length },
      ...listOf(out.map((edge) => way(edge, edge.to))),
    ),
    foldOf(
      view,
      { id: 'into', mark: 'enter', title: 'Ways in', count: into.length },
      ...listOf(into.map((edge) => way(edge, edge.from))),
    ),
    foldOf(view, { id: 'speed', mark: 'gauge', title: 'Speed', count: slow.count }, ...slow.rows),
    foldOf(
      view,
      { id: 'gaps', mark: 'control', title: 'No story presses', count: gaps.length },
      ...listOf(gaps.map(plainRow)),
    ),
  ];
}

function wholeSide(focus) {
  const bars = focus.shell
    ? view.map.shell.flatMap((part) => section(part.area, null, ...featureRows(part.features, focus)))
    : [];
  const rows = [...(focus.load ? speedWhole(focus) : []), ...bars];
  const layers = {
    mark: 'layers',
    href: hashOf({ ...focus, load: null, shell: false }, view.map),
    off: 'Turn these layers off',
  };
  return rows.length > 0 ? [boxHead('What the map shows', layers), ...rows] : [];
}

function drawSide(focus) {
  const { map, nodes } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  const one = map.places.find((p) => p.id === focus.place);
  const kids = story ? storySide(story, focus) : one ? placeSide(one, focus) : wholeSide(focus);
  const rows = kids.filter(Boolean);
  nodes.side.dataset.category = story?.category ?? '';
  nodes.side.replaceChildren(...rows);
  nodes.side.hidden = rows.length === 0;
  nodes.side.scrollTop = 0;
}

function endClip() {
  film.reel?.parentNode?.removeAttribute('data-playing');
  film.reel?.remove();
  film.bar?.remove();
}

async function move(hash, clip, id) {
  plays += 1;
  const mine = plays;
  const hurried = pending !== null;
  const here = location.hash;
  pending = hash;
  endClip();
  const screen = view.nodes?.cards.get(id)?.querySelector('.dz-screen');
  if (clip?.length > 0 && screen && !hurried && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const images = await Promise.all(
      clip.map(async ({ file }) => {
        const image = new Image();
        image.src = shotOf(file);
        await image.decode().catch(() => null);
        return image;
      }),
    );
    if (mine !== plays) {
      return;
    }
    film.reel ??= h('img', { class: 'dz-reel', alt: '', draggable: 'false' });
    film.bar ??= h('div', { class: 'dz-bar' });
    film.bar.style.width = '0';
    film.reel.src = images[0].src;
    screen.append(film.reel, film.bar);
    screen.dataset.playing = '';
    const total = clip.at(-1).at + HOLD;
    const began = performance.now();
    let shown = 0;
    const played = await new Promise((done) => {
      const tick = () => {
        const now = performance.now() - began;
        if (mine !== plays || now >= total) {
          done(mine === plays);
          return;
        }
        while (shown + 1 < images.length && clip[shown + 1].at <= now) {
          shown += 1;
        }
        film.reel.src = images[shown].src;
        film.bar.style.width = `${(now / total) * 100}%`;
        requestAnimationFrame(tick);
      };
      tick();
    });
    if (!played) {
      return;
    }
  }
  pending = null;
  if (location.hash === here) {
    go(hash);
    await new Promise((done) => setTimeout(done, GLIDE_MS + 150));
  }
  if (mine === plays) {
    endClip();
  }
}

function show(image, shot) {
  image.dataset.shot = shot;
  const loaded = new Image();
  const put = () => {
    if (image.dataset.shot === shot) {
      image.src = loaded.src;
    }
  };
  loaded.src = shotOf(shot);
  loaded.decode().then(put, put);
}

function screens(focus) {
  const { map, nodes } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  const step = story?.steps[focus.step];
  for (const [id, card] of nodes.cards) {
    card.querySelector('.dz-next')?.remove();
    const image = card.querySelector('img');
    const shot = step?.place === id ? step.shot : map.places.find((one) => one.id === id).shot;
    if (image && shot && image.dataset.shot !== shot) {
      show(image, shot);
    }
  }
  const target = nodes.cards.get(step?.place)?.querySelector('img');
  const next = story?.steps[focus.step + 1];
  if (next?.trigger && target) {
    const { x, y, w, h: high } = next.trigger;
    target.after(
      h('button', {
        type: 'button',
        class: 'dz-spot dz-next',
        'data-live': true,
        title: `Next: ${next.action}`,
        'aria-label': `Next step: ${next.action}`,
        style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
      }),
    );
  }
}

const cameraNear = (id, room = ROOM.place) => {
  const rect = rectOf(view.layout, [id]);
  return rect ? framed(rect, { room, most: 2.4 }) : cameraOn([]);
};

function follow(focus, before) {
  const { map } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  if (story) {
    const fresh = before?.story !== story.id && focus.step === 0;
    glideTo(fresh ? home() : cameraNear(story.steps[focus.step].place, ROOM.step), fresh);
  } else if (focus.place) {
    glideTo(cameraNear(focus.place));
  } else if (!before || before.story || before.place) {
    fitAll();
  }
}

const itemsOf = (given) => given.items ?? contractItems(given.impact).story;

const partsOf = (value) => (typeof value === 'function' ? value() : (value ?? [])).filter(Boolean);

function reachLine() {
  const reach = view.contract?.reach;
  if (!reach) {
    return null;
  }
  const { lost, text } = reach;
  const props = { class: lost ? 'banner dz-reach' : 'dz-reach', 'data-size': lost ? 'line' : null };
  return h('p', props, lost ? icon('need') : null, h('span', {}, text));
}

function drawBox(items) {
  const { given, nodes } = view;
  const top = [reachLine(), ...partsOf(given?.top)].filter(Boolean);
  const foot = partsOf(given?.foot);
  const says = given && (given.impact || given.lead || [...items, ...top, ...foot].length > 0);
  const shown = says && (view.on || !given.impact);
  const held = given?.held ?? { at: null };
  const key = shown ? JSON.stringify([given.key, view.variant?.key]) : null;
  if (view.box && key !== null && key === view.boxKey && held.at === view.boxAt) {
    return;
  }
  const old = nodes.box.querySelector('.ct-list')?.scrollTop ?? 0;
  const { title, lead } = given ?? {};
  const box = shown ? contractBox({ title: title ?? 'UX', lead, items, held, pick: pickItem, top, foot }) : null;
  Object.assign(view, { box, boxKey: key, boxAt: held.at });
  nodes.box.replaceChildren(...(box ? [box.el] : []));
  const list = nodes.box.querySelector('.ct-list');
  if (list) {
    list.scrollTop = old;
  }
}

function switchContract(on) {
  Object.assign(view, { on, wide: false });
  view.draw();
  view.nodes.agreed.querySelector('input').focus();
  if (!view.shown.story && !view.shown.place) {
    fitAll();
  }
}

function followPlace(focus, before) {
  if ((before?.place ?? null) === focus.place) {
    return;
  }
  if (focus.place || view.given?.held?.at === `place:${before.place}`) {
    chooseItem(placeItem(focus.place));
  }
}

const seatKey = ({ host }) => (host ? `${host.view}/${host.id}` : ALONE);

function sit(key) {
  if (view.seat === key) {
    return;
  }
  stopAuto();
  plays += 1;
  glides += 1;
  pending = null;
  endClip();
  view.root?.remove();
  Object.assign(view, {
    seat: key,
    root: null,
    map: null,
    shown: null,
    camera: null,
    fitted: true,
    running: false,
    part: 'for',
    given: null,
    contract: null,
    on: true,
    wide: false,
    box: null,
    marked: null,
    aged: null,
  });
}

function draw(el, state, redraw) {
  const route = seatOf();
  const variant = view.data ? variantOf(route.query, view.data) : null;
  view.given = extrasFor('design');
  if (!variant) {
    emptyPage(el, state, redraw);
    return;
  }
  const { given, root, camera, fitted } = view;
  const items = given ? itemsOf(given) : [];
  const { impact = null } = given ?? {};
  const contract = impact && view.on ? contractOn({ data: view.data, variant: variant.key, impact, items }) : null;
  const map = contract?.map ?? view.data.maps[variant.key];
  const added = [...map.places, ...map.edges].filter((one) => one.ghost).map((one) => one.key ?? [one.id, one.name]);
  const shape = JSON.stringify([variant.key, added]);
  const agreedKey = contract ? JSON.stringify([given.key, variant.key]) : null;
  const same = root && variant.key === view.variant?.key;
  const kept = same ? view.shown : null;
  const built = !same || view.shape !== shape;
  view.contract = contract;
  if (built) {
    if (!same) {
      stopAuto();
    }
    view.variant = variant;
    build(el, map);
    view.shape = shape;
    if (same) {
      Object.assign(view, { shown: kept, fitted });
      place(camera);
    }
  }
  const marked = built || agreedKey !== view.agreedKey;
  view.agreedKey = agreedKey;
  if (marked) {
    markCards(contract ?? { places: new Map(), screens: new Map() });
    markWays(contract ?? { ways: new Map() });
  }
  view.nodes.stage.toggleAttribute('data-contract', contract?.ids.length > 0);
  view.nodes.agreed.hidden = !impact;
  view.nodes.agreed.querySelector('input').checked = view.on;
  const focus = focusOf(route, view.map);
  const before = view.shown;
  const moved = JSON.stringify(focus) !== JSON.stringify(before);
  const repainted = moved || marked;
  view.shown = focus;
  if (!seated()) {
    seeDesign(focus, view.map);
  }
  if (before && before.story !== focus.story) {
    stopAuto();
  }
  view.head = () => drawHead(view.shown, state, redraw);
  view.draw = () => draw(el, state, redraw);
  view.redraw = redraw;
  view.status = state;
  seeDraft();
  view.head();
  drawBox(contract?.items ?? items);
  followPlace(focus, before);
  outline(contract?.items.find((one) => one.key === given.held?.at) ?? null);
  freshen(state, redraw, repainted);
  if (repainted) {
    speed(focus);
    paint(focus);
    drawRail(focus);
    drawSide(focus);
    screens(focus);
  }
  if (moved) {
    follow(focus, before);
  }
}

export async function render(el, _model, nav) {
  clearTimeout(timer);
  turns += 1;
  const mine = turns;
  const redraw = nav?.redraw ?? (() => void render(el, null, nav));
  const began = seatOf();
  const key = seatKey(began);
  const here = () => seatOf().view === began.view && seatKey(seatOf()) === key;
  sit(key);
  if (view.root && view.root.parentNode !== el) {
    el.replaceChildren(view.root);
  }
  const state = await status();
  if (mine !== turns || !here()) {
    return;
  }
  paintCapture(state);
  if (!view.data || !view.variant || view.at !== state.at) {
    const data = state.report ? await readMap(state.at) : null;
    const perf = state.perf ? await readPerf() : null;
    if (mine !== turns || !here()) {
      return;
    }
    Object.assign(view, { at: state.at, data: data?.maps ? data : null, variant: null, root: null, perf });
  }
  draw(el, state, redraw);
  if (state.running || state.run?.status === 'running') {
    timer = setTimeout(() => {
      if (el.isConnected && here()) {
        redraw();
      }
    }, POLL);
  }
}
