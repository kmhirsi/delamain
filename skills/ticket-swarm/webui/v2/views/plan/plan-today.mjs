import { h } from '../../shell/dom.mjs';
import { failureOf } from '../../shell/failure.mjs';
import { pictureMade } from './plan-shot.mjs';

const FRESH_MS = 30_000;
const list = (value) => (Array.isArray(value) ? value : []);
const kept = new Map();
let walk = null;

async function readWalk() {
  const status = await fetch('/journeys/status', { cache: 'no-store' });
  const walked = status.ok ? await status.json() : null;
  if (!walked?.report) {
    return null;
  }
  const response = await fetch(`/journeys/map.json?at=${encodeURIComponent(walked.at ?? '')}`, { cache: 'no-store' });
  return response.ok ? { ...(await response.json()), at: walked.at } : null;
}

function walkNow() {
  if (!walk || Date.now() - walk.read > FRESH_MS) {
    walk = { read: Date.now(), wait: readWalk().catch(() => null) };
  }
  return walk.wait;
}

export const partOfScreen = (screen) => ({
  name: screen.title,
  change: screen.exists === false ? 'new' : 'extend',
  say: '',
  drawing: screen,
  on: [],
  whole: true,
});

export function shotIn(map, session, screen) {
  const found = list(session.impact?.screens).find((one) => one.id === screen.id);
  const place = found?.place ?? screen.view;
  const maps = map?.maps ?? {};
  const own = maps[`web-pc-${screen.theme ?? 'dark'}`] ?? maps['web-pc-dark'] ?? Object.values(maps)[0];
  const shot = place ? list(own?.places).find((one) => one.id === place)?.shot : null;
  return shot ? `/journeys/${shot}?at=${encodeURIComponent(map.at ?? '')}` : null;
}

async function measured(src) {
  const img = h('img', { src, alt: '' });
  await img.decode();
  return { src, width: img.naturalWidth, height: img.naturalHeight };
}

async function drawing(id, screen, v) {
  const src = `/plan/mockup.png?${new URLSearchParams({ id, screen: screen.id, v: String(v) })}`;
  return measured(await pictureMade(src));
}

async function read(id, session, { screen, v }, against) {
  const named = { title: screen.title, note: '' };
  const next = { ...named, ...(await drawing(id, screen, v)) };
  const shot = against || screen.exists === false ? null : shotIn(await walkNow(), session, screen);
  const was = against ? await drawing(id, screen, against) : shot ? await measured(shot).catch(() => null) : null;
  const today = was ? { ...named, ...was } : null;
  const change = today ? 'changed' : 'new';
  return {
    sheets: { today: null, next: null },
    sides: { pairs: [{ ...next, change, today, next }], same: [], loose: [] },
  };
}

export function screenSides(id, session, st, against) {
  const key = [id, st.screen.id, st.v, against ?? ''].join('/');
  if (!kept.has(key)) {
    const entry = { value: null, error: null, wait: null };
    entry.wait = read(id, session, st, against).then(
      (value) => {
        entry.value = value;
      },
      (error) => {
        entry.error = failureOf(error);
      },
    );
    void entry.wait.then(() => {
      if (!entry.value?.sides.pairs[0].today) {
        kept.delete(key);
      }
    });
    kept.set(key, entry);
  }
  const entry = kept.get(key);
  return { wait: entry.wait, read: () => entry.value ?? { error: entry.error } };
}

export const noScreenToday = (screen) =>
  screen.exists === false
    ? `${screen.title} is a new screen: there is nothing today to compare it with.`
    : `The last capture of the screens has no picture of ${screen.title} as it is today.`;
