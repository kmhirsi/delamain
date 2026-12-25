import { answerOf, failureOf } from './failure.mjs';

const state = { open: [], full: new Map(), acting: new Map(), accepted: new Map(), asked: 0 };
const listeners = new Set();

export function onDrafts(act) {
  listeners.add(act);
  return () => listeners.delete(act);
}

function tell() {
  for (const act of listeners) {
    try {
      act();
    } catch {}
  }
}

export const draftOn = (view) => {
  const open = state.open.find((draft) => draft.view === view);
  return open ? (state.full.get(open.id) ?? null) : null;
};

export const actingOn = (id) => state.acting.get(id) ?? null;

export const acceptedOn = (view) => state.accepted.get(view) ?? null;

export function forgetAccepted(view) {
  if (state.accepted.delete(view)) {
    tell();
  }
}

async function ask(path, body = null) {
  try {
    const sent = body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' };
    return await answerOf(await fetch(path, sent));
  } catch (error) {
    return { error: failureOf(error) };
  }
}

export async function refreshDrafts() {
  state.asked += 1;
  const mine = state.asked;
  const answer = await ask('/pet/drafts');
  if (mine !== state.asked || answer.error) {
    return;
  }
  const open = Array.isArray(answer.drafts) ? answer.drafts : [];
  const fresh = open.filter((draft) => !state.full.has(draft.id));
  const loaded = await Promise.all(fresh.map((draft) => ask(`/pet/draft?id=${encodeURIComponent(draft.id)}`)));
  if (mine !== state.asked) {
    return;
  }
  for (const [at, draft] of fresh.entries()) {
    if (!loaded[at].error) {
      state.full.set(draft.id, loaded[at]);
    }
  }
  const ids = new Set(open.map((draft) => draft.id));
  for (const id of [...state.full.keys()].filter((one) => !ids.has(one))) {
    state.full.delete(id);
  }
  const before = state.open.map((draft) => draft.id).join(' ');
  state.open = open.filter((draft) => state.full.has(draft.id));
  for (const draft of state.open) {
    state.accepted.delete(draft.view);
  }
  if (before !== state.open.map((draft) => draft.id).join(' ')) {
    tell();
  }
}

function settled(was, act, answer) {
  if (act === 'accept') {
    return answer.ok === true ? { ...was, ...answer.patch } : null;
  }
  if (act !== 'commit' || !was.commit) {
    return null;
  }
  return answer.error ? { ...was, commit: { ...was.commit, error: answer.error } } : { ...was, ...answer.patch };
}

export async function draftAct(act, id, message = '') {
  if (state.acting.has(id)) {
    return { error: '' };
  }
  state.acting.set(id, act);
  tell();
  const was = state.full.get(id) ?? [...state.accepted.values()].find((draft) => draft.id === id) ?? null;
  const answer = await ask(`/pet/draft/${act}`, { id, ...(message ? { message } : {}) });
  state.acting.delete(id);
  const next = was ? settled(was, act, answer) : null;
  if (next) {
    state.accepted.set(was.view, next);
  }
  await refreshDrafts();
  tell();
  return answer;
}
