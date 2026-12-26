export const STATIONS = [
  { id: 'idea', name: 'Idea', done: 'is written' },
  { id: 'interview', name: 'Questions', done: 'are answered' },
  { id: 'spec', name: 'Scope', done: 'is approved' },
  { id: 'story', name: 'UX', done: 'is approved', contract: true },
  { id: 'ui', name: 'UI', done: 'is approved', contract: true },
  { id: 'code', name: 'Architecture', done: 'is approved', contract: true },
  { id: 'tickets', name: 'Tickets', done: 'are on the board' },
  { id: 'build', name: 'Build', done: 'is started' },
];

export const STATION_IDS = STATIONS.map((one) => one.id);

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const openOf = (session) => list(session.decisions).filter((d) => d.status !== 'settled');
const waitsFor = (session, lens) => !session.impact || list(session.impact.waits).includes(lens);

const settledOf = (session) => list(session.decisions).filter((d) => d.status === 'settled' && !d.lookup);

const uxChanges = ({ impact }) =>
  list(impact?.story?.stories).length + list(impact?.places).length + list(impact?.ways).length;

const codeChanges = ({ impact }) =>
  ['files', 'interfaces', 'deps', 'assets'].reduce((n, key) => n + list(impact?.[key]).length, 0);

const signed = (session, lens) => !waitsFor(session, lens) && session.signoff?.[lens] === true;

const created = (session) => list(session.published?.created).length;

export const pastScope = ({ draft, impact, published }) =>
  list(draft?.tickets).length > 0 || Boolean(impact) || Boolean(published);

const scopeOf = (session) => session.scopeState ?? (pastScope(session) ? 'approved' : 'open');

const RULES = {
  idea: { done: () => true, has: () => true, result: () => '' },
  interview: {
    done: (s) => Boolean(s.draft) && openOf(s).length === 0,
    has: () => true,
    result: (s) => plural(settledOf(s).length, 'answer'),
  },
  spec: {
    done: (s) => Boolean(s.draft) && scopeOf(s) === 'approved',
    has: (s) => Boolean(s.draft),
    changed: (s) => Boolean(s.draft) && s.scopeState === 'changed',
    result: () => 'approved',
  },
  story: {
    done: (s) => signed(s, 'story'),
    has: (s) => !waitsFor(s, 'story'),
    result: (s) => plural(uxChanges(s), 'change'),
  },
  ui: {
    skip: (s) => Boolean(s.impact) && list(s.screens).length === 0,
    done: (s) => signed(s, 'ui'),
    has: (s) => !waitsFor(s, 'ui') && list(s.screens).length > 0,
    result: (s) => plural(list(s.screens).length, 'drawing'),
  },
  code: {
    done: (s) => signed(s, 'code'),
    has: (s) => !waitsFor(s, 'code'),
    result: (s) => plural(codeChanges(s), 'change'),
  },
  tickets: {
    done: (s) => Boolean(s.published?.parent) && s.published.complete === true && s.publishing !== true,
    has: (s) => list(s.draft?.tickets).length > 0,
    result: (s) => `${created(s)} on the board`,
  },
  build: { done: () => false, has: (s) => Boolean(s.published?.parent), result: () => '' },
};

const stateOf = (rule, session, at, now) => {
  if (rule.skip?.(session)) {
    return 'skipped';
  }
  if (at === now) {
    return 'now';
  }
  if (at < now) {
    return 'done';
  }
  return rule.has(session) ? 'held' : 'later';
};

function whyOf(state, before) {
  if (state === 'skipped') {
    return 'This feature has no screen to draw.';
  }
  return `Opens when ${before.id === 'interview' ? 'the questions' : before.name} ${before.done}.`;
}

export function stationsOf(session) {
  const now = STATIONS.findIndex(({ id }) => !RULES[id].skip?.(session) && !RULES[id].done(session));
  return STATIONS.map((station, at) => {
    const rule = RULES[station.id];
    const state = stateOf(rule, session, at, now);
    const done = rule.done(session);
    return Object.assign({}, station, {
      state,
      open: state !== 'skipped' && state !== 'later',
      changed: !done && (rule.changed?.(session) === true || session.signatures?.[station.id]?.changed === true),
      result: done && state !== 'skipped' ? rule.result(session) : '',
      why: state === 'skipped' || at > now ? whyOf(state, STATIONS[now]) : '',
    });
  });
}

export const nowOf = (session) => stationsOf(session).find((one) => one.state === 'now')?.id ?? 'build';

export function stationFor(session, wanted) {
  const all = stationsOf(session);
  const found = all.find((one) => one.id === wanted);
  return found?.open ? found.id : all.find((one) => one.state === 'now').id;
}

export function afterOf(session, id) {
  const all = stationsOf(session);
  const at = all.findIndex((one) => one.id === id);
  return all.slice(at + 1).filter((one) => one.open);
}

const drawn = (session, { id }) => {
  const mockup = list(session.mockups).find((one) => one.screen === id);
  return Boolean(mockup?.running) || list(mockup?.versions).length > 0;
};

const TURNS = {
  story: (s) => (s.impact ? null : 'impact'),
  ui: (s) => (list(s.screens).every((one) => drawn(s, one)) ? null : 'draw'),
  code: (s) => (waitsFor(s, 'code') ? 'impact' : null),
  tickets: (s) => (list(s.draft?.tickets).length > 0 || s.published ? null : 'cut'),
};

export function turnAfter(session) {
  const writes = session.state === 'thinking' || session.impactRunning || session.cascade?.state === 'running';
  return writes ? null : (TURNS[nowOf(session)]?.(session) ?? null);
}
