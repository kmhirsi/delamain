import { h } from './dom.mjs';
import { orb } from './marks.mjs';
import { notRun } from './toast.mjs';

const FAST_MS = 1500;
const SLOW_MS = 8000;
const BEES_MAX = 3;
const ENDED = {
  passport: 'Passport read',
  map: 'Architecture map drafted',
  stories: 'Stories drafted',
};
const STOPPED = { stopped: 'stopped', failed: 'failed' };

const state = {
  jobs: [],
  timer: null,
  running: new Set(),
  orbs: new Map(),
  hooked: new WeakSet(),
  listeners: new Set(),
  tip: null,
  hovered: null,
  toast: () => {},
  ask: (...args) => fetch(...args),
  first: true,
};

export const jobs = () => state.jobs;

export function onJobs(listener) {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

export function clock(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const elapsed = (job, at = Date.now()) =>
  Math.max(0, (job.endedAt ? Date.parse(job.endedAt) : at) - Date.parse(job.startedAt));

const thousands = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function tokenWords(tokens) {
  if (!tokens) {
    return null;
  }
  return `${thousands(tokens.input + tokens.output)} tokens`;
}

export const tierWords = (model) => (model ? model.replace(/^tier(\d)$/u, 'Tier $1') : 'A');

export function liveWords(job, at = Date.now()) {
  return [
    clock(elapsed(job, at)),
    tokenWords(job.tokens),
    `$${(job.costUsd ?? 0).toFixed(2)} so far`,
    job.files > 0 ? `${job.files} files read` : null,
  ].filter(Boolean);
}

export function endWords(job) {
  const name = ENDED[job.kind] ?? job.title;
  const tail = STOPPED[job.status];
  const head = tail ? `${job.title} ${tail}` : name;
  const stats = [clock(elapsed(job)), `$${(job.costUsd ?? 0).toFixed(2)}`];
  return { head, stats: tail === 'failed' && job.error ? [job.error] : stats, tone: tail ? 'red' : 'green' };
}

export function nowWords(now) {
  if (!now) {
    return null;
  }
  const what = now.file ?? now.text ?? '';
  const verb = now.verb ? `${now.verb[0].toUpperCase()}${now.verb.slice(1)}` : '';
  return `${verb} ${what}`.trim().split('\n')[0].slice(0, 120) || null;
}

function beeOf(job) {
  let mark = state.orbs.get(job.id);
  if (!mark) {
    mark = h(
      'span',
      { class: 'bee', 'data-job': job.id },
      orb({ model: job.model, role: 'reviewer', size: 16, act: 'reading' }),
    );
    state.orbs.set(job.id, mark);
  }
  return mark;
}

function tipOf() {
  if (!state.tip) {
    state.tip = h('div', { class: 'rail-tip', role: 'tooltip', hidden: '' });
    document.body.append(state.tip);
  }
  return state.tip;
}

function drawTip() {
  const link = state.hovered;
  const tip = tipOf();
  const view = link?.hash.slice(1);
  const running = state.jobs.filter((job) => job.status === 'running' && job.view === view);
  if (!link || running.length === 0) {
    tip.hidden = true;
    return;
  }
  tip.replaceChildren(
    ...running.map((job) =>
      h(
        'p',
        {},
        h('strong', {}, job.title),
        ` · ${tierWords(job.model)}`,
        h('br'),
        h('span', {}, liveWords(job).join(' · ')),
      ),
    ),
  );
  const box = link.getBoundingClientRect();
  tip.style.left = `${box.right + 6}px`;
  tip.style.top = `${box.top}px`;
  tip.hidden = false;
}

function drawBees() {
  const running = state.jobs.filter((job) => job.status === 'running');
  for (const link of document.querySelectorAll('.activity a[href^="#"]')) {
    const view = link.hash.slice(1);
    const mine = running.filter((job) => job.view === view).slice(0, BEES_MAX);
    let box = link.querySelector(':scope > .bees');
    if (mine.length === 0) {
      box?.remove();
      link.removeAttribute('data-working');
      continue;
    }
    if (!box) {
      box = h('span', { class: 'bees', 'aria-hidden': 'true' });
      link.append(box);
    }
    if (!state.hooked.has(link)) {
      state.hooked.add(link);
      link.addEventListener('mouseenter', () => {
        state.hovered = link;
        drawTip();
      });
      link.addEventListener('mouseleave', () => {
        state.hovered = null;
        drawTip();
      });
    }
    link.dataset.working = String(mine.length);
    const marks = mine.map(beeOf);
    if (marks.some((mark, at) => box.children[at] !== mark) || box.children.length !== marks.length) {
      box.replaceChildren(...marks);
    }
  }
  for (const id of state.orbs.keys()) {
    if (!running.some((job) => job.id === id)) {
      state.orbs.delete(id);
    }
  }
  drawTip();
}

function announce(list) {
  for (const job of list) {
    if (state.running.has(job.id) && job.status !== 'running' && !job.plan) {
      const { head, stats, tone } = endWords(job);
      state.toast({ head, stats, tone, href: `#${job.view}` });
    }
  }
  state.running = new Set(list.filter((job) => job.status === 'running').map((job) => job.id));
}

async function poll() {
  clearTimeout(state.timer);
  let list = state.jobs;
  try {
    const response = await state.ask('/jobs');
    if (response.ok) {
      ({ jobs: list = [] } = await response.json());
    }
  } catch {}
  if (!state.first) {
    announce(list);
  } else {
    state.running = new Set(list.filter((job) => job.status === 'running').map((job) => job.id));
    state.first = false;
  }
  state.jobs = list;
  drawBees();
  for (const listener of state.listeners) {
    listener(list);
  }
  state.timer = setTimeout(() => void poll(), list.some((job) => job.status === 'running') ? FAST_MS : SLOW_MS);
}

export function kick() {
  void poll();
}

export async function stopJob(id) {
  try {
    const response = await state.ask('/jobs/stop', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    kick();
    return response.ok;
  } catch (error) {
    notRun('Stop', error);
    return false;
  }
}

export function watchJobs({ toast, ask } = {}) {
  state.toast = toast ?? state.toast;
  state.ask = ask ?? state.ask;
  kick();
}
