// The Design view of Web UI v2: the journeys of the repo as one map. Each place of the app that a journey was in is
// on one canvas once, with each way from one place to another that a journey used; the stories are listed by
// category beside it. A story singled out is a path over the map, walked step by step; a place singled out shows
// what it is for. The map is `GET /journeys/map.json`, which `npm run journeys` writes to `.claude/journeys`;
// `POST /journeys/run` runs the journeys, and while a capture runs the view reads `GET /journeys/status`.
// The speed of the app is on the map too (`design-perf.mjs`): for the load picked in the head, each place has when
// it was ready and the presses that did not answer at once, from `GET /journeys/perf.json` of the Web UI benchmark.
// The route is the focus (`design-focus.mjs`); the camera is no part of it.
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
import { failureOf } from '../../shell/failure.mjs';
import { stateMark } from '../../shell/marks.mjs';

/** The report of the journeys as a page of its own: the coverage and the interactions tables. */
const REPORT = '/journeys/index.html';
/** How often the view reads the status while a capture runs. */
const POLL = 3000;
/** How long the camera glides to a new focus. */
const GLIDE_MS = 450;
/** How much one notch of the wheel zooms, and the most scale of a zoom. */
const WHEEL = 0.0015;
const MOST = 2.5;
/** How far a pointer moves before a press is a drag and no click. */
const SLIP = 4;
/** Under this scale the canvas is far: the names of the places grow, and the words of the ways are left out. */
const FAR = 0.5;

/** What stays between two draws: the page of the map, its camera, and the focus it shows. */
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
  // The maps of every variant, and the one shown.
  data: null,
  variant: null,
  // The speed of every load, and what each place has of the one shown.
  perf: null,
  speed: new Map(),
  // The time of each way for the load shown: how long the press that takes it took to show a change.
  ways: new Map(),
  // The status of the journeys last read, and how to draw the view again: the side reads how fresh the capture is.
  status: null,
  redraw: null,
};
let timer = null;
let turns = 0;
let glides = 0;
/** The move in play: a newer one ends it. `pending` is where it goes when its clip is over. */
let plays = 0;
let pending = null;
/** The one picture and progress line that play a clip, over the shot the move starts from (as the frame board). */
const film = { reel: null, bar: null };
/** How long the last frame of a clip stays. */
const HOLD = 250;
/** The walk that plays by itself: a newer one, or a move by hand, ends it. `pause` is the ms between two steps. */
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

/** The map of the report made at `at`; null when the report has none. */
async function readMap(at) {
  try {
    const response = await fetch(`/journeys/map.json?at=${encodeURIComponent(at ?? '')}`, { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** The speed of each load of the app; null when the benchmark has not run on a scene. */
async function readPerf() {
  try {
    const response = await fetch('/journeys/perf.json', { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Run the journeys: the `stories` named, or every story with none. */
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

/** The name of a place of the capture, on the map shown or from its id. */
const nameOf = (id) => view.map?.places.find((one) => one.id === id)?.name ?? titled(id);
const kindOf = (id) => view.map?.places.find((one) => one.id === id)?.kind;

/** The line of the head on how fresh the capture is: its age and commit, or how far the capture that runs got. */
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

/** The button that runs the journeys, and the line beside it. */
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

/** Where a warning on freshness closed by hand is kept: the capture and HEAD it was closed for. */
const HIDDEN = 'webui.design.fresh-hidden';
const hiddenFor = () => globalThis.localStorage?.getItem(HIDDEN) ?? null;

/** Start a capture of `stories` from a button, and draw the view again; the button says why if it cannot. */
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

/**
 * The banner over the canvas when the map may be out of date: the commits since its capture and the places they
 * changed, or a capture of unknown age. Closed by hand, it stays closed for this capture and HEAD.
 */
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

/** Mark the places of the map that changed since the capture: a dashed frame and a badge, blue while redone. */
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

/**
 * Show how fresh the capture is on the canvas and the side: the banner, the marks of the places that changed, and
 * the side again when what is said of them changed and the focus did not.
 */
function freshen(state, redraw, moved) {
  const { nodes } = view;
  const key = JSON.stringify([state.freshness, state.capture, state.running, hiddenFor()]);
  if (nodes.fresh === key) {
    return;
  }
  const first = nodes.fresh === undefined;
  nodes.fresh = key;
  nodes.stage.querySelector('.dz-banner')?.remove();
  const el = banner(state, redraw);
  if (el) {
    nodes.stage.append(el);
  }
  staleMarks(state);
  if (!moved && !first) {
    drawSide(view.shown);
  }
}

/** The page with no map: no report yet, or one from before the map. */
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
      text,
    ),
  );
  Object.assign(view, { root: null, map: null });
}

/** The size of the canvas on the screen. */
const viewport = () => {
  const { stage } = view.nodes;
  return { width: stage.clientWidth, height: stage.clientHeight };
};

/** Put the world where `camera` says. */
function place(camera) {
  view.camera = camera;
  const { world, stage } = view.nodes;
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  // Words keep about their size on the screen when the canvas is small.
  world.style.setProperty('--dz-grow', String(Math.min(3, Math.max(1, 0.8 / camera.scale))));
  // A way keeps its width on the screen, so that near a shot it hides little of it.
  world.style.setProperty('--dz-thin', String(Math.min(4, 1 / camera.scale)));
  stage.toggleAttribute('data-far', camera.scale < FAR);
}

/** Glide the camera to `to`; at once on the first draw, and for a person who asked for less motion. */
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

/** The camera on the places `ids`; the whole map with none. */
function cameraOn(ids) {
  const all = [...view.layout.places.keys()];
  const rect = rectOf(view.layout, ids.length > 0 ? ids : all) ?? rectOf(view.layout, all);
  return rect ? frameCamera(rect, viewport()) : { x: 0, y: 0, scale: 1 };
}

const fitAll = () => glideTo(cameraOn([]), true);

/** The wheel zooms at the pointer; a drag moves the world; a press with no drag is a click on a place. */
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

/** A click on the place `id`: the step of the story that ends there, or the place singled out (again: let go). */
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

/** End the walk that plays by itself. */
function stopAuto() {
  if (auto.on) {
    auto.on = false;
    auto.turn += 1;
    view.head?.();
  }
}

/** Walk the story singled out to its end by itself: each step with its clip, then a pause. */
async function autoplay() {
  const { map, shown } = view;
  auto.turn += 1;
  const mine = auto.turn;
  Object.assign(auto, { on: true, at: null });
  view.head?.();
  // From its last step, the story starts over.
  if (!stepHash(shown, map, 1)) {
    auto.at = hashOf({ ...shown, step: 0 }, map);
    go(auto.at);
    await wait(GLIDE_MS + auto.pause);
  }
  const next = async () => {
    // The address is no more where the walk left it: the person went elsewhere.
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

/** Walks the story singled out by `by` steps (-1: one back), by hand; false with no story or no such step. */
export function walk(by) {
  stopAuto();
  return Boolean(advance(by));
}

/** The move `by` steps along the story singled out, until the view is there; null with no story or no such step. */
function advance(by) {
  // The address says where the story is: a second key can come before the view has drawn the first.
  // A move in play has not changed the address yet: the story is where that move goes.
  const focus = view.root?.isConnected ? focusOf(parseHash(pending ?? location.hash), view.map) : null;
  const hash = focus ? stepHash(focus, view.map, by) : null;
  if (!hash) {
    return null;
  }
  const steps = view.map.stories.find((one) => one.id === focus.story)?.steps ?? [];
  return move(hash, by === 1 ? steps[focus.step + 1]?.clip : null, steps[focus.step]?.place);
}

const pct = (share) => `${(share * 100).toFixed(2)}%`;

/** A spot of the shot of a place: a control a story used there, as a button over it. */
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

/** A gap of the shot of a place: a control that no story presses. It is drawn with the boxes of the controls. */
function gapBox(gap) {
  const { x, y, w, h: high } = gap.box;
  return h('i', {
    class: 'dz-gap',
    'data-shell': gap.shell,
    title: `${gap.label}: no story presses this`,
    style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
  });
}

/** How many of the controls on the shot of a place the stories press. */
/** The name of the target the map shown is of. */
const targetName = () => view.data.kinds.find((kind) => kind.id === view.variant.target)?.name ?? view.variant.target;

const walkedOf = (one) => `${one.controls - one.gaps.length} of ${one.controls} controls walked`;

/** The card of a place on the canvas: the shot of the app, whole, and the bubble of its details under it. */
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

/** A number of the speed of a place, as a chip in the tone of its state. */
const speedChip = (chip) =>
  h(
    'span',
    { class: 'chip', 'data-fill': 'solid', 'data-tone': SPEED_TONES[chip.state], 'data-state': chip.state },
    chip.text,
  );

/** The mark of a press that did not answer at once, over its control on the shot. */
function pressMark(problem) {
  const { x, y, w, h: high } = problem.box;
  return h('i', {
    class: 'dz-press',
    'data-state': problem.state,
    title: `${problem.label}: ${saidOf(problem)}`,
    style: `left: ${pct(x)}; top: ${pct(y)}; width: ${pct(w)}; height: ${pct(high)}`,
  });
}

/** Put the speed of the load of `focus` on the cards: the chips, the marks of the presses, and the state. */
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

/** The rows of the presses that did not answer at once. */
const pressRows = (problems) =>
  problems.map((p) =>
    h(
      'li',
      { class: 'dz-slow', 'data-state': p.state },
      h('span', {}, p.count > 1 ? `${p.label} (${p.count})` : p.label, p.via ? h('small', {}, `in ${p.via}`) : null),
      h('small', {}, saidOf(p)),
    ),
  );

/** The side of the speed of one place for the load shown; nothing with no number of it. */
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

/** The side of the speed of the whole app for the load shown: the places with a number over its budget. */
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

/** The line of a way, with its words and the room for the marks of the steps that take it. */
function wayLine(edge, line, map) {
  const path = s('path', { d: line.d, 'marker-start': 'url(#dz-dot)', 'marker-end': 'url(#dz-head)' });
  // A way that more stories use is thicker.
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
  // A way of the shell has no colour of a category, but in a story that takes it.
  return { group, path, words, time, marks, category: edge.shell ? null : categoryOf(edge, map) };
}

/** The shapes of the groups of places, under the cards: a soft tint each, with its name. */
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

/** Build the page of `map` in `el`: the head, the list of the stories, the canvas and the side. */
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
      // The dot where a way starts: on the control that takes it.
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
  // The ways are over the cards: a way starts on a control of a shot.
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

/** Light the canvas for `focus`: what is lit, the numbers of the steps on the places and the ways, and the words. */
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
    // A way of the story has the colour of its category; any other, that of the stories that use it most.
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

/** The list of the stories by category, for the text in the search field. */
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
          const { steps, walked, none, broken } = walkOf(story);
          const facts = [
            walked === steps ? `${steps} steps` : `${walked} of ${steps} steps`,
            `${places} ${places === 1 ? 'place' : 'places'}`,
          ];
          // What the target does not have of the story (said why), and what it should have and was not walked.
          const lacks = [
            broken > 0 ? h('small', { 'data-state': 'failed' }, `${broken} not walked on ${targetName()}`) : null,
            story.none
              ? h('small', { 'data-state': 'none' }, `Not on ${targetName()}: ${story.none}`)
              : none > 0
                ? h('small', { 'data-state': 'none' }, `${none} not on ${targetName()}`)
                : null,
          ];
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
          );
        }),
      ];
    }),
    // `replaceChildren` writes a null as the text "null": an empty list is no node at all.
    ...(found.length === 0 ? [h('p', { class: 'dz-note' }, 'No story has these words.')] : []),
  );
}

function button(label, name, act, disabled = false) {
  const el = h('button', { type: 'button', 'aria-label': name, title: name, disabled }, label);
  el.addEventListener('click', act);
  return el;
}

/** The head: where the view is, the controls of the canvas, and the run of the journeys. */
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
  const seg = (label, name, on, act, disabled = false) => {
    const el = button(label, name, act, disabled);
    el.setAttribute('aria-pressed', String(on));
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
      return seg(kind.name, title, kind.id === target, pickOf('target', kind.id, first), !kind.target || !captured);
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
  // What this target does not reach of the reference, and the steps it should have and were not walked.
  const broken = map.stories.reduce((sum, one) => sum + walkOf(one).broken, 0);
  const none = map.stories.reduce((sum, one) => sum + walkOf(one).none, 0);
  const lacks = [
    map.absent?.places > 0 ? `${map.absent.places} ${map.absent.places === 1 ? 'place' : 'places'}` : null,
    map.absent?.ways > 0 ? `${map.absent.ways} ${map.absent.ways === 1 ? 'way' : 'ways'}` : null,
  ].filter(Boolean);
  const gaps = [
    lacks.length > 0 ? `${lacks.join(' and ')} not reached on ${targetName()}` : null,
    none > 0 ? `${none} ${none === 1 ? 'step' : 'steps'} not on ${targetName()}` : null,
    broken > 0 ? `${broken} ${broken === 1 ? 'step' : 'steps'} not walked` : null,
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
          `${map.places.length} places · ${map.edges.length} ways · ${map.stories.length} stories`,
        ),
        button('Fit', 'Fit (0)', fitAll),
      ];
  nodes.head.replaceChildren(
    h('h1', {}, 'Design'),
    targets,
    colours,
    loads,
    ...crumbs,
    ...(gaps.length > 0 ? [h('span', { class: 'dz-lacks' }, gaps.join(' · '))] : []),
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

/** The features of a part of the coverage map: a link to the step that shows each, or why none does. */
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

/** The side for a story: the step it is at with its shot, and the steps. */
function storySide(story, focus) {
  const { map } = view;
  const names = new Map(map.places.map((one) => [one.id, one.name]));
  const step = story.steps[focus.step];
  const state = step.state ?? 'walked';
  const said = {
    none: `Not on ${targetName()}: ${step.why}`,
    failed: `Not walked on ${targetName()}: the capture stopped here. ${step.why ?? ''}`,
    unreached: `Not walked on ${targetName()}: a step before it stopped the capture.`,
  }[state];
  return [
    h('h2', {}, `${focus.step + 1}. ${step.action}`),
    h('p', { class: 'dz-note' }, `In ${names.get(step.place)}`),
    said ? h('p', { class: 'dz-state', 'data-state': state }, said) : null,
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

/** How many commits of the side to list before "and N more". */
const LOGGED = 6;

/**
 * What changed in a place since its shot: the commits that changed the folders of its code and the files, with a
 * button that captures again the stories through it; nothing for a place that did not change.
 */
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

/** The places of the whole app that changed since the capture, with their commits and files. */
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

/** The side for a place: what it is for, what is done in it, its ways in and out, and the stories through it. */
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

/** The side with nothing singled out: how to read the map, and what is on every view. */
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
  nodes.side.replaceChildren(...kids.filter(Boolean));
  nodes.side.scrollTop = 0;
}

/** Take the clip off the shot it played on. */
function endClip() {
  film.reel?.parentNode?.removeAttribute('data-playing');
  film.reel?.remove();
  film.bar?.remove();
}

/**
 * Go to `hash`, as the frame board walks a step: the frames of `clip` play first, over the shot of the place `id`
 * the move starts from, and the camera moves when they are over. A newer move ends this one and goes at once.
 */
async function move(hash, clip, id) {
  plays += 1;
  const mine = plays;
  const hurried = pending !== null;
  const here = location.hash;
  pending = hash;
  endClip();
  const screen = view.nodes?.cards.get(id)?.querySelector('.dz-screen');
  if (clip?.length > 0 && screen && !hurried && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // Every frame is loaded and decoded before the first shows, and kept, so the clip never waits on one.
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
  // The address moved under the clip (Esc, a link): the person went elsewhere, and the move is off.
  if (location.hash === here) {
    go(hash);
    // The last frame stays over the shot until the camera is on the place the move ends on.
    await new Promise((done) => setTimeout(done, GLIDE_MS + 150));
  }
  if (mine === plays) {
    endClip();
  }
}

/** Show `shot` in `image`, once it is loaded: the shot before stays until then, so nothing flashes. */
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

/**
 * What each card shows for `focus`: the shot of its place; in a story, the card of the step shows the step, with
 * the control the next step presses as its one spot.
 */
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

/** The camera on one place, near enough to read its shot and press its spots. */
const cameraNear = (id, room = 110) => {
  const rect = rectOf(view.layout, [id]);
  return rect ? frameCamera(rect, viewport(), { room, most: 2.4 }) : cameraOn([]);
};

/**
 * Move the camera for a new focus: to the whole path of a new story, to the step of the one shown, to a place
 * singled out, or out.
 */
function follow(focus, before) {
  const { map } = view;
  const story = map.stories.find((one) => one.id === focus.story);
  if (story) {
    const fresh = before?.story !== story.id && focus.step === 0;
    // A step is read on its own screen, with room around it for the ways in and out.
    glideTo(fresh ? cameraOn(pathPlaces(story, map)) : cameraNear(story.steps[focus.step].place, 200));
  } else if (focus.place) {
    glideTo(cameraNear(focus.place));
  } else if (!before || before.story) {
    fitAll();
  }
}

/**
 * @param {HTMLElement} el
 * @param {object | null} _model the view model: the Design view reads none of it
 * @param {{ arg: string | null, query: Record<string, string>, redraw?: () => void }} nav
 */
export async function render(el, _model, nav) {
  clearTimeout(timer);
  turns += 1;
  const mine = turns;
  const redraw = nav?.redraw ?? (() => void render(el, null, nav));
  // The shell empties the view at each change of the address: the page built before goes back in as it was.
  if (view.root && view.root.parentNode !== el) {
    el.replaceChildren(view.root);
  }
  const state = await status();
  if (mine !== turns) {
    return;
  }
  const route = nav?.arg === undefined ? parseHash(location.hash) : nav;
  if (!view.root || view.at !== state.at) {
    view.at = state.at;
    const data = state.report ? await readMap(state.at) : null;
    if (mine !== turns) {
      return;
    }
    // A report from before the targets has one map and no variant: it is captured again.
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
  // The whole page is of one variant: another target or scheme builds it again.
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
  if (state.running) {
    timer = setTimeout(() => {
      if (el.isConnected && location.hash.startsWith('#design')) {
        redraw();
      }
    }, POLL);
  }
}
