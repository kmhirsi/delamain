import { h, icon } from '../../shell/dom.mjs';
import { KINDS, kindOfStep } from '../../shell/chat-model.mjs';
import { lineEl } from './parts.mjs';

const EVERY = 2500;
const SHOW = 6;
const feeds = new Map();
const shown = new Set();
let timer = 0;

const idOf = ({ key, n, role, at = null }) => [key, n, role, at].join('/');

async function read(own) {
  const query = Object.entries(own).filter(([, value]) => value !== null && value !== undefined);
  try {
    const response = await fetch(`/ticket/steps?${new URLSearchParams(query)}`);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function rowOf(step, { live, fresh }) {
  const { added, removed } = step;
  const size = [
    added && h('i', { class: 'ex-add' }, `+${added} `),
    removed && h('i', { class: 'ex-del' }, `−${removed}`),
  ];
  return h(
    'li',
    { 'data-live': live ? '' : null, class: fresh ? 'ex-new' : null, title: step.file ?? step.title },
    icon(KINDS[kindOfStep(step)].icon),
    h('span', { class: 'cut' }, step.title),
    h('small', {}, ...size.filter(Boolean)),
  );
}

function draw(el) {
  const { data, was } = feeds.get(el.dataset.feed);
  const steps = data?.steps ?? [];
  const total = data?.total ?? 0;
  const seen = JSON.stringify([total, data?.busy, steps.at(-1)]);
  if (el.dataset.seen === seen) {
    return;
  }
  el.dataset.seen = seen;
  const rows = steps.slice(-Number(el.dataset.show));
  const first = total - rows.length;
  el.replaceChildren(
    ...(rows.length > 0
      ? rows.map((step, i) =>
          rowOf(step, { live: data.busy && i === rows.length - 1, fresh: was !== null && first + i >= was }),
        )
      : [lineEl(icon('think'), 'Starting', '', { 'data-live': '' })]),
  );
}

async function refresh(id) {
  const feed = feeds.get(id);
  if (feed.busy || Date.now() - feed.at < EVERY) {
    return;
  }
  feed.busy = true;
  const data = await read(feed.own);
  Object.assign(feed, { busy: false, at: Date.now(), was: feed.data?.total ?? null, data: data ?? feed.data });
  for (const el of shown) {
    if (el.dataset.feed === id) {
      draw(el);
    }
  }
}

function tick() {
  timer = 0;
  for (const el of shown) {
    if (el.isConnected) {
      void refresh(el.dataset.feed);
    } else {
      shown.delete(el);
    }
  }
  if (shown.size > 0) {
    timer = setTimeout(tick, EVERY);
  }
}

export function feedEl(own, show = SHOW) {
  const id = idOf(own);
  if (!feeds.has(id)) {
    feeds.set(id, { own, at: 0, busy: false, data: null, was: null });
  }
  const el = h('ul', { class: 'ex-steps', 'data-feed': id, 'data-show': show, 'aria-label': 'What it does now' });
  shown.add(el);
  draw(el);
  if (!timer) {
    timer = setTimeout(tick, 0);
  }
  return el;
}
