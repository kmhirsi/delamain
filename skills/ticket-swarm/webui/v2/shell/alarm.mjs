// The sound and the desktop notice of a new inbox item. `webui.sound.<name>` = `off` in the storage mutes one.

// A note is [frequency, start, length, end frequency]; times are in seconds.
const SOUNDS = {
  needs: {
    label: 'Needs you',
    gain: 0.15,
    notes: [
      [660, 0, 0.14],
      [880, 0.16, 0.22],
    ],
  },
  died: { label: 'Runner crashed', gain: 0.15, notes: [[520, 0, 0.6, 160]] },
};
/** An item of these kinds has the same id each time: it is new again after it left the inbox. */
const REPEATS = /^cleanup$|\|died$/u;
const STORE = 'webui.v2.played';

let context = null;

/** The one audio context; null when the browser has none. It runs only after a click or a key. */
function audio() {
  try {
    context ??= new AudioContext();
  } catch {
    return null;
  }
  return context;
}

async function resume() {
  try {
    await audio()?.resume();
  } catch {
    /* the browser blocks it until a click */
  }
}

function play(name) {
  let on = true;
  try {
    on = localStorage.getItem(`webui.sound.${name}`) !== 'off';
  } catch {
    /* no storage: the sound stays on */
  }
  const ctx = on ? audio() : null;
  if (ctx?.state !== 'running') {
    // A blocked context drops the sound: no late one.
    void resume();
    return;
  }
  const { notes, gain } = SOUNDS[name];
  for (const [pitch, start, length, endPitch] of notes) {
    const tone = ctx.createOscillator();
    const volume = ctx.createGain();
    const at = ctx.currentTime + start;
    tone.frequency.setValueAtTime(pitch, at);
    if (endPitch) {
      tone.frequency.exponentialRampToValueAtTime(endPitch, at + length);
    }
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(gain, at + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + length);
    tone.connect(volume).connect(ctx.destination);
    tone.start(at);
    tone.stop(at + length);
  }
}

/** `granted`, `denied`, `default`, or `none` where the browser cannot ask: no Notification, or a page that is not secure. */
export const permission = () =>
  'Notification' in globalThis && globalThis.isSecureContext !== false ? Notification.permission : 'none';

export async function askPermission() {
  try {
    await Notification.requestPermission();
  } catch {
    /* the browser refuses to ask */
  }
}

function notice(name, item) {
  if (document.visibilityState !== 'hidden' || permission() !== 'granted') {
    return;
  }
  try {
    const body = `${item.title}\n${item.reason}`;
    // The notice shows itself; nothing keeps it.
    void new Notification(`Delamain: ${SOUNDS[name].label}`, { body, tag: item.id });
  } catch {
    /* some browsers allow notifications only from a service worker */
  }
}

/** The ids that this tab has seen; null in a new tab. A reload does not repeat them. */
function load() {
  try {
    const ids = JSON.parse(sessionStorage.getItem(STORE));
    return ids ? new Set(ids) : null;
  } catch {
    return null;
  }
}

let seen = load();

/** Sounds and notifies each item of `model` that is new. The first read of a new tab is not news. */
export function alarm(model) {
  const items = model.inbox ?? [];
  const ready = Boolean(model.webui?.ready);
  const known = seen ?? new Set();
  const fresh = seen ? items.filter((i) => !known.has(i.id)) : [];
  for (const id of known) {
    if (ready && REPEATS.test(id) && !items.some((i) => i.id === id)) {
      known.delete(id);
    }
  }
  for (const item of items) {
    known.add(item.id);
  }
  // Until the boards are read, the inbox of a new tab is not whole.
  if (!seen && !ready) {
    return;
  }
  seen = known;
  try {
    sessionStorage.setItem(STORE, JSON.stringify([...seen]));
  } catch {
    /* no storage: a reload starts anew */
  }
  // One sound for a batch: the worst kind names it.
  if (fresh.length > 0) {
    play(fresh.some((i) => i.kind === 'died') ? 'died' : 'needs');
  }
  for (const item of fresh) {
    notice(item.kind === 'died' ? 'died' : 'needs', item);
  }
}

export function listenAudio() {
  for (const type of ['pointerdown', 'keydown']) {
    document.addEventListener(type, () => void resume());
  }
}
