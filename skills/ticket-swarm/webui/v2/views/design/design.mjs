import { h, s } from '../../shell/dom.mjs';
import { parseHash } from '../../shell/router.mjs';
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
  runningLine,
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
import { petAsk } from '../../shell/pet.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { divergeLine, divergeSeed, divergeWords, divergencesOf, planHref } from './design-diverge.mjs';
import { walkFailed, walkNotes } from './design-walk.mjs';
import { captureBox, paintCapture } from './design-run.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { petSees } from '../../shell/pet-context.mjs';

const REPORT = '/journeys/index.html';
const POLL = 2000;
const GLIDE_MS = 450;
const WHEEL = 0.0015;
const MOST = 2.5;
const SLIP = 4;
const FAR = 0.5;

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
    const total = view.map?.stories.length ?? 0;
    const { what, how } = runningLine(state.capture, total);
    return h(
      'span',
      { class: 'dz-age', 'data-state': 'running' },
      h('i', { class: 'spinner', 'aria-hidden': 'true' }),
      h('span', {}, what, how ? h('span', { class: 'dz-sub' }, ` ${how}`) : null),
    );
  }
  if (mode === 'none') {
    return h('span', { class: 'dz-note' }, state.at ? `Captured ${new Date(state.at).toLocaleString()}.` : '');
  }
  const when = fresh?.stamp?.at ?? state.at;
  const captured = ['Captured ', agoOf(when)];
  if (mode === 'unknown') {
    return h(
      'span',
      { class: 'dz-age', 'data-state': 'unknown' },
      stateMark('needs', 'Age unknown'),
      h(
        'span',
        {},
        ...captured,
        fresh?.stamp ? [' at ', h('code', {}, short(fresh.stamp.commit))] : [],
        ' · age unknown',
      ),
    );
  }
  const at = [' at ', h('code', {}, short(fresh.stamp.commit))];
  if (mode === 'fresh') {
    return h(
      'span',
      { class: 'dz-age', 'data-state': 'fresh' },
      stateMark('done', 'Up to date'),
      h('span', {}, ...captured, ...at, ' · up to date'),
    );
  }
  const stale = staleOf(fresh);
  const mark = h(
    'a',
    { href: '#', 'data-act': 'mark-stale', title: 'Show them on the map' },
    `${plural(stale.length, 'place')} changed`,
  );
  mark.addEventListener('click', (e) => {
    e.preventDefault();
    glideTo(cameraOn(stale.map((one) => one.id)));
  });
  return h(
    'span',
    { class: 'dz-age', 'data-state': 'stale' },
    stateMark('needs', 'Changed since'),
    h('span', {}, ...captured, ...at, ` · ${plural(fresh.commitsSince, 'commit')} since, `, mark),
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

const HIDDEN = 'webui.design.fresh-hidden';
const hiddenFor = () => globalThis.localStorage?.getItem(HIDDEN) ?? null;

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

function banner(state, redraw) {
  const mode = freshMode(state);
  const fresh = state.freshness;
  if ((mode !== 'stale' && mode !== 'unknown') || hiddenFor() === hideKey(fresh)) {
    return null;
  }
  const close = h(
    'button',
    { type: 'button', class: 'dz-x', 'aria-label': 'Hide until the next commit', title: 'Hide until the next commit' },
    '×',
  );
  let text;
  let acts;
  if (mode === 'stale') {
    const words = staleWords(fresh, nameOf, kindOf);
    const ids = staleOf(fresh).map((one) => one.id);
    const showAll = h('button', { type: 'button', 'data-act': 'show-stale' }, `Show the ${words.count}`);
    showAll.addEventListener('click', () => glideTo(cameraOn(ids)));
    text = [
      h('b', {}, 'This map may be out of date.'),
      ` ${words.commits} landed since it was captured at `,
      h('code', {}, words.at),
      `, and ${words.count} of its places changed: ${words.names}.`,
      h(
        'p',
        {},
        `Their shots show the app as it was on ${words.day}. Capture the screens again to update them (a few minutes).`,
      ),
    ];
    const again = h('button', { type: 'button', class: 'primary', 'data-act': 'recapture' }, 'Capture the screens');
    acts = [showAll, runFrom(again, fresh.stale, redraw)];
  } else {
    text = [
      h('b', {}, 'This map may be out of date.'),
      fresh?.stamp
        ? [' It was captured at ', h('code', {}, short(fresh.stamp.commit)), ', a commit git cannot read here,']
        : ' It was captured before captures were stamped,',
      ' so the Design view cannot tell which places changed since.',
      h('p', {}, 'Capture the screens once to update every story (a few minutes).'),
    ];
    acts = [
      runFrom(
        h('button', { type: 'button', class: 'primary', 'data-act': 'recapture' }, 'Capture the screens'),
        [],
        redraw,
      ),
    ];
  }
  const el = h(
    'div',
    { class: 'banner dz-banner', role: 'status', 'data-state': mode },
    h('div', { class: 'dz-text' }, ...text.flat()),
    h('div', { class: 'dz-acts' }, ...acts, close),
  );
  close.addEventListener('click', () => {
    globalThis.localStorage?.setItem(HIDDEN, hideKey(fresh));
    el.remove();
  });
  return el;
}

const VARIANTS_HIDDEN = 'webui.design.variants-hidden';

function askButton(gaps, label) {
  const el = h(
    'button',
    { type: 'button', 'data-act': 'ask-delamain', title: 'Opens the chat with the stories and what failed' },
    label,
  );
  el.addEventListener('click', () => petAsk(askPrompt(gaps)));
  return el;
}

function variantsBanner(state, redraw) {
  const words = variantsWords(state);
  if (state.running || (words.count === 0 && words.asked === 0)) {
    return null;
  }
  const key = variantsKey(state);
  if (globalThis.localStorage?.getItem(VARIANTS_HIDDEN) === key) {
    return null;
  }
  const close = h(
    'button',
    {
      type: 'button',
      class: 'dz-x',
      'aria-label': 'Hide until the next capture',
      title: 'Hide until the next capture',
    },
    '×',
  );
  const text = [
    h('b', {}, words.title),
    words.count > 0
      ? [
          ' The four variants of a story should be captured together; these were not, so the map shows other paths in them.',
          ...words.lines.map((one) => h('p', {}, h('b', {}, `${one.name}: `), one.line)),
          words.more > 0 ? h('p', { class: 'dz-note' }, `and ${words.more} more`) : null,
        ]
      : null,
    words.asked > 0
      ? [
          h(
            'p',
            { class: 'dz-note' },
            words.count > 0
              ? 'These need a change of the story or the app; capturing again will not fix them:'
              : ' Capturing again does not fix this: the story or the app needs a change.',
          ),
          ...words.asks.map((one) => h('p', {}, h('b', {}, `${one.name}: `), one.line)),
          words.askMore > 0 ? h('p', { class: 'dz-note' }, `and ${words.askMore} more`) : null,
        ]
      : null,
  ];
  const acts = [];
  if (words.count > 0) {
    const again = h(
      'button',
      { type: 'button', class: 'primary', 'data-act': 'recapture-variants' },
      `Re-capture the ${plural(words.count, 'story', 'stories')}`,
    );
    acts.push(runFrom(again, redoOf(state), redraw));
  }
  if (words.asked > 0) {
    acts.push(askButton(askedOf(state), 'Ask Delamain to fix them'));
  }
  const el = h(
    'div',
    { class: 'banner dz-banner dz-variants', role: 'status', 'data-state': 'variants' },
    h('div', { class: 'dz-text' }, ...text.flat().filter(Boolean)),
    h('div', { class: 'dz-acts' }, ...acts, close),
  );
  close.addEventListener('click', () => {
    globalThis.localStorage?.setItem(VARIANTS_HIDDEN, key);
    el.remove();
  });
  return el;
}

const DIVERGE_HIDDEN = 'webui.design.diverge-hidden';

const divergeKey = (found) => `${view.variant?.target}|${found.map((one) => one.key).join(',')}`;

const firstName = () => view.data.kinds.find((kind) => kind.target)?.name ?? 'the first screen';

function divergeBanner() {
  const found = divergencesOf(view.map);
  if (found.length === 0 || globalThis.localStorage?.getItem(DIVERGE_HIDDEN) === divergeKey(found)) {
    return null;
  }
  const words = divergeWords(found, targetName());
  const seed = divergeSeed(found, { target: targetName(), first: firstName() });
  const close = h(
    'button',
    {
      type: 'button',
      class: 'dz-x',
      'aria-label': 'Hide until the next capture',
      title: 'Hide until the next capture',
    },
    '×',
  );
  const el = h(
    'div',
    { class: 'banner dz-banner dz-variants', role: 'status', 'data-state': 'diverged', 'data-banner': 'diverged' },
    h(
      'div',
      { class: 'dz-text' },
      h('b', {}, words.title),
      ' The walk could not press these on this screen. This is a difference in the app, not a capture to run again.',
      ...words.lines.map((one) => h('p', {}, h('b', {}, `${one.name}: `), one.line)),
      words.more > 0 ? h('p', { class: 'dz-note' }, `and ${words.more} more`) : null,
    ),
    h(
      'div',
      { class: 'dz-acts' },
      h(
        'a',
        {
          class: 'button primary',
          href: planHref(seed),
          'data-act': 'plan-diverged',
          title: 'Open a new feature with this written as the idea. Nothing is created until you send it.',
        },
        `Plan the fix of ${plural(found.length, 'thing')}`,
      ),
      close,
    ),
  );
  close.addEventListener('click', () => {
    globalThis.localStorage?.setItem(DIVERGE_HIDDEN, divergeKey(found));
    el.remove();
  });
  return el;
}

const WALK_HIDDEN = 'webui.design.walk-hidden';

function walkBanner(found) {
  const failed = walkFailed(found);
  const notes = failed ? [] : walkNotes(found);
  if ((!failed && notes.length === 0) || globalThis.localStorage?.getItem(WALK_HIDDEN) === found.at) {
    return null;
  }
  const tone = failed ? failed.tone : ['red', 'amber', 'blue'].find((one) => notes.some((note) => note.tone === one));
  const text = failed
    ? [h('b', {}, failed.title), h('p', {}, failed.text)]
    : [
        h('b', {}, `The walk of the app found ${plural(notes.length, 'thing')} to know.`),
        ...notes.map((note) => h('p', { 'data-tone': note.tone }, h('b', {}, note.title), ` ${note.text}`)),
      ];
  const close = h(
    'button',
    { type: 'button', class: 'dz-x', 'aria-label': 'Hide until the next walk', title: 'Hide until the next walk' },
    '×',
  );
  const el = h(
    'div',
    { class: 'banner dz-banner dz-walk', role: failed ? 'alert' : 'status', 'data-tone': tone },
    h('div', { class: 'dz-text' }, ...text),
    h('div', { class: 'dz-acts' }, close),
  );
  close.addEventListener('click', () => {
    globalThis.localStorage?.setItem(WALK_HIDDEN, found.at);
    el.remove();
  });
  return el;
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
  const key = JSON.stringify([
    state.freshness,
    state.capture,
    state.running,
    hiddenFor(),
    state.walk,
    variantsKey(state),
    globalThis.localStorage?.getItem(VARIANTS_HIDDEN),
    divergeKey(divergencesOf(view.map)),
    globalThis.localStorage?.getItem(DIVERGE_HIDDEN),
  ]);
  if (nodes.fresh === key) {
    return;
  }
  const first = nodes.fresh === undefined;
  nodes.fresh = key;
  nodes.stage.querySelector('.dz-banners')?.remove();
  const shown = [banner(state, redraw), variantsBanner(state, redraw), divergeBanner(), walkBanner(state.walk)].filter(
    Boolean,
  );
  if (shown.length > 0) {
    nodes.stage.append(h('div', { class: 'dz-banners' }, ...shown));
  }
  staleMarks(state);
  if (!moved && !first) {
    drawSide(view.shown);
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
  el.replaceChildren(
    h(
      'section',
      { class: 'design' },
      h(
        'header',
        { class: 'dz-head' },
        h('h1', {}, 'Design'),
        h('span', { class: 'dz-fill' }),
        ...runBar(state, redraw),
      ),
      captureBox(),
      walkBanner(state.walk) ?? text,
    ),
  );
  Object.assign(view, { root: null, map: null });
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

function cameraOn(ids) {
  const all = [...view.layout.places.keys()];
  const rect = rectOf(view.layout, ids.length > 0 ? ids : all) ?? rectOf(view.layout, all);
  return rect ? frameCamera(rect, viewport()) : { x: 0, y: 0, scale: 1 };
}

const fitAll = () => glideTo(cameraOn([]), true);

function listen(stage) {
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { left, top } = stage.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const next = zoomAt(view.camera, { x: e.clientX - left, y: e.clientY - top }, Math.exp(-delta * WHEEL));
      if (next.scale <= MOST) {
        glides += 1;
        view.fitted = false;
        place(next);
      }
    },
    { passive: false },
  );
  let from = null;
  let press = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && !e.target.closest('a, button')) {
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
      glides += 1;
      view.fitted = false;
      place({ x: x + e.clientX - from.x, y: y + e.clientY - from.y, scale });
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
  stage.addEventListener('fit', fitAll);
  new ResizeObserver(() => {
    if (view.fitted && view.root?.isConnected && view.camera) {
      glides += 1;
      place(cameraOn([]));
    }
  }).observe(stage);
}

function pick(id) {
  const { map, shown } = view;
  const story = map.stories.find((one) => one.id === shown.story);
  if (story) {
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
    if (mine !== auto.turn || (auto.at && location.hash !== auto.at)) {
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
  const focus = view.root?.isConnected ? focusOf(parseHash(pending ?? location.hash), view.map) : null;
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

const targetName = () => view.data.kinds.find((kind) => kind.id === view.variant.target)?.name ?? view.variant.target;

const walkedOf = (one) => `${one.controls - one.gaps.length} of ${one.controls} controls walked`;

function placeCard(one, rect, map) {
  const shown = one.features.filter((feature) => feature.at).length;
  const out = map.edges.filter((edge) => edge.from === one.id && !edge.shell).length;
  const facts = one.absent
    ? [`Not reached on ${targetName()}`]
    : [
        one.features.length > 0 ? `${shown} of ${one.features.length} features shown` : null,
        one.controls > 0 ? walkedOf(one) : null,
        out > 0 ? `${out} ${out === 1 ? 'way' : 'ways'} out` : null,
      ].filter(Boolean);
  return h(
    'figure',
    {
      class: 'dz-place',
      'data-id': one.id,
      'data-kind': one.kind,
      'data-absent': Boolean(one.absent),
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
      ...(one.gaps ?? []).map(gapBox),
      ...(one.spots ?? []).map((spot, n) => spotButton(spot, n, map)),
    ),
    h(
      'figcaption',
      { class: 'dz-bubble' },
      h('span', { class: 'dz-nums' }),
      h('b', {}, one.name),
      h('em', {}, one.kind),
      h('small', {}, facts.join(' · ')),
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
    return [];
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
  return [
    h('h3', {}, `Speed on ${titled(load)}`, mine.pressed > 0 ? h('small', {}, `${mine.pressed} pressed`) : null),
    h('p', { class: 'dz-note' }, said.join(' ')),
    mine.problems.length > 0 ? h('ul', {}, ...pressRows(mine.problems)) : null,
  ];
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
    h('h3', {}, `Speed on ${titled(load)}`, h('small', {}, `${rows.length} of ${view.map.places.length} places`)),
    h(
      'p',
      { class: 'dz-note' },
      rows.length > 0 ? `${when} These places have a number over its budget:` : `${when} Every place is in its budget.`,
    ),
    rows.length > 0 ? h('ul', {}, ...rows) : null,
  ];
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
    class: 'dz-find',
    placeholder: 'Find a story, a place or an action',
    'aria-label': 'Find a story, a place or an action',
  });
  const list = h('div', { class: 'dz-list' });
  const side = h('aside', { class: 'dz-side', 'aria-label': 'What is singled out' });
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
    { class: 'design' },
    head,
    h('div', { class: 'dz-body' }, h('aside', { class: 'dz-rail', 'aria-label': 'Stories' }, find, list), stage, side),
  );
  el.replaceChildren(root);
  Object.assign(view, {
    root,
    map,
    layout,
    camera: null,
    shown: null,
    nodes: { head, find, list, side, stage, world, ways, cards },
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
    way.words.textContent = lit.words.get(edge.key) ?? wordsOf(edge);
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

function drawRail(focus) {
  const { map, nodes } = view;
  const found = findStories(map, nodes.find.value);
  nodes.list.replaceChildren(
    ...map.categories.flatMap((category) => {
      const stories = found.filter((story) => story.category === category.id);
      if (stories.length === 0) {
        return [];
      }
      return [
        h('h2', { 'data-category': category.id }, category.name, h('small', {}, String(stories.length))),
        ...stories.map((story) => {
          const on = story.id === focus.story;
          const places = new Set(story.steps.map((step) => step.place)).size;
          const { steps, walked, none, broken, diverged } = walkOf(story);
          const facts = [
            walked === steps ? `${steps} steps` : `${walked} of ${steps} steps`,
            `${places} ${places === 1 ? 'place' : 'places'}`,
          ];
          const lacks = [
            broken > 0 ? h('small', { 'data-state': 'failed' }, `${broken} not walked on ${targetName()}`) : null,
            diverged > 0
              ? h('small', { 'data-state': 'diverged' }, `${diverged} not reachable on ${targetName()}`)
              : null,
            story.none
              ? h('small', { 'data-state': 'none' }, `Not on ${targetName()}: ${story.none}`)
              : none > 0
                ? h('small', { 'data-state': 'none' }, `${none} not on ${targetName()}`)
                : null,
          ];
          const gap = gapOf(view.status, story.id);
          return h(
            'a',
            {
              class: 'dz-story',
              href: on ? hashOf({ ...focus, story: null }, map) : hashOf({ ...focus, story: story.id, step: 0 }, map),
              title: story.about,
              'aria-current': String(on),
            },
            story.story,
            h('small', {}, facts.join(' · ')),
            ...lacks,
            gap
              ? h(
                  'small',
                  {
                    'data-state': 'variants',
                    title: [gap.fix ? gapLine(gap) : null, gap.ask ? askLine(gap) : null].filter(Boolean).join(' · '),
                  },
                  gap.fix ? 'Variants captured apart' : 'Needs a change to be walked',
                )
              : null,
          );
        }),
      ];
    }),
    ...(found.length === 0 ? [h('p', { class: 'dz-note' }, 'No story has these words.')] : []),
  );
}

function button(label, name, act, disabled = false) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name, disabled }, label);
  el.addEventListener('click', act);
  return el;
}

function drawHead(focus, state, redraw) {
  const { map, nodes } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  const shell = h('input', { type: 'checkbox', checked: focus.shell });
  shell.addEventListener('change', () => go(hashOf({ ...focus, shell: shell.checked }, map)));
  const spots = h('input', { type: 'checkbox', checked: focus.spots });
  spots.addEventListener('change', () => go(hashOf({ ...focus, spots: spots.checked }, map)));
  const pause = h('input', {
    type: 'number',
    class: 'dz-pause',
    min: '0',
    step: '100',
    value: String(auto.pause),
    'aria-label': 'Pause between two steps, in ms',
    title: 'Pause between two steps, in ms',
  });
  pause.addEventListener('input', () => {
    auto.pause = Math.max(0, Number(pause.value) || 0);
  });
  const { kinds, schemes, maps } = view.data;
  const { target, scheme } = view.variant;
  const first = kinds.find((kind) => kind.target)?.id;
  const pickOf = (name, id, base) => () => go(hashOf({ ...focus, [name]: id === base ? null : id }, map));
  const behind = behindOf(view.status);
  const seg = (label, name, on, act, disabled = false, late = 0) => {
    const el = button(
      label,
      late > 0 ? `${name}. ${plural(late, 'story', 'stories')} captured earlier than the others` : name,
      act,
      disabled,
    );
    el.setAttribute('aria-pressed', String(on));
    if (late > 0) {
      el.setAttribute('data-gap', String(late));
    }
    return el;
  };
  const targets = h(
    'span',
    { class: 'seg', role: 'group', 'aria-label': 'Target' },
    ...kinds.map((kind) => {
      const captured = schemes.some((one) => maps[`${kind.id}-${one}`]);
      const title = !kind.target
        ? `${kind.name}: not a target of this app`
        : captured
          ? `The app on ${kind.name}`
          : `${kind.name}: not captured yet`;
      const late = schemes.reduce((sum, one) => Math.max(sum, behind.get(`${kind.id}-${one}`) ?? 0), 0);
      return seg(
        kind.name,
        title,
        kind.id === target,
        pickOf('target', kind.id, first),
        !kind.target || !captured,
        late,
      );
    }),
  );
  const colours = h(
    'span',
    { class: 'seg', role: 'group', 'aria-label': 'Colour scheme' },
    ...schemes.map((one) =>
      seg(
        one[0].toUpperCase() + one.slice(1),
        maps[`${target}-${one}`] ? `The ${one} scheme` : `The ${one} scheme: not captured yet`,
        one === scheme,
        pickOf('scheme', one, schemes[0]),
        !maps[`${target}-${one}`],
        behind.get(`${target}-${one}`) ?? 0,
      ),
    ),
  );
  const timed = loadsOf(view.perf);
  const load = loadOf({ load: focus.load }, view.perf);
  const loads = h(
    'span',
    { class: 'seg', role: 'group', 'aria-label': 'Load' },
    ...timed.names.map((id) => {
      const have = timed.have.includes(id);
      const title = have
        ? `The speed of the app on the ${id} repo`
        : `${titled(id)}: not timed yet (npm run bench:webui -- --scene ${id})`;
      return seg(titled(id), title, id === load, pickOf('load', id, timed.have[0]), !have);
    }),
  );
  const broken = map.stories.reduce((sum, one) => sum + walkOf(one).broken, 0);
  const firstBroken = map.stories.find((one) => walkOf(one).broken > 0);
  const none = map.stories.reduce((sum, one) => sum + walkOf(one).none, 0);
  const diverged = divergencesOf(map).length;
  const lacks = [
    map.absent?.places > 0 ? `${map.absent.places} ${map.absent.places === 1 ? 'place' : 'places'}` : null,
    map.absent?.ways > 0 ? `${map.absent.ways} ${map.absent.ways === 1 ? 'way' : 'ways'}` : null,
  ].filter(Boolean);
  const gaps = [
    lacks.length > 0 ? `${lacks.join(' and ')} not reached on ${targetName()}` : null,
    none > 0 ? `${none} ${none === 1 ? 'step' : 'steps'} not on ${targetName()}` : null,
    diverged > 0 ? `${plural(diverged, 'thing')} ${targetName()} cannot do` : null,
    broken > 0
      ? h(
          'a',
          {
            href: hashOf({ ...focus, story: firstBroken.id, step: 0 }, map),
            title: 'Open the first story with steps not walked: why, and what to do about it',
          },
          `${broken} ${broken === 1 ? 'step' : 'steps'} not walked`,
        )
      : null,
  ].filter(Boolean);
  const crumbs = story
    ? [
        h('a', { href: hashOf({ ...focus, story: null }, map) }, 'Whole app'),
        h('span', { class: 'dz-note' }, '›'),
        h('b', {}, story.story),
        h('span', { class: 'dz-note' }, `${focus.step + 1} of ${story.steps.length}`),
        button('←', 'Step back (Left)', () => walk(-1), !stepHash(focus, map, -1)),
        button('→', 'Next step (Right)', () => walk(1), !stepHash(focus, map, 1)),
        auto.on
          ? button('Pause', 'Stop the walk', stopAuto)
          : button('Play', 'Walk the story to its end, each step with its clip', () => void autoplay()),
        h('label', { class: 'dz-shell' }, pause, 'ms'),
        button('Whole path', 'Show the whole path', () => glideTo(cameraOn(pathPlaces(story, map)))),
      ]
    : [
        h(
          'span',
          { class: 'dz-note' },
          [
            plural(map.places.length, 'place'),
            plural(map.edges.length, 'way'),
            plural(map.stories.length, 'story', 'stories'),
          ].join(' · '),
        ),
        button('Fit', 'Fit (0)', fitAll),
      ];
  nodes.head.replaceChildren(
    h('h1', {}, 'Design'),
    targets,
    colours,
    loads,
    ...crumbs,
    ...(gaps.length > 0
      ? [h('span', { class: 'dz-lacks' }, ...gaps.flatMap((one, n) => (n === 0 ? [one] : [' · ', one])))]
      : []),
    h(
      'label',
      { class: 'dz-shell', title: 'The ways and the controls of the bars of every view: grey, the ways dashed' },
      shell,
      'Shell',
    ),
    h(
      'label',
      {
        class: 'dz-shell',
        title: 'A box over each control: one a story presses, one of the shell (grey), one no story presses (dashed)',
      },
      spots,
      'Controls',
    ),
    h('span', { class: 'dz-fill' }),
    h('a', { class: 'dz-note', href: REPORT, target: '_blank', rel: 'noopener' }, 'Coverage report'),
    ...runBar(state, redraw),
  );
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
  const names = new Map(map.places.map((one) => [one.id, one.name]));
  const story = map.stories.find((one) => one.id === focus.story);
  const step = story?.steps[focus.step];
  if (step) {
    petSees('design', {
      title: `UX: ${story.story ?? story.id}, step ${focus.step + 1}`,
      lines: [
        `Journey: ${story.story ?? story.id}`,
        `Step ${focus.step + 1} of ${story.steps.length}: ${step.action}`,
        `Place: ${names.get(step.place) ?? step.place}`,
        step.caption ? `Caption: ${step.caption}` : null,
        step.state && step.state !== 'walked' ? `State: ${step.state}` : null,
      ].filter(Boolean),
    });
    return;
  }
  const spot = focus.place ? names.get(focus.place) : null;
  petSees('design', {
    title: spot ? `UX: ${spot}` : 'UX: the journey map',
    lines: [
      spot ? `The owner looks at the place ${spot} on the UX map.` : 'The owner looks at the whole UX map.',
      `${map.places.length} places, ${map.stories.length} journeys.`,
    ],
  });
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
  return [
    variantsSide(story),
    h('h2', {}, `${focus.step + 1}. ${step.action}`),
    h('p', { class: 'dz-note' }, `In ${names.get(step.place)}`),
    said
      ? h('p', { class: 'dz-state', 'data-state': state === 'unreached' && step.behind ? 'none' : state }, said)
      : null,
    state === 'diverged' ? divergeSide(story, step) : null,
    step.shot ? h('img', { class: 'dz-shot', src: shotOf(step.shot), alt: step.caption }) : null,
    h('p', {}, step.caption),
    step.here.length > 0 ? h('p', { class: 'dz-note' }, `With no change of place: ${step.here.join(', ')}`) : null,
    h(
      'p',
      {},
      h(
        'a',
        { href: `/journeys/${story.base ?? story.id}/index.html#${step.id}`, target: '_blank', rel: 'noopener' },
        'Open the frame, with its notes and its clip',
      ),
    ),
    ...section(
      'The steps',
      story.steps.length,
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
              'aria-current': String(index === focus.step),
            },
            h('i', {}, String(index + 1)),
            h('span', {}, one.action, h('small', {}, names.get(one.place))),
          ),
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
    { class: 'banner dz-fresh', 'data-state': redone ? 'running' : 'stale' },
    h(
      'h3',
      {},
      'Changed since capture',
      h('small', {}, `${plural(mine.commits, 'commit')} · ${plural(mine.files.length, 'file')}`),
    ),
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

function freshWhole(focus) {
  const stale = staleRanked(view.status?.freshness, kindOf);
  if (stale.length === 0) {
    return [];
  }
  return [
    h(
      'h3',
      { class: 'dz-fresh-head' },
      'Changed since capture',
      h('small', {}, `${stale.length} of ${view.map.places.length} places`),
    ),
    h(
      'ul',
      { class: 'dz-fresh-list' },
      ...stale.map((one) =>
        h(
          'li',
          { class: 'dz-slow', 'data-state': 'stale' },
          h('a', { href: hashOf({ ...focus, place: one.id }, view.map) }, nameOf(one.id)),
          h('small', {}, `${plural(one.commits, 'commit')} · ${plural(one.files.length, 'file')}`),
        ),
      ),
    ),
  ];
}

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
        [...new Set(edge.uses.map((use) => use.label))].join(' / '),
        h('a', { class: 'dz-tag', href: hashOf({ ...focus, place: other }, map) }, names.get(other)),
      ),
    );
  const out = map.edges.filter((edge) => edge.from === one.id && (focus.shell || !edge.shell));
  const into = map.edges.filter((edge) => edge.to === one.id && (focus.shell || !edge.shell));
  const through = map.stories.filter((story) => story.steps.some((step) => step.place === one.id));
  const shown = one.features.filter((feature) => feature.at).length;
  return [
    h('h2', {}, one.name, h('span', { class: 'dz-tag' }, one.kind)),
    one.shot ? h('img', { class: 'dz-shot', src: shotOf(one.shot), alt: '' }) : null,
    freshSide(one),
    ...speedSide(one, focus),
    ...section('What it is for', `${shown} of ${one.features.length} shown`, ...featureRows(one.features, focus)),
    ...section('What is done here', one.actions.length, ...one.actions.map((words) => h('li', {}, words))),
    ...section(
      'No story presses',
      `${one.gaps.length} of ${one.controls} controls`,
      ...[...new Set(one.gaps.filter((gap) => focus.shell || !gap.shell).map((gap) => gap.label))].map((words) =>
        h('li', {}, words),
      ),
    ),
    ...section('Ways out', out.length, ...out.map((edge) => way(edge, edge.to))),
    ...section('Ways in', into.length, ...into.map((edge) => way(edge, edge.from))),
    ...section(
      'Stories through it',
      through.length,
      ...through.map((story) =>
        h(
          'li',
          { 'data-category': story.category },
          h(
            'a',
            {
              href: hashOf(
                { ...focus, story: story.id, step: story.steps.findIndex((step) => step.place === one.id) },
                map,
              ),
            },
            story.story,
          ),
        ),
      ),
    ),
  ];
}

function wholeSide(focus) {
  return [
    h('h2', {}, 'The app as its stories go'),
    h(
      'p',
      { class: 'dz-note' },
      'A card is a place of the app: a view, or a panel or a dialog that opens over one. An arrow is a way from one ' +
        'place to another that a story used: it starts at the control that takes it, and has the colour of its group ' +
        'of stories. A thick arrow is used by several stories; a dashed grey one is of the bars of every view.',
    ),
    h(
      'p',
      { class: 'dz-note' },
      'Click a place for what it is for, or a control on its shot to do what it does. Pick a story to single out its ' +
        'path; walk it with the Left and Right keys, or let Play walk it.',
    ),
    ...freshWhole(focus),
    ...speedWhole(focus),
    ...view.map.shell.flatMap((part) => section(part.area, null, ...featureRows(part.features, focus))),
  ];
}

function drawSide(focus) {
  const { map, nodes } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  const one = map.places.find((p) => p.id === focus.place);
  const kids = story ? storySide(story, focus) : one ? placeSide(one, focus) : wholeSide(focus);
  nodes.side.replaceChildren(captureBox(), ...kids.filter(Boolean));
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

const cameraNear = (id, room = 110) => {
  const rect = rectOf(view.layout, [id]);
  return rect ? frameCamera(rect, viewport(), { room, most: 2.4 }) : cameraOn([]);
};

function follow(focus, before) {
  const { map } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  if (story) {
    const fresh = before?.story !== story.id && focus.step === 0;
    glideTo(fresh ? cameraOn(pathPlaces(story, map)) : cameraNear(story.steps[focus.step].place, 200));
  } else if (focus.place) {
    glideTo(cameraNear(focus.place));
  } else if (!before || before.story) {
    fitAll();
  }
}

export async function render(el, _model, nav) {
  clearTimeout(timer);
  turns += 1;
  const mine = turns;
  const redraw = nav?.redraw ?? (() => void render(el, null, nav));
  if (view.root && view.root.parentNode !== el) {
    el.replaceChildren(view.root);
  }
  const state = await status();
  if (mine !== turns) {
    return;
  }
  paintCapture(state);
  const route = nav?.arg === undefined ? parseHash(location.hash) : nav;
  if (!view.root || view.at !== state.at) {
    view.at = state.at;
    const data = state.report ? await readMap(state.at) : null;
    if (mine !== turns) {
      return;
    }
    Object.assign(view, {
      data: data?.maps ? data : null,
      variant: null,
      root: null,
      perf: state.perf ? await readPerf() : null,
    });
    if (mine !== turns) {
      return;
    }
  }
  const variant = view.data ? variantOf(route.query, view.data) : null;
  if (!variant) {
    emptyPage(el, state, redraw);
  } else if (!view.root || variant.key !== view.variant?.key) {
    stopAuto();
    view.variant = variant;
    build(el, view.data.maps[variant.key]);
  }
  if (view.map) {
    const focus = focusOf(route, view.map);
    const before = view.shown;
    const moved = JSON.stringify(focus) !== JSON.stringify(before);
    view.shown = focus;
    seeDesign(focus, view.map);
    if (before && before.story !== focus.story) {
      stopAuto();
    }
    view.head = () => drawHead(view.shown, state, redraw);
    view.redraw = redraw;
    view.status = state;
    view.head();
    freshen(state, redraw, moved);
    if (moved) {
      speed(focus);
      paint(focus);
      drawRail(focus);
      drawSide(focus);
      screens(focus);
      follow(focus, before);
    }
  }
  if (state.running || state.run?.status === 'running') {
    timer = setTimeout(() => {
      if (el.isConnected && location.hash.startsWith('#design')) {
        redraw();
      }
    }, POLL);
  }
}
