import { petShows } from './pet-ask.mjs';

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
const REPEATS = /^cleanup$|\|died$/u;
const STORE = 'webui.v2.played';

let context = null;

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
  } catch {}
}

function play(name) {
  let on = true;
  try {
    on = localStorage.getItem(`webui.sound.${name}`) !== 'off';
  } catch {}
  const ctx = on ? audio() : null;
  if (ctx?.state !== 'running') {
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

export const permission = () =>
  'Notification' in globalThis && globalThis.isSecureContext !== false ? Notification.permission : 'none';

export async function askPermission() {
  try {
    await Notification.requestPermission();
  } catch {}
}

function notice(name, item) {
  if (document.visibilityState !== 'hidden' || permission() !== 'granted') {
    return;
  }
  try {
    const body = `${item.title}\n${item.reason}`;
    void new Notification(`Delamain: ${SOUNDS[name].label}`, { body, tag: item.id });
  } catch {}
}

function load() {
  try {
    const ids = JSON.parse(sessionStorage.getItem(STORE));
    return ids ? new Set(ids) : null;
  } catch {
    return null;
  }
}

let seen = load();

const inSight = (item) => Boolean(item.chat) && document.visibilityState === 'visible' && petShows(item.chat);

export function alarm(model) {
  const items = model.inbox ?? [];
  const ready = Boolean(model.webui?.ready);
  const known = seen ?? new Set();
  const fresh = seen ? items.filter((i) => !known.has(i.id) && !inSight(i)) : [];
  for (const id of known) {
    if (ready && REPEATS.test(id) && !items.some((i) => i.id === id)) {
      known.delete(id);
    }
  }
  for (const item of items) {
    known.add(item.id);
  }
  if (!seen && !ready) {
    return;
  }
  seen = known;
  try {
    sessionStorage.setItem(STORE, JSON.stringify([...seen]));
  } catch {}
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
