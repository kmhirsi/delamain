import { ask, queryOf } from './git-ask.mjs';
import { modeNow } from './git-model.mjs';
import { D, S, isMain } from './git-state.mjs';
import { mapKey } from './git-world.mjs';

const VIEW_MS = 8000;
const TREES_MS = 45e3;
const DISK_MS = 5 * 60e3;
const SOON_MS = 1500;
const ONES = 60;

const hub = { draw: () => {}, shown: () => false, seq: 0, timer: 0, late: new Map() };
const reading = new Map();

export const onLoad = (draw, shown) => Object.assign(hub, { draw, shown });
const once = (key, work) => {
  if (!reading.has(key)) {
    reading.set(
      key,
      work().finally(() => reading.delete(key)),
    );
  }
  return reading.get(key);
};

function again(key, ms, work) {
  clearTimeout(hub.late.get(key));
  hub.late.set(
    key,
    setTimeout(() => {
      if (hub.shown()) {
        void work();
      }
    }, ms),
  );
}

const sameNews = (a, b) => JSON.stringify({ ...a, now: 0 }) === JSON.stringify({ ...b, now: 0 });
const tipsOf = (view) => JSON.stringify([view?.place, view?.fam?.heads, view?.fam?.remotes, view?.fam?.main]);

function takeView(next) {
  if (tipsOf(D.view) !== tipsOf(next)) {
    for (const key of D.one.keys()) {
      if (key.includes('what=compare')) {
        D.one.delete(key);
      }
    }
  }
  D.view = next;
  D.error = '';
  S.place = next.place;
  D.fams[isMain() ? 'main' : next.place] = next.fam;
  if (S.tab === 'cleanup' && !isMain()) {
    S.tab = 'changes';
  }
}

export async function readView() {
  hub.seq += 1;
  const mine = hub.seq;
  const wanted = S.place;
  const next = await ask(`/git?${queryOf({ place: wanted })}`);
  if (mine !== hub.seq) {
    return;
  }
  if (next.error || next.none) {
    D.error = next.error ?? next.none;
    if (D.view && D.view.place !== wanted) {
      S.place = D.view.place;
    }
    hub.draw();
  } else if (!D.view || !sameNews(D.view, next)) {
    takeView(next);
    hub.draw();
  } else if (D.error) {
    D.error = '';
    hub.draw();
  }
  if (!D.view) {
    return;
  }
  if (!D.trees) {
    void readTrees();
    void readDisk();
  }
  void readOne();
  void readMap();
}

export const readTrees = async () =>
  once('trees', async () => {
    const next = await ask('/git/trees');
    if (next.error) {
      D.trees ??= null;
    } else if (JSON.stringify(next) !== JSON.stringify(D.trees)) {
      D.trees = next;
      S.picks = S.picks.filter((id) => next.list.some((one) => one.id === id && one.sort !== 'use'));
      hub.draw();
    }
    again('trees', TREES_MS, readTrees);
  });

export const readDisk = async (afresh = false) =>
  once('disk', async () => {
    const next = await ask(`/git/disk${afresh ? '?again=1' : ''}`);
    if (!next.error && JSON.stringify(next) !== JSON.stringify(D.disk)) {
      D.disk = next;
      hub.draw();
    }
    again('disk', next.measuring ? SOON_MS : DISK_MS, readDisk);
  });

export async function readOne() {
  const { query } = D.view ? modeNow() : { query: null };
  if (!query || D.one.has(query)) {
    return;
  }
  await once(query, async () => {
    const found = await ask(`/git/one?${query}`);
    D.one.set(query, found);
    while (D.one.size > ONES) {
      D.one.delete(D.one.keys().next().value);
    }
    if (found.error) {
      setTimeout(() => D.one.delete(query), SOON_MS * 4);
    }
    hub.draw();
  });
}

const headOf = () =>
  isMain() ? D.fams.main?.heads[D.view.places.find((p) => p.kind === 'main')?.branch]?.tip : D.view.work.at;

export async function readMap() {
  const key = mapKey();
  const held = D.maps.get(key);
  const at = headOf() ?? 'none';
  if (held && held.at === at && !held.updating) {
    return;
  }
  await once(`map:${key}`, async () => {
    const found = await ask(`/git/map?${queryOf({ place: S.place })}`);
    if (found.error) {
      D.maps.set(key, { map: held?.map ?? null, sha: held?.sha, at, error: held?.map ? '' : found.error });
    } else {
      D.maps.set(key, { ...found, at });
    }
    if (found.updating) {
      again(`map:${key}`, SOON_MS * 2, readMap);
    }
    hub.draw();
  });
}

export async function readAll() {
  await readView();
  if (D.view) {
    void readTrees();
    void readDisk();
  }
}

export function keepReading(busy) {
  clearInterval(hub.timer);
  hub.timer = setInterval(() => {
    if (!hub.shown()) {
      clearInterval(hub.timer);
    } else if (!document.hidden && !busy()) {
      void readView();
    }
  }, VIEW_MS);
}
