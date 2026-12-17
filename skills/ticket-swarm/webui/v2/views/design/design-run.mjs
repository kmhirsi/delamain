import { h } from '../../shell/dom.mjs';
import { ago, duration, runPanel } from '../../shell/run-panel.mjs';

const KINDS = {
  capture: {
    sub: 'Delamain drives the Web UI through each story in a headless browser and keeps a frame after every step. No agent, no cost.',
    how: 'How the screens are captured',
    unit: 'Stories',
    flow: [
      'Delamain starts a headless Chrome. Each story gets a fresh copy of the Web UI on a sample repo, set to its scene.',
      'Every screen and scheme walks the stories at once: PC web and mobile web, dark and light.',
      'At each step it does what a person does (a click, a key, typed words), waits for the page to settle and keeps a frame.',
      'A step that fails stops its story on that screen, and the steps after it are marked not reached.',
      'It writes the report and the map of places, and stamps the commit so later changes mark the places they touch.',
    ],
  },
  explore: {
    sub: 'Delamain starts the app, presses its safe controls in a headless browser and keeps a frame of each place it reaches. No agent, no cost.',
    how: 'How the app is walked',
    unit: 'Screens',
    flow: [
      'Delamain finds the web app in the repo and starts it on a free port.',
      'From each page it presses every control that looks safe and keeps each new place it reaches, within a budget of places and time.',
      'Controls that could delete, pay or send are skipped and listed.',
      'It replays each place on the phone screen and in the other scheme.',
      'It writes the map of places and the ways between them, and stamps the commit.',
    ],
  },
};

const STATUS = {
  running: ['blue', 'Running'],
  done: ['green', 'Done'],
  failed: ['red', 'Stopped'],
};

const TONES = { done: 'green', failed: 'red' };

const state = { frames: new Map() };

const panel = runPanel({
  name: 'cb-run dz-run',
  label: 'What the capture is doing',
  feedLabel: 'What the capture does',
});

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function captureTitle(run) {
  if (run.kind === 'explore') {
    return { running: 'Walking the app', done: 'The app is walked', failed: 'The walk stopped' }[run.status];
  }
  if (run.status === 'running') {
    return run.stories?.length > 0
      ? `Re-capturing ${plural(run.stories.length, 'story', 'stories')}${run.parent ? ` after #${run.parent} landed` : ''}`
      : 'Capturing the screens';
  }
  return run.status === 'done' ? 'The screens are captured' : 'The capture stopped';
}

function statusChip(run, now) {
  const [tone, words] = STATUS[run.status] ?? [null, run.status];
  const end = run.status === 'running' ? now : Date.parse(run.endedAt ?? run.startedAt);
  return h('span', { class: 'chip', 'data-tone': tone }, `${words} · ${duration(end - Date.parse(run.startedAt))}`);
}

function facts(run, now) {
  return h(
    'div',
    { class: 'cb-run-facts' },
    statusChip(run, now),
    h('span', { class: 'chip' }, 'No agent · free'),
    h('span', { class: 'chip' }, plural(run.kept ?? 0, 'frame') + ' kept'),
    run.failed > 0 ? h('span', { class: 'chip', 'data-tone': 'red' }, plural(run.failed, 'step') + ' failed') : null,
  );
}

function barCount(bar, unit) {
  if (bar.state === 'next' && bar.total === 0) {
    return 'waiting';
  }
  const of = bar.total > 0 ? ` / ${bar.upTo ? 'up to ' : ''}${bar.total}` : '';
  return `${bar.done}${of}${unit === 'places' && !of ? ' places' : ''}`;
}

function bars(run) {
  if (!run.bars?.length) {
    return null;
  }
  return h(
    'section',
    { class: 'dz-run-part', 'aria-label': KINDS[run.kind].unit },
    h('h3', {}, KINDS[run.kind].unit),
    h(
      'ul',
      { class: 'dz-run-bars' },
      ...run.bars.map((bar) => {
        const share = bar.total > 0 ? Math.min(1, bar.done / bar.total) : 0;
        return h(
          'li',
          { 'data-state': bar.state },
          h('span', { class: 'dz-run-name', title: bar.name }, bar.name),
          h('span', { class: 'dz-run-n' }, barCount(bar, run.unit)),
          h(
            'span',
            {
              class: 'progress dz-run-meter',
              'data-tone': TONES[bar.state],
              style: `--used: ${(share * 100).toFixed(1)}%`,
              role: 'progressbar',
              'aria-label': bar.name,
              'aria-valuemin': '0',
              'aria-valuemax': String(bar.total),
              'aria-valuenow': String(bar.done),
            },
            h('i'),
          ),
        );
      }),
    ),
  );
}

function frameOf(frame, newest) {
  const key = `${frame.url}|${frame.t ?? ''}`;
  if (!state.frames.has(key)) {
    const at = frame.t ? `?at=${encodeURIComponent(frame.t)}` : '';
    state.frames.set(
      key,
      h(
        'a',
        { href: frame.url + at, target: '_blank', rel: 'noopener', title: frame.label },
        h('img', { src: frame.url + at, alt: frame.label, loading: 'lazy', decoding: 'async' }),
      ),
    );
  }
  const link = state.frames.get(key);
  link.toggleAttribute('data-failed', Boolean(frame.failed));
  link.toggleAttribute('data-new', newest);
  return link;
}

function frames(run) {
  if (!run.frames?.length) {
    return null;
  }
  const shown = run.frames.map((frame, n) => frameOf(frame, n === 0 && run.status === 'running'));
  const keep = new Set(shown);
  for (const [key, link] of state.frames) {
    if (!keep.has(link)) {
      state.frames.delete(key);
    }
  }
  return h(
    'section',
    { class: 'dz-run-part', 'aria-label': 'Frames kept' },
    h('h3', {}, run.status === 'running' ? 'Frames as they are kept' : 'Last frames kept'),
    h('div', { class: 'dz-run-frames' }, ...shown),
  );
}

export function earlierName(run) {
  if (run.kind === 'explore') {
    return 'Walk of the app';
  }
  return run.stories?.length > 0
    ? `Capture · ${plural(run.stories.length, 'story', 'stories')}`
    : 'Capture · every story';
}

export function captureItems(run, earlierRuns = [], now = Date.now()) {
  if (!run) {
    return [];
  }
  const about = KINDS[run.kind] ?? KINDS.capture;
  return panel.items({
    run,
    title: captureTitle(run),
    sub: about.sub,
    facts: facts(run, now),
    parts: [bars(run), frames(run)].filter(Boolean),
    how: about,
    earlier: earlierRuns.map((one) => ({
      name: earlierName(one),
      words: [
        (STATUS[one.status]?.[1] ?? one.status).toLowerCase(),
        plural(one.kept ?? 0, 'frame'),
        ago(one.startedAt, now),
      ].join(' · '),
    })),
    now,
  });
}

export const captureBox = () => panel.box();

export function paintCapture(status, now = Date.now()) {
  panel.paint(captureItems(status?.run ?? null, status?.earlier ?? [], now));
}
