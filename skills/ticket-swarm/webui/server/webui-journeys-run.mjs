import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { KINDS, VARIANTS, folderOf } from '../../journeys/targets.mjs';

const KEEP = 20;
const EARLIER_MOST = 5;
const FEED_MOST = 40;
const FRAMES_MOST = 9;
const FRESH_MS = 15 * 60e3;

const OUT_FILE = path.join('.claude', 'journeys.out');
const RUNS_FILE = path.join('.claude', 'journeys-runs.json');

const HEAD = /^([\w-]+): (.+)$/u;
const TAGGED = /^ {2}\[([\w-]+)(?:\/([\w-]+))?\] (.+)$/u;
const STEP = /^step ([\w-]+)(?:: (.+))?$/u;
const KEYS = new Set(VARIANTS.map((one) => one.key));

export function screenName(key) {
  const variant = VARIANTS.find((one) => one.key === key);
  if (!variant) {
    return key;
  }
  return `${KINDS.find((kind) => kind.id === variant.target)?.name ?? variant.target} · ${variant.scheme}`;
}

const titled = (id) => id.replaceAll('-', ' ').replace(/^./u, (first) => first.toUpperCase());
const frameUrl = (file) => `/journeys/${file.split(path.sep).join('/').replace(/^\/+/u, '')}`;

function storiesState(lines, wanted) {
  const stories = new Map(wanted.map((id) => [id, { id, name: titled(id), total: 0, done: 0, failed: 0, ended: 0 }]));
  const totals = new Map();
  const feed = [];
  const frames = [];
  let screens = 0;
  let reported = null;
  let started = false;
  const storyOf = (id) => {
    if (!stories.has(id)) {
      stories.set(id, { id, name: titled(id), total: 0, done: 0, failed: 0, ended: 0 });
    }
    return stories.get(id);
  };
  const names = new Map();
  for (const line of lines) {
    const listed = /^capture: (stories|screens) (.+)$/u.exec(line);
    if (listed) {
      const ids = listed[2].split(/,\s*/u).filter(Boolean);
      if (listed[1] === 'stories') {
        ids.forEach(storyOf);
      } else {
        screens = ids.length;
      }
      continue;
    }
    const written = /^wrote (.+)$/u.exec(line);
    if (written) {
      reported = written[1];
      feed.push({ verb: 'writes', text: 'the report, the map of places and the capture stamp' });
      continue;
    }
    const head = HEAD.exec(line);
    if (head && KEYS.has(head[1])) {
      started = true;
      names.set(head[1], head[2].trim());
      feed.push({ verb: 'opens', text: `${screenName(head[1])} · ${head[2].trim()}` });
      continue;
    }
    const tagged = TAGGED.exec(line);
    if (!tagged || !tagged[2]) {
      continue;
    }
    const [, key, id, rest] = tagged;
    const story = storyOf(id);
    story.name = names.get(key) ?? story.name;
    const count = /^(\d+) steps?$/u.exec(rest);
    if (count) {
      totals.set(`${key}/${id}`, Number(count[1]));
      story.total = Number(count[1]);
      continue;
    }
    if (rest === 'none on this target') {
      story.done += totals.get(`${key}/${id}`) ?? 0;
      story.ended += 1;
      feed.push({ verb: 'skips', text: `${screenName(key)} · ${story.name}: none on this screen` });
      continue;
    }
    if (rest === 'no stale pin' || rest.startsWith('stale pins')) {
      story.ended += 1;
      continue;
    }
    const step = STEP.exec(rest);
    if (!step) {
      continue;
    }
    const [, stepId, how] = step;
    story.done += 1;
    const where = `${screenName(key)} · ${story.name} · ${stepId}`;
    if (how === 'none on this target' || how === 'not reached') {
      feed.push({ verb: 'skips', text: `${where}: ${how === 'not reached' ? 'not reached' : 'none on this screen'}` });
      continue;
    }
    const file = `${folderOf(key)}${folderOf(key) ? '/' : ''}${id}/${stepId}.png`;
    if (how?.startsWith('diverged')) {
      feed.push({ verb: 'misses', text: `${where}: ${how.replace(/^diverged,\s*/u, '')}`, file });
    } else if (how?.startsWith('FAILED')) {
      story.failed += 1;
      feed.push({ verb: 'fails', text: `${where}: ${how.replace(/^FAILED,\s*/u, '')}`, file });
    } else {
      feed.push({ verb: 'keeps', text: where, file });
    }
    frames.push({ file, label: where, failed: Boolean(how) });
  }
  return { stories: [...stories.values()], screens, feed, frames, reported, started };
}

function captureOf(lines, { running, wanted }) {
  const seen = storiesState(lines, wanted);
  const bars = seen.stories.map((one) => ({
    id: one.id,
    name: one.name,
    done: one.done,
    total: Math.max(one.total * Math.max(seen.screens, 1), one.done),
    failed: one.failed,
    state: (() => {
      if (one.failed > 0) {
        return 'failed';
      }
      if (seen.screens > 0 && one.ended >= seen.screens) {
        return 'done';
      }
      return one.total > 0 ? 'running' : 'next';
    })(),
  }));
  const walked = bars.length > 0 && bars.every((bar) => bar.state === 'done' || bar.state === 'failed');
  const ended = !running;
  const ok = seen.reported !== null;
  const plan = [
    ['start', 'Start the browser', 'A headless Chrome, and a fresh copy of the Web UI for each story with its scene'],
    ['walk', 'Walk the stories', 'Each step on every screen and scheme, a frame kept after each'],
    ['write', 'Write the report', 'The journeys report, the map of places and the stamp of the commit'],
  ];
  const doneAt = [seen.started, walked || ok, ok];
  const at = doneAt.indexOf(false);
  const steps = plan.map(([id, name, what], n) => {
    let state = 'next';
    if (doneAt[n]) {
      state = 'done';
    } else if (n === at) {
      state = ended ? 'failed' : 'running';
    }
    return { id, name, what, state };
  });
  const storiesDone = bars.filter((bar) => bar.state === 'done').length;
  if (seen.started) {
    steps[1].detail = `${storiesDone} of ${bars.length} stories · ${seen.frames.length} frames kept`;
  }
  return { bars, steps, feed: seen.feed, frames: seen.frames, ok, unit: 'steps' };
}

function exploreOf(lines, { running }) {
  const screens = new Map();
  const feed = [];
  const frames = [];
  let found = null;
  let finished = null;
  let reason = null;
  const screenOf = (key) => {
    if (!screens.has(key)) {
      screens.set(key, { id: key, name: screenName(key), done: 0, total: 0, upTo: false, failed: 0 });
    }
    return screens.get(key);
  };
  for (const line of lines) {
    const said = /^explore: (.+)$/u.exec(line);
    if (said) {
      const text = said[1];
      const starting = /^starting the (.+)$/u.exec(text);
      const end = /^(\d+) places? in ([\d.]+) s$/u.exec(text);
      if (starting) {
        found = `The ${starting[1]}`;
        feed.push({ verb: 'starts', text: `the ${starting[1]}` });
      } else if (end) {
        finished = { places: Number(end[1]), seconds: Number(end[2]) };
        feed.push({ verb: 'writes', text: 'the map of places and the report' });
      } else {
        reason = text;
        feed.push({ verb: 'says', text });
      }
      continue;
    }
    const tagged = TAGGED.exec(line);
    if (tagged && !tagged[2] && KEYS.has(tagged[1])) {
      const screen = screenOf(tagged[1]);
      const total = /^(up to )?(\d+) places?$/u.exec(tagged[3]);
      const kept = /^kept (.+)$/u.exec(tagged[3]);
      if (total) {
        screen.total = Number(total[2]);
        screen.upTo = Boolean(total[1]);
      } else if (kept) {
        const last = feed.findLast((row) => row.key === tagged[1] && !row.file);
        if (last) {
          last.file = kept[1].trim();
        }
        frames.push({ file: kept[1].trim(), label: last?.text ?? screen.name });
      }
      continue;
    }
    const head = HEAD.exec(line);
    if (head && KEYS.has(head[1])) {
      const screen = screenOf(head[1]);
      screen.done += 1;
      feed.push({ verb: 'keeps', text: `${screen.name} · ${head[2].trim()}`, key: head[1] });
    }
  }
  const list = [...screens.values()];
  const first = list[0];
  const ended = !running;
  const ok = finished !== null;
  const bars = VARIANTS.map(({ key }) => {
    const one = screens.get(key);
    if (!one) {
      return { id: key, name: screenName(key), done: 0, total: 0, failed: 0, state: 'next' };
    }
    const over = ok || list.indexOf(one) < list.length - 1;
    let state = 'running';
    if (over) {
      state = 'done';
    } else if (ended) {
      state = 'failed';
    }
    const total = over && one.upTo ? one.done : Math.max(one.total, one.done);
    return { id: key, name: one.name, done: one.done, total, upTo: one.upTo && !over, failed: 0, state };
  });
  const replaying = list.length > 1;
  const doneAt = [found !== null, (first?.done ?? 0) > 0, replaying || ok, ok, ok];
  const at = doneAt.indexOf(false);
  const plan = [
    ['find', 'Find the app', 'The web app in the repo and the command that starts it'],
    ['start', 'Start the app', found ?? 'On a free port, until it answers'],
    ['walk', 'Walk the app', `Presses each safe control from each page, on ${screenName(VARIANTS[0].key)}`],
    ['replay', 'Replay on the other screens', 'Each place again on the phone screen and in the other scheme'],
    ['write', 'Write the map', 'The places, the ways between them and the stamp of the commit'],
  ];
  const steps = plan.map(([id, name, what], n) => {
    let state = 'next';
    if (doneAt[n]) {
      state = 'done';
    } else if (n === at) {
      state = ended ? 'failed' : 'running';
    }
    return { id, name, what, state };
  });
  if (first) {
    steps[2].detail = `${plural(first.done, 'place')} kept`;
  }
  return {
    bars,
    steps,
    feed: feed.map(({ key: _key, ...row }) => row),
    frames,
    ok,
    unit: 'places',
    reason: ok ? null : reason,
  };
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function captureRunOf(text, { kind = 'capture', running = false, stories = [] } = {}) {
  const lines = text.split(/\r?\n/u);
  const seen = kind === 'explore' ? exploreOf(lines, { running }) : captureOf(lines, { running, wanted: stories });
  const failed = seen.bars.reduce((sum, bar) => sum + bar.failed, 0);
  let error = null;
  if (!running && !seen.ok) {
    const last = lines.map((line) => line.trim()).findLast((line) => line && !/^\[|^step /u.test(line));
    error =
      seen.reason ??
      (last && /error|cannot|could not|failed|exited/iu.test(last)
        ? last
        : 'The capture stopped before it wrote the report. See .claude/journeys.out.');
  }
  return {
    status: running ? 'running' : seen.ok ? 'done' : 'failed',
    steps: seen.steps,
    bars: seen.bars,
    unit: seen.unit,
    frames: seen.frames.slice(-FRAMES_MOST).toReversed(),
    kept: seen.frames.length,
    failed,
    feed: seen.feed.slice(-FEED_MOST),
    error,
  };
}

function readList(root) {
  try {
    const list = JSON.parse(readFileSync(path.join(root, RUNS_FILE), 'utf8'));
    return Array.isArray(list) ? list.filter((one) => one && typeof one.startedAt === 'string') : [];
  } catch {
    return [];
  }
}

function saveList(root, list) {
  const file = path.join(root, RUNS_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(list.slice(0, KEEP), null, 2)}\n`);
  renameRetry(`${file}.tmp`, file);
}

function outOf(root) {
  const file = path.join(root, OUT_FILE);
  if (!existsSync(file)) {
    return { text: '', at: null };
  }
  try {
    return { text: readFileSync(file, 'utf8'), at: statSync(file).mtime.toISOString() };
  } catch {
    return { text: '', at: null };
  }
}

function timed(root, rows) {
  return rows.map((row) => {
    if (!row.file) {
      return row;
    }
    try {
      return { ...row, t: statSync(path.resolve(root, '.claude', 'journeys', row.file)).mtime.toISOString() };
    } catch {
      return row;
    }
  });
}

export function captureRuns(root, marker, { own = true, now = Date.now() } = {}) {
  const kind = own ? 'capture' : 'explore';
  const list = readList(root);
  let changed = false;
  if (marker?.since && !list.some((one) => one.startedAt === marker.since)) {
    list.unshift({
      kind,
      startedAt: marker.since,
      status: 'running',
      stories: Array.isArray(marker.stories) ? marker.stories : [],
      ...(Number.isInteger(marker.parent) ? { parent: marker.parent } : {}),
    });
    changed = true;
  }
  const out = outOf(root);
  for (const one of list) {
    if (one.status === 'running' && one.startedAt !== marker?.since) {
      const seen = captureRunOf(out.text, { kind: one.kind, stories: one.stories });
      Object.assign(one, {
        status: seen.status,
        endedAt: out.at && out.at > one.startedAt ? out.at : new Date(now).toISOString(),
        kept: seen.kept,
        failed: seen.failed,
      });
      changed = true;
    }
  }
  if (changed) {
    saveList(root, list);
  }
  const [last] = list;
  const current =
    last && (last.status === 'running' || now - Date.parse(last.endedAt ?? last.startedAt) < FRESH_MS) ? last : null;
  const earlier = list
    .filter((one) => one !== current)
    .slice(0, EARLIER_MOST)
    .map(({ kind: was, startedAt, endedAt, status, kept, failed, stories }) => ({
      kind: was,
      startedAt,
      endedAt,
      status,
      kept,
      failed,
      stories,
    }));
  if (!current) {
    return { run: null, earlier };
  }
  const seen = captureRunOf(out.text, {
    kind: current.kind,
    running: current.status === 'running',
    stories: current.stories,
  });
  return {
    run: {
      ...current,
      ...seen,
      status: current.status,
      feed: timed(root, seen.feed),
      frames: seen.frames.map((one) => Object.assign(one, { url: frameUrl(one.file) })),
    },
    earlier,
  };
}
