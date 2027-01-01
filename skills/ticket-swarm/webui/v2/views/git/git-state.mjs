const KEEP = 'delamain.git';
const UNUSED_LOUD_MB = 10_000;

export const S = {
  place: null,
  tab: 'changes',
  sel: null,
  box: null,
  look: null,
  only: null,
  part: null,
  drawer: false,
  tray: false,
  msg: '',
  amend: false,
  find: '',
  hist: 'all',
  histMost: 120,
  commit: null,
  stash: null,
  cmp: null,
  cmpOpen: false,
  dock: null,
  picks: [],
  settled: {},
  shut: {},
  menu: null,
  dlg: null,
  busy: null,
  cleaning: null,
  open: false,
};

export const D = {
  view: null,
  fams: {},
  trees: null,
  disk: null,
  one: new Map(),
  maps: new Map(),
  error: '',
  wide: 1200,
};

function readChoices() {
  try {
    return JSON.parse(localStorage.getItem(KEEP) ?? '{}');
  } catch {
    return {};
  }
}

export const UI = { list: 'list', split: false, lines: 'picture', mini: false, ...readChoices() };

export function choose(more) {
  Object.assign(UI, more);
  try {
    localStorage.setItem(KEEP, JSON.stringify(UI));
  } catch {}
}

export const phone = () => D.wide < 760;

const ZERO = { a: 0, b: 0 };
export const places = () => D.view?.places ?? [];
export const place = (id = S.place) => places().find((one) => one.id === id) ?? null;
export const work = () => D.view?.work ?? { files: [], merge: null, orphans: [], branch: null, at: null };
export const files = () => work().files;
export const fam = () => D.view?.fam ?? null;
export const isMain = (p = place()) => p?.fam === 'main';

export const locked = (p) => p?.agent?.state === 'working';
const STATES = {
  working: ['working', 'blue', 'play'],
  paused: ['paused', 'amber', 'pause'],
  stopped: ['stopped', 'amber', 'pause'],
  done: ['done', 'green', 'pass'],
};
export const agentState = (p) => STATES[p.agent.state] ?? STATES.stopped;
export const who = (agent) => (agent.ticket ? `${agent.role} of #${agent.ticket}` : agent.role);
export const lockWords = (p) => `The ${who(p.agent)} works here`;

export const staged = () => files().filter((x) => x.staged && x.s !== 'C');
export const unstaged = () => files().filter((x) => x.work && !['C', 'U'].includes(x.s));
export const untracked = () => files().filter((x) => x.s === 'U');
export const conflicts = () => files().filter((x) => x.s === 'C');

export function ab(f, name) {
  const head = f?.heads[name];
  return head?.up && !head.gone ? (head.push ?? ZERO) : null;
}
export const holder = (name, p = place()) => places().find((one) => one.fam === p.fam && one.branch === name) ?? null;
export const commitAt = (sha) => fam()?.commits.find((one) => one.sha === sha) ?? null;
export const lastCommit = () => commitAt(work().at);
export const filesOf = (id) => (id === S.place ? files() : (D.trees?.files[id] ?? D.trees?.others[id]?.files ?? null));
export const pushOf = (p) => {
  if (!p.branch) {
    return null;
  }
  if (p.fam === place()?.fam) {
    return ab(fam(), p.branch);
  }
  return p.fam === 'main' ? ab(D.fams.main, p.branch) : (D.trees?.others[p.id]?.push ?? null);
};

export const verdicts = () => D.trees?.list ?? [];
export const verdictOf = (id) => verdicts().find((one) => one.place === id) ?? null;
export const staleHead = (name) =>
  isMain() ? (verdicts().find((one) => one.branch === name && one.sort !== 'use') ?? null) : null;

export const mbOf = (one) => (one.place && !one.gone ? (D.disk?.sizes[one.place]?.mb ?? 0) : 0);
export const sumOf = (list) => list.reduce((sum, one) => sum + mbOf(one), 0);
export const unusedMb = () => sumOf(verdicts().filter((one) => one.sort !== 'use'));
export const safeMb = () => sumOf(verdicts().filter((one) => one.sort === 'safe'));
export const isLoud = () => unusedMb() >= UNUSED_LOUD_MB;

export const kindOf = (f, name) => {
  if (f.heads[name]) {
    return 'head';
  }
  if (f.remotes[name]) {
    return 'remote';
  }
  return f.tags[name] ? 'tag' : 'commit';
};
export const targetOf = (f, name) => ({ kind: kindOf(f, name), name });
export const tipFor = (f, name) => (f.heads[name] ?? f.remotes[name] ?? f.tags[name])?.tip ?? name;
export const localOf = (f, name) => name.slice((f.remote?.length ?? -1) + 1);

export const linksOf = (id) => D.disk?.sizes[id]?.links ?? 0;
export const sharing = () => places().filter((one) => one.kind === 'worktree' && linksOf(one.id) > 0).length;
