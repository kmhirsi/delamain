const BOARD_MS = 2 * 60e3;
const HEALTH_MS = 10e3;
const STALE_MS = 60e3;
const FETCH_MS = 60e3;
const HEAD_MS = 4e3;

function timedCache({ read, ms, label, empty = [], done }, changed) {
  let items = null;
  let tried = 0;
  let pending = null;
  let failure = null;
  const load = async () => {
    tried = Date.now();
    const before = JSON.stringify([items, failure]);
    try {
      items = await read();
      failure = null;
      done?.();
    } catch (error) {
      failure = `${label} not read: ${error.message}`;
      console.error(failure);
      items ??= empty;
    }
    pending = null;
    if (JSON.stringify([items, failure]) !== before) {
      changed();
    }
  };
  const refresh = async (force) => {
    if (force) {
      await pending;
    } else if (pending || Date.now() - tried < ms) {
      return;
    }
    pending ??= load();
    await pending;
  };
  const first = async () => {
    if (items === null) {
      await (pending ?? refresh(true));
    }
    return items;
  };
  return { refresh, first, items: () => items, error: () => failure };
}

function timedCaches(source, changed, done, readHead) {
  const cache = (options) => timedCache(options, changed);
  const health = cache({ read: source.health, ms: HEALTH_MS, label: 'health checks', empty: null });
  const recheckHealth = async (only) => {
    await source.recheck?.(only);
    await health.refresh(true);
  };
  const runHealth = async (provider, check) => {
    await source.run?.(provider, check);
    await health.refresh(true);
  };
  return {
    head: cache({ read: readHead, ms: HEAD_MS, label: 'branches and HEAD', empty: null }),
    stale: cache({ read: source.stale, ms: STALE_MS, label: 'stale worktrees' }),
    closed: cache({ read: source.closed, ms: BOARD_MS, label: 'closed issues', done }),
    branches: cache({ read: source.branches, ms: STALE_MS, label: 'merged branches', done }),
    features: cache({ read: source.features, ms: BOARD_MS, label: 'GitHub features', done }),
    health,
    recheckHealth,
    runHealth,
  };
}

function originCache(source, { branches, features }, changed, done) {
  let tried = 0;
  let pending = null;
  let failure = null;
  const load = async () => {
    tried = Date.now();
    try {
      await source.fetch();
      failure = null;
      await Promise.all([branches.refresh(true), features.refresh(true)]);
      done();
    } catch (error) {
      failure = `origin not fetched: ${error.message}`;
      console.error(failure);
    }
    pending = null;
    changed();
  };
  const refresh = async (force) => {
    if (!source.fetch) {
      return;
    }
    if (!pending && (force || Date.now() - tried >= FETCH_MS)) {
      pending = load();
    }
    await pending;
  };
  return { refresh, error: () => failure };
}

function readTracker({ errors, all, changed }) {
  let at = null;
  let pending = null;
  const error = () => errors().find(Boolean) ?? null;
  const stamp = () => {
    if (!error()) {
      at = new Date().toISOString();
    }
  };
  const run = async () => {
    try {
      await all();
      stamp();
    } finally {
      pending = null;
      changed();
    }
  };
  return {
    partRead: () => {
      if (!pending) {
        stamp();
      }
    },
    refreshAll: () => {
      if (!pending) {
        pending = run();
        changed();
      }
      return pending;
    },
    readState: () => ({ at, error: error(), refreshing: pending !== null }),
  };
}

function worktreeCache(source, changed) {
  let worktrees = null;
  let peers = [];
  let reading = null;
  const load = async () => {
    const before = JSON.stringify([worktrees, peers]);
    try {
      [worktrees, peers] = await Promise.all([source.worktrees(), source.peers()]);
    } finally {
      reading = null;
    }
    if (JSON.stringify([worktrees, peers]) !== before) {
      changed();
    }
  };
  const refresh = async () => {
    if (!reading) {
      reading = load();
      await reading;
    }
  };
  const reread = async () => {
    try {
      await reading;
      await refresh();
    } catch (error) {
      console.error(`worktrees not read: ${error.message}`);
    }
  };
  return { refresh, reread, worktrees: () => worktrees, peers: () => peers };
}

function boardCache(source, changed, done) {
  const boards = new Map();
  const load = async (n, entry) => {
    try {
      Object.assign(entry, { data: await source.board(n), at: new Date().toISOString(), error: null });
      entry.pending = false;
      done();
    } catch (error) {
      entry.error = String(error.stderr || error.message).trim();
      entry.pending = false;
    }
    changed();
  };
  const refresh = async (n, force) => {
    const entry = boards.get(n) ?? { data: null, at: null, error: null, tried: 0, pending: false, running: null };
    boards.set(n, entry);
    if (force && entry.pending) {
      await entry.running;
      return refresh(n, force);
    }
    if (!force && (entry.pending || Date.now() - entry.tried < BOARD_MS)) {
      return;
    }
    Object.assign(entry, { pending: true, tried: Date.now() });
    changed();
    entry.running = load(n, entry);
    await entry.running;
  };
  return {
    refresh,
    get: (n) => boards.get(n) ?? null,
    refreshAll: () => Promise.all(Array.from(boards.keys(), (n) => refresh(n, true))),
    errors: () => Array.from(boards, ([n, { error }]) => error && `board ${n} not read: ${error}`),
  };
}

export function dataCache(source, changed, readHead = () => null) {
  const heads = new Set();
  const head = () => {
    const read = Promise.resolve().then(readHead);
    const ended = read.then(
      () => {},
      () => {},
    );
    heads.add(ended);
    void ended.then(() => heads.delete(ended));
    return read;
  };
  let tracker = null;
  const done = () => tracker.partRead();
  const trees = worktreeCache(source, changed);
  const boards = boardCache(source, changed, done);
  const timed = timedCaches(source, changed, done, head);
  const { closed, branches, features } = timed;
  const origin = originCache(source, timed, changed, done);
  tracker = readTracker({
    errors: () => [origin, closed, branches, features].map((c) => c.error()).concat(boards.errors()),
    all: async () => {
      await origin.refresh(true);
      const parts = [closed, branches, features].map((c) => c.refresh(true));
      await Promise.all([...parts, timed.head.refresh(true), boards.refreshAll(), trees.reread()]);
    },
    changed,
  });
  return {
    ...timed,
    origin,
    refreshAll: tracker.refreshAll,
    readState: tracker.readState,
    refreshWorktrees: trees.refresh,
    refreshBoard: boards.refresh,
    worktrees: trees.worktrees,
    peers: trees.peers,
    board: boards.get,
    close: async () => {
      await Promise.all([source.close?.(), ...heads]);
    },
  };
}
