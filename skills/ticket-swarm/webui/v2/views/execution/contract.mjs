import { failureOf } from '../../shell/failure.mjs';

const EVERY = 30e3;
const kept = new Map();

async function load(entry, n, again) {
  entry.busy = true;
  try {
    const response = await fetch(`/contract?parent=${n}`);
    const body = await response.json();
    if (!response.ok) {
      throw new Error(body.error);
    }
    Object.assign(entry, { data: body, error: null });
  } catch (error) {
    entry.error = failureOf(error);
  }
  Object.assign(entry, { busy: false, read: Date.now(), version: entry.version + 1 });
  again();
}

export function contractFor({ feature, phase }, again) {
  const { n, done, landing } = feature;
  const entry = kept.get(n) ?? { data: null, error: null, busy: false, read: 0, version: 0, stamp: null };
  kept.set(n, entry);
  const stamp = JSON.stringify([done, phase, landing?.step, landing?.head, landing?.shots]);
  if (!entry.busy && (entry.stamp !== stamp || Date.now() - entry.read > EVERY)) {
    entry.stamp = stamp;
    void load(entry, n, again);
  }
  return { contract: entry.data, error: entry.error, loading: entry.version === 0, version: entry.version };
}
