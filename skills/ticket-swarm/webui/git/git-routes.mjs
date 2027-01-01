import { setTimeout as sleep } from 'node:timers/promises';
import { readMap } from './git-map.mjs';
import { keptThread } from '../server/kept-thread.mjs';
import { RefusalError, guard, readBody, reply } from '../server/webui-http.mjs';

const ENGINE = new URL('git-engine.mjs', import.meta.url);
const SIZES = new URL('git-size.mjs', import.meta.url);
const CLOSE_MS = 10e3;
const BODY_MAX = 512 * 1024;

const targetIn = (url, key) => ({ kind: url.searchParams.get(`${key}Kind`), name: url.searchParams.get(key) });

const send = (res, done) => {
  const { ok, ...rest } = done;
  reply(res, ok ? 200 : 409, rest);
};

const read =
  (work) =>
  async ({ res, url }) => {
    try {
      send(res, await work(url));
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
const post =
  (work, after = () => {}) =>
  async (req, res) => {
    try {
      guard(req);
      const body = await readBody(req, BODY_MAX);
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new RefusalError(400, 'Send an object.');
      }
      const done = await work(body);
      after(done);
      send(res, done);
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };

export function gitRoutes({ root, home, changed = () => {} }) {
  const where = { root, home };
  const reader = keptThread(ENGINE);
  const worker = keptThread(ENGINE);
  const sizes = keptThread(SIZES);
  const acting = new Set();
  const actOn = async (body) => {
    const done = worker.call('actOf', where, body);
    acting.add(done);
    try {
      return await done;
    } finally {
      acting.delete(done);
    }
  };
  const told = (done) => {
    if (done.ok) {
      try {
        changed();
      } catch {}
    }
  };
  const diskNow = async (again) => {
    const places = await reader.call('placesFor', where);
    return places.ok ? { ok: true, ...(await sizes.call('diskOf', { ...places, again })) } : places;
  };
  const look = async (body) => reader.call('lookOf', where, body);
  return {
    look,
    act: async (body) => {
      const done = await actOn(body);
      told(done);
      return done;
    },
    reads: {
      '/git/mark': read(async (url) => {
        const all = url.searchParams.get('all') === '1';
        const disk = all ? await diskNow(false).catch(() => null) : null;
        const found = await reader.call('markOf', where, { all, sizes: disk?.sizes });
        return found.ok ? { ...found, measuring: Boolean(disk?.measuring) } : { ok: true, n: 0, mb: 0 };
      }),
      '/git': read(async (url) => reader.call('viewOf', where, url.searchParams.get('place'))),
      '/git/trees': read(async () => reader.call('treesView', where)),
      '/git/one': read(async (url) =>
        reader.call('oneOf', where, {
          place: url.searchParams.get('place'),
          what: url.searchParams.get('what'),
          id: url.searchParams.get('id'),
          a: targetIn(url, 'a'),
          b: targetIn(url, 'b'),
        }),
      ),
      '/git/map': read(async (url) => {
        const found = await reader.call('rootFor', where, url.searchParams.get('place'));
        return found.ok ? { ok: true, ...(await readMap(found.root ?? root)) } : found;
      }),
      '/git/disk': read(async (url) => diskNow(url.searchParams.get('again') === '1')),
    },
    posts: {
      '/git/act': post(actOn, told),
      '/git/look': post(look),
    },
    close: async () => {
      const limit = new AbortController();
      const late = sleep(CLOSE_MS, null, { signal: limit.signal }).catch(() => {});
      await Promise.race([Promise.allSettled(acting), late]);
      limit.abort();
      await Promise.all([reader.close(), worker.close(), sizes.close()]);
    },
  };
}
