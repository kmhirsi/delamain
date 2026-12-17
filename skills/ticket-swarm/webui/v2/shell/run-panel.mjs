import { h } from './dom.mjs';

const FEED_SHOWN = 14;

export function duration(ms) {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 10) {
    return `${seconds.toFixed(1)} s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes} m ${String(Math.floor(seconds % 60)).padStart(2, '0')} s`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} m`;
}

export function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function ago(at, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(at)) / 60e3);
  if (!(minutes >= 1)) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours} h ago`;
  }
  return hours < 48 ? 'yesterday' : `${Math.round(hours / 24)} days ago`;
}

function stepTime(step, now) {
  if (!step.startedAt) {
    return '';
  }
  if (step.state === 'running' || step.state === 'waiting') {
    return duration(now - Date.parse(step.startedAt));
  }
  return step.startedAt && step.endedAt ? duration(Date.parse(step.endedAt) - Date.parse(step.startedAt)) : '';
}

export function runSteps(run, now) {
  return h(
    'ol',
    { class: 'cb-run-steps', 'aria-label': 'Steps' },
    ...run.steps.map((step) =>
      h(
        'li',
        { 'data-state': step.state },
        h('span', { class: 'cb-run-dot', 'aria-hidden': 'true' }),
        h('b', {}, step.name),
        h('span', { class: 'cb-run-t' }, stepTime(step, now)),
        h('span', { class: 'cb-run-what' }, step.detail || step.what),
      ),
    ),
  );
}

export function runBars(label, bars) {
  if (bars.length === 0) {
    return null;
  }
  return h(
    'section',
    { class: 'cb-run-part', 'aria-label': label },
    h('h3', {}, label),
    h(
      'ul',
      { class: 'cb-run-bars' },
      ...bars.map((bar) =>
        h(
          'li',
          { 'data-state': bar.state },
          h('span', { class: 'cb-run-name', title: bar.name }, bar.name),
          h('span', { class: 'cb-run-n' }, bar.count),
          h(
            'span',
            {
              class: 'progress cb-run-meter',
              'data-tone': bar.tone,
              style: `--used: ${(Math.min(1, Math.max(0, bar.share)) * 100).toFixed(1)}%`,
              role: 'progressbar',
              'aria-label': bar.name,
              'aria-valuemin': '0',
              'aria-valuemax': String(bar.max),
              'aria-valuenow': String(bar.now),
            },
            h('i'),
          ),
        ),
      ),
    ),
  );
}

function earlierList(rows) {
  return rows.length === 0
    ? null
    : h(
        'section',
        { class: 'cb-run-earlier', 'aria-label': 'Earlier runs' },
        h('h3', {}, 'Earlier runs'),
        h('ul', {}, ...rows.map(({ name, words }) => h('li', {}, h('span', {}, name), h('span', {}, words)))),
      );
}

export function runPanel({ name, label, feedLabel }) {
  const own = { box: null, feed: null, hows: new Map() };
  const feedOf = (run) => {
    const rows = (run.feed ?? []).slice(-FEED_SHOWN);
    own.feed ??= h('ul', { class: 'cb-run-feed', 'aria-label': feedLabel, tabindex: '0' });
    if (rows.length === 0) {
      return null;
    }
    const list = own.feed;
    const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
    const start = Date.parse(run.startedAt);
    list.replaceChildren(
      ...rows.map((row, at) =>
        h(
          'li',
          run.status === 'running' && at === rows.length - 1 ? { 'data-now': '' } : {},
          h('span', { class: 'cb-run-t' }, row.t ? clock(Date.parse(row.t) - start) : ''),
          h('span', { class: 'cb-run-verb', 'data-verb': row.verb }, row.verb),
          h(
            'span',
            row.verb === 'thinks' ? { class: 'cb-run-say' } : { class: 'cb-run-one', title: row.text },
            row.text,
          ),
        ),
      ),
    );
    if (atEnd) {
      queueMicrotask(() => {
        list.scrollTop = list.scrollHeight;
      });
    }
    return list;
  };
  const howOf = (about) => {
    if (!own.hows.has(about.how)) {
      own.hows.set(
        about.how,
        h(
          'details',
          { class: 'cb-run-how' },
          h('summary', {}, about.how),
          h('ol', {}, ...about.flow.map((line) => h('li', {}, line))),
        ),
      );
    }
    return own.hows.get(about.how);
  };
  const box = () => {
    own.box ??= h('section', { class: name, 'aria-label': label, 'aria-live': 'polite' });
    return own.box;
  };
  return {
    box,
    items({ run, title, sub, facts, parts = [], how = null, earlier = [], now = Date.now() }) {
      if (!run) {
        return [earlierList(earlier)].filter(Boolean);
      }
      return [
        h('header', {}, h('h2', {}, title), h('p', { class: 'cb-run-sub' }, sub)),
        facts,
        run.error
          ? h('p', { class: 'banner', 'data-size': 'line', 'data-tone': 'red', role: 'alert' }, run.error)
          : null,
        runSteps(run, now),
        ...parts,
        feedOf(run),
        how ? howOf(how) : null,
        earlierList(earlier),
      ].filter(Boolean);
    },
    paint(items) {
      box().replaceChildren(...items);
      box().hidden = items.length === 0;
    },
  };
}
