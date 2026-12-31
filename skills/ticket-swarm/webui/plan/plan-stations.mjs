export const STATIONS = [
  { id: 'idea', name: 'Idea', done: 'is written' },
  { id: 'interview', name: 'Questions', done: 'are answered' },
  { id: 'spec', name: 'Scope', done: 'is approved' },
  { id: 'ui', name: 'UI', done: 'is approved', contract: true },
  { id: 'story', name: 'UX', done: 'is approved', contract: true },
  { id: 'code', name: 'Architecture', done: 'is approved', contract: true },
  { id: 'tickets', name: 'Tickets', done: 'are on the board' },
  { id: 'build', name: 'Build', done: 'is started' },
];

export const STATION_IDS = STATIONS.map((one) => one.id);

export const CONTRACT = STATIONS.filter((one) => one.contract).map((one) => one.id);

const inContract = (id) => CONTRACT.includes(id);

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const openOf = (session) => list(session.decisions).filter((d) => d.status !== 'settled');
const waitsFor = (session, lens) => !session.impact || list(session.impact.waits).includes(lens);

const settledOf = (session) => list(session.decisions).filter((d) => d.status === 'settled' && !d.lookup);

const uxChanges = ({ impact }) =>
  list(impact?.story?.stories).length + list(impact?.places).length + list(impact?.ways).length;

const codeChanges = ({ impact }) =>
  ['files', 'interfaces', 'deps', 'assets'].reduce((n, key) => n + list(impact?.[key]).length, 0);

const DRAWS =
  /\.(?:css|scss|sass|less|styl|html?|jsx|tsx|vue|svelte|astro)$|(?:^|\/)(?:views|components|screens|pages|layouts|widgets)\/.*\.[cm]?[jt]s$/iu;
const BESIDE = /\.(?:test|spec|stories)\.|(?:^|\/)(?:tests?|__tests__|fixtures|docs)\//iu;

export const SHOWS = ['same', 'changes'];

export const CUT_OFF = 'The app closed during this turn.';

export function cutChange({ rounds }) {
  const last = list(rounds).at(-1);
  return last?.kind === 'change' && last.costUsd === undefined ? last : null;
}

export const showsOf = ({ shows, draft }) => shows ?? draft?.shows ?? null;

export const staysSame = (session) => showsOf(session) === 'same';

export function screenSigns({ impact, draft }) {
  const named = [
    ...list(impact?.files).map(({ path }) => path),
    ...list(draft?.tickets).flatMap((ticket) => list(ticket.files)),
  ];
  const files = [...new Set(named)].filter((file) => DRAWS.test(file) && !BESIDE.test(file));
  return [
    ...list(impact?.seen).map(({ what, why }) => ({ key: `seen:${what}`, name: what, why })),
    ...files.map((file) => ({ key: `file:${file}`, name: file, why: '' })),
  ];
}

export function touchedOf(session) {
  if (!staysSame(session) || session.published) {
    return [];
  }
  const sure = new Set(list(session.sure));
  return screenSigns(session).filter(({ key }) => !sure.has(key));
}

export const skipsUx = (session) => staysSame(session) && touchedOf(session).length === 0;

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
    skip: skipsUx,
    done: (s) => signed(s, 'story'),
    has: (s) => !waitsFor(s, 'story'),
    result: (s) => plural(uxChanges(s), 'change'),
  },
  ui: {
    skip: (s) => staysSame(s) || (Boolean(s.impact) && list(s.screens).length === 0),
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

const peers = (id, now) => inContract(id) && inContract(STATION_IDS[now]);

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
  if (peers(STATION_IDS[at], now)) {
    return rule.done(session) ? 'done' : 'open';
  }
  return rule.has(session) ? 'held' : 'later';
};

const names = (all) => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]);

function opener(session, now) {
  if (!inContract(STATION_IDS[now])) {
    const { id, name, done } = STATIONS[now];
    return `${id === 'interview' ? 'the questions' : name} ${done}`;
  }
  const left = STATIONS.filter(
    ({ id }) => inContract(id) && !RULES[id].skip?.(session) && !RULES[id].done(session),
  ).map(({ name }) => name);
  return `${names(left)} ${left.length > 1 ? 'are' : 'is'} approved`;
}

function whyOf(session, state, now) {
  if (state === 'skipped') {
    return staysSame(session)
      ? 'Nothing changes on screen. Open Scope to say otherwise.'
      : 'This feature has no screen to draw.';
  }
  return `Opens when ${opener(session, now)}.`;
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
      why: ['skipped', 'held', 'later'].includes(state) ? whyOf(session, state, now) : '',
    });
  });
}

export const nowOf = (session) => stationsOf(session).find((one) => one.state === 'now')?.id ?? 'build';

export function stationFor(session, wanted) {
  const all = stationsOf(session);
  const found = all.find((one) => one.id === wanted);
  return found?.open ? found.id : all.find((one) => one.state === 'now').id;
}

export const worksAt = (session, id) =>
  stationsOf(session).some((one) => one.id === id && ['now', 'open'].includes(one.state));

export function afterOf(session, id) {
  const all = stationsOf(session);
  const at = all.findIndex((one) => one.id === id);
  return all.slice(at + 1).filter((one) => one.open && !(inContract(id) && one.contract));
}

const drawn = (session, { id }) => {
  const mockup = list(session.mockups).find((one) => one.screen === id);
  return Boolean(mockup?.running) || list(mockup?.versions).length > 0;
};

const TURNS = {
  story: (s) => (waitsFor(s, 'story') && !staysSame(s) ? 'impact' : null),
  ui: (s) => {
    if (waitsFor(s, 'ui')) {
      return 'impact';
    }
    return list(s.screens).every((one) => drawn(s, one)) ? null : 'draw';
  },
  code: (s) => (waitsFor(s, 'code') ? 'impact' : null),
  tickets: (s) => (list(s.draft?.tickets).length > 0 || s.published ? null : 'cut'),
};

export function turnAfter(session) {
  const writes = session.state === 'thinking' || session.impactRunning || session.cascade?.state === 'running';
  return writes ? null : (TURNS[nowOf(session)]?.(session) ?? null);
}
