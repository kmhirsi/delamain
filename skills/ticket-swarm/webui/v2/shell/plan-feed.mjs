import { markOf, staysUp } from './pet-chats.mjs';
import { planSays } from '../views/plan/plan-gate.mjs';

const KEY = 'webui.plans.';
export const MOST = 4;
export const PHONE_MOST = 1;
const RANK = { fail: 0, need: 0, work: 1 };

function read(name, fallback) {
  try {
    return JSON.parse(localStorage.getItem(KEY + name) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(name, value) {
  try {
    localStorage.setItem(KEY + name, JSON.stringify(value));
  } catch {
    return false;
  }
  return true;
}

const state = {
  plans: null,
  gone: new Set(),
  seen: read('seen', {}),
  since: read('since', null),
  chats: [],
  openChat: () => {},
  listeners: new Set(),
};

export const planWords = ({ name, station, word }) => `${name}. ${station}. ${word}`;

export const waitsForYou = (plan) => RANK[plan.state] === 0;

export function planOf(session) {
  const { id, name, idea = null, issue = null, costUsd, createdAt, updatedAt, model } = session;
  return {
    id,
    name,
    full: idea ?? `Issue #${issue}`,
    model: model ?? 'tier3',
    costUsd: Number(costUsd) || 0,
    createdAt,
    updatedAt: Date.parse(updatedAt) || 0,
    ...planSays(session),
  };
}

export const byNeed = (plans) => plans.toSorted((a, b) => RANK[a.state] - RANK[b.state] || b.updatedAt - a.updatedAt);

export function homeRows(plans, open = false) {
  const all = byNeed(plans);
  const waiting = all.filter(waitsForYou).length;
  const shown = open ? all : all.slice(0, Math.max(MOST, waiting));
  return { shown, rest: all.slice(shown.length) };
}

export function ringOf(plans, most = MOST) {
  if (plans.length <= most) {
    return { shown: plans, rest: [] };
  }
  const first = new Set(byNeed(plans).slice(0, most));
  return { shown: plans.filter((one) => first.has(one)), rest: plans.filter((one) => !first.has(one)) };
}

const markFor = ({ id, state: at, updatedAt }, past) =>
  at === 'need' ? markOf({ id, at: 'done', updated: updatedAt }, past) : at;

export const recentPlans = (plans, { seen = {}, since = 0, now = Date.now() } = {}) =>
  plans.filter((plan) =>
    staysUp({ mark: markFor(plan, { current: null, seen, since }), updated: plan.updatedAt }, now),
  );

const tell = () => {
  for (const heard of state.listeners) {
    heard();
  }
};

export function onPlans(heard) {
  state.listeners.add(heard);
}

export const plansRead = () => state.plans !== null;

export const plansNow = () => (state.plans ?? []).filter(({ id }) => !state.gone.has(id));

export const plansUp = () => recentPlans(plansNow(), { seen: state.seen, since: state.since ?? 0 });

export function takePlans(sessions) {
  state.plans = sessions.map(planOf);
  if (state.since === null) {
    state.since = Date.now();
    keep('since', state.since);
  }
  tell();
}

export function seePlan(id) {
  const updated = state.plans?.find((plan) => plan.id === id)?.updatedAt ?? 0;
  if (updated > (state.seen[id] ?? 0) && !document.hidden) {
    const live = new Set(state.plans.map((plan) => plan.id));
    state.seen = Object.fromEntries(Object.entries({ ...state.seen, [id]: updated }).filter(([one]) => live.has(one)));
    keep('seen', state.seen);
  }
}

export function dropPlan(id) {
  state.gone.add(id);
  tell();
}

export function bringPlan(id) {
  state.gone.delete(id);
  tell();
}

export const chatsNow = () => state.chats;

export const openLiveChat = (id) => state.openChat(id);

export function takeChats(chats, openChat) {
  Object.assign(state, { chats, openChat });
  tell();
}
