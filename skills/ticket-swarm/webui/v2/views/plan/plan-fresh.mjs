// How fresh the Design capture is, in a plan session (SPEC 5.12): the planner and the designer read the shots of the
// journeys, so a plan whose places changed since their capture says so, above the map of the Story lens and over a
// screen of the UI part. Reads `GET /journeys/status` once and again while a capture runs.
import { h } from '../../shell/dom.mjs';
import {
  andList,
  dayOf,
  folderLabel,
  freshMode,
  hideKey,
  NAMED,
  plural,
  short,
  staleOf,
} from '../design/design-fresh.mjs';

/** How often the status is read again while a capture runs, and else at most. */
const POLL = 3000;
const AGE = 30000;

/** The status last read, when, and whether a read is on its way. */
let last = null;
let reading = false;
let timer = null;

/** The status of the journeys (`GET /journeys/status`), null before it is read; `refresh` draws again when it moved. */
export function journeysStatus(refresh) {
  const now = Date.now();
  const due = !last || now - last.read > (last.status?.running ? POLL : AGE);
  if (due && !reading && typeof fetch === 'function') {
    reading = true;
    void fetch('/journeys/status', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null)
      .then((status) => {
        const moved = JSON.stringify(status) !== JSON.stringify(last?.status ?? null);
        last = { status, read: Date.now() };
        reading = false;
        clearTimeout(timer);
        if (status?.running) {
          timer = setTimeout(() => refresh?.(), POLL);
        }
        if (moved) {
          refresh?.();
        }
      });
  }
  return last?.status ?? null;
}

/** Capture the `stories` again (every story with none); the status is read again at once. */
async function runJourneys(stories, refresh) {
  await fetch('/journeys/run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(stories.length > 0 ? { stories } : {}),
  }).catch(() => null);
  last = null;
  refresh?.();
}

/** The Capture the screens button of a warning: it captures again the stories through the stale places, or every story. */
function runButton(item, status, stories, refresh) {
  const el = h(
    'button',
    { type: 'button', class: 'pf-act primary', 'data-item': item, disabled: status.running ? true : null },
    status.running ? 'Re-capturing…' : 'Capture the screens',
  );
  el.addEventListener('click', () => {
    el.disabled = true;
    void runJourneys(stories, refresh);
  });
  return el;
}

/** The stale places of the capture among `ids`, in the order of `ids`. */
function staleAmong(status, ids) {
  const stale = new Map(staleOf(status?.freshness).map((one) => [one.id, one]));
  return [...new Set(ids)].filter((id) => stale.has(id)).map((id) => stale.get(id));
}

/** The stories through `places`, each once. */
const storiesOf = (places) => [...new Set(places.flatMap((one) => one.stories))].toSorted();

/** The places of the map a plan changes: its places and the places of its screens. */
const planPlaces = (impact) => [
  ...(impact?.places ?? []).map((one) => one.id),
  ...(impact?.screens ?? []).map((one) => one.place).filter(Boolean),
];

/** The name of a place, as the plan names it, or from its id. */
function namer(impact) {
  const names = new Map();
  for (const one of impact?.screens ?? []) {
    if (one.place && one.name) names.set(one.place, one.name);
  }
  for (const one of impact?.places ?? []) {
    if (one.name) names.set(one.id, one.name);
  }
  return (id) => names.get(id) ?? id[0].toUpperCase() + id.slice(1);
}

/**
 * The places of the Story map with a shot older than the commits that changed them, and the tag each shows: the map
 * greys and hatches them.
 */
export function oldShots(status) {
  if (freshMode(status) !== 'stale' && !status?.running) {
    return new Map();
  }
  const day = dayOf(status.freshness?.stamp?.at);
  return new Map(staleOf(status.freshness).map((one) => [one.id, `◷ old shot · ${day}`]));
}

/**
 * The warning above the map of the Story lens when places the plan changes changed since the Design capture, or the
 * capture is of unknown age; null when it is fresh.
 */
export function storyWarning(session, refresh) {
  const status = journeysStatus(refresh);
  const mode = freshMode(status);
  if (mode === 'none' || mode === 'fresh' || (mode === 'running' && !status.report)) {
    return null;
  }
  const fresh = status.freshness;
  if (mode === 'unknown') {
    return h(
      'div',
      { class: 'banner lens-fresh', role: 'status', 'data-state': 'unknown' },
      h(
        'div',
        { class: 'lens-fresh-text' },
        h('b', {}, 'The Design map may be out of date: the age of its capture is unknown.'),
        h(
          'p',
          {},
          'The planner and the designer read its shots, so they may plan against screens that are gone. Capture the screens once to update every story.',
        ),
      ),
      h('div', { class: 'lens-fresh-acts' }, runButton('fresh-run', status, [], refresh)),
    );
  }
  const changed = staleAmong(status, planPlaces(session.impact));
  if (changed.length === 0) {
    return null;
  }
  const name = namer(session.impact);
  return h(
    'div',
    { class: 'banner lens-fresh', role: 'status', 'data-state': 'stale' },
    h(
      'div',
      { class: 'lens-fresh-text' },
      h(
        'b',
        {},
        `The Design map is ${plural(fresh.commitsSince, 'commit')} old; ${plural(changed.length, 'place')} this plan changes ${changed.length === 1 ? 'has' : 'have'} changed since.`,
      ),
      h(
        'p',
        {},
        `${andList(
          changed.map((one) => name(one.id)),
          NAMED,
        )} ${changed.length === 1 ? 'was' : 'were'} captured at `,
        h('code', {}, short(fresh.stamp.commit)),
        ` on ${dayOf(fresh.stamp.at)}. The planner and the designer read those shots, so they may plan against screens that are gone.`,
      ),
    ),
    h('div', { class: 'lens-fresh-acts' }, runButton('fresh-run', status, storiesOf(changed), refresh)),
  );
}

/** Where Draw anyway is kept for a screen: the capture and HEAD it was pressed for. */
const drawKey = (session, screen) => `webui.plan.draw-anyway.${session.id}.${screen.id}`;

/**
 * The note over a screen of the UI part when the views it redraws changed since the Design capture: the designer
 * starts from their shots. Draw anyway hides it for this screen, until the capture or HEAD changes.
 */
export function screenNote(session, screen, refresh) {
  const status = journeysStatus(refresh);
  const fresh = status?.freshness;
  if (!status?.report || !fresh?.stamp) {
    return null;
  }
  const placed = (session.impact?.screens ?? []).find((one) => one.id === screen.id && one.place);
  const changed = staleAmong(status, [placed?.place, screen.view].filter(Boolean));
  if (changed.length === 0 || globalThis.localStorage?.getItem(drawKey(session, screen)) === hideKey(fresh)) {
    return null;
  }
  const name = namer(session.impact);
  const commits = new Set(changed.flatMap((one) => one.log.map((commit) => commit.sha))).size;
  const folders = [...new Set(changed.flatMap((one) => one.folders.map(folderLabel)))];
  const anyway = h('button', { type: 'button', class: 'pf-act', 'data-item': 'draw-anyway' }, 'Draw anyway');
  anyway.addEventListener('click', () => {
    globalThis.localStorage?.setItem(drawKey(session, screen), hideKey(fresh));
    refresh?.();
  });
  const one = changed.length === 1;
  return h(
    'div',
    { class: 'banner lens-fresh pu-fresh', role: 'status', 'data-state': 'stale' },
    h(
      'div',
      { class: 'lens-fresh-text' },
      h(
        'b',
        {},
        `${andList(
          changed.map((p) => name(p.id)),
          NAMED,
        )}, the ${one ? 'view' : 'views'} this screen redraws, changed since the Design capture.`,
      ),
      h(
        'p',
        {},
        `${one ? 'Its shot is' : 'Their shots are'} from ${dayOf(fresh.stamp.at)} (`,
        h('code', {}, short(fresh.stamp.commit)),
        `); ${plural(commits, 'commit')} changed `,
        ...folders.flatMap((folder, n) => [
          n === 0 ? '' : n === folders.length - 1 ? ' and ' : ', ',
          h('code', {}, folder),
        ]),
        ` since. The designer starts from ${one ? 'that shot' : 'those shots'}.`,
      ),
    ),
    h('div', { class: 'lens-fresh-acts' }, anyway, runButton('fresh-run', status, storiesOf(changed), refresh)),
  );
}
