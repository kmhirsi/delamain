import { failureOf } from '../../shell/failure.mjs';

const REFUSED_MS = 8000;
const TAKEN_MS = 45_000;
const REASON_MAX = 110;
const NOT_DONE = 'Not changed: the command did not work.';
const asks = new Map();
const failed = new Map();

function askOf(id) {
  if (!asks.has(id)) {
    asks.set(id, { k: null, body: null, busy: false, error: null });
  }
  return asks.get(id);
}

export function refusalOf(message) {
  const text = String(message ?? '').trim();
  return `Not changed: ${text.length > REASON_MAX ? `${text.slice(0, REASON_MAX - 1)}…` : text}`;
}

export function askedOf(id, { now, pending = null }) {
  const ask = askOf(id);
  const have = pending ?? now;
  if (!ask.busy && ask.k === (have ?? 'default')) {
    ask.k = null;
  }
  const k = ask.k ?? have;
  return { value: k === 'default' ? null : k, busy: ask.busy, error: ask.error };
}

async function send(body) {
  const response = await fetch('/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
}

function refuse(ask, text, again) {
  Object.assign(ask, { k: null, error: text });
  setTimeout(() => {
    if (ask.error === text) {
      ask.error = null;
      again();
    }
  }, REFUSED_MS);
}

export function dropFailed(failures, again) {
  for (const action of ['slots', 'agentSlots', 'testSlots']) {
    const count = failures(action, null);
    const more = count > (failed.get(action) ?? 0);
    failed.set(action, count);
    for (const ask of more ? asks.values() : []) {
      if (ask.k !== null && !ask.busy && ask.body.action === action) {
        refuse(ask, NOT_DONE, again);
      }
    }
  }
}

async function deliver(ask) {
  const { body } = ask;
  await send(body);
  if (ask.body !== body) {
    await deliver(ask);
  }
}

export async function askFor(id, k, { body, again }) {
  const ask = askOf(id);
  clearTimeout(ask.waits);
  const sending = ask.busy;
  Object.assign(ask, { k, body, error: null, busy: true });
  again();
  if (sending) {
    return;
  }
  try {
    await deliver(ask);
    const taken = ask.k;
    ask.waits = setTimeout(() => {
      if (ask.k === taken && taken !== null) {
        refuse(ask, NOT_DONE, again);
        again();
      }
    }, TAKEN_MS);
  } catch (error) {
    refuse(ask, refusalOf(failureOf(error)), again);
  }
  ask.busy = false;
  again();
}
