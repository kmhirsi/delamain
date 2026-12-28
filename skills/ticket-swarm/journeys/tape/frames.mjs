import { keyOf, pathOf } from './store.mjs';

export const THREAD = '/pet/thread';
export const THREADS = '/pet/threads';
export const EVENTS = '/events';
const DRAWN = '/contract/file';
const FRESH = ['at'];

export const looseKey = (url) => keyOf(url, FRESH);

export function askOf(url) {
  if (pathOf(url) !== THREAD) {
    return url;
  }
  const at = new URL(url, 'http://tape');
  at.searchParams.set('since', '-1');
  return `${at.pathname}${at.search}`;
}

export function scenesOf(lines) {
  const marks = lines.filter((line) => line.kind === 'mark');
  const last = new Map(marks.map((mark) => [mark.name, mark]));
  return marks
    .filter((mark) => last.get(mark.name) === mark)
    .map((mark) => ({
      name: mark.name,
      t: mark.t,
      until: marks.find((next) => next.t > mark.t)?.t ?? Infinity,
      lapse: mark.lapse === true,
    }));
}

function newestOf(answers, keyFor) {
  const kept = new Map();
  for (const [key, answer] of answers) {
    const group = keyFor(key);
    if (!kept.has(group) || kept.get(group)[1].t <= answer.t) {
      kept.set(group, [key, answer]);
    }
  }
  return new Map(kept.values());
}

function answersAt(gets, { t, until }) {
  const before = new Map();
  const after = new Map();
  for (const line of gets) {
    const key = keyOf(line.url);
    if (line.t <= t) {
      before.set(key, line);
    } else if (line.t < until && !after.has(key)) {
      after.set(key, line);
    }
  }
  for (const [key, line] of after) {
    if (!before.has(key)) {
      before.set(key, line);
    }
  }
  return newestOf(before, looseKey);
}

function streamsAt(events, { t, until }) {
  const streams = {};
  for (const line of events) {
    const key = keyOf(line.url);
    const kept = streams[key]?.[line.event];
    if (line.t <= t || (line.t < until && !kept)) {
      streams[key] = { ...streams[key], [line.event]: { t: line.t, body: line.body } };
    }
  }
  return streams;
}

function newestStream(streams) {
  const [newest] = Object.values(streams)
    .filter((stream) => stream.message)
    .toSorted((a, b) => b.message.t - a.message.t);
  return newest ? { [EVENTS]: { message: newest.message, plans: newest.plans } } : {};
}

const answerIn = ({ t, status, type, body }) => ({ t, status, type, body });

export function framesOf({ began, lines }) {
  const gets = lines.filter(
    (line) =>
      line.kind === 'answer' && line.method === 'GET' && line.body !== undefined && askOf(line.url) === line.url,
  );
  const events = lines.filter((line) => line.kind === 'event' && line.event !== 'action');
  return scenesOf(lines).map((scene) => ({
    name: scene.name,
    t: scene.t,
    at: new Date(began + scene.t).toISOString(),
    answers: Object.fromEntries([...answersAt(gets, scene)].map(([key, line]) => [key, answerIn(line)])),
    streams: scene.lapse ? newestStream(streamsAt(events, scene)) : streamsAt(events, scene),
  }));
}

function parsed(bytes) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
}

export function postsOf({ lines, body }) {
  const actions = Map.groupBy(
    lines.filter((line) => line.kind === 'event' && line.event === 'action'),
    (line) => parsed(body(line.body))?.id,
  );
  return lines
    .filter((line) => line.kind === 'answer' && line.method === 'POST' && line.body !== undefined)
    .map(({ t, url, status, type, body: hash, sent = null }) => {
      const id = parsed(body(hash))?.id;
      const said = id === undefined ? [] : (actions.get(id) ?? []);
      const events = [...new Set(said.map((event) => event.body))];
      return { url: keyOf(url), sent, events, t, status, type, body: hash };
    });
}

const newest = (list) => list.reduce((best, one) => (best && best[1].t > one[1].t ? best : one), null);

export function answerFor(frame, url) {
  const key = keyOf(url);
  if (Object.hasOwn(frame.answers, key)) {
    return { how: 'exact', answer: frame.answers[key] };
  }
  const entries = Object.entries(frame.answers);
  const loose = looseKey(url);
  const near = newest(entries.filter(([other]) => looseKey(other) === loose));
  if (near) {
    return { how: 'exact', answer: near[1] };
  }
  const path = pathOf(url);
  const same = newest(entries.filter(([other]) => pathOf(other) === path));
  return same ? { how: 'path', answer: same[1] } : { how: 'none', answer: null };
}

const versionOf = (url) => Number(new URL(url, 'http://tape').searchParams.get('v'));

export function drawingFor(scenes, url) {
  const { pathname, searchParams } = new URL(url, 'http://tape');
  const [screen, type] = pathname === DRAWN ? (searchParams.get('name') ?? '').split('.') : [];
  if (!screen) {
    return null;
  }
  const path = type === 'png' ? '/plan/mockup.png' : '/plan/mockup';
  const [found] = scenes
    .flatMap(({ answers }) => Object.entries(answers))
    .filter(([other]) => {
      const at = new URL(other, 'http://tape');
      return at.pathname === path && at.searchParams.get('screen') === screen && !at.searchParams.has('form');
    })
    .toSorted(([a], [b]) => versionOf(b) - versionOf(a));
  return found?.[1] ?? null;
}

export function streamFor(frame, url) {
  const own = frame.streams[keyOf(url)] ?? {};
  const shared =
    frame.streams[EVENTS] ??
    Object.values(frame.streams)
      .filter((stream) => stream.message)
      .toSorted((a, b) => b.message.t - a.message.t)[0];
  return {
    message: own.message ?? shared?.message ?? null,
    chat: own.chat ?? null,
    plans: own.plans ?? shared?.plans ?? null,
  };
}

export function postFor(posts, { url, bytes, body, t }) {
  const key = keyOf(url);
  const path = pathOf(url);
  const said = parsed(bytes);
  const sent = (post) => (post.sent === null ? Buffer.alloc(0) : body(post.sent));
  const here = posts.filter((post) => pathOf(post.url) === path);
  const rank = (post) => {
    const same = sent(post);
    const action = parsed(same)?.action;
    return [
      post.t <= t ? 1 : 0,
      post.url === key && same.equals(bytes) ? 2 : action !== undefined && action === said?.action ? 1 : 0,
    ];
  };
  return (
    here
      .map((post) => ({ post, rank: rank(post) }))
      .toSorted(
        (a, b) => b.rank[1] - a.rank[1] || b.rank[0] - a.rank[0] || Math.abs(a.post.t - t) - Math.abs(b.post.t - t),
      )[0]?.post ?? null
  );
}
